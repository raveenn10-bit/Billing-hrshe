// Signed HTTPS client for the Vercel worker API. Requests carry an HMAC-SHA256 signature
// over timestamp + body using WA_WORKER_SECRET; the Supabase service key never leaves Vercel.
import { createHmac } from "node:crypto";

export function createApi(baseUrl, secret) {
  if (!baseUrl?.startsWith("https://") && !baseUrl?.startsWith("http://localhost")) throw new Error("API_BASE_URL must be an https:// URL");
  if (!secret || secret.length < 32) throw new Error("WA_WORKER_SECRET must be at least 32 characters");
  const root = baseUrl.replace(/\/+$/, "");
  return async function call(action, payload = {}) {
    const body = JSON.stringify(payload);
    const ts = String(Date.now());
    const signature = createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
    const headers = { "Content-Type": "application/json", "x-worker-timestamp": ts, "x-worker-signature": signature };
    if (process.env.VERCEL_BYPASS_TOKEN) headers["x-vercel-protection-bypass"] = process.env.VERCEL_BYPASS_TOKEN;
    const res = await fetch(`${root}/api/worker/${action}`, { method: "POST", headers, body, signal: AbortSignal.timeout(60000) });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = { error: text.slice(0, 200) }; }
    if (!res.ok) throw new Error(`API ${action} ${res.status}: ${json.error || "request failed"}`);
    return json;
  };
}
