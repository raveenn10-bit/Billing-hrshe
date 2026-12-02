import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase-admin";
import { runAgent } from "@/lib/ai-agent";

export async function POST(request:Request){
 try{
  await requireUser(request);
  const result=await runAgent("Hello, I need a business website. Reply briefly.","Website pricing requires administrator confirmation.");
  return NextResponse.json({ok:Boolean(result.reply),model:result.usage?.model||"fallback",tokens:result.usage?result.usage.inputTokens+result.usage.outputTokens:0});
 }catch{return NextResponse.json({ok:false,error:"AI connection test failed"},{status:500})}
}
