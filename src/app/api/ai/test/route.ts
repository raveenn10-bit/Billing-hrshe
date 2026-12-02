import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase-admin";
export async function POST(request:Request){
 try{
  await requireUser(request);
  const key=process.env.GEMINI_API_KEY,model=process.env.AI_MODEL||"gemini-2.5-flash-lite";
  if(!key)return NextResponse.json({ok:false,error:"GEMINI_API_KEY is missing"},{status:503});
  const response=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,{method:"POST",headers:{"Content-Type":"application/json","x-goog-api-key":key},body:JSON.stringify({contents:[{parts:[{text:"Reply only with OK"}]}],generationConfig:{maxOutputTokens:8}}),signal:AbortSignal.timeout(12000),cache:"no-store"});
  const body=await response.json() as any;
  if(!response.ok)return NextResponse.json({ok:false,model,error:String(body?.error?.message||`Gemini HTTP ${response.status}`).slice(0,180)},{status:502});
  return NextResponse.json({ok:Boolean(body?.candidates?.length),model,tokens:(body?.usageMetadata?.promptTokenCount||0)+(body?.usageMetadata?.candidatesTokenCount||0)});
 }catch{return NextResponse.json({ok:false,error:"AI connection test failed"},{status:500})}
}
