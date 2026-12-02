// Deterministic price understanding for Sinhala / English / Singlish. Gemini only points at the text; code computes amounts.
const UNITS: Array<[RegExp, number]> = [
  [/^(එකොළොස්|ekolos)/, 11], [/^(දොළොස්|dolos)/, 12], [/^(දහතුන්|dahathun)/, 13], [/^(දාහතර|dahathara)/, 14], [/^(පහළොස්|pahalos)/, 15],
  [/^(විසි|wisi|visi)/, 20], [/^(තිස්|this|tis)/, 30], [/^(හතළිස්|හතලිස්|hathalis|hatalis)/, 40], [/^(පනස්|panas)/, 50], [/^(හැට|heta|hata)/, 60],
  [/^(හැත්තෑ|heththa|hettha)/, 70], [/^(අසූ|asu)/, 80], [/^(අනූ|anu)/, 90], [/^(දහය|dahaya|දස|dasa)/, 10],
  [/^(එක|eka|ek)/, 1], [/^(දෙක|දෙ|deka|de)/, 2], [/^(තුන|තුන්|thuna|thun)/, 3], [/^(හතර|හාර|hathara|hara)/, 4], [/^(පහ|පන්|paha|pan)/, 5],
  [/^(හය|හ|haya)/, 6], [/^(හත|හත්|hatha|hath)/, 7], [/^(අට|ata)/, 8], [/^(නවය|නව|නම|nawaya|nawa|nama)/, 9],
];
const THOUSAND = /^(දහස|දාහ|දහ|දාස්|daha|dahas|dahak|dahasak|dhaha)/;
const LAKH = /^(ලක්ෂ|ලක්ස|laksha|lakshe|lakh|lacs?)/;

/** Parse Sinhala/Singlish number words, e.g. "තිස් දහසක්" → 30000, "thispan dahak" → 35000. */
export function parseWords(text: string): number | null {
  const s = text.toLowerCase().replace(/[\s\-]+/g, "");
  let i = 0, total = 0, chunk = 0, seen = false;
  while (i < s.length) {
    const rest = s.slice(i);
    const t = rest.match(THOUSAND), l = rest.match(LAKH);
    if (l) { total += (chunk || 1) * 100000; chunk = 0; i += l[0].length; seen = true; continue; }
    if (t) { total += (chunk || 1) * 1000; chunk = 0; i += t[0].length; seen = true; continue; }
    const u = UNITS.find(([re]) => re.test(rest));
    if (u) { chunk += u[1]; i += rest.match(u[0])![0].length; seen = true; continue; }
    i++;
  }
  total += chunk;
  return seen && total > 0 ? total : null;
}

export type ParsedPrice = { amount: number; inferredThousands: boolean };
/** "30000", "30,000", "Rs.30,000", "30k", "1.5 lakh", "රුපියල් තිස් දහසක්", "30000kata", "30කට කරමු". */
export function parsePrice(raw: string): ParsedPrice | null {
  if (!raw) return null;
  const t = raw.replace(/[,،]/g, "").replace(/\/-/g, "").trim();
  const num = t.match(/(\d+(?:\.\d+)?)\s*(k(?![a-z])|K(?![a-z])|ක්?(?!ට)|lakh|lakhs|laksha|lakshe|ලක්ෂ|mn\b|m\b)?/);
  if (num) {
    let n = parseFloat(num[1]); const suf = (num[2] || "").toLowerCase();
    if ((suf === "k" || suf === "ක්") && n < 10000) n *= 1000;
    else if (/lakh|laksha|lakshe|ලක්ෂ/.test(suf)) n *= 100000;
    else if (suf === "mn" || suf === "m") n *= 1000000;
    else if (n > 0 && n < 1000 && !/rs\.?|lkr|රු|රුපියල්|%/i.test(t) && /(ක|ka|kata|kta|kin|kata)/i.test(t.slice((num.index || 0) + num[1].length, (num.index || 0) + num[1].length + 4))) {
      return { amount: Math.round(n * 1000), inferredThousands: true }; // "30කට කරමු" → 30,000 (admin can correct)
    }
    if (/%/.test(t.slice((num.index || 0) + num[0].length, (num.index || 0) + num[0].length + 2))) return null; // percentage, not a price
    return n > 0 ? { amount: Math.round(n), inferredThousands: false } : null;
  }
  const w = parseWords(t);
  return w ? { amount: w, inferredThousands: false } : null;
}

export const parsePercent = (raw: string) => { const m = String(raw || "").match(/(\d{1,3}(?:\.\d+)?)\s*(%|percent|ප්‍රතිශත)/i) || String(raw || "").match(/(?:advance|අත්තිකාරම්)\D{0,10}(\d{1,3})/i); const n = m ? Number(m[1]) : NaN; return n > 0 && n <= 100 ? n : null; };

export type PriceMention = { raw_text: string; kind: string; by: string; agreed_by_both?: boolean; source: string; order: number; service?: string };
export type Pricing = { budget: number | null; initial_offer: number | null; negotiated: number | null; final_agreed: number | null; final_source: string | null; advance_percent: number | null; payment_claims: Array<{ amount: number; source: string }>; uncertain: string[]; inferred: boolean };

/** Picks the LATEST mutually agreed price; earlier offers never win. Unknown stays null (never 0 / FREE). */
export function resolvePricing(mentions: PriceMention[]): Pricing {
  const ms = [...mentions].sort((a, b) => a.order - b.order).map(m => ({ ...m, parsed: m.kind === "advance_percent" ? null : parsePrice(m.raw_text) }));
  const last = (f: (m: typeof ms[number]) => boolean) => [...ms].reverse().find(f);
  const out: Pricing = { budget: null, initial_offer: null, negotiated: null, final_agreed: null, final_source: null, advance_percent: null, payment_claims: [], uncertain: [], inferred: false };
  out.budget = last(m => m.kind === "budget" && !!m.parsed)?.parsed!.amount ?? null;
  const offers = ms.filter(m => ["initial_offer", "counter_offer", "discount_offer"].includes(m.kind) && m.parsed);
  out.initial_offer = offers[0]?.parsed!.amount ?? null;
  const agreed = last(m => m.kind === "final_agreed" && m.agreed_by_both === true);
  if (agreed && agreed.parsed) {
    out.final_agreed = agreed.parsed.amount; out.final_source = agreed.source; out.inferred = agreed.parsed.inferredThousands;
    out.negotiated = [...offers].reverse().find(o => o.order <= agreed.order)?.parsed!.amount ?? null;
    if (agreed.parsed.inferredThousands) out.uncertain.push(`"${agreed.raw_text}" read as LKR ${agreed.parsed.amount.toLocaleString()} – confirm`);
    if (offers.some(o => o.order > agreed.order)) out.uncertain.push("A new price was offered after the agreement – confirm the final price");
  } else {
    out.negotiated = offers.length > 1 ? offers[offers.length - 1].parsed!.amount : null;
    out.uncertain.push(agreed ? `Could not read the agreed price "${agreed.raw_text}"` : "No mutually agreed price found in available messages");
  }
  const adv = last(m => m.kind === "advance_percent" && m.by === "business");
  out.advance_percent = adv ? parsePercent(adv.raw_text) : null;
  out.payment_claims = ms.filter(m => m.kind === "payment" && m.parsed).map(m => ({ amount: m.parsed!.amount, source: m.source }));
  return out;
}
