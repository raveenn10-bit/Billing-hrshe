// Integration test of the CRM pipeline with an in-memory Supabase fake and mocked Gemini.
// Run: npx tsx scripts/test-crm.ts
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { analyzeConversation, describeMedia, generateQuotation, onNewMessage } from "../src/lib/crm-intel";
import { mergeFields, applyStage, normalizePhone, isTrivial } from "../src/lib/crm-merge";
import { parsePrice, resolvePricing } from "../src/lib/crm-money";
import { calcTotals } from "../src/lib/quote-math";
import { queueAutoReply, filterOutbox, cancelPendingAutoReplies } from "../src/lib/auto-reply";

const tables: Record<string, any[]> = { ai_settings: [], conversations: [], messages: [], crm_profiles: [], whatsapp_leads: [], follow_ups: [], ai_usage: [], activity_logs: [], knowledge_base: [], quotation_drafts: [] };
const UNIQUE: Record<string, string[][]> = { messages: [["external_message_id"]], crm_profiles: [["user_id", "phone"]], conversations: [["user_id", "wa_id"]] };
class Q {
  f: Array<(r: any) => boolean> = []; op = "select"; payload: any; onConflict?: string; one = 0; ord?: [string, boolean]; lim?: number; head = false; ret = false;
  constructor(public t: string) {}
  select(_c?: string, o?: any) { if (this.op === "select") this.op = "select"; else this.ret = true; if (o?.head) this.head = true; return this; }
  eq(k: string, v: any) { this.f.push(r => r[k] === v); return this; } neq(k: string, v: any) { this.f.push(r => r[k] !== v); return this; }
  gt(k: string, v: any) { this.f.push(r => r[k] > v); return this; } gte(k: string, v: any) { this.f.push(r => r[k] >= v); return this; }
  lt(k: string, v: any) { this.f.push(r => r[k] < v); return this; } lte(k: string, v: any) { this.f.push(r => r[k] <= v); return this; }
  is(k: string, v: any) { this.f.push(r => (r[k] ?? null) === v); return this; } in(k: string, v: any[]) { this.f.push(r => v.includes(r[k])); return this; }
  not(k: string, _o: string, v: string) { const l = v.replace(/[()]/g, "").split(","); this.f.push(r => !l.includes(r[k])); return this; }
  order(k: string, o?: any) { this.ord = [k, o?.ascending !== false]; return this; } limit(n: number) { this.lim = n; return this; } range(a: number, b: number) { this.off = a; this.lim = b - a + 1; return this; } off = 0;
  maybeSingle() { this.one = 1; return this; } single() { this.one = 1; return this; }
  insert(p: any) { this.op = "insert"; this.payload = p; return this; } update(p: any) { this.op = "update"; this.payload = p; return this; }
  upsert(p: any, o?: any) { this.op = "upsert"; this.payload = p; this.onConflict = o?.onConflict; return this; } delete() { this.op = "delete"; return this; }
  then(res: any, rej: any) { return Promise.resolve(this.exec()).then(res, rej); }
  exec(): any {
    const T = tables[this.t] ||= [];
    const dup = (row: any) => (UNIQUE[this.t] || []).some(keys => T.some(r => r !== row && keys.every(k => row[k] != null && r[k] === row[k])));
    if (this.op === "insert") { const row = { id: randomUUID(), created_at: new Date().toISOString(), ...this.payload }; if (dup(row)) return { data: null, error: { code: "23505" } }; T.push(row); return { data: row, error: null }; }
    if (this.op === "upsert") { const keys = (this.onConflict || "id").split(","); const ex = T.find(r => keys.every(k => r[k] === this.payload[k])); if (ex) { Object.assign(ex, this.payload); return { data: ex, error: null }; } const row = { id: randomUUID(), created_at: new Date().toISOString(), ...this.payload }; T.push(row); return { data: row, error: null }; }
    let rows = T.filter(r => this.f.every(f => f(r)));
    if (this.op === "update") { rows.forEach(r => Object.assign(r, this.payload)); return { data: rows[0] || null, error: null }; }
    if (this.op === "delete") { tables[this.t] = T.filter(r => !rows.includes(r)); return { error: null }; }
    if (this.ord) { const [k, asc] = this.ord; rows = [...rows].sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (asc ? 1 : -1)); }
    if (this.lim) rows = rows.slice(this.off, this.off + this.lim);
    if (this.head) return { count: rows.length, data: null, error: null };
    return this.one ? { data: rows[0] || null, error: null } : { data: rows, error: null };
  }
}
const db: any = { from: (t: string) => new Q(t) };

// ---- Gemini mock ----
let calls = 0, outbound = 0; const next: any[] = []; const replyNext: any[] = [];
process.env.GEMINI_API_KEY = "test";
(globalThis as any).fetch = async (url: string, init: any) => {
  if (!String(url).includes("generativelanguage")) { outbound++; throw new Error("unexpected network " + url); }
  calls++; const body = JSON.parse(init.body); const prompt = body.contents[0].parts[0].text as string;
  const out = prompt.includes("automated sales assistant") ? (replyNext.shift() ?? { reply: "Hello! I'm Harsh Apex AI assistant. Please share your requirements.", isLead: true, customer: {}, summary: "x" }) : prompt.includes("Transcribe") ? { text: "මට online shop එකක් ඕන, payments එක්ක" } : next.shift();
  return { ok: true, status: 200, json: async () => ({ usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50 }, candidates: [{ content: { parts: [{ text: typeof out === "string" ? out : JSON.stringify(out) }] } }] }) };
};
const OWNER = "owner-1"; let tick = Date.now() - 3600_000;
const conv = (wa: string) => { const c: any = { id: randomUUID(), user_id: OWNER, wa_id: wa, customer_name: "Customer", ignored: false, analysis: {}, analysis_pending: false, last_message_at: new Date().toISOString() }; tables.conversations.push(c); return c; };
const msg = (c: any, body: string, direction = "inbound") => { const m = { id: randomUUID(), user_id: OWNER, conversation_id: c.id, direction, body, message_type: "text", created_at: new Date(tick += 60000).toISOString(), external_message_id: randomUUID() }; tables.messages.push(m); return m; };
const F = (value: string, src: string[], type = "customer_statement", confidence = 0.9) => ({ value, confidence, sources: src, source_type: type });
const P = (raw_text: string, kind: string, by: string, source: string, agreed_by_both = false) => ({ raw_text, kind, by, source, agreed_by_both });
const A = (o: any) => ({ is_business: true, category: "E-commerce", intent: "buy website", lead_score: 80, interest: "high", summary: "s", requirements: [{ item: "E-commerce website with WhatsApp integration", status: "confirmed", sources: ["n1"] }], services: [], price_mentions: [], agreement_detected: true, quotation_requested: false, missing_info: [], open_questions: [], next_action: "Send quotation", quotation_readiness: 90, project_title: "E-commerce website with WhatsApp integration", stage_suggestion: "", stage_evidence: "", follow_up: { needed: false, reason: "", due_in_hours: 24 }, fields: {}, ...o });
const draftsOf = (pid: string) => tables.quotation_drafts.filter(d => d.profile_id === pid);
const latest = (pid: string) => draftsOf(pid).sort((a, b) => b.version - a.version)[0];
const profileOf = (c: any) => tables.crm_profiles.find(p => p.conversation_id === c.id);
let pass = 0; const ok = (name: string, fn: () => void) => { fn(); pass++; console.log("✓", name); };

const main = async () => {
  // 1. Customer agrees to LKR 30,000 (Singlish)
  const c1 = conv("94771111111");
  msg(c1, "Mata e-commerce website ekak ona WhatsApp integration ekka. Mama Nimal, Nimal Stores");
  msg(c1, "Ekata Rs.30,000 yi. Advance 50% ona.", "outbound");
  msg(c1, "Hari, 30000kata karamu");
  next.push(A({ fields: { name: F("Nimal", ["n1"]), business_name: F("Nimal Stores", ["n1"]), email: F("", []) }, price_mentions: [P("Rs.30,000", "initial_offer", "business", "n2"), P("50%", "advance_percent", "business", "n2"), P("30000kata karamu", "final_agreed", "customer", "n3", true)] }));
  await analyzeConversation(db, OWNER, c1.id);
  const p1 = profileOf(c1), d1 = latest(p1.id);
  ok("agreed LKR 30,000 → unit price 30,000, qty 1, total 30,000", () => { assert.equal(d1.data.items[0].price, 30000); assert.equal(d1.data.items[0].qty, 1); assert.equal(d1.data.total, 30000); assert.equal(d1.data.items[0].name, "E-commerce website with WhatsApp integration"); assert.equal(d1.price_status, "confirmed"); });
  ok("advance 50% = 15,000, paid 0, balance 30,000, status Pending", () => { assert.equal(d1.data.advance_percent, 50); assert.equal(d1.data.advance, 15000); assert.equal(d1.data.paid, 0); assert.equal(d1.data.balance, 30000); assert.equal(d1.data.payment_status, "Pending"); });
  ok("email / address unavailable → empty, warned (not invented)", () => { assert.equal(d1.data.customer.email, ""); assert.equal(d1.data.customer.address, ""); assert.ok(d1.data.warnings.some((w: string) => /email/i.test(w))); });
  ok("item is never FREE when it has a price", () => assert.equal(d1.data.items[0].free, false));
  ok("admin notification logged", () => assert.ok(tables.activity_logs.some(a => a.action === "ai_quotation_ready")));

  // 2. Earlier 40,000, final agreed 30,000
  const c2 = conv("94772222222");
  msg(c2, "POS system ekak ona. Kasun, Kasun Hardware, kasun@hw.lk, Galle"); msg(c2, "Full system eka LKR 40,000", "outbound"); msg(c2, "40 wadi, 30k kata denna puluwanda?"); msg(c2, "Hari 30,000kata karamu", "outbound"); msg(c2, "Ela, confirm");
  next.push(A({ category: "POS Systems", project_title: "POS System", fields: { name: F("Kasun", ["n1"]), business_name: F("Kasun Hardware", ["n1"]), email: F("kasun@hw.lk", ["n1"]), address: F("Galle", ["n1"]) }, price_mentions: [P("LKR 40,000", "initial_offer", "business", "n2"), P("30k", "counter_offer", "customer", "n3"), P("30,000kata karamu", "final_agreed", "business", "n4", true)] }));
  await analyzeConversation(db, OWNER, c2.id);
  const p2 = profileOf(c2), d2 = latest(p2.id);
  ok("latest agreed price wins over earlier 40,000 offer", () => { assert.equal(d2.data.total, 30000); assert.equal(p2.pricing.initial_offer, 40000); assert.equal(p2.pricing.final_agreed, 30000); });
  ok("advance defaults to business setting 50% when not stated", () => assert.equal(d2.data.advance, 15000));
  ok("two customers keep their own details (no mixing)", () => { assert.equal(d2.data.customer.business, "Kasun Hardware"); assert.equal(d2.data.customer.email, "kasun@hw.lk"); assert.equal(d1.data.customer.business, "Nimal Stores"); assert.notEqual(d1.data.customer.phone, d2.data.customer.phone); });

  // 3. Unverified payment claim → not paid; verified 15,000 → paid
  msg(c2, "Advance eka 15000 dammma"); tables.conversations.find(c => c.id === c2.id).last_analysis_at = new Date(Date.now() - 120000).toISOString();
  next.push(A({ category: "POS Systems", project_title: "POS System", price_mentions: [P("15000", "payment", "customer", "n1")] }));
  await analyzeConversation(db, OWNER, c2.id);
  const d2b = latest(p2.id);
  ok("customer payment claim is NOT counted as paid", () => { assert.equal(d2b.data.paid, 0); assert.equal(d2b.data.balance, 30000); assert.ok(d2b.data.warnings.some((w: string) => /Unverified payment/.test(w))); assert.equal(profileOf(c2).pricing.final_agreed, 30000); });
  profileOf(c2).payments[0].verified = true;
  await generateQuotation(db, OWNER, p2.id, { title: "POS System" });
  const d2c = latest(p2.id);
  ok("verified LKR 15,000 advance → paid 15,000, balance 15,000, Partially Paid", () => { assert.equal(d2c.data.paid, 15000); assert.equal(d2c.data.balance, 15000); assert.equal(d2c.data.payment_status, "Partially Paid"); assert.equal(d2c.data.advance, 15000); });
  const before = draftsOf(p2.id).length; await generateQuotation(db, OWNER, p2.id, { title: "POS System" });
  ok("idempotent: same agreement does not create duplicate quotation", () => assert.equal(draftsOf(p2.id).length, before));

  // 4. Quotation requested without confirmed price
  const c3 = conv("94773333333"); msg(c3, "Website ekak hadanna kiyada? Quotation ekak ewanna");
  next.push(A({ category: "Website Development", project_title: "Business Website", agreement_detected: false, quotation_requested: true, price_mentions: [] }));
  await analyzeConversation(db, OWNER, c3.id);
  const d3 = latest(profileOf(c3).id);
  ok("no confirmed price → needs admin confirmation, not 0/FREE", () => { assert.equal(d3.price_status, "needs_confirmation"); assert.equal(d3.data.items[0].free, false); assert.equal(d3.data.items[0].needs_price_confirmation, true); assert.ok(/Agreed price unknown/.test(d3.data.warnings[0])); });

  // 5. Hallucinated price (not in message) is rejected; invalid Gemini output writes nothing
  const c4 = conv("94774444444"); msg(c4, "Logo ekak ona, ganan kiyada?");
  next.push(A({ category: "Graphic Design", price_mentions: [P("Rs. 99,000", "final_agreed", "customer", "n1", true)] }));
  await analyzeConversation(db, OWNER, c4.id);
  ok("price text not present in the message is ignored", () => assert.equal(profileOf(c4).pricing.final_agreed, null));
  const c5 = conv("94775555555"); msg(c5, "Need ERP"); next.push("not json at all");
  const r5: any = await analyzeConversation(db, OWNER, c5.id);
  ok("invalid AI output rejected by Zod, nothing written", () => { assert.equal(r5.ok, false); assert.equal(profileOf(c5), undefined); });

  // 6. Duplicates, Sinhala/Singlish parsing, maths parity, misc
  const dupe = await db.from("messages").insert({ external_message_id: tables.messages[0].external_message_id });
  ok("duplicate incoming WhatsApp message rejected (23505)", () => assert.equal(dupe.error.code, "23505"));
  ok("Sinhala / Singlish / English price parsing", () => {
    const cases: Array<[string, number]> = [["30000", 30000], ["30,000", 30000], ["Rs.30,000", 30000], ["30k", 30000], ["රුපියල් තිස් දහසක්", 30000], ["30000kata karamu", 30000], ["30කට කරමු", 30000], ["thispan dahak", 35000], ["හතළිස් දාහට", 40000], ["1.5 lakh", 150000]];
    for (const [t, v] of cases) assert.equal(parsePrice(t)?.amount, v, t);
    assert.equal(parsePrice("50%"), null);
  });
  ok("inferred '30කට' needs confirmation", () => { const r = resolvePricing([{ raw_text: "30කට කරමු", kind: "final_agreed", by: "customer", agreed_by_both: true, source: "m", order: 1 }]); assert.equal(r.final_agreed, 30000); assert.ok(r.uncertain.length); });
  ok("A4 PDF / editor / draft use the same maths", () => {
    const src = readFileSync("src/components/BillingApp.tsx", "utf8");
    assert.ok(src.includes("calcTotals(items, advancePct, paid)")); assert.ok(src.includes('item.price===0&&item.free!==false?"FREE"')); assert.ok(src.includes("useState(0); // never assume a payment"));
    const t = calcTotals(d2c.data.items, d2c.data.advance_percent, d2c.data.paid); assert.equal(t.total, d2c.data.total); assert.equal(t.due, d2c.data.balance); assert.equal(t.advance, d2c.data.advance);
  });
  msg(c1, "ok 👍"); const b0 = calls; c1.last_analysis_at = new Date(Date.now() - 120000).toISOString(); await analyzeConversation(db, OWNER, c1.id);
  ok("trivial message skips Gemini (cost control)", () => assert.equal(calls, b0));
  ok("phone normalisation / stage rules / trivial", () => { assert.equal(normalizePhone("077 111 1111"), "94771111111"); assert.equal(applyStage("Negotiating", "Advance paid").stage_suggestion, "Advance paid"); assert.ok(isTrivial("ස්තුතියි")); });
  ok("AI-suggestion source never stored", () => assert.equal(Object.keys(mergeFields({}, { name: F("X", ["n1"], "ai_suggestion") }, { n1: "m" }).fields).length, 0));
  const t = await describeMedia(db, OWNER, "audio", { mimeType: "audio/ogg", data: "AAAA" });
  ok("voice note transcribed", () => assert.match(t || "", /online shop/));
  tables.ai_settings.push({ user_id: OWNER, analysis_enabled: false, daily_request_limit: 100 });
  const c6 = conv("94776666666"); msg(c6, "Need a POS system for my shop, how much?"); const b1 = calls;
  await onNewMessage(db, OWNER, c6.id, { important: true });
  ok("AI OFF → no Gemini call", () => assert.equal(calls, b1));
  ok("analysis pipeline itself sends nothing", () => { assert.equal(outbound, 0); assert.equal(tables.messages.filter(m => m.status === "queued").length, 0); });

  // ---------- AI Auto Reply ON / OFF ----------
  const S = tables.ai_settings[0]; Object.assign(S, { analysis_enabled: true, daily_request_limit: 1000, mode: "manual", emergency_stop: false });
  let lk = 0; const live = (c: any, body: string) => { const m = msg(c, body); m.created_at = new Date(Date.now() + 1000 + (lk += 50)).toISOString(); return m; };
  const ar = conv("94778888888"); ar.channel = "baileys";
  const q = () => tables.messages.filter(m => m.metadata?.source === "ai-auto");
  let m1 = live(ar, "Website ekak hadanna ona, price kiyada?");
  let r: any = await queueAutoReply(db, OWNER, ar.id, m1.id, m1.body);
  ok("OFF (manual): no auto reply generated", () => { assert.equal(r.queued, false); assert.equal(q().length, 0); });
  S.mode = "auto";
  r = await queueAutoReply(db, OWNER, ar.id, m1.id, m1.body);
  ok("ON (auto): reply queued with 20 s delay", () => { assert.equal(r.queued, true); assert.equal(q().length, 1); assert.ok(Date.parse(q()[0].metadata.sendAfter) > Date.now()); });
  r = await queueAutoReply(db, OWNER, ar.id, m1.id, m1.body);
  ok("duplicate reply to the same message prevented", () => { assert.equal(q().length, 1); });
  let ob = await filterOutbox(db, OWNER, q());
  ok("not dispatched before the delay", () => assert.equal(ob.length, 0));
  q()[0].metadata.sendAfter = new Date(Date.now() - 1000).toISOString();
  ob = await filterOutbox(db, OWNER, q());
  ok("dispatched after the delay while ON", () => assert.equal(ob.length, 1));
  // business (owner / Meta AI Agent) answered meanwhile → cancel
  const m2 = live(ar, "Hi again, need e-commerce site"); const before2 = q().length;
  await queueAutoReply(db, OWNER, ar.id, m2.id, m2.body); const pend = q().find(x => x.metadata.inboundId === m2.id)!;
  const own = live(ar, "Hari, mama call karannam"); own.direction = "outbound";
  pend.metadata.sendAfter = new Date(Date.now() - 1000).toISOString();
  ob = await filterOutbox(db, OWNER, [pend]);
  ok("already answered by owner / Meta AI Agent → AI reply cancelled", () => { assert.equal(q().length, before2 + 1); assert.equal(ob.length, 0); assert.equal(pend.status, "cancelled"); });
  // OFF cancels pending immediately
  const m3 = live(ar, "Can you build a POS system? how much?"); await queueAutoReply(db, OWNER, ar.id, m3.id, m3.body);
  S.mode = "manual"; const nCancel = await cancelPendingAutoReplies(db, OWNER);
  ok("turning OFF cancels pending AI replies", () => { assert.ok(nCancel >= 1); assert.equal(q().filter(x => x.status === "queued").length, 0); });
  S.mode = "auto";
  const stale = q().find(x => x.metadata.inboundId === m3.id)!; stale.status = "queued"; stale.metadata.sendAfter = new Date(0).toISOString(); S.mode = "manual";
  ob = await filterOutbox(db, OWNER, [stale]);
  ok("OFF at dispatch time → never sent later", () => { assert.equal(ob.length, 0); assert.equal(stale.status, "cancelled"); });
  S.mode = "auto";
  // guards
  ar.human_takeover = true; const m4 = live(ar, "Need logo design price"); r = await queueAutoReply(db, OWNER, ar.id, m4.id, m4.body);
  ok("human takeover respected", () => assert.equal(r.queued, false)); ar.human_takeover = false;
  S.emergency_stop = true; const m5 = live(ar, "Need logo design quote"); r = await queueAutoReply(db, OWNER, ar.id, m5.id, m5.body);
  ok("emergency stop respected", () => assert.equal(r.queued, false)); S.emergency_stop = false;
  const pc = conv("94779999999"); pc.channel = "baileys"; const m6 = live(pc, "Amma, kawadada enne?"); r = await queueAutoReply(db, OWNER, pc.id, m6.id, m6.body);
  ok("personal / unrelated chat ignored", () => assert.equal(r.reason, "not business"));
  const m7 = live(ar, "ok 👍"); const c7 = calls; r = await queueAutoReply(db, OWNER, ar.id, m7.id, m7.body);
  ok("acknowledgement → no reply, no Gemini call", () => { assert.equal(r.reason, "trivial"); assert.equal(calls, c7); });
  replyNext.push("garbage, not json"); const m8 = live(ar, "Need ERP system price please"); r = await queueAutoReply(db, OWNER, ar.id, m8.id, m8.body);
  ok("Gemini failure fallback text is never auto-sent", () => assert.equal(r.queued, false));
  replyNext.push({ reply: "", isLead: false, customer: {}, summary: "" }); const m9 = live(ar, "Ela, website eka gana passe kiyannam"); r = await queueAutoReply(db, OWNER, ar.id, m9.id, m9.body);
  ok("Gemini decides no reply needed → nothing queued", () => assert.equal(r.queued, false));
  tables.whatsapp_leads.push({ id: "lead-ar", owner_id: OWNER, phone: ar.wa_id }); const m10 = live(ar, "Hello! I'm Harsh Apex AI assistant. Please share your requirements."); r = await queueAutoReply(db, OWNER, ar.id, m10.id, m10.body);
  ok("bot echo / reply loop prevented", () => assert.equal(r.reason, "echo"));
  const manualMsg = { id: randomUUID(), metadata: { source: "admin-approved" }, created_at: new Date(0).toISOString() }; S.mode = "manual";
  ob = await filterOutbox(db, OWNER, [manualMsg]);
  ok("manual replies still dispatched when Auto Reply is OFF", () => assert.equal(ob.length, 1));
  ok("no network sends from server code (worker dispatches)", () => assert.equal(outbound, 0));
  console.log(`\n${pass} checks passed · Gemini calls: ${calls}`);
};
main().catch(e => { console.error("✗ FAILED", e); process.exit(1); });
