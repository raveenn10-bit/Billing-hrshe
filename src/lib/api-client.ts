import { supabase } from "@/lib/supabase";
export async function authPost(path: string, body: unknown = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
  return json;
}
export const ago = (iso?: string | null) => { if (!iso) return "—"; const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`; };
export const lkr = (n: number) => "LKR " + Math.round(n || 0).toLocaleString("en-LK");
