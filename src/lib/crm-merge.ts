// Pure CRM logic (no I/O) – unit tested in scripts/test-crm.mjs.
import { createHash } from "node:crypto";

export const CATEGORIES = ["Website Development", "E-commerce", "POS Systems", "ERP Systems", "WhatsApp AI Solutions", "UI/UX Design", "Graphic Design", "Other Services"] as const;
export const STAGES = ["New inquiry", "Requirements collecting", "Quotation ready", "Quotation sent", "Negotiating", "Confirmed", "Advance paid", "Project started", "Completed", "Lost"] as const;
/** Stages the AI may set on its own. Everything else (financial / commitment) needs manual approval. */
export const AUTO_STAGES = ["New inquiry", "Requirements collecting", "Quotation ready", "Negotiating"];
export const FIELD_KEYS = ["name", "business_name", "email", "address", "website", "requested_service", "project_requirements", "required_features", "budget", "quoted_price", "negotiated_price", "approved_discount", "advance_payment", "delivery_date", "special_requirements", "additional_services"] as const;
/** Money fields are never taken from Gemini directly – they are computed by crm-money.ts. */
export const AI_TEXT_FIELDS = FIELD_KEYS.filter(k => !["budget", "quoted_price", "negotiated_price", "approved_discount", "advance_payment"].includes(k));
/** Fields that represent business commitments: never accepted from customer claims or AI suggestions alone. */
export const FINANCIAL_FIELDS = ["quoted_price", "negotiated_price", "approved_discount", "advance_payment"];
export const SOURCE_TYPES = ["customer_statement", "business_offer", "ai_suggestion", "confirmed_agreement"];

export type FieldValue = { value: string; confidence: number; sources: string[]; source_type: string; verified?: boolean; updated_at?: string };
export type Fields = Record<string, FieldValue>;
export type Change = { field: string; from: string | null; to: string; at: string; sources: string[] };

export const normalizePhone = (p: string) => {
  let d = String(p || "").replace(/\D/g, "");
  if (d.startsWith("0") && d.length === 10) d = "94" + d.slice(1); // local Sri Lankan 07x… → 947x…
  return d;
};

export const isTrivial = (t: string) => !t || /^\s*(?:(?:ok(ay)?|k+|hm+|thanks?( you)?|thank u|ty|👍|🙏|❤️|ස්තුතියි|හරි|ela|elakiri|hari|ow|ou|yes|no|na|good|nice|done|\p{Extended_Pictographic}+)[\s.!?,]*)+$/iu.test(t);

const BUSINESS_HINT = /website|web.?site|e.?commerce|online (shop|store)|web design|landing page|\bpos\b|\berp\b|billing|invoice|software|system|booking|logo|graphic|ui.?ux|app\b|bot|automation|quotation|quote|price|how much|budget|වෙබ්|සයිට්|සිස්ටම්|ලෝගෝ|ඇප්|මිල|ගාන|කීය|hadanna|ganan|kiyada|site ek|web ek/i;
export const looksBusiness = (t: string) => BUSINESS_HINT.test(t || "");

const clean = (v: unknown) => (v == null ? "" : Array.isArray(v) ? v.join(", ") : String(v)).trim().slice(0, 600);

/** Merge AI-extracted fields into the profile. Verified (manual) fields are never overwritten. */
export function mergeFields(existing: Fields, extracted: Record<string, any>, refMap: Record<string, string>, now = new Date().toISOString()) {
  const fields: Fields = { ...(existing || {}) };
  const changes: Change[] = [];
  const pending: Record<string, FieldValue> = {};
  for (const key of FIELD_KEYS) {
    const e = extracted?.[key];
    if (!e || typeof e !== "object") continue;
    const value = clean(e.value);
    const confidence = Math.max(0, Math.min(1, Number(e.confidence) || 0));
    const sourceType = SOURCE_TYPES.includes(e.source_type) ? e.source_type : "customer_statement";
    const sources = (Array.isArray(e.sources) ? e.sources : []).map((r: string) => refMap[r]).filter(Boolean).slice(0, 5);
    if (!value || /^(null|none|unknown|n\/a|-)$/i.test(value) || confidence < 0.45 || !sources.length) continue; // no evidence → no fact
    if (FINANCIAL_FIELDS.includes(key) && !["business_offer", "confirmed_agreement"].includes(sourceType)) continue;
    if (sourceType === "ai_suggestion") continue;
    const prev = fields[key];
    if (prev?.verified) { if (prev.value !== value) pending[key] = { value, confidence, sources, source_type: sourceType, updated_at: now }; continue; }
    if (prev && prev.value === value) { fields[key] = { ...prev, confidence: Math.max(prev.confidence, confidence), sources: Array.from(new Set([...prev.sources, ...sources])).slice(-5) }; continue; }
    if (prev && confidence < prev.confidence - 0.25) continue; // weaker contradicting evidence does not win
    fields[key] = { value, confidence, sources, source_type: sourceType, updated_at: now };
    if (prev) changes.push({ field: key, from: prev.value, to: value, at: now, sources });
  }
  return { fields, changes, pending };
}

/** AI can move forward through non-financial stages only; other suggestions wait for manual approval. */
export function applyStage(current: string, suggested: string | null | undefined) {
  const cur = STAGES.indexOf(current as any) >= 0 ? current : "New inquiry";
  if (!suggested || STAGES.indexOf(suggested as any) < 0 || suggested === cur) return { stage: cur, stage_suggestion: null as string | null };
  const forward = STAGES.indexOf(suggested as any) > STAGES.indexOf(cur as any);
  if (AUTO_STAGES.includes(suggested) && AUTO_STAGES.includes(cur) && forward) return { stage: suggested, stage_suggestion: null };
  return { stage: cur, stage_suggestion: suggested };
}

export const pickCategory = (c: string) => (CATEGORIES as readonly string[]).find(x => x.toLowerCase() === String(c || "").toLowerCase()) || "Other Services";

export const requirementsHash = (reqs: unknown) => createHash("sha256").update(JSON.stringify(reqs || [])).digest("hex").slice(0, 16);

export const projectKey = (title: string) => String(title || "main").toLowerCase().replace(/[^a-z0-9඀-෿]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "main";

export type KbRow = { id: string; category: string; title: string; content: string; approved_price: number | null };
export type QuoteItem = { name: string; description: string; qty: number; price: number; kb_id: string | null; needs_price_confirmation?: boolean };

/** Enforce "never invent prices": every price must come from an approved knowledge-base entry. */
export function validateQuotation(draft: any, kb: KbRow[]) {
  const byId = new Map(kb.map(k => [k.id, k]));
  const warnings: string[] = [];
  const items: QuoteItem[] = (Array.isArray(draft?.items) ? draft.items : []).slice(0, 20).map((i: any) => {
    const ref = byId.get(String(i?.kb_id || ""));
    const qty = Math.max(1, Math.min(999, Math.round(Number(i?.qty) || 1)));
    const item: QuoteItem = { name: clean(i?.name).slice(0, 120) || "Service", description: clean(i?.description).slice(0, 500), qty, price: 0, kb_id: ref?.id || null };
    if (ref && ref.approved_price != null) item.price = Number(ref.approved_price);
    else { item.needs_price_confirmation = true; warnings.push(`Price needs confirmation: ${item.name}`); }
    return item;
  });
  const subtotal = items.reduce((s, i) => s + i.qty * i.price, 0);
  const discRef = byId.get(String(draft?.discount?.kb_id || ""));
  let discount = 0;
  if (discRef && discRef.approved_price != null) discount = Math.min(subtotal, Number(discRef.approved_price));
  else if (draft?.discount) warnings.push("Discount ignored: not in approved knowledge base");
  const advRef = byId.get(String(draft?.advance?.kb_id || ""));
  const advancePct = advRef ? Math.max(0, Math.min(100, Number(draft?.advance?.percent) || 0)) || null : null;
  if (!advRef) warnings.push("Advance policy not found in knowledge base – confirm manually");
  const total = Math.max(0, subtotal - discount);
  // Offers / policies are copied from the knowledge base only, never written by the AI.
  const kbText = (k: string) => { const r = byId.get(String(draft?.[`${k}_kb_id`] || "")); return r ? `${r.title}: ${r.content}`.slice(0, 800) : ""; };
  const advance = advancePct != null ? Math.round(total * advancePct) / 100 : null;
  return {
    project_title: clean(draft?.project_title).slice(0, 120) || "Project",
    scope: clean(draft?.scope), deliverables: (Array.isArray(draft?.deliverables) ? draft.deliverables : []).map(clean).filter(Boolean).slice(0, 25),
    items, subtotal, discount, discount_label: discRef?.title || null, total, advance_percent: advancePct, advance, balance: advance != null ? total - advance : null,
    timeline: kbText("timeline"), hosting: kbText("hosting"), seo: kbText("seo"), terms: kbText("terms"),
    warnings,
  };
}

export const leadStatusFor = (stage: string) =>
  ["Quotation sent", "Negotiating"].includes(stage) ? "quoted"
  : ["Confirmed", "Advance paid", "Project started"].includes(stage) ? "confirmed"
  : ["Completed", "Lost"].includes(stage) ? "closed"
  : stage === "New inquiry" ? "new" : "contacted";
