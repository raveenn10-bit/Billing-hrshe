import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { getSupabaseAdmin, requireUser } from "@/lib/supabase-admin";
import { learningSettings, processLearningQueue, usageToday } from "@/lib/knowledge-learning";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const hash = (v: string) => createHash("sha256").update(v).digest("hex");

export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  try {
    const { action } = await params; const { user } = await requireUser(request); const db = getSupabaseAdmin();
    const body = await request.json().catch(() => ({}));
    if (action === "status") {
      const [settings, usage, queue, candidates] = await Promise.all([
        learningSettings(db, user.id), usageToday(db, user.id),
        db.from("knowledge_learning_queue").select("id,source_type,status,processed_count,total_count,last_error,created_at,updated_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(5),
        db.from("knowledge_candidates").select("*").eq("user_id", user.id).eq("status", "pending").order("created_at", { ascending: false }).limit(100),
      ]);
      return NextResponse.json({ settings, usage, queue: queue.data || [], candidates: candidates.data || [], model: process.env.AI_MODEL || process.env.GEMINI_MODEL || "gemini-3.5-flash-lite" });
    }
    if (action === "start") {
      const s = await learningSettings(db, user.id);
      if (!s.historical_learning_approved) return NextResponse.json({ error: "Approve external AI analysis of stored business chats first" }, { status: 400 });
      const sourceHash = hash(`whatsapp:${Date.now()}`); const { data, error } = await db.from("knowledge_learning_queue").insert({ user_id: user.id, source_type: "whatsapp", source_hash: sourceHash, status: "queued", payload: {} }).select("id").single();
      if (error) throw error; return NextResponse.json(await processLearningQueue(db, user.id, data.id));
    }
    if (action === "import") {
      if (typeof body.text !== "string" || body.text.length < 20 || body.text.length > 500000) return NextResponse.json({ error: "A WhatsApp TXT export (max 500 KB) is required" }, { status: 400 });
      // Imports learn only from lines explicitly marked as the business/owner. Customer lines remain context-free and are not facts.
      const ownerNames = Array.isArray(body.ownerNames) ? body.ownerNames.map(String) : ["Harsh Apex", "Chamilka", "You"];
      const lines = body.text.split(/\r?\n/).map((x: string) => x.trim()).filter((x: string) => ownerNames.some((n: string) => new RegExp(`(?:-|:)\\s*${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:`, "i").test(x))).slice(0, 500);
      if (!lines.length) return NextResponse.json({ error: "No owner/business reply lines found. Add your WhatsApp display name." }, { status: 400 });
      const sourceHash = hash(`txt:${lines.join("\n")}`); const { data, error } = await db.from("knowledge_learning_queue").upsert({ user_id: user.id, source_type: "txt_import", source_hash: sourceHash, status: "queued", payload: { messages: lines } }, { onConflict: "user_id,source_hash" }).select("id").single();
      if (error) throw error; return NextResponse.json(await processLearningQueue(db, user.id, data.id));
    }
    if (action === "settings") {
      const allowed = ["auto_learning","free_tier_protection","daily_request_limit","daily_token_limit","background_request_limit","reply_reserve_percent","historical_learning_approved","learning_paused","emergency_stop"];
      const patch: Record<string, unknown> = {};
      for (const k of allowed) if (k in body) patch[k] = body[k];
      if ("reply_reserve_percent" in patch) patch.reply_reserve_percent = Math.max(40, Math.min(90, Number(patch.reply_reserve_percent) || 40));
      if ("daily_request_limit" in patch) patch.daily_request_limit = Math.max(1, Math.min(5000, Number(patch.daily_request_limit) || 100));
      if ("daily_token_limit" in patch) patch.daily_token_limit = Math.max(1000, Math.min(5000000, Number(patch.daily_token_limit) || 100000));
      if ("background_request_limit" in patch) patch.background_request_limit = Math.max(0, Math.min(1000, Number(patch.background_request_limit) || 20));
      const { error } = await db.from("ai_settings").upsert({ user_id: user.id, ...patch, updated_at: new Date().toISOString() }, { onConflict: "user_id" }); if (error) throw error;
      return NextResponse.json({ ok: true, settings: await learningSettings(db, user.id) });
    }
    if (action === "control") {
      const status = String(body.command || ""); if (!['pause','resume','cancel'].includes(status)) return NextResponse.json({ error: "Invalid command" }, { status: 400 });
      if (status === "pause") await db.from("ai_settings").update({ learning_paused: true }).eq("user_id", user.id);
      if (status === "resume") await db.from("ai_settings").update({ learning_paused: false, last_ai_error: null }).eq("user_id", user.id);
      if (body.queueId) await db.from("knowledge_learning_queue").update({ status: status === "cancel" ? "cancelled" : status === "pause" ? "paused" : "queued", updated_at: new Date().toISOString() }).eq("id", body.queueId).eq("user_id", user.id);
      if (status === "resume" && body.queueId) return NextResponse.json(await processLearningQueue(db, user.id, body.queueId));
      return NextResponse.json({ ok: true });
    }
    if (action === "review") {
      const ids = Array.isArray(body.ids) ? body.ids.map(String) : body.id ? [String(body.id)] : [];
      if (!ids.length && body.decision !== "approve_all") return NextResponse.json({ error: "Candidate id required" }, { status: 400 });
      if (body.decision === "edit" && ids[0]) {
        const edit = { title: String(body.title || "").slice(0, 160), content: String(body.content || "").slice(0, 2000), approved_price: body.approved_price === "" || body.approved_price == null ? null : Number(body.approved_price), updated_at: new Date().toISOString() };
        await db.from("knowledge_candidates").update(edit).eq("id", ids[0]).eq("user_id", user.id); return NextResponse.json({ ok: true });
      }
      const target = body.decision === "approve_all" ? db.from("knowledge_candidates").select("*").eq("user_id", user.id).eq("status", "pending").is("conflict_note", null).eq("customer_specific", false) : db.from("knowledge_candidates").select("*").eq("user_id", user.id).in("id", ids);
      const { data: rows } = await target;
      if (body.decision === "reject") { await db.from("knowledge_candidates").update({ status: "rejected", updated_at: new Date().toISOString() }).eq("user_id", user.id).in("id", ids); return NextResponse.json({ ok: true }); }
      let approved = 0;
      for (const c of rows || []) {
        if (c.conflict_note || c.customer_specific) continue; // always requires edit/individual resolution; never globalize it automatically
        const { data: duplicate } = await db.from("knowledge_base").select("id").eq("user_id", user.id).eq("category", c.category).ilike("title", c.title).eq("active", true).maybeSingle();
        if (!duplicate) await db.from("knowledge_base").insert({ user_id: user.id, category: c.category, title: c.title, content: c.content, approved_price: c.approved_price, active: true });
        await db.from("knowledge_candidates").update({ status: "approved", updated_at: new Date().toISOString() }).eq("id", c.id).eq("user_id", user.id); approved++;
      }
      return NextResponse.json({ ok: true, approved });
    }
    return NextResponse.json({ error: "Unknown action" }, { status: 404 });
  } catch (error) { const message = error instanceof Error ? error.message : "Request failed"; return NextResponse.json({ error: message }, { status: message === "Unauthorized" ? 401 : 500 }); }
}
