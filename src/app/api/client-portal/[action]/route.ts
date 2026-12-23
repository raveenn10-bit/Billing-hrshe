import {NextResponse} from "next/server";
import {createHash,randomBytes} from "crypto";
import {getSupabaseAdmin,requireUser} from "@/lib/supabase-admin";
import {makeDocumentToken} from "@/lib/textlk";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const respond=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"}});
const hash=(token:string)=>createHash("sha256").update(token).digest("hex");
const https=(value:unknown)=>{if(!value)return null;const u=new URL(String(value));if(u.protocol!=="https:"||u.username||u.password||String(value).length>2048)throw Error("Enter a valid HTTPS link.");return u.href};
export async function POST(request:Request,{params}:{params:Promise<{action:string}>}){
 try{
  if(Number(request.headers.get("content-length")||0)>950000)return respond({error:"Request too large."},413);
  const raw=await request.text();if(raw.length>950000)return respond({error:"Request too large."},413);
  const body=JSON.parse(raw||"{}");const {action}=await params;const db=getSupabaseAdmin();
  if(action==="admin"){
   const {user}=await requireUser(request);
   if(body.action==="revoke"){
    const {error}=await db.from("apex_customer_portals").update({revoked_at:new Date().toISOString()}).eq("user_id",user.id).eq("id",String(body.id)).select("id").single();if(error)throw Error("Link not found.");return respond({ok:true});
   }
   if(body.action!=="create")return respond({error:"Unknown action."},400);
   const documentNumber=String(body.documentNumber||"");const days=Number(body.days);
   if(![1,7,14,30].includes(days))throw Error("Invalid link expiry.");
   const {data:doc}=await db.from("documents").select("document_number").eq("user_id",user.id).eq("document_number",documentNumber).is("deleted_at",null).single();
   if(!doc)throw Error("Saved document not found.");
   const token=randomBytes(32).toString("base64url");
   const {error}=await db.from("apex_customer_portals").insert({user_id:user.id,document_number:documentNumber,token_hash:hash(token),expires_at:new Date(Date.now()+days*86400000).toISOString(),demo_url:https(body.demoUrl),payment_url:https(body.paymentUrl)});if(error)throw Error("Could not create portal.");
   return respond({token});
  }
  if(action!=="view"&&action!=="submit")return respond({error:"Unknown action."},404);
  const token=String(body.token||"");if(!/^[A-Za-z0-9_-]{43}$/.test(token))return respond({error:"Link invalid or expired."},404);
  const {data:link}=await db.from("apex_customer_portals").select("id,user_id,document_number,expires_at,revoked_at,demo_url,payment_url").eq("token_hash",hash(token)).maybeSingle();
  if(!link||link.revoked_at||Date.parse(link.expires_at)<=Date.now())return respond({error:"Link invalid or expired."},404);
  const {data:d}=await db.from("documents").select("document_number,customer_name,document_type,total,paid,status,issue_date,snapshot").eq("user_id",link.user_id).eq("document_number",link.document_number).is("deleted_at",null).maybeSingle();
  if(!d)return respond({error:"Document unavailable."},404);
  if(action==="view"){
    const {data:projects}=await db.from("apex_projects").select("title,stage").eq("user_id",link.user_id).eq("document_number",link.document_number).limit(5);
    const expires=Math.min(Date.parse(link.expires_at),Date.now()+10*60000);
    const pdfToken=makeDocumentToken({userId:link.user_id,documentNumber:link.document_number,expires});
    return respond({document:{number:d.document_number,customer:d.customer_name,type:d.document_type,total:Number(d.total),paid:Number(d.paid),status:d.status,date:d.issue_date,items:Array.isArray(d.snapshot?.items)?d.snapshot.items.slice(0,50).map((v:any)=>({name:String(v.name||"Service").slice(0,200),qty:Number(v.qty)||0,price:Number(v.price)||0})):[]},projects:projects||[],demoUrl:link.demo_url,paymentUrl:link.payment_url,pdfUrl:"/api/documents/secure/"+encodeURIComponent(pdfToken),expiresAt:link.expires_at});
  }
  const kind=String(body.kind||"");if(!["approval","feedback","support","payment_slip"].includes(kind))throw Error("Invalid request type.");
  if(kind==="approval"&&d.document_type!=="Quotation")throw Error("Only quotations can be approved.");
  const message=String(body.message||"").trim();if(!message||message.length>2000)throw Error("Enter a message up to 2000 characters.");
  let attachment:string|null=null;
  if(kind==="payment_slip"){
   attachment=String(body.attachment||"");const m=attachment.match(/^data:(image\/jpeg|image\/png|application\/pdf);base64,([A-Za-z0-9+/=]+)$/);
   if(!m||attachment.length>850000)throw Error("Upload a JPEG, PNG or PDF under 600 KB.");
   const bytes=Buffer.from(m[2],"base64");const valid=m[1]==="image/jpeg"?bytes.subarray(0,3).equals(Buffer.from([255,216,255])):m[1]==="image/png"?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):bytes.subarray(0,5).toString()==="%PDF-";
   if(!valid||bytes.length>600*1024)throw Error("Invalid attachment.");
  }
  const {count,error:countError}=await db.from("apex_customer_requests").select("id",{count:"exact",head:true}).eq("portal_id",link.id);
  if(countError||Number(count)>=20)return respond({error:"Request limit reached. Contact Harsh Apex directly."},429);
  const {error}=await db.from("apex_customer_requests").insert({user_id:link.user_id,portal_id:link.id,document_number:link.document_number,kind,message,attachment});if(error)throw Error("Unable to save request.");
  return respond({ok:true});
 }catch(e){const message=e instanceof Error?e.message:"Request failed.";return respond({error:message==="Unauthorized"?"Sign in required.":message},message==="Unauthorized"?401:400);}
}
