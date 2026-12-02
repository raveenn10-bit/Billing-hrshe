import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase-admin";
import { sendWhatsAppText } from "@/lib/whatsapp";

export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    const { admin, user } = await requireUser(request);
    const { conversationId, text, document, quotationDraftId } = await request.json();
    const doc = document && typeof document.base64 === "string" && /^[A-Za-z0-9+/=]+$/.test(document.base64.slice(0, 200)) && document.base64.length < 4_000_000 ? { base64: document.base64 as string, filename: String(document.filename || "quotation.pdf").replace(/[^\w.\-]/g, "_").slice(0, 80) } : null;
    if (!conversationId || typeof text !== "string" || !text.trim() || text.length > 4096) return NextResponse.json({ error: "Invalid message" }, { status: 400 });
    const { data: conversation } = await admin.from("conversations").select("id,wa_id,user_id,channel").eq("id", conversationId).eq("user_id", user.id).single();
    if (!conversation) return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    if (conversation.channel === "baileys") {
      // QR-linked device: queue for the Termux worker (human-approved reply).
      const { data: message, error } = await admin.from("messages").insert({ user_id: user.id, conversation_id: conversation.id, direction: "outbound", channel: "baileys", message_type: doc ? "document" : "text", body: text.trim(), status: "queued", attachment: doc?.base64 ?? null, attachment_name: doc?.filename ?? null, metadata: { source: "admin-approved", quotationDraftId: typeof quotationDraftId === "string" ? quotationDraftId : null } }).select("id,status").single();
      if (typeof quotationDraftId === "string") await admin.from("quotation_drafts").update({ status: "approved", updated_at: new Date().toISOString() }).eq("id", quotationDraftId).eq("user_id", user.id);
      if (error) throw error;
      await admin.from("activity_logs").insert({ user_id: user.id, action: "whatsapp_qr_reply_approved", details: { conversationId } });
      return NextResponse.json({ message, queued: true });
    }
    if (doc) return NextResponse.json({ error: "PDF sending works through the WhatsApp QR worker. For Meta conversations download the PDF and share it manually." }, { status: 400 });
    const sent = await sendWhatsAppText(conversation.wa_id, text.trim());
    const { data: message, error } = await admin.from("messages").insert({ user_id: user.id, conversation_id: conversation.id, external_message_id: sent.id, direction: "outbound", message_type: "text", body: text.trim(), status: "sent", metadata: { source: "admin-approved" } }).select("*").single();
    if (error) throw error;
    await admin.from("activity_logs").insert({ user_id: user.id, action: "whatsapp_reply_sent", details: { conversationId } });
    return NextResponse.json({ message });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Request failed";
    return NextResponse.json({ error: message }, { status: message === "Unauthorized" ? 401 : 500 });
  }
}
