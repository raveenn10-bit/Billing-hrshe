"use client";

// Cloud sync build 2

import { useEffect, useMemo, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import {
  BarChart3, Check, ChevronDown, CircleDollarSign, Clock3, Download, FilePlus2,
  FileText, LayoutDashboard, Menu, Plus, Printer, ReceiptText, Save, Search,
  Settings, Trash2, UserRound, UsersRound, WalletCards, X
} from "lucide-react";

type DocType = "Quotation" | "Advance Payment Invoice" | "Full Payment Invoice" | "Payment Receipt";
type Status = "Pending" | "Partially Paid" | "Paid" | "Unpaid" | "Overdue";
type Item = { id: number; name: string; description: string; qty: number; price: number; free?: boolean };
type DocumentRecord = { id: string; customer: string; type: DocType; total: number; paid: number; status: Status; date: string; snapshot?: any };

const money = (value: number) => new Intl.NumberFormat("en-LK", { maximumFractionDigits: 0 }).format(value || 0);
const today = new Date().toISOString().slice(0, 10);

const seedDocs: DocumentRecord[] = [
  { id: "HA-ADV-2026-001", customer: "RD Computers", type: "Advance Payment Invoice", total: 30000, paid: 0, status: "Pending", date: "2026-11-29" },
];

export default function BillingApp() {
  const [active, setActive] = useState("dashboard");
  const [mobileMenu, setMobileMenu] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [docs, setDocs] = useState<DocumentRecord[]>(seedDocs);
  const [customer, setCustomer] = useState("RD Computers");
  const [website, setWebsite] = useState("rdcomputers.lk");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [type, setType] = useState<DocType>("Advance Payment Invoice");
  const [status, setStatus] = useState<Status>("Pending");
  const [issueDate, setIssueDate] = useState(today);
  const [dueDate, setDueDate] = useState("");
  const [paid, setPaid] = useState(15000);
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
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState("");
  const invoiceRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const saved = localStorage.getItem("harsh-apex-documents");
    if (saved) setDocs(JSON.parse(saved));
    const savedSignature = localStorage.getItem("harsh-apex-signature");
    if (savedSignature) setSignature(savedSignature);
    const savedLogo = localStorage.getItem("harsh-apex-custom-logo");
    if (savedLogo) setCustomLogo(savedLogo);
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  }, []);

  const total = useMemo(() => items.reduce((sum, item) => sum + item.qty * item.price, 0), [items]);
  const advance = Math.round(total * advancePct / 100);
  const displayPaid = type === "Advance Payment Invoice" && paid === 0 ? 0 : paid;
  const due = Math.max(total - displayPaid, 0);
  const nextNumber = `${type === "Quotation" ? "HA-QTN" : type === "Payment Receipt" ? "HA-RCP" : type === "Full Payment Invoice" ? "HA-INV" : "HA-ADV"}-2026-${String(docs.length + 1).padStart(3, "0")}`;
  const effectiveNumber = customNumber.trim() || nextNumber;

  const notify = (message: string) => { setToast(message); setTimeout(() => setToast(""), 2600); };
  const loadCloudDocuments = async (currentUser: User) => {
    const { data: settingsRow } = await supabase.from("business_settings").select("settings").maybeSingle();
    const savedSettings = settingsRow?.settings as Record<string,string> | undefined;
    if (savedSettings) {
      setBusinessName(savedSettings.businessName || "Harsh Apex Digital Solutions");
      setBusinessWebsite(savedSettings.businessWebsite || "harshapex.com.lk");
      setBusinessPhone(savedSettings.businessPhone || "077 066 3154");
      setBusinessEmail(savedSettings.businessEmail || "hello@harshapex.com.lk");
      setSignerName(savedSettings.signerName || "K. Chamilka Harshan");
      setSignerTitle(savedSettings.signerTitle || "Founder & Lead");
      setBrandMessage(savedSettings.brandMessage || brandMessage);
      setTerms(savedSettings.terms || terms);
    }
    const { data, error } = await supabase
      .from("documents")
      .select("document_number, customer_name, document_type, total, paid, status, issue_date, snapshot")
      .order("created_at", { ascending: false });
    if (error) { notify("Could not load cloud documents"); return; }
    if (data?.length) {
      const cloudDocs: DocumentRecord[] = data.map(row => ({
        id: row.document_number,
        customer: row.customer_name,
        type: row.document_type as DocType,
        total: Number(row.total),
        paid: Number(row.paid),
        status: row.status as Status,
        date: row.issue_date,
        snapshot: row.snapshot,
      }));
      setDocs(cloudDocs);
      localStorage.setItem("harsh-apex-documents", JSON.stringify(cloudDocs));
      return;
    }
    const localDocs: DocumentRecord[] = JSON.parse(localStorage.getItem("harsh-apex-documents") || "[]");
    const migrateDocs = localDocs.length ? localDocs : docs;
    if (migrateDocs.length) {
      await supabase.from("documents").upsert(migrateDocs.map(document => ({
        user_id: currentUser.id,
        document_number: document.id,
        customer_name: document.customer,
        document_type: document.type,
        total: document.total,
        paid: document.paid,
        status: document.status,
        issue_date: document.date,
        snapshot: document.snapshot || {},
      })), { onConflict: "user_id,document_number" });
    }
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
    if (user) loadCloudDocuments(user);
  }, [user]);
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

  const saveBusinessSettings = async () => {
    if (!user) return;
    const settings = { businessName, businessWebsite, businessPhone, businessEmail, signerName, signerTitle, brandMessage, terms };
    const { error } = await supabase.from("business_settings").upsert({ user_id: user.id, settings });
    notify(error ? "Settings could not sync" : "Business settings saved to cloud");
  };

  const saveDocument = async () => {
    const effectiveStatus: Status = paid >= total && total > 0 ? "Paid" : paid > 0 ? "Partially Paid" : status;
    const snapshot = { customer, website, email, phone, type, status: effectiveStatus, issueDate, dueDate, paid, advancePct, notes, items, installationDetails, serialDetails, softwareDetails, warrantyDetails, businessName, businessWebsite, businessPhone, businessEmail, signerName, signerTitle, brandMessage, terms };
    const record: DocumentRecord = { id: effectiveNumber, customer, type, total, paid, status: effectiveStatus, date: issueDate, snapshot };
    const updated = [record, ...docs.filter(document => document.id !== effectiveNumber)];
    setDocs(updated);
    localStorage.setItem("harsh-apex-documents", JSON.stringify(updated));
    if (user) {
      const { error } = await supabase.from("documents").upsert({
        user_id: user.id,
        document_number: effectiveNumber,
        customer_name: customer,
        document_type: type,
        total,
        paid,
        status: effectiveStatus,
        issue_date: issueDate,
        snapshot,
      }, { onConflict: "user_id,document_number" });
      notify(error ? "Saved locally - cloud sync failed" : "Saved securely to Supabase");
    } else {
      notify("Document saved locally");
    }
  };

  const editDocument = (document: DocumentRecord) => {
    const s = document.snapshot || {};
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
    setCustomNumber(document.id);
    setActive("create");
    notify("Document loaded for editing");
  };

  const downloadPdf = async () => {
    if (!invoiceRef.current) return;
    setSaving(true);
    try {
      const html2canvas = (await import("html2canvas")).default;
      const { jsPDF } = await import("jspdf");
      const canvas = await html2canvas(invoiceRef.current, {
        scale: window.innerWidth < 600 ? 1.5 : 2,
        useCORS: true,
        backgroundColor: "#ffffff",
        logging: false,
        width: 794,
        height: 1123,
        windowWidth: 1200
      });
      const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
      const pageWidth = 210;
      const pageHeight = 297;
      let imageWidth = pageWidth;
      let imageHeight = canvas.height * imageWidth / canvas.width;
      if (imageHeight > pageHeight) {
        imageHeight = pageHeight;
        imageWidth = canvas.width * imageHeight / canvas.height;
      }
      const x = (pageWidth - imageWidth) / 2;
      pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", x, 0, imageWidth, imageHeight, undefined, "FAST");
      pdf.save(`${effectiveNumber}-${customer.replace(/\s+/g, "-")}-A4.pdf`);
      notify("A4 PDF downloaded");
    } finally { setSaving(false); }
  };

  const downloadPng = async () => {
    if (!invoiceRef.current) return;
    setSaving(true);
    try {
      const html2canvas = (await import("html2canvas")).default;
      const canvas = await html2canvas(invoiceRef.current, { scale: 3, useCORS: true, backgroundColor: "#ffffff", logging: false });
      const link = document.createElement("a");
      link.download = `${effectiveNumber}-${customer.replace(/\s+/g, "-")}-Photoshop.png`;
      link.href = canvas.toDataURL("image/png");
      link.click();
      notify("High-resolution Photoshop PNG downloaded");
    } finally { setSaving(false); }
  };

  const nav = [
    ["dashboard", "Dashboard", LayoutDashboard], ["create", "Create Document", FilePlus2],
    ["documents", "Documents", ReceiptText], ["customers", "Customers", UsersRound], ["settings", "Settings", Settings]
  ] as const;

  if (!authReady) return <div className="auth-loading"><div className="auth-spinner"/><p>Connecting securely...</p></div>;
  if (!user) return <AuthScreen />;

  return (
    <div className="app-shell">
      {toast && <div className="toast"><Check size={18}/>{toast}</div>}
      <aside className={`sidebar ${mobileMenu ? "open" : ""}`}>
        <div className="brand"><img src="/logo.webp" alt="Harsh Apex"/><div><strong>HARSH APEX</strong><span>BILLING STUDIO</span></div><button className="close-mobile" onClick={() => setMobileMenu(false)}><X/></button></div>
        <nav>{nav.map(([id, label, Icon]) => <button key={id} className={active === id ? "active" : ""} onClick={() => { setActive(id); setMobileMenu(false); }}><Icon size={19}/><span>{label}</span></button>)}</nav>
        <div className="sidebar-card"><div className="pulse-dot"/><strong>All systems ready</strong><span>Local auto-save enabled</span></div>
        <div className="sidebar-user"><div className="avatar">CH</div><div><strong>{user.email?.split("@")[0] || "Administrator"}</strong><span>Cloud connected</span></div><button onClick={()=>supabase.auth.signOut()}>Sign out</button></div>
      </aside>
      <main>
        <header className="topbar"><button className="menu" onClick={() => setMobileMenu(true)}><Menu/></button><div><h1>{active === "create" ? "Document Studio" : active[0].toUpperCase() + active.slice(1)}</h1><p>Harsh Apex Digital Solutions</p></div><button className="primary" onClick={() => setActive("create")}><Plus size={18}/>New Document</button></header>

        {active === "dashboard" && <section className="page dashboard-page">
          <div className="welcome"><div><span className="eyebrow">BUSINESS OVERVIEW</span><h2>Good day, Chamilka.</h2><p>Track every quotation, invoice and payment from one clean workspace.</p></div><button onClick={() => setActive("create")}><FilePlus2/>Create document</button></div>
          <div className="stats">
            <Stat icon={CircleDollarSign} label="Total invoiced" value={`LKR ${money(docs.reduce((s,d)=>s+d.total,0))}`} hint="All documents" tone="blue"/>
            <Stat icon={WalletCards} label="Payments received" value={`LKR ${money(docs.reduce((s,d)=>s+d.paid,0))}`} hint="Recorded payments" tone="green"/>
            <Stat icon={Clock3} label="Outstanding" value={`LKR ${money(docs.reduce((s,d)=>s+Math.max(d.total-d.paid,0),0))}`} hint="Pending collection" tone="amber"/>
            <Stat icon={FileText} label="Documents" value={String(docs.length)} hint="Invoices & quotations" tone="purple"/>
          </div>
          <div className="grid-two"><div className="panel"><PanelTitle title="Recent documents" sub="Your latest billing activity"/><DocumentTable docs={docs.slice(0,5)} onEdit={editDocument}/></div><div className="panel quick"><PanelTitle title="Quick actions" sub="Start your most common tasks"/><button onClick={()=>{setType("Quotation");setActive("create")}}><span><FileText/></span><div><strong>New quotation</strong><small>Prepare a project estimate</small></div></button><button onClick={()=>{setType("Advance Payment Invoice");setActive("create")}}><span><ReceiptText/></span><div><strong>Advance invoice</strong><small>Request an upfront payment</small></div></button><button onClick={()=>setActive("customers")}><span><UserRound/></span><div><strong>Add customer</strong><small>Save new client details</small></div></button></div></div>
        </section>}

        {active === "create" && <section className="page create-page">
          <div className="studio-toolbar"><div><span className="eyebrow">LIVE DOCUMENT BUILDER</span><h2>Create a polished document</h2></div><div><button className="secondary" onClick={saveDocument}><Save size={17}/>Save</button><button className="primary" onClick={downloadPdf} disabled={saving}><Download size={17}/>{saving ? "Generating..." : "Download A4 PDF"}</button><button className="secondary" onClick={downloadPng} disabled={saving}><Download size={17}/>PNG</button></div></div><div className="export-note"><strong>A4 PDF:</strong> direct mobile download in standard 210 × 297 mm invoice size. <strong>PNG:</strong> optional high-resolution image export.</div>
          <div className="builder-layout"><div className="form-panel">
            <FormSection title="Document details"><div className="field-grid"><Field label="Document type"><select value={type} onChange={e=>setType(e.target.value as DocType)}><option>Quotation</option><option>Advance Payment Invoice</option><option>Full Payment Invoice</option><option>Payment Receipt</option></select></Field><Field label="Payment status"><select value={status} onChange={e=>setStatus(e.target.value as Status)}><option>Pending</option><option>Partially Paid</option><option>Paid</option><option>Unpaid</option><option>Overdue</option></select></Field><Field label="Issue date"><input type="date" value={issueDate} onChange={e=>setIssueDate(e.target.value)}/></Field><Field label="Due date"><input type="date" value={dueDate} onChange={e=>setDueDate(e.target.value)}/></Field><Field label="Custom document number"><input value={customNumber} onChange={e=>setCustomNumber(e.target.value)} placeholder={nextNumber}/></Field></div></FormSection>
            <FormSection title="PDF branding & company"><div className="field-grid"><Field label="Business name"><input value={businessName} onChange={e=>setBusinessName(e.target.value)}/></Field><Field label="Website"><input value={businessWebsite} onChange={e=>setBusinessWebsite(e.target.value)}/></Field><Field label="Phone"><input value={businessPhone} onChange={e=>setBusinessPhone(e.target.value)}/></Field><Field label="Email"><input value={businessEmail} onChange={e=>setBusinessEmail(e.target.value)}/></Field><Field label="Signer name"><input value={signerName} onChange={e=>setSignerName(e.target.value)}/></Field><Field label="Signer title"><input value={signerTitle} onChange={e=>setSignerTitle(e.target.value)}/></Field></div><Field label="Header message"><textarea value={brandMessage} onChange={e=>setBrandMessage(e.target.value)}/></Field><Field label="Terms & conditions - one item per line"><textarea value={terms} onChange={e=>setTerms(e.target.value)}/></Field><div className="signature-upload"><label><span>PDF LOGO</span><input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>handleLogo(e.target.files?.[0])}/></label>{customLogo&&<div><img src={customLogo} alt="Uploaded logo"/><button type="button" onClick={()=>{setCustomLogo("");localStorage.removeItem("harsh-apex-custom-logo")}}>Use default</button></div>}</div></FormSection>
            <FormSection title="Customer"><div className="field-grid"><Field label="Customer / Company"><input value={customer} onChange={e=>setCustomer(e.target.value)}/></Field><Field label="Website"><input value={website} onChange={e=>setWebsite(e.target.value)}/></Field><Field label="Phone / WhatsApp"><input value={phone} onChange={e=>setPhone(e.target.value)} placeholder="077 066 3154"/></Field><Field label="Email"><input value={email} onChange={e=>setEmail(e.target.value)} placeholder="client@email.com"/></Field></div></FormSection>
            <FormSection title="Services & items"><div className="item-editor">{items.map((item,index)=><div className="edit-item" key={item.id}><span className="item-no">{index+1}</span><div><input value={item.name} onChange={e=>updateItem(item.id,"name",e.target.value)}/><input className="muted-input" value={item.description} onChange={e=>updateItem(item.id,"description",e.target.value)} placeholder="Short description"/></div><input className="qty-input" type="number" min="1" value={item.qty} onChange={e=>updateItem(item.id,"qty",Number(e.target.value))}/><input className="price-input" type="number" min="0" value={item.price} onChange={e=>updateItem(item.id,"price",Number(e.target.value))}/><button onClick={()=>setItems(items.filter(i=>i.id!==item.id))}><Trash2 size={17}/></button></div>)}<button className="add-line" onClick={addItem}><Plus size={16}/>Add line item</button></div></FormSection>
            <FormSection title="Additional details"><div className="field-grid"><Field label="Installation details"><textarea value={installationDetails} onChange={e=>setInstallationDetails(e.target.value)} placeholder="Setup, installation location, requirements..."/></Field><Field label="Serial / License details"><textarea value={serialDetails} onChange={e=>setSerialDetails(e.target.value)} placeholder="Serial numbers or license information..."/></Field><Field label="Software details"><textarea value={softwareDetails} onChange={e=>setSoftwareDetails(e.target.value)} placeholder="Software, modules, versions and access..."/></Field><Field label="Warranty / Delivery"><textarea value={warrantyDetails} onChange={e=>setWarrantyDetails(e.target.value)} placeholder="Warranty period and delivery terms..."/></Field></div></FormSection>
            <FormSection title="Payment"><div className="field-grid"><Field label="Advance percentage"><input type="number" value={advancePct} onChange={e=>setAdvancePct(Number(e.target.value))}/></Field><Field label="Amount paid (LKR)"><input type="number" value={paid} onChange={e=>setPaid(Number(e.target.value))}/></Field></div><Field label="Notes"><textarea value={notes} onChange={e=>setNotes(e.target.value)}/></Field><div className="signature-upload"><label><span>YOUR SIGNATURE</span><input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>handleSignature(e.target.files?.[0])}/></label>{signature&&<div><img src={signature} alt="Uploaded signature"/><button type="button" onClick={()=>{setSignature("");localStorage.removeItem("harsh-apex-signature")}}>Remove</button></div>}</div></FormSection>
          </div><div className="preview-wrap"><span className="preview-label">LIVE A4 PREVIEW</span><InvoicePreview ref={invoiceRef} data={{customer,website,email,phone,type,status,issueDate,dueDate,items,total,paid,advance,advancePct,due,nextNumber:effectiveNumber,notes,signature,installationDetails,serialDetails,softwareDetails,warrantyDetails,businessName,businessWebsite,businessPhone,businessEmail,signerName,signerTitle,brandMessage,terms,customLogo}}/></div></div>
        </section>}

        {active === "documents" && <section className="page"><div className="panel"><PanelTitle title="All documents" sub="Invoices, quotations and receipts saved on this device"/><div className="search"><Search size={18}/><input placeholder="Search documents..."/></div><DocumentTable docs={docs} onEdit={editDocument}/></div></section>}
        {active === "customers" && <EmptyPage icon={UsersRound} title="Customer directory" text="Customer profiles are created automatically when you save documents." action={()=>setActive("create")}/>} 
        {active === "settings" && <section className="page settings-page"><div className="panel settings-panel"><PanelTitle title="Business settings" sub="Default company information securely synced to every device"/><div className="settings-grid"><Field label="Business name"><input value={businessName} onChange={e=>setBusinessName(e.target.value)}/></Field><Field label="Website"><input value={businessWebsite} onChange={e=>setBusinessWebsite(e.target.value)}/></Field><Field label="Phone"><input value={businessPhone} onChange={e=>setBusinessPhone(e.target.value)}/></Field><Field label="Email"><input type="email" value={businessEmail} onChange={e=>setBusinessEmail(e.target.value)}/></Field></div><button className="primary" onClick={saveBusinessSettings}>Save settings to cloud</button></div><AccountSecurity notify={notify}/></section>}
      </main>
    </div>
  );
}

function Stat({icon:Icon,label,value,hint,tone}:{icon:any,label:string,value:string,hint:string,tone:string}){return <div className="stat"><span className={`stat-icon ${tone}`}><Icon/></span><div><p>{label}</p><strong>{value}</strong><small>{hint}</small></div></div>}
function PanelTitle({title,sub}:{title:string,sub:string}){return <div className="panel-title"><div><h3>{title}</h3><p>{sub}</p></div><button><ChevronDown size={18}/></button></div>}
function FormSection({title,children}:{title:string,children:React.ReactNode}){return <div className="form-section"><h3>{title}</h3>{children}</div>}
function Field({label,children}:{label:string,children:React.ReactNode}){return <label className="field"><span>{label}</span>{children}</label>}
function DocumentTable({docs,onEdit}:{docs:DocumentRecord[];onEdit:(document:DocumentRecord)=>void}){return <div className="table-wrap"><table><thead><tr><th>Document</th><th>Customer</th><th>Total</th><th>Status</th><th>Date</th><th>Action</th></tr></thead><tbody>{docs.map(d=><tr key={d.id}><td><strong>{d.id}</strong><small>{d.type}</small></td><td>{d.customer}</td><td>LKR {money(d.total)}</td><td><span className={`badge ${d.status.toLowerCase().replace(" ","-")}`}>{d.status}</span></td><td>{d.date}</td><td><button className="edit-action" onClick={()=>onEdit(d)}>Edit</button></td></tr>)}</tbody></table></div>}
function EmptyPage({icon:Icon,title,text,action}:{icon:any,title:string,text:string,action:()=>void}){return <section className="page empty"><span><Icon/></span><h2>{title}</h2><p>{text}</p><button className="primary" onClick={action}><Plus/>Create document</button></section>}

import { forwardRef } from "react";
const InvoicePreview = forwardRef<HTMLDivElement,{data:any}>(({data},ref)=>{
  const title = data.type.toUpperCase();
  return <div className="invoice" ref={ref}>
    <div className="inv-hero"><img src={data.customLogo||"/logo.webp"}/><div className="inv-message">{data.brandMessage}</div><div className="inv-art"><i/><b/></div></div>
    <div className="inv-head"><div><h1>{title}</h1><p>#{data.nextNumber}</p></div><dl><dt>Issue Date</dt><dd>{data.issueDate}</dd><dt>Invoice Type</dt><dd>{data.type}</dd><dt>Payment Status</dt><dd>{data.status}</dd>{data.dueDate&&<><dt>Due Date</dt><dd>{data.dueDate}</dd></>}</dl></div>
    <div className="inv-parties"><div><span>PREPARED FOR</span><strong>{data.customer||"Customer name"}</strong><p>{data.website}</p><p>{data.phone}</p></div><div><span>FROM</span><strong>{data.businessName}</strong><p>{data.businessWebsite}</p><p>{data.businessPhone}</p></div></div>
    <div className="inv-table"><div className="inv-row inv-th"><span>#</span><span>DESCRIPTION</span><span>QTY</span><span>UNIT PRICE</span><span>AMOUNT</span></div>{data.items.map((item:Item,index:number)=><div className="inv-row" key={item.id}><span>{index+1}</span><span><strong>{item.name}</strong><small>{item.description}</small></span><span>{item.qty}</span><span>{item.price===0?"FREE":money(item.price)}</span><span>{item.price===0?"FREE":money(item.qty*item.price)}</span></div>)}</div>
    <div className="inv-summary"><div><h3>PAYMENT SUMMARY</h3><p><span>Total Project Value</span><strong>LKR {money(data.total)}</strong></p><p><span>Advance ({data.advancePct}%)</span><strong>LKR {money(data.advance)}</strong></p><p><span>Amount Paid</span><strong>LKR {money(data.paid)}</strong></p><p><span>Remaining Balance</span><strong>LKR {money(data.due)}</strong></p></div><div className="amount-card"><span>{data.customer} - {data.type}</span><h3>{data.type==="Quotation"?"TOTAL ESTIMATE":data.due===0?"PAYMENT COMPLETE":`${data.advancePct}% ADVANCE PAYMENT`}</h3><div><b>AMOUNT DUE</b><strong>LKR {money(data.type==="Advance Payment Invoice"?data.advance:data.due||data.total)}</strong></div></div></div>
    {(data.installationDetails||data.serialDetails||data.softwareDetails||data.warrantyDetails)&&<div className="inv-extra"><h3>PROJECT / INSTALLATION DETAILS</h3><div>{data.installationDetails&&<p><b>Installation</b><span>{data.installationDetails}</span></p>}{data.serialDetails&&<p><b>Serial / License</b><span>{data.serialDetails}</span></p>}{data.softwareDetails&&<p><b>Software</b><span>{data.softwareDetails}</span></p>}{data.warrantyDetails&&<p><b>Warranty / Delivery</b><span>{data.warrantyDetails}</span></p>}</div></div>}
    <div className="inv-bottom"><div><h3>TERMS & CONDITIONS</h3><ol>{String(data.terms||"").split("\n").filter(Boolean).map((term:string,index:number)=><li key={index}>{term}</li>)}</ol><p>{data.notes}</p></div><div className="signature">{data.signature?<img src={data.signature} alt="Signature"/>:<em>Chamilka</em>}<strong>{data.signerName}</strong><span>{data.signerTitle}</span><span>{data.businessName}</span></div></div>
    <div className="inv-services"><span>Websites & E-Commerce</span><span>AI WhatsApp Sales Bots</span><span>Cloud POS & Billing</span><span>UI/UX & Graphic Design</span></div>
    <footer><div><strong>{data.businessWebsite}</strong><span>{data.businessPhone}</span><span>{data.businessEmail}</span></div><b>LET&apos;S BUILD SOMETHING<br/>AMAZING TOGETHER</b></footer>
  </div>
});
InvoicePreview.displayName="InvoicePreview";



function AccountSecurity({notify}:{notify:(message:string)=>void}){
  const [newPassword,setNewPassword]=useState("");
  const [busy,setBusy]=useState(false);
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
  return <form className="panel security-panel" onSubmit={changePassword}><PanelTitle title="Account security" sub="Change the temporary password after signing in"/><Field label="New password"><input type="password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder="Minimum 8 characters" minLength={8} autoComplete="new-password" required/></Field><button className="primary" disabled={busy}>{busy?"Updating...":"Update password"}</button></form>
}

function AuthScreen(){
  const [email,setEmail]=useState("");
  const [password,setPassword]=useState("");
  const [mode,setMode]=useState<"login"|"signup">("login");
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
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
  return <div className="auth-page"><div className="auth-brand"><img src="/logo.webp" alt="Harsh Apex"/><span>HARSH APEX</span><small>BILLING STUDIO</small></div><form className="auth-card" onSubmit={submit}><span className="eyebrow">SECURE CLOUD ACCESS</span><h1>{mode==="login"?"Welcome back":"Create your account"}</h1><p>Your invoices and quotations will sync securely across your devices.</p><label>Email<input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@email.com" required/></label><label>Password<input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Minimum 6 characters" minLength={6} required/></label>{message&&<div className="auth-message">{message}</div>}<button className="primary" disabled={busy}>{busy?"Please wait...":mode==="login"?"Sign in securely":"Create account"}</button><button type="button" className="auth-switch" onClick={()=>{setMode(mode==="login"?"signup":"login");setMessage("")}}>{mode==="login"?"New here? Create an account":"Already have an account? Sign in"}</button></form></div>
}
