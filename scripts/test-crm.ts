// Integration test of the CRM pipeline with an in-memory Supabase fake and mocked Gemini.
// Run: npx tsx scripts/test-crm.ts
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { analyzeConversation, describeMedia, generateQuotation, onNewMessage } from "../src/lib/crm-intel";
import { mergeFields, applyStage, validateQuotation, normalizePhone, isTrivial } from "../src/lib/crm-merge";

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
  order(k: string, o?: any) { this.ord = [k, o?.ascending !== false]; return this; } limit(n: number) { this.lim = n; return this; }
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
    if (this.lim) rows = rows.slice(0, this.lim);
    if (this.head) return { count: rows.length, data: null, error: null };
    return this.one ? { data: rows[0] || null, error: null } : { data: rows, error: null };
  }
}
const db: any = { from: (t: string) => new Q(t) };

// ---- Gemini mock ----
let calls = 0, outbound = 0; const next: any[] = [];
process.env.GEMINI_API_KEY = "test";
(globalThis as any).fetch = async (url: string, init: any) => {
  if (!String(url).includes("generativelanguage")) { outbound++; throw new Error("unexpected network " + url); }
  calls++; const body = JSON.parse(init.body); const prompt = body.contents[0].parts[0].text as string;
  const out = prompt.includes("Transcribe") ? { text: "මට online shop එකක් ඕන, payments එක්ක" } : next.shift();
  return { ok: true, status: 200, json: async () => ({ usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50 }, candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }] }) };
};
const OWNER = "owner-1"; let tick = Date.now() - 3600_000;
const conv = (wa: string) => { const c = { id: randomUUID(), user_id: OWNER, wa_id: wa, customer_name: "Kasun", ignored: false, analysis: {}, analysis_pending: false, last_message_at: new Date().toISOString() }; tables.conversations.push(c); return c; };
const msg = (c: any, body: string, direction = "inbound") => { const m = { id: randomUUID(), user_id: OWNER, conversation_id: c.id, direction, body, message_type: "text", created_at: new Date(tick += 60000).toISOString(), external_message_id: randomUUID() }; tables.messages.push(m); return m; };
const F = (value: string, src: string[], type = "customer_statement", confidence = 0.9) => ({ value, confidence, sources: src, source_type: type });
const analysis = (o: any) => ({ is_business: true, category: "Website Development", intent: "wants a website", lead_score: 72, interest: "high", summary: "Kasun wants a business website", requirements: [{ item: "5 page website", status: "requested", sources: ["n1"] }], missing_info: ["domain"], open_questions: ["hosting included?"], next_action: "Send quotation", quotation_readiness: 80, project_title: "Business Website", stage_suggestion: "Requirements collecting", stage_evidence: "", follow_up: { needed: true, reason: "Waiting for quotation", due_in_hours: 24 }, fields: {}, ...o });
let pass = 0; const ok = (name: string, fn: () => void) => { fn(); pass++; console.log("✓", name); };

const main = async () => {
  tables.knowledge_base.push({ id: "kb-web", user_id: OWNER, active: true, category: "Service package", title: "Business Website", content: "5 pages", approved_price: 65000 }, { id: "kb-adv", user_id: OWNER, active: true, category: "Advance payment policy", title: "Advance", content: "50% advance", approved_price: null });
  // 1. Sinhala/Singlish inquiry → profile + lead + follow-up + quotation draft
  const c1 = conv("94771234567");
  msg(c1, "මට business website එකක් hadanna ona. Budget 80000 witharai. Mama Kasun, Kasun Hardware");
  next.push(analysis({ fields: { name: F("Kasun", ["n1"]), business_name: F("Kasun Hardware", ["n1"]), budget: F("LKR 80,000", ["n1"]), quoted_price: F("50000", ["n1"], "customer_statement") } }));
  next.push({ project_title: "Business Website", scope: "5 page site", deliverables: ["Design"], items: [{ name: "Business Website", qty: 1, kb_id: "kb-web" }, { name: "Logo", qty: 1, kb_id: null }], discount: { kb_id: "invented" }, advance: { kb_id: "kb-adv", percent: 50 }, hosting_kb_id: "nope" });
  await analyzeConversation(db, OWNER, c1.id);
  const p = tables.crm_profiles[0];
  ok("Sinhala/Singlish extraction creates profile", () => { assert.equal(p.fields.name.value, "Kasun"); assert.equal(p.fields.budget.value, "LKR 80,000"); assert.equal(p.stage, "Quotation ready"); });
  ok("source message references mapped to real ids", () => assert.equal(p.fields.name.sources[0], tables.messages[0].id));
  ok("customer claim of a quoted price is not stored as business fact", () => assert.equal(p.fields.quoted_price, undefined));
  ok("lead + internal follow-up created", () => { assert.equal(tables.whatsapp_leads.length, 1); assert.equal(tables.follow_ups.length, 1); });
  const d1 = tables.quotation_drafts[0];
  ok("quotation draft uses KB price only, flags unknown, ignores invented discount", () => { assert.equal(d1.data.items[0].price, 65000); assert.equal(d1.data.items[1].price, 0); assert.ok(d1.data.items[1].needs_price_confirmation); assert.equal(d1.data.discount, 0); assert.equal(d1.data.advance, 32500); assert.equal(d1.data.hosting, ""); });

  // 2. requirement change → update same profile (no duplicates), change log
  p.fields.name.verified = true; p.fields.name.value = "Kasun Perera";
  msg(c1, "Business ekata online payments ekka e-commerce ekak karamu, products 50k witharai");
  msg(c1, "Price eka LKR 120,000. 50% advance.", "outbound");
  next.push(analysis({ category: "E-commerce", requirements: [{ item: "E-commerce with payments", status: "changed", sources: ["n1"] }], fields: { name: F("Kasun", ["n1"]), requested_service: F("E-commerce website", ["n1"]), quoted_price: F("LKR 120,000", ["n2"], "business_offer"), budget: F("LKR 100,000", ["n1"]) }, stage_suggestion: "Confirmed", stage_evidence: "customer said ok" }));
  next.push({ project_title: "x", items: [{ name: "Business Website", qty: 1, kb_id: "kb-web" }], advance: { kb_id: "kb-adv", percent: 50 } });
  tables.conversations[0].last_analysis_at = new Date(Date.now() - 120000).toISOString();
  await analyzeConversation(db, OWNER, c1.id);
  ok("no duplicate profile / lead", () => { assert.equal(tables.crm_profiles.length, 1); assert.equal(tables.whatsapp_leads.length, 1); assert.equal(tables.follow_ups.length, 1); });
  ok("verified field protected from AI overwrite", () => { assert.equal(p.fields.name.value, "Kasun Perera"); assert.ok(p.fields._pending_ai); });
  ok("business offer price accepted, change logged", () => { assert.equal(p.fields.quoted_price.value, "LKR 120,000"); assert.ok(p.change_log.some((c: any) => c.field === "budget")); assert.equal(p.category, "E-commerce"); });
  ok("financial stage needs manual approval", () => { assert.equal(p.stage_suggestion, "Confirmed"); assert.notEqual(p.stage, "Confirmed"); });
  ok("requirement change → new draft version, old superseded", () => { assert.equal(tables.quotation_drafts.length, 2); assert.equal(d1.status, "superseded"); assert.equal(tables.quotation_drafts[1].version, 2); });

  // 3. approved quotation never overwritten
  tables.quotation_drafts[1].status = "approved"; p.requirements = [{ item: "add blog", status: "requested" }];
  next.push({ items: [{ name: "Business Website", qty: 1, kb_id: "kb-web" }] });
  await generateQuotation(db, OWNER, p.id, { title: "Business Website" });
  ok("approved quotation kept, update suggested as new version", () => { assert.equal(tables.quotation_drafts[1].status, "approved"); assert.equal(tables.quotation_drafts[2].status, "suggested_update"); });

  // 4. trivial message → no Gemini call (incremental + cost control)
  msg(c1, "ok 👍"); const before = calls; tables.conversations[0].last_analysis_at = new Date(Date.now() - 120000).toISOString();
  await analyzeConversation(db, OWNER, c1.id);
  ok("trivial acknowledgement skips AI", () => assert.equal(calls, before));

  // 5. voice note transcription
  const t = await describeMedia(db, OWNER, "audio", { mimeType: "audio/ogg", data: "AAAA" });
  ok("voice note transcribed", () => assert.match(t || "", /online shop/));

  // 6. personal chat ignored
  const c2 = conv("94770000000"); msg(c2, "Amma, kawadada gedara enne?");
  next.push(analysis({ is_business: false })); await analyzeConversation(db, OWNER, c2.id);
  ok("personal chat ignored, no profile", () => { assert.equal(c2.ignored, true); assert.equal(tables.crm_profiles.length, 1); });

  // 7. controls: analysis off → no AI
  tables.ai_settings.push({ user_id: OWNER, analysis_enabled: false, daily_request_limit: 100 });
  const c3 = conv("94775555555"); msg(c3, "Need a POS system for my shop, how much?"); const b2 = calls;
  await onNewMessage(db, OWNER, c3.id, { important: true });
  ok("AI Analysis OFF stops Gemini calls", () => { assert.equal(calls, b2); assert.equal(c3.analysis_pending, true); });
  // 8. daily limit
  tables.ai_settings[0].analysis_enabled = true; tables.ai_settings[0].daily_request_limit = 1;
  await analyzeConversation(db, OWNER, c3.id);
  ok("daily usage limit enforced", () => assert.equal(calls, b2));
  tables.ai_settings[0].daily_request_limit = 100; tables.ai_settings[0].voice_analysis = false;
  const vt = await describeMedia(db, OWNER, "audio", { mimeType: "audio/ogg", data: "A" });
  ok("voice toggle respected", () => assert.equal(vt, null));

  // 9. dedupe + pure rules
  const dupe = await db.from("messages").insert({ external_message_id: tables.messages[0].external_message_id });
  ok("duplicate message rejected (23505)", () => assert.equal(dupe.error.code, "23505"));
  ok("phone normalisation", () => { assert.equal(normalizePhone("077 123 4567"), "94771234567"); assert.equal(normalizePhone("+94 77 123 4567"), "94771234567"); });
  ok("stage rules", () => { assert.equal(applyStage("New inquiry", "Negotiating").stage, "Negotiating"); assert.equal(applyStage("Negotiating", "Advance paid").stage_suggestion, "Advance paid"); });
  ok("trivial detector", () => { assert.ok(isTrivial("Ok")); assert.ok(isTrivial("ස්තුතියි")); assert.ok(!isTrivial("website ekak ona")); });
  ok("AI-suggestion source is never stored", () => assert.equal(Object.keys(mergeFields({}, { name: F("X", ["n1"], "ai_suggestion") }, { n1: "m" }).fields).length, 0));
  ok("validateQuotation with empty KB invents nothing", () => assert.equal(validateQuotation({ items: [{ name: "Site", kb_id: null }] }, []).total, 0));
  ok("zero automatic outgoing messages", () => { assert.equal(outbound, 0); assert.equal(tables.messages.filter(m => m.status === "queued").length, 0); });
  console.log(`\n${pass} checks passed · Gemini calls: ${calls}`);
};
main().catch(e => { console.error("✗ FAILED", e); process.exit(1); });
