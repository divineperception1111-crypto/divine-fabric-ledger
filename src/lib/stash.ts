// Stash transfer math — mirrors the database trigger in
// compute_material_metrics() and is the shape the Divine Perception 11:11
// Stash stockroom expects: length in cm, area in cm², cost per unit in cm.
import type { MaterialRow } from "./stash-types";

export type StashPayload = {
  source: string;
  name: string;
  category: string;
  supplier: string | null;
  color: string | null;
  purchase_date: string | null;
  quantity: number | null;
  unit: string | null;
  length_cm: number | null;
  width_cm: number | null;
  area_cm2: number | null;
  cost_inr: number | null;
  cost_per_m_inr: number | null;
  cost_per_cm_inr: number | null;
  cost_per_cm2_inr: number | null;
  notes: string | null;
};

export function buildStashPayload(m: MaterialRow): StashPayload {
  const lengthCm = m.length_m && m.length_m > 0 ? Math.round(m.length_m * 100 * 1000) / 1000 : null;
  const widthCm = m.width_cm && m.width_cm > 0 ? m.width_cm : null;
  const area =
    lengthCm != null && widthCm != null ? Math.round(lengthCm * widthCm * 100) / 100 : null;
  const cost = m.total_cost && m.total_cost > 0 ? m.total_cost : null;
  return {
    source: "Divine Perception 11:11 — Purchase Hub",
    name: m.name,
    category: m.category,
    supplier: m.supplier ?? null,
    color: m.color ?? null,
    purchase_date: m.purchase_date ?? null,
    quantity: m.quantity ?? null,
    unit: m.unit ?? null,
    length_cm: lengthCm,
    width_cm: widthCm,
    area_cm2: area,
    cost_inr: cost,
    cost_per_m_inr: m.cost_per_m ?? null,
    cost_per_cm_inr:
      cost != null && lengthCm != null ? Math.round((cost / lengthCm) * 10000) / 10000 : null,
    cost_per_cm2_inr:
      cost != null && area != null && area > 0 ? Math.round((cost / area) * 1000000) / 1000000 : null,
    notes: m.notes ?? null,
  };
}
