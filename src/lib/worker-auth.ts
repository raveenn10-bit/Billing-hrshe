import { createHmac, timingSafeEqual } from "node:crypto";

/** Verifies the HMAC-SHA256 signature sent by the Termux worker (timestamp.body, 5 min window). */
export function verifyWorker(raw: string, ts: string | null, signature: string | null) {
  const secret = process.env.WA_WORKER_SECRET;
  if (!secret || secret.length < 32 || !ts || !signature || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  if (!/^\d{13}$/.test(ts) || Math.abs(Date.now() - Number(ts)) > 5 * 60 * 1000) return false;
  const expected = createHmac("sha256", secret).update(`${ts}.${raw}`).digest();
  return timingSafeEqual(Buffer.from(signature, "hex"), expected);
}
