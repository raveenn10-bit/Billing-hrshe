import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "crypto";

export const TEXTLK_API_URL = process.env.TEXTLK_API_URL || "https://app.text.lk/api/v3";
export const DEMO_SENDER = { id: "TextLKDemo", reference: "6b12cfd4c6bc7" };
export const PRODUCTION_SENDER = { id: "Harsh Apex", reference: "6b12d071eb796" };

export function normalizePhone(value: string) {
  const clean = value.replace(/[^\d+]/g, "");
  if (/^0\d{9}$/.test(clean)) return `94${clean.slice(1)}`;
  if (/^94\d{9}$/.test(clean)) return clean;
  if (/^\+94\d{9}$/.test(clean)) return clean.slice(1);
  if (/^\+[1-9]\d{7,14}$/.test(clean)) return clean.slice(1);
  if (/^[1-9]\d{7,14}$/.test(clean)) return clean;
  throw new Error("Enter a valid Sri Lankan or international phone number");
}

export function smsUnits(message: string) {
  const basic = "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
  const ext = "^{}\\[~]|€";
  let septets=0, unicode=false;
  for(const char of message){ if(basic.includes(char)) septets++; else if(ext.includes(char)) septets+=2; else {unicode=true;break;} }
  const length=unicode?Array.from(message).length:septets, single=unicode?70:160, multi=unicode?67:153;
  return { unicode, encoding:unicode?"Unicode":"GSM-7", characters:Array.from(message).length, units:length<=single?1:Math.ceil(length/multi) };
}

export function messageHash(userId: string, recipient: string, message: string) {
  return createHash("sha256").update(`${userId}|${recipient}|${message.trim()}`).digest("hex");
}

function encryptionKey() {
  const secret = process.env.SMS_SETTINGS_ENCRYPTION_KEY;
  if (!secret) throw new Error("SMS settings encryption key is not configured");
  return createHash("sha256").update(secret).digest();
}

export function encryptToken(token: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(".");
}

export function decryptToken(value?: string | null) {
  if (!value) return null;
  const [version, iv, tag, data] = value.split(".");
  if (version !== "v1" || !iv || !tag || !data) throw new Error("Stored SMS token is invalid");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}

export function getApiToken(encrypted?: string | null) {
  return decryptToken(encrypted) || process.env.TEXTLK_API_TOKEN || null;
}

export async function sendTextLk(token: string, input: { recipient: string; senderId: string; message: string }) {
  const response = await fetch(`${TEXTLK_API_URL.replace(/\/$/, "")}/sms/send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ recipient: input.recipient, sender_id: input.senderId, type: "plain", message: input.message }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => ({}));
  const ok = response.ok && (data?.status === "success" || data?.status === true);
  return { ok, status: response.status, data, providerId: data?.data?.uid || data?.data?.id || null };
}

export function makeDocumentToken(payload: { userId: string; documentNumber: string; expires: number }) {
  const raw = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const secret = process.env.SMS_LINK_SECRET;
  if (!secret) throw new Error("Secure document link secret is not configured");
  const signature = createHmac("sha256", secret).update(raw).digest("base64url");
  return `${raw}.${signature}`;
}

export function verifyDocumentToken(token: string) {
  const [raw, signature] = token.split(".");
  const secret = process.env.SMS_LINK_SECRET;
  if (!raw || !signature || !secret) throw new Error("Invalid secure link");
  const expected = createHmac("sha256", secret).update(raw).digest("base64url");
  if (signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) throw new Error("Invalid secure link");
  const payload = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  if (!payload?.userId || !payload?.documentNumber || Number(payload.expires) < Date.now()) throw new Error("This secure link has expired");
  return payload as { userId: string; documentNumber: string; expires: number };
}

export const defaultTemplates = [
  {"event_type":"christmas_special_offer_2026","language":"english","name":"Christmas Special Offer","category":"Christmas 2026","body":"Christmas Special! Get exclusive festive offers on Websites, POS, ERP & Digital Solutions. Contact Harsh Apex Digital Solutions today! 0770663154"},
  {"event_type":"christmas_premium_offer_2026","language":"english","name":"Premium Christmas Promotion","category":"Christmas 2026","body":"Celebrate Christmas with a digital upgrade! Unlock festive offers for your business with Harsh Apex Digital Solutions. Call 0770663154."},
  {"event_type":"christmas_customer_wishes_2026","language":"english","name":"Existing Customer Christmas Wishes","category":"Christmas 2026","body":"Merry Christmas! Thank you for trusting Harsh Apex Digital Solutions. Wishing you and your business a joyful and successful festive season!"},
  {"event_type":"christmas_sinhala_offer_2026","language":"sinhala","name":"Sinhala Christmas Offer","category":"Christmas 2026","body":"මෙවර නත්තලට ඔබේ ව්‍යාපාරය Digital කරමු! Website, POS සහ ERP සඳහා විශේෂ නත්තල් දීමනා. Harsh Apex Digital Solutions - 0770663154"},
  {event_type:"quotation_created",language:"english",name:"Quotation Created",category:"Billing",body:"Dear {customer_name}, your quotation {quotation_number} for LKR {total_amount} is ready. View: {secure_link} - Harsh Apex"},
  {event_type:"invoice_created",language:"english",name:"Invoice Created",category:"Billing",body:"Dear {customer_name}, invoice {invoice_number} for LKR {total_amount} is ready. View: {secure_link} - Harsh Apex"},
  {event_type:"advance_payment_received",language:"english",name:"Advance Payment Received",category:"Payments",body:"Thank you, {customer_name}. Your advance of LKR {paid_amount} has been received. Balance: LKR {balance}. - Harsh Apex"},
  {event_type:"full_payment_received",language:"english",name:"Full Payment Received",category:"Payments",body:"Dear {customer_name}, your full payment of LKR {total_amount} has been received. Thank you for choosing Harsh Apex!"},
  {event_type:"outstanding_reminder",language:"english",name:"Outstanding Payment Reminder",category:"Reminders",body:"Dear {customer_name}, your outstanding balance is LKR {balance}. Kindly arrange payment at your convenience. - Harsh Apex"},
  {event_type:"due_reminder",language:"english",name:"Payment Due Reminder",category:"Reminders",body:"Dear {customer_name}, your payment of LKR {balance} is due on {due_date}. Thank you. - Harsh Apex"},
  {event_type:"project_started",language:"english",name:"Project Started",category:"Projects",body:"Dear {customer_name}, your project has officially started. Our team will keep you updated throughout the process. - Harsh Apex"},
  {event_type:"project_completed",language:"english",name:"Project Completed",category:"Projects",body:"Great news, {customer_name}! Your project is complete. Thank you for trusting Harsh Apex Digital Solutions."},
  {event_type:"website_launched",language:"english",name:"Website Launched",category:"Projects",body:"Congratulations! Your website is officially live: {website_url}. Thank you for choosing Harsh Apex Digital Solutions."},
  {event_type:"service_renewal",language:"english",name:"Service Renewal Reminder",category:"Reminders",body:"Dear {customer_name}, your {service_name} is due for renewal on {renewal_date}. Contact Harsh Apex for assistance."},
  {event_type:"thank_you_general",language:"english",name:"General Customer Appreciation",category:"Thank You",body:"Thank you for choosing Harsh Apex Digital Solutions. We appreciate your trust and look forward to supporting your business growth."},
  {event_type:"thank_you_premium",language:"english",name:"Premium Branded Thank You",category:"Thank You",body:"Thank you for trusting Harsh Apex Digital Solutions. Your success is our priority. Let's grow together! harshapex.com.lk"},
  {event_type:"thank_you_personal",language:"english",name:"Personalized Thank You",category:"Thank You",body:"Dear {customer_name}, thank you for choosing Harsh Apex Digital Solutions. We truly appreciate your business and trust."},
  {event_type:"thank_you_project",language:"english",name:"Project Completion Thank You",category:"Thank You",body:"Thank you for trusting Harsh Apex with your project. We wish your business continued success! harshapex.com.lk"},
];

export function renderTemplate(template: string, values: Record<string,string|number>) {
  return template.replace(/\{([a-z_]+)\}/gi, (_, key) => String(values[key] ?? ""));
}
