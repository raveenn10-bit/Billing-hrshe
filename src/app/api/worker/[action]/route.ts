import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { verifyWorker } from "@/lib/worker-auth";
import { runAgent, type AgentMedia } from "@/lib/ai-agent";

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
  let outbox: Array<{ id: string; body: string; wa_id: string; jid: string | null }> = [];
  if (status === "connected") {
    const { data } = await db.from("messages").select("id,body,conversations(wa_id,wa_jid)")
      .eq("user_id", ownerId).eq("channel", "baileys").eq("direction", "outbound").eq("status", "queued").order("created_at").limit(10);
    outbox = (data || []).map((m: any) => ({ id: m.id, body: m.body, wa_id: m.conversations?.wa_id, jid: m.conversations?.wa_jid || null }));
    if (outbox.length) await db.from("messages").update({ status: "sending" }).in("id", outbox.map(m => m.id));
  }
  return { ok: true, command: row?.command || null, commandPhone: row?.command_phone || null, outbox };
}

async function ack(db: Db, ownerId: string, body: any) {
  if (typeof body.id !== "string") return { ok: false };
  const update: Record<string, unknown> = { status: body.ok ? "sent" : "failed" };
  if (body.ok && typeof body.externalId === "string") update.external_message_id = `bl_${body.externalId}`;
  if (!body.ok) update.metadata = { source: "admin-approved", error: clip(body.error, 200) };
  await db.from("messages").update(update).eq("id", body.id).eq("user_id", ownerId);
  if (body.ok) await db.from("activity_logs").insert({ user_id: ownerId, action: "whatsapp_qr_reply_sent", details: { messageId: body.id } });
  return { ok: true };
}

async function inbound(db: Db, ownerId: string, body: any) {
  const phone = String(body.phone || "").replace(/\D/g, "").slice(0, 20);
  if (!phone || typeof body.id !== "string") return { ok: false, error: "invalid" };
  const text = (clip(body.text, 4000) || "").trim();
  const type = clip(body.type, 20) || "text";
  const media: AgentMedia | null = body.media && typeof body.media.data === "string" && typeof body.media.mimeType === "string" ? { mimeType: body.media.mimeType, data: body.media.data } : null;
  const now = new Date().toISOString();
  const pushName = clip(body.name, 100);
  const jid = clip(body.jid, 100);

  // conversation (keep existing name / data, never delete)
  const { data: existing } = await db.from("conversations").select("*").eq("user_id", ownerId).eq("wa_id", phone).maybeSingle();
  let conversation = existing;
  if (!conversation) {
    const { data, error } = await db.from("conversations").insert({ user_id: ownerId, wa_id: phone, wa_jid: jid, channel: "baileys", customer_name: body.fromMe ? null : pushName || "WhatsApp Customer", last_message_at: now }).select("*").single();
    if (error) throw error; conversation = data;
  } else {
    await db.from("conversations").update({ wa_jid: jid || existing.wa_jid, channel: "baileys", last_message_at: now, updated_at: now, ...(!existing.customer_name && pushName && !body.fromMe ? { customer_name: pushName } : {}) }).eq("id", existing.id);
  }

  const placeholder = type === "text" ? text : `${text ? text + "\n" : ""}[${type}]`;
  const { data: saved, error: insertError } = await db.from("messages").insert({
    user_id: ownerId, conversation_id: conversation.id, external_message_id: `bl_${body.id}`, channel: "baileys",
    direction: body.fromMe ? "outbound" : "inbound", message_type: type, body: placeholder, status: body.fromMe ? "sent" : "received",
    metadata: { source: body.fromMe ? "phone" : "whatsapp-qr", hasMedia: Boolean(media) },
  }).select("id").single();
  if (insertError?.code === "23505") return { ok: true, duplicate: true };
  if (insertError || !saved) throw insertError;
  if (body.fromMe) return { ok: true };

  const { data: settings } = await db.from("ai_settings").select("*").eq("user_id", ownerId).maybeSingle();
  if (settings?.emergency_stop || settings?.mode === "manual" || conversation.human_takeover || conversation.ai_enabled === false) return { ok: true, ai: false };
  const day = new Date(); day.setUTCHours(0, 0, 0, 0);
  const { count } = await db.from("ai_usage").select("id", { count: "exact", head: true }).eq("user_id", ownerId).gte("created_at", day.toISOString());
  if ((count || 0) >= (settings?.daily_request_limit || 100)) return { ok: true, ai: false, reason: "daily limit" };

  const [{ data: kb }, { data: recent }] = await Promise.all([
    db.from("knowledge_base").select("title,content,approved_price").eq("user_id", ownerId).eq("active", true).limit(30),
    db.from("messages").select("direction,body").eq("conversation_id", conversation.id).neq("id", saved.id).order("created_at", { ascending: false }).limit(10),
  ]);
  const history = (recent || []).reverse().map(m => `${m.direction === "inbound" ? "Customer" : "Harsh Apex"}: ${(m.body || "").slice(0, 400)}`).join("\n");
  const knowledge = (kb || []).map(k => `${k.title}: ${k.content}${k.approved_price == null ? "" : ` | Approved price LKR ${k.approved_price}`}`).join("\n");
  const agent = await runAgent(text, knowledge, settings?.system_instructions, { media, history });

  const finalBody = agent.transcript ? `${placeholder}\n${type === "audio" ? "Transcript" : "Note"}: ${agent.transcript}`.slice(0, 4000) : placeholder;
  await db.from("messages").update({ body: finalBody, ai_suggestion: agent.reply, metadata: { source: "whatsapp-qr", hasMedia: Boolean(media), extraction: agent.customer } }).eq("id", saved.id);
  await db.from("conversations").update({ summary: agent.summary, ...(agent.customer?.name ? { customer_name: agent.customer.name } : {}), lead_status: agent.isLead ? "qualified" : conversation.lead_status, updated_at: now }).eq("id", conversation.id);
  if (agent.usage) await db.from("ai_usage").insert({ user_id: ownerId, provider: "gemini", model: agent.usage.model, input_tokens: agent.usage.inputTokens, output_tokens: agent.usage.outputTokens });

  // CRM lead capture (same table as the Meta webhook); approval is still required before any reply is sent.
  if (agent.isLead) {
    const c = agent.customer || {};
    const budget = c.budget ? Number(String(c.budget).replace(/[^0-9.]/g, "")) || null : null;
    const update = { service: (c.requestedService || "").slice(0, 100), summary: (agent.summary || "").slice(0, 350), last_message_id: `bl_${body.id}`, last_message_at: now, updated_at: now };
    const { data: lead } = await db.from("whatsapp_leads").select("id").eq("owner_id", ownerId).eq("phone", phone).maybeSingle();
    if (lead) await db.from("whatsapp_leads").update(update).eq("id", lead.id).eq("owner_id", ownerId);
    else await db.from("whatsapp_leads").insert({ owner_id: ownerId, phone, status: "new", contact_name: c.name || pushName || "WhatsApp Lead", business_name: c.businessName || "", budget_lkr: budget, ...update });
  }
  return { ok: true, ai: true };
}
