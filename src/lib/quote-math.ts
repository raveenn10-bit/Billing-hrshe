// Single source of truth for document money maths (used by the editor, A4 preview/PDF and AI drafts).
export type MoneyItem = { qty: number; price: number };
export type PaymentStatus = "Pending" | "Partially Paid" | "Paid";
export function calcTotals(items: MoneyItem[], advancePct: number, paid: number) {
  const total = items.reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.price) || 0), 0);
  const pct = Math.max(0, Math.min(100, Number(advancePct) || 0));
  const advance = Math.round(total * pct / 100);
  const paidAmt = Math.max(0, Number(paid) || 0);
  const due = Math.max(total - paidAmt, 0);
  const status: PaymentStatus = total > 0 && paidAmt >= total ? "Paid" : paidAmt > 0 ? "Partially Paid" : "Pending";
  return { total, advance, advancePct: pct, paid: paidAmt, due, status };
}
