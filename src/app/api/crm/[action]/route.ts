import { NextResponse } from "next/server";
import { getSupabaseAdmin, requireUser } from "@/lib/supabase-admin";
import { analyzeConversation, generateQuotation, getSettings, gemini } from "@/lib/crm-intel";
import { cancelPendingAutoReplies } from "@/lib/auto-reply";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Dashboard-triggered AI actions. All scoped to the signed-in owner. Nothing here sends WhatsApp messages. */
export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  try {
    const { action } = await params;
    const { user } = await requireUser(request);
    const db = getSupabaseAdmin();
    const body = await request.json().catch(() => ({}));
    if(action==="business-insight"){
      const allowed=["cash","profit","priorities"];
      if(!allowed.includes(body.topic))return NextResponse.json({error:"Select a supported topic."},{status:400});
      const settings=await getSettings(db,user.id);
      if(!settings.analysis_enabled||settings.emergency_stop||!process.env.GEMINI_API_KEY)return NextResponse.json({error:"AI is disabled or Gemini API is not configured."},{status:400});
      const day=new Date();day.setUTCHours(0,0,0,0);
      const usage=await db.from("ai_usage").select("input_tokens,output_tokens",{count:"exact"}).eq("user_id",user.id).gte("created_at",day.toISOString());
      if(usage.error||usage.count===null||usage.count>=(settings.daily_request_limit||100)||usage.count>1000||(usage.data||[]).reduce((n,x)=>n+Number(x.input_tokens||0)+Number(x.output_tokens||0),0)+3000>Number(settings.daily_token_limit||100000))return NextResponse.json({error:"Daily AI limit reached or usage unavailable."},{status:429});
      const [d,e]=await Promise.all([db.from("documents").select("document_type,total,paid,snapshot,deleted_at",{count:"exact"}).eq("user_id",user.id).is("deleted_at",null).limit(1000),db.from("business_expenses").select("amount",{count:"exact"}).eq("user_id",user.id).limit(1000)]);
      if(d.error||e.error||d.count===null||e.count===null||d.count>(d.data||[]).length||e.count>(e.data||[]).length)return NextResponse.json({error:"Financial data is incomplete; no AI request was made."},{status:503});
      const bills=(d.data||[]).filter(x=>x.document_type==="Advance Payment Invoice"||x.document_type==="Full Payment Invoice"||(x.document_type==="Quotation"&&x.snapshot?.quotationStage!=="Declined"&&(x.snapshot?.quotationStage==="Accepted"||Number(x.paid)>0)));
      const totals={confirmedDocumentValue:bills.reduce((a,x)=>a+Number(x.total),0),recordedPayments:bills.reduce((a,x)=>a+Number(x.paid),0),outstanding:bills.reduce((a,x)=>a+Math.max(0,Number(x.total)-Number(x.paid)),0),operatingExpenses:(e.data||[]).reduce((a,x)=>a+Number(x.amount),0),directCostsComplete:bills.every(x=>typeof x.snapshot?.reportCost==="number"&&Number.isFinite(x.snapshot.reportCost)&&x.snapshot.reportCost>=0),recordedDirectCosts:bills.reduce((a,x)=>a+(typeof x.snapshot?.reportCost==="number"&&Number.isFinite(x.snapshot.reportCost)&&x.snapshot.reportCost>=0?x.snapshot.reportCost:0),0)};
      const prompt="You are a business reporting assistant. Return JSON {answer: string} in concise Sinhala-English. Use only the supplied aggregate LKR figures. These are all-time document balances, not actual dated cash flow; overlapping documents may exist. Do not invent facts or claim exact profit when costs are missing. Provide practical non-investment business actions. Topic: "+body.topic+". Aggregate figures: "+JSON.stringify(totals);
      const answer=await gemini(db,user.id,[{text:prompt}],700);
      if(typeof answer?.answer!=="string"||!answer.answer.trim())return NextResponse.json({error:"Gemini returned no answer. Check the API configuration or quota; no retry was made."},{status:502});
      return NextResponse.json({answer:answer.answer.slice(0,5000)});
    }
    if (action === "reanalyze") {
      if (typeof body.conversationId !== "string") return NextResponse.json({ error: "conversationId required" }, { status: 400 });
      return NextResponse.json(await analyzeConversation(db, user.id, body.conversationId, { full: Boolean(body.full) }));
    }
    if (action === "history") {
      return NextResponse.json({ error: "Manual analysis only. Select one conversation and click Analyze." }, { status: 400 });
    }
    if (action === "quotation") {
      if (typeof body.profileId !== "string") return NextResponse.json({ error: "profileId required" }, { status: 400 });
      return NextResponse.json(await generateQuotation(db, user.id, body.profileId, { title: body.title, force: true }));
    }
    // AI Auto Reply: ai_settings.mode 'auto' (ON) / 'manual' (OFF). Without "enabled" → returns saved state.
    if (action === "auto-reply") {
      if (typeof body.enabled === "boolean") {
        const now = new Date().toISOString();
        const { error } = await db.from("ai_settings").upsert({ user_id: user.id, mode: body.enabled ? "auto" : "manual", updated_at: now }, { onConflict: "user_id" });
        if (error) throw new Error(error.message);
        const cancelled = body.enabled ? 0 : await cancelPendingAutoReplies(db, user.id);
        await db.from("activity_logs").insert({ user_id: user.id, action: body.enabled ? "auto_reply_enabled" : "auto_reply_disabled", details: { cancelled } });
      }
      const { data } = await db.from("ai_settings").select("mode,emergency_stop,updated_at").eq("user_id", user.id).maybeSingle();
      return NextResponse.json({ enabled: data?.mode === "auto", mode: data?.mode || "manual", emergencyStop: Boolean(data?.emergency_stop), updatedAt: data?.updated_at || null, geminiConfigured: Boolean(process.env.GEMINI_API_KEY) });
    }
    // Data retention – always scoped to the signed-in owner (p_user = user.id).
    if (action === "retention-preview") {
      const { data, error } = await db.rpc("crm_run_retention", { p_user: user.id, p_dry_run: true });
      if (error) throw new Error(error.message);
      return NextResponse.json(data?.[0] || { plan: [], summary: {} });
    }
    if (action === "retention-run") {
      const { data: st } = await db.from("ai_settings").select("retention_enabled,retention_previewed_at").eq("user_id", user.id).maybeSingle();
      if (!st?.retention_enabled || !st?.retention_previewed_at) return NextResponse.json({ error: "Preview the cleanup and enable automatic cleanup first" }, { status: 400 });
      const { data, error } = await db.rpc("crm_run_retention", { p_user: user.id, p_dry_run: false });
      if (error) throw new Error(error.message);
      return NextResponse.json(data?.[0] || {});
    }
    if (action === "storage") {
      const { data, error } = await db.rpc("crm_storage_usage", { p_user: user.id });
      if (error) throw new Error(error.message);
      return NextResponse.json(data || {});
    }
    return NextResponse.json({ error: "Unknown action" }, { status: 404 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Request failed";
    return NextResponse.json({ error: message }, { status: message === "Unauthorized" ? 401 : 500 });
  }
}
