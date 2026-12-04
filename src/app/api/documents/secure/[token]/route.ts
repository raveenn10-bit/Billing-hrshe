import { NextResponse } from "next/server";
import { jsPDF } from "jspdf";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { verifyDocumentToken } from "@/lib/textlk";

export const runtime="nodejs";
export const dynamic="force-dynamic";

export async function GET(_request:Request,{params}:{params:Promise<{token:string}>}){
  try{
    const {token}=await params; const payload=verifyDocumentToken(decodeURIComponent(token)); const db=getSupabaseAdmin();
    const {data,error}=await db.from("documents").select("document_number,customer_name,document_type,total,paid,status,issue_date,snapshot").eq("user_id",payload.userId).eq("document_number",payload.documentNumber).is("deleted_at",null).single();
    if(error||!data) return NextResponse.json({error:"Document not found"},{status:404});
    const s=data.snapshot||{}; const pdf=new jsPDF({format:"a4",unit:"mm"}); const balance=Math.max(Number(data.total||0)-Number(data.paid||0),0);
    pdf.setFillColor(6,26,58); pdf.rect(0,0,210,34,"F"); pdf.setTextColor(255,255,255); pdf.setFontSize(20); pdf.text("HARSH APEX DIGITAL SOLUTIONS",15,17); pdf.setFontSize(9); pdf.text("Secure customer document",15,25);
    pdf.setTextColor(19,35,63); pdf.setFontSize(22); pdf.text(String(data.document_type).toUpperCase(),15,51); pdf.setFontSize(11); pdf.text(`#${data.document_number}`,15,60);
    pdf.setDrawColor(220,228,238); pdf.roundedRect(15,70,180,36,3,3); pdf.setFontSize(9); pdf.text("PREPARED FOR",21,80); pdf.setFontSize(13); pdf.text(String(data.customer_name||"Customer"),21,89); pdf.setFontSize(9); if(s.phone)pdf.text(String(s.phone),21,98);
    pdf.setFillColor(240,247,255); pdf.roundedRect(15,116,180,50,3,3,"F"); pdf.setFontSize(11); pdf.text("PAYMENT SUMMARY",21,128); pdf.setFontSize(10); pdf.text(`Total: LKR ${Number(data.total||0).toLocaleString("en-LK")}`,21,139); pdf.text(`Paid: LKR ${Number(data.paid||0).toLocaleString("en-LK")}`,21,149); pdf.text(`Balance: LKR ${balance.toLocaleString("en-LK")}`,21,159);
    const items=Array.isArray(s.items)?s.items:[]; let y=181; pdf.setFontSize(11); pdf.text("SERVICES",15,y); y+=8; pdf.setFontSize(9); for(const [i,item] of items.slice(0,8).entries()){pdf.text(`${i+1}. ${String(item.name||"Service").slice(0,80)} — LKR ${(Number(item.price||0)*Number(item.qty||1)).toLocaleString("en-LK")}`,18,y); y+=7;}
    pdf.setFontSize(8); pdf.setTextColor(100,116,139); pdf.text("This expiring PDF link was issued securely by Harsh Apex Digital Solutions.",15,286);
    const out=Buffer.from(pdf.output("arraybuffer"));
    return new NextResponse(out,{headers:{"Content-Type":"application/pdf","Content-Disposition":`attachment; filename=\"${data.document_number}.pdf\"`,"Cache-Control":"private, no-store"}});
  }catch(error){return NextResponse.json({error:error instanceof Error?error.message:"Invalid secure link"},{status:401});}
}
