"use client";
import {useCallback,useEffect,useState} from "react";
import {CalendarClock,Loader2,RefreshCw,Plus,ChevronDown,ChevronUp} from "lucide-react";
import {authPost} from "@/lib/api-client";

type Campaign={id:string;name:string;message:string;language:string;scheduled_at:string;units_per_recipient:number;total:number;counts:Record<string,number>};
type Recipient={id:string;recipient:string;status:string;error_message:string|null;finished_at:string|null};
const date=(value:string)=>new Intl.DateTimeFormat("en-LK",{timeZone:"Asia/Colombo",dateStyle:"medium",timeStyle:"short"}).format(new Date(value));
const status=(c:Campaign)=>c.counts.processing?"Sending":c.counts.pending?"Scheduled":c.counts.unknown?"Needs review":c.counts.cancelled===c.total?"Cancelled":c.counts.failed||c.counts.cancelled?"Completed with issues":"Provider accepted";
export default function ScheduledSMSHistory({notice,onNew}:{notice:string;onNew:()=>void}){
 const [campaigns,setCampaigns]=useState<Campaign[]>([]),[busy,setBusy]=useState(true),[error,setError]=useState(""),[expanded,setExpanded]=useState(""),[rows,setRows]=useState<Recipient[]>([]),[detailsBusy,setDetailsBusy]=useState(false);
 const load=useCallback(async()=>{setBusy(true);setError("");try{const r=await authPost("/api/sms-schedule",{action:"list"});setCampaigns(r.campaigns||[])}catch(e){setError(e instanceof Error?e.message:"Could not load schedules")}finally{setBusy(false)}},[]);
 useEffect(()=>{void load()},[load]);
 const pending=campaigns.reduce((n,c)=>n+c.counts.pending,0),sent=campaigns.reduce((n,c)=>n+c.counts.sent,0),issues=campaigns.reduce((n,c)=>n+c.counts.failed+c.counts.unknown,0);
 const detail=async(id:string)=>{if(expanded===id){setExpanded("");return;}setExpanded(id);setRows([]);setDetailsBusy(true);try{const r=await authPost("/api/sms-schedule",{action:"details",id});setRows(r.recipients||[])}catch(e){setError(e instanceof Error?e.message:"Could not load recipients")}finally{setDetailsBusy(false)}};
 const cancel=async(id:string)=>{if(!confirm("Cancel all unsent recipients? Messages already processing cannot be stopped."))return;setBusy(true);try{await authPost("/api/sms-schedule",{action:"cancel",id});setExpanded("");await load()}catch(e){setError(e instanceof Error?e.message:"Cancel failed")}finally{setBusy(false)}};
 return <div style={{display:"grid",gap:14}}>
  <div className="panel sms-card"><div className="sms-card-head"><CalendarClock/><div><h3>Scheduled SMS campaigns</h3><p>Automatic dispatch · Sri Lanka time</p></div></div>
   <div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button className="primary" onClick={onNew}><Plus size={16}/>New schedule</button><button className="secondary" onClick={load} disabled={busy}><RefreshCw size={16}/>Refresh</button></div>
   {notice&&<div className="sms-note" role="status">{notice}</div>}
   <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(110px,1fr))",gap:12}}>{[[pending,"Pending"],[sent,"Provider accepted"],[issues,"Failed / uncertain"]].map(([value,label])=><div key={String(label)} style={{border:"1px solid var(--line)",borderRadius:10,padding:12}}><div style={{fontSize:24,fontWeight:700}}>{value}</div><small>{label}</small></div>)}</div>
   <small>Accepted is not confirmed delivery. If a provider response is uncertain, review Text.lk history before sending again.</small>
  </div>
  {error&&<div className="sms-error" role="alert">{error}</div>}
  {busy&&<div className="panel sms-card"><Loader2 className="spin"/>Loading schedules…</div>}
  {!busy&&!campaigns.length&&!error&&<div className="panel sms-card"><h3>No SMS schedules yet</h3><p>Select your business contacts in Bulk SMS, compose a message and choose its send time.</p><button className="secondary" onClick={onNew}>Create a schedule</button></div>}
  {campaigns.map(c=><article className="panel sms-card" key={c.id}>
   <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:10,flexWrap:"wrap"}}><div><h3 style={{marginBottom:4}}>{c.name}</h3><small>{date(c.scheduled_at)} · {c.total} contacts · {c.units_per_recipient*c.total} SMS units</small></div><strong style={{padding:"5px 10px",border:"1px solid var(--line)",borderRadius:20,fontSize:12}}>{status(c)}</strong></div>
   <p style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{c.message}</p>
   <div style={{height:7,borderRadius:9,background:"var(--line)",overflow:"hidden"}}><div style={{height:"100%",background:"#16815d",width:(c.total?(c.counts.sent+c.counts.failed+c.counts.cancelled+c.counts.unknown)/c.total*100:0)+"%"}}/></div>
   <small>{c.counts.pending} pending · {c.counts.processing} sending · {c.counts.sent} accepted · {c.counts.failed} failed · {c.counts.unknown} uncertain · {c.counts.cancelled} cancelled</small>
   <div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button className="secondary" onClick={()=>void detail(c.id)} disabled={detailsBusy}>{expanded===c.id?<ChevronUp size={16}/>:<ChevronDown size={16}/>}Recipients</button>{c.counts.pending>0&&<button className="secondary" disabled={busy} onClick={()=>void cancel(c.id)}>Cancel pending</button>}</div>
   {expanded===c.id&&<div style={{maxHeight:300,overflowY:"auto",borderTop:"1px solid var(--line)"}}>{detailsBusy?<p>Loading contacts…</p>:rows.map(r=><div key={r.id} style={{display:"flex",justifyContent:"space-between",gap:10,padding:"10px 0",borderBottom:"1px solid var(--line)",flexWrap:"wrap"}}><span><strong>+{r.recipient}</strong>{r.error_message&&<small style={{display:"block"}}>{r.error_message}</small>}</span><small>{r.status==="sent"?"Provider accepted":r.status}</small></div>)}</div>}
  </article>)}
 </div>
}
