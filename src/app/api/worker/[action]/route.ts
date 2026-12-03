import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { verifyWorker } from "@/lib/worker-auth";
import { describeMedia, onNewMessage, runPending, looksBusiness, type Media } from "@/lib/crm-intel";
import { normalizePhone } from "@/lib/crm-merge";
import { filterOutbox, queueAutoReply } from "@/lib/auto-reply";
import { enqueueContinuousLearning } from "@/lib/knowledge-learning";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Db = ReturnType<typeof getSupabaseAdmin>;
const STATUSES = ["idle", "connecting", "qr", "pairing", "connected", "reconnecting", "logged_out", "error"];
const clip = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : null);

export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  const raw = await request.text();
  if (raw.length > 4_400_000) return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  if (!verifyWorker(raw, request.headers.get("x-worker-timestamp"), request.headers.get("x-worker-signature")))
    return NextResponse.json({ error: "Unauthorized worker" }, { status: 401 });
  const ownerId = process.env.CRM_OWNER_USER_ID || process.env.WORKSPACE_OWNER_USER_ID;
  if (!ownerId) return NextResponse.json({ error: "CRM_OWNER_USER_ID not configured" }, { status: 503 });
  let body: any;
  try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }
  try {
    const db = getSupabaseAdmin();
    if (action === "sync") return NextResponse.json(await sync(db, ownerId, body));
    if (action === "inbound") return NextResponse.json(await inbound(db, ownerId, body));
    if (action === "history") return NextResponse.json(await history(db, ownerId, body));
    if (action === "attachment") {
      const { data } = await db.from("messages").select("attachment,attachment_name").eq("id", String(body.id)).eq("user_id", ownerId).eq("status", "sending").maybeSingle();
      return NextResponse.json({ base64: data?.attachment || null, filename: data?.attachment_name || "document.pdf" });
    }
    if (action === "ack") return NextResponse.json(await ack(db, ownerId, body));
    return NextResponse.json({ error: "Unknown action" }, { status: 404 });
  } catch (error) {
    console.error("worker api", action, error);
    return NextResponse.json({ error: "Worker request failed" }, { status: 500 });
  }
}

async function sync(db: Db, ownerId: string, body: any) {
  const { data: row } = await db.from("whatsapp_worker").select("command,command_phone").eq("user_id", ownerId).maybeSingle();
  const status = STATUSES.includes(body.status) ? body.status : "error";
  await db.from("whatsapp_worker").upsert({
    user_id: ownerId, status, qr_data_url: clip(body.qr, 20000), pairing_code: clip(body.pairingCode, 20),
    phone: clip(body.phone, 20), last_error: clip(body.error, 300), worker_info: body.worker || {},
    last_seen_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    ...(row?.command ? { command: null, command_phone: null } : {}),
  }, { onConflict: "user_id" });
  let outbox: Array<{ id: string; body: string; wa_id: string; jid: string | null; attachmentName: string | null }> = [];
  if (status === "connected") {
    const { data } = await db.from("messages").select("id,body,attachment_name,metadata,created_at,conversation_id,conversations(wa_id,wa_jid)")
      .eq("user_id", ownerId).eq("channel", "baileys").eq("direction", "outbound").eq("status", "queued").order("created_at").limit(10);
    outbox = (await filterOutbox(db, ownerId, data || [])).map((m: any) => ({ id: m.id, body: m.body, wa_id: m.conversations?.wa_id, jid: m.conversations?.wa_jid || null, attachmentName: m.attachment_name || null }));
    if (outbox.length) await db.from("messages").update({ status: "sending" }).in("id", outbox.map(m => m.id));
  }
  if (!row?.command) await runPending(db, ownerId, 2).catch(e => console.error("runPending", e)); // batched background analysis
  if (!row?.command) await enqueueContinuousLearning(db, ownerId).catch(e => console.error("knowledge learning", e));
  // Fallback daily retention when pg_cron is not enabled (idempotent – safe even if cron also runs).
  if (!row?.command) {
    const { data: st } = await db.from("ai_settings").select("retention_enabled,last_cleanup_at").eq("user_id", ownerId).maybeSingle();
    if (st?.retention_enabled && (!st.last_cleanup_at || Date.now() - new Date(st.last_cleanup_at).getTime() > 26 * 3600_000))
      await db.rpc("crm_run_retention", { p_user: ownerId, p_dry_run: false }).then(({ error }) => error && console.error("retention", error.message));
  }
  return { ok: true, command: row?.command || null, commandPhone: row?.command_phone || null, outbox };
}

async function ack(db: Db, ownerId: string, body: any) {
  if (typeof body.id !== "string") return { ok: false };
  const update: Record<string, unknown> = { status: body.ok ? "sent" : "failed", ...(body.ok ? { attachment: null } : {}) }; // PDF removed once delivered
  if (body.ok && typeof body.externalId === "string") update.external_message_id = `bl_${body.externalId}`;
  if (!body.ok) update.metadata = { source: "admin-approved", error: clip(body.error, 200) };
  await db.from("messages").update(update).eq("id", body.id).eq("user_id", ownerId);
  if (body.ok) {
    const { data: m } = await db.from("messages").select("metadata,conversation_id").eq("id", body.id).single();
    const draftId = m?.metadata?.quotationDraftId;
    if (draftId) {
      const { data: d } = await db.from("quotation_drafts").update({ status: "sent", updated_at: new Date().toISOString() }).eq("id", draftId).eq("user_id", ownerId).select("profile_id").single();
      if (d) await db.from("crm_profiles").update({ stage: "Quotation sent" }).eq("id", d.profile_id).in("stage", ["New inquiry", "Requirements collecting", "Quotation ready"]);
    }
  }
  if (body.ok) await db.from("activity_logs").insert({ user_id: ownerId, action: "whatsapp_qr_reply_sent", details: { messageId: body.id } });
  return { ok: true };
}

async function inbound(db: Db, ownerId: string, body: any) {
  const phone = normalizePhone(String(body.phone || "")).slice(0, 20);
  if (!phone || typeof body.id !== "string") return { ok: false, error: "invalid" };
  const text = (clip(body.text, 4000) || "").trim();
  const type = clip(body.type, 20) || "text";
  const media: Media | null = body.media && typeof body.media.data === "string" && typeof body.media.mimeType === "string" ? { mimeType: body.media.mimeType, data: body.media.data } : null;
  const now = new Date().toISOString();
  const pushName = clip(body.name, 100);
  const jid = clip(body.jid, 100);

  const { data: existing } = await db.from("conversations").select("*").eq("user_id", ownerId).eq("wa_id", phone).maybeSingle();
  // Privacy: chats classified as personal are not stored, unless a clear business inquiry appears.
  if (existing?.ignored) {
    if (body.fromMe || !looksBusiness(text)) return { ok: true, ignored: true };
    await db.from("conversations").update({ ignored: false }).eq("id", existing.id);
  }
  let conversation = existing;
  if (!conversation) {
    const { data, error } = await db.from("conversations").insert({ user_id: ownerId, wa_id: phone, wa_jid: jid, channel: "baileys", customer_name: body.fromMe ? null : pushName || "WhatsApp Customer", last_message_at: now, ai_enabled: true }).select("*").single();
    if (error) throw error; conversation = data;
  } else {
    await db.from("conversations").update({ wa_jid: jid || existing.wa_jid, channel: "baileys", last_message_at: now, updated_at: now, ...(!existing.customer_name && pushName && !body.fromMe ? { customer_name: pushName } : {}) }).eq("id", existing.id);
  }

  const described = !body.fromMe && media ? await describeMedia(db, ownerId, type, media) : null; // media itself is discarded
  const label = type === "audio" ? "Voice note transcript" : "Image";
  const finalBody = type === "text" ? text : [text, described ? `[${label}] ${described}` : `[${type}]`].filter(Boolean).join("\n").slice(0, 4000);
  const { data: saved, error: insertError } = await db.from("messages").insert({
    user_id: ownerId, conversation_id: conversation.id, external_message_id: `bl_${body.id}`, channel: "baileys",
    direction: body.fromMe ? "outbound" : "inbound", message_type: type, body: finalBody, status: body.fromMe ? "sent" : "received",
    metadata: { source: body.fromMe ? "business-phone" : "whatsapp-qr", analysedMedia: Boolean(described) },
  }).select("id").single();
  if (insertError?.code === "23505") return { ok: true, duplicate: true }; // dedupe
  if (insertError || !saved) throw insertError;
  // Incoming substantive messages / media → analyse now (rate limited); everything else is batched.
  const important = !body.fromMe && (Boolean(described) || finalBody.length > 40);
  if (!body.fromMe && (type === "text" || described) && finalBody.trim()) {
    await queueAutoReply(db, ownerId, conversation.id, saved.id, finalBody).catch(e => console.error("auto reply", e instanceof Error ? e.message : "failed"));
  }
  await onNewMessage(db, ownerId, conversation.id, { important });
  return { ok: true };
}

/** Imports only text from WhatsApp's officially available linked-device history.
 * No Gemini call is made here. A selected customer is analysed later in one compact request. */
async function history(db: Db, ownerId: string, body: any) {
  const rows = Array.isArray(body.messages) ? body.messages.slice(0, 100) : [];
  const cleanRows = rows.map((m: any) => {
    const timestamp = Number(m.timestamp);
    const createdAt = Number.isFinite(timestamp) && timestamp > 946684800 && timestamp < Date.now() / 1000 + 86400 ? new Date(timestamp * 1000).toISOString() : new Date().toISOString();
    return {
    id: typeof m.id === "string" ? m.id.slice(0, 160) : "",
    phone: normalizePhone(String(m.phone || "")).slice(0, 20),
    jid: clip(m.jid, 100), name: clip(m.name, 100), text: (clip(m.text, 4000) || "").trim(),
    fromMe: Boolean(m.fromMe), type: clip(m.type, 20) || "text",
    createdAt,
  }; }).filter((m: any) => m.id && m.phone && m.text);
  if (!cleanRows.length) return { ok: true, imported: 0, skipped: 0 };

  const phones = Array.from(new Set<string>(cleanRows.map((m: any) => m.phone)));
  const { data: existingRows } = await db.from("conversations").select("*").eq("user_id", ownerId).in("wa_id", phones);
  const conversations = new Map((existingRows || []).map((c: any) => [c.wa_id, c]));
  const businessPhones = new Set(cleanRows.filter((m: any) => looksBusiness(m.text)).map((m: any) => m.phone));
  let imported = 0, skipped = 0;
  for (const phone of phones) {
    const messages = cleanRows.filter((m: any) => m.phone === phone);
    let conversation: any = conversations.get(phone);
    // Privacy: do not create a stored history for chats with no local business signal.
    if (!conversation && !businessPhones.has(phone)) { skipped += messages.length; continue; }
    const latest = messages.reduce((a: any, b: any) => a.createdAt > b.createdAt ? a : b);
    if (!conversation) {
      const { data, error } = await db.from("conversations").insert({ user_id: ownerId, wa_id: phone, wa_jid: latest.jid, channel: "baileys", customer_name: latest.name || "WhatsApp Customer", last_message_at: latest.createdAt, ai_enabled: true, analysis_pending: false }).select("*").single();
      if (error) throw error; conversation = data; conversations.set(phone, data);
    }
    const payload = messages.map((m: any) => ({ user_id: ownerId, conversation_id: conversation.id, external_message_id: `bl_${m.id}`, channel: "baileys", direction: m.fromMe ? "outbound" : "inbound", message_type: m.type, body: m.text, status: m.fromMe ? "sent" : "received", created_at: m.createdAt, metadata: { source: "whatsapp-history", historical: true } }));
    const { data: inserted, error } = await db.from("messages").upsert(payload, { onConflict: "external_message_id", ignoreDuplicates: true }).select("id");
    if (error) throw error;
    imported += inserted?.length || 0;
    if (inserted?.length) await db.from("conversations").update({ wa_jid: latest.jid || conversation.wa_jid, last_message_at: latest.createdAt > conversation.last_message_at ? latest.createdAt : conversation.last_message_at, analyzed_until: null, last_analysis_at: null, analysis_pending: false, updated_at: new Date().toISOString() }).eq("id", conversation.id).eq("user_id", ownerId);
  }
  return { ok: true, imported, skipped };
}
