export async function sendWhatsAppText(to: string, body: string) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneId) throw new Error("WhatsApp production credentials are not configured");
  const response = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { preview_url: false, body } }),
  });
  const raw = await response.json() as { messages?: Array<{ id: string }> };
  if (!response.ok) throw new Error(`Meta API error (${response.status})`);
  const id = raw.messages?.[0]?.id;
  if (!id) throw new Error("Meta API did not return a message ID");
  return { id, raw };
}
