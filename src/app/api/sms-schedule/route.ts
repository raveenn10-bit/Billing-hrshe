import { NextResponse } from "next/server";
import { getSupabaseAdmin, requireUser } from "@/lib/supabase-admin";
import { getApiToken, smsUnits } from "@/lib/textlk";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const phone = (v: unknown) => {
  if (typeof v !== "string" || !/^[+\d\s().-]+$/.test(v)) throw new Error("Invalid phone number");
  let n = v.replace(/\D/g, "");
  if(n.startsWith("00")) n=n.slice(2);
  if(n.startsWith("0")) n="94"+n.slice(1);
  if(n.length===9&&n.startsWith("7")) n="94"+n;
  if(!/^947\d{8}$/.test(n)) throw new Error("Use valid Sri Lankan mobile numbers");
  return n;
};

export async function POST(request: Request) {
  try {
    const { user } = await requireUser(request);
    const db = getSupabaseAdmin();
    const body = await request.json();
    if(body.action==="list"){
      const {data,error}=await db.from("sms_campaigns").select("id,name,message,language,scheduled_at,units_per_recipient,created_at,sms_campaign_recipients(status)").eq("user_id",user.id).order("created_at",{ascending:false}).limit(40);
      if(error) throw new Error("Could not load scheduled SMS");
      const campaigns=(data||[]).map(({sms_campaign_recipients,...c}:any)=>{
        const counts:Record<string,number>={pending:0,processing:0,sent:0,failed:0,cancelled:0,unknown:0};
        for(const row of sms_campaign_recipients||[]) counts[row.status]=(counts[row.status]||0)+1;
        return {...c,counts,total:Object.values(counts).reduce((a,b)=>a+b,0)};
      });
      return NextResponse.json({campaigns});
    }
    if(body.action==="details"||body.action==="cancel"){
      const {data:c,error}=await db.from("sms_campaigns").select("id").eq("id",String(body.id||"")).eq("user_id",user.id).maybeSingle();
      if(error||!c) return NextResponse.json({error:"Schedule not found"},{status:404});
      if(body.action==="cancel"){
        const {error}=await db.from("sms_campaign_recipients").update({status:"cancelled",finished_at:new Date().toISOString()}).eq("campaign_id",c.id).eq("status","pending");
        if(error) throw new Error("Cancellation failed");
        return NextResponse.json({ok:true});
      }
      const rows=await db.from("sms_campaign_recipients").select("id,recipient,status,error_message,finished_at").eq("campaign_id",c.id).order("recipient").limit(500);
      if(rows.error) throw new Error("Could not load recipients");
      return NextResponse.json({recipients:rows.data});
    }
    if(body.action!=="create") return NextResponse.json({error:"Unknown action"},{status:404});
    if(body.consent!==true) throw new Error("Confirm that recipients agreed to receive SMS");
    const name=typeof body.name==="string"?body.name.trim():"";
    const message=typeof body.message==="string"?body.message.trim():"";
    const language=body.language;
    if(!name||name.length>120) throw new Error("Enter a campaign name (up to 120 characters)");
    if(!message||message.length>1000||/\{[a-z_]+\}/i.test(message)) throw new Error("Enter a complete message, up to 1000 characters");
    if(!["english","sinhala","singlish"].includes(language)) throw new Error("Invalid language");
    if(!Array.isArray(body.recipients)||body.recipients.length>500) throw new Error("Maximum 500 recipients per schedule");
    const recipients:string[]=[...new Set<string>(body.recipients.map(phone))];
    if(!recipients.length) throw new Error("Select at least one contact");
    const local=String(body.localDateTime||"");
    if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) throw new Error("Select date and time (Sri Lanka)");
    const at=new Date(local+":00+05:30");
    if(!Number.isFinite(+at)||+at<=Date.now()||+at>Date.now()+365*86400000) throw new Error("Choose a future time within one year");
    const {data:settings,error:settingsError}=await db.from("sms_settings").select("gateway_enabled,api_token_ciphertext,daily_limit").eq("user_id",user.id).single();
    if(settingsError||!settings?.gateway_enabled||!getApiToken(settings.api_token_ciphertext)) throw new Error("Configure and enable your Text.lk gateway first");
    const heartbeat=await db.from("sms_scheduler_state").select("last_run_at").eq("id",1).single();
    if(heartbeat.error||!heartbeat.data?.last_run_at||Date.now()-Date.parse(heartbeat.data.last_run_at)>20*60*1000) throw new Error("Scheduler is not online. Please try again when the server heartbeat is healthy.");
    const units=smsUnits(message).units;
    if(units*recipients.length>settings.daily_limit) throw new Error("This schedule needs "+units*recipients.length+" SMS units, exceeding your daily limit of "+settings.daily_limit+". Adjust SMS Settings first.");
    const {data:id,error}=await db.rpc("sms_create_campaign",{p_user:user.id,p_name:name,p_message:message,p_language:language,p_at:at.toISOString(),p_units:units,p_recipients:recipients});
    if(error) throw new Error("Could not save SMS schedule");
    return NextResponse.json({ok:true,id,recipients:recipients.length,units:units*recipients.length,scheduledAt:at.toISOString()});
  } catch(e) {
    const error=e instanceof Error?e.message:"Schedule request failed";
    return NextResponse.json({error},{status:error==="Unauthorized"?401:400});
  }
}
