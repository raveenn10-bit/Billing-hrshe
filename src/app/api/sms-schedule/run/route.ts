import { NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "crypto";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getApiToken, messageHash, sendTextLk, DEMO_SENDER } from "@/lib/textlk";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 240;

type Job={id:string;campaign_id:string;recipient:string;user_id:string;message:string;language:string;units_per_recipient:number};
export async function POST(request:Request){
 const token=request.headers.get("authorization")?.replace(/^Bearer /,"")||"";
 if(!/^[a-f0-9]{64}$/.test(token)) return NextResponse.json({error:"Unauthorized"},{status:401});
 const db=getSupabaseAdmin();
 const state=await db.from("sms_scheduler_state").select("token_hash").eq("id",1).single();
 const expected=state.data?.token_hash||"";
 const supplied=createHash("sha256").update(token).digest("hex");
 if(state.error||expected.length!==supplied.length||!timingSafeEqual(Buffer.from(expected),Buffer.from(supplied))) return NextResponse.json({error:"Unauthorized"},{status:401});
 const claim=await db.rpc("sms_claim_campaign_recipients");
 if(claim.error) return NextResponse.json({error:"Queue unavailable"},{status:503});
 await db.from("sms_scheduler_state").update({last_run_at:new Date().toISOString()}).eq("id",1);
 const jobs=(claim.data||[]) as Job[];
 async function finish(job:Job,status:string,error:string|null){
   const r=await db.from("sms_campaign_recipients").update({status,error_message:error,finished_at:new Date().toISOString()}).eq("id",job.id).eq("status","processing");
   if(r.error) console.error("Scheduled SMS status write failed");
 }
 async function process(job:Job){
   let logId:string|null=null; let attempted=false;
   try {
     const setting=await db.from("sms_settings").select("gateway_enabled,api_token_ciphertext,sender_id").eq("user_id",job.user_id).single();
     if(setting.error||!setting.data?.gateway_enabled) throw new Error("SMS gateway is disabled");
     const access=getApiToken(setting.data.api_token_ciphertext);
     if(!access) throw new Error("Text.lk token is missing");
     const sender=setting.data.sender_id||DEMO_SENDER.id;
     const reserve=await db.rpc("sms_reserve_scheduled_log",{p_recipient_id:job.id,p_hash:messageHash(job.user_id,job.recipient,job.message),p_sender:sender});
     if(reserve.error||!reserve.data) throw new Error(reserve.error?.message||"SMS reservation failed");
     logId=reserve.data as string;
     attempted=true;
     const result=await sendTextLk(access,{recipient:job.recipient,senderId:sender,message:job.message});
     const uncertain=!result.ok&&(result.status>=500||result.status===429||result.status>=200&&result.status<300&&result.data?.status===undefined);
     const error=result.ok?null:uncertain?"Uncertain provider response; verify before retrying":String(result.data?.message||"Text.lk rejected SMS").slice(0,300);
     const logged=await db.from("sms_logs").update({provider_message_id:result.providerId,status:result.ok?"sent":uncertain?"queued":"failed",error_message:error,provider_response:result.data||{}}).eq("id",logId);
     if(logged.error){await finish(job,"unknown","Provider request made; log update failed. Verify before retrying.");return;}
     await finish(job,result.ok?"sent":uncertain?"unknown":"failed",error);
   } catch(e){
     const error=attempted?"Provider result uncertain; verify before retrying":e instanceof Error?e.message.slice(0,300):"Dispatch failed";
     if(logId) await db.from("sms_logs").update({error_message:error}).eq("id",logId);
     await finish(job,attempted?"unknown":"failed",error);
   }
 }
 // Limit gateway concurrency; atomic database reservations prevent duplicate queue execution.
 for(let i=0;i<jobs.length;i+=5) await Promise.all(jobs.slice(i,i+5).map(process));
 return NextResponse.json({ok:true,processed:jobs.length});
}
