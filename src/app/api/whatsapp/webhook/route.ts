import { createHmac, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { onNewMessage } from "@/lib/crm-intel";
import { normalizePhone } from "@/lib/crm-merge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const secret = process.env.WHATSAPP_VERIFY_TOKEN;
  if (secret && query.get("hub.mode") === "subscribe" && query.get("hub.verify_token") === secret && query.has("hub.challenge"))
    return new Response(query.get("hub.challenge")!, { status: 200, headers: { "Content-Type": "text/plain" } });
  return new Response("Forbidden", { status: 403 });
}

function verifySignature(raw: string, received: string | null, secret: string) {
  if (!received || !/^sha256=[a-f0-9]{64}$/i.test(received)) return false;
  const digest = createHmac("sha256", secret).update(raw).digest("hex");
  return timingSafeEqual(Buffer.from(received.slice(7), "hex"), Buffer.from(digest, "hex"));
}

export async function POST(request: NextRequest) {
  const secret = process.env.META_APP_SECRET;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const ownerId = process.env.CRM_OWNER_USER_ID || process.env.WORKSPACE_OWNER_USER_ID;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!secret || !supabaseUrl || !serviceRole || !ownerId || !phoneId)
    return NextResponse.json({ error: "Webhook not configured" }, { status: 503 });
  const raw = await request.text();
  if (!verifySignature(raw, request.headers.get("x-hub-signature-256"), secret))
    return NextResponse.json({ error: "Invalid signature" }, { status: 403 });

  let payload: any;
  try { payload = JSON.parse(raw); } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }
  if (payload.object !== "whatsapp_business_account") return NextResponse.json({ ok: true });

  const db = createClient(supabaseUrl, serviceRole, { auth: { persistSession: false, autoRefreshToken: false } });
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      if (change.field !== "messages") continue;
      const value = change.value || {};
      if (String(value.metadata?.phone_number_id || "") !== phoneId) continue;
      for (const receipt of value.statuses || []) await db.from("messages").update({ status: receipt.status }).eq("external_message_id", receipt.id).eq("user_id", ownerId);
      const names = new Map<string, string>((value.contacts || []).map((c: any) => [String(c.wa_id), String(c.profile?.name || "")]));
      for (const message of value.messages || []) {
        if (message.type !== "text" || !message.id || !message.from) continue;
        const body = String(message.text?.body || "").trim().slice(0, 2000);
        if (!body) continue;
        const phone = normalizePhone(String(message.from));
        const profileName = names.get(String(message.from)) || "WhatsApp Customer";
        const now = new Date().toISOString();
        const { data: existing } = await db.from("conversations").select("id,customer_name,ignored").eq("user_id", ownerId).eq("wa_id", phone).maybeSingle();
        if (existing?.ignored) continue;
        let conversationId = existing?.id as string | undefined;
        if (!conversationId) {
          const { data, error } = await db.from("conversations").insert({ user_id: ownerId, wa_id: phone, customer_name: profileName, channel: "meta", ai_enabled: false, last_message_at: now }).select("id").single();
          if (error || !data) continue; conversationId = data.id;
        } else await db.from("conversations").update({ last_message_at: now, updated_at: now }).eq("id", conversationId);
        const { error: messageError } = await db.from("messages").insert({ user_id: ownerId, conversation_id: conversationId, external_message_id: String(message.id), direction: "inbound", channel: "meta", message_type: "text", body, status: "received" });
        if (messageError) continue; // duplicate delivery (23505) or write error
        // Background analysis only – this endpoint never sends WhatsApp messages.
        await onNewMessage(db, ownerId, conversationId!, { important: body.length > 40 }).catch(e => console.error("analysis", e));
      }
    }
  }
  return NextResponse.json({ ok: true });
}
