"use client";
import { useCallback, useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { Activity, BellRing, Bot, BrainCircuit, CheckCircle2, Clock3, FileText, Flame, History, PauseCircle, Save, Sparkles, TrendingUp, UsersRound, Wallet } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { ago, authPost, lkr } from "@/lib/api-client";
import WhatsAppConnect, { workerOnline, type WorkerState } from "@/components/WhatsAppConnect";
import DataRetention from "@/components/DataRetention";
import AutoReplyToggle from "@/components/AutoReplyToggle";

type Settings = { analysis_enabled: boolean; conversation_analysis: boolean; lead_detection: boolean; customer_updates: boolean; quotation_drafts: boolean; voice_analysis: boolean; image_analysis: boolean; history_analysis: boolean; emergency_stop: boolean; daily_request_limit: number; extraction_instructions: string };
const DEFAULTS: Settings = { analysis_enabled: true, conversation_analysis: true, lead_detection: true, customer_updates: true, quotation_drafts: true, voice_analysis: true, image_analysis: true, history_analysis: false, emergency_stop: false, daily_request_limit: 100, extraction_instructions: "" };
const TOGGLES: Array<[keyof Settings, string, string]> = [
  ["analysis_enabled", "AI Analysis", "Master switch for all Gemini processing"], ["conversation_analysis", "Conversation Analysis", "Summaries, requirements and next actions"],
  ["lead_detection", "Automatic Lead Detection", "Create CRM leads from business chats"], ["customer_updates", "Automatic Customer Updates", "Update profiles when details change"],
  ["quotation_drafts", "Automatic Quotation Drafts", "Draft quotations when scope is ready"], ["voice_analysis", "Voice Note Analysis", "Transcribe Sinhala / English voice notes"],
  ["image_analysis", "Image Analysis", "Read screenshots and reference images"], ["history_analysis", "Historical Conversation Analysis", "Allow analysing stored older chats"],
];
type FollowUp = { id: string; due_at: string; note: string | null; recommended_action: string | null; status: string; profile_id: string | null };

export default function AIAgentModule({ user }: { user: User }) {
  const [s, setS] = useState<Settings>(DEFAULTS);
  const [dirty, setDirty] = useState(false);
  const [worker, setWorker] = useState<WorkerState | null>(null);
  const [gem, setGem] = useState("Not tested");
  const [stats, setStats] = useState({ customers: 0, newLeads: 0, hot: 0, pendingQuotes: 0, confirmed: 0, revenue: 0, usage: 0 });
  const [followUps, setFollowUps] = useState<FollowUp[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [activity, setActivity] = useState<Array<{ id: number; action: string; created_at: string }>>([]);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    const day = new Date(); day.setUTCHours(0, 0, 0, 0);
    const [{ data: set }, { data: profiles }, { data: drafts }, { data: fus }, { data: acts }, { count }] = await Promise.all([
      supabase.from("ai_settings").select("*").eq("user_id", user.id).maybeSingle(),
      supabase.from("crm_profiles").select("id,stage,interest,lead_score,fields,phone"),
      supabase.from("quotation_drafts").select("status,data").not("status", "in", "(superseded,rejected)"),
      supabase.from("follow_ups").select("id,due_at,note,recommended_action,status,profile_id").eq("status", "pending").order("due_at").limit(20),
      supabase.from("activity_logs").select("id,action,created_at").order("created_at", { ascending: false }).limit(10),
      supabase.from("ai_usage").select("id", { count: "exact", head: true }).gte("created_at", day.toISOString()),
    ]);
    if (set && !dirty) setS({ ...DEFAULTS, ...set });
    const p = profiles || [];
    setNames(Object.fromEntries(p.map((x: any) => [x.id, x.fields?.name?.value || "+" + x.phone])));
    setStats({
      customers: p.length, newLeads: p.filter((x: any) => x.stage === "New inquiry").length,
      hot: p.filter((x: any) => x.interest === "high" || x.lead_score >= 70).length,
      pendingQuotes: (drafts || []).filter((d: any) => ["draft", "suggested_update"].includes(d.status)).length,
      confirmed: p.filter((x: any) => ["Confirmed", "Advance paid", "Project started"].includes(x.stage)).length,
      revenue: (drafts || []).filter((d: any) => d.status !== "suggested_update").reduce((t: number, d: any) => t + (Number(d.data?.total) || 0), 0), usage: count || 0,
    });
    setFollowUps((fus || []) as FollowUp[]); setActivity(acts || []);
  }, [user.id, dirty]);
  useEffect(() => { load(); const t = setInterval(load, 20000); return () => clearInterval(t); }, [load]);

  const edit = (patch: Partial<Settings>) => { setS(v => ({ ...v, ...patch })); setDirty(true); };
  const save = async () => {
    const { mode: _mode, ...rest } = s as Settings & { mode?: string }; void _mode; // Auto Reply mode is saved only by its own toggle
    const { error } = await supabase.from("ai_settings").upsert({ user_id: user.id, ...rest, daily_request_limit: Math.max(1, Math.min(5000, Number(s.daily_request_limit) || 100)), updated_at: new Date().toISOString() });
    setMsg(error ? "Save failed: " + error.message : "Settings saved – backend uses them immediately."); if (!error) setDirty(false);
  };
  const testGemini = async () => { setGem("Testing…"); try { const r = await authPost("/api/ai/test"); setGem(r.ok ? `Online · ${r.model}` : "Failed"); } catch (e: any) { setGem("Failed · " + e.message); } };
  const history = async () => { setMsg("Analysing stored history…"); try { const r = await authPost("/api/crm/history", { limit: 3 }); setMsg(`Analysed ${r.analysed} stored conversation(s). Run again for more.`); load(); } catch (e: any) { setMsg(e.message); } };
  const fu = async (id: string, patch: Record<string, unknown>) => { await supabase.from("follow_ups").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id); load(); };
  const online = workerOnline(worker);
  const cards: Array<[any, string, string | number]> = [[UsersRound, "Total customers", stats.customers], [Sparkles, "New leads", stats.newLeads], [Flame, "High-interest leads", stats.hot], [FileText, "Pending quotations", stats.pendingQuotes], [CheckCircle2, "Confirmed projects", stats.confirmed], [Wallet, "Potential revenue", lkr(stats.revenue)]];

  return <section className="page ai-page">
    <div className="ai-hero"><div className="ai-orb"><BrainCircuit/></div><div><span className="eyebrow">WHATSAPP AI CRM</span><h2>AI Control Center</h2><p>Gemini analyses business chats in the background, updates the CRM and drafts quotations. Auto Reply is optional and guarded.</p></div></div>
    <AutoReplyToggle worker={worker}/>
    <div className="cc-status">
      <div><span className={`dot ${online && worker?.status === "connected" ? "ok" : "bad"}`}/><strong>WhatsApp</strong><small>{online ? worker?.status : "worker offline"}{worker?.phone ? ` · +${worker.phone}` : ""}</small></div>
      <div><span className={`dot ${online ? "ok" : "bad"}`}/><strong>Termux heartbeat</strong><small>{ago(worker?.last_seen_at)}</small></div>
      <div><span className={`dot ${gem.startsWith("Online") ? "ok" : "warn"}`}/><strong>Gemini API</strong><small>{gem} <button className="link-btn" onClick={testGemini}>Test</button></small></div>
      <div><Activity size={16}/><strong>AI today</strong><small>{stats.usage} / {s.daily_request_limit} requests</small></div>
    </div>
    <div className="cc-cards">{cards.map(([Icon, label, value]) => <div key={label}><Icon size={18}/><strong>{value}</strong><span>{label}</span></div>)}</div>
    <WhatsAppConnect user={user} onState={setWorker}/>
    <div className="cc-grid">
      <div className="panel">
        <div className="cc-head"><Bot size={18}/><strong>AI controls</strong><button className={s.emergency_stop ? "primary" : "danger-control"} onClick={() => edit({ emergency_stop: !s.emergency_stop })}><PauseCircle size={15}/>{s.emergency_stop ? "Resume AI" : "Emergency stop"}</button></div>
        <div className="toggle-list">{TOGGLES.map(([k, label, hint]) => <label key={k} className="toggle-row"><span><strong>{label}</strong><small>{hint}</small></span><input type="checkbox" className="switch" checked={Boolean(s[k])} onChange={e => edit({ [k]: e.target.checked } as Partial<Settings>)}/></label>)}</div>
        <label className="cc-field">Daily AI request limit<input type="number" min={1} max={5000} value={s.daily_request_limit} onChange={e => edit({ daily_request_limit: Number(e.target.value) })}/></label>
        <label className="cc-field">AI extraction instructions<textarea rows={4} value={s.extraction_instructions} placeholder="e.g. Treat 'site ekak' as Website Development. Budget is always in LKR." onChange={e => edit({ extraction_instructions: e.target.value })}/></label>
        <div className="wa-actions"><button className="primary" disabled={!dirty} onClick={save}><Save size={15}/>Save settings</button><button className="secondary" disabled={!s.history_analysis} onClick={history}><History size={15}/>Analyse stored history</button></div>
        <small className="muted">{msg || "Quotations are never sent automatically. Auto Reply only answers live business inquiries when switched ON."}</small>
      </div>
      <div className="panel">
        <div className="cc-head"><BellRing size={18}/><strong>Follow-up reminders</strong><span className="badge">{followUps.length}</span></div>
        {followUps.length ? followUps.map(f => <div key={f.id} className={`fu-row ${new Date(f.due_at) < new Date() ? "overdue" : ""}`}>
          <div><strong>{(f.profile_id && names[f.profile_id]) || "Customer"}</strong><small><Clock3 size={12}/> {new Date(f.due_at).toLocaleString("en-LK", { dateStyle: "medium", timeStyle: "short" })}</small><p>{f.note}</p>{f.recommended_action && <em>→ {f.recommended_action}</em>}</div>
          <div className="fu-actions"><button onClick={() => fu(f.id, { status: "done" })}>Done</button><button onClick={() => fu(f.id, { due_at: new Date(Date.now() + 86400000).toISOString() })}>+1 day</button><button onClick={() => fu(f.id, { status: "dismissed" })}>Dismiss</button></div>
        </div>) : <p className="muted">No pending follow-ups.</p>}
        <div className="cc-head" style={{ marginTop: 18 }}><TrendingUp size={18}/><strong>Recent activity</strong></div>
        {activity.map(a => <div key={a.id} className="act-row"><span>{a.action.replace(/_/g, " ")}</span><small>{ago(a.created_at)}</small></div>)}
      </div>
      <DataRetention user={user}/>
    </div>
  </section>;
}
