"use client";

// Cloud sync build 2

import { useEffect, useMemo, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import dynamic from "next/dynamic";
import type { WhatsAppLead } from "@/components/WhatsAppLeads";
import type { QuotePayload } from "@/components/ConversationAnalysis";
import { calcTotals } from "@/lib/quote-math";
import { authPost } from "@/lib/api-client";
import {
  BarChart3, Bot, Check, ChevronDown, CircleDollarSign, Clock3, Download, FilePlus2,
  FileText, LayoutDashboard, Menu, Plus, Printer, ReceiptText, Save, Search,
  Settings, Trash2, UserRound, UsersRound, WalletCards, X, Fingerprint, KeyRound,
  MessagesSquare, BookOpen, MessageSquareText, Send, Undo2, Moon, Sun, Bell, CalendarClock, FolderKanban, ShieldCheck,
} from "lucide-react";

// Defer heavy tools until the user opens their navigation section.
function ModuleSkeleton(){return <section className="page apex-loading" role="status" aria-label="Loading section"><span className="apex-skeleton apex-skeleton-heading"/><div className="stats">{[0,1,2].map(i=><div className="apex-skeleton apex-skeleton-card" key={i}/>)}</div><div className="panel apex-skeleton-panel">{[0,1,2,3,4].map(i=><span key={i} className="apex-skeleton apex-skeleton-row"/>)}</div><small>Loading section…</small></section>}
const WhatsAppLeads=dynamic(()=>import("@/components/WhatsAppLeads"),{ssr:false,loading:ModuleSkeleton});
const AIAgentModule=dynamic(()=>import("@/components/AIAgentModule"),{ssr:false,loading:ModuleSkeleton});
const ConversationAnalysis=dynamic(()=>import("@/components/ConversationAnalysis"),{ssr:false,loading:ModuleSkeleton});
const KnowledgeBase=dynamic(()=>import("@/components/KnowledgeBase"),{ssr:false,loading:ModuleSkeleton});
const SMSSettings=dynamic(()=>import("@/components/SMSSettings"),{ssr:false,loading:ModuleSkeleton});
const BusinessWorkspace=dynamic(()=>import("@/components/BusinessWorkspace"),{ssr:false,loading:ModuleSkeleton});

type DocType = "Quotation" | "Advance Payment Invoice" | "Full Payment Invoice" | "Payment Receipt";
type Status = "Pending" | "Partially Paid" | "Paid" | "Unpaid" | "Overdue";
type QuotationStage = "Draft" | "Sent" | "Accepted" | "Declined";
type Item = { id: number; name: string; description: string; qty: number; price: number; free?: boolean; discount?: boolean };
type PastedQuote={title:string;description:string;features:string[];benefits:string[];storage:string[];conditions:string[];paymentTerms:string[];originalPrice:number;quantity:number;discount:number;discountName:string;expectedTotal:number;advancePct:number;issueDate:string;customerName:string;phone:string;email:string;website:string;itemName:string};
function parsePastedQuote(raw:string, overrides:Record<string,string>={}):PastedQuote{
  if(raw.length>50000)throw Error("Paste a quotation shorter than 50,000 characters.");
  const lines=raw.normalize("NFKC").split(/\r?\n/).map(line=>line.replace(/\*\*|__|~~|`/g,"").replace(/^[\s#>*•▪✓✅🎄📌💰💵📋📅]+/u,"").replace(/^\d+[.)]\s+/,"").trim()).filter(line=>line&&!/^[-–—_=\s|:]+$/.test(line));
  const normalize=(s:string)=>s.toLowerCase().replace(/&/g,"and").replace(/[^a-z0-9%]+/g," ").trim();
  const field=(...labels:string[])=>{
    for(const label of labels){
      const key=normalize(label);
      for(let i=0;i<lines.length;i++){
        const line=lines[i];
        const cells=line.includes("|")?line.split("|").map(x=>x.trim()).filter(Boolean):[];
        if(cells.length>=2&&normalize(cells[0])===key)return cells[1];
        const pair=line.match(/^(.+?)\s*[:：]\s*(.*)$/)||line.match(/^(.+?)\s+[–—-]\s+(.+)$/);
        if(pair&&normalize(pair[1])===key)return pair[2]||lines[i+1]||"";
        if(normalize(line)===key&&lines[i+1])return lines[i+1];
        const amountLine=line.match(/^(.+?)\s+((?:LKR|Rs\.?|රු\.?)\s*[\d,]+(?:\.\d{1,2})?)\s*$/i);
        if(amountLine&&normalize(amountLine[1])===key)return amountLine[2];
      }
    }
    return "";
  };
  const headings=["Project Description","Project Overview","Overview","Proposed System Features","System Features","Features","Scope of Work","Proposed Features","Free Benefits","Benefits","Included Benefits","Free Inclusions","Cloud Storage Policy","Storage Policy","Pricing","Pricing Details","Price Breakdown","Investment","Project Investment","Payment Terms","Payment Details","Terms & Conditions","Terms and Conditions","Quotation Generation Instructions"];
  const isHeading=(line:string,heading:string)=>normalize(line)===normalize(heading);
  const section=(heading:string)=>{
    const i=lines.findIndex(line=>isHeading(line,heading));
    if(i<0)return [];
    const result:string[]=[];
    for(let j=i+1;j<lines.length;j++){
      if(headings.some(h=>isHeading(lines[j],h))||/^Final payable quotation amount\b/i.test(lines[j]))break;
      result.push(lines[j]);
    }
    return result;
  };
  const firstSection=(...names:string[])=>names.map(section).find(x=>x.length)||[];
  const amount=(label:string,value:string,required=true)=>{
    if(!value){if(required)throw Error("Missing "+label+".");return 0;}
    const cleaned=value.replace(/^(?:[-−]\s*)?(?:LKR|Rs\.?|රු\.?)\s*/i,"").replace(/^[-−]\s*/,"").replace(/\s*(?:LKR|Rs\.?)$/i,"").replace(/,/g,"").trim();
    if(!/^\d+(?:\.\d{1,2})?$/.test(cleaned)||!Number.isFinite(Number(cleaned))||Number(cleaned)>999999999999.99)throw Error("Invalid "+label+".");
    return Number(cleaned);
  };
  const cents=(n:number)=>Math.round(n*100);
  const titleCandidate=lines.slice(0,15).find(l=>l.length>=8&&l.length<=180&&/\b(ERP|Payroll|Management System|Website|E-Commerce|POS|Development|Software|Application|Design|System)\b/i.test(l)&&!/^create |^prepared |^from |^customer |^date |^project description|^project overview|^quotation generation/i.test(l)&&!headings.some(h=>isHeading(l,h))&&!/\b(?:LKR|Rs\.)\s*[\d,]/i.test(l));
  const title=overrides.title?.trim()||field("Quotation Title","Project Title","Project Name","Title","Item","Service")||titleCandidate?.replace(/^(?:quotation|proposal)\s*[:–—-]\s*/i,"")||"";
  const itemName=field("Item","Service")||title;
  if(!title||!itemName)throw Error("Enter the project title in Quick details below, then create the draft.");
  const finalText=overrides.total?.trim()||field("Final Total","Final Offer Price","Final Price","Final Project Price","Total Payable","Grand Total","Total Project Cost","Total Project Value","Total Investment","Offer Price","Christmas Offer Price","Discounted Price","Final Amount","Total Amount","Total");
  const originalText=overrides.original?.trim()||field("Original Unit Price","Original Price","Original Project Price","Regular Price","Standard Price","Normal Price","Unit Price","Project Price","Original Total");
  const discountText=overrides.discount?.trim()||field("Fixed Discount Amount","Discount Amount","Christmas Special Offer Discount","Christmas Discount","Special Discount","Discount");
  const quantity=amount("Quantity",field("Quantity","Qty")||"1");
  if(!Number.isInteger(quantity)||quantity<=0||quantity>10000)throw Error("Quantity must be a positive whole number.");
  const expectedTotal=amount("Final Total (or enter it in Quick details)",finalText);
  const originalPrice=originalText?amount("Original Price",originalText):discountText?((expectedTotal+amount("Discount",discountText))/quantity):expectedTotal/quantity;
  const gross=originalPrice*quantity;
  const discount=discountText?amount("Discount",discountText):Math.round((gross-expectedTotal)*100)/100;
  if(discount<0)throw Error("Original price cannot be less than final price.");
  if(expectedTotal<=0||discount>gross||cents(gross)-cents(discount)!==cents(expectedTotal))throw Error("Original price × quantity − discount must equal Final Total exactly.");
  const finalInstruction=lines.find(l=>/^Final payable quotation amount must be exactly /i.test(l));
  if(finalInstruction&&cents(amount("Final payable quotation amount",finalInstruction.replace(/^Final payable quotation amount must be exactly /i,"").replace(/\.+$/,"")))!==cents(expectedTotal))throw Error("Final payable amount conflicts with Final Total.");
  const savingsText=field("Customer Savings");
  if(savingsText){const n=Number(savingsText.replace(/%$/,""));if(!Number.isFinite(n)||Math.abs(n-discount/gross*100)>0.011)throw Error("Customer savings percentage does not match the discount.");}
  const received=amount("Received Payment",field("Received Payment"),false);
  if(received!==0)throw Error("Paste Import creates unpaid quotations only. Record actual payments separately.");
  const payStatus=field("Payment Status");
  if(payStatus&&!/^(unpaid|pending)$/i.test(payStatus))throw Error("Paste Import requires an unpaid quotation.");
  const advanceLine=lines.find(l=>/\badvance\b/i.test(l)&&/\d+(?:\.\d+)?\s*%/.test(l));
  const advanceMatch=advanceLine?.match(/(\d+(?:\.\d+)?)\s*%/);
  const advancePct=overrides.advance?.trim()?Number(overrides.advance):advanceMatch?Number(advanceMatch[1]):50;
  const advanceMoney=advanceLine?.match(/(?:LKR|Rs\.?)\s*([\d,]+(?:\.\d{1,2})?)/i);
  if(!Number.isFinite(advancePct)||advancePct<0||advancePct>100||(advanceMoney&&cents(amount("Advance Payment",advanceMoney[1]))!==cents(expectedTotal*advancePct/100)))throw Error("Advance amount does not match the advance percentage.");
  const remainingLine=lines.find(l=>/^Remaining Payment\s*\(/i.test(l));
  const remainingMatch=remainingLine?.match(/\((\d+(?:\.\d+)?)%\)\s*:\s*(.+)$/);
  if(remainingLine&&(!remainingMatch||Math.abs(Number(remainingMatch[1])+advancePct-100)>0.0001||cents(amount("Remaining Payment",remainingMatch[2]))!==cents(expectedTotal*(100-advancePct)/100)))throw Error("Remaining payment does not match the final total.");
  const outstanding=field("Current Outstanding Balance");
  if(outstanding&&cents(amount("Current Outstanding Balance",outstanding))!==cents(expectedTotal))throw Error("Outstanding balance must equal the unpaid total.");
  const dateText=field("Quotation Date","Issue Date","Date");
  let issueDate="";
  if(dateText){
    const iso=dateText.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const long=dateText.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
    if(iso)issueDate=dateText;
    else if(long){const months=["january","february","march","april","may","june","july","august","september","october","november","december"];const m=months.indexOf(long[2].toLowerCase());if(m>=0)issueDate=long[3]+"-"+String(m+1).padStart(2,"0")+"-"+long[1].padStart(2,"0");}
    if(!issueDate||!Number.isFinite(Date.parse(issueDate))||new Date(issueDate).toISOString().slice(0,10)!==issueDate)throw Error("Use a valid quotation date (YYYY-MM-DD or 10 December 2026).");
  }else issueDate=new Date(Date.now()+5.5*3600000).toISOString().slice(0,10);
  return {title,itemName,description:section("Project Description").join("\n")||section("Project Overview").join("\n")||field("Project Description","Project Overview"),features:firstSection("Proposed System Features","System Features","Features","Scope of Work","Proposed Features"),benefits:firstSection("Free Benefits","Benefits","Included Benefits","Free Inclusions"),storage:firstSection("Cloud Storage Policy","Storage Policy"),conditions:firstSection("Terms & Conditions","Terms and Conditions"),paymentTerms:firstSection("Payment Terms","Payment Details"),originalPrice,quantity,discount,discountName:field("Discount Name")||(raw.match(/Christmas/i)?"Christmas Special Offer":"Discount"),expectedTotal,advancePct,issueDate,customerName:field("Customer Name","Customer / Company","Customer","Client Name","Prepared For","Company Name"),phone:field("Customer Phone")||field("Phone / WhatsApp"),email:field("Customer Email"),website:field("Customer Website")};
}

type DocumentRecord = { id: string; customer: string; type: DocType; total: number; paid: number; status: Status; date: string; snapshot?: any; deletedAt?: string | null };
type CustomerRecord = { id: string; name: string; businessName: string; phone: string; email: string; website: string; address: string; notes: string; updatedAt?: string };

// Shared financial scope: receipts and unaccepted quotes are not additional project revenue.
function financialDocuments(docs:DocumentRecord[]) {
  return docs.filter(d=>!d.deletedAt&&(d.type==="Advance Payment Invoice"||d.type==="Full Payment Invoice"||(d.type==="Quotation"&&d.snapshot?.quotationStage!=="Declined"&&(d.snapshot?.quotationStage==="Accepted"||d.paid>0))));
}
function financialTotals(docs:DocumentRecord[]) {
  const bills=financialDocuments(docs);
  return {bills,total:bills.reduce((a,d)=>a+d.total,0),received:bills.reduce((a,d)=>a+d.paid,0),due:bills.reduce((a,d)=>a+Math.max(0,d.total-d.paid),0)};
}

const money = (value: number) => new Intl.NumberFormat("en-LK", { maximumFractionDigits: 0 }).format(value || 0);
const today = new Date().toISOString().slice(0, 10);

const seedDocs: DocumentRecord[] = [
  { id: "HA-ADV-2026-001", customer: "RD Computers", type: "Advance Payment Invoice", total: 30000, paid: 0, status: "Pending", date: "2026-11-29" },
];

export default function BillingApp() {
  const [active, setActive] = useState("dashboard");
  const [theme,setTheme]=useState<"system"|"light"|"dark">("system");
  const [systemDark,setSystemDark]=useState(false);
  useEffect(()=>{const media=window.matchMedia("(prefers-color-scheme: dark)");const sync=()=>setSystemDark(media.matches);sync();media.addEventListener("change",sync);try{const stored=localStorage.getItem("apex-theme");if(stored==="light"||stored==="dark"||stored==="system")setTheme(stored);}catch{}return()=>media.removeEventListener("change",sync);},[]);
  const dark=theme==="dark"||(theme==="system"&&systemDark);
  const changeTheme=(value:"system"|"light"|"dark")=>{setTheme(value);try{localStorage.setItem("apex-theme",value);}catch{}};
  const [mobileMenu, setMobileMenu] = useState(false);
  useEffect(()=>{if(!mobileMenu)return;const close=(e:KeyboardEvent)=>{if(e.key==="Escape")setMobileMenu(false)};window.addEventListener("keydown",close);return()=>window.removeEventListener("keydown",close);},[mobileMenu]);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const dashboardTotals=useMemo(()=>financialTotals(docs),[docs]);
  const [cloudReady,setCloudReady]=useState(false);
  const [cloudError,setCloudError]=useState(false);
  const [editingId,setEditingId]=useState("");
  const saveLock=useRef(false);
  const [deletedDocs, setDeletedDocs] = useState<DocumentRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [customerSearch, setCustomerSearch] = useState("");
  const [customerSaving, setCustomerSaving] = useState(false);
  const [customerDraft, setCustomerDraft] = useState<CustomerRecord>({ id: "", name: "", businessName: "", phone: "", email: "", website: "", address: "", notes: "" });
  const [customer, setCustomer] = useState("RD Computers");
  const [website, setWebsite] = useState("rdcomputers.lk");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [type, setType] = useState<DocType>("Advance Payment Invoice");
  const [status, setStatus] = useState<Status>("Pending");
  const [issueDate, setIssueDate] = useState(today);
  const [dueDate, setDueDate] = useState("");
  const [paid, setPaid] = useState(0); // never assume a payment
  const [advancePct, setAdvancePct] = useState(50);
  const [notes, setNotes] = useState("Thank you for choosing Harsh Apex Digital Solutions.");
  const [signature, setSignature] = useState("");
  const [installationDetails, setInstallationDetails] = useState("");
  const [serialDetails, setSerialDetails] = useState("");
  const [softwareDetails, setSoftwareDetails] = useState("");
  const [warrantyDetails, setWarrantyDetails] = useState("");
  const [customNumber, setCustomNumber] = useState("");
  const [businessName, setBusinessName] = useState("Harsh Apex Digital Solutions");
  const [businessWebsite, setBusinessWebsite] = useState("harshapex.com.lk");
  const [businessPhone, setBusinessPhone] = useState("077 066 3154");
  const [businessEmail, setBusinessEmail] = useState("hello@harshapex.com.lk");
  const [bankName, setBankName] = useState("");
  const [bankBranch, setBankBranch] = useState("");
  const [bankAccountName, setBankAccountName] = useState("");
  const [bankAccountNumber, setBankAccountNumber] = useState("");
  const [signerName, setSignerName] = useState("K. Chamilka Harshan");
  const [signerTitle, setSignerTitle] = useState("Founder / Lead Developer");
  const [brandMessage, setBrandMessage] = useState("BUSINESS\nOUR DIGITAL SOLUTION\nWE BUILD WEBSITES, SYSTEMS\nAND SMART SOLUTIONS");
  const [terms, setTerms] = useState("This document is issued by Harsh Apex Digital Solutions.\nWork commences after the agreed advance payment is received.\nRemaining balance is due upon project completion and delivery.\nIncluded services are provided at no additional charge.");
  const [customLogo, setCustomLogo] = useState("");
  const [items, setItems] = useState<Item[]>([
    { id: 1, name: "Full E-Commerce Website Redesign & Development", description: "Complete redesign and development of e-commerce website", qty: 1, price: 30000 },
    { id: 2, name: "Web Hosting (1 Year) - INCLUDED", description: "1 year web hosting included at no additional charge", qty: 1, price: 0, free: true },
    { id: 3, name: "SEO Services (3 Months) - INCLUDED", description: "3 months SEO services included at no additional charge", qty: 1, price: 0, free: true },
  ]);
  const [pastedText,setPastedText]=useState("");
  const [pasteOpen,setPasteOpen]=useState(false);
  const [pasteError,setPasteError]=useState("");
  const [pasteDetails,setPasteDetails]=useState<Record<string,string>>({});
  const [pastedQuote,setPastedQuote]=useState<PastedQuote|null>(null);
  const [saving, setSaving] = useState(false);
  const [smsLanguage, setSmsLanguage] = useState<"english"|"sinhala"|"singlish">("english");
  const [toast, setToast] = useState("");
  const invoiceRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const saved = localStorage.getItem("harsh-apex-documents");
    // Cloud records are authoritative; never automatically restore stale local records.
    const savedSignature = localStorage.getItem("harsh-apex-signature");
    if (savedSignature) setSignature(savedSignature);
    const savedLogo = localStorage.getItem("harsh-apex-custom-logo");
    if (savedLogo) setCustomLogo(savedLogo);
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  }, []);

  const totals = useMemo(() => calcTotals(items, advancePct, paid), [items, advancePct, paid]);
  const { total, due } = totals;
  const advance=pastedQuote?Math.round(total*advancePct)/100:totals.advance;
  const [aiContext, setAiContext] = useState<{ draftId: string; conversationId: string | null; phone: string; warnings: string[] } | null>(null);
  const year=issueDate.slice(0,4)||String(new Date().getFullYear());
  const nextSequence=Math.max(0,...[...docs,...deletedDocs].map(d=>{const match=d.id.match(new RegExp("^HA-[A-Z]+-"+year+"-([0-9]+)$"));return match?Number(match[1]):0;}))+1;
  const nextNumber = `${type === "Quotation" ? "HA-QTN" : type === "Payment Receipt" ? "HA-RCP" : type === "Full Payment Invoice" ? "HA-INV" : "HA-ADV"}-${year}-${String(nextSequence).padStart(3,"0")}`;
  const effectiveNumber = editingId || customNumber.trim() || nextNumber;
  const newDocument=()=>{setNotes("Thank you for choosing Harsh Apex Digital Solutions.");setAdvancePct(50);setPastedQuote(null);setEditingId("");setCustomNumber("");setCustomer("");setWebsite("");setEmail("");setPhone("");setPaid(0);setStatus("Pending");setIssueDate(new Date(Date.now()+5.5*3600000).toISOString().slice(0,10));setDueDate("");setItems([{id:Date.now(),name:"",description:"",qty:1,price:0}]);setInstallationDetails("");setSerialDetails("");setSoftwareDetails("");setWarrantyDetails("");setAiContext(null);setActive("create");};

  const importQuotation=()=>{
    setPasteError("");
    try{
      const q=parsePastedQuote(pastedText,pasteDetails);
      if(!q.features.length&&!q.benefits.length&&!q.description){q.description=pastedText.split(/Quotation Generation Instructions\s*:/i)[0].trim();}
      if(!q.features.length&&q.description.length>12000)throw Error("Please shorten the quotation text or use a Features heading.");
      if(editingId&&!window.confirm("Start a new quotation? Any unsaved edits to the current document will be discarded."))return;
      const matching=q.customerName?customers.filter(c=>[c.name,c.businessName].some(n=>n?.trim().toLowerCase()===q.customerName.toLowerCase())):[];
      newDocument();setPastedQuote(q);setType("Quotation");setStatus("Unpaid");setIssueDate(q.issueDate);setAdvancePct(q.advancePct);setPaid(0);
      setItems([{id:Date.now(),name:q.itemName,description:"Full scope and benefits are included in the attached quotation pages.",qty:q.quantity,price:q.originalPrice},...(q.discount?[{id:Date.now()+1,name:q.discountName,description:"Fixed discount",qty:1,price:-q.discount,discount:true}]:[])]);
      setNotes("See the attached quotation pages for detailed scope and payment terms.");
      if(matching.length===1){const c=matching[0];setCustomer(c.name||c.businessName);setPhone(c.phone||"");setEmail(c.email||"");setWebsite(c.website||"");}
      else{setCustomer(q.customerName);setPhone(q.phone);setEmail(q.email);setWebsite(q.website);}
      setPasteDetails({});setPasteOpen(false);notify("Quotation prepared. Select or enter the customer, review and save.");
    }catch(e){setPasteError(e instanceof Error?e.message:"Could not parse quotation");}
  };
  const notify = (message: string) => { setToast(message); setTimeout(() => setToast(""), 2600); };
  const loadCloudDocuments = async (currentUser: User) => {
    setCloudError(false);
    // Independent reads run together rather than waiting for one another.
    const readDocuments=(offset:number)=>supabase.from("documents").select("document_number, customer_name, document_type, total, paid, status, issue_date, snapshot, deleted_at").eq("user_id",currentUser.id).order("created_at",{ascending:false}).order("document_number").range(offset,offset+499);
    const [{data:settingsRow},{data:customerRows},firstPage]=await Promise.all([
      supabase.from("business_settings").select("settings").maybeSingle(),
      supabase.from("customers").select("id, name, business_name, phone, email, website, address, notes, updated_at").order("updated_at",{ascending:false}),
      readDocuments(0)
    ]);
    const savedSettings = settingsRow?.settings as Record<string,string> | undefined;
    if (savedSettings) {
      setBusinessName(savedSettings.businessName || "Harsh Apex Digital Solutions");
      setBusinessWebsite(savedSettings.businessWebsite || "harshapex.com.lk");
      setBusinessPhone(savedSettings.businessPhone || "077 066 3154");
      setBusinessEmail(savedSettings.businessEmail || "hello@harshapex.com.lk");
      setBankName(savedSettings.bankName || "");
      setBankBranch(savedSettings.bankBranch || "");
      setBankAccountName(savedSettings.bankAccountName || "");
      setBankAccountNumber(savedSettings.bankAccountNumber || "");
      setSignerName(savedSettings.signerName || "K. Chamilka Harshan");
      setSignerTitle(savedSettings.signerTitle || "Founder & Lead");
      setBrandMessage(savedSettings.brandMessage || brandMessage);
      setTerms(savedSettings.terms || terms);
    }
    if (customerRows) setCustomers(customerRows.map(row => ({
      id: row.id,
      name: row.name,
      businessName: row.business_name,
      phone: row.phone,
      email: row.email,
      website: row.website,
      address: row.address,
      notes: row.notes,
      updatedAt: row.updated_at,
    })));
    const cloudDocs:DocumentRecord[]=[];
    for(let offset=0;;offset+=500){
      const {data,error}=offset===0?firstPage:await readDocuments(offset);
      if(error){notify("Could not load cloud documents. Saving disabled until refresh.");setCloudReady(false);setCloudError(true);return;}
      cloudDocs.push(...(data||[]).map(row=>({id:row.document_number,customer:row.customer_name,type:row.document_type as DocType,total:Number(row.total),paid:Number(row.paid),status:row.status as Status,date:row.issue_date,snapshot:row.snapshot,deletedAt:row.deleted_at})));
      if(!data||data.length<500)break;
    }
    setDocs(cloudDocs.filter(d=>!d.deletedAt));setDeletedDocs(cloudDocs.filter(d=>d.deletedAt));setCloudReady(true);
  };

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setUser(data.session?.user || null);
      setAuthReady(true);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user || null);
      setAuthReady(true);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    setCloudReady(false);if(user)void loadCloudDocuments(user).catch(()=>{setCloudError(true);setCloudReady(false);});else{setDocs([]);setDeletedDocs([]);setCloudError(false);}
  }, [user?.id]);
  const updateItem = (id: number, field: keyof Item, value: string | number | boolean) => setItems(items.map(i => i.id === id ? { ...i, [field]: value } : i));
  const addItem = () => setItems([...items, { id: Date.now(), name: "New service", description: "", qty: 1, price: 0 }]);
  const handleLogo = (file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const value = String(reader.result || "");
      setCustomLogo(value);
      localStorage.setItem("harsh-apex-custom-logo", value);
      notify("Logo uploaded successfully");
    };
    reader.readAsDataURL(file);
  };
  const handleSignature = (file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const value = String(reader.result || "");
      setSignature(value);
      localStorage.setItem("harsh-apex-signature", value);
      notify("Signature uploaded successfully");
    };
    reader.readAsDataURL(file);
  };

  const saveCustomer = async () => {
    if (!user || !customerDraft.name.trim()) { notify("Customer name is required"); return; }
    setCustomerSaving(true);
    const payload = {
      user_id: user.id,
      name: customerDraft.name.trim(),
      business_name: customerDraft.businessName.trim(),
      phone: customerDraft.phone.trim(),
      email: customerDraft.email.trim(),
      website: customerDraft.website.trim(),
      address: customerDraft.address.trim(),
      notes: customerDraft.notes.trim(),
    };
    const query = customerDraft.id
      ? supabase.from("customers").update(payload).eq("id", customerDraft.id).select("id, name, business_name, phone, email, website, address, notes, updated_at").single()
      : supabase.from("customers").upsert(payload, { onConflict: "user_id,name" }).select("id, name, business_name, phone, email, website, address, notes, updated_at").single();
    const { data, error } = await query;
    setCustomerSaving(false);
    if (error || !data) { notify(error?.message || "Customer could not be saved"); return; }
    const saved: CustomerRecord = { id: data.id, name: data.name, businessName: data.business_name, phone: data.phone, email: data.email, website: data.website, address: data.address, notes: data.notes, updatedAt: data.updated_at };
    setCustomers(current => [saved, ...current.filter(item => item.id !== saved.id && item.name !== saved.name)]);
    setCustomerDraft({ id: "", name: "", businessName: "", phone: "", email: "", website: "", address: "", notes: "" });
    notify("Customer saved securely");
  };

  const useCustomer = (saved: CustomerRecord) => {
    setCustomer(saved.businessName || saved.name);
    setWebsite(saved.website);
    setEmail(saved.email);
    setPhone(saved.phone);
    setActive("create");
    notify("Customer added to document");
  };

  const saveBusinessSettings = async () => {
    if (!user) return;
    const settings = { businessName, businessWebsite, businessPhone, businessEmail, bankName, bankBranch, bankAccountName, bankAccountNumber, signerName, signerTitle, brandMessage, terms };
    const { error } = await supabase.from("business_settings").upsert({ user_id: user.id, settings });
    notify(error ? "Settings could not sync" : "Business settings saved to cloud");
  };

  const saveDocument = async ():Promise<boolean> => {
    if(!user||!cloudReady){notify("Cloud connection required before saving");return false;}
    if(saveLock.current)return false;
    if(!customer.trim()){notify("Enter customer name");return false;}
    if(pastedQuote&&(Math.round(total*100)!==Math.round(pastedQuote.expectedTotal*100)||advancePct!==pastedQuote.advancePct||issueDate!==pastedQuote.issueDate||items.length!==(pastedQuote.discount?2:1)||items[0]?.qty!==pastedQuote.quantity||items[0]?.price!==pastedQuote.originalPrice||(pastedQuote.discount>0&&(items[1]?.qty!==1||items[1]?.price!==-pastedQuote.discount)))){notify("Imported price, date or payment terms changed; re-import the corrected quotation before saving");return false;}
    if(pastedQuote&&!editingId&&(type!=="Quotation"||paid!==0||!["Pending","Unpaid"].includes(status))){notify("Imported quotations must be saved unpaid; record payments separately");return false;}
    saveLock.current=true;setSaving(true);
    try{
      const paidForDocument=type==="Payment Receipt"?total:paid;
      const effectiveStatus:Status=type==="Payment Receipt"||(paidForDocument>=total&&total>0)?"Paid":paidForDocument>0?"Partially Paid":status;
      const snapshot={...(editingId?docs.find(d=>d.id===editingId)?.snapshot||{}:{}),customer,website,email,phone,type,status:effectiveStatus,issueDate,dueDate,paid:paidForDocument,advancePct,notes,items,installationDetails,serialDetails,softwareDetails,warrantyDetails,businessName,businessWebsite,businessPhone,businessEmail,signerName,signerTitle,brandMessage,terms,pastedQuote};
      const payload={customer_name:customer,document_type:type,total,paid:paidForDocument,status:effectiveStatus,issue_date:issueDate,snapshot};
      const result=editingId?await supabase.from("documents").update(payload).eq("user_id",user.id).eq("document_number",editingId).is("deleted_at",null).select("document_number").single():await supabase.from("documents").insert({...payload,user_id:user.id,document_number:effectiveNumber}).select("document_number").single();
      if(result.error){notify(result.error.code==="23505"?"Number already used. Refresh and choose a new number; existing invoice is safe.":result.error.message||"Cloud save failed");return false;}
      const record:DocumentRecord={id:effectiveNumber,customer,type,total,paid:paidForDocument,status:effectiveStatus,date:issueDate,snapshot};
      setDocs(current=>[record,...current.filter(d=>d.id!==record.id)]);setEditingId(record.id);setCustomNumber(record.id);
      if(customer.trim()&&(!pastedQuote||!customers.some(c=>c.name.trim().toLowerCase()===customer.trim().toLowerCase()||c.businessName?.trim().toLowerCase()===customer.trim().toLowerCase()))){
        const { data: savedCustomer } = await supabase.from("customers").upsert({
          user_id: user.id,
          name: customer.trim(),
          business_name: customer.trim(),
          phone: phone.trim(),
          email: email.trim(),
          website: website.trim(),
        }, { onConflict: "user_id,name" }).select("id, name, business_name, phone, email, website, address, notes, updated_at").single();
        if (savedCustomer) {
          const synced: CustomerRecord = { id: savedCustomer.id, name: savedCustomer.name, businessName: savedCustomer.business_name, phone: savedCustomer.phone, email: savedCustomer.email, website: savedCustomer.website, address: savedCustomer.address, notes: savedCustomer.notes, updatedAt: savedCustomer.updated_at };
          setCustomers(current => [synced, ...current.filter(item => item.id !== synced.id && item.name !== synced.name)]);
        }
      }
      notify("Document saved securely to cloud");return true;
    }catch(e){notify(e instanceof Error?e.message:"Cloud save failed");return false;}finally{saveLock.current=false;setSaving(false);}
  };

  const smsEventFor = (documentType: DocType, amountPaid: number, documentStatus: Status) =>
    amountPaid > 0 || documentStatus === "Paid" || documentStatus === "Partially Paid" ? "payment_received" : documentType === "Quotation" ? "quotation_created" : documentStatus === "Overdue" ? "due_reminder" : "invoice_created";

  const sendSavedDocumentSms = async (document: DocumentRecord, language: "english"|"sinhala"|"singlish" = smsLanguage) => {
    const recipient = document.snapshot?.phone || "";
    if (!recipient) { notify("Add the customer's phone number first"); return; }
    if (!window.confirm(`Send ${document.id} SMS to ${recipient}? This can use Text.lk credit.`)) return;
    setSaving(true);
    try {
      const result = await authPost("/api/sms/send", { documentNumber: document.id, phone: recipient, language, eventType: smsEventFor(document.type, document.paid, document.status) });
      notify(`Text.lk accepted SMS request · ${result.units} estimated unit${result.units === 1 ? "" : "s"}`);
    } catch (error) { notify(error instanceof Error ? error.message : "SMS send failed"); }
    finally { setSaving(false); }
  };

  const saveAndSendSms = async () => {
    if(!await saveDocument())return;
    const effectiveStatus: Status = paid >= total && total > 0 ? "Paid" : paid > 0 ? "Partially Paid" : status;
    await sendSavedDocumentSms({ id:effectiveNumber, customer, type, total, paid, status:effectiveStatus, date:issueDate, snapshot:{phone} });
  };

  const sendThankYouSms = async (recipient: string, name: string) => {
    if (!recipient) { notify("Customer phone number is required"); return; }
    const message = `Dear ${name || "customer"}, thank you for choosing Harsh Apex Digital Solutions. We truly appreciate your business and trust.`;
    if (!window.confirm(`Send Thank You SMS to ${recipient}? This can use 1 SMS credit.`)) return;
    try { const result = await authPost("/api/sms/custom", { recipients:[recipient], message, language:"english" }); notify(result.accepted ? "Thank You SMS accepted by Text.lk" : "SMS was not accepted"); }
    catch (error) { notify(error instanceof Error ? error.message : "SMS send failed"); }
  };

  const updateQuotation = async (document: DocumentRecord, next: { stage: QuotationStage; status: Status; paid: number }) => {
    if (!user) return;
    const paidAmount = Math.max(0, Math.min(Number(next.paid) || 0, document.total));
    const effectiveStatus: Status = paidAmount >= document.total && document.total > 0 ? "Paid" : paidAmount > 0 ? "Partially Paid" : next.status;
    const previous = { stage: (document.snapshot?.quotationStage || "Draft") as QuotationStage, status: document.status, paid: document.paid, changedAt: new Date().toISOString() };
    const history = [...(document.snapshot?.workflowHistory || []), previous].slice(-20);
    const snapshot = { ...(document.snapshot || {}), quotationStage: next.stage, status: effectiveStatus, paid: paidAmount, workflowHistory: history };
    const { error } = await supabase.from("documents").update({ status: effectiveStatus, paid: paidAmount, snapshot }).eq("document_number", document.id);
    if (error) { notify("Quotation update failed"); return; }
    setDocs(current => { const updated=current.map(item => item.id === document.id ? { ...item, status: effectiveStatus, paid: paidAmount, snapshot } : item); localStorage.setItem("harsh-apex-documents",JSON.stringify(updated)); return updated; });
    notify("Quotation status confirmed");
  };

  const updateSavedDocument = async (document: DocumentRecord, next: { type: DocType; status: Status; paid: number }) => {
    if (!user) return;
    const paidAmount = next.type === "Payment Receipt" || next.status === "Paid" ? document.total : Math.max(0, Math.min(Number(next.paid) || 0, document.total));
    const effectiveStatus: Status = next.type === "Payment Receipt" || (paidAmount >= document.total && document.total > 0) ? "Paid" : paidAmount > 0 ? "Partially Paid" : next.status;
    const snapshot = { ...(document.snapshot || {}), type: next.type, status: effectiveStatus, paid: paidAmount };
    const { error } = await supabase.from("documents").update({ document_type: next.type, status: effectiveStatus, paid: paidAmount, snapshot }).eq("document_number", document.id);
    if (error) { notify("Document status could not be saved"); return; }
    setDocs(current => { const updated=current.map(item => item.id === document.id ? { ...item, type: next.type, status: effectiveStatus, paid: paidAmount, snapshot } : item); localStorage.setItem("harsh-apex-documents",JSON.stringify(updated)); return updated; });
    notify(effectiveStatus === "Paid" ? "Saved — document marked PAID" : "Document status saved");
  };

  const reverseQuotation = async (document: DocumentRecord) => {
    if (!user) return;
    const history = [...(document.snapshot?.workflowHistory || [])];
    const previous = history.pop();
    if (!previous) { notify("No previous change to restore"); return; }
    const snapshot = { ...(document.snapshot || {}), quotationStage: previous.stage, status: previous.status, paid: previous.paid, workflowHistory: history };
    const { error } = await supabase.from("documents").update({ status: previous.status, paid: previous.paid, snapshot }).eq("document_number", document.id);
    if (error) { notify("Could not reverse this change"); return; }
    setDocs(current => { const updated=current.map(item => item.id === document.id ? { ...item, status: previous.status, paid: Number(previous.paid), snapshot } : item); localStorage.setItem("harsh-apex-documents",JSON.stringify(updated)); return updated; });
    notify("Previous quotation status restored");
  };

  const shareQuotationWhatsApp = (document: DocumentRecord) => {
    const recipient = String(document.snapshot?.phone || "").replace(/\D/g, "").replace(/^0/, "94");
    if (!recipient) { notify("Add the customer's WhatsApp number first"); return; }
    const dueAmount = Math.max(document.total - document.paid, 0);
    const message = `Dear ${document.customer}, ${document.type} ${document.id} is ready. Total: LKR ${money(document.total)}. Paid: LKR ${money(document.paid)}. Balance: LKR ${money(dueAmount)}. Status: ${document.status}. - Harsh Apex`;
    window.open(`https://wa.me/${recipient}?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
  };

  const downloadSavedDocument = (document: DocumentRecord) => {
    editDocument(document);
    requestAnimationFrame(() => requestAnimationFrame(() => void buildPdf("save", document.id, document.customer)));
  };

  const deleteDocument = async (document: DocumentRecord) => {
    if (!user || !cloudReady || !window.confirm(`Move ${document.id} to Backup & Restore? You can restore it later.`)) return;
    const deletedAt = new Date().toISOString();
    const { error } = await supabase.from("documents").update({ deleted_at: deletedAt }).eq("user_id",user.id).eq("document_number", document.id).is("deleted_at",null).select("id").single();
    if (error) { notify("Invoice could not be moved to backup"); return; }
    const activeDocuments = docs.filter(item => item.id !== document.id);
    setDocs(activeDocuments);
    setDeletedDocs(current => [{ ...document, deletedAt }, ...current.filter(item => item.id !== document.id)]);
    localStorage.setItem("harsh-apex-documents", JSON.stringify(activeDocuments));
    notify("Invoice moved to Backup & Restore");
  };

  const restoreDocument = async (document: DocumentRecord) => {
    if (!user) return;
    const { error } = await supabase.from("documents").update({ deleted_at: null }).eq("user_id",user.id).eq("document_number", document.id).not("deleted_at","is",null).select("id").single();
    if (error) { notify("Invoice could not be restored"); return; }
    const restored = { ...document, deletedAt: null };
    const activeDocuments = [restored, ...docs.filter(item => item.id !== document.id)];
    setDocs(activeDocuments);
    setDeletedDocs(current => current.filter(item => item.id !== document.id));
    localStorage.setItem("harsh-apex-documents", JSON.stringify(activeDocuments));
    notify("Invoice and customer details restored");
  };

  const editDocument = (document: DocumentRecord) => {
    const s = document.snapshot || {};
    setPastedQuote(s.pastedQuote||null);
    setCustomer(s.customer || document.customer);
    setWebsite(s.website || "");
    setEmail(s.email || "");
    setPhone(s.phone || "");
    setType(s.type || document.type);
    setStatus(s.status || document.status);
    setIssueDate(s.issueDate || document.date);
    setDueDate(s.dueDate || "");
    setPaid(Number(s.paid ?? document.paid));
    setAdvancePct(Number(s.advancePct ?? 50));
    setNotes(s.notes || "Thank you for choosing Harsh Apex Digital Solutions.");
    setItems(s.items?.length ? s.items : [{ id: Date.now(), name: "Project / Service", description: document.type, qty: 1, price: document.total }]);
    setInstallationDetails(s.installationDetails || "");
    setSerialDetails(s.serialDetails || "");
    setSoftwareDetails(s.softwareDetails || "");
    setWarrantyDetails(s.warrantyDetails || "");
    setBusinessName(s.businessName || businessName);
    setBusinessWebsite(s.businessWebsite || businessWebsite);
    setBusinessPhone(s.businessPhone || businessPhone);
    setBusinessEmail(s.businessEmail || businessEmail);
    setSignerName(s.signerName || signerName);
    setSignerTitle(s.signerTitle || signerTitle);
    setBrandMessage(s.brandMessage || brandMessage);
    setTerms(s.terms || terms);
    setEditingId(document.id);
    setCustomNumber(document.id);
    setActive("create");
    notify("Document loaded for editing");
  };

  const downloadPdf = async () => { if(await saveDocument())await buildPdf("save"); };
  const buildPdf = async (mode: "save" | "base64", filenameNumber = effectiveNumber, filenameCustomer = customer): Promise<string | null> => {
    const element = invoiceRef.current;
    if (!element) return null;
    let result: string | null = null;
    setSaving(true);
    const previousStyle = {
      transform: element.style.transform,
      translate: element.style.translate,
      margin: element.style.margin,
      width: element.style.width,
      height: element.style.height,
      minHeight: element.style.minHeight,
    };
    try {
      Object.assign(element.style, { transform: "none", translate: "none", margin: "0", width: "794px", height: "1123px", minHeight: "1123px" });
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const html2canvas = (await import("html2canvas")).default;
      const { jsPDF } = await import("jspdf");
      const canvas = await html2canvas(element, {
        scale: 2,
        useCORS: true,
        backgroundColor: "#ffffff",
        logging: false,
        width: 794,
        height: 1123,
        windowWidth: 1200,
        scrollX: 0,
        scrollY: 0,
        onclone: clonedDocument => {
          const clonedInvoice = clonedDocument.querySelector(".invoice") as HTMLElement | null;
          if (clonedInvoice) Object.assign(clonedInvoice.style, { transform: "none", translate: "none", margin: "0", width: "794px", height: "1123px", minHeight: "1123px" });
        },
      });
      const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true, putOnlyUsedFonts: true });
      pdf.addImage(canvas.toDataURL("image/jpeg", 0.96), "JPEG", 0, 0, 210, 297, undefined, "FAST");
      const scopeRaw=element.querySelector<HTMLElement>("[data-quotation-scope]")?.dataset.quotationScope;
      if(scopeRaw)await appendQuotationScope(pdf,html2canvas,JSON.parse(scopeRaw) as PastedQuote,filenameNumber,element.querySelector<HTMLImageElement>(".inv-hero img")?.src||"/logo.webp");
      if (mode === "save") { pdf.save(`${filenameNumber}-${filenameCustomer.replace(/\s+/g, "-")}-A4.pdf`); notify("Exact A4 PDF downloaded"); }
      else result = pdf.output("datauristring").split(",")[1] || null;
    } catch {
      notify("PDF download failed - please try again");
    } finally {
      Object.assign(element.style, previousStyle);
      setSaving(false);
    }
    return result;
  };

  // Explicit admin approval → save document → queue PDF for the WhatsApp QR worker.
  const approveAndSend = async () => {
    if (!aiContext) return;
    if (!items.length || items.some(i => i.price <= 0 && !i.free)) { notify("Enter every unit price before sending"); return; }
    if (!window.confirm(`Approve and send ${effectiveNumber} to ${aiContext.phone} via WhatsApp?\n\nTotal: LKR ${money(total)}\nAdvance (${advancePct}%): LKR ${money(advance)}\nPaid: LKR ${money(paid)}`)) return;
    if(!await saveDocument())return;
    const base64 = await buildPdf("base64");
    if (!base64) { notify("PDF could not be generated"); return; }
    try {
      await authPost("/api/whatsapp/send", { conversationId: aiContext.conversationId, quotationDraftId: aiContext.draftId, text: `${type} ${effectiveNumber} – ${customer}. Total LKR ${money(total)}${type === "Quotation" ? `, advance ${advancePct}% (LKR ${money(advance)})` : ""}. Harsh Apex Digital Solutions`, document: { filename: `${effectiveNumber}.pdf`, base64 } });
      notify("Approved – PDF queued for WhatsApp"); setAiContext(null);
    } catch (e) { notify(e instanceof Error ? e.message : "Send failed"); }
  };

  const downloadPng = async () => {
    if (!invoiceRef.current || !await saveDocument()) return;
    setSaving(true);
    try {
      const html2canvas = (await import("html2canvas")).default;
      const canvas = await html2canvas(invoiceRef.current, { scale: 3, useCORS: true, backgroundColor: "#ffffff", logging: false });
      const link = document.createElement("a");
      link.download = `${effectiveNumber}-${customer.replace(/\s+/g, "-")}-Photoshop.png`;
      link.href = canvas.toDataURL("image/png");
      link.click();
      notify(pastedQuote?"Quotation summary PNG downloaded. Full scope is included in the PDF.":"High-resolution Photoshop PNG downloaded");
    } finally { setSaving(false); }
  };

  const nav = [
    ["dashboard", "Dashboard", LayoutDashboard], ["create", "Create Document", FilePlus2], ["reports", "Reports", BarChart3],
    ["documents", "Documents", ReceiptText], ["quotations", "Quotations", FileText], ["backup", "Backup & Restore", Trash2], ["customers", "Customers", UsersRound], ["customer-360","Customer 360",UsersRound],["project-board","Project board",FolderKanban],["client-portals","Client portal",FileText],["business-os","Work planner",CalendarClock], ["sms", "SMS Gateway", MessageSquareText], ["leads", "WhatsApp Leads", UsersRound], ["analysis", "Conversation Analysis", MessagesSquare], ["knowledge", "Knowledge Base", BookOpen], ["ai-agent", "AI Control Center", Bot], ["projects","Projects",FolderKanban],["renewals","Renewals",CalendarClock],["payments","Payment history",WalletCards],["notifications","Notifications",Bell],["business-ai","Business assistant",Bot],["settings", "Settings", Settings]
  ] as const;

  if (!authReady) return <div className="auth-loading"><div className="auth-spinner"/><p>Connecting securely...</p></div>;
  if (!user) return <AuthScreen />;

  return (
    <div className={"app-shell"+(dark?" apex-dark":"")}>
      <style>{`
        .app-shell{--apex-surface:#fff;--apex-subtle:#f4f7fb;--apex-ink:#13233f;--apex-muted:#64748b;--apex-line:#dce4ed}
        .app-shell.apex-dark{--bg:#0c1524;--text:#e5edf8;--muted:#a6b6ca;--line:#314057;--apex-surface:#142238;--apex-subtle:#1b2b41;--apex-ink:#e5edf8;--apex-muted:#a6b6ca;--apex-line:#314057;background:var(--bg);color:var(--text);color-scheme:dark}
        .apex-dark :is(.topbar,.panel,.stat,.quotation-card,.quotation-summary,.form-panel,.sms-card,.sms-template-panel,.sms-history,.sms-metrics>div,.template-card,.cs-metric,.cs-card,.backup-heading,.customer-card,.ai-card,.ca-card){background:var(--apex-surface);color:var(--text);border-color:var(--line)}
        .apex-dark :is(.field input,.field select,.field textarea,.edit-item input,.search,.secondary,.apex-business input,.apex-business select,.apex-business textarea){background:var(--apex-subtle);color:var(--text);border-color:var(--line)}
        .apex-dark :is(.panel-title button,.quick button,.quotation-details,.preview-wrap,.document-card){background:var(--apex-subtle);color:var(--text);border-color:var(--line)}
        .apex-dark .invoice{color:#10284d;background:#fff;color-scheme:light;--text:#13233f;--muted:#6f7d92;--line:#e3e9f1}
        .apex-dark .apex-skeleton{background:linear-gradient(100deg,#203148 25%,#304660 49%,#203148 75%);background-size:220% 100%}
        .apex-theme-picker{display:flex;gap:6px;align-items:center;margin:8px 0;flex-shrink:0}.apex-theme-picker select{width:100%;min-width:0;background:#ffffff15;color:#edf7ff;border:1px solid #ffffff30;border-radius:9px;padding:7px;font-size:12px;color-scheme:dark}
        .apex-bottom-nav{display:none}.apex-business{display:grid;gap:14px;min-width:0}.apex-business .panel{min-width:0}.apex-business form{display:grid;gap:12px}.apex-business .field-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.apex-business .field{min-width:0}.apex-business input,.apex-business textarea,.apex-business select{min-width:0;max-width:100%;width:100%;min-height:44px;font-size:16px;box-sizing:border-box}.apex-business input[type=date]{appearance:none;-webkit-appearance:none}.apex-business input::-webkit-date-and-time-value{text-align:left}.apex-business .apex-record{border:1px solid var(--apex-line);background:var(--apex-surface);color:var(--apex-ink);border-radius:14px;padding:14px;display:grid;gap:8px;overflow-wrap:anywhere}.apex-business .apex-record p{margin:0;color:var(--apex-muted);font-size:12px}.apex-business .apex-record h3{margin:0;font-size:16px}.apex-business .apex-record select{border:1px solid var(--apex-line);border-radius:8px;padding:8px;color:var(--apex-ink);background:var(--apex-subtle)}.apex-business .apex-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:12px}.apex-business .apex-metric{font-size:19px;font-weight:700;font-variant-numeric:tabular-nums}.apex-business .apex-note{font-size:12px;color:var(--apex-muted);line-height:1.6}.apex-business .apex-action-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
        .apex-chart{margin-top:16px;min-width:0}.apex-chart svg{display:block;width:100%;height:auto;max-height:280px}.apex-chart .apex-bar{transform-origin:center bottom;transform-box:fill-box;animation:apex-bar-grow .65s cubic-bezier(.2,.8,.2,1) both}@keyframes apex-bar-grow{from{transform:scaleY(.02);opacity:.5}to{transform:scaleY(1);opacity:1}}
        @media(max-width:820px){.apex-bottom-nav{position:fixed;bottom:calc(10px + env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);width:min(94%,470px);display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:2px;z-index:40;padding:6px;border:1px solid #bdd7e7;border-radius:22px;background:rgba(250,253,255,.94);box-shadow:0 8px 36px #0b244f25;backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px)}.apex-dark .apex-bottom-nav{background:rgba(16,30,48,.95);border-color:#48617e}.apex-bottom-nav button{display:grid;justify-items:center;align-content:center;gap:3px;padding:8px 1px;min-height:48px;min-width:0;border:0;border-radius:15px;background:transparent;color:var(--apex-muted);font-size:10px}.apex-bottom-nav button[aria-current="page"]{background:#0878df18;color:#0878df}.apex-dark .apex-bottom-nav button[aria-current="page"]{color:#87ccff;background:#87ccff20}.apex-bottom-nav button svg{width:20px;height:20px}.app-shell main{padding-bottom:calc(88px + env(safe-area-inset-bottom))}.apex-business .field-grid{grid-template-columns:minmax(0,1fr)}}
        @media(prefers-reduced-motion:reduce){.apex-chart .apex-bar{animation:none!important}}
        @media print{.apex-bottom-nav,.apex-theme-picker{display:none!important}.app-shell main{padding-bottom:0}}
        @keyframes apex-view-in{from{opacity:.3}to{opacity:1}}
        @keyframes apex-card-in{from{opacity:.35;transform:translateY(9px)}to{opacity:1;transform:translateY(0)}}
        @keyframes apex-shimmer{from{background-position:180% 0}to{background-position:-80% 0}}
        .apex-view:not(.apex-editor){animation:apex-view-in .22s ease-out}
        .apex-view:not(.apex-editor) .stats>.stat,.apex-view:not(.apex-editor) .stats>button,.dashboard-page .grid-two>.panel,.dashboard-page .welcome{animation:apex-card-in .30s cubic-bezier(.2,.7,.2,1) both}
        .apex-view .stats>:nth-child(2){animation-delay:35ms}.apex-view .stats>:nth-child(3){animation-delay:70ms}.apex-view .stats>:nth-child(4){animation-delay:105ms}.apex-view .stats>:nth-child(5){animation-delay:140ms}
        .apex-view .dashboard-page .grid-two>.panel:nth-child(2){animation-delay:65ms}
        .app-shell .sidebar nav button{transition:background-color .16s,color .16s,box-shadow .16s}
        .app-shell button.primary,.app-shell button.secondary,.app-shell .quick button,.app-shell .quotation-summary{transition:background-color .16s,box-shadow .16s,transform .12s}
        .app-shell button.primary:active:not(:disabled),.app-shell button.secondary:active:not(:disabled),.app-shell .quick button:active{transform:scale(.98)}
        .app-shell button:focus-visible{outline:2px solid #0878df;outline-offset:3px}
        .apex-view [role="progressbar"]>div,.apex-view .cs-bar>div{transition:width .45s cubic-bezier(.2,.7,.2,1)}
        .apex-loading{min-width:0;max-width:100%}.apex-loading small{display:block;color:var(--muted);margin-top:12px}
        .apex-skeleton{display:block;border-radius:12px;background:#e8edf3;background-image:linear-gradient(100deg,#e8edf3 25%,#f6f8fb 49%,#e8edf3 75%);background-size:220% 100%;animation:apex-shimmer 1.35s ease-in-out infinite}
        .apex-skeleton-heading{height:28px;width:min(62%,320px)}.apex-skeleton-card{height:108px}.apex-skeleton-panel{display:grid;gap:14px}.apex-skeleton-row{height:36px;width:100%}.apex-skeleton-row:nth-child(2n){width:85%}
        @media(hover:hover) and (pointer:fine){.dashboard-page .stat{transition:box-shadow .18s,border-color .18s}.dashboard-page .stat:hover{box-shadow:0 8px 22px #17365912;border-color:#bcd8e8}}
        /* Deep navy frosted glass; opaque fallback on browsers without blur. */
        .app-shell .sidebar{background:radial-gradient(ellipse at 5% 0%,#224b79 0%,transparent 46%),radial-gradient(ellipse at 100% 88%,#164a59 0%,transparent 52%),linear-gradient(155deg,#101f39,#0a1930 62%,#132d49);border-right:1px solid #c5e6ff38;box-shadow:inset 0 1px 0 #ffffff20,8px 0 32px #07132620;isolation:isolate}
        @supports ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))){.app-shell .sidebar{background:radial-gradient(ellipse at 5% 0%,#3978bc38 0%,transparent 48%),radial-gradient(ellipse at 100% 88%,#26a5a032 0%,transparent 54%),linear-gradient(155deg,rgba(12,28,51,.88),rgba(10,23,43,.90) 62%,rgba(17,42,63,.86));-webkit-backdrop-filter:blur(18px) saturate(135%);backdrop-filter:blur(18px) saturate(135%)}}
        .app-shell .sidebar .brand{flex-shrink:0;border-bottom-color:#b9d9f224;padding-bottom:20px}
        .app-shell .sidebar .brand img{border:1px solid #ffffff80;box-shadow:0 4px 14px #0003}
        .app-shell .sidebar nav{flex:1 1 auto;min-height:0;align-content:start;overflow-y:auto;overscroll-behavior:contain;margin:15px -3px 10px;padding:3px;gap:5px;scrollbar-width:thin;scrollbar-color:#a8c6e04d transparent}
        .app-shell .sidebar nav button{position:relative;min-height:44px;border:1px solid transparent;border-radius:13px;color:#d9e5f3;background:transparent;box-shadow:none;flex-shrink:0;transition:background-color .18s,border-color .18s,color .18s,transform .18s}
        .app-shell .sidebar nav button svg{flex-shrink:0;color:#c0d7eb}
        .app-shell .sidebar nav button:hover{color:#fff;background:#b1d9ff14;border-color:#c3e4ff24;box-shadow:none}
        .app-shell .sidebar nav button.active{color:#fff;background:linear-gradient(115deg,#65aaff45,#1a95c945 70%,#53d5ae32);border-color:#a1dcff6b;box-shadow:inset 0 1px 0 #ffffff27,0 5px 14px #020e2026}
        .app-shell .sidebar nav button.active:before{content:"";position:absolute;left:0;top:10px;bottom:10px;width:3px;border-radius:0 5px 5px 0;background:#82e8ed}
        .app-shell .sidebar nav button.active svg{color:#fff}
        .app-shell .sidebar .sidebar-card{flex-shrink:0;margin-top:0;background:linear-gradient(125deg,#e5f4ff14,#d1faff08);border:1px solid #c7e4ff30;box-shadow:inset 0 1px 0 #ffffff14;border-radius:16px}
        .app-shell .sidebar .sidebar-user{flex-shrink:0;border-top-color:#c7e4ff29}
        .app-shell .sidebar .sidebar-user>button,.app-shell .sidebar .close-mobile{border:1px solid #d3edff24;background:#d3edff10;border-radius:11px;color:#edf7ff}
        .app-shell .sidebar .close-mobile{width:44px;height:44px;flex-shrink:0;padding:0}
        .app-shell .sidebar .close-mobile svg{display:block;margin:auto}
        .apex-sidebar-scrim{display:none}
        @media(max-width:820px){.app-shell .sidebar{inset:0 auto 0 0;width:min(310px,84vw);border-radius:0 24px 24px 0;box-shadow:inset 0 1px 0 #ffffff25,12px 0 42px #06142942;visibility:hidden;transition:transform .28s cubic-bezier(.2,.75,.25,1),visibility .28s}.app-shell .sidebar.open{visibility:visible}.app-shell .sidebar nav button{padding:10px 12px}.app-shell .sidebar .sidebar-card{padding:12px}.apex-sidebar-scrim{display:block;position:fixed;inset:0;z-index:49;border:0;padding:0;background:rgba(5,17,32,.20);opacity:0;visibility:hidden;pointer-events:none;transition:opacity .25s,visibility .25s}.apex-sidebar-scrim.open{opacity:1;visibility:visible;pointer-events:auto}}
        @media(max-height:600px){.app-shell .sidebar .brand{padding-bottom:10px}.app-shell .sidebar nav{margin-top:8px}.app-shell .sidebar .sidebar-card{padding:8px}.app-shell .sidebar .sidebar-user{margin-top:8px;padding-top:8px}}
        @media(prefers-reduced-motion:reduce){.apex-sidebar-scrim{transition:none!important}.app-shell .sidebar nav button{transition:none!important}}
        @media print{.apex-sidebar-scrim{display:none!important}}
        @media(prefers-reduced-motion:reduce){.app-shell .apex-view,.app-shell .apex-view *,.app-shell .apex-skeleton,.app-shell .sidebar,.app-shell button{animation:none!important;transition:none!important}.app-shell button:active{transform:none!important}}
      `}</style>
      {toast && <div className="toast"><Check size={18}/>{toast}</div>}
      <button type="button" className={"apex-sidebar-scrim"+(mobileMenu?" open":"")} tabIndex={-1} aria-label="Close navigation" aria-hidden={!mobileMenu} onClick={()=>setMobileMenu(false)}/>
      <aside id="apex-navigation" className={`sidebar ${mobileMenu ? "open" : ""}`} aria-label="Main navigation">
        <div className="brand"><img src="/logo.webp" alt="Harsh Apex"/><div><strong>HARSH APEX</strong><span>BILLING STUDIO</span></div><button type="button" aria-label="Close navigation" className="close-mobile" onClick={() => setMobileMenu(false)}><X/></button></div>
        <nav>{nav.map(([id, label, Icon]) => <button key={id} aria-current={active===id?"page":undefined} className={active === id ? "active" : ""} onClick={() => { setActive(id); setMobileMenu(false); }}><Icon size={19}/><span>{label}</span></button>)}</nav>
        <div className="apex-theme-picker">{dark?<Moon size={17}/>:<Sun size={17}/>}<select aria-label="Color theme" value={theme} onChange={e=>changeTheme(e.currentTarget.value as "system"|"light"|"dark")}><option value="system">System theme</option><option value="light">Light mode</option><option value="dark">Dark mode</option></select></div>
        <div className="sidebar-card"><div className="pulse-dot"/><strong>All systems ready</strong><span>Local auto-save enabled</span></div>
        <div className="sidebar-user"><div className="avatar">CH</div><div><strong>{user.email?.split("@")[0] || "Administrator"}</strong><span>Cloud connected</span></div><button onClick={()=>supabase.auth.signOut()}>Sign out</button></div>
      </aside>
      <main>
        <header className="topbar"><button type="button" aria-label="Open navigation" aria-expanded={mobileMenu} aria-controls="apex-navigation" className="menu" onClick={() => setMobileMenu(true)}><Menu/></button><div><h1>{active === "create" ? "Document Studio" : nav.find(n=>n[0]===active)?.[1]||active}</h1><p>Harsh Apex Digital Solutions</p></div><button className="primary" onClick={newDocument}><Plus size={18}/>New Document</button></header>

        <div key={active} className={"apex-view"+(active==="create"?" apex-editor":"")}>
        {active === "dashboard" && !cloudReady && (cloudError?<section className="page"><div className="panel" role="alert"><h3>Could not load dashboard</h3><p>Your saved data has not been changed. Retry to load current financial totals.</p><button className="primary" onClick={()=>void loadCloudDocuments(user).catch(()=>setCloudError(true))}>Retry connection</button></div></section>:<ModuleSkeleton/>)}
        {active === "dashboard" && cloudReady && <section className="page dashboard-page">
          <div className="welcome"><div><span className="eyebrow">BUSINESS OVERVIEW</span><h2>Good day, Chamilka.</h2><p>All-time confirmed document totals. Open quotations and standalone receipts are excluded from these totals; see Reports for separate breakdowns.</p></div><button onClick={newDocument}><FilePlus2/>Create document</button></div>
          <details className="panel" style={{marginBottom:12}}><summary style={{cursor:"pointer",fontWeight:600,padding:"5px 0"}}>All-time confirmed totals</summary><div className="stats">
            <Stat icon={CircleDollarSign} label="Project value" value={`LKR ${money(dashboardTotals.total)}`} hint="All time · confirmed documents" tone="blue"/>
            <Stat icon={WalletCards} label="Payments received" value={`LKR ${money(dashboardTotals.received)}`} hint="All time · confirmed documents" tone="green"/>
            <Stat icon={Clock3} label="Outstanding" value={`LKR ${money(dashboardTotals.due)}`} hint="All time · pending collection" tone="amber"/>
            <Stat icon={FileText} label="Documents" value={String(docs.length)} hint="Invoices & quotations" tone="purple"/>
            <Stat icon={UsersRound} label="Customers" value={String(customers.length)} hint="Saved contacts" tone="cyan"/>
          </div></details>
          <BusinessWorkspace mode="dashboard" userId={user.id} docs={docs} customers={customers} navigate={setActive} onOpenDocument={id=>{const d=docs.find(x=>x.id===id);if(d)editDocument(d)}} onShare={id=>{const d=docs.find(x=>x.id===id);if(d)void shareQuotationWhatsApp(d)}} onDownload={id=>{const d=docs.find(x=>x.id===id);if(d)void downloadSavedDocument(d)}}/>
          <FinancialTrend userId={user.id} docs={docs}/>
          <div className="grid-two"><div className="panel"><PanelTitle title="Recent documents" sub="Your latest billing activity"/><DocumentTable docs={docs.slice(0,5)} onSave={updateSavedDocument} onEdit={editDocument} onDelete={deleteDocument} onWhatsApp={shareQuotationWhatsApp} onDownload={downloadSavedDocument} onSms={sendSavedDocumentSms}/></div><div className="panel quick"><PanelTitle title="Quick actions" sub="Start your most common tasks"/><button onClick={()=>{newDocument();setType("Quotation")}}><span><FileText/></span><div><strong>New quotation</strong><small>Prepare a project estimate</small></div></button><button onClick={()=>{newDocument();setType("Advance Payment Invoice")}}><span><ReceiptText/></span><div><strong>Advance invoice</strong><small>Request an upfront payment</small></div></button><button onClick={()=>setActive("customers")}><span><UserRound/></span><div><strong>Add customer</strong><small>Save new client details</small></div></button></div></div>
        </section>}

        {active === "reports" && <ReportsSection userId={user.id} docs={docs} onCost={async(document,cost)=>{
          if(!user||!Number.isFinite(cost)||cost<0)return false;
          const snapshot={...(document.snapshot||{}),reportCost:cost};
          const {error}=await supabase.from("documents").update({snapshot}).eq("user_id",user.id).eq("document_number",document.id);
          if(error){notify("Could not save project cost");return false;}
          setDocs(current=>{const updated=current.map(d=>d.id===document.id?{...d,snapshot}:d);localStorage.setItem("harsh-apex-documents",JSON.stringify(updated));return updated;});
          notify("Project cost saved");return true;
        }}/>}
        {active === "create" && <section className="page create-page">
          <div className="panel" style={{display:"grid",gap:12,marginBottom:16,minWidth:0}}><div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,flexWrap:"wrap"}}><div><span className="eyebrow">SMART QUOTATION IMPORT</span><h3 style={{margin:"5px 0"}}>Paste quotation instructions</h3><small>Paste a ChatGPT quotation with labelled pricing, scope and payment terms. No AI credits required.</small></div><button className="primary" onClick={()=>setPasteOpen(v=>!v)}><FilePlus2 size={17}/>{pasteOpen?"Close":"Paste & create"}</button></div>{pasteOpen&&<><textarea aria-label="Quotation instructions" value={pastedText} onChange={e=>{setPastedText(e.target.value);setPasteError("");}} rows={12} maxLength={50000} placeholder={"Quotation Title: ...\nQuotation Date: ...\nPricing:\nItem: ...\nQuantity: 1\nOriginal Unit Price: LKR ...\nFixed Discount Amount: LKR ...\nFinal Total: LKR ...\nPayment Terms:\nRequired Advance Payment (50%): LKR ..."} style={{width:"100%",resize:"vertical",minHeight:200}}/>{pasteError&&<p role="alert" style={{color:"#b91c1c"}}>{pasteError}</p>}<details open={!!pasteError}><summary style={{cursor:"pointer",fontWeight:600}}>Quick details (only if not detected)</summary><div className="field-grid" style={{marginTop:12}}>{[["title","Project title"],["original","Original unit price (LKR)"],["discount","Discount amount (LKR)"],["total","Final total (LKR)"],["advance","Advance % (default 50)"]].map(([key,label])=><Field key={key} label={label}><input value={pasteDetails[key]||""} inputMode={key==="title"?"text":"decimal"} onChange={e=>setPasteDetails(v=>({...v,[key]:e.target.value}))}/></Field>)}</div><small>Check all detected amounts before saving. Missing advance defaults to 50%. No customer is invented.</small></details><button className="primary" disabled={!pastedText.trim()||saving} onClick={importQuotation}><Check size={16}/>Create quotation draft</button></>}{pastedQuote&&<div style={{padding:12,borderRadius:10,border:"1px solid var(--line)",display:"grid",gap:6}}><strong>{pastedQuote.title}</strong><span>{pastedQuote.features.length} features · {pastedQuote.benefits.length} benefits · Final LKR {pastedQuote.expectedTotal.toLocaleString("en-LK",{minimumFractionDigits:2,maximumFractionDigits:2})}</span><small>{customer.trim()?"Review the draft before saving.":"Select an existing customer or enter the customer name below. Saving requires a customer."}</small></div>}</div>
          <div className="sms-sendbar"><div><MessageSquareText/><span><strong>Customer SMS</strong><small>Save and send a secure document link through Text.lk</small></span></div><select value={smsLanguage} onChange={e=>setSmsLanguage(e.target.value as typeof smsLanguage)}><option value="english">English</option><option value="sinhala">සිංහල</option><option value="singlish">Singlish</option></select><button className="secondary" onClick={saveAndSendSms} disabled={saving||!phone}><Send size={17}/>{saving?"Sending…":"Send SMS"}</button></div>
          <div className="studio-toolbar"><div><span className="eyebrow">LIVE DOCUMENT BUILDER</span><h2>Create a polished document</h2></div><div>{aiContext&&<button className="primary" onClick={approveAndSend} disabled={saving}><Check size={17}/>Approve &amp; send via WhatsApp</button>}<button className="secondary" disabled={saving||!cloudReady} onClick={saveDocument}><Save size={17}/>Save</button><button className="primary" onClick={downloadPdf} disabled={saving}><Download size={17}/>{saving ? "Generating..." : "Download A4 PDF"}</button><button className="secondary" onClick={downloadPng} disabled={saving}><Download size={17}/>PNG</button></div></div>{aiContext&&<div className="export-note ai-note"><strong>AI quotation for {aiContext.phone}.</strong> Review every field before approving.{aiContext.warnings.map((w,i)=><span key={i}> ⚠ {w}</span>)} <button className="link-btn" onClick={()=>setAiContext(null)}>Dismiss</button></div>}<div className="export-note"><strong>A4 PDF:</strong> direct mobile download in standard 210 × 297 mm invoice size. <strong>PNG:</strong> optional high-resolution image export.</div>
          <div className="builder-layout"><div className="form-panel">
            <FormSection title="Document details"><div className="field-grid"><Field label="Document type"><select value={type} onChange={e=>setType(e.target.value as DocType)}><option>Quotation</option><option>Advance Payment Invoice</option><option>Full Payment Invoice</option><option>Payment Receipt</option></select></Field><Field label="Payment status"><select value={status} onChange={e=>setStatus(e.target.value as Status)}><option>Pending</option><option>Partially Paid</option><option>Paid</option><option>Unpaid</option><option>Overdue</option></select></Field><Field label="Issue date"><input type="date" value={issueDate} onChange={e=>setIssueDate(e.target.value)}/></Field><Field label="Due date"><input type="date" value={dueDate} onChange={e=>setDueDate(e.target.value)}/></Field><Field label="Custom document number"><input value={customNumber} readOnly={!!editingId} onChange={e=>setCustomNumber(e.target.value)} placeholder={nextNumber}/></Field></div></FormSection>
            <FormSection title="PDF branding & company"><div className="field-grid"><Field label="Business name"><input value={businessName} onChange={e=>setBusinessName(e.target.value)}/></Field><Field label="Website"><input value={businessWebsite} onChange={e=>setBusinessWebsite(e.target.value)}/></Field><Field label="Phone"><input value={businessPhone} onChange={e=>setBusinessPhone(e.target.value)}/></Field><Field label="Email"><input value={businessEmail} onChange={e=>setBusinessEmail(e.target.value)}/></Field><Field label="Signer name"><input value={signerName} onChange={e=>setSignerName(e.target.value)}/></Field><Field label="Signer title"><input value={signerTitle} onChange={e=>setSignerTitle(e.target.value)}/></Field></div><Field label="Header message"><textarea value={brandMessage} onChange={e=>setBrandMessage(e.target.value)}/></Field><Field label="Terms & conditions - one item per line"><textarea value={terms} onChange={e=>setTerms(e.target.value)}/></Field><div className="signature-upload"><label><span>PDF LOGO</span><input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>handleLogo(e.target.files?.[0])}/></label>{customLogo&&<div><img src={customLogo} alt="Uploaded logo"/><button type="button" onClick={()=>{setCustomLogo("");localStorage.removeItem("harsh-apex-custom-logo")}}>Use default</button></div>}</div></FormSection>
            <FormSection title="Customer">{pastedQuote&&<Field label="Use existing customer"><select value="" onChange={e=>{const c=customers.find(x=>x.id===e.target.value);if(c){setCustomer(c.name||c.businessName);setPhone(c.phone||"");setEmail(c.email||"");setWebsite(c.website||"");}}}><option value="">Select a saved customer…</option>{customers.map(c=><option key={c.id} value={c.id}>{c.name}{c.businessName&&c.businessName!==c.name?" · "+c.businessName:""}</option>)}</select></Field>}<div className="field-grid"><Field label="Customer / Company"><input value={customer} onChange={e=>setCustomer(e.target.value)}/></Field><Field label="Website"><input value={website} onChange={e=>setWebsite(e.target.value)}/></Field><Field label="Phone / WhatsApp"><input value={phone} onChange={e=>setPhone(e.target.value)} placeholder="077 066 3154"/></Field><Field label="Email"><input value={email} onChange={e=>setEmail(e.target.value)} placeholder="client@email.com"/></Field></div></FormSection>
            <FormSection title="Services & items"><div className="item-editor">{items.map((item,index)=><div className="edit-item" key={item.id}><span className="item-no">{index+1}</span><div><input readOnly={!!pastedQuote} value={item.name} onChange={e=>updateItem(item.id,"name",e.target.value)}/><input className="muted-input" readOnly={!!pastedQuote} value={item.description} onChange={e=>updateItem(item.id,"description",e.target.value)} placeholder="Short description"/></div><input className="qty-input" type="number" min="1" readOnly={!!pastedQuote} value={item.qty} onChange={e=>updateItem(item.id,"qty",Number(e.target.value))}/><input className="price-input" type="number" min={item.discount?undefined:0} readOnly={!!pastedQuote||!!item.discount} value={item.price} onChange={e=>updateItem(item.id,"price",Number(e.target.value))}/><button disabled={!!pastedQuote} onClick={()=>setItems(items.filter(i=>i.id!==item.id))}><Trash2 size={17}/></button></div>)}<button className="add-line" disabled={!!pastedQuote} onClick={addItem}><Plus size={16}/>Add line item</button></div></FormSection>
            <FormSection title="Additional details"><div className="field-grid"><Field label="Installation details"><textarea value={installationDetails} onChange={e=>setInstallationDetails(e.target.value)} placeholder="Setup, installation location, requirements..."/></Field><Field label="Serial / License details"><textarea value={serialDetails} onChange={e=>setSerialDetails(e.target.value)} placeholder="Serial numbers or license information..."/></Field><Field label="Software details"><textarea value={softwareDetails} onChange={e=>setSoftwareDetails(e.target.value)} placeholder="Software, modules, versions and access..."/></Field><Field label="Warranty / Delivery"><textarea value={warrantyDetails} onChange={e=>setWarrantyDetails(e.target.value)} placeholder="Warranty period and delivery terms..."/></Field></div></FormSection>
            <FormSection title="Payment"><div className="field-grid"><Field label="Advance percentage"><input type="number" value={advancePct} onChange={e=>setAdvancePct(Number(e.target.value))}/></Field><Field label="Amount paid (LKR)"><input type="number" value={paid} onChange={e=>setPaid(Number(e.target.value))}/></Field></div><Field label="Notes"><textarea value={notes} onChange={e=>setNotes(e.target.value)}/></Field><div className="signature-upload"><label><span>YOUR SIGNATURE</span><input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>handleSignature(e.target.files?.[0])}/></label>{signature&&<div><img src={signature} alt="Uploaded signature"/><button type="button" onClick={()=>{setSignature("");localStorage.removeItem("harsh-apex-signature")}}>Remove</button></div>}</div></FormSection>
          </div><div className="preview-wrap"><span className="preview-label">LIVE A4 PREVIEW</span><InvoicePreview ref={invoiceRef} data={{customer,website,email,phone,type,status,issueDate,dueDate,items,total,paid,advance,advancePct,due,nextNumber:effectiveNumber,notes,signature,installationDetails,serialDetails,softwareDetails,warrantyDetails,businessName,businessWebsite,businessPhone,businessEmail,bankName,bankBranch,bankAccountName,bankAccountNumber,signerName,signerTitle,brandMessage,terms,customLogo,pastedQuote}}/>{pastedQuote&&<div style={{marginTop:16,background:"#fff",color:"#13233f",padding:20,borderRadius:12,overflowWrap:"anywhere"}}><h3>Quotation continuation pages</h3>{quoteScopeSections(pastedQuote).map(([heading,entries])=><section key={heading} style={{marginTop:14}}><h4 style={{color:"#0b668a"}}>{heading}</h4>{entries.map((entry,i)=><p key={i} style={{fontSize:13,lineHeight:1.6,whiteSpace:"pre-wrap"}}>{entry}</p>)}</section>)}</div>}</div></div>
        </section>}

        {active === "documents" && <section className="page"><div className="panel"><PanelTitle title="All documents" sub="Select a type and payment status, save it, then share by WhatsApp, PDF or SMS"/><div className="search"><Search size={18}/><input placeholder="Search documents..."/></div><DocumentTable docs={docs} onSave={updateSavedDocument} onEdit={editDocument} onDelete={deleteDocument} onThank={sendThankYouSms} onWhatsApp={shareQuotationWhatsApp} onDownload={downloadSavedDocument} onSms={sendSavedDocumentSms}/></div></section>}
        {active === "quotations" && <section className="page quotation-page"><div className="quotation-heading"><div><span className="eyebrow">SALES WORKFLOW</span><h2>Quotations</h2><p>Track sent status, payments and outstanding balances. Every confirmed change can be reversed.</p></div><button className="primary" onClick={()=>{newDocument();setType("Quotation")}}><Plus size={17}/>New quotation</button></div><div className="quotation-list">{docs.filter(d=>d.type==="Quotation").length ? docs.filter(d=>d.type==="Quotation").map(document=><QuotationCard key={document.id} document={document} onEdit={editDocument} onUpdate={updateQuotation} onReverse={reverseQuotation} onWhatsApp={shareQuotationWhatsApp} onDownload={downloadSavedDocument} onSms={sendSavedDocumentSms}/>) : <div className="panel quotation-empty"><FileText/><strong>No quotations yet</strong><span>Create your first quotation to start tracking it here.</span></div>}</div></section>}
        {active === "backup" && <section className="page backup-page"><div className="backup-heading"><div><span className="eyebrow">SAFE RECOVERY</span><h2>Backup & Restore</h2><p>Deleted invoices remain securely stored with customer, payment and item details.</p></div><span className="backup-count">{deletedDocs.length} backups</span></div><div className="panel"><PanelTitle title="Deleted invoices" sub="Restore a complete document whenever you need it"/><BackupTable docs={deletedDocs} onRestore={restoreDocument}/></div></section>}
        {active === "customers" && <CustomerDirectory customers={customers} search={customerSearch} onSearch={setCustomerSearch} draft={customerDraft} onDraft={setCustomerDraft} onSave={saveCustomer} onEdit={setCustomerDraft} onUse={useCustomer} onThank={sendThankYouSms} saving={customerSaving}/>}
        {active === "leads" && <WhatsAppLeads onQuote={(lead: WhatsAppLead) => { newDocument(); setCustomer(lead.business_name || lead.contact_name); setPhone("+" + lead.phone); setType("Quotation"); setItems([{ id: Date.now(), name: lead.service || "Requested Service", description: lead.summary || "", qty: 1, price: 0 }]); setActive("create"); notify("Lead details added to quotation"); }}/>} 
        {active === "ai-agent" && <AIAgentModule user={user}/>} 
        {active === "analysis" && <ConversationAnalysis onOpenDocument={(q: QuotePayload) => {
          // Load ONLY this customer's data and reset everything left over from the previous document.
          newDocument();setCustomer(q.customer); setPhone(q.phone); setEmail(q.email); setWebsite(q.website); setType(q.type); setStatus("Pending"); setCustomNumber("");
          setInstallationDetails(""); setSerialDetails(""); setSoftwareDetails(""); setWarrantyDetails(q.deliveryTimeline);
          setItems(q.items.map((i, n) => ({ id: Date.now() + n, name: i.name, description: i.description, qty: i.qty, price: i.price, free: i.free === true })));
          setNotes(q.notes || "Thank you for choosing Harsh Apex Digital Solutions."); setAdvancePct(q.advancePct); setPaid(q.verifiedPaid);
          setAiContext({ draftId: q.draftId, conversationId: q.conversationId, phone: q.phone, warnings: q.warnings });
          setActive("create"); notify("AI quotation loaded – review, then approve"); }}/>}
        {active === "knowledge" && <KnowledgeBase user={user}/>}
        {active === "sms" && <SMSSettings/>}
        {["customer-360","project-board","client-portals","business-os"].includes(active)&&<BusinessWorkspace key={active+user.id} mode={active} userId={user.id} docs={docs} customers={customers} navigate={setActive} onOpenDocument={id=>{const d=docs.find(x=>x.id===id);if(d)editDocument(d)}} onShare={id=>{const d=docs.find(x=>x.id===id);if(d)void shareQuotationWhatsApp(d)}} onDownload={id=>{const d=docs.find(x=>x.id===id);if(d)void downloadSavedDocument(d)}}/>}
        {["projects","renewals","payments","notifications","business-ai"].includes(active)&&<BusinessHub key={active+user.id} mode={active} userId={user.id} docs={docs} customers={customers} cloudReady={cloudReady} refreshDocuments={()=>loadCloudDocuments(user)} navigate={setActive}/>}
        {active === "backup"&&<BusinessHub key={"backup"+user.id} mode="backup" userId={user.id} docs={docs} customers={customers} cloudReady={cloudReady} refreshDocuments={()=>loadCloudDocuments(user)} navigate={setActive}/>}
        {active === "settings" && <section className="page settings-page"><div className="panel settings-panel"><PanelTitle title="Business settings" sub="Default company information securely synced to every device"/><div className="settings-grid"><Field label="Business name"><input value={businessName} onChange={e=>setBusinessName(e.target.value)}/></Field><Field label="Website"><input value={businessWebsite} onChange={e=>setBusinessWebsite(e.target.value)}/></Field><Field label="Phone"><input value={businessPhone} onChange={e=>setBusinessPhone(e.target.value)}/></Field><Field label="Email"><input type="email" value={businessEmail} onChange={e=>setBusinessEmail(e.target.value)}/></Field></div><button className="primary" onClick={saveBusinessSettings}>Save settings to cloud</button></div><AccountSecurity notify={notify}/></section>}
        </div>
      </main>
      <nav className="apex-bottom-nav" aria-label="Quick navigation">{([["dashboard","Home",LayoutDashboard],["documents","Docs",ReceiptText],["create","Create",Plus],["reports","Reports",BarChart3],["menu","Menu",Menu]] as const).map(([id,label,Icon])=>{const Glyph=Icon as typeof Menu;return <button type="button" key={String(id)} aria-current={active===id?"page":undefined} onClick={()=>id==="menu"?setMobileMenu(true):id==="create"?newDocument():setActive(String(id))}><Glyph/><span>{String(label)}</span></button>})}</nav>
    </div>
  );
}

function Stat({icon:Icon,label,value,hint,tone}:{icon:any,label:string,value:string,hint:string,tone:string}){return <div className="stat"><span className={`stat-icon ${tone}`}><Icon/></span><div><p>{label}</p><strong>{value}</strong><small>{hint}</small></div></div>}
function PanelTitle({title,sub}:{title:string,sub:string}){return <div className="panel-title"><div><h3>{title}</h3><p>{sub}</p></div><button><ChevronDown size={18}/></button></div>}
function FormSection({title,children}:{title:string,children:React.ReactNode}){return <div className="form-section"><h3>{title}</h3>{children}</div>}
function Field({label,children}:{label:string,children:React.ReactNode}){return <label className="field"><span>{label}</span>{children}</label>}
function QuotationCard({document,onEdit,onUpdate,onReverse,onWhatsApp,onDownload,onSms}:{document:DocumentRecord;onEdit:(document:DocumentRecord)=>void;onUpdate:(document:DocumentRecord,next:{stage:QuotationStage;status:Status;paid:number})=>void;onReverse:(document:DocumentRecord)=>void;onWhatsApp:(document:DocumentRecord)=>void;onDownload:(document:DocumentRecord)=>void;onSms:(document:DocumentRecord)=>void}){
  const [open,setOpen]=useState(false);
  const [stage,setStage]=useState<QuotationStage>((document.snapshot?.quotationStage||"Draft") as QuotationStage);
  const [paymentStatus,setPaymentStatus]=useState<Status>(document.status);
  const [paidAmount,setPaidAmount]=useState(document.paid);
  useEffect(()=>{setStage((document.snapshot?.quotationStage||"Draft") as QuotationStage);setPaymentStatus(document.status);setPaidAmount(document.paid)},[document]);
  const balance=Math.max(document.total-document.paid,0);
  return <article className={`quotation-card ${open?"open":""}`}>
    <button className="quotation-summary" onClick={()=>setOpen(value=>!value)} aria-expanded={open}>
      <span className="quotation-icon"><FileText/></span><span className="quotation-main"><strong>{document.id}</strong><small>{document.customer} · {document.date}</small></span>
      <span className="quotation-money"><strong>LKR {money(document.total)}</strong><small>Due LKR {money(balance)}</small></span>
      <span className={`badge ${document.status.toLowerCase().replace(" ","-")}`}>{document.status}</span><span className="quotation-stage">{document.snapshot?.quotationStage||"Draft"}</span><ChevronDown className="quotation-chevron"/>
    </button>
    {open&&<div className="quotation-details">
      <div className="quotation-fields">
        <Field label="Quotation progress"><select value={stage} onChange={e=>setStage(e.target.value as QuotationStage)}><option>Draft</option><option>Sent</option><option>Accepted</option><option>Declined</option></select></Field>
        <Field label="Payment status"><select value={paymentStatus} onChange={e=>{const value=e.target.value as Status;setPaymentStatus(value);if(value==="Paid")setPaidAmount(document.total);else if(value==="Partially Paid"&&paidAmount===0)setPaidAmount(document.total/2);else if(value==="Pending"||value==="Unpaid")setPaidAmount(0)}}><option>Pending</option><option>Unpaid</option><option>Partially Paid</option><option>Paid</option><option>Overdue</option></select></Field>
        <Field label="Paid amount (LKR)"><input type="number" min="0" max={document.total} value={paidAmount} onChange={e=>setPaidAmount(Number(e.target.value))}/></Field>
        <div className="quotation-balance"><span>Outstanding balance</span><strong>LKR {money(Math.max(document.total-paidAmount,0))}</strong></div>
      </div>
      <div className="quotation-confirm"><button className="primary" onClick={()=>onUpdate(document,{stage,status:paymentStatus,paid:paidAmount})}><Check size={16}/>Confirm changes</button><button className="secondary" disabled={!document.snapshot?.workflowHistory?.length} onClick={()=>onReverse(document)}><Undo2 size={16}/>Reverse last change</button></div>
      <div className="quotation-quick"><button onClick={()=>onWhatsApp(document)}><MessagesSquare/>WhatsApp</button><button onClick={()=>onDownload(document)}><Download/>Save PDF</button><button onClick={()=>onSms(document)}><MessageSquareText/>Send SMS</button><button onClick={()=>onEdit(document)}><FileText/>Full edit</button></div>
    </div>}
  </article>
}
function DocumentTable({docs,onSave,onEdit,onDelete,onThank,onWhatsApp,onDownload,onSms}:{docs:DocumentRecord[];onSave?:(document:DocumentRecord,next:{type:DocType;status:Status;paid:number})=>void;onEdit:(document:DocumentRecord)=>void;onDelete?:(document:DocumentRecord)=>void;onThank?:(phone:string,name:string)=>void;onWhatsApp?:(document:DocumentRecord)=>void;onDownload?:(document:DocumentRecord)=>void;onSms?:(document:DocumentRecord)=>void}){return <div className="document-card-list">{docs.map(document=><DocumentManagerCard key={document.id} document={document} onSave={onSave} onEdit={onEdit} onDelete={onDelete} onThank={onThank} onWhatsApp={onWhatsApp} onDownload={onDownload} onSms={onSms}/>)}</div>}
function DocumentManagerCard({document,onSave,onEdit,onDelete,onThank,onWhatsApp,onDownload,onSms}:{document:DocumentRecord;onSave?:(document:DocumentRecord,next:{type:DocType;status:Status;paid:number})=>void;onEdit:(document:DocumentRecord)=>void;onDelete?:(document:DocumentRecord)=>void;onThank?:(phone:string,name:string)=>void;onWhatsApp?:(document:DocumentRecord)=>void;onDownload?:(document:DocumentRecord)=>void;onSms?:(document:DocumentRecord)=>void}){
  const [open,setOpen]=useState(false),[docType,setDocType]=useState<DocType>(document.type),[docStatus,setDocStatus]=useState<Status>(document.status),[paidAmount,setPaidAmount]=useState(document.paid);
  useEffect(()=>{setDocType(document.type);setDocStatus(document.status);setPaidAmount(document.paid)},[document]);
  const chooseType=(value:DocType)=>{setDocType(value);if(value==="Payment Receipt"){setDocStatus("Paid");setPaidAmount(document.total)}};
  const chooseStatus=(value:Status)=>{setDocStatus(value);if(value==="Paid")setPaidAmount(document.total);else if(value==="Partially Paid"&&paidAmount===0)setPaidAmount(document.total/2);else if(value==="Pending"||value==="Unpaid")setPaidAmount(0)};
  return <article className={`document-manager-card ${open?"open":""}`}><button className="document-card-summary" onClick={()=>setOpen(value=>!value)}><span className="document-card-icon"><ReceiptText/></span><span><strong>{document.id}</strong><small>{document.customer} · {document.type}</small></span><span className="document-card-total"><strong>LKR {money(document.total)}</strong><small>{document.date}</small></span><span className={`badge ${document.status.toLowerCase().replace(" ","-")}`}>{document.status}</span><ChevronDown/></button>
    {open&&<div className="document-card-body"><div className="document-status-editor"><Field label="Document type"><select value={docType} onChange={e=>chooseType(e.target.value as DocType)}><option>Quotation</option><option>Advance Payment Invoice</option><option>Full Payment Invoice</option><option>Payment Receipt</option></select></Field><Field label="Payment status"><select value={docStatus} onChange={e=>chooseStatus(e.target.value as Status)}><option>Pending</option><option>Unpaid</option><option>Partially Paid</option><option>Paid</option><option>Overdue</option></select></Field><Field label="Paid amount (LKR)"><input type="number" min="0" max={document.total} value={paidAmount} onChange={e=>setPaidAmount(Number(e.target.value))}/></Field><div className="document-due"><span>Balance</span><strong>LKR {money(Math.max(document.total-paidAmount,0))}</strong></div><button className="primary document-save" onClick={()=>onSave?.(document,{type:docType,status:docStatus,paid:paidAmount})}><Save size={16}/>Save</button></div>
      <div className="document-card-actions">{onWhatsApp&&<button className="send-action whatsapp" onClick={()=>onWhatsApp(document)}><MessagesSquare/>WhatsApp</button>}{onDownload&&<button className="send-action pdf" onClick={()=>onDownload(document)}><Download/>PDF</button>}{onSms&&<button className="send-action sms" onClick={()=>onSms(document)}><MessageSquareText/>SMS</button>}<button className="edit-action" onClick={()=>onEdit(document)}>Edit</button>{document.status==="Paid"&&onThank&&document.snapshot?.phone&&<button className="edit-action" onClick={()=>onThank(document.snapshot.phone,document.customer)}>Thank You</button>}{onDelete&&<button className="delete-action" onClick={()=>onDelete(document)}><Trash2/>Delete</button>}</div></div>}
  </article>
}
function BackupTable({docs,onRestore}:{docs:DocumentRecord[];onRestore:(document:DocumentRecord)=>void}){return docs.length?<div className="table-wrap"><table><thead><tr><th>Document</th><th>Customer</th><th>Total</th><th>Deleted</th><th>Recovery</th></tr></thead><tbody>{docs.map(d=><tr key={d.id}><td><strong>{d.id}</strong><small>{d.type}</small></td><td><strong>{d.customer}</strong><small>{d.snapshot?.phone||d.snapshot?.email||"Customer details included"}</small></td><td>LKR {money(d.total)}</td><td>{d.deletedAt?new Date(d.deletedAt).toLocaleDateString("en-LK"):"-"}</td><td><button className="restore-action" onClick={()=>onRestore(d)}><Save size={14}/>Restore invoice</button></td></tr>)}</tbody></table></div>:<div className="backup-empty"><Trash2/><strong>No deleted invoices</strong><span>Deleted documents will appear here and remain available for recovery.</span></div>}
function CustomerDirectory({customers,search,onSearch,draft,onDraft,onSave,onEdit,onUse,onThank,saving}:{customers:CustomerRecord[];search:string;onSearch:(value:string)=>void;draft:CustomerRecord;onDraft:React.Dispatch<React.SetStateAction<CustomerRecord>>;onSave:()=>void;onEdit:(customer:CustomerRecord)=>void;onUse:(customer:CustomerRecord)=>void;onThank:(phone:string,name:string)=>void;saving:boolean}){
  const filtered=customers.filter(item=>[item.name,item.businessName,item.phone,item.email].join(" ").toLowerCase().includes(search.toLowerCase()));
  return <section className="page customer-page">
    <div className="customer-heading"><div><span className="eyebrow">CUSTOMER CRM</span><h2>Customer directory</h2><p>Save customer details once and reuse them in every invoice or quotation.</p></div><span className="customer-count">{customers.length} customers</span></div>
    <div className="customer-layout">
      <form className="panel customer-form" onSubmit={e=>{e.preventDefault();onSave()}}>
        <PanelTitle title={draft.id?"Edit customer":"Add new customer"} sub="Contact and billing information"/>
        <div className="settings-grid">
          <Field label="Contact name"><input value={draft.name} onChange={e=>onDraft(current=>({...current,name:e.target.value}))} placeholder="Customer name" required/></Field>
          <Field label="Business / Company"><input value={draft.businessName} onChange={e=>onDraft(current=>({...current,businessName:e.target.value}))} placeholder="Company name"/></Field>
          <Field label="Phone / WhatsApp"><input value={draft.phone} onChange={e=>onDraft(current=>({...current,phone:e.target.value}))} placeholder="07X XXX XXXX"/></Field>
          <Field label="Email"><input type="email" value={draft.email} onChange={e=>onDraft(current=>({...current,email:e.target.value}))} placeholder="client@email.com"/></Field>
          <Field label="Website"><input value={draft.website} onChange={e=>onDraft(current=>({...current,website:e.target.value}))} placeholder="example.lk"/></Field>
          <Field label="Address"><input value={draft.address} onChange={e=>onDraft(current=>({...current,address:e.target.value}))} placeholder="Customer address"/></Field>
        </div>
        <Field label="Notes"><textarea value={draft.notes} onChange={e=>onDraft(current=>({...current,notes:e.target.value}))} placeholder="Project notes, preferences or payment information"/></Field>
        <div className="customer-form-actions"><button className="primary" disabled={saving}><Save size={16}/>{saving?"Saving...":draft.id?"Update customer":"Save customer"}</button>{draft.id&&<button type="button" className="secondary" onClick={()=>onDraft({id:"",name:"",businessName:"",phone:"",email:"",website:"",address:"",notes:""})}>Cancel</button>}</div>
      </form>
      <div className="panel customer-list-panel">
        <div className="customer-list-head"><div><h3>Saved customers</h3><p>Select a customer to start a document quickly.</p></div><label className="search"><Search size={16}/><input value={search} onChange={e=>onSearch(e.target.value)} placeholder="Search customers..."/></label></div>
        <div className="customer-cards">{filtered.length?filtered.map(item=><article className="customer-card" key={item.id}><div className="customer-avatar">{(item.businessName||item.name).slice(0,2).toUpperCase()}</div><div className="customer-info"><strong>{item.businessName||item.name}</strong><span>{item.name}</span><small>{item.phone||"No phone"}{item.email?` · ${item.email}`:""}</small></div><div className="customer-actions"><button className="secondary" onClick={()=>onEdit(item)}>Edit</button><button className="secondary" disabled={!item.phone} onClick={()=>onThank(item.phone,item.businessName||item.name)}><MessageSquareText size={14}/>Thank You SMS</button><button className="primary" onClick={()=>onUse(item)}>Use in invoice</button></div></article>):<div className="customer-empty"><UsersRound/><strong>No customers found</strong><span>Add your first customer using the form.</span></div>}</div>
      </div>
    </div>
  </section>
}
function EmptyPage({icon:Icon,title,text,action}:{icon:any,title:string,text:string,action:()=>void}){return <section className="page empty"><span><Icon/></span><h2>{title}</h2><p>{text}</p><button className="primary" onClick={action}><Plus/>Create document</button></section>}

import { forwardRef } from "react";
const InvoicePreview = forwardRef<HTMLDivElement,{data:any}>(({data},ref)=>{
  const title = data.type.toUpperCase();
  const paidInFull = data.type==="Payment Receipt"||data.status==="Paid"||(Number(data.total)>0&&Number(data.paid)>=Number(data.total));
  const money=(value:number)=>new Intl.NumberFormat("en-LK",{minimumFractionDigits:data.pastedQuote?2:0,maximumFractionDigits:data.pastedQuote?2:0}).format(value||0);
  const displayPaid = paidInFull ? Number(data.total) : Number(data.paid);
  const displayDue = paidInFull ? 0 : Number(data.due);
  return <div className="invoice" ref={ref}>
    {paidInFull&&<div className="paid-watermark" aria-label="Paid in full"><span>PAID</span><small>PAYMENT RECEIVED</small></div>}
    {data.pastedQuote&&<span hidden data-quotation-scope={JSON.stringify(data.pastedQuote)}/>}
    <div className="inv-hero"><img src={data.customLogo||"/logo.webp"}/><div className="inv-message">{data.brandMessage}</div><div className="inv-art"><i/><b/></div></div>
    <div className="inv-head"><div><h1>{title}</h1><p>#{data.nextNumber}</p>{data.pastedQuote&&<p style={{fontWeight:700,color:"#0b668a",maxWidth:370}}>{data.pastedQuote.title}</p>}</div><dl><dt>Issue Date</dt><dd>{data.issueDate}</dd><dt>Invoice Type</dt><dd>{data.type}</dd><dt>Payment Status</dt><dd>{paidInFull?"Paid":data.status}</dd>{data.dueDate&&<><dt>Due Date</dt><dd>{data.dueDate}</dd></>}</dl></div>
    <div className="inv-parties"><div><span>PREPARED FOR</span><strong>{data.customer||"Customer name"}</strong><p>{data.website}</p><p>{data.phone}</p></div><div><span>FROM</span><strong>{data.businessName}</strong><p>{data.businessWebsite}</p><p>{data.businessPhone}</p></div></div>
    <div className="inv-table"><div className="inv-row inv-th"><span>#</span><span>DESCRIPTION</span><span>QTY</span><span>UNIT PRICE</span><span>AMOUNT</span></div>{data.items.map((item:Item,index:number)=><div className="inv-row" key={item.id} style={item.discount?{background:"#eaf7ee",color:"#17683a",fontWeight:700}:undefined}><span>{index+1}</span><span><strong>{item.name}</strong><small>{item.description}</small></span><span>{item.qty}</span><span>{item.price===0&&item.free!==false?"FREE":money(item.price)}</span><span>{item.price===0&&item.free!==false?"FREE":money(item.qty*item.price)}</span></div>)}</div>
    <div className="inv-summary"><div><h3>PAYMENT SUMMARY</h3>{data.pastedQuote?.discount>0&&<><p><span>Original price</span><strong>LKR {money(data.pastedQuote.originalPrice*data.pastedQuote.quantity)}</strong></p><p><span>{data.pastedQuote.discountName}</span><strong style={{color:"#16804b"}}>− LKR {money(data.pastedQuote.discount)}</strong></p></>}<p><span>{data.pastedQuote?"Final offer price":"Total Project Value"}</span><strong>LKR {money(data.total)}</strong></p><p><span>Advance ({data.advancePct}%)</span><strong>LKR {money(data.advance)}</strong></p>{data.pastedQuote&&<p><span>Remaining payment ({100-data.advancePct}%)</span><strong>LKR {money(data.total-data.advance)}</strong></p>}<p><span>Amount Paid</span><strong>LKR {money(displayPaid)}</strong></p><p><span>Remaining Balance</span><strong>LKR {money(displayDue)}</strong></p></div><div className="amount-card"><span>{data.customer} - {data.type}</span><h3>{data.type==="Quotation"?"TOTAL ESTIMATE":paidInFull?"PAYMENT COMPLETE":`${data.advancePct}% ADVANCE PAYMENT`}</h3><div><b>{paidInFull?"PAYMENT STATUS":"AMOUNT DUE"}</b><strong>{paidInFull?"PAID IN FULL":`LKR ${money(data.type==="Advance Payment Invoice"?data.advance:displayDue||data.total)}`}</strong></div></div></div>
    {data.bankAccountNumber&&<div className="inv-bank"><div><strong>BANK PAYMENT DETAILS</strong><span>Use the document number as your payment reference</span></div><dl><dt>Bank</dt><dd>{data.bankName}</dd><dt>Branch</dt><dd>{data.bankBranch}</dd><dt>Account Name</dt><dd>{data.bankAccountName}</dd><dt>Account Number</dt><dd>{data.bankAccountNumber}</dd></dl></div>}
    {(data.installationDetails||data.serialDetails||data.softwareDetails||data.warrantyDetails)&&<div className="inv-extra"><h3>PROJECT / INSTALLATION DETAILS</h3><div>{data.installationDetails&&<p><b>Installation</b><span>{data.installationDetails}</span></p>}{data.serialDetails&&<p><b>Serial / License</b><span>{data.serialDetails}</span></p>}{data.softwareDetails&&<p><b>Software</b><span>{data.softwareDetails}</span></p>}{data.warrantyDetails&&<p><b>Warranty / Delivery</b><span>{data.warrantyDetails}</span></p>}</div></div>}
    <div className="inv-bottom"><div><h3>TERMS & CONDITIONS</h3><ol>{String(data.pastedQuote?"Detailed terms and conditions are provided in the continuation pages.":data.terms||"").split("\n").filter(Boolean).map((term:string,index:number)=><li key={index}>{term}</li>)}</ol><p>{data.notes}</p></div><div className="signature">{data.signature?<img src={data.signature} alt="Signature"/>:<em>Chamilka</em>}<strong>{data.signerName}</strong><span>{data.signerTitle}</span><span>{data.businessName}</span></div></div>
    <div className="inv-services"><span>Websites & E-Commerce</span><span>AI WhatsApp Sales Bots</span><span>Cloud POS & Billing</span><span>UI/UX & Graphic Design</span></div>
    <footer>
      <div className="footer-contact"><strong>{data.businessWebsite}</strong><span>{data.businessPhone}</span><span>{data.businessEmail}</span></div>
      <b>LET&apos;S BUILD SOMETHING<br/>AMAZING TOGETHER</b>
    </footer>
  </div>
});
InvoicePreview.displayName="InvoicePreview";



type PasskeyItem={id:string;friendly_name?:string;created_at:string;last_used_at?:string};
const passkeyErrorMessage=(error:unknown)=>{
  const value=error as {message?:string;code?:string;error_code?:string;name?:string}|null;
  const code=value?.code||value?.error_code||value?.name||"";
  if(code==="passkey_disabled")return "Face ID login is not enabled in Supabase yet.";
  if(code==="NotAllowedError"||code==="ERROR_CEREMONY_ABORTED")return "Face ID was cancelled or timed out. Please try again.";
  if(code==="webauthn_credential_exists")return "This Face ID passkey is already connected.";
  if(code==="too_many_passkeys")return "The maximum number of Face ID devices has been reached.";
  return value?.message||"Face ID could not be completed. Please try again.";
};

function AccountSecurity({notify}:{notify:(message:string)=>void}){
  const [newPassword,setNewPassword]=useState("");
  const [busy,setBusy]=useState(false);
  const [passkeyBusy,setPasskeyBusy]=useState(false);
  const [passkeys,setPasskeys]=useState<PasskeyItem[]>([]);
  const [passkeySupported,setPasskeySupported]=useState(false);
  const [passkeyError,setPasskeyError]=useState("");
  const loadPasskeys=async()=>{
    const {data,error}=await supabase.auth.passkey.list();
    if(error){setPasskeyError(passkeyErrorMessage(error));return;}
    setPasskeys(data||[]);setPasskeyError("");
  };
  useEffect(()=>{
    const supported=typeof window!=="undefined"&&window.isSecureContext&&"PublicKeyCredential" in window;
    setPasskeySupported(supported);
    if(supported)void loadPasskeys();
  },[]);
  const changePassword=async(e:React.FormEvent)=>{
    e.preventDefault();
    if(newPassword.length<8){notify("Use at least 8 characters");return;}
    setBusy(true);
    const {error}=await supabase.auth.updateUser({password:newPassword});
    setBusy(false);
    if(error){notify(error.message);return;}
    setNewPassword("");
    notify("Password updated successfully");
  };
  const registerPasskey=async()=>{
    if(!passkeySupported||passkeyBusy)return;
    setPasskeyBusy(true);setPasskeyError("");
    try{
      const {data,error}=await supabase.auth.registerPasskey();
      if(error)throw error;
      notify(`Face ID login enabled${data?.friendly_name?` · ${data.friendly_name}`:""}`);
      await loadPasskeys();
    }catch(error){setPasskeyError(passkeyErrorMessage(error));}finally{setPasskeyBusy(false);}
  };
  const deletePasskey=async(passkey:PasskeyItem)=>{
    if(passkeyBusy||!window.confirm(`Remove ${passkey.friendly_name||"this Face ID passkey"}?`))return;
    setPasskeyBusy(true);setPasskeyError("");
    try{
      const {error}=await supabase.auth.passkey.delete({passkeyId:passkey.id});
      if(error)throw error;
      notify("Face ID passkey removed");await loadPasskeys();
    }catch(error){setPasskeyError(passkeyErrorMessage(error));}finally{setPasskeyBusy(false);}
  };
  return <div className="security-stack">
    <section className="panel biometric-panel"><div className="biometric-head"><span><Fingerprint/></span><div><span className="eyebrow">PASSWORDLESS LOGIN</span><h3>Face ID / Touch ID</h3><p>Use your device biometric or screen lock to sign in securely without typing the password.</p></div></div>
      {!passkeySupported?<div className="biometric-note">Face ID login needs Safari/Chrome on a secure HTTPS connection and a device that supports passkeys.</div>:<><button type="button" className="primary biometric-setup" disabled={passkeyBusy} onClick={()=>void registerPasskey()}><Fingerprint size={18}/>{passkeyBusy?"Waiting for device…":"Set up Face ID on this device"}</button>{passkeyError&&<p className="biometric-error" role="alert">{passkeyError}</p>}<div className="passkey-list"><h4>Connected passkeys</h4>{passkeys.map(passkey=><div className="passkey-row" key={passkey.id}><KeyRound size={18}/><span><strong>{passkey.friendly_name||"Face ID passkey"}</strong><small>Added {new Date(passkey.created_at).toLocaleDateString("en-LK")}{passkey.last_used_at?` · Last used ${new Date(passkey.last_used_at).toLocaleDateString("en-LK")}`:""}</small></span><button type="button" className="secondary" disabled={passkeyBusy} onClick={()=>void deletePasskey(passkey)}>Remove</button></div>)}{!passkeys.length&&!passkeyBusy&&<p className="biometric-empty">No Face ID passkey connected yet.</p>}</div></>}
      <small className="biometric-privacy">Your fingerprint or face data never leaves the device. The app only receives a cryptographic proof.</small>
    </section>
    <form className="panel security-panel" onSubmit={changePassword}><PanelTitle title="Password security" sub="Keep password login available as a backup"/><Field label="New password"><input type="password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder="Minimum 8 characters" minLength={8} autoComplete="new-password" required/></Field><button className="primary" disabled={busy}>{busy?"Updating...":"Update password"}</button></form>
  </div>
}

function AuthScreen(){
  const [email,setEmail]=useState("");
  const [password,setPassword]=useState("");
  const [mode,setMode]=useState<"login"|"signup">("login");
  const [busy,setBusy]=useState(false);
  const [passkeyBusy,setPasskeyBusy]=useState(false);
  const [passkeySupported,setPasskeySupported]=useState(false);
  const [message,setMessage]=useState("");
  useEffect(()=>{setPasskeySupported(typeof window!=="undefined"&&window.isSecureContext&&"PublicKeyCredential" in window);},[]);
  const submit=async(e:React.FormEvent)=>{
    e.preventDefault();
    setBusy(true);setMessage("");
    const result=mode==="login"
      ? await supabase.auth.signInWithPassword({email,password})
      : await supabase.auth.signUp({email,password,options:{emailRedirectTo:window.location.origin}});
    setBusy(false);
    if(result.error){setMessage(result.error.message);return;}
    if(mode==="signup"&&!result.data.session)setMessage("Account created. Check your email to confirm, then sign in.");
  };
  const signInWithPasskey=async()=>{
    if(passkeyBusy)return;
    setPasskeyBusy(true);setMessage("");
    try{
      const {error}=await supabase.auth.signInWithPasskey();
      if(error)throw error;
    }catch(error){setMessage(passkeyErrorMessage(error));}finally{setPasskeyBusy(false);}
  };
  return <div className="auth-page"><div className="auth-brand"><img src="/logo.webp" alt="Harsh Apex"/><span>HARSH APEX</span><small>BILLING STUDIO</small></div><form className="auth-card" onSubmit={submit}><span className="eyebrow">SECURE CLOUD ACCESS</span><h1>{mode==="login"?"Welcome back":"Create your account"}</h1><p>Your invoices and quotations will sync securely across your devices.</p>{mode==="login"&&passkeySupported&&<><button type="button" className="passkey-login" disabled={passkeyBusy||busy} onClick={()=>void signInWithPasskey()}><span><Fingerprint size={25}/></span><b>{passkeyBusy?"Waiting for Face ID…":"Continue with Face ID"}</b><small>Passkey · no password required</small></button><div className="auth-divider"><span>or use email and password</span></div></>}<label>Email<input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@email.com" autoComplete="username webauthn" required/></label><label>Password<input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Minimum 6 characters" autoComplete={mode==="login"?"current-password":"new-password"} minLength={6} required/></label>{message&&<div className="auth-message">{message}</div>}<button className="primary" disabled={busy||passkeyBusy}>{busy?"Please wait...":mode==="login"?"Sign in securely":"Create account"}</button><button type="button" className="auth-switch" onClick={()=>{setMode(mode==="login"?"signup":"login");setMessage("")}}>{mode==="login"?"New here? Create an account":"Already have an account? Sign in"}</button></form></div>
}

type BusinessExpense = {id:string;expense_date:string;category:string;reason:string;amount:number};
function ReportsSection({userId,docs,onCost}:{userId:string;docs:DocumentRecord[],onCost:(doc:DocumentRecord,cost:number)=>Promise<boolean>}){
  const [month,setMonth]=useState("");
  const [from,setFrom]=useState(""),[to,setTo]=useState("");
  const [rangeMode,setRangeMode]=useState(false);
  const sections=[["profit","Gross Profit"],["net","Net Profit"],["expenses","Expenses"],["projects","Projects & Payments"]] as const;
  const [reportTab,setReportTab]=useState("overview");
  const [selectedSections,setSelectedSections]=useState<string[]>(sections.map(([id])=>id));
  const [preview,setPreview]=useState<{pages:string[];filename:string;label:string}|null>(null);
  const [previewPage,setPreviewPage]=useState(0);
  const [previewMode,setPreviewMode]=useState("pdf");
  const [downloadBusy,setDownloadBusy]=useState(false);
  const show=(id:string)=>reportTab===id;
  const showSummary=(id:string)=>reportTab==="overview"||reportTab===id;
  const included=(id:string)=>selectedSections.includes(id);
  const openTab=(id:string)=>{setReportTab(id);setPreview(null);setExportError("");setSelectedSections(id==="overview"||id==="exports"?sections.map(([key])=>key):id==="loans"||id==="savings"?[]:[id]);window.requestAnimationFrame(()=>window.scrollTo({top:0,behavior:"smooth"}));};
  const [exportBusy,setExportBusy]=useState(false),[exportError,setExportError]=useState("");
  const rangeValid=!rangeMode||!!from&&!!to&&from<=to;
  const inPeriod=(date:string)=>rangeValid&&(rangeMode?date>=from&&date<=to:!month||date.startsWith(month));
  const periodLabel=rangeMode?from+" to "+to:month||"All time";
  const [query,setQuery]=useState("");
  const [filter,setFilter]=useState("all");
  const [costs,setCosts]=useState<Record<string,string>>({});
  const [savingCost,setSavingCost]=useState("");
  const [expenses,setExpenses]=useState<BusinessExpense[]>([]);
  const [expenseReady,setExpenseReady]=useState(false),[expenseBusy,setExpenseBusy]=useState(false),[expenseError,setExpenseError]=useState("");
  const [expenseEdit,setExpenseEdit]=useState("");
  const [expenseDayOnly,setExpenseDayOnly]=useState(false);
  const expenseToday=new Date(Date.now()+5.5*3600000).toISOString().slice(0,10);
  const todayExpenses=expenses.filter(e=>e.expense_date===expenseToday);
  const todayExpenseTotal=todayExpenses.reduce((sum,e)=>sum+e.amount,0);
  const baseExpenseCategories=["Electricity / Light Bill","Starlink","AI Subscriptions","Mobile Data","Laptop","Tablet","Software & subscriptions","Hosting & domains","Internet & phone","Travel & transport","Marketing","Equipment","Office expenses","Staff & contractors","Utilities","Other"];
  const availableExpenseCategories=Array.from(new Set([...baseExpenseCategories,...expenses.map(e=>e.category)]));
  const freshExpense=()=>({expense_date:new Date(Date.now()+5.5*3600000).toISOString().slice(0,10),category:"Software & subscriptions",reason:"",amount:""});
  const [expenseDraft,setExpenseDraft]=useState(freshExpense);
  const loadExpenses=async()=>{setExpenseReady(false);setExpenseError("");try{const all:BusinessExpense[]=[];for(let offset=0;;offset+=500){const {data,error}=await supabase.from("business_expenses").select("id,expense_date,category,reason,amount").eq("user_id",userId).order("expense_date",{ascending:false}).order("id").range(offset,offset+499);if(error)throw error;all.push(...(data||[]).map(e=>({...e,amount:Number(e.amount)})));if(!data||data.length<500)break;}setExpenses(all);setExpenseReady(true);}catch{setExpenseError("Expenses could not load. Retry before relying on profit figures.");}};
  useEffect(()=>{void loadExpenses();},[userId]);
  const saveExpense=async()=>{const amount=Number(expenseDraft.amount);if(!expenseDraft.expense_date||!expenseDraft.category.trim()||!expenseDraft.reason.trim()||!Number.isFinite(amount)||amount<=0||amount>999999999999.99){setExpenseError("Enter a date, category, reason and valid positive amount.");return;}setExpenseBusy(true);setExpenseError("");try{const payload={expense_date:expenseDraft.expense_date,category:expenseDraft.category.trim(),reason:expenseDraft.reason.trim(),amount:Math.round(amount*100)/100};const result=expenseEdit?await supabase.from("business_expenses").update(payload).eq("user_id",userId).eq("id",expenseEdit).select("id").single():await supabase.from("business_expenses").insert({...payload,user_id:userId}).select("id").single();if(result.error)throw result.error;setExpenseDraft(freshExpense());setExpenseEdit("");await loadExpenses();}catch{setExpenseError("Could not save expense. Check your connection and try again.");}finally{setExpenseBusy(false);}};
  const deleteExpense=async(id:string)=>{if(!window.confirm("Delete this expense record?"))return;setExpenseBusy(true);setExpenseError("");try{const {error}=await supabase.from("business_expenses").delete().eq("id",id).eq("user_id",userId).select("id").single();if(error)throw error;if(expenseEdit===id){setExpenseEdit("");setExpenseDraft(freshExpense());}await loadExpenses();}catch{setExpenseError("Could not delete expense.");}finally{setExpenseBusy(false);}};
  const periodExpenses=expenses.filter(e=>inPeriod(e.expense_date));
  const displayedExpenses=expenseDayOnly?todayExpenses:periodExpenses;
  const operatingExpenses=periodExpenses.reduce((sum,e)=>sum+e.amount,0);
  const expenseCategories=Array.from(periodExpenses.reduce((m,e)=>m.set(e.category,(m.get(e.category)||0)+e.amount),new Map<string,number>()).entries()).sort((a,b)=>b[1]-a[1]);
  const fmt=(n:number)=>"LKR "+new Intl.NumberFormat("en-LK",{maximumFractionDigits:2}).format(n);
  const cohort=docs.filter(d=>!d.deletedAt&&inPeriod(d.date||""));
  const {bills,total,received,due}=financialTotals(cohort);
  const hasCost=(d:DocumentRecord)=>typeof d.snapshot?.reportCost==="number"&&Number.isFinite(d.snapshot.reportCost)&&d.snapshot.reportCost>=0;
  const recordedCosts=bills.reduce((a,d)=>a+(hasCost(d)?d.snapshot.reportCost:0),0);
  const complete=bills.every(hasCost);
  const receipts=cohort.filter(d=>d.type==="Payment Receipt");
  const pipeline=cohort.filter(d=>d.type==="Quotation"&&!bills.includes(d)&&d.snapshot?.quotationStage!=="Declined");
  const rows=bills.filter(d=>(!query||[d.customer,d.id,d.snapshot?.phone].some(v=>String(v||"").toLowerCase().includes(query.toLowerCase())))&&(filter==="all"||(filter==="paid"?d.paid>=d.total:filter==="partial"?d.paid>0&&d.paid<d.total:d.paid===0)));
  const groups=Array.from(bills.reduce((m,d)=>{const phone=String(d.snapshot?.phone||"").replace(/\D/g,"").replace(/^0/,"94");const key=phone||d.customer.trim().toLowerCase();const x=m.get(key)||{name:d.customer,total:0,paid:0,due:0};x.total+=d.total;x.paid+=d.paid;x.due+=Math.max(0,d.total-d.paid);m.set(key,x);return m;},new Map<string,{name:string,total:number,paid:number,due:number}>()).values()).sort((a,b)=>b.due-a.due);
  const paidBills=bills.filter(d=>d.total>0&&d.paid>=d.total);
  const partialBills=bills.filter(d=>d.paid>0&&d.paid<d.total);
  const unpaidBills=bills.filter(d=>d.paid<=0);
  const history=Array.from(expenses.reduce((m,e)=>{const k=e.expense_date.slice(0,7);const v=m.get(k)||{amount:0,count:0};v.amount+=e.amount;v.count++;m.set(k,v);return m;},new Map<string,{amount:number,count:number}>()).entries()).sort((a,b)=>b[0].localeCompare(a[0]));
  const reportPages=[
    {id:"projects",label:"Projects & Payments",description:"Project value, collections, outstanding balances and customer totals.",icon:WalletCards,tone:"blue"},
    {id:"profit",label:"Gross Profit",description:"Compare each project's full value with its recorded direct cost.",icon:CircleDollarSign,tone:"cyan"},
    {id:"net",label:"Net Profit",description:"See profit after direct project costs and operating expenses.",icon:BarChart3,tone:"green"},
    {id:"expenses",label:"Business Expenses",description:"Add expenses, review history and understand category spending.",icon:ReceiptText,tone:"amber"},
    {id:"savings",label:"Cash & Savings",description:"Track saved money, monthly goals and estimated available cash.",icon:Save,tone:"purple"},
    {id:"loans",label:"Loans",description:"Record borrowed funds, repayments, interest and remaining balances.",icon:Clock3,tone:"amber"},
    {id:"exports",label:"Export Center",description:"Choose report sections, preview A4 pages and export PDF, PNG or CSV.",icon:Download,tone:"blue"},
  ] as const;
  const activeReport=reportPages.find(page=>page.id===reportTab);
  const exportReport=async()=>{
    if(!rangeValid||!expenseReady||exportBusy||!selectedSections.length)return;
    setPreview(null);
    setExportBusy(true);setExportError("");
    let root:HTMLDivElement|null=null;
    try{
      const {default:html2canvas}=await import("html2canvas");
      root=document.createElement("div");root.style.cssText="position:absolute;left:-12000px;top:0;width:794px;background:#fff;color:#17263b;font-family:Arial,sans-serif;font-size:12px;line-height:1.5;";
      document.body.appendChild(root);
      await document.fonts.ready;
      const el=(tag:string,content?:string,style?:string)=>{const x=document.createElement(tag);if(content!==undefined)x.textContent=content;if(style)x.style.cssText=style;return x;};
      const pages:HTMLElement[]=[];
      let page:HTMLElement,body:HTMLElement;
      const newPage=()=>{page=el("div",undefined,"width:794px;height:1123px;box-sizing:border-box;padding:36px;background:#fff;position:relative;overflow:hidden;color:#17263b;font-family:Arial,sans-serif;");const head=el("div",undefined,"border-bottom:3px solid #0d7180;padding-bottom:14px;margin-bottom:18px;");head.append(el("div","HARSH APEX DIGITAL SOLUTIONS","font-weight:800;font-size:19px;color:#0d7180;letter-spacing:1px;"),el("div","BUSINESS FINANCIAL REPORT","font-size:23px;font-weight:800;margin-top:6px;"),el("div","Period: "+periodLabel+"  |  Generated: "+expenseToday+"  |  Currency: LKR","font-size:11px;color:#536174;"));page.append(head);body=el("div");page.append(body);page.append(el("div","Confidential • Harsh Apex Digital Solutions | Page "+(pages.length+1),"position:absolute;bottom:22px;left:36px;right:36px;border-top:1px solid #d5dee7;padding-top:8px;font-size:10px;color:#536174;"));root!.append(page);pages.push(page);};
      newPage();
      const fits=()=>body.getBoundingClientRect().bottom-page.getBoundingClientRect().top<1065;
      const block=(title:string,headers:string[],records:string[][])=>{
        const makeTable=()=>{const section=el("div",undefined,"margin:0 0 14px;");section.append(el("h3",title,"font-size:15px;margin:0 0 7px;color:#0d7180;font-weight:700;"));const table=el("table",undefined,"width:100%;border-collapse:collapse;table-layout:fixed;font-size:10.5px;");const thead=el("thead");const tr=el("tr");headers.forEach(h=>tr.append(el("th",h,"background:#e6eff3;text-align:left;padding:7px 5px;overflow-wrap:anywhere;color:#17394a;")));thead.append(tr);table.append(thead);const tbody=el("tbody");table.append(tbody);section.append(table);body.append(section);return {section,tbody};};
        let current=makeTable();if(!fits()){current.section.remove();newPage();current=makeTable();}
        const data=records.length?records:[["No records"]];
        data.forEach((values,index)=>{const row=el("tr");values.forEach(v=>row.append(el("td",v,"padding:6px 5px;border-bottom:1px solid #e0e6ed;vertical-align:top;white-space:pre-wrap;overflow-wrap:anywhere;background:"+(index%2?"#f5f8fa":"#fff")+";")));current.tbody.append(row);if(!fits()){row.remove();if(!current.tbody.children.length)current.section.remove();newPage();current=makeTable();current.tbody.append(row);if(!fits())throw Error("A report row is too large to fit on an A4 page.");}});
      };
      const moneyText=(n:number)=>new Intl.NumberFormat("en-LK",{minimumFractionDigits:2,maximumFractionDigits:2}).format(n);
      const summaryRows:string[][]=[];
      if(included("projects"))summaryRows.push(["Project / invoice total",moneyText(total)],["Recorded payments",moneyText(received)],["Outstanding",moneyText(due)],["Fully paid documents",String(paidBills.length)],["Partially paid documents",String(partialBills.length)],["Unpaid documents",String(unpaidBills.length)]);
      if(included("profit"))summaryRows.push(["Project value",moneyText(total)],["Recorded direct costs",moneyText(recordedCosts)+(complete?"":" (incomplete)")],["Estimated gross project profit",complete?moneyText(total-recordedCosts):"Unavailable"]);
      if(included("expenses"))summaryRows.push(["Operating expenses",moneyText(operatingExpenses)]);
      if(included("net"))summaryRows.push(["Project value",moneyText(total)],["Direct project costs",moneyText(recordedCosts)],["Operating expenses",moneyText(operatingExpenses)],["Estimated net profit",complete?moneyText(total-recordedCosts-operatingExpenses):"Unavailable"],["Estimated cash remaining",complete?moneyText(received-recordedCosts-operatingExpenses):"Unavailable"]);
      block("Financial summary",["Metric","Value (LKR / count)"],summaryRows);
      if(included("profit"))block("Gross profit by document",["Date / document","Customer","Full price","Direct cost","Estimated profit"],bills.map(d=>[d.date+"\n"+d.id,d.customer,moneyText(d.total),hasCost(d)?moneyText(d.snapshot.reportCost):"Not entered",hasCost(d)?moneyText(d.total-d.snapshot.reportCost):"Unavailable"]));
      if(included("projects")){
        block("Project & payment breakdown",["Date / document","Customer / project","Full price","Paid","Due","Payment status"],bills.map(d=>[d.date+"\n"+d.id,d.customer+"\n"+String(d.snapshot?.items?.[0]?.name||""),moneyText(d.total),moneyText(d.paid),moneyText(Math.max(0,d.total-d.paid)),d.total>0&&d.paid>=d.total?"Fully paid":d.paid>0?"Partial":"Unpaid"]));
        block("Fully paid documents",["Date","Customer / document","Full price","Received"],paidBills.map(d=>[d.date,d.customer+"\n"+d.id,moneyText(d.total),moneyText(d.paid)]));
        block("Customer balances",["Customer","Total","Paid","Due"],groups.map(g=>[g.name,moneyText(g.total),moneyText(g.paid),moneyText(g.due)]));
        block("Open quotations & separate receipts",["Record type","Count","Amount"],[["Open quotations",String(pipeline.length),moneyText(pipeline.reduce((a,d)=>a+d.total,0))],["Standalone receipts",String(receipts.length),moneyText(receipts.reduce((a,d)=>a+d.paid,0))]]);
      }
      if(included("expenses")){
        block("Expense category breakdown",["Category","Total (LKR)"],expenseCategories.map(([c,a])=>[c,moneyText(a)]));
        block("Expense history",["Date","Category","Reason / description","Amount (LKR)"],[...periodExpenses].sort((a,b)=>a.expense_date.localeCompare(b.expense_date)).map(e=>[e.expense_date,e.category,e.reason,moneyText(e.amount)]));
      }
      block("Report notes",["Basis and limitations"],[["Dates refer to document issue dates and expense dates. Recorded payments are cumulative amounts against selected documents, not a dated cash ledger. Fully paid does not establish project completion. Separate invoices for the same project may overlap; standalone receipts and open quotes are excluded from project totals. Net profit is an estimate before tax and requires all direct costs."]]);
      const filename="harsh-apex-"+selectedSections.join("-")+"-"+periodLabel.replace(/[^0-9a-z-]+/gi,"-");
      const images:string[]=[];
      for(const sheet of pages){const canvas=await html2canvas(sheet,{scale:1.5,backgroundColor:"#ffffff",logging:false,useCORS:true});images.push(canvas.toDataURL("image/png"));canvas.width=0;canvas.height=0;}
      setPreview({pages:images,filename,label:periodLabel+" · "+sections.filter(([id])=>included(id)).map(([,label])=>label).join(" / ")});setPreviewPage(0);setPreviewMode("pdf");
    }catch(e){setExportError(e instanceof Error?e.message:"Report preview failed");}finally{root?.remove();setExportBusy(false);}
  };
  const downloadPreview=async(format:"pdf"|"png"|"print")=>{
    if(!preview||downloadBusy)return;
    const win=format==="print"?window.open("","_blank"):null;
    if(format==="print"&&!win){setExportError("Pop-up blocked. Download the PDF instead.");return;}
    setDownloadBusy(true);setExportError("");
    try{
      if(format==="png"){
        const images=await Promise.all(preview.pages.map(src=>new Promise<HTMLImageElement>((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(Error("Cannot load report preview"));img.src=src;})));
        const width=images[0].width,height=images.reduce((sum,img)=>sum+img.height,0);
        const scale=Math.min(1,16000/height,Math.sqrt(12000000/(width*height)));
        if(scale<0.3)throw Error("Report is too long for a readable single PNG. Select a shorter date range or fewer sections; PDF can contain all pages.");
        const canvas=document.createElement("canvas");canvas.width=Math.floor(width*scale);canvas.height=Math.ceil(height*scale);const ctx=canvas.getContext("2d");if(!ctx)throw Error("Image export unavailable");ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);let y=0;for(const img of images){ctx.drawImage(img,0,Math.round(y*scale),canvas.width,Math.round(img.height*scale));y+=img.height;}
        const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error("PNG export unavailable")),"image/png"));const url=URL.createObjectURL(blob);const link=document.createElement("a");link.href=url;link.download=preview.filename+".png";link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
      }else{
        const {jsPDF}=await import("jspdf");const pdf=new jsPDF({orientation:"portrait",unit:"mm",format:"a4",compress:true});preview.pages.forEach((src,i)=>{if(i)pdf.addPage();pdf.addImage(src,"PNG",0,0,210,297,undefined,"FAST");});if(format==="pdf")pdf.save(preview.filename+".pdf");else if(win)win.location.href=pdf.output("bloburl").toString();
      }
    }catch(e){win?.close();setExportError(e instanceof Error?e.message:"Download failed");}finally{setDownloadBusy(false);}
  };
  const exportCsv=()=>{const cell=(v:unknown)=>{let t=String(v??"");if(/^[=+@\-\t\r\n]/.test(t))t="'"+t;return '"'+t.replace(/"/g,'""')+'"';};const csv=[["Document","Customer","Date","Type","Total LKR","Paid LKR","Due LKR","Cost LKR","Estimated profit LKR"],...rows.map(d=>[d.id,d.customer,d.date,d.type,d.total,d.paid,Math.max(0,d.total-d.paid),hasCost(d)?d.snapshot.reportCost:"",hasCost(d)?d.total-d.snapshot.reportCost:""]),[],["Expense date","Category","Reason","Amount LKR"],...periodExpenses.map(e=>[e.expense_date,e.category,e.reason,e.amount]),[],["Operating expenses",expenseReady?operatingExpenses:"Unavailable"],["Estimated net profit",expenseReady&&complete?total-recordedCosts-operatingExpenses:"Unavailable"],["Estimated cash remaining",expenseReady&&complete?received-recordedCosts-operatingExpenses:"Unavailable"]].map(row=>row.map(cell).join(",")).join("\r\n");const url=URL.createObjectURL(new Blob(["\uFEFF",csv],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=url;a.download="harsh-apex-reports-"+periodLabel.replace(/[^0-9a-z-]+/gi,"-")+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
  return <section className="page">
    <div className="welcome report-hero"><div><span className="eyebrow">FINANCIAL INTELLIGENCE</span><h2>{reportTab==="overview"?"Reports Center":activeReport?.label||"Reports"}</h2><p>{reportTab==="overview"?"Choose one report at a time for a clear, focused view.":activeReport?.description}</p></div><button onClick={()=>openTab(reportTab==="overview"?"exports":"overview")}><LayoutDashboard size={18}/>{reportTab==="overview"?"Export a report":"All reports"}</button></div>
    {reportTab==="overview"?<div className="report-page-grid" aria-label="Available reports">{reportPages.map(({id,label,description,icon:Icon,tone})=><button key={id} className="report-page-card" onClick={()=>openTab(id)}><span className={"report-page-icon "+tone}><Icon size={22}/></span><span><strong>{label}</strong><small>{description}</small></span><ChevronDown className="report-page-arrow" size={18}/></button>)}</div>:<div className="panel report-page-heading"><button className="secondary" onClick={()=>openTab("overview")}><LayoutDashboard size={16}/>Reports home</button><div><span className="eyebrow">OPEN REPORT</span><h3>{activeReport?.label}</h3><p>{activeReport?.description}</p></div><label>Switch report<select aria-label="Switch report" value={reportTab} onChange={e=>openTab(e.target.value)}>{reportPages.map(page=><option key={page.id} value={page.id}>{page.label}</option>)}</select></label></div>}
    {reportTab!=="savings"&&reportTab!=="loans"&&<div className="panel report-period"><div><span className="eyebrow">REPORT PERIOD</span><strong>{periodLabel}</strong></div><label>Month<input aria-label="Report month" type="month" value={month} onChange={e=>{setMonth(e.target.value);setRangeMode(false);}}/></label><button className="secondary" onClick={()=>{setMonth("");setRangeMode(false);}}>All time</button><button className="secondary" onClick={()=>{setMonth(expenseToday.slice(0,7));setRangeMode(false);}}>This month</button><button className="secondary" onClick={()=>{setFrom(expenseToday.slice(0,7)+"-01");setTo(expenseToday);setRangeMode(true);}}>Custom range</button>{rangeMode&&<><label>From<input aria-label="From date" type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>To<input aria-label="To date" type="date" value={to} onChange={e=>setTo(e.target.value)}/></label></>}{!rangeValid&&<p role="alert">Select a valid date range.</p>}</div>}
    {reportTab==="exports"&&<div className="panel"><PanelTitle title="Report builder & preview" sub={"Selected period: "+periodLabel}/><div className="report-builder-actions">{sections.map(([id,label])=><label key={id}><input type="checkbox" checked={included(id)} onChange={e=>setSelectedSections(old=>e.target.checked?[...old,id]:old.filter(x=>x!==id))}/>{label}</label>)}<button className="secondary" onClick={()=>setSelectedSections(sections.map(([id])=>id))}>Select all</button><button className="secondary" onClick={()=>{setSelectedSections([]);setPreview(null);setExportError("");}}>Clear</button><button className="secondary" onClick={exportCsv} disabled={!rangeValid||!expenseReady}><Download size={16}/>Export CSV</button><button className="primary" disabled={!rangeValid||!expenseReady||exportBusy||!selectedSections.length} onClick={()=>void exportReport()}><FileText size={16}/>{exportBusy?"Preparing preview…":"Generate preview"}</button></div>{exportError&&<p role="alert">{exportError}</p>}
    {preview&&<div style={{marginTop:18,border:"1px solid #d5dee7",borderRadius:12,padding:12}}><div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap",justifyContent:"space-between"}}><div><h3>Report preview</h3><small>{preview.label} · {preview.pages.length} A4 pages · Generated snapshot</small></div><button className="secondary" onClick={()=>setPreview(null)}><X size={16}/>Close</button></div><p style={{fontSize:12}}>Preview is a snapshot. Generate again after changing dates, sections or records.</p><div style={{display:"flex",gap:8,flexWrap:"wrap",margin:"12px 0"}}><button className={previewMode==="pdf"?"primary":"secondary"} onClick={()=>setPreviewMode("pdf")}>PDF pages</button><button className={previewMode==="png"?"primary":"secondary"} onClick={()=>setPreviewMode("png")}>Combined PNG</button></div><div style={{background:"#e9eef3",padding:12,borderRadius:8,maxHeight:"65vh",overflow:"auto"}}>{previewMode==="pdf"?<><img src={preview.pages[previewPage]} alt={"Report page "+(previewPage+1)} style={{width:"100%",maxWidth:794,display:"block",margin:"auto",height:"auto",background:"#fff"}}/></>:<div style={{maxWidth:794,margin:"auto"}}>{preview.pages.map((src,i)=><img key={i} src={src} alt={"Combined report section page "+(i+1)} style={{width:"100%",display:"block",height:"auto"}}/>)}</div>}</div>{previewMode==="pdf"&&<div style={{display:"flex",justifyContent:"center",alignItems:"center",gap:12,marginTop:10}}><button className="secondary" disabled={previewPage===0} onClick={()=>setPreviewPage(p=>p-1)}>Previous</button><span>Page {previewPage+1} / {preview.pages.length}</span><button className="secondary" disabled={previewPage>=preview.pages.length-1} onClick={()=>setPreviewPage(p=>p+1)}>Next</button></div>}<div style={{display:"flex",flexWrap:"wrap",gap:8,marginTop:14}}><button className="primary" disabled={downloadBusy} onClick={()=>void downloadPreview("pdf")}><Download size={16}/>Download PDF (all selected)</button><button className="secondary" disabled={downloadBusy} onClick={()=>void downloadPreview("png")}><Download size={16}/>Download one PNG</button><button className="secondary" disabled={downloadBusy} onClick={()=>void downloadPreview("print")}><Printer size={16}/>Print PDF</button></div><small>PDF contains all selected A4 pages. PNG combines the same pages into one image; very long reports require a shorter range for readable output.</small></div>}</div>}
    {show("expenses")&&<div className="panel"><PanelTitle title="Monthly expense history" sub="Select any month to view its full expense and financial records"/><div style={{overflowX:"auto"}}><table style={{width:"100%",minWidth:400,textAlign:"left"}}><thead><tr><th>Month</th><th>Entries</th><th>Total expenses</th><th>View</th></tr></thead><tbody>{history.map(([m,v])=><tr key={m}><td>{m}</td><td>{v.count}</td><td>{fmt(v.amount)}</td><td><button className="secondary" onClick={()=>{setMonth(m);setRangeMode(false);setExpenseDayOnly(false);}}>View month</button></td></tr>)}{!history.length&&<tr><td colSpan={4}>{expenseReady?"No expense history":"Loading expenses"}</td></tr>}</tbody></table></div></div>}
    {(reportTab==="overview"||sections.some(([id])=>id===reportTab))&&<div className="stats">
      {showSummary("projects")&&<button type="button" aria-label="View Project value report" onClick={()=>openTab("projects")} style={{background:"none",border:0,padding:0,textAlign:"left",cursor:"pointer",width:"100%"}}><Stat icon={CircleDollarSign} label="Project value" value={fmt(total)} hint={periodLabel+" · confirmed documents"} tone="blue"/></button>}
      {showSummary("projects")&&<button type="button" aria-label="View Recorded payments report" onClick={()=>openTab("projects")} style={{background:"none",border:0,padding:0,textAlign:"left",cursor:"pointer",width:"100%"}}><Stat icon={WalletCards} label="Recorded payments" value={fmt(received)} hint={periodLabel+" · confirmed documents"} tone="green"/></button>}
      {showSummary("projects")&&<button type="button" aria-label="View Outstanding report" onClick={()=>openTab("projects")} style={{background:"none",border:0,padding:0,textAlign:"left",cursor:"pointer",width:"100%"}}><Stat icon={Clock3} label="Outstanding" value={fmt(due)} hint={periodLabel+" · pending collection"} tone="amber"/></button>}
      {showSummary("profit")&&<button type="button" aria-label="View Recorded direct costs report" onClick={()=>openTab("profit")} style={{background:"none",border:0,padding:0,textAlign:"left",cursor:"pointer",width:"100%"}}><Stat icon={ReceiptText} label="Recorded direct costs" value={fmt(recordedCosts)} hint={bills.filter(hasCost).length+" / "+bills.length+" costs entered"} tone="purple"/></button>}
      {showSummary("profit")&&<button type="button" aria-label="View Estimated project profit report" onClick={()=>openTab("profit")} style={{background:"none",border:0,padding:0,textAlign:"left",cursor:"pointer",width:"100%"}}><Stat icon={BarChart3} label="Estimated project profit" value={complete?fmt(total-recordedCosts):"Not available"} hint={complete?"Project value − direct costs":"Enter all project costs first"} tone="cyan"/></button>}
      {showSummary("expenses")&&<button type="button" aria-label="View Today’s expenses report" onClick={()=>openTab("expenses")} style={{background:"none",border:0,padding:0,textAlign:"left",cursor:"pointer",width:"100%"}}><Stat icon={ReceiptText} label="Today’s expenses" value={expenseReady?fmt(todayExpenseTotal):"Unavailable"} hint={expenseToday+" · Sri Lanka time"} tone="amber"/></button>}
      {showSummary("expenses")&&<button type="button" aria-label="View Operating expenses report" onClick={()=>openTab("expenses")} style={{background:"none",border:0,padding:0,textAlign:"left",cursor:"pointer",width:"100%"}}><Stat icon={ReceiptText} label="Operating expenses" value={expenseReady?fmt(operatingExpenses):"Unavailable"} hint="Saved business expenses in period" tone="amber"/></button>}
      {showSummary("net")&&<button type="button" aria-label="View Estimated net profit report" onClick={()=>openTab("net")} style={{background:"none",border:0,padding:0,textAlign:"left",cursor:"pointer",width:"100%"}}><Stat icon={BarChart3} label="Estimated net profit" value={expenseReady&&complete?fmt(total-recordedCosts-operatingExpenses):"Unavailable"} hint="Project value − direct costs − expenses" tone="green"/></button>}
      {showSummary("net")&&<button type="button" aria-label="View Estimated cash remaining report" onClick={()=>openTab("net")} style={{background:"none",border:0,padding:0,textAlign:"left",cursor:"pointer",width:"100%"}}><Stat icon={WalletCards} label="Estimated cash remaining" value={expenseReady&&complete?fmt(received-recordedCosts-operatingExpenses):"Unavailable"} hint="Recorded collections − all recorded costs" tone="cyan"/></button>}
    </div>}
    {show("loans")&&<BusinessLoansPanel key={userId} userId={userId}/>}
    {show("savings")&&<CashSavingsPanel key={userId} userId={userId} received={financialTotals(docs).received} costs={financialTotals(docs).bills.reduce((sum,d)=>sum+(hasCost(d)?d.snapshot.reportCost:0),0)} expenses={expenses.reduce((sum,e)=>sum+e.amount,0)} expenseReady={expenseReady} complete={financialTotals(docs).bills.every(hasCost)}/>}
    {(show("projects")||show("net"))&&<div className="panel"><h3>Collection progress</h3><p style={{margin:"8px 0"}}>{total>0?Math.round(received/total*100):0}% collected · {fmt(due)} outstanding</p><div role="progressbar" aria-label="Collection progress" aria-valuenow={total>0?Math.min(100,Math.round(received/total*100)):0} aria-valuemin={0} aria-valuemax={100} style={{height:12,background:"#e5eaf0",borderRadius:12,overflow:"hidden"}}><div style={{height:"100%",width:(total>0?Math.min(100,received/total*100):0)+"%",background:"#14945b",borderRadius:12}}/></div><p style={{marginTop:12,fontSize:12,color:"var(--muted)"}}>Month filters document issue dates, not individual payment dates. Standalone receipts and open quotes are shown separately to reduce double counting. Separate invoice numbers for the same project may still overlap. Net profit subtracts recorded operating expenses and direct costs. Cash remaining is an estimate, not a bank balance. Record each cost only once; tax and unrecorded costs are not included.</p></div>}
    {show("expenses")&&<div className="panel"><PanelTitle title="Business expenses" sub="Record overheads, subscriptions, travel and other business spending. Do not repeat direct project costs here."/>
      {expenseError&&<p role="alert" style={{color:"#b91c1c"}}>{expenseError} <button className="secondary" onClick={()=>void loadExpenses()}>Reload</button></p>}
      <form onSubmit={e=>{e.preventDefault();void saveExpense();}} style={{display:"grid",gap:12}}>
        <div className="field-grid"><Field label="Expense date"><input type="date" required value={expenseDraft.expense_date} onChange={e=>setExpenseDraft(d=>({...d,expense_date:e.target.value}))}/></Field><Field label="Expense amount (LKR)"><input type="number" min="0.01" max="999999999999.99" step="0.01" required value={expenseDraft.amount} onChange={e=>setExpenseDraft(d=>({...d,amount:e.target.value}))}/></Field>
        <Field label="Category"><select aria-label="Expense category" value={availableExpenseCategories.includes(expenseDraft.category)?expenseDraft.category:"__custom"} onChange={e=>setExpenseDraft(d=>({...d,category:e.target.value==="__custom"?"":e.target.value}))}>{availableExpenseCategories.map(c=><option key={c} value={c}>{c}</option>)}<option value="__custom">+ Custom category</option></select>{!availableExpenseCategories.includes(expenseDraft.category)&&<input aria-label="Custom expense category" required maxLength={80} placeholder="Enter custom category" value={expenseDraft.category} onChange={e=>setExpenseDraft(d=>({...d,category:e.target.value}))}/>}</Field>
        <Field label="Reason / description"><textarea required maxLength={500} placeholder="e.g. Monthly software subscription" value={expenseDraft.reason} onChange={e=>setExpenseDraft(d=>({...d,reason:e.target.value}))}/></Field></div>
        <div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button type="submit" className="primary" disabled={expenseBusy||!expenseReady}><Save size={17}/>{expenseBusy?"Saving…":expenseEdit?"Update expense":"Save expense"}</button>{expenseEdit&&<button type="button" className="secondary" onClick={()=>{setExpenseEdit("");setExpenseDraft(freshExpense());}}>Cancel edit</button>}</div>
      </form>
      <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap",marginTop:20}}><button type="button" className={expenseDayOnly?"primary":"secondary"} onClick={()=>setExpenseDayOnly(true)}>Today’s expenses</button><button type="button" className={!expenseDayOnly?"primary":"secondary"} onClick={()=>setExpenseDayOnly(false)}>Selected report period</button><strong>{expenseReady?fmt(displayedExpenses.reduce((sum,e)=>sum+e.amount,0)):"Unavailable"}</strong></div>
      <div style={{marginTop:12,overflowX:"auto"}}><table style={{width:"100%",minWidth:600,textAlign:"left"}}><thead><tr><th>Date</th><th>Category</th><th>Reason</th><th>Amount</th><th>Actions</th></tr></thead><tbody>{displayedExpenses.map(e=><tr key={e.id}><td>{e.expense_date}</td><td>{e.category}</td><td style={{whiteSpace:"normal",overflowWrap:"anywhere"}}>{e.reason}</td><td>{fmt(e.amount)}</td><td><div style={{display:"flex",gap:6}}><button className="secondary" disabled={expenseBusy} onClick={()=>{setExpenseEdit(e.id);setExpenseDraft({expense_date:e.expense_date,category:e.category,reason:e.reason,amount:String(e.amount)});}}>Edit</button><button className="secondary" disabled={expenseBusy} aria-label="Delete expense" onClick={()=>void deleteExpense(e.id)}><Trash2 size={15}/></button></div></td></tr>)}{!displayedExpenses.length&&<tr><td colSpan={5}>{expenseReady?"No expenses for this period.":"Expenses unavailable or loading."}</td></tr>}</tbody></table></div>
      <div style={{marginTop:16}}><h3>Expense breakdown</h3>{expenseCategories.map(([category,amount])=><div key={category} style={{marginTop:10}}><div style={{display:"flex",justifyContent:"space-between",gap:8}}><span>{category}</span><strong>{fmt(amount)}</strong></div><div style={{height:7,background:"#e5eaf0",borderRadius:8,overflow:"hidden",marginTop:4}}><div style={{height:"100%",width:(operatingExpenses>0?amount/operatingExpenses*100:0)+"%",background:"#d97706"}}/></div></div>)}<p style={{marginTop:12}}><strong>Total operating expenses: {expenseReady?fmt(operatingExpenses):"Unavailable"}</strong></p></div>
    </div>}
    {show("projects")&&<div className="panel"><PanelTitle title="Customer balances" sub="Customer-wise project value, paid amount and balance"/><div style={{overflowX:"auto"}}><table style={{width:"100%",minWidth:560,textAlign:"left"}}><thead><tr><th>Customer</th><th>Total</th><th>Paid</th><th>Due</th></tr></thead><tbody>{groups.map((g,i)=><tr key={i}><td>{g.name}</td><td>{fmt(g.total)}</td><td>{fmt(g.paid)}</td><td>{fmt(g.due)}</td></tr>)}{!groups.length&&<tr><td colSpan={4}>No records for this period.</td></tr>}</tbody></table></div></div>}
    {(show("projects")||show("profit"))&&<div className="panel"><PanelTitle title="Document breakdown" sub="Search, filter and record direct project costs"/><div style={{display:"flex",flexWrap:"wrap",gap:10,marginBottom:14}}><div className="search"><Search size={17}/><input aria-label="Search reports" placeholder="Customer or invoice" value={query} onChange={e=>setQuery(e.target.value)}/></div><select aria-label="Payment filter" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All payments</option><option value="paid">Fully paid</option><option value="partial">Partially paid</option><option value="unpaid">Unpaid</option></select></div><div style={{overflowX:"auto"}}><table style={{width:"100%",minWidth:850,textAlign:"left"}}><thead><tr><th>Document / customer</th><th>Total</th><th>Paid</th><th>Due</th><th>Direct cost (LKR)</th><th>Est. profit</th></tr></thead><tbody>{rows.map(d=><tr key={d.id}><td><strong>{d.customer}</strong><br/><small>{d.id} · {d.date}</small></td><td>{fmt(d.total)}</td><td>{fmt(d.paid)}</td><td>{fmt(Math.max(0,d.total-d.paid))}</td><td><div style={{display:"flex",gap:6}}><input aria-label={"Direct cost for "+d.id} type="number" min="0" step="0.01" style={{width:110}} placeholder="Not entered" value={costs[d.id]??(hasCost(d)?String(d.snapshot.reportCost):"")} onChange={e=>setCosts(c=>({...c,[d.id]:e.target.value}))}/><button className="secondary" disabled={!!savingCost||costs[d.id]===undefined||costs[d.id].trim()===""||!Number.isFinite(Number(costs[d.id]))||Number(costs[d.id])<0} onClick={async()=>{setSavingCost(d.id);try{if(await onCost(d,Number(costs[d.id])))setCosts(c=>{const next={...c};delete next[d.id];return next;});}finally{setSavingCost("");}}}>{savingCost===d.id?"Saving…":"Save"}</button></div></td><td>{hasCost(d)?fmt(d.total-d.snapshot.reportCost):"—"}</td></tr>)}{!rows.length&&<tr><td colSpan={6}>No matching documents.</td></tr>}</tbody></table></div></div>}
    {show("projects")&&<div className="grid-two"><div className="panel"><PanelTitle title="Open quotations" sub="Not counted as confirmed revenue"/><h2>{fmt(pipeline.reduce((a,d)=>a+d.total,0))}</h2><p>{pipeline.length} quotations</p></div><div className="panel"><PanelTitle title="Standalone payment receipts" sub="Excluded from invoice totals to avoid possible duplication"/><h2>{fmt(receipts.reduce((a,d)=>a+d.paid,0))}</h2><p>{receipts.length} receipts</p></div></div>}
  </section>;
}


type SavingsEntry={id:string;transaction_date:string;kind:"deposit"|"withdrawal";source:"business"|"existing";amount:number;account:string;notes:string};
type SavingsTarget={month:string;amount:number};
function CashSavingsPanel({userId,received,costs,expenses,expenseReady,complete}:{userId:string;received:number;costs:number;expenses:number;expenseReady:boolean;complete:boolean}){
  const day=new Date(Date.now()+5.5*3600000).toISOString().slice(0,10);
  const [entries,setEntries]=useState<SavingsEntry[]>([]);
  const [targets,setTargets]=useState<SavingsTarget[]>([]);
  const [month,setMonth]=useState(day.slice(0,7));
  const [targetDraft,setTargetDraft]=useState("");
  const [kind,setKind]=useState<"deposit"|"withdrawal">("deposit");
  const [source,setSource]=useState<"business"|"existing">("existing");
  const [amount,setAmount]=useState("");
  const [date,setDate]=useState(day);
  const [account,setAccount]=useState("Savings");
  const [notes,setNotes]=useState("");
  const [ready,setReady]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");
  const lock=useRef(false);
  const fmt=(n:number)=>"LKR "+new Intl.NumberFormat("en-LK",{maximumFractionDigits:2}).format(n);
  const signed=(e:SavingsEntry)=>e.kind==="deposit"?e.amount:-e.amount;
  const round=(n:number)=>Math.round(n*100)/100;
  const load=async()=>{
    setReady(false);setError("");
    try{
      const all:SavingsEntry[]=[];
      for(let offset=0;;offset+=500){
        const {data,error}=await supabase.from("savings_transactions").select("id,transaction_date,kind,source,amount,account,notes").eq("user_id",userId).order("transaction_date",{ascending:false}).order("id").range(offset,offset+499);
        if(error)throw error;
        all.push(...(data||[]).map(e=>({...e,amount:Number(e.amount)})));
        if(!data||data.length<500)break;
      }
      const {data,error}=await supabase.from("savings_targets").select("month,amount").eq("user_id",userId);
      if(error)throw error;
      setEntries(all);setTargets((data||[]).map(e=>({...e,amount:Number(e.amount)})));setReady(true);
    }catch{setError("Savings could not load. Retry before recording a transfer.");}
  };
  useEffect(()=>{void load();},[userId]);
  const target=targets.find(t=>t.month===month+"-01")?.amount??0;
  useEffect(()=>{setTargetDraft(String(target));},[month,target]);
  const balance=round(entries.reduce((sum,e)=>sum+signed(e),0));
  const accountBalances=Array.from(entries.reduce((m,e)=>m.set(e.account,round((m.get(e.account)||0)+signed(e))),new Map<string,number>()).entries()).sort((a,b)=>a[0].localeCompare(b[0]));
  const businessBalance=round(entries.filter(e=>e.source==="business").reduce((sum,e)=>sum+signed(e),0));
  const existingBalance=round(entries.filter(e=>e.source==="existing").reduce((sum,e)=>sum+signed(e),0));
  const selected=entries.filter(e=>e.transaction_date.startsWith(month));
  const deposits=round(selected.filter(e=>e.kind==="deposit").reduce((sum,e)=>sum+e.amount,0));
  const withdrawals=round(selected.filter(e=>e.kind==="withdrawal").reduce((sum,e)=>sum+e.amount,0));
  const net=round(deposits-withdrawals);
  const estimated=round(received-costs-expenses);
  const available=round(estimated-businessBalance);
  const canCalculate=ready&&expenseReady;
  const pct=target>0?Math.max(0,Math.min(100,net/target*100)):0;
  const submit=async()=>{
    if(lock.current||!ready||(source==="business"&&!expenseReady))return;
    const n=round(Number(amount)),name=account.trim();
    setError("");setMessage("");
    if(!Number.isFinite(n)||n<=0||n>999999999999.99||!name||!date||date>day){setError("Enter a valid amount, account and date (not in the future).");return;}
    if(kind==="deposit"&&source==="business"&&n>available&&!window.confirm("This exceeds estimated business cash. Record anyway? Your estimated available cash may become negative. For previously saved money, choose Existing / opening savings instead."))return;
    if(kind==="withdrawal"&&n>round(entries.filter(e=>e.account===name&&e.source===source).reduce((sum,e)=>sum+signed(e),0))){setError("Withdrawal exceeds the recorded savings in this account.");return;}
    lock.current=true;setBusy(true);
    try{
      const {error}=await supabase.from("savings_transactions").insert({user_id:userId,transaction_date:date,kind,source,amount:n,account:name,notes:notes.trim()});
      if(error)throw error;
      setAmount("");setNotes("");setMessage("Savings transfer recorded. No money was moved by the app.");await load();
    }catch{setError("Transfer could not be saved. Refresh and check your history before retrying.");}finally{lock.current=false;setBusy(false);}
  };
  const saveTarget=async()=>{
    if(lock.current||!ready)return;
    const n=round(Number(targetDraft));setError("");setMessage("");
    if(!month||targetDraft.trim()===""||!Number.isFinite(n)||n<0||n>999999999999.99){setError("Enter a valid monthly target.");return;}
    lock.current=true;setBusy(true);
    try{
      const {error}=await supabase.from("savings_targets").upsert({user_id:userId,month:month+"-01",amount:n},{onConflict:"user_id,month"});
      if(error)throw error;
      setMessage("Monthly target saved.");await load();
    }catch{setError("Could not save monthly target.");}finally{lock.current=false;setBusy(false);}
  };
  const exportSavings=()=>{
    const cell=(v:unknown)=>{let t=String(v??"");if(/^[=+@\-\t\r\n]/.test(t))t="'"+t;return '"'+t.replace(/"/g,'""')+'"';};
    const csv=[["Date","Type","Source","Amount LKR","Account","Notes"],...selected.map(e=>[e.transaction_date,e.kind,e.source,e.amount,e.account,e.notes]),[],["Monthly target",target],["Net savings this month (all sources)",net]].map(row=>row.map(cell).join(",")).join("\r\n");
    const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=url;a.download="Harsh-Apex-Savings-"+month+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };

  const breakdown=[{label:"Project costs",value:costs,color:"#d97706"},{label:"Business expenses",value:expenses,color:"#dc2626"},{label:"Business savings set aside",value:businessBalance,color:"#7c3aed"},{label:"Available cash",value:available,color:"#16945b"}];
  return <section className="panel cash-savings-panel" aria-labelledby="cash-savings-heading">
    <style>{`
      .cash-savings-panel{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;width:100%;max-width:100%;min-width:0;box-sizing:border-box;padding:20px}
      .cash-savings-panel *{box-sizing:border-box;min-width:0}
      .cash-savings-panel h3,.cash-savings-panel p{margin:0}
      .cash-savings-panel h3{font-size:16px;line-height:1.35;overflow-wrap:anywhere}
      .cash-savings-panel .cs-heading{font-size:clamp(19px,3.5vw,25px);margin:6px 0}
      .cash-savings-panel .cs-muted{font-size:12px;line-height:1.55;color:var(--muted,#6f7d92);overflow-wrap:anywhere}
      .cash-savings-panel .cs-hero{background:linear-gradient(130deg,#102d51,#155c64);color:#fff;border-radius:14px;padding:18px;display:grid;gap:8px}
      .cash-savings-panel .cs-hero span{font-size:12px;color:#d6f0ed;display:flex;align-items:center;gap:8px}
      .cash-savings-panel .cs-hero strong{font-size:clamp(23px,5vw,34px);line-height:1.25;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
      .cash-savings-panel .cs-hero small{font-size:12px;color:#d6f0ed;line-height:1.5}
      .cash-savings-panel .cs-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
      .cash-savings-panel .cs-metric{border:1px solid var(--line,#e3e9f1);border-radius:12px;padding:12px;display:grid;gap:5px;align-content:start}
      .cash-savings-panel .cs-metric svg{width:19px;height:19px}
      .cash-savings-panel .cs-metric strong{font-size:clamp(15px,3.5vw,21px);font-variant-numeric:tabular-nums;overflow-wrap:anywhere;line-height:1.3}
      .cash-savings-panel .cs-metric span{font-size:12px;line-height:1.4;color:var(--muted,#6f7d92)}
      .cash-savings-panel .cs-section{border:1px solid var(--line,#e3e9f1);border-radius:12px;padding:14px;display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
      .cash-savings-panel .cs-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,auto);align-items:start;gap:10px;font-size:13px;line-height:1.5}
      .cash-savings-panel .cs-row span{overflow-wrap:anywhere}
      .cash-savings-panel .cs-row strong{text-align:right;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
      .cash-savings-panel .cs-dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:7px}
      .cash-savings-panel .cs-total{padding-top:11px;border-top:1px solid var(--line,#e3e9f1);font-weight:700}
      .cash-savings-panel .cs-bar{display:flex;height:10px;border-radius:10px;overflow:hidden;background:#e5eaf0;width:100%}
      .cash-savings-panel .cs-bar>div{height:100%;flex-shrink:0}
      .cash-savings-panel .cs-note{background:#f8fafc;color:#52647c;border:1px solid #e3e9f1;border-radius:9px;padding:10px;font-size:12px;line-height:1.55;overflow-wrap:anywhere}
      .cash-savings-panel .cs-warning{background:#fff8eb;color:#854d0e;border-color:#f1dfbc}
      .cash-savings-panel .cs-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
      .cash-savings-panel .cs-fields .field{min-width:0;margin:0;grid-template-columns:minmax(0,1fr)}
      .cash-savings-panel .cs-fields .field>span{font-size:11px;letter-spacing:0;text-transform:none;line-height:1.4}
      .cash-savings-panel .cs-fields input,.cash-savings-panel .cs-fields select,.cash-savings-panel .cs-fields textarea{display:block;width:100%;max-width:100%;min-width:0;min-height:44px;font-size:16px;padding:10px}
      .cash-savings-panel .cs-fields input[type="month"],.cash-savings-panel .cs-fields input[type="date"]{width:100%;max-width:100%;min-width:0;appearance:none;-webkit-appearance:none}.cash-savings-panel .cs-fields input::-webkit-date-and-time-value{text-align:left;min-width:0}
      .cash-savings-panel .cs-wide{grid-column:1/-1}
      .cash-savings-panel .cs-action{width:100%;min-height:44px;white-space:normal;font-size:13px;line-height:1.4}
      .cash-savings-panel .cs-action:disabled{opacity:.55;cursor:not-allowed}
      .cash-savings-panel .cs-progress-label{display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px;font-size:13px}
      .cash-savings-panel .cs-history-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
      .cash-savings-panel .cs-history-head button{min-height:40px}
      .cash-savings-panel .cs-entry{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,auto);gap:6px 10px;border-bottom:1px solid var(--line,#e3e9f1);padding:11px 0;align-items:start}
      .cash-savings-panel .cs-entry:last-child{border-bottom:0}
      .cash-savings-panel .cs-entry strong,.cash-savings-panel .cs-entry span,.cash-savings-panel .cs-entry small{overflow-wrap:anywhere}
      .cash-savings-panel .cs-entry strong:last-of-type{text-align:right;font-size:14px;font-variant-numeric:tabular-nums}
      .cash-savings-panel .cs-entry small{grid-column:1/-1;color:var(--muted,#6f7d92);font-size:12px}
      @media(max-width:600px){.cash-savings-panel{padding:12px;gap:12px}.cash-savings-panel .cs-section{padding:12px}.cash-savings-panel .cs-hero{padding:15px}.cash-savings-panel .cs-fields{grid-template-columns:minmax(0,1fr)}.cash-savings-panel .cs-metric{padding:10px}.cash-savings-panel .cs-row{font-size:12px;gap:7px}}
      @media(max-width:340px){.cash-savings-panel .cs-grid{grid-template-columns:minmax(0,1fr)}.cash-savings-panel .cs-row{grid-template-columns:minmax(0,1fr)}.cash-savings-panel .cs-row strong{text-align:left}}
    `}</style>
    <header><span className="eyebrow">MONEY MANAGEMENT</span><h3 id="cash-savings-heading" className="cs-heading">Cash &amp; Savings</h3><p className="cs-muted">See where your money goes and how much you have saved. All-time recorded cash.</p></header>
    <div className="cs-hero">
      <span><WalletCards size={18}/> Estimated available cash</span>
      <strong>{canCalculate?fmt(available):"Unavailable"}</strong>
      <small>Money left after project costs, business expenses and savings from business cash.</small>
    </div>
    <div className="cs-grid">
      <div className="cs-metric"><WalletCards color="#0875db"/><span>Payments received</span><strong>{fmt(received)}</strong></div>
      <div className="cs-metric"><CircleDollarSign color="#8156d6"/><span>Total savings</span><strong>{ready?fmt(balance):"Unavailable"}</strong></div><div className="cs-metric"><CircleDollarSign color="#16804b"/><span>Existing / opening savings</span><strong>{ready?fmt(existingBalance):"Unavailable"}</strong></div><div className="cs-metric"><WalletCards color="#8156d6"/><span>Business savings</span><strong>{ready?fmt(businessBalance):"Unavailable"}</strong></div>
    </div>
    <section className="cs-section" aria-label="Cash breakdown">
      <h3>Where your money goes</h3>
      <div className="cs-row"><span>Total payments received</span><strong>{fmt(received)}</strong></div>
      {breakdown.map((x,i)=><div key={x.label} className={"cs-row"+(i===3?" cs-total":"")}><span><i className="cs-dot" aria-hidden="true" style={{background:x.color}}/>{x.label}</span><strong>{(i===0||i===1?i===0||expenseReady:canCalculate)?(i<3&&x.value>0?"− ":"")+fmt(x.value):"Unavailable"}</strong></div>)}
      {canCalculate&&received>0&&available>=0&&breakdown.every(x=>x.value>=0)&&<div className="cs-bar" aria-label="Cash allocation">{breakdown.map(x=><div key={x.label} style={{width:Math.max(0,x.value)/received*100+"%",background:x.color}}/>)}</div>}
      {!complete&&<p className="cs-note cs-warning">Some project costs are missing. Your available cash may be lower than shown.</p>}
      {canCalculate&&available<0&&<p role="alert" className="cs-note cs-warning">Cash shortfall: {fmt(-available)}. Review your records.</p>}
      <p className="cs-muted">Based on recorded payments, not your actual bank balance. Savings do not reduce profit. Existing / opening savings are tracked separately from recorded business cash. Overlapping documents, taxes and unrecorded costs may affect the estimate.</p>
    </section>
    <section className="cs-section">
      <h3>Monthly savings goal</h3>
      <p className="cs-muted">Choose a month and set your savings goal. Deposits from both sources count toward this goal, minus withdrawals in the selected month.</p>
      <div className="cs-fields"><Field label="Month"><input type="month" required value={month} onChange={e=>{if(e.target.value)setMonth(e.target.value);}}/></Field><Field label="Savings goal (LKR)"><input type="number" min="0" max="999999999999.99" step="0.01" value={targetDraft} onChange={e=>setTargetDraft(e.target.value)}/></Field></div>
      <button type="button" className="secondary cs-action" disabled={!ready||busy} onClick={()=>void saveTarget()}><Save size={16}/>Save goal</button>
      <div className="cs-progress-label"><strong>{ready?fmt(net):"Unavailable"} net savings this month</strong><span>{target>0?Math.round(pct)+"%":"No goal set"}</span></div>
      <div role="progressbar" aria-label="Monthly savings progress" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} className="cs-bar"><div style={{width:pct+"%",background:"#7c3aed"}}/></div>
      <div className="cs-row"><span>All deposits this month</span><strong>{ready?fmt(deposits):"Unavailable"}</strong></div>
      <div className="cs-row"><span>All withdrawals this month</span><strong>{ready?fmt(withdrawals):"Unavailable"}</strong></div>
      <div className="cs-row cs-total"><span>Still to save</span><strong>{ready&&target>0?fmt(Math.max(0,target-net)):"—"}</strong></div>
    </section>
    <form className="cs-section" onSubmit={e=>{e.preventDefault();void submit();}}>
      <h3>Add or withdraw savings</h3>
      <p className="cs-muted">Record money you have already set aside or taken back. This does not transfer money at your bank.</p>
      <div className="cs-grid" role="group" aria-label="Savings transfer type">
        <button type="button" className={(kind==="deposit"?"primary":"secondary")+" cs-action"} aria-pressed={kind==="deposit"} onClick={()=>setKind("deposit")}><Plus size={16}/>Add</button>
        <button type="button" className={(kind==="withdrawal"?"primary":"secondary")+" cs-action"} aria-pressed={kind==="withdrawal"} onClick={()=>setKind("withdrawal")}>Withdraw</button>
      </div>
      <div className="cs-fields">
        <div className="cs-wide"><Field label="Money source"><select value={source} onChange={e=>{setSource(e.target.value as "business"|"existing");setError("");}}><option value="existing">Existing / opening savings</option><option value="business">From business income</option></select></Field><p className="cs-muted" style={{marginTop:6}}>{source==="existing"?"Record money already saved outside the recorded business cash. No invoice income limit applies. Withdrawals from this source do not affect business cash.":"Record money set aside from recorded business cash; it reduces estimated available cash, not profit."}</p></div>
        <Field label="Amount (LKR)"><input type="number" inputMode="decimal" min="0.01" max="999999999999.99" step="0.01" required placeholder="e.g. 5000" value={amount} onChange={e=>setAmount(e.target.value)}/></Field>
        <Field label="Date"><input type="date" required max={day} value={date} onChange={e=>setDate(e.target.value)}/></Field>
        <Field label="Savings account / name"><input list="savings-accounts" required maxLength={100} value={account} onChange={e=>setAccount(e.target.value)}/><datalist id="savings-accounts">{Array.from(new Set(["Savings","Cash savings",...accountBalances.map(a=>a[0])])).map(name=><option key={name} value={name}/>)}</datalist></Field>
        <Field label="Notes (optional)"><textarea maxLength={500} placeholder="e.g. December savings" value={notes} onChange={e=>setNotes(e.target.value)}/></Field>
      </div>
      <button type="submit" className="primary cs-action" disabled={busy||!ready||(source==="business"&&!expenseReady)}><Save size={16}/>{busy?"Saving…":kind==="deposit"?"Save deposit":"Save withdrawal"}</button>
      {error&&<div role="alert" className="cs-note cs-warning">{error} <button type="button" className="secondary" disabled={busy} onClick={()=>void load()}>Reload</button></div>}
      {message&&<p role="status" className="cs-note">{message}</p>}
    </form>
    <section className="cs-section"><h3>Savings by account</h3>{accountBalances.map(([name,value])=><div key={name} className="cs-row"><span>{name}</span><strong>{fmt(value)}</strong></div>)}{!accountBalances.length&&<p className="cs-muted">{ready?"No savings recorded yet.":"Loading savings…"}</p>}</section>
    <section className="cs-section">
      <div className="cs-history-head"><h3>History · {month}</h3><button className="secondary" type="button" disabled={!ready||!month} onClick={exportSavings}><Download size={16}/>CSV</button></div>
      {selected.map(e=><div key={e.id} className="cs-entry"><div><strong style={{display:"block",fontSize:13}}>{e.kind==="deposit"?"Added savings":"Withdrew savings"}</strong><span className="cs-muted">{e.account} · {e.transaction_date} · {e.source==="existing"?"Existing savings":"Business income"}</span></div><strong style={{color:e.kind==="deposit"?"#16804b":"#b45309"}}>{e.kind==="deposit"?"+ ":"− "}{fmt(e.amount)}</strong>{e.notes&&<small>{e.notes}</small>}</div>)}
      {!selected.length&&<p className="cs-muted">{ready?"No transfers in this month.":"Loading savings…"}</p>}
      <p className="cs-muted">History is permanent. Correct a mistake by recording the opposite transfer with the same source and account. Both savings sources count toward the goal in the month recorded; business cash calculations remain separate.</p>
    </section>
  </section>;
}

type LoanRecord={id:string;lender:string;loan_date:string;due_date:string|null;principal:number;notes:string};
type LoanPayment={id:string;loan_id:string;payment_date:string;principal_paid:number;interest_paid:number;notes:string};
function BusinessLoansPanel({userId}:{userId:string}){
 const today=new Date(Date.now()+5.5*3600000).toISOString().slice(0,10);
 const [loans,setLoans]=useState<LoanRecord[]>([]),[payments,setPayments]=useState<LoanPayment[]>([]);
 const [ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const lock=useRef(false);
 const [draft,setDraft]=useState({lender:"",loan_date:today,due_date:"",principal:"",notes:""});
 const [payment,setPayment]=useState({loan_id:"",payment_date:today,principal_paid:"",interest_paid:"",notes:""});
 const updateDraft=(key:keyof typeof draft,value:string)=>setDraft(previous=>({...previous,[key]:value}));
 const updatePayment=(key:keyof typeof payment,value:string)=>setPayment(previous=>({...previous,[key]:value}));
 const fmt=(n:number)=>"LKR "+new Intl.NumberFormat("en-LK",{minimumFractionDigits:2,maximumFractionDigits:2}).format(n);
 const round=(n:number)=>Math.round(n*100)/100;
 const load=async()=>{setReady(false);setError("");try{
  const all:LoanRecord[]=[],paid:LoanPayment[]=[];
  for(let i=0;;i+=500){const {data,error}=await supabase.from("business_loans").select("id,lender,loan_date,due_date,principal,notes").eq("user_id",userId).order("loan_date",{ascending:false}).order("id").range(i,i+499);if(error)throw error;all.push(...(data||[]).map(v=>({...v,principal:Number(v.principal)})));if(!data||data.length<500)break;}
  for(let i=0;;i+=500){const {data,error}=await supabase.from("business_loan_payments").select("id,loan_id,payment_date,principal_paid,interest_paid,notes").eq("user_id",userId).order("payment_date",{ascending:false}).order("id").range(i,i+499);if(error)throw error;paid.push(...(data||[]).map(v=>({...v,principal_paid:Number(v.principal_paid),interest_paid:Number(v.interest_paid)})));if(!data||data.length<500)break;}
  setLoans(all);setPayments(paid);setReady(true);
 }catch{setError("Could not load loans. Reload before recording changes.");}};
 useEffect(()=>{void load();},[userId]);
 const principalPaid=(id:string)=>round(payments.filter(p=>p.loan_id===id).reduce((n,p)=>n+p.principal_paid,0));
 const outstanding=(l:LoanRecord)=>round(l.principal-principalPaid(l.id));
 const borrowed=round(loans.reduce((n,l)=>n+l.principal,0)),repaid=round(payments.reduce((n,p)=>n+p.principal_paid,0)),interest=round(payments.reduce((n,p)=>n+p.interest_paid,0));
 const saveLoan=async()=>{if(!ready||lock.current)return;const n=round(Number(draft.principal));setError("");setNotice("");if(!draft.lender.trim()||!draft.loan_date||draft.loan_date>today||draft.due_date&&draft.due_date<draft.loan_date||!Number.isFinite(n)||n<=0||n>999999999999.99){setError("Enter a valid lender, amount and dates.");return;}lock.current=true;setBusy(true);try{const {error}=await supabase.from("business_loans").insert({user_id:userId,lender:draft.lender.trim(),loan_date:draft.loan_date,due_date:draft.due_date||null,principal:n,notes:draft.notes.trim()});if(error)throw error;setDraft({lender:"",loan_date:today,due_date:"",principal:"",notes:""});setNotice("Loan recorded.");await load();}catch(e){setError("Loan could not be saved. Reload and check history before retrying.");}finally{lock.current=false;setBusy(false);}};
 const savePayment=async()=>{if(!ready||lock.current)return;const l=loans.find(x=>x.id===payment.loan_id),p=round(Number(payment.principal_paid)),q=round(Number(payment.interest_paid));setError("");setNotice("");if(!l||!payment.payment_date||payment.payment_date<l.loan_date||payment.payment_date>today||!Number.isFinite(p)||!Number.isFinite(q)||p<0||q<0||p+q<=0||q>999999999999.99||p>outstanding(l)){setError("Check the loan, payment date, principal and interest. Principal cannot exceed the remaining balance.");return;}lock.current=true;setBusy(true);try{const {error}=await supabase.from("business_loan_payments").insert({user_id:userId,loan_id:l.id,payment_date:payment.payment_date,principal_paid:p,interest_paid:q,notes:payment.notes.trim()});if(error)throw error;setPayment(v=>({...v,principal_paid:"",interest_paid:"",notes:""}));setNotice("Repayment recorded.");await load();}catch{setError("Repayment could not be saved. Reload and check history.");}finally{lock.current=false;setBusy(false);}};
 const exportLoans=()=>{const cell=(v:unknown)=>{let t=String(v??"");if(/^[=+@\-\t\r\n]/.test(t))t="'"+t;return '"'+t.replace(/"/g,'""')+'"';};const rows=[["Lender","Loan date","Due date","Principal","Principal paid","Outstanding","Notes"],...loans.map(l=>[l.lender,l.loan_date,l.due_date,l.principal,principalPaid(l.id),outstanding(l),l.notes]),[],["Payment date","Lender","Principal paid","Interest paid","Notes"],...payments.map(p=>[p.payment_date,loans.find(l=>l.id===p.loan_id)?.lender||"",p.principal_paid,p.interest_paid,p.notes])];const url=URL.createObjectURL(new Blob(["\uFEFF",rows.map(row=>row.map(cell).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=url;a.download="Harsh-Apex-Loans-"+today+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 return <section className="panel loans-panel" style={{display:"grid",gap:16,minWidth:0,width:"100%",maxWidth:"100%"}}><style>{`.loans-panel .field-grid{grid-template-columns:repeat(2,minmax(0,1fr));min-width:0}.loans-panel form,.loans-panel .field{min-width:0;max-width:100%}.loans-panel .field input,.loans-panel .field textarea,.loans-panel .field select{display:block;box-sizing:border-box;width:100%;max-width:100%;min-width:0;min-height:44px;font-size:16px;line-height:1.5;user-select:text;-webkit-user-select:text;touch-action:manipulation}.loans-panel input[type=date]{appearance:none;-webkit-appearance:none}.loans-panel input::-webkit-date-and-time-value{text-align:left;min-width:0}.loans-panel .field textarea{resize:vertical}@media(max-width:700px){.loans-panel .field-grid{grid-template-columns:minmax(0,1fr)}}`}</style><PanelTitle title="Loans" sub="Track borrowed funds and repayments separately from business revenue and savings."/>
 <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,150px),1fr))",gap:10}}>{[["Total borrowed",borrowed],["Principal repaid",repaid],["Outstanding principal",round(borrowed-repaid)],["Interest paid",interest]].map(([name,value])=><div key={name} style={{border:"1px solid var(--line,#dce4ed)",borderRadius:12,padding:14,minWidth:0}}><small>{name}</small><h3 style={{fontSize:18,overflowWrap:"anywhere"}}>{ready?fmt(Number(value)):"Unavailable"}</h3></div>)}</div>
 <p style={{fontSize:12}}>Loan principal is not profit or an operating expense. Interest is tracked here separately; if it is a business expense, record it once in Business Expenses. Loan proceeds and repayments do not automatically change the existing cash estimate.</p>
 {error&&<div role="alert">{error} <button className="secondary" disabled={busy} onClick={()=>void load()}>Reload</button></div>}{notice&&<p role="status">{notice}</p>}
 <form onSubmit={e=>{e.preventDefault();void saveLoan();}} style={{display:"grid",gap:12}}><h3>Record a loan</h3><div className="field-grid"><Field label="Bank / lender"><input type="text" autoComplete="off" autoCapitalize="words" placeholder="Enter bank or lender name" required maxLength={150} value={draft.lender} onChange={e=>updateDraft("lender",e.currentTarget.value)}/></Field><Field label="Borrowed amount (LKR)"><input required type="number" inputMode="decimal" placeholder="0.00" min="0.01" step="0.01" max="999999999999.99" value={draft.principal} onChange={e=>updateDraft("principal",e.currentTarget.value)}/></Field><Field label="Loan date"><input required type="date" max={today} value={draft.loan_date} onChange={e=>updateDraft("loan_date",e.currentTarget.value)}/></Field><Field label="Due date (optional)"><input type="date" min={draft.loan_date} value={draft.due_date} onChange={e=>updateDraft("due_date",e.currentTarget.value)}/></Field><Field label="Reason / notes"><textarea maxLength={500} value={draft.notes} onChange={e=>updateDraft("notes",e.currentTarget.value)}/></Field></div><button type="submit" className="primary" disabled={!ready||busy}><Save size={16}/>Save loan</button></form>
 <form onSubmit={e=>{e.preventDefault();void savePayment();}} style={{display:"grid",gap:12}}><h3>Record repayment</h3><div className="field-grid"><Field label="Select loan"><select required value={payment.loan_id} onChange={e=>updatePayment("loan_id",e.currentTarget.value)}><option value="">Choose loan</option>{loans.map(l=><option key={l.id} value={l.id}>{l.lender} · {l.loan_date} · {fmt(outstanding(l))} due</option>)}</select></Field><Field label="Payment date"><input required type="date" max={today} value={payment.payment_date} onChange={e=>updatePayment("payment_date",e.currentTarget.value)}/></Field><Field label="Principal paid (LKR)"><input type="number" inputMode="decimal" placeholder="0.00" min="0" step="0.01" value={payment.principal_paid} onChange={e=>updatePayment("principal_paid",e.currentTarget.value)}/></Field><Field label="Interest / fees paid (LKR)"><input type="number" inputMode="decimal" placeholder="0.00" min="0" step="0.01" value={payment.interest_paid} onChange={e=>updatePayment("interest_paid",e.currentTarget.value)}/></Field><Field label="Notes"><textarea maxLength={500} value={payment.notes} onChange={e=>updatePayment("notes",e.currentTarget.value)}/></Field></div><button type="submit" className="primary" disabled={!ready||busy||!payment.loan_id}><Save size={16}/>Save repayment</button></form>
 <div style={{display:"flex",justifyContent:"space-between",gap:8,flexWrap:"wrap"}}><h3>Loan history</h3><button className="secondary" disabled={!ready} onClick={exportLoans}><Download size={16}/>Export CSV</button></div>
 {loans.map(l=><div key={l.id} style={{border:"1px solid var(--line,#dce4ed)",borderRadius:12,padding:14,overflowWrap:"anywhere"}}><strong>{l.lender}</strong><p>{l.loan_date}{l.due_date?" · Due "+l.due_date:""}</p><p>{fmt(l.principal)} borrowed · {fmt(principalPaid(l.id))} repaid</p><p><strong>{fmt(outstanding(l))} outstanding</strong> · {outstanding(l)===0?"Principal settled":l.due_date&&l.due_date<today?"Overdue":"Active"}</p>{l.notes&&<p>{l.notes}</p>}{payments.filter(p=>p.loan_id===l.id).map(p=><div key={p.id} style={{fontSize:12,borderTop:"1px solid var(--line,#dce4ed)",paddingTop:8,marginTop:8}}>{p.payment_date} · Principal {fmt(p.principal_paid)} · Interest {fmt(p.interest_paid)}{p.notes&&<p>{p.notes}</p>}</div>)}</div>)}{!loans.length&&<p>{ready?"No loans recorded yet.":"Loading loans…"}</p>}
 </section>;
}

function quoteScopeSections(q:PastedQuote):[string,string[]][]{
  return ([["Project description",q.description?[q.description]:[]],["Proposed system features",q.features.map((v,i)=>(i+1)+". "+v)],["Free benefits",q.benefits.map(v=>"• "+v)],["Cloud storage policy",q.storage],["Payment terms",q.paymentTerms],["Terms & conditions",q.conditions]] as [string,string[]][]).filter(([,rows])=>rows.length);
}
async function appendQuotationScope(pdf:import("jspdf").jsPDF,capture:typeof import("html2canvas").default,q:PastedQuote,number:string,logo:string){
  const root=document.createElement("div");root.style.cssText="position:absolute;left:-12000px;top:0;width:794px;background:white;color:#13233f;font:14px/1.5 Arial,sans-serif;";document.body.appendChild(root);
  const el=(tag:string,content:string,style:string)=>{const e=document.createElement(tag);e.textContent=content;e.style.cssText=style;return e;};
  const pages:HTMLElement[]=[];let page:HTMLElement=document.createElement("div"),body:HTMLElement=document.createElement("div");
  const newPage=()=>{page=el("div","","width:794px;height:1123px;box-sizing:border-box;background:#fff;color:#13233f;position:relative;padding:36px;overflow:hidden;font:14px/1.55 Arial,sans-serif;");const header=el("div","","display:flex;align-items:center;gap:14px;border-bottom:3px solid #0878b5;padding-bottom:15px;margin-bottom:18px;");const img=document.createElement("img");img.src=logo;img.alt="Harsh Apex";img.style.cssText="width:68px;height:68px;object-fit:contain";const title=el("div","","flex:1");title.append(el("div","HARSH APEX DIGITAL SOLUTIONS","font-weight:800;font-size:16px;color:#0872a7"),el("div",q.title,"font-size:20px;font-weight:800;overflow-wrap:anywhere"),el("div","Quotation "+number+" | "+q.issueDate,"font-size:12px;color:#536174"));header.append(img,title);page.append(header);body=el("div","","");page.append(body);page.append(el("div","Harsh Apex Digital Solutions · "+number+" · Page "+(pages.length+2),"position:absolute;bottom:22px;left:36px;right:36px;border-top:1px solid #d5dee7;padding-top:8px;font-size:11px;color:#536174"));root.append(page);pages.push(page);};
  const fits=()=>body.getBoundingClientRect().bottom-page.getBoundingClientRect().top<1055;
  try{
    newPage();
    for(const [heading,rows] of quoteScopeSections(q)){
      let h=el("h2",heading,"font-size:17px;color:#0b668a;margin:14px 0 8px;border-bottom:1px solid #dce6ef;padding-bottom:5px");body.append(h);
      if(!fits()){h.remove();newPage();body.append(h);}
      let count=0;
      for(const row of rows){
        // Split exceptionally long paragraphs at safe character boundaries, never silently truncate.
        const chunks=row.match(/[\s\S]{1,600}/g)||[""];
        for(const chunk of chunks){
          const p=el("div",chunk,"font-size:13px;line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere;padding:5px 0;border-bottom:1px solid #edf1f5");
          body.append(p);
          if(!fits()){p.remove();if(!count)h.remove();newPage();h=el("h2",heading+(count?" (continued)":""),"font-size:17px;color:#0b668a;margin:0 0 8px;border-bottom:1px solid #dce6ef;padding-bottom:5px");body.append(h,p);if(!fits())throw Error("Quotation section does not fit on an A4 page");}
          count++;
        }
      }
    }
    await document.fonts.ready;
    await Promise.all(Array.from(root.querySelectorAll("img")).map(img=>img.decode().catch(()=>undefined)));
    for(const sheet of pages){const canvas=await capture(sheet,{scale:2,backgroundColor:"#fff",useCORS:true,logging:false,windowWidth:1200});pdf.addPage();pdf.addImage(canvas.toDataURL("image/jpeg",0.95),"JPEG",0,0,210,297,undefined,"FAST");canvas.width=0;canvas.height=0;}
  }finally{root.remove();}
}

type ApexProject={id:string;title:string;customer:string;document_number:string;stage:string;due_date:string|null;notes:string};
type ApexRenewal={id:string;title:string;customer:string;kind:string;due_date:string;amount:number;notes:string;completed:boolean};
type ApexPayEvent={id:string;document_number:string;customer:string;document_type:string;delta:number;balance_after:number;event_kind:string;payment_date:string|null;method:string|null;reference:string|null;recorded_at:string};
type ApexBackup={id:string;backup_date:string;created_at:string};
type ApexExpense={expense_date:string;amount:number};
const apexDate=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
const apexMoney=(n:number)=>"LKR "+Number(n).toLocaleString("en-LK",{minimumFractionDigits:2,maximumFractionDigits:2});
async function apexRows<T>(table:string,columns:string,userId:string,order="id"):Promise<T[]>{
 const all:T[]=[];
 for(let offset=0;;offset+=500){const {data,error}=await supabase.from(table).select(columns).eq("user_id",userId).order(order,{ascending:false}).order("id",{ascending:false}).range(offset,offset+499);if(error)throw error;all.push(...((data||[]) as unknown as T[]));if(!data||data.length<500)return all;}
}
function FinancialTrend({userId,docs}:{userId:string;docs:DocumentRecord[]}){
 const [expenses,setExpenses]=useState<ApexExpense[]|null>(null),[error,setError]=useState(false);
 useEffect(()=>{let live=true;apexRows<ApexExpense>("business_expenses","expense_date,amount",userId,"expense_date").then(v=>{if(live)setExpenses(v)}).catch(()=>{if(live)setError(true)});return()=>{live=false}},[userId]);
 const months=Array.from({length:6},(_,i)=>{const d=new Date(apexDate()+"T00:00:00Z");d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()-5+i);return d.toISOString().slice(0,7)});
 const data=months.map(m=>({m,value:financialTotals(docs.filter(d=>d.date?.startsWith(m))).total,expense:expenses?.filter(e=>e.expense_date.startsWith(m)).reduce((n,e)=>n+Number(e.amount),0)||0}));
 const max=Math.max(1,...data.flatMap(d=>[d.value,d.expense]));
 return <div className="panel apex-chart"><PanelTitle title="Six-month financial trend" sub="Confirmed document value by issue month and operating expenses by expense date"/>{error?<p role="alert">Expenses could not load. Chart unavailable.</p>:expenses===null?<p role="status">Loading chart…</p>:<><div style={{display:"flex",gap:16,flexWrap:"wrap",fontSize:12}}><span style={{color:"#328ddd"}}>● Document value</span><span style={{color:"#d97706"}}>● Expenses</span></div><svg viewBox="0 0 420 180" role="img" aria-label="Monthly document value and expense bar chart"><path d="M12 142H412" stroke="currentColor" opacity=".2"/>{data.map((d,i)=>{const x=20+i*65,h=d.value/max*112,k=d.expense/max*112;return <g key={d.m}><title>{d.m+": "+apexMoney(d.value)+" value; "+apexMoney(d.expense)+" expenses"}</title><rect className="apex-bar" x={x} y={142-h} width="21" height={h} rx="4" fill="#328ddd"/><rect className="apex-bar" x={x+25} y={142-k} width="21" height={k} rx="4" fill="#d97706"/><text x={x+23} y="160" fontSize="10" fill="currentColor" textAnchor="middle">{d.m.slice(5)}</text></g>})}</svg><details><summary>View exact monthly amounts</summary>{data.map(d=><p key={d.m} style={{fontSize:12}}>{d.m} · Value {apexMoney(d.value)} · Expenses {apexMoney(d.expense)}</p>)}</details><p style={{fontSize:11,color:"var(--muted)"}}>Not a cash-flow chart; document values may overlap.</p></>}</div>
}
function BusinessHub({mode,userId,docs,customers,cloudReady,refreshDocuments,navigate}:{mode:string;userId:string;docs:DocumentRecord[];customers:CustomerRecord[];cloudReady:boolean;refreshDocuments:()=>Promise<void>;navigate:(v:string)=>void}){
 const [projects,setProjects]=useState<ApexProject[]>([]),[renewals,setRenewals]=useState<ApexRenewal[]>([]),[events,setEvents]=useState<ApexPayEvent[]>([]),[backups,setBackups]=useState<ApexBackup[]>([]);
 const [ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [draft,setDraft]=useState({title:"",customer:"",document_number:"",stage:"Pending",due_date:"",kind:"Domain",amount:"",notes:""});
 const [pay,setPay]=useState({number:"",amount:"",date:apexDate(),method:"Bank transfer",reference:""});
 const [topic,setTopic]=useState("priorities"),[answer,setAnswer]=useState("");
 const lock=useRef(false);
 const update=(key:keyof typeof draft,value:string)=>setDraft(v=>({...v,[key]:value}));
 const updatePay=(key:keyof typeof pay,value:string)=>setPay(v=>({...v,[key]:value}));
 const load=async()=>{setReady(false);setError("");try{
 if(mode==="projects"||mode==="notifications")setProjects(await apexRows<ApexProject>("apex_projects","id,title,customer,document_number,stage,due_date,notes",userId));
 if(mode==="renewals"||mode==="notifications")setRenewals(await apexRows<ApexRenewal>("apex_renewals","id,title,customer,kind,due_date,amount,notes,completed",userId,"due_date"));
 if(mode==="payments")setEvents(await apexRows<ApexPayEvent>("apex_payment_events","id,document_number,customer,document_type,delta,balance_after,event_kind,payment_date,method,reference,recorded_at",userId,"recorded_at"));
 if(mode==="backup")setBackups(await apexRows<ApexBackup>("apex_daily_backups","id,backup_date,created_at",userId,"backup_date"));
 setReady(true);
 }catch(e){setError(e instanceof Error?e.message:"Could not load records. Retry.");}};
 useEffect(()=>{void load()},[mode,userId]);
 const run=async(fn:()=>Promise<void>)=>{if(lock.current)return;lock.current=true;setBusy(true);setError("");setNotice("");try{await fn()}catch(e){setError(e instanceof Error?e.message:typeof e==="object"&&e&&"message" in e?String(e.message):"Action failed. Reload before retrying.")}finally{lock.current=false;setBusy(false)}};
 const add=()=>run(async()=>{if(!draft.title.trim()||draft.title.length>200)throw Error("Enter a valid title.");const renewal=mode==="renewals";const amount=Number(draft.amount||0);if(renewal&&(!draft.due_date||!Number.isFinite(amount)||amount<0))throw Error("Enter a renewal date and valid amount.");const base={user_id:userId,title:draft.title.trim(),customer:draft.customer.trim(),notes:draft.notes.trim(),due_date:draft.due_date||null};const result=renewal?await supabase.from("apex_renewals").insert({...base,kind:draft.kind,amount}):await supabase.from("apex_projects").insert({...base,document_number:draft.document_number,stage:draft.stage});if(result.error)throw result.error;setDraft(v=>({...v,title:"",customer:"",document_number:"",notes:"",due_date:"",amount:""}));setNotice("Record saved.");await load()});
 const patch=(table:string,id:string,values:Record<string,unknown>)=>run(async()=>{const {error}=await supabase.from(table).update(values).eq("id",id).eq("user_id",userId).select("id").single();if(error)throw error;setNotice("Updated.");await load()});
 const recordPayment=()=>run(async()=>{const amount=Number(pay.amount);if(!pay.number||!pay.date||!Number.isFinite(amount)||amount<=0)throw Error("Choose a document and enter valid payment details.");if(!window.confirm("Record "+apexMoney(amount)+" against "+pay.number+"?"))return;const {error}=await supabase.rpc("apex_record_payment",{p_number:pay.number,p_amount:amount,p_date:pay.date,p_method:pay.method,p_reference:pay.reference});if(error)throw error;setPay(v=>({...v,amount:"",reference:""}));setNotice("Payment recorded. Do not submit it again.");await refreshDocuments();await load()});
 const downloadBackup=(b:ApexBackup)=>run(async()=>{const {data,error}=await supabase.from("apex_daily_backups").select("payload").eq("user_id",userId).eq("id",b.id).single();if(error)throw error;const url=URL.createObjectURL(new Blob([JSON.stringify({backup_date:b.backup_date,data:data.payload},null,2)],{type:"application/json"}));const link=document.createElement("a");link.href=url;link.download="Harsh-Apex-Business-Backup-"+b.backup_date+".json";link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);setNotice("Backup exported. Keep it in a secure location.")});
 const getAI=()=>run(async()=>{setAnswer("");const r=await authPost("/api/crm/business-insight",{topic});setAnswer(String(r.answer||"No response."))});
 const today=apexDate();const horizon=new Date(Date.parse(today)+30*86400000).toISOString().slice(0,10);
 const titles:Record<string,string>={projects:"Project management",renewals:"Domain & hosting renewals",payments:"Payment transaction history",notifications:"Notification center","business-ai":"AI business assistant",backup:"Automatic backup center"};
 const eligible=docs.filter(d=>d.type!=="Payment Receipt"&&d.snapshot?.quotationStage!=="Declined"&&d.total>d.paid);
 const notices=[...projects.filter(p=>p.due_date&&p.due_date<=horizon&&!["Completed","Delivered"].includes(p.stage)).map(p=>({id:p.id,title:p.title,detail:"Project deadline · "+p.due_date,mode:"projects"})),...renewals.filter(p=>!p.completed&&p.due_date<=horizon).map(p=>({id:p.id,title:p.title,detail:p.kind+" renewal · "+p.due_date,mode:"renewals"})),...financialDocuments(docs).filter(d=>d.total>d.paid).map(d=>({id:d.id,title:d.customer+" · "+d.id,detail:apexMoney(d.total-d.paid)+" outstanding",mode:"payments"}))];
 return <section className="page apex-business"><div className="panel"><PanelTitle title={titles[mode]||mode} sub={mode==="backup"?"Daily cloud snapshots and secure downloads": "Harsh Apex business workspace"}/>{error&&<p role="alert" style={{color:"#d97706"}}>{error} <button className="secondary" disabled={busy} onClick={()=>void load()}>Reload</button></p>}{notice&&<p role="status">{notice}</p>}{!ready&&<p role="status">Loading records…</p>}
 {(mode==="projects"||mode==="renewals")&&<form onSubmit={e=>{e.preventDefault();void add()}}><h3>{mode==="projects"?"Add project":"Add renewal"}</h3><div className="field-grid"><Field label={mode==="projects"?"Project title":"Domain / service name"}><input required maxLength={200} value={draft.title} onChange={e=>update("title",e.currentTarget.value)}/></Field><Field label="Customer"><input list="apex-client-names" value={draft.customer} onChange={e=>update("customer",e.currentTarget.value)}/><datalist id="apex-client-names">{customers.map(c=><option key={c.id} value={c.name}/>)}</datalist></Field>{mode==="projects"?<><Field label="Link existing document"><select value={draft.document_number} onChange={e=>{const id=e.currentTarget.value;setDraft(v=>({...v,document_number:id,customer:docs.find(d=>d.id===id)?.customer||v.customer}))}}><option value="">No document</option>{docs.map(d=><option key={d.id} value={d.id}>{d.id} · {d.customer}</option>)}</select></Field><Field label="Project status"><select value={draft.stage} onChange={e=>update("stage",e.currentTarget.value)}>{["Pending","In Progress","Completed","Delivered"].map(v=><option key={v}>{v}</option>)}</select></Field></>:<><Field label="Renewal type"><select value={draft.kind} onChange={e=>update("kind",e.currentTarget.value)}>{["Domain","Hosting","Subscription","Other"].map(v=><option key={v}>{v}</option>)}</select></Field><Field label="Expected cost (LKR)"><input type="number" min="0" step=".01" inputMode="decimal" value={draft.amount} onChange={e=>update("amount",e.currentTarget.value)}/></Field></>}<Field label="Due date"><input type="date" required={mode==="renewals"} value={draft.due_date} onChange={e=>update("due_date",e.currentTarget.value)}/></Field><Field label="Notes"><textarea maxLength={2000} value={draft.notes} onChange={e=>update("notes",e.currentTarget.value)}/></Field></div><button className="primary" disabled={!ready||busy}><Save size={16}/>Save {mode==="projects"?"project":"renewal"}</button></form>}
 {mode==="payments"&&<><p className="apex-note">Opening balances have unknown historical payment dates. New payments recorded here include actual dates and references. Other invoice edits are recorded as balance changes; receipts may duplicate invoice payments, so do not sum this ledger as revenue.</p><form onSubmit={e=>{e.preventDefault();void recordPayment()}}><h3>Record received payment</h3><div className="field-grid"><Field label="Invoice / quotation"><select required value={pay.number} onChange={e=>updatePay("number",e.currentTarget.value)}><option value="">Choose document</option>{eligible.map(d=><option key={d.id} value={d.id}>{d.id} · {d.customer} · {apexMoney(d.total-d.paid)} due</option>)}</select></Field><Field label="Amount (LKR)"><input required type="number" min=".01" step=".01" inputMode="decimal" value={pay.amount} onChange={e=>updatePay("amount",e.currentTarget.value)}/></Field><Field label="Actual payment date"><input required type="date" max={today} value={pay.date} onChange={e=>updatePay("date",e.currentTarget.value)}/></Field><Field label="Payment method"><select value={pay.method} onChange={e=>updatePay("method",e.currentTarget.value)}>{["Cash","Bank transfer","Card","Other"].map(v=><option key={v}>{v}</option>)}</select></Field><Field label="Reference (optional)"><input maxLength={200} value={pay.reference} onChange={e=>updatePay("reference",e.currentTarget.value)}/></Field></div><button className="primary" disabled={!ready||!cloudReady||busy}><Save size={16}/>Record payment</button></form></>}
 {mode==="backup"&&<p className="apex-note">Daily snapshots retain up to 14 days, including documents, customers, expenses, savings, loans, projects, renewals and payment history. Downloads contain confidential data; store them securely. Existing soft-delete restore remains above. Full snapshot restoration requires a reviewed recovery process.</p>}
 {mode==="notifications"&&<p className="apex-note">In-app alerts for upcoming deadlines and renewals (next 30 days, including overdue), plus outstanding confirmed documents. No automatic SMS or push notifications.</p>}
 {mode==="business-ai"&&<><p className="apex-note">Optional manual AI insight using the configured Gemini API. Only aggregate LKR financial figures are sent, not customer names or messages. One request per click, subject to existing AI limits. No automatic actions or messages.</p><Field label="Topic"><select value={topic} onChange={e=>setTopic(e.currentTarget.value)}><option value="priorities">Business priorities</option><option value="cash">Collections & cash</option><option value="profit">Profit & expenses</option></select></Field><div className="apex-action-row" style={{marginTop:12}}><button className="primary" disabled={busy||!ready} onClick={()=>void getAI()}><Bot size={17}/>{busy?"Analyzing…":"Generate AI insight"}</button></div>{answer&&<div className="apex-record" style={{marginTop:14,whiteSpace:"pre-wrap"}}>{answer}</div>}</>}
 </div>
 {mode==="projects"&&ready&&<div className="apex-grid">{projects.map(p=>{const d=docs.find(x=>x.id===p.document_number);return <article className="apex-record" key={p.id}><h3>{p.title}</h3><p>{p.customer} · {p.due_date||"No deadline"}</p>{d&&<p>{d.id} · {apexMoney(d.total)} total · {apexMoney(d.total-d.paid)} due</p>}<select aria-label={"Status of "+p.title} disabled={busy} value={p.stage} onChange={e=>void patch("apex_projects",p.id,{stage:e.currentTarget.value})}>{["Pending","In Progress","Completed","Delivered"].map(v=><option key={v}>{v}</option>)}</select><p>{p.notes}</p></article>})}{!projects.length&&<p>No projects recorded.</p>}</div>}
 {mode==="renewals"&&ready&&<div className="apex-grid">{renewals.map(p=><article className="apex-record" key={p.id}><h3>{p.title}</h3><p>{p.customer} · {p.kind} · Due {p.due_date}</p><strong>{apexMoney(p.amount)}</strong><p>{p.completed?"Completed":p.due_date<today?"Overdue":"Upcoming"} · {p.notes}</p><button className="secondary" disabled={busy} onClick={()=>void patch("apex_renewals",p.id,{completed:!p.completed})}>{p.completed?"Reopen":"Mark renewed"}</button></article>)}{!renewals.length&&<p>No renewals recorded.</p>}</div>}
 {mode==="payments"&&ready&&<div className="apex-grid">{events.map(e=><article key={e.id} className="apex-record"><h3>{e.document_number} · {e.customer}</h3><strong className="apex-metric">{apexMoney(e.delta)}</strong><p>{e.event_kind==="opening"?"Opening balance · actual date unknown":e.event_kind==="payment"?"Payment · "+e.payment_date:e.event_kind==="adjustment"?"Balance reduction":"Recorded balance increase"} · {e.document_type}</p><p>Logged {new Date(e.recorded_at).toLocaleString("en-LK",{timeZone:"Asia/Colombo"})} · Paid after change {apexMoney(e.balance_after)}</p>{(e.method||e.reference)&&<p>{e.method} · {e.reference}</p>}</article>)}{!events.length&&<p>No payment history yet.</p>}</div>}
 {mode==="backup"&&ready&&<div className="apex-grid">{backups.map(b=><article className="apex-record" key={b.id}><h3>{b.backup_date}</h3><p>Automatic cloud snapshot</p><button className="secondary" disabled={busy} onClick={()=>void downloadBackup(b)}><Download size={16}/>Download JSON backup</button></article>)}{!backups.length&&<p>No scheduled backups recorded yet.</p>}</div>}
 {mode==="notifications"&&ready&&<div className="apex-grid">{notices.map(n=><article key={n.mode+n.id} className="apex-record"><h3>{n.title}</h3><p>{n.detail}</p><button className="secondary" onClick={()=>navigate(n.mode)}>View details</button></article>)}{!notices.length&&<p>No current reminders.</p>}</div>}
 </section>
}
