"use client";
import { useCallback, useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { BookOpen, Plus, Save, Trash2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import KnowledgeLearning from "@/components/KnowledgeLearning";

const KB_CATEGORIES = ["Service package", "Approved price", "Discount", "Hosting offer", "SEO offer", "Advance payment policy", "Delivery timeline", "Terms and conditions", "FAQ"];
type Row = { id?: string; category: string; title: string; content: string; approved_price: number | null; active: boolean };

export default function KnowledgeBase({ user }: { user: User }) {
  const [rows, setRows] = useState<Row[]>([]); const [filter, setFilter] = useState(""); const [msg, setMsg] = useState("");
  const load = useCallback(async () => { const { data, error } = await supabase.from("knowledge_base").select("id,category,title,content,approved_price,active").order("category").order("sort_order").order("created_at"); if (error) setMsg(error.message); setRows((data || []) as Row[]); }, []);
  useEffect(() => { load(); }, [load]);
  const upd = (i: number, patch: Partial<Row>) => setRows(r => r.map((x, j) => j === i ? { ...x, ...patch, _dirty: true } as Row : x));
  const save = async (r: Row) => {
    if (!r.title.trim() || !r.content.trim()) { setMsg("Title and content are required"); return; }
    const payload = { user_id: user.id, category: r.category, title: r.title.trim(), content: r.content.trim(), approved_price: r.approved_price === null || (r.approved_price as any) === "" ? null : Number(r.approved_price), active: r.active, updated_at: new Date().toISOString() };
    const { error } = r.id ? await supabase.from("knowledge_base").update(payload).eq("id", r.id) : await supabase.from("knowledge_base").insert(payload);
    setMsg(error ? error.message : "Saved"); load();
  };
  const remove = async (r: Row) => { if (!r.id) { setRows(x => x.filter(y => y !== r)); return; } if (!confirm(`Delete "${r.title}" from the knowledge base?`)) return; await supabase.from("knowledge_base").delete().eq("id", r.id); load(); };
  const shown = rows.map((r, i) => [r, i] as const).filter(([r]) => !filter || r.category === filter);
  return <section className="page ai-page">
    <div className="ai-hero"><div className="ai-orb"><BookOpen/></div><div><span className="eyebrow">APPROVED BUSINESS FACTS</span><h2>Knowledge Base</h2><p>The AI uses only these entries for prices, discounts, offers, policies and terms in quotation drafts. Anything missing is flagged for your confirmation.</p></div></div>
    <KnowledgeLearning onApproved={load}/>
    <div className="panel">
      <div className="wa-actions"><select value={filter} onChange={e => setFilter(e.target.value)}><option value="">All categories ({rows.length})</option>{KB_CATEGORIES.map(c => <option key={c}>{c}</option>)}</select>
        <button className="primary" onClick={() => setRows(r => [{ category: filter || "Service package", title: "", content: "", approved_price: null, active: true }, ...r])}><Plus size={15}/>Add entry</button><small className="muted">{msg}</small></div>
      <div className="kb-list">{shown.map(([r, i]) => <div key={r.id || "new" + i} className={`kb-row ${r.active ? "" : "off"}`}>
        <select value={r.category} onChange={e => upd(i, { category: e.target.value })}>{KB_CATEGORIES.map(c => <option key={c}>{c}</option>)}</select>
        <input value={r.title} placeholder="Title, e.g. Business Website – Standard" onChange={e => upd(i, { title: e.target.value })}/>
        <input type="number" value={r.approved_price ?? ""} placeholder="Approved LKR (optional)" onChange={e => upd(i, { approved_price: e.target.value === "" ? null : Number(e.target.value) })}/>
        <textarea rows={2} value={r.content} placeholder="Details, inclusions, conditions…" onChange={e => upd(i, { content: e.target.value })}/>
        <div className="row-actions"><label><input type="checkbox" checked={r.active} onChange={e => upd(i, { active: e.target.checked })}/> Active</label><button onClick={() => save(r)}><Save size={14}/>Save</button><button onClick={() => remove(r)}><Trash2 size={14}/></button></div>
      </div>)}</div>
      {!rows.length && <p className="muted">Add your service packages and approved prices. Discount entries: put the approved discount amount in the price field. Advance policy: describe the percentage in the content.</p>}
    </div>
  </section>;
}
