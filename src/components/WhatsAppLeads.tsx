"use client";

import { useCallback, useEffect, useState } from "react";
import { MessageCircle, RefreshCw, Search, FilePlus2, ExternalLink, CheckCircle2, AlertCircle } from "lucide-react";
import { supabase } from "@/lib/supabase";

export type WhatsAppLead = {
  id: string;
  phone: string;
  contact_name: string;
  business_name: string;
  service: string;
  budget_lkr: number | null;
  summary: string;
  status: "new" | "contacted" | "quoted" | "confirmed" | "closed";
  last_message_at: string | null;
};

export default function WhatsAppLeads({ onQuote }: { onQuote: (lead: WhatsAppLead) => void }) {
  const [leads, setLeads] = useState<WhatsAppLead[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    const { data, error: dbError } = await supabase
      .from("whatsapp_leads")
      .select("id,phone,contact_name,business_name,service,budget_lkr,summary,status,last_message_at")
      .order("last_message_at", { ascending: false }).limit(200);
    setLoading(false);
    if (dbError) {
      setError("Leads are unavailable. Check the WhatsApp migration, your login and Supabase permissions.");
      return;
    }
    setError("");
    setLeads((data || []) as WhatsAppLead[]);
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const changeStatus = async (id: string, status: WhatsAppLead["status"]) => {
    setBusy(id);
    const { error: dbError } = await supabase.from("whatsapp_leads").update({ status }).eq("id", id);
    setBusy(null);
    if (dbError) {
      setError("Could not update lead status. Please try again.");
      return;
    }
    setLeads(current => current.map(lead => lead.id === id ? { ...lead, status } : lead));
  };

  const visible = leads.filter(lead =>
    [lead.contact_name, lead.business_name, lead.phone, lead.service, lead.summary].join(" ").toLowerCase().includes(query.toLowerCase())
  );

  return <section className="page" aria-label="WhatsApp leads">
    <div className="panel" style={{ marginBottom: 20 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 16, justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <span className="eyebrow">WHATSAPP CRM</span>
          <h2 style={{ margin: "8px 0" }}>Service inquiries</h2>
          <p style={{ margin: 0, opacity: .72 }}>Only classified business inquiries appear here. Review details before sending a quotation.</p>
        </div>
        <button className="secondary" type="button" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw size={17}/> {loading ? "Refreshing..." : "Refresh"}
        </button>
      </div>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 20 }}>
        <div style={{ flex: "1 1 220px" }}>
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <Search size={17} aria-hidden="true"/>
            <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search name, number or service" aria-label="Search leads" style={{ width: "100%" }}/>
          </label>
        </div>
        <span style={{ alignSelf: "center", opacity: .75 }}>{leads.length} leads</span>
      </div>
    </div>
    {error && <div className="panel" role="alert" style={{ marginBottom: 16, color: "#b45309" }}><AlertCircle size={18}/> {error}</div>}
    {loading ? <div className="panel">Loading service inquiries…</div> :
      visible.length === 0 ? <div className="panel" style={{ textAlign: "center", padding: 32 }}>
        <MessageCircle size={30}/><h3>No matching WhatsApp leads</h3>
        <p>Complete the webhook and coexistence setup to receive future qualified service inquiries.</p>
      </div> :
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 310px), 1fr))", gap: 16 }}>
        {visible.map(lead => <article className="panel" key={lead.id}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
            <div><strong style={{ fontSize: 17 }}>{lead.business_name || lead.contact_name}</strong>
              <div style={{ marginTop: 5, opacity: .7, fontSize: 13 }}>+{lead.phone}</div></div>
            {lead.status === "confirmed" ? <CheckCircle2 size={20} color="#059669"/> : <MessageCircle size={20} color="#0d9488"/>}
          </div>
          <div style={{ fontSize: 13, marginTop: 12, fontWeight: 700 }}>{lead.service || "Service inquiry"}</div>
          <p style={{ margin: "8px 0 16px", minHeight: 42, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{lead.summary}</p>
          {lead.budget_lkr ? <p style={{ fontSize: 13 }}>Mentioned budget: LKR {Number(lead.budget_lkr).toLocaleString("en-LK")}</p> : null}
          <label style={{ display: "block", fontSize: 13, marginBottom: 12 }}>Lead status
            <select value={lead.status} disabled={busy === lead.id} onChange={event => void changeStatus(lead.id, event.target.value as WhatsAppLead["status"])} style={{ width: "100%", marginTop: 5 }}>
              <option value="new">New</option><option value="contacted">Contacted</option>
              <option value="quoted">Quoted</option><option value="confirmed">Confirmed</option>
              <option value="closed">Closed</option>
            </select>
          </label>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <a className="secondary" href={"https://wa.me/" + lead.phone} target="_blank" rel="noopener noreferrer" style={{ display: "inline-flex", alignItems: "center", gap: 6, textDecoration: "none" }}>
              <ExternalLink size={16}/> WhatsApp
            </a>
            <button className="primary" type="button" onClick={() => onQuote(lead)}><FilePlus2 size={16}/> Create quotation</button>
          </div>
          <div style={{ marginTop: 12, fontSize: 12, opacity: .6 }}>{lead.last_message_at ? new Date(lead.last_message_at).toLocaleString("en-LK") : "No message date"}</div>
        </article>)}
      </div>}
  </section>;
}
