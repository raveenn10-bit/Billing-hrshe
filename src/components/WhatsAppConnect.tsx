"use client";
import { useCallback, useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { AlertTriangle, Link2, LogOut, QrCode, RefreshCw, Smartphone } from "lucide-react";
import { supabase } from "@/lib/supabase";

export type WorkerState = { status: string; qr_data_url: string | null; pairing_code: string | null; phone: string | null; last_error: string | null; command: string | null; last_seen_at: string | null; worker_info?: { historyStatus?: string; historyImported?: number; historyReceived?: number; historyProgress?: number } };

export const workerOnline = (w: WorkerState | null) => Boolean(w?.last_seen_at && Date.now() - new Date(w.last_seen_at).getTime() < 45000);

export default function WhatsAppConnect({ user, onState }: { user: User; onState?: (w: WorkerState | null) => void }) {
  const [worker, setWorker] = useState<WorkerState | null>(null);
  const [phone, setPhone] = useState("");
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    const { data, error } = await supabase.from("whatsapp_worker").select("status,qr_data_url,pairing_code,phone,last_error,command,last_seen_at,worker_info").eq("user_id", user.id).maybeSingle();
    if (error) { setMsg("Run the 20261203_whatsapp_qr_worker.sql migration in Supabase."); return; }
    setWorker(data as WorkerState | null); onState?.(data as WorkerState | null);
  }, [user.id, onState]);
  useEffect(() => { load(); const t = setInterval(load, 4000); return () => clearInterval(t); }, [load]);

  const command = async (cmd: "connect" | "pair" | "logout" | "restart") => {
    if (cmd === "pair" && phone.replace(/\D/g, "").length < 9) { setMsg("Enter the WhatsApp number with country code, e.g. 94771234567"); return; }
    if (cmd === "logout" && !confirm("Unlink this WhatsApp device? Conversations and CRM data are kept.")) return;
    const { error } = await supabase.from("whatsapp_worker").upsert({ user_id: user.id, command: cmd, command_phone: cmd === "pair" ? phone.replace(/\D/g, "") : null, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
    setMsg(error ? "Command failed: " + error.message : "Command sent. The tablet worker picks it up within ~10 seconds.");
    load();
  };

  const online = workerOnline(worker);
  const status = !worker ? "not set up" : !online ? "worker offline" : worker.status;
  return <div className="panel wa-connect">
    <div className="wa-connect-head"><QrCode size={18}/><strong>WhatsApp QR connection</strong><span className={`connection-pill ${online && worker?.status === "connected" ? "online" : "test"}`}>{status}{worker?.phone && worker.status === "connected" ? ` · +${worker.phone}` : ""}</span></div>
    <div className="wa-risk"><AlertTriangle size={16}/><span>Unofficial WhatsApp Web link (Baileys). It is not approved by Meta and the number can be restricted or banned, especially for bulk or unsolicited messages. Automatic replies (AI Auto Reply) raise the ban risk – keep it OFF unless needed. The official Meta Cloud API stays available as the safer alternative.</span></div>
    {online && worker?.status === "qr" && worker.qr_data_url && <div className="wa-qr"><img src={worker.qr_data_url} alt="WhatsApp QR code" width={240} height={240}/><small>WhatsApp → Settings → Linked devices → Link a device → scan. QR refreshes automatically.</small></div>}
    {online && worker?.pairing_code && <div className="wa-qr"><strong className="wa-code">{worker.pairing_code}</strong><small>WhatsApp → Linked devices → Link with phone number instead → enter this code.</small></div>}
    {worker?.last_error && <small className="setup-note">{worker.last_error}</small>}
    {online && worker?.status === "connected" && <div className="history-status"><strong>Chat history</strong><span>{worker.worker_info?.historyStatus === "importing" ? `Importing ${worker.worker_info?.historyProgress || 0}%…` : worker.worker_info?.historyStatus === "ready" ? "Available history imported" : "Live messages connected"}</span><small>{Number(worker.worker_info?.historyImported || 0).toLocaleString("en-LK")} historical messages securely stored · no Gemini credits used for import</small></div>}
    <div className="wa-actions">
      <button className="primary" disabled={!online || worker?.status === "connected"} onClick={() => command("connect")}><QrCode size={15}/>Connect with QR</button>
      <input value={phone} onChange={e => setPhone(e.target.value)} placeholder="94771234567" inputMode="tel"/>
      <button className="secondary" disabled={!online || worker?.status === "connected"} onClick={() => command("pair")}><Smartphone size={15}/>Pairing code</button>
      <button className="secondary" disabled={!online} onClick={() => command("restart")}><RefreshCw size={15}/>Restart worker</button>
      <button className="danger-control" disabled={!online || worker?.status !== "connected"} onClick={() => command("logout")}><LogOut size={15}/>Disconnect</button>
    </div>
    <small>{msg || (online ? <><Link2 size={12}/> Tablet worker online</> : "Start the worker on the tablet: cd ~/Billing-hrshe/worker && ./wa.sh start")}</small>
  </div>;
}
