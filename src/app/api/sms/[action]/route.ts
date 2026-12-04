import { NextResponse } from "next/server";
import { getSupabaseAdmin, requireUser } from "@/lib/supabase-admin";
import { defaultTemplates, encryptToken, getApiToken, makeDocumentToken, messageHash, normalizePhone, renderTemplate, sendTextLk, smsUnits, DEMO_SENDER, PRODUCTION_SENDER } from "@/lib/textlk";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const publicSettings = (row: any) => ({
  gatewayEnabled: row?.gateway_enabled ?? true,
  automaticEnabled: row?.automatic_enabled ?? false,
  senderId: row?.sender_id || DEMO_SENDER.id,
  senderReference: row?.sender_reference || DEMO_SENDER.reference,
  customSenderId: row?.custom_sender_id || "",
  lowBalanceThreshold: row?.low_balance_threshold ?? 3,
  dailyLimit: row?.daily_limit ?? 20,
  tokenConfigured: Boolean(row?.api_token_ciphertext || process.env.TEXTLK_API_TOKEN),
  apiUrl: process.env.TEXTLK_API_URL || "https://app.text.lk/api/v3",
});

async function ensureDefaults(db: any, userId: string) {
  await db.from("sms_settings").upsert({ user_id:userId }, { onConflict:"user_id", ignoreDuplicates:true });
  await db.from("sms_templates").upsert(defaultTemplates.map(t=>({ user_id:userId, ...t, is_default:true })), { onConflict:"user_id,event_type,language", ignoreDuplicates:true });
}

export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  try {
    const { action } = await params;
    const { user } = await requireUser(request);
    const db = getSupabaseAdmin();
    const body = await request.json().catch(() => ({}));
    await ensureDefaults(db,user.id);

    if (action === "settings") {
      if (body.update) {
        const update: Record<string,unknown> = { updated_at:new Date().toISOString() };
        if (typeof body.gatewayEnabled === "boolean") update.gateway_enabled = body.gatewayEnabled;
        if (typeof body.automaticEnabled === "boolean") update.automatic_enabled = body.automaticEnabled;
        if (typeof body.lowBalanceThreshold === "number") update.low_balance_threshold = Math.max(0,Math.min(100000,Math.round(body.lowBalanceThreshold)));
        if (typeof body.dailyLimit === "number") update.daily_limit = Math.max(1,Math.min(10000,Math.round(body.dailyLimit)));
        if (typeof body.senderId === "string") {
          const allowed = [DEMO_SENDER.id,PRODUCTION_SENDER.id,"custom"];
          if (!allowed.includes(body.senderId)) throw new Error("Invalid Sender ID selection");
          const selected = body.senderId === DEMO_SENDER.id ? DEMO_SENDER : body.senderId === PRODUCTION_SENDER.id ? PRODUCTION_SENDER : { id:String(body.customSenderId||"").trim(), reference:"custom" };
          if (!selected.id || selected.id.length > 11) throw new Error("Custom Sender ID must be 1-11 characters");
          update.sender_id = selected.id; update.sender_reference = selected.reference; update.custom_sender_id = body.senderId === "custom" ? selected.id : null;
        }
        if (typeof body.apiToken === "string" && body.apiToken.trim()) update.api_token_ciphertext = encryptToken(body.apiToken.trim());
        const { error } = await db.from("sms_settings").update(update).eq("user_id",user.id);
        if (error) throw new Error(error.message);
      }
      const { data: settings } = await db.from("sms_settings").select("*").eq("user_id",user.id).single();
      const { data: templates } = await db.from("sms_templates").select("id,event_type,language,name,category,body,enabled,favorite,is_default,updated_at").eq("user_id",user.id).order("favorite",{ascending:false}).order("name");
      const { data: customers } = await db.from("customers").select("id,name,business_name,phone,email,website").eq("user_id",user.id).order("name").limit(500);
      const { data: documents } = await db.from("documents").select("document_number,customer_name,document_type,total,paid,status,issue_date,snapshot").eq("user_id",user.id).is("deleted_at",null).order("created_at",{ascending:false}).limit(200);
      const sinceToday = new Date(); sinceToday.setUTCHours(0,0,0,0);
      const sinceMonth = new Date(Date.UTC(sinceToday.getUTCFullYear(),sinceToday.getUTCMonth(),1));
      const { data: logs } = await db.from("sms_logs").select("id,document_number,customer_name,recipient,event_type,language,status,sms_units,error_message,created_at,sender_id").eq("user_id",user.id).order("created_at",{ascending:false}).limit(100);
      const usage = (logs||[]).reduce((a:any,l:any)=>{ const at=new Date(l.created_at); if(at>=sinceMonth)a.month+=l.sms_units||0; if(at>=sinceToday)a.today+=l.sms_units||0; if(l.status==="failed"||l.status==="rejected")a.failed++; return a; },{today:0,month:0,failed:0});
      return NextResponse.json({ settings:publicSettings(settings), templates:templates||[], customers:customers||[], documents:documents||[], logs:logs||[], usage, providerBalance:null, providerBalanceNote:"Text.lk balance endpoint is not documented; shown usage is recorded locally." });
    }

    if (action === "templates") {
      if (body.deleteId) { const {error}=await db.from("sms_templates").delete().eq("user_id",user.id).eq("id",String(body.deleteId)).eq("is_default",false); if(error)throw new Error(error.message); return NextResponse.json({ok:true}); }
      if (body.restoreDefaults) { const rows=defaultTemplates.map(t=>({user_id:user.id,...t,is_default:true,enabled:true,updated_at:new Date().toISOString()})); const {error}=await db.from("sms_templates").upsert(rows,{onConflict:"user_id,event_type,language"}); if(error)throw new Error(error.message); return NextResponse.json({ok:true}); }
      if (!Array.isArray(body.templates)) throw new Error("Templates are required");
      const rows = body.templates.slice(0,200).map((t:any)=>({ user_id:user.id, event_type:String(t.event_type), language:String(t.language), name:String(t.name||t.event_type).slice(0,100), category:String(t.category||"Custom").slice(0,60), body:String(t.body).slice(0,1000), enabled:t.enabled!==false, favorite:Boolean(t.favorite), is_default:Boolean(t.is_default), updated_at:new Date().toISOString() }));
      const { error } = await db.from("sms_templates").upsert(rows,{onConflict:"user_id,event_type,language"});
      if(error) throw new Error(error.message);
      return NextResponse.json({ok:true});
    }

    if (action === "custom") {
      const {data:settings}=await db.from("sms_settings").select("*").eq("user_id",user.id).single();
      if(!settings?.gateway_enabled) return NextResponse.json({error:"SMS Gateway is switched off"},{status:400});
      const token=getApiToken(settings.api_token_ciphertext); if(!token)return NextResponse.json({error:"Text.lk API token is not configured"},{status:400});
      const message=String(body.message||"").trim(); if(!message||message.length>1000)throw new Error("Message is empty or too long");
      if(/\{[a-z_]+\}/i.test(message))throw new Error("Resolve all dynamic variables before sending");
      const raw:any[]=Array.isArray(body.recipients)?body.recipients:[]; const recipients:string[]=[...new Set<string>(raw.map((v:any)=>normalizePhone(String(v))))].slice(0,50);
      if(!recipients.length)throw new Error("Select at least one recipient");
      const estimate=smsUnits(message), totalUnits=estimate.units*recipients.length;
      const since=new Date(Date.now()-86400000).toISOString(); const {data:day}=await db.from("sms_logs").select("sms_units").eq("user_id",user.id).gte("created_at",since).in("status",["sent","delivered","queued"]);
      const used=(day||[]).reduce((s:number,l:any)=>s+(l.sms_units||0),0); if(used+totalUnits>settings.daily_limit)return NextResponse.json({error:"This batch exceeds the daily SMS unit limit"},{status:429});
      const results=[]; for(const recipient of recipients){ const hash=messageHash(user.id,recipient,message); const {data:duplicate}=await db.from("sms_logs").select("id").eq("user_id",user.id).eq("message_hash",hash).in("status",["sent","delivered","queued"]).gte("created_at",since).limit(1).maybeSingle(); if(duplicate){results.push({recipient,ok:false,error:"Duplicate blocked"});continue;} const result=await sendTextLk(token,{recipient,senderId:settings.sender_id||DEMO_SENDER.id,message}); await db.from("sms_logs").insert({user_id:user.id,recipient,event_type:"custom",language:body.language||"english",message,message_hash:hash,provider_message_id:result.providerId,sender_id:settings.sender_id||DEMO_SENDER.id,status:result.ok?"sent":"failed",sms_units:estimate.units,provider_response:result.data,error_message:result.ok?null:(result.data?.message||`HTTP ${result.status}`)}); results.push({recipient,ok:result.ok,error:result.ok?null:(result.data?.message||"Rejected")}); }
      return NextResponse.json({ok:results.some((r:any)=>r.ok),results,units:totalUnits,accepted:results.filter((r:any)=>r.ok).length,failed:results.filter((r:any)=>!r.ok).length});
    }

    if (action === "send" || action === "test") {
      const { data: settings } = await db.from("sms_settings").select("*").eq("user_id",user.id).single();
      if (!settings?.gateway_enabled) return NextResponse.json({error:"SMS Gateway is switched off"},{status:400});
      const token = getApiToken(settings.api_token_ciphertext);
      if (!token) return NextResponse.json({error:"Text.lk API token is not configured"},{status:400});
      const recipient = normalizePhone(String(body.phone||""));
      const now = Date.now(); const hourAgo = new Date(now-3600000).toISOString(); const dayAgo = new Date(now-86400000).toISOString();
      const { count:hourCount } = await db.from("sms_logs").select("id",{count:"exact",head:true}).eq("user_id",user.id).gte("created_at",hourAgo);
      const { data:dayLogs } = await db.from("sms_logs").select("sms_units").eq("user_id",user.id).gte("created_at",dayAgo).in("status",["sent","delivered","queued"]);
      const dayUnits=(dayLogs||[]).reduce((s:number,l:any)=>s+(l.sms_units||0),0);
      if ((hourCount||0)>=10) return NextResponse.json({error:"Hourly SMS rate limit reached"},{status:429});
      if (dayUnits>=settings.daily_limit) return NextResponse.json({error:"Daily SMS unit limit reached"},{status:429});

      let document:any=null; let eventType=String(body.eventType||"invoice_created"); let message=String(body.message||"").trim();
      if(action==="test") { message=message||"Harsh Apex Text.lk connection test. No reply needed."; eventType="test"; }
      else {
        if(!body.documentNumber) throw new Error("Save the document before sending SMS");
        const {data}=await db.from("documents").select("document_number,customer_name,document_type,total,paid,status,snapshot").eq("user_id",user.id).eq("document_number",String(body.documentNumber)).is("deleted_at",null).single();
        if(!data) throw new Error("Saved document not found"); document=data;
        const language=["english","sinhala","singlish"].includes(body.language)?body.language:"english";
        const {data:tpl}=await db.from("sms_templates").select("body").eq("user_id",user.id).eq("event_type",eventType).eq("language",language).eq("enabled",true).maybeSingle();
        const fallback=defaultTemplates.find(t=>t.event_type===eventType&&t.language===language)||defaultTemplates[0];
        const secureToken=makeDocumentToken({userId:user.id,documentNumber:data.document_number,expires:Date.now()+7*86400000});
        const secureLink=`${new URL(request.url).origin}/api/documents/secure/${encodeURIComponent(secureToken)}`;
        message=renderTemplate(tpl?.body||fallback.body,{ customer_name:data.customer_name, document_number:data.document_number, quotation_number:data.document_number, invoice_number:data.document_number, total_amount:Number(data.total||0).toLocaleString("en-LK"), paid_amount:Number(data.paid||0).toLocaleString("en-LK"), balance:Math.max(Number(data.total||0)-Number(data.paid||0),0).toLocaleString("en-LK"), secure_link:secureLink });
      }
      if(!message || message.length>1000) throw new Error("SMS message is empty or too long");
      const estimate=smsUnits(message); if(dayUnits+estimate.units>settings.daily_limit) return NextResponse.json({error:"This message exceeds the remaining daily SMS unit limit"},{status:429});
      const hash=messageHash(user.id,recipient,message);
      const {data:duplicate}=await db.from("sms_logs").select("id").eq("user_id",user.id).eq("message_hash",hash).in("status",["sent","delivered","queued"]).gte("created_at",new Date(now-86400000).toISOString()).limit(1).maybeSingle();
      if(duplicate) return NextResponse.json({error:"Duplicate SMS blocked (same recipient and message within 24 hours)"},{status:409});
      const senderId=settings.sender_id||DEMO_SENDER.id;
      const result=await sendTextLk(token,{recipient,senderId,message});
      await db.from("sms_logs").insert({user_id:user.id,document_number:document?.document_number||null,customer_name:document?.customer_name||null,recipient,event_type:eventType,language:body.language||"english",message,message_hash:hash,provider_message_id:result.providerId,sender_id:senderId,status:result.ok?"sent":"failed",sms_units:estimate.units,provider_response:result.data,error_message:result.ok?null:(result.data?.message||`HTTP ${result.status}`)});
      if(!result.ok) return NextResponse.json({error:result.data?.message||"Text.lk rejected the SMS",providerStatus:result.status},{status:502});
      return NextResponse.json({ok:true,status:"accepted_by_provider",providerMessageId:result.providerId,units:estimate.units,message});
    }
    return NextResponse.json({error:"Unknown SMS action"},{status:404});
  } catch(error) {
    const message=error instanceof Error?error.message:"SMS request failed";
    return NextResponse.json({error:message},{status:message==="Unauthorized"?401:400});
  }
}
