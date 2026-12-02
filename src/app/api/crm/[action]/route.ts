import { NextResponse } from "next/server";
import { getSupabaseAdmin, requireUser } from "@/lib/supabase-admin";
import { analyzeConversation, generateQuotation, getSettings } from "@/lib/crm-intel";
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
    if (action === "reanalyze") {
      if (typeof body.conversationId !== "string") return NextResponse.json({ error: "conversationId required" }, { status: 400 });
      return NextResponse.json(await analyzeConversation(db, user.id, body.conversationId, { full: Boolean(body.full) }));
    }
    if (action === "history") {
      const s = await getSettings(db, user.id);
      if (!s.history_analysis) return NextResponse.json({ error: "Enable Historical Conversation Analysis in AI Control Center first" }, { status: 400 });
      // Only stored, non-ignored chats that were never analysed. Personal chats get classified and ignored.
      const { data } = await db.from("conversations").select("id").eq("user_id", user.id).eq("ignored", false).is("last_analysis_at", null).order("last_message_at", { ascending: false }).limit(Math.min(5, Number(body.limit) || 3));
      const results = [];
      for (const c of data || []) results.push(await analyzeConversation(db, user.id, c.id, { full: true }));
      return NextResponse.json({ ok: true, analysed: results.length, results });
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
