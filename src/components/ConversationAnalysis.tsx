"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, BadgeCheck, CheckCircle2, ClipboardList, FilePlus2, FileText, HelpCircle, MessageCircle, RefreshCw, Search, Send, ShieldCheck, Sparkles, Target } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { ago, authPost, lkr } from "@/lib/api-client";
import { calcTotals } from "@/lib/quote-math";

const CATEGORIES = ["Website Development", "E-commerce", "POS Systems", "ERP Systems", "WhatsApp AI Solutions", "UI/UX Design", "Graphic Design", "Other Services"];
const STAGES = ["New inquiry", "Requirements collecting", "Quotation ready", "Quotation sent", "Negotiating", "Confirmed", "Advance paid", "Project started", "Completed", "Lost"];
const FIELD_LABELS: Record<string, string> = { name: "Customer name", business_name: "Business name", email: "Email", address: "Business address", website: "Website / domain", requested_service: "Requested service", project_requirements: "Project requirements", required_features: "Required features", budget: "Initial budget", quoted_price: "First offer", negotiated_price: "Negotiated price", agreed_price: "Final agreed price", advance_percent: "Advance %", delivery_date: "Expected delivery", special_requirements: "Special requirements", additional_services: "Additional agreed services" };
const PRICING = ["budget", "quoted_price", "negotiated_price", "agreed_price", "advance_percent"];
const SRC: Record<string, string> = { customer_statement: "Customer said", business_offer: "Business offer", confirmed_agreement: "Agreed", ai_suggestion: "AI suggestion", manual: "Manual" };

type Field = { value: string; confidence: number; sources: string[]; source_type: string; verified?: boolean };
type Profile = { id: string; phone: string; conversation_id: string | null; category: string; stage: string; stage_suggestion: string | null; stage_evidence: string | null; lead_score: number; interest: string; intent: string | null; quotation_readiness: number; fields: Record<string, Field>; requirements: Array<{ item: string; status: string; sources: string[] }>; missing_info: string[]; open_questions: string[]; summary: string | null; next_action: string | null; change_log: Array<{ field: string; from: string | null; to: string; at: string }>; last_message_at: string | null; is_won?: boolean; retention_protected?: boolean; archived_at?: string | null; pricing?: any; payments?: Array<{ amount: number; source: string | null; verified: boolean; note?: string; verified_at?: string }>; price_mentions?: Array<{ raw_text: string; kind: string; by: string; source: string }> };
type Msg = { id: string; direction: string; body: string | null; message_type: string; created_at: string };
type Draft = { id: string; project_key: string; project_title: string; version: number; status: string; data: any; created_at: string; price_status?: string; conversation_id?: string | null };
type QuoteItem = { name: string; description: string; qty: number; price: number; free?: boolean; needs_price_confirmation?: boolean };
export type QuotePayload = { customer: string; phone: string; email: string; website: string; items: QuoteItem[]; type: "Quotation" | "Advance Payment Invoice"; notes: string; advancePct: number; verifiedPaid: number; deliveryTimeline: string; draftId: string; conversationId: string | null; warnings: string[] };

export default function ConversationAnalysis({ onOpenDocument }: { onOpenDocument: (q: QuotePayload) => void }) {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [unprofiled, setUnprofiled] = useState<Array<{ id: string; wa_id: string; customer_name: string | null; last_message_at: string }>>([]);
  const [sel, setSel] = useState("");
  const [query, setQuery] = useState(""); const [cat, setCat] = useState("");
  const [msgs, setMsgs] = useState<Msg[]>([]); const [drafts, setDrafts] = useState<Draft[]>([]);
  const [hl, setHl] = useState<string[]>([]); const [busy, setBusy] = useState(""); const [note, setNote] = useState("");
  const [manual, setManual] = useState(""); const [editing, setEditing] = useState<string | null>(null); const [editVal, setEditVal] = useState("");

  const load = useCallback(async () => {
    const [{ data: p }, { data: c }] = await Promise.all([
      supabase.from("crm_profiles").select("*").order("last_message_at", { ascending: false, nullsFirst: false }).limit(300),
      supabase.from("conversations").select("id,wa_id,customer_name,last_message_at").eq("ignored", false).is("last_analysis_at", null).order("last_message_at", { ascending: false }).limit(30),
    ]);
    setProfiles((p || []) as Profile[]); setUnprofiled(c || []);
    setSel(v => v || p?.[0]?.id || "");
  }, []);
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);
  const cur = useMemo(() => profiles.find(p => p.id === sel), [profiles, sel]);
  const loadDetail = useCallback(async () => {
    if (!cur) return;
    const [{ data: m }, { data: d }] = await Promise.all([
      cur.conversation_id ? supabase.from("messages").select("id,direction,body,message_type,created_at,status").eq("conversation_id", cur.conversation_id).order("created_at", { ascending: false }).limit(200) : Promise.resolve({ data: [] as Msg[] }),
      supabase.from("quotation_drafts").select("*").eq("profile_id", cur.id).order("version", { ascending: false }),
    ]);
    setMsgs(((m || []) as Msg[]).reverse()); setDrafts((d || []) as Draft[]);
  }, [cur?.id, cur?.conversation_id]);
  useEffect(() => { loadDetail(); setHl([]); setEditing(null); }, [loadDetail]);

  const list = profiles.filter(p => (!cat || p.category === cat) && (!query || JSON.stringify([p.phone, p.fields?.name?.value, p.fields?.business_name?.value, p.summary]).toLowerCase().includes(query.toLowerCase())));
  const nameOf = (p: Profile) => p.fields?.name?.value || p.fields?.business_name?.value || "+" + p.phone;
  const run = async (label: string, fn: () => Promise<any>) => { setBusy(label); setNote(""); try { const r = await fn(); setNote(r?.reason || r?.skipped || "Done"); await load(); await loadDetail(); } catch (e: any) { setNote(e.message); } setBusy(""); };
  const patchProfile = (patch: Partial<Profile>) => run("save", async () => { const { error } = await supabase.from("crm_profiles").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", cur!.id); if (error) throw error; return { reason: "Saved" }; });
  const setField = (key: string, value: string, verified = true) => patchProfile({ fields: { ...cur!.fields, [key]: { ...(cur!.fields[key] || { sources: [], confidence: 1 }), value, verified, confidence: 1, source_type: "manual" } } });
  const approveStage = (ok: boolean) => patchProfile(ok ? { stage: cur!.stage_suggestion!, stage_suggestion: null, stage_evidence: null } : { stage_suggestion: null, stage_evidence: null });
  const saveDraft = (d: Draft, data: any, status = d.status) => run("draft", async () => {
    const t = calcTotals(data.items, data.advance_percent ?? 50, data.paid || 0);
    const needs = data.items.some((i: QuoteItem) => !i.free && !(i.price > 0));
    const { error } = await supabase.from("quotation_drafts").update({ data: { ...data, total: t.total, advance: t.advance, paid: t.paid, balance: t.due, payment_status: t.status }, price_status: needs ? "needs_confirmation" : "confirmed", status, updated_at: new Date().toISOString() }).eq("id", d.id);
    if (error) throw error; return { reason: "Quotation saved" };
  });
  const approve = (d: Draft) => run("approve", async () => {
    if (d.data.items.some((i: QuoteItem) => !i.free && !(i.price > 0))) throw new Error("Enter every unit price before approving – unknown prices are never treated as 0 / FREE");
    await supabase.from("quotation_drafts").update({ status: "superseded" }).eq("profile_id", cur!.id).eq("project_key", d.project_key).eq("status", "approved");
    await supabase.from("quotation_drafts").update({ status: "approved", updated_at: new Date().toISOString() }).eq("id", d.id);
    return { reason: "Approved" };
  });
  const markSent = (d: Draft) => run("sent", async () => { await supabase.from("quotation_drafts").update({ status: "sent" }).eq("id", d.id); await supabase.from("crm_profiles").update({ stage: "Quotation sent" }).eq("id", cur!.id); return { reason: "Marked as sent" }; });
  const toDoc = (d: Draft, type: QuotePayload["type"]) => {
    const c = d.data.customer || {};
    onOpenDocument({ customer: c.business || c.name || nameOf(cur!), phone: "+" + cur!.phone, email: c.email || "", website: c.website || "", type, deliveryTimeline: d.data.timeline || "",
      items: d.data.items.map((i: QuoteItem) => ({ name: i.name, description: i.description, qty: i.qty, price: i.price, free: i.free === true })),
      notes: d.data.scope ? `Scope: ${d.data.scope}` : "", advancePct: d.data.advance_percent ?? 50, verifiedPaid: verifiedPaid,
      draftId: d.id, conversationId: d.conversation_id || cur!.conversation_id, warnings: d.data.warnings || [] });
  };
  const verifiedPaid = (cur?.payments || []).filter(p => p.verified).reduce((t, p) => t + (Number(p.amount) || 0), 0);
  const verifyPayment = (i: number, ok: boolean) => { const payments = [...(cur!.payments || [])]; payments[i] = { ...payments[i], verified: ok, verified_at: ok ? new Date().toISOString() : undefined, note: ok ? "Verified by admin" : payments[i].note }; patchProfile({ payments } as any); };
  const addPayment = () => { const v = prompt("Verified payment amount (LKR)"); const n = Number(String(v || "").replace(/[^0-9.]/g, "")); if (n > 0) patchProfile({ payments: [...(cur!.payments || []), { amount: n, source: null, verified: true, verified_at: new Date().toISOString(), note: "Recorded by admin" }] } as any); };
  const waShare = (d: Draft) => `https://wa.me/${cur!.phone}?text=${encodeURIComponent(`Hello ${nameOf(cur!)}, here is your quotation for ${d.project_title}: ${lkr(d.data.total)}${d.data.advance != null ? ` (advance ${lkr(d.data.advance)})` : ""}. The PDF is attached. – Harsh Apex Digital Solutions`)}`;
  const selectAndAnalyse = async (p: Profile) => {
    setSel(p.id); setHl([]); setEditing(null);
    if (!p.conversation_id || busy) return;
    setBusy(`select-${p.id}`); setNote("Checking this chat for new or newly imported messages…");
    try {
      const result = await authPost("/api/crm/reanalyze", { conversationId: p.conversation_id });
      setNote(result?.reason || result?.skipped || "Conversation analysis updated");
      await load();
    } catch (error: any) { setNote(error.message); }
    setBusy("");
  };

  return <section className="page ai-page">
    <div className="ai-hero"><div className="ai-orb"><Target/></div><div><span className="eyebrow">CONVERSATION INTELLIGENCE</span><h2>Conversation Analysis</h2><p>AI-extracted requirements, pricing discussion and quotation drafts for every business chat. AI suggestions are never treated as commitments.</p></div></div>
    <div className="ca-shell">
      <aside className="panel ca-list">
        <div className="ca-search"><Search size={15}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search customers"/></div>
        <select value={cat} onChange={e => setCat(e.target.value)}><option value="">All services</option>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select>
        {list.map(p => <button key={p.id} className={sel === p.id ? "active" : ""} onClick={() => void selectAndAnalyse(p)}><span className={`score s${Math.floor(p.lead_score / 34)}`}>{p.lead_score}</span><span><strong>{nameOf(p)}</strong><small>{p.stage} · {p.category}</small><small>{busy === `select-${p.id}` ? "Analysing available chat…" : ago(p.last_message_at)}</small></span></button>)}
        {!list.length && <p className="muted">No analysed customers yet.</p>}
        {unprofiled.length > 0 && <><div className="ca-sub">Not analysed yet</div>{unprofiled.map(c => <div key={c.id} className="ca-raw"><span>{c.customer_name || "+" + c.wa_id}<small>{ago(c.last_message_at)}</small></span><button className="link-btn" disabled={!!busy} onClick={() => run("an", () => authPost("/api/crm/reanalyze", { conversationId: c.id, full: true }))}>Analyse</button></div>)}</>}
      </aside>
      {cur ? <main className="ca-main">
        <div className="panel ca-head">
          <div><h3>{nameOf(cur)}</h3><small>+{cur.phone} · last message {ago(cur.last_message_at)}{cur.archived_at ? " · chat archived (retention)" : ""}</small></div>
          <div className="wa-actions">
            <select value={cur.category} onChange={e => patchProfile({ category: e.target.value })}>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select>
            <select value={cur.stage} onChange={e => { if (["Confirmed", "Advance paid", "Project started", "Completed", "Lost"].includes(e.target.value) && !confirm(`Set stage to "${e.target.value}"? This is a manual business confirmation.`)) return; patchProfile({ stage: e.target.value, stage_suggestion: null }); }}>{STAGES.map(s => <option key={s}>{s}</option>)}</select>
            <button className={cur.is_won ? "primary" : "secondary"} onClick={() => { if (cur.is_won || confirm("Mark this customer as Won / Converted? Contact details and quotations are kept permanently; chat history is still cleaned after inactivity.")) patchProfile({ is_won: !cur.is_won, won_at: cur.is_won ? null : new Date().toISOString() } as any); }}>{cur.is_won ? "★ Won" : "Mark as Won"}</button>
            <button className="secondary" onClick={() => patchProfile({ retention_protected: !cur.retention_protected } as any)}>{cur.retention_protected ? "🛡 Protected" : "Protect from cleanup"}</button>
            <button className="primary" disabled={!!busy || !cur.conversation_id} onClick={() => run("re", () => authPost("/api/crm/reanalyze", { conversationId: cur.conversation_id, full: true }))}><RefreshCw size={15} className={busy === "re" ? "spin" : ""}/>Analyze full conversation</button>
            <button className="secondary" disabled={!!busy || !cur.conversation_id} onClick={() => run("re", () => authPost("/api/crm/reanalyze", { conversationId: cur.conversation_id }))}>New messages only</button>
          </div>
          {note && <small className="muted">{busy ? "Working…" : note}</small>}
        </div>
        {cur.stage_suggestion && <div className="panel ca-suggest"><AlertCircle size={18}/><span>AI suggests stage <strong>{cur.stage_suggestion}</strong>{cur.stage_evidence ? ` — “${cur.stage_evidence}”` : ""}. Requires your approval.</span><button className="primary" onClick={() => approveStage(true)}>Approve</button><button className="secondary" onClick={() => approveStage(false)}>Reject</button></div>}
        <div className="ca-metrics">
          <div><span>Lead quality</span><strong>{cur.lead_score}/100</strong><i style={{ width: cur.lead_score + "%" }}/></div>
          <div><span>Interest</span><strong className={`int-${cur.interest}`}>{cur.interest}</strong></div>
          <div><span>Quotation readiness</span><strong>{cur.quotation_readiness}%</strong><i style={{ width: cur.quotation_readiness + "%" }}/></div>
          <div><span>Intent</span><strong className="small">{cur.intent || "—"}</strong></div>
        </div>
        <div className="ca-grid">
          <div className="panel"><div className="cc-head"><Sparkles size={17}/><strong>Summary & next action</strong></div><p>{cur.summary || "Waiting for analysis."}</p>{cur.next_action && <div className="next-action"><Target size={15}/>{cur.next_action}</div>}
            {cur.missing_info?.length > 0 && <><h4><HelpCircle size={14}/> Missing information</h4><ul>{cur.missing_info.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
            {cur.open_questions?.length > 0 && <><h4><MessageCircle size={14}/> Unanswered customer questions</h4><ul>{cur.open_questions.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
          </div>
          <div className="panel"><div className="cc-head"><ClipboardList size={17}/><strong>Requirements checklist</strong></div>
            {cur.requirements?.length ? <ul className="req-list">{cur.requirements.map((r, i) => <li key={i} className={`req-${r.status}`} onClick={() => setHl(r.sources)}><CheckCircle2 size={14}/><span>{r.item}</span><em>{r.status}</em></li>)}</ul> : <p className="muted">No requirements captured yet.</p>}
          </div>
        </div>
        <div className="panel"><div className="cc-head"><BadgeCheck size={17}/><strong>Extracted details</strong><small className="muted">Click a row to see the source messages. Edited values are locked against AI overwrites.</small></div>
          <table className="field-table"><tbody>{Object.keys(FIELD_LABELS).map(k => { const f = cur.fields?.[k]; return <tr key={k} className={PRICING.includes(k) ? "pricing" : ""} onClick={() => f && setHl(f.sources || [])}>
            <th>{FIELD_LABELS[k]}</th>
            <td>{editing === k ? <span className="inline-edit"><input autoFocus value={editVal} onChange={e => setEditVal(e.target.value)}/><button onClick={() => { setField(k, editVal); setEditing(null); }}>Save</button></span> : f?.value || <span className="muted">—</span>}</td>
            <td>{f && <><span className={`src src-${f.source_type}`}>{SRC[f.source_type] || f.source_type}</span>{f.verified ? <span className="verified"><ShieldCheck size={13}/>Verified</span> : <span className="conf">{Math.round((f.confidence || 0) * 100)}%</span>}</>}</td>
            <td className="row-actions">{f && !f.verified && <button onClick={e => { e.stopPropagation(); setField(k, f.value); }}>Verify</button>}<button onClick={e => { e.stopPropagation(); setEditing(k); setEditVal(f?.value || ""); }}>Edit</button></td>
          </tr>; })}<tr><th>WhatsApp</th><td>+{cur.phone}</td><td/><td/></tr></tbody></table>
          {cur.fields?._pending_ai && <small className="muted">AI found different values for verified fields: {cur.fields._pending_ai.value}</small>}
          {cur.change_log?.length > 0 && <details><summary>Requirement / detail changes ({cur.change_log.length})</summary>{cur.change_log.slice(-10).reverse().map((c, i) => <div key={i} className="act-row"><span>{FIELD_LABELS[c.field] || c.field}: {c.from} → <strong>{c.to}</strong></span><small>{ago(c.at)}</small></div>)}</details>}
        </div>
        <div className="panel"><div className="cc-head"><Target size={17}/><strong>Pricing &amp; payments</strong><small className="muted">{cur.pricing?.coverage_note || "Based only on available WhatsApp messages."}</small></div>
          <div className="ca-metrics">
            <div><span>Initial budget</span><strong className="small">{cur.pricing?.budget != null ? lkr(cur.pricing.budget) : "—"}</strong></div>
            <div><span>Negotiated</span><strong className="small">{cur.pricing?.negotiated != null ? lkr(cur.pricing.negotiated) : "—"}</strong></div>
            <div><span>Final agreed price</span><strong className="small">{cur.fields?.agreed_price?.value || (cur.pricing?.final_agreed != null ? lkr(cur.pricing.final_agreed) : "Needs confirmation")}</strong></div>
            <div><span>Verified paid</span><strong className="small">{lkr(verifiedPaid)}</strong></div>
          </div>
          {(cur.pricing?.uncertain || []).map((w: string, i: number) => <div key={i} className="warn-row"><AlertCircle size={14}/>{w}</div>)}
          {(cur.price_mentions || []).length > 0 && <details><summary>Price mentions in chat ({cur.price_mentions!.length})</summary>{cur.price_mentions!.map((m, i) => <div key={i} className="act-row" onClick={() => setHl([m.source])}><span>“{m.raw_text}” · {m.kind.replace("_", " ")} · {m.by}</span><small>view</small></div>)}</details>}
          <h4>Payments</h4>
          {(cur.payments || []).map((p, i) => <div key={i} className="act-row"><span>{lkr(p.amount)} · {p.verified ? "✅ verified" : "⚠ unverified claim"}{p.note ? ` · ${p.note}` : ""}</span><span className="row-actions">{p.source && <button onClick={() => setHl([p.source!])}>Source</button>}<button onClick={() => verifyPayment(i, !p.verified)}>{p.verified ? "Unverify" : "Verify"}</button></span></div>)}
          <button className="link-btn" onClick={addPayment}>+ Record verified payment</button>
        </div>
        <div className="panel"><div className="cc-head"><FileText size={17}/><strong>Quotation drafts</strong><button className="secondary" disabled={!!busy} onClick={() => run("q", () => authPost("/api/crm/quotation", { profileId: cur.id }))}><FilePlus2 size={15}/>{drafts.length ? "Regenerate draft" : "Generate AI quotation"}</button></div>
          {drafts.filter(d => d.status !== "superseded").map(d => <QuoteCard key={d.id} d={d} onSave={data => saveDraft(d, data)} onApprove={() => approve(d)} onSent={() => markSent(d)} onDoc={t => toDoc(d, t)} wa={waShare(d)}/>)}
          {drafts.some(d => d.status === "superseded") && <details><summary>Version history</summary>{drafts.filter(d => d.status === "superseded").map(d => <div key={d.id} className="act-row"><span>{d.project_title} v{d.version} · {lkr(d.data?.total)}</span><small>{ago(d.created_at)}</small></div>)}</details>}
          {!drafts.length && <p className="muted">A draft is prepared automatically when the customer agrees, asks for a quotation, or scope is ready. Prices come from the agreed price in the chat – unknown prices must be entered by you.</p>}
        </div>
        <div className="panel"><div className="cc-head"><MessageCircle size={17}/><strong>Conversation history</strong><small className="muted">{msgs.length} stored messages</small></div>
          <div className="message-stream ca-stream">{msgs.map(m => <div key={m.id} className={`chat-message ${m.direction} ${hl.includes(m.id) ? "hl" : ""}`}><small>{m.direction === "inbound" ? "Customer" : "Business"} · {m.message_type}{(m as any).status && m.direction === "outbound" ? ` · ${(m as any).status}` : ""}</small><p>{m.body}</p><span>{new Date(m.created_at).toLocaleString("en-LK", { dateStyle: "short", timeStyle: "short" })}</span></div>)}</div>
          {cur.conversation_id && <div className="manual-reply"><textarea rows={2} value={manual} onChange={e => setManual(e.target.value)} placeholder="Type a manual WhatsApp reply…"/><button className="primary" disabled={!!busy || !manual.trim()} onClick={() => run("send", async () => { await authPost("/api/whatsapp/send", { conversationId: cur.conversation_id, text: manual }); setManual(""); return { reason: "Reply sent / queued for WhatsApp" }; })}><Send size={15}/>Send</button></div>}
        </div>
      </main> : <main className="panel chat-placeholder"><CheckCircle2/><h3>No customer selected</h3><p>Business chats appear here after analysis.</p></main>}
    </div>
  </section>;
}

function QuoteCard({ d, onSave, onApprove, onSent, onDoc, wa }: { d: Draft; onSave: (data: any) => void; onApprove: () => void; onSent: () => void; onDoc: (t: QuotePayload["type"]) => void; wa: string }) {
  const [data, setData] = useState<any>(d.data); const [dirty, setDirty] = useState(false);
  useEffect(() => { setData(d.data); setDirty(false); }, [d.id, d.data]);
  const upd = (i: number, k: string, v: string) => { const items = data.items.map((it: QuoteItem, j: number) => j === i ? { ...it, [k]: k === "name" || k === "description" ? v : Number(v), ...(k === "price" ? { needs_price_confirmation: !(Number(v) > 0) } : {}) } : it); setData({ ...data, items }); setDirty(true); };
  const t = calcTotals(data.items, data.advance_percent ?? 50, data.paid || 0);
  const needsPrice = data.items.some((i: QuoteItem) => !i.free && !(i.price > 0));
  const locked = ["approved", "sent"].includes(d.status);
  return <div className={`quote-card st-${d.status}`}>
    <div className="quote-top"><strong>{d.project_title}</strong><span className="badge">v{d.version} · {d.status.replace("_", " ")}</span></div>
    {d.status === "suggested_update" && <small className="setup-note">New requirements arrived after approval. This is a suggested update – the approved quotation is unchanged.</small>}
    {data.scope && <p>{data.scope}</p>}
    <table className="quote-items"><thead><tr><th>Item</th><th>Qty</th><th>Price (LKR)</th><th>Amount</th></tr></thead><tbody>{data.items.map((it: QuoteItem, i: number) => <tr key={i} className={it.needs_price_confirmation ? "need" : ""}><td><input disabled={locked} value={it.name} onChange={e => upd(i, "name", e.target.value)}/><input disabled={locked} className="desc" value={it.description} onChange={e => upd(i, "description", e.target.value)}/></td><td><input disabled={locked} type="number" value={it.qty} onChange={e => upd(i, "qty", e.target.value)}/></td><td>{it.free ? <span className="badge">INCLUDED</span> : <><input disabled={locked} type="number" value={it.price || ""} placeholder="Enter price" onChange={e => upd(i, "price", e.target.value)}/>{!(it.price > 0) && <small>price required</small>}</>}</td><td>{it.free ? "FREE" : it.price > 0 ? lkr(it.qty * it.price) : "—"}</td></tr>)}</tbody></table>
    <div className="quote-totals"><strong>Total project value {needsPrice ? "— (price required)" : lkr(t.total)}</strong><label>Advance % <input disabled={locked} type="number" className="pct" value={data.advance_percent ?? 50} onChange={e => { setData({ ...data, advance_percent: Number(e.target.value) }); setDirty(true); }}/></label><span>Required advance {lkr(t.advance)}</span><span>Paid (verified) {lkr(t.paid)}</span><span>Balance {lkr(t.due)}</span><span className="badge">{t.status}</span></div>
    {[["Timeline", data.timeline], ["Hosting", data.hosting], ["SEO", data.seo]].filter(([, v]) => v).map(([k, v]) => <small key={k} className="muted">{k}: {v}</small>)}
    {data.warnings?.length > 0 && <ul className="warn-list">{data.warnings.map((w: string, i: number) => <li key={i}>{w}</li>)}</ul>}
    <div className="wa-actions">
      {!locked && <button className="secondary" disabled={!dirty} onClick={() => onSave(data)}>Save edits</button>}
      {!locked && <button className="secondary" disabled={dirty || needsPrice} onClick={onApprove}>Approve</button>}
      <button className="secondary" disabled={dirty} onClick={() => onDoc("Quotation")}><FileText size={14}/>Preview PDF</button>
      <button className="primary" disabled={dirty || needsPrice} title={needsPrice ? "Enter the price first" : ""} onClick={() => onDoc("Quotation")}><Send size={14}/>Approve &amp; send via WhatsApp</button>
      {locked && <a className="secondary btn-link" href={wa} target="_blank" rel="noreferrer"><Send size={14}/>Share via WhatsApp</a>}
      {d.status === "approved" && <button className="secondary" onClick={onSent}>Mark sent</button>}
      {locked && <button className="secondary" onClick={() => onDoc("Advance Payment Invoice")}>Convert to invoice</button>}
    </div>
  </div>;
}
