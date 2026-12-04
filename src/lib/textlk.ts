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
  const unicode = /[^\x00-\x7F]/.test(message);
  const single = unicode ? 70 : 160;
  const multi = unicode ? 67 : 153;
  return { unicode, characters: message.length, units: message.length <= single ? 1 : Math.ceil(message.length / multi) };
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
  { event_type:"quotation_created", language:"english", body:"Hi {customer_name}, quotation {document_number} for LKR {total_amount} is ready: {secure_link} - Harsh Apex" },
  { event_type:"invoice_created", language:"english", body:"Hi {customer_name}, invoice {document_number} for LKR {total_amount} is ready: {secure_link} - Harsh Apex" },
  { event_type:"payment_received", language:"english", body:"Payment received: LKR {paid_amount}. Balance: LKR {balance}. Invoice {document_number}: {secure_link} - Harsh Apex" },
  { event_type:"due_reminder", language:"english", body:"Reminder: LKR {balance} is due for {document_number}. View: {secure_link} - Harsh Apex" },
  { event_type:"quotation_created", language:"singlish", body:"Hi {customer_name}, oyage quotation {document_number} LKR {total_amount} ready: {secure_link} - Harsh Apex" },
  { event_type:"invoice_created", language:"singlish", body:"Hi {customer_name}, invoice {document_number} LKR {total_amount} ready: {secure_link} - Harsh Apex" },
  { event_type:"quotation_created", language:"sinhala", body:"{customer_name}, ඔබගේ {document_number} මිල ගණන් පත්‍රය සූදානම්: {secure_link} - Harsh Apex" },
  { event_type:"invoice_created", language:"sinhala", body:"{customer_name}, ඔබගේ {document_number} ඉන්වොයිසිය සූදානම්: {secure_link} - Harsh Apex" },
];

export function renderTemplate(template: string, values: Record<string,string|number>) {
  return template.replace(/\{([a-z_]+)\}/gi, (_, key) => String(values[key] ?? ""));
}
