"use client";
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Bot, CheckCircle2, Loader2, XCircle } from "lucide-react";
import { authPost } from "@/lib/api-client";
import { workerOnline, type WorkerState } from "@/components/WhatsAppConnect";

type State = { enabled: boolean; mode: string; emergencyStop: boolean; geminiConfigured: boolean };

/** Shows the SAVED backend state (ai_settings.mode); never a local-only UI state. */
export default function AutoReplyToggle({ worker }: { worker: WorkerState | null }) {
  const [st, setSt] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);
  const flash = (ok: boolean, text: string) => { setToast({ ok, text }); setTimeout(() => setToast(null), 3200); };
  const load = useCallback(async () => { try { setSt(await authPost("/api/crm/auto-reply")); } catch (e: any) { flash(false, e.message); } }, []);
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);
  const toggle = async () => {
    if (!st || busy) return;
    const next = !st.enabled;
    if (next && !confirm("Turn ON AI Auto Reply?\n\nGemini will reply automatically (after ~20 s) to live business inquiries on the QR-linked WhatsApp. Personal chats, human-takeover chats and messages already answered are skipped.\n\nUnofficial WhatsApp links can be restricted for automated messaging.")) return;
    setBusy(true);
    try { const r = await authPost("/api/crm/auto-reply", { enabled: next }); setSt(r); flash(true, r.enabled ? "AI Auto Reply is now active" : "AI Auto Reply disabled – pending AI replies cancelled"); }
    catch (e: any) { flash(false, "Could not save: " + e.message); await load(); }
    setBusy(false);
  };
  const on = Boolean(st?.enabled);
  const linked = workerOnline(worker) && worker?.status === "connected";
  const warn = !st ? null : st.emergencyStop ? "Emergency stop is ON – no AI replies are sent." : !st.geminiConfigured ? "GEMINI_API_KEY missing on the server." : on && !linked ? "WhatsApp QR worker is not connected – replies wait until it reconnects (max 3 min)." : null;
  return <div className={`ar-card ${on ? "on" : "off"}`}>
    <div className="ar-icon"><Bot size={22}/></div>
    <div className="ar-text">
      <strong>{st == null ? "Loading AI Auto Reply…" : on ? "AI Auto Reply Active" : "AI Auto Reply Disabled"}</strong>
      <small>{on ? "Replies to live business inquiries · respects human takeover & emergency stop" : "Messages, leads, analysis and quotation drafts continue · manual replies work"}</small>
      {warn && <small className="ar-warn"><AlertTriangle size={13}/>{warn}</small>}
    </div>
    <button role="switch" aria-checked={on} aria-label="AI Auto Reply" disabled={!st || busy} className={`ar-switch ${on ? "on" : ""}`} onClick={toggle}>
      <span className="ar-knob">{busy && <Loader2 size={14} className="spin"/>}</span>
    </button>
    {toast && <div className={`ar-toast ${toast.ok ? "ok" : "err"}`}>{toast.ok ? <CheckCircle2 size={15}/> : <XCircle size={15}/>}{toast.text}</div>}
  </div>;
}
