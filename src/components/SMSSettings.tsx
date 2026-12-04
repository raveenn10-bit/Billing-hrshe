"use client";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Eye, EyeOff, History, Loader2, MessageSquareText, Save, Send, ShieldCheck, Signal, WalletCards, XCircle } from "lucide-react";
import { authPost } from "@/lib/api-client";

type Template={id?:string;event_type:string;language:string;body:string;enabled:boolean};
type Log={id:string;document_number?:string;customer_name?:string;recipient:string;event_type:string;language:string;status:string;sms_units:number;error_message?:string;created_at:string;sender_id:string};
const units=(m:string)=>{const unicode=/[^\x00-\x7F]/.test(m),single=unicode?70:160,multi=unicode?67:153;return m.length<=single?1:Math.ceil(m.length/multi)};

export default function SMSSettings(){
  const [data,setData]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[token,setToken]=useState(""),[show,setShow]=useState(false),[testPhone,setTestPhone]=useState(""),[testMessage,setTestMessage]=useState("Harsh Apex Text.lk connection test. No reply needed.");
  const load=async()=>{setBusy(true);setError("");try{setData(await authPost("/api/sms/settings",{}))}catch(e){setError(e instanceof Error?e.message:"Could not load SMS settings")}finally{setBusy(false)}};
  useEffect(()=>{load()},[]);
  const settings=data?.settings||{}; const templates:Template[]=data?.templates||[]; const logs:Log[]=data?.logs||[];
  const saveSettings=async()=>{setBusy(true);setError("");try{await authPost("/api/sms/settings",{update:true,...settings,apiToken:token||undefined});setToken("");await load()}catch(e){setError(e instanceof Error?e.message:"Save failed")}finally{setBusy(false)}};
  const saveTemplates=async()=>{setBusy(true);try{await authPost("/api/sms/templates",{templates});await load()}catch(e){setError(e instanceof Error?e.message:"Template save failed")}finally{setBusy(false)}};
  const change=(key:string,value:any)=>setData((d:any)=>({...d,settings:{...d.settings,[key]:value}}));
  const changeTemplate=(index:number,value:string)=>setData((d:any)=>({...d,templates:d.templates.map((t:Template,i:number)=>i===index?{...t,body:value}:t)}));
  const test=async()=>{const count=units(testMessage);if(!confirm(`Send test SMS to ${testPhone}? This may use ${count} SMS credit${count>1?"s":""}.`))return;setBusy(true);setError("");try{const r=await authPost("/api/sms/test",{phone:testPhone,message:testMessage});alert(`Text.lk accepted the request. Estimated units: ${r.units}. Delivery is not claimed until provider status confirms it.`);await load()}catch(e){setError(e instanceof Error?e.message:"Test SMS failed")}finally{setBusy(false)}};
  const grouped=useMemo(()=>templates.reduce((a:Record<string,Template[]>,t)=>((a[t.event_type]||=[]).push(t),a),{}),[templates]);
  if(!data&&busy)return <section className="page"><div className="panel sms-loading"><Loader2 className="spin"/>Loading SMS Gateway…</div></section>;
  return <section className="page sms-page">
    <div className="sms-hero"><div><span className="eyebrow">TEXT.LK INTEGRATION</span><h2>SMS Gateway</h2><p>Send secure invoice and quotation notifications with controlled credit usage.</p></div><div className={`sms-connection ${settings.tokenConfigured&&settings.gatewayEnabled?"ok":"warn"}`}><Signal/><span><strong>{settings.tokenConfigured?"API configured":"Token required"}</strong><small>{settings.gatewayEnabled?"Gateway enabled":"Gateway paused"}</small></span></div></div>
    {error&&<div className="sms-error"><AlertTriangle/>{error}</div>}
    <div className="sms-metrics"><div><MessageSquareText/><span><strong>{data?.usage?.today||0}</strong><small>Units today</small></span></div><div><History/><span><strong>{data?.usage?.month||0}</strong><small>Units this month</small></span></div><div><WalletCards/><span><strong>{data?.providerBalance??"—"}</strong><small>Provider balance</small></span></div><div><XCircle/><span><strong>{data?.usage?.failed||0}</strong><small>Failed requests</small></span></div></div>
    <div className="sms-grid">
      <div className="panel sms-card"><div className="sms-card-head"><ShieldCheck/><div><h3>Gateway security</h3><p>Bearer token stays encrypted/server-side.</p></div></div>
        <label className="toggle-row"><span><strong>SMS Gateway</strong><small>Allow manual SMS sending</small></span><input className="switch" type="checkbox" checked={!!settings.gatewayEnabled} onChange={e=>change("gatewayEnabled",e.target.checked)}/></label>
        <label className="toggle-row"><span><strong>Automatic SMS</strong><small>Disabled by default to protect free units</small></span><input className="switch" type="checkbox" checked={!!settings.automaticEnabled} onChange={e=>change("automaticEnabled",e.target.checked)}/></label>
        <label className="sms-field"><span>API Token {settings.tokenConfigured&&<em>Configured</em>}</span><div><input type={show?"text":"password"} value={token} onChange={e=>setToken(e.target.value)} placeholder={settings.tokenConfigured?"Enter only to replace current token":"Paste Text.lk token"}/><button onClick={()=>setShow(!show)} aria-label="Show or hide token">{show?<EyeOff/>:<Eye/>}</button></div></label>
        <label className="sms-field"><span>Sender ID</span><select value={settings.senderId==="TextLKDemo"||settings.senderId==="Harsh Apex"?settings.senderId:"custom"} onChange={e=>change("senderId",e.target.value)}><option value="TextLKDemo">TextLKDemo — Free testing</option><option value="Harsh Apex" disabled>Harsh Apex — Pending approval</option><option value="custom">Custom approved Sender ID</option></select></label>
        {settings.senderId==="custom"&&<label className="sms-field"><span>Custom Sender ID</span><input value={settings.customSenderId||""} maxLength={11} onChange={e=>change("customSenderId",e.target.value)}/></label>}
        <div className="sms-two"><label className="sms-field"><span>Daily unit limit</span><input type="number" min="1" value={settings.dailyLimit||20} onChange={e=>change("dailyLimit",Number(e.target.value))}/></label><label className="sms-field"><span>Low balance alert</span><input type="number" min="0" value={settings.lowBalanceThreshold??3} onChange={e=>change("lowBalanceThreshold",Number(e.target.value))}/></label></div>
        <button className="primary sms-save" onClick={saveSettings} disabled={busy}><Save/>{busy?"Saving…":"Save SMS settings"}</button>
      </div>
      <div className="panel sms-card"><div className="sms-card-head"><Send/><div><h3>Test SMS</h3><p>Requires confirmation before using any credit.</p></div></div>
        <label className="sms-field"><span>Phone number</span><input value={testPhone} onChange={e=>setTestPhone(e.target.value)} placeholder="077 123 4567"/></label>
        <label className="sms-field"><span>Test message</span><textarea value={testMessage} onChange={e=>setTestMessage(e.target.value)}/></label>
        <div className="sms-unit"><span>{testMessage.length} characters</span><strong>{units(testMessage)} estimated unit{units(testMessage)>1?"s":""}</strong></div>
        <button className="secondary sms-save" onClick={test} disabled={busy||!testPhone}><Send/>Confirm &amp; send test</button>
        <div className="sms-note"><AlertTriangle/>TextLKDemo is for testing only. “Harsh Apex” remains unavailable until Text.lk approves it.</div>
      </div>
    </div>
    <div className="panel sms-template-panel"><div className="sms-card-head"><MessageSquareText/><div><h3>Smart SMS templates</h3><p>Short templates reduce segment usage. Placeholders are filled from saved documents.</p></div><button className="primary" onClick={saveTemplates} disabled={busy}><Save/>Save templates</button></div>
      <div className="sms-template-grid">{Object.entries(grouped).map(([event,list])=><div className="sms-template-group" key={event}><h4>{event.replaceAll("_"," ")}</h4>{list.map((t,i)=>{const idx=templates.indexOf(t);return <label key={`${t.event_type}-${t.language}`}><span>{t.language}<b>{units(t.body)} unit{units(t.body)>1?"s":""}</b></span><textarea value={t.body} onChange={e=>changeTemplate(idx,e.target.value)}/></label>})}</div>)}</div>
    </div>
    <div className="panel sms-history"><div className="sms-card-head"><History/><div><h3>SMS history</h3><p>Provider acceptance, failures and estimated units. Balance is unavailable because Text.lk does not document a balance endpoint.</p></div></div>
      <div className="table-wrap"><table><thead><tr><th>Date</th><th>Recipient</th><th>Document</th><th>Sender</th><th>Units</th><th>Status</th></tr></thead><tbody>{logs.length?logs.map(l=><tr key={l.id}><td>{new Date(l.created_at).toLocaleString("en-LK")}</td><td>{l.recipient}</td><td>{l.document_number||l.event_type}</td><td>{l.sender_id}</td><td>{l.sms_units}</td><td><span className={`sms-status ${l.status}`}>{l.status==="sent"?<CheckCircle2/>:<XCircle/>}{l.status}</span>{l.error_message&&<small>{l.error_message}</small>}</td></tr>):<tr><td colSpan={6}>No SMS requests yet.</td></tr>}</tbody></table></div>
    </div>
  </section>
}
