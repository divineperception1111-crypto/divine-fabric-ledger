// One set of rules for a material's amount and cost, used by the form and the server,
// so quantity, length, cost per unit and total always agree.

const r2 = (x: number) => Math.round(x * 100) / 100;
const pos = (x: number | null | undefined) => (x != null && Number.isFinite(x) && x > 0 ? x : null);

export type MaterialAmounts = {
  quantity: number;
  unit: string;
  length_m: number | null;
  cost_per_m: number | null;
  total_cost: number;
};

/**
 * For metres, the quantity IS the length. The total comes from quantity × cost per unit
 * when it is missing, and cost per metre comes from total ÷ metres when that is missing.
 * Other units (kg, pcs) keep no cost_per_m, because the stash reads it as ₹ per metre.
 */
export function normalizeAmounts<T extends MaterialAmounts>(v: T, perUnit?: number | null): T {
  const metres = v.unit === "m";
  const qty = pos(Number(v.quantity)) ?? pos(v.length_m) ?? 0;
  const length_m = metres ? (qty > 0 ? qty : null) : v.length_m;
  const rate = pos(perUnit) ?? (metres ? pos(v.cost_per_m) : null);
  let total = pos(Number(v.total_cost)) ?? 0;
  if (total === 0 && rate != null && qty > 0) total = r2(rate * qty);
  const cost_per_m = metres ? (pos(v.cost_per_m) ?? (total > 0 && qty > 0 ? r2(total / qty) : null)) : null;
  return { ...v, quantity: qty, length_m, cost_per_m, total_cost: total };
}

/** True when a saved material is missing a length or total that can be worked out. */
export function needsRepair(m: { quantity: number | string | null; unit: string; length_m: number | string | null; cost_per_m: number | string | null; total_cost: number | string | null }) {
  const qty = Number(m.quantity) || 0;
  if (m.unit === "m" && qty > 0 && !(Number(m.length_m) > 0)) return true;
  if (!(Number(m.total_cost) > 0) && Number(m.cost_per_m) > 0 && qty > 0) return true;
  return false;
}
