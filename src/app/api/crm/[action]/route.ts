import { NextResponse } from "next/server";
import { getSupabaseAdmin, requireUser } from "@/lib/supabase-admin";
import { analyzeConversation, generateQuotation, getSettings } from "@/lib/crm-intel";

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
    return NextResponse.json({ error: "Unknown action" }, { status: 404 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Request failed";
    return NextResponse.json({ error: message }, { status: message === "Unauthorized" ? 401 : 500 });
  }
}
