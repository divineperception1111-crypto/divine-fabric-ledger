import { stateCode } from "@/lib/gst/states";

// Line and invoice arithmetic for the invoice form: qty × rate → taxable → GST → total,
// and the header totals as the sum of the lines.

const r2 = (x: number) => Math.round(x * 100) / 100;
const num = (s: string) => (s.trim() === "" ? null : Number.isFinite(Number(s)) ? Number(s) : null);
const str = (x: number) => String(r2(x));

export type Split = "intra" | "inter";

/** CGST+SGST when the seller's GSTIN state is the place of supply, IGST when it is another state. */
export function taxSplit(vendorGstin: string, placeOfSupply: string): { split: Split; known: boolean } {
  const seller = stateCode(vendorGstin.trim().slice(0, 2));
  const pos = stateCode(placeOfSupply);
  if (!seller || !pos) return { split: "intra", known: false };
  return { split: seller === pos ? "intra" : "inter", known: true };
}

export type LineFields = {
  quantity: string;
  rate: string;
  taxable_amount: string;
  gst_rate: string;
  cgst: string;
  sgst: string;
  igst: string;
  total: string;
};

function withTax<T extends LineFields>(it: T, taxable: number, split: Split): T {
  const g = num(it.gst_rate) ?? 0;
  const tax = (taxable * g) / 100;
  const half = r2(tax / 2);
  return {
    ...it,
    taxable_amount: str(taxable),
    cgst: split === "intra" ? str(half) : "0",
    sgst: split === "intra" ? str(half) : "0",
    igst: split === "inter" ? str(tax) : "0",
    total: str(split === "intra" ? taxable + half * 2 : taxable + r2(tax)),
  };
}

/** Recalculate the fields that depend on the one just typed in. */
export function recalcLine<T extends LineFields>(it: T, edited: keyof LineFields | string, split: Split): T {
  const qty = num(it.quantity);
  const rate = num(it.rate);
  const g = num(it.gst_rate) ?? 0;
  if (edited === "quantity" || edited === "rate") {
    if (qty == null || rate == null) return it;
    return withTax(it, qty * rate, split);
  }
  if (edited === "taxable_amount" || edited === "gst_rate") {
    const taxable = num(it.taxable_amount);
    if (taxable == null) return it;
    const next = withTax(it, taxable, split);
    return edited === "taxable_amount" && qty ? { ...next, rate: str(taxable / qty) } : next;
  }
  if (edited === "total") {
    const total = num(it.total);
    if (total == null) return it;
    const taxable = total / (1 + g / 100);
    const next = withTax(it, taxable, split);
    return { ...next, total: it.total, rate: qty ? str(taxable / qty) : it.rate };
  }
  return it;
}

/** Move a line's existing GST between CGST+SGST and IGST without changing the amount. */
export function resplitLine<T extends LineFields>(it: T, split: Split): T {
  const tax = (num(it.cgst) ?? 0) + (num(it.sgst) ?? 0) + (num(it.igst) ?? 0);
  if (tax === 0) return it;
  const half = r2(tax / 2);
  return {
    ...it,
    cgst: split === "intra" ? str(half) : "0",
    sgst: split === "intra" ? str(tax - half) : "0",
    igst: split === "inter" ? str(tax) : "0",
  };
}

export function lineTax(it: LineFields) {
  return r2((num(it.cgst) ?? 0) + (num(it.sgst) ?? 0) + (num(it.igst) ?? 0));
}

/** The invoice's header totals as the sum of its lines plus other charges. */
export function sumLines(items: LineFields[], otherCharges: string) {
  const s = (k: keyof LineFields) => r2(items.reduce((a, it) => a + (num(it[k]) ?? 0), 0));
  const taxable = s("taxable_amount");
  const cgst = s("cgst");
  const sgst = s("sgst");
  const igst = s("igst");
  const other = num(otherCharges) ?? 0;
  return {
    taxable_amount: str(taxable),
    cgst: str(cgst),
    sgst: str(sgst),
    igst: str(igst),
    total: str(taxable + cgst + sgst + igst + other),
  };
}

/** Header total from its own parts, for invoices entered without lines. */
export function headerTotal(h: { taxable_amount: string; cgst: string; sgst: string; igst: string; other_charges: string }) {
  const parts = [h.taxable_amount, h.cgst, h.sgst, h.igst, h.other_charges].map((x) => num(x) ?? 0);
  return str(parts.reduce((a, b) => a + b, 0));
}
