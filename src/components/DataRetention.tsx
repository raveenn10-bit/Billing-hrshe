"use client";
import { useCallback, useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { Archive, CalendarClock, Database, Eye, ShieldCheck, Trash2, Trophy } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { ago, authPost } from "@/lib/api-client";

type PlanRow = { phone: string; name: string | null; action: string; reason?: string; messages: number; last_activity: string; profile_id: string | null };
const nextRun = () => { const d = new Date(); d.setUTCHours(20, 15, 0, 0); if (d <= new Date()) d.setUTCDate(d.getUTCDate() + 1); return d; }; // pg_cron '15 20 * * *' UTC

export default function DataRetention({ user }: { user: User }) {
  const [st, setSt] = useState<any>({ retention_enabled: false, retention_days: 14, retention_previewed_at: null, last_cleanup: {}, last_cleanup_at: null });
  const [usage, setUsage] = useState<any>(null);
  const [plan, setPlan] = useState<PlanRow[] | null>(null);
  const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const { data } = await supabase.from("ai_settings").select("retention_enabled,retention_days,retention_previewed_at,last_cleanup,last_cleanup_at").eq("user_id", user.id).maybeSingle();
    if (data) setSt(data);
    authPost("/api/crm/storage").then(setUsage).catch(e => setMsg(e.message));
  }, [user.id]);
  useEffect(() => { load(); }, [load]);
  const save = async (patch: any) => { const v = { ...st, ...patch }; setSt(v); const { error } = await supabase.from("ai_settings").upsert({ user_id: user.id, retention_enabled: v.retention_enabled, retention_days: v.retention_days, updated_at: new Date().toISOString() }); setMsg(error ? error.message : "Saved"); };
  const preview = async () => { setBusy(true); try { const r = await authPost("/api/crm/retention-preview"); setPlan(r.plan || []); setMsg(`Preview: ${(r.plan || []).filter((x: PlanRow) => x.action !== "keep").length} conversation(s) would be cleaned, ${(r.plan || []).filter((x: PlanRow) => x.action === "keep").length} kept.`); load(); } catch (e: any) { setMsg(e.message); } setBusy(false); };
  const runNow = async () => { if (!confirm("Run cleanup now? Deleted chat history cannot be restored (your WhatsApp app is not affected).")) return; setBusy(true); try { await authPost("/api/crm/retention-run"); setPlan(null); setMsg("Cleanup completed"); load(); } catch (e: any) { setMsg(e.message); } setBusy(false); };
  const mark = async (row: PlanRow, patch: Record<string, unknown>) => { if (!row.profile_id) return; await supabase.from("crm_profiles").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", row.profile_id); preview(); };
  const lc = st.last_cleanup || {};
  return <div className="panel">
    <div className="cc-head"><Database size={18}/><strong>Data retention</strong><span className="badge">{st.retention_enabled ? "Auto cleanup ON" : "OFF"}</span></div>
    <p className="muted">Inactive WhatsApp chats, unsuccessful leads and AI analysis are removed from this app after the retention period. Quotations, invoices, payments and Won client contact details are always kept. Your WhatsApp app is never touched.</p>
    <label className="toggle-row"><span><strong>Automatic cleanup</strong><small>{st.retention_previewed_at ? `Last preview ${ago(st.retention_previewed_at)}` : "Run a preview before enabling"}</small></span><input type="checkbox" className="switch" disabled={!st.retention_previewed_at} checked={st.retention_enabled} onChange={e => save({ retention_enabled: e.target.checked })}/></label>
    <label className="cc-field">Retention period (days)<input type="number" min={7} max={365} value={st.retention_days} onChange={e => setSt({ ...st, retention_days: Number(e.target.value) })} onBlur={() => save({ retention_days: Math.max(7, Math.min(365, st.retention_days || 14)) })}/></label>
    <div className="cc-cards rt-cards">
      <div><Database size={16}/><strong>{usage ? `${usage.messages}` : "…"}</strong><span>messages · {usage ? (usage.message_bytes / 1024).toFixed(0) : 0} KB</span></div>
      <div><Archive size={16}/><strong>{usage?.conversations ?? "…"}</strong><span>conversations</span></div>
      <div><Trophy size={16}/><strong>{usage?.won_clients ?? "…"}</strong><span>Won clients</span></div>
      <div><CalendarClock size={16}/><strong className="small">{st.retention_enabled ? nextRun().toLocaleString("en-LK", { dateStyle: "medium", timeStyle: "short" }) : "—"}</strong><span>next cleanup {usage && !usage.schedule ? "(worker fallback)" : ""}</span></div>
    </div>
    {st.last_cleanup_at && <small className="muted">Last cleanup {ago(st.last_cleanup_at)}: {lc.conversations_deleted ?? 0} chats, {lc.messages_deleted ?? 0} messages, {lc.leads_deleted ?? 0} leads deleted · {lc.clients_archived ?? 0} archived · {lc.kept_protected ?? 0} kept</small>}
    <div className="wa-actions" style={{ marginTop: 10 }}><button className="secondary" disabled={busy} onClick={preview}><Eye size={15}/>Preview cleanup</button><button className="danger-control" disabled={busy || !st.retention_enabled} onClick={runNow}><Trash2 size={15}/>Run now</button><small className="muted">{msg}</small></div>
    {plan && <div className="rt-plan">{plan.length ? plan.map((r, i) => <div key={i} className={`act-row ${r.action === "keep" ? "" : "rt-del"}`}>
      <span><strong>{r.name || "+" + r.phone}</strong> · {r.messages} msgs · {ago(r.last_activity)}<br/><small>{r.action === "keep" ? `Keep – ${r.reason}` : r.action}</small></span>
      {r.profile_id && <span className="row-actions"><button onClick={() => mark(r, { is_won: true, won_at: new Date().toISOString() })}><Trophy size={13}/>Mark Won</button><button onClick={() => mark(r, { retention_protected: true })}><ShieldCheck size={13}/>Protect</button></span>}
    </div>) : <p className="muted">Nothing is old enough to clean.</p>}</div>}
  </div>;
}
