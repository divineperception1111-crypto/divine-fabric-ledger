/**
 * Monthly GSTR-1 / GSTR-3B calculator. Pure functions — every number comes from the inputs.
 *
 * Rules used (see the "GST logic" note for the reasoning):
 *  - B2C sales are reported per place of supply (POS) + rate, net of that month's returns and
 *    cashback notes (Table 7).
 *  - A POS whose month nets negative can't go in Table 7. Two ways to handle it (Settings):
 *    · "carry" (default): no amendments. The negative balance is carried to later months and
 *      taken off that POS + rate's next positive sales. Earlier months uploaded with their
 *      filed GSTR-1 are re-checked: balance = carried + report net − filed value.
 *    · "table10": the shortfall is taken off the most relevant earlier month for the same
 *      POS + rate through Table 10 (B2CS amendment): first the months the returned orders were
 *      sold in, then the latest earlier month. Anything that can't be placed is "not placed".
 *  - Table 14 mirrors Table 7, one row per marketplace GSTIN (Flipkart, Amazon, Myntra). Sales on your
 *    own website go in Tables 7, 8, 12 and 13 but never in Table 14. Table 14A mirrors Table 10 (Flipkart).
 *  - 3B 3.1(a) = Table 7 + net change from Table 10 (what the portal auto-fills).
 *  - ITC comes from the GSTR-2B summary (credit notes netted), matched against the ledger.
 *  - Payment follows the Rule 88A order: IGST credit first, then CGST, then SGST; RCM in cash.
 */
import { CHANNEL_LABEL, r2, type Channel, type FiledGstr1, type Gstr2B, type SaleLine, type Tax4, type TwoBDoc, zero4 } from "./parse";

export type { Amt };
export type Settings = {
  zeroRatedAs: "exempt" | "nil";
  uqc: string;
  /** Flipkart's GSTIN for Table 14. */
  ecoGstin: string;
  amazonEcoGstin: string;
  myntraEcoGstin: string;
  /** GST rate used for website rows that have only a tax-inclusive total. */
  websiteRate: number;
  /** What to do when returns push a state below zero. */
  returnsMode: "carry" | "table10";
};

type Amt = { taxable: number; igst: number; cgst: number; sgst: number; cess: number };
const zeroAmt = (): Amt => ({ taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0 });
const addAmt = (a: Amt, b: { taxable: number; igst: number; cgst: number; sgst: number; cess: number }, s = 1) => {
  a.taxable += s * b.taxable;
  a.igst += s * b.igst;
  a.cgst += s * b.cgst;
  a.sgst += s * b.sgst;
  a.cess += s * b.cess;
};
const roundAmt = (a: Amt): Amt => ({ taxable: r2(a.taxable), igst: r2(a.igst), cgst: r2(a.cgst), sgst: r2(a.sgst), cess: r2(a.cess) });
const tax = (a: { igst: number; cgst: number; sgst: number; cess: number }) => a.igst + a.cgst + a.sgst + a.cess;
const EPS = 0.005;

export type PosRow = Amt & { pos: string; rate: number; intra: boolean };
export type Amendment = {
  month: string;
  pos: string;
  rate: number;
  intra: boolean;
  original: Amt;
  revised: Amt;
  change: Amt; // revised − original (negative)
  reason: string;
};
export type DocRange = { kind: "invoice" | "credit" | "debit"; from: string; to: string; total: number; cancelled: number; net: number };
export type HsnRow = Amt & { hsn: string; rate: number; qty: number; uqc: string };

export type Gstr1Result = {
  month: string;
  sellerGstin: string;
  ownState: string;
  posNet: PosRow[]; // every POS+rate, including negatives
  table7: PosRow[];
  table8: { intra: number; inter: number; kind: "exempt" | "nil" };
  table10: Amendment[];
  notPlaced: PosRow[];
  /** Carry-forward mode: balance brought in from earlier months, and the balance left for next month. */
  carryIn: PosRow[];
  carryOut: PosRow[];
  table12b2c: HsnRow[];
  table12b2b: HsnRow[];
  /** True when table12b2b holds only the ₹0 workaround row. */
  table12b2bPlaceholder: boolean;
  b2bLines: SaleLine[];
  table13: DocRange[];
  /** One row per marketplace. etin is "" when its GSTIN isn't in Settings yet. */
  table14: (Amt & { etin: string; channel: Channel })[];
  table14a: { month: string; etin: string; original: Amt | null; revised: Amt | null; change: Amt }[];
  marketplaceNet: Amt; // all taxable Flipkart lines, the figure Flipkart's GSTR-8 reports
  warnings: string[];
};

function groupKey(pos: string, rate: number, intra: boolean) {
  return `${pos}|${rate}|${intra ? "intra" : "inter"}`;
}
const keyOf = (r: { pos: string; rate: number; intra: boolean }) => groupKey(r.pos, r.rate, r.intra);
const amtOf = (r: Amt): Amt => ({ taxable: r.taxable, igst: r.igst, cgst: r.cgst, sgst: r.sgst, cess: r.cess });

/** Turns saved carry-forward rows back into the map computeFiling takes. */
export function carryMap(rows: PosRow[]) {
  return new Map(rows.map((r) => [keyOf(r), amtOf(r)] as const));
}

/** Effective B2CS value of each earlier month, after any amendments filed later. */
export function effectiveB2cs(filed: FiledGstr1[], before: string) {
  const months = new Map<string, Map<string, Amt>>();
  const sorted = [...filed].sort((a, b) => a.period.localeCompare(b.period));
  for (const f of sorted) {
    if (f.period >= before) continue;
    const m = months.get(f.period) ?? new Map<string, Amt>();
    for (const r of f.b2cs) {
      const k = groupKey(r.pos, r.rate, r.intra);
      const cur = m.get(k) ?? zeroAmt();
      addAmt(cur, { taxable: r.txval, igst: r.igst, cgst: r.cgst, sgst: r.sgst, cess: r.cess });
      m.set(k, cur);
    }
    months.set(f.period, m);
  }
  // Apply amendments in filing order: an amendment replaces that month's value for the POS + rate.
  for (const f of sorted) {
    for (const a of f.b2csa) {
      if (!a.month || a.month >= before) continue;
      const m = months.get(a.month) ?? new Map<string, Amt>();
      m.set(groupKey(a.pos, a.rate, a.intra), { taxable: a.txval, igst: a.igst, cgst: a.cgst, sgst: a.sgst, cess: a.cess });
      months.set(a.month, m);
    }
  }
  return months;
}

function splitSeries(no: string) {
  const m = /^(.*?)(\d+)$/.exec(no);
  if (!m) return { prefix: no, n: NaN, width: 0 };
  return { prefix: m[1] ?? "", n: Number(m[2]), width: (m[2] ?? "").length };
}

export function docRanges(lines: SaleLine[]): DocRange[] {
  const out: DocRange[] = [];
  for (const kind of ["invoice", "credit", "debit"] as const) {
    const ids = [...new Set(lines.filter((l) => l.docType === kind && l.docNo).map((l) => l.docNo))];
    const series = new Map<string, { id: string; n: number }[]>();
    const loose: string[] = [];
    for (const id of ids) {
      const s = splitSeries(id);
      if (Number.isNaN(s.n)) loose.push(id);
      else {
        const k = `${s.prefix}#${s.width}`;
        const list = series.get(k) ?? [];
        list.push({ id, n: s.n });
        series.set(k, list);
      }
    }
    for (const list of series.values()) {
      list.sort((a, b) => a.n - b.n);
      // Split at gaps: a missing number may belong to another month, so it isn't "cancelled".
      let start = list[0]!;
      let prev = list[0]!;
      let count = 1;
      const flush = () => out.push({ kind, from: start.id, to: prev.id, total: count, cancelled: 0, net: count });
      for (const cur of list.slice(1)) {
        if (cur.n === prev.n + 1) {
          prev = cur;
          count++;
        } else {
          flush();
          start = cur;
          prev = cur;
          count = 1;
        }
      }
      flush();
    }
    for (const id of loose) out.push({ kind, from: id, to: id, total: 1, cancelled: 0, net: 1 });
  }
  return out;
}

export function computeGstr1(input: {
  month: string;
  lines: SaleLine[];
  sellerGstin: string;
  filed: FiledGstr1[];
  settings: Settings;
  /** Working copy of earlier months' B2CS values; updated in place with this month's Table 10 changes. */
  baseline?: Map<string, Map<string, Amt>>;
  /** Carry-forward mode: balance per POS + rate brought in from earlier months. */
  carryIn?: Map<string, Amt>;
}): Gstr1Result {
  const { month, settings } = input;
  const warnings: string[] = [];
  const ownState = input.sellerGstin.slice(0, 2);
  if (!/^\d{2}$/.test(ownState)) warnings.push("Couldn't read your GSTIN from the sales report, so intra-state sales can't be told apart.");

  // Website rows worked out from a tax-inclusive total: IGST for other states, CGST + SGST for your own.
  const lines = input.lines.map((l) => {
    if (!l.splitLater || !l.pos) return l;
    const t = l.igst + l.cgst + l.sgst;
    return l.pos === ownState ? { ...l, igst: 0, cgst: t / 2, sgst: t / 2 } : { ...l, igst: t, cgst: 0, sgst: 0 };
  });
  if (input.lines.some((l) => l.splitLater) && !/^\d{2}$/.test(ownState))
    warnings.push("Website tax can't be split into CGST + SGST until your GSTIN is known. Add a Flipkart report or a filed GSTR-1 too.");

  const b2bLines = lines.filter((l) => l.buyerGstin);
  if (b2bLines.length)
    warnings.push(`${b2bLines.length} sale row(s) carry a buyer GSTIN (B2B). Enter them invoice-wise in Table 4; they are left out of Table 7.`);
  const b2c = lines.filter((l) => !l.buyerGstin && l.pos);

  const outOfMonth = b2c.filter((l) => l.docDate && l.docDate.slice(0, 7) !== month);
  if (outOfMonth.length) warnings.push(`${outOfMonth.length} row(s) are dated outside ${month}. Check you picked the right month and report.`);

  // Table 7 / negatives, by POS + rate.
  const groups = new Map<string, PosRow & { orderMonths: Map<string, number> }>();
  const zeroRated = { intra: 0, inter: 0 };
  for (const l of b2c) {
    const pos = l.pos!;
    const intra = pos === ownState;
    if (l.rate === 0) {
      if (intra) zeroRated.intra += l.taxable;
      else zeroRated.inter += l.taxable;
      continue;
    }
    const k = groupKey(pos, l.rate, intra);
    const g = groups.get(k) ?? { pos, rate: l.rate, intra, ...zeroAmt(), orderMonths: new Map<string, number>() };
    addAmt(g, l);
    if (l.taxable < 0 && l.orderMonth && l.orderMonth < month)
      g.orderMonths.set(l.orderMonth, (g.orderMonths.get(l.orderMonth) ?? 0) + -l.taxable);
    groups.set(k, g);
  }
  const posNet = [...groups.values()].map((g) => ({ pos: g.pos, rate: g.rate, intra: g.intra, ...roundAmt(g) }));
  posNet.sort((a, b) => a.pos.localeCompare(b.pos) || a.rate - b.rate);
  const carryMode = settings.returnsMode === "carry";
  const carryIn: PosRow[] = [];
  const carryOut: PosRow[] = [];
  let table7: PosRow[];
  let negatives = [...groups.values()].filter((g) => g.taxable < -EPS);
  if (carryMode) {
    // This month's net + balance carried in. Still below zero → carried on to next month.
    const adj = new Map<string, PosRow>(posNet.map((r) => [keyOf(r), { ...r }] as const));
    for (const [k, c] of input.carryIn ?? []) {
      if (Math.abs(c.taxable) <= EPS) continue;
      const [pos = "", rate = "0", kind = "inter"] = k.split("|");
      const base = { pos, rate: Number(rate), intra: kind === "intra" };
      carryIn.push({ ...base, ...roundAmt(c) });
      const cur = adj.get(k) ?? { ...base, ...zeroAmt() };
      addAmt(cur, c);
      adj.set(k, cur);
    }
    const all = [...adj.values()].map((r) => ({ ...r, ...roundAmt(r) })).sort((a, b) => a.pos.localeCompare(b.pos) || a.rate - b.rate);
    table7 = all.filter((r) => r.taxable > EPS);
    carryOut.push(...all.filter((r) => r.taxable < -EPS));
    negatives = []; // nothing goes to Table 10 in this mode
    carryIn.sort((a, b) => a.pos.localeCompare(b.pos) || a.rate - b.rate);
    if (carryIn.some((r) => r.taxable > EPS))
      warnings.push(
        "Some earlier months were filed lower than Flipkart's report, so the difference is added to this month's Table 7. Interest may apply on the late part — check with your CA.",
      );
  } else {
    table7 = posNet.filter((g) => g.taxable > EPS);
  }

  // Table 10: place each negative against earlier filed months.
  const eff = input.baseline ?? effectiveB2cs(input.filed, month);
  const table10: Amendment[] = [];
  const notPlaced: PosRow[] = [];
  for (const g of negatives) {
    const need = roundAmt(g); // negative amounts
    let left = -need.taxable;
    const k = groupKey(g.pos, g.rate, g.intra);
    const candidates = [...eff.entries()]
      .filter(([, m]) => (m.get(k)?.taxable ?? 0) > EPS)
      .map(([mm]) => mm)
      .sort((a, b) => {
        const wa = g.orderMonths.get(a) ?? 0;
        const wb = g.orderMonths.get(b) ?? 0;
        if (wa !== wb) return wb - wa; // months the returned orders came from
        return b.localeCompare(a); // otherwise the latest earlier month
      });
    for (const mm of candidates) {
      if (left <= EPS) break;
      const original = roundAmt(eff.get(mm)!.get(k)!);
      const take = Math.min(left, original.taxable);
      const share = take / -need.taxable;
      const change = roundAmt({
        taxable: -take,
        igst: need.igst * share,
        cgst: need.cgst * share,
        sgst: need.sgst * share,
        cess: need.cess * share,
      });
      const revised = roundAmt({
        taxable: Math.max(0, original.taxable + change.taxable),
        igst: Math.max(0, original.igst + change.igst),
        cgst: Math.max(0, original.cgst + change.cgst),
        sgst: Math.max(0, original.sgst + change.sgst),
        cess: Math.max(0, original.cess + change.cess),
      });
      // When a month is brought to zero, its tax goes to zero too (removes rounding crumbs).
      if (revised.taxable <= EPS) Object.assign(revised, zeroAmt());
      const realChange = roundAmt({
        taxable: revised.taxable - original.taxable,
        igst: revised.igst - original.igst,
        cgst: revised.cgst - original.cgst,
        sgst: revised.sgst - original.sgst,
        cess: revised.cess - original.cess,
      });
      table10.push({
        month: mm,
        pos: g.pos,
        rate: g.rate,
        intra: g.intra,
        original,
        revised,
        change: realChange,
        reason: g.orderMonths.has(mm) ? "returned orders were sold this month" : "latest earlier month with sales here",
      });
      eff.get(mm)!.set(k, { ...revised });
      left = r2(left - take);
    }
    if (left > EPS) {
      const share = left / -need.taxable;
      notPlaced.push({
        pos: g.pos,
        rate: g.rate,
        intra: g.intra,
        ...roundAmt({ taxable: -left, igst: need.igst * share, cgst: need.cgst * share, sgst: need.sgst * share, cess: need.cess * share }),
      });
    }
  }
  if (notPlaced.length)
    warnings.push(
      "Some returns couldn't be placed in Table 10 because no earlier filed GSTR-1 for that state was uploaded (or it had less in sales). Upload earlier filed GSTR-1 downloads, or ask your CA.",
    );
  if (negatives.length && input.filed.length === 0)
    warnings.push("Upload your earlier filed GSTR-1 (.zip or .json) so returns of earlier months can be placed in Table 10.");

  // Table 12 HSN (B2C / B2B tabs).
  // B2C tab = the same lines as Table 7 + Table 8. A state that netted negative this month goes to
  // Table 10 instead, so its lines are left out here too (the portal can't take negative HSN rows).
  const hsnRows = (ls: SaleLine[]) => {
    const m = new Map<string, HsnRow>();
    for (const l of ls) {
      const hsn = l.hsn || "UNKNOWN";
      const k = `${hsn}|${l.rate}`;
      const row = m.get(k) ?? { hsn, rate: l.rate, qty: 0, uqc: settings.uqc, ...zeroAmt() };
      row.qty += l.qty;
      addAmt(row, l);
      m.set(k, row);
    }
    return [...m.values()]
      .map((r) => ({ ...r, ...roundAmt(r), qty: r2(r.qty) }))
      .filter((r) => Math.abs(r.taxable) > EPS || Math.abs(r.qty) > 0)
      .sort((a, b) => a.hsn.localeCompare(b.hsn) || a.rate - b.rate);
  };
  // In carry-forward mode a state's Table 7 value can be lower than its sales lines; scale its lines
  // down so Table 12 still adds up to Table 7.
  const netByKey = new Map(posNet.map((r) => [keyOf(r), r.taxable] as const));
  const t7ByKey = new Map(table7.map((r) => [keyOf(r), r.taxable] as const));
  const noLines = new Set<string>();
  const b2cForHsn: SaleLine[] = [];
  for (const l of b2c) {
    if (l.rate === 0) {
      b2cForHsn.push(l);
      continue;
    }
    const k = groupKey(l.pos!, l.rate, l.pos === ownState);
    const t7v = t7ByKey.get(k);
    if (t7v === undefined) continue;
    const net = netByKey.get(k) ?? 0;
    if (net <= EPS) {
      noLines.add(k);
      continue;
    }
    const f = t7v / net;
    b2cForHsn.push(f === 1 ? l : { ...l, taxable: l.taxable * f, igst: l.igst * f, cgst: l.cgst * f, sgst: l.sgst * f, cess: l.cess * f });
  }
  if (noLines.size)
    warnings.push(
      "Table 7 includes an amount carried from earlier months for a state with no sales this month, so Table 12 can't show it. Add it to that item's HSN row by hand.",
    );
  const table12b2c = hsnRows(b2cForHsn);
  const table12b2b = hsnRows(b2bLines);
  if (table12b2c.some((r) => r.hsn === "UNKNOWN")) warnings.push("Some rows have no HSN code — fix them in the marketplace listing or website export before filing.");
  const negHsn = [...table12b2c, ...table12b2b].filter((r) => r.taxable < -EPS || r.qty < 0);
  if (negHsn.length)
    warnings.push(
      `HSN ${negHsn.map((r) => `${r.hsn} @${r.rate}%`).join(", ")} nets negative in Table 12. The portal won't accept a negative row — check it with your CA before filing.`,
    );

  // Portal quirk: with Table 8 (nil/exempt) filled and no B2B sales, the portal may stop filing with
  // "HSN wise B2B Supplies are not reported in Table 12". The usual workaround is one ₹0 row on the B2B tab,
  // using the HSN of this month's own nil/exempt sales.
  let table12b2bPlaceholder = false;
  const t8Total = zeroRated.intra + zeroRated.inter;
  if (t8Total > EPS && table12b2b.length === 0) {
    const exemptHsn = table12b2c.find((r) => r.rate === 0 && r.hsn !== "UNKNOWN")?.hsn;
    if (exemptHsn) {
      table12b2b.push({ hsn: exemptHsn, rate: 0, qty: 0, uqc: settings.uqc, ...zeroAmt() });
      table12b2bPlaceholder = true;
    }
  }

  // Table 14 / 14A — marketplace (TCS) supplies mirror Table 7 / Table 10, one row per marketplace.
  // Table 7 nets all channels per state + rate, so each state's Table 7 value is shared out by each
  // channel's own positive sales there. Website sales are left out of Table 14.
  const etinFor = (ch: Channel, l?: SaleLine) =>
    (l?.ecoGstin ||
      (ch === "flipkart" ? settings.ecoGstin : ch === "amazon" ? settings.amazonEcoGstin : ch === "myntra" ? settings.myntraEcoGstin : "") ||
      "")
      .trim()
      .toUpperCase();
  const byKeyChannel = new Map<string, Map<Channel, Amt>>();
  for (const l of b2c) {
    if (l.rate === 0) continue;
    const k = groupKey(l.pos!, l.rate, l.pos === ownState);
    const m = byKeyChannel.get(k) ?? new Map<Channel, Amt>();
    const a = m.get(l.channel) ?? zeroAmt();
    addAmt(a, l);
    m.set(l.channel, a);
    byKeyChannel.set(k, m);
  }
  const t14 = new Map<Channel, Amt>();
  const mixed: string[] = [];
  let unshared = false;
  for (const r of table7) {
    const m = byKeyChannel.get(keyOf(r));
    const pos = [...(m ?? new Map<Channel, Amt>())].filter(([, a]) => a.taxable > EPS);
    const sum = pos.reduce((t, [, a]) => t + a.taxable, 0);
    if (m && [...m.values()].some((a) => a.taxable < -EPS) && pos.length) mixed.push(r.pos);
    if (sum <= EPS) {
      // Only a balance carried from earlier months — those months were Flipkart sales.
      unshared = true;
      const a = t14.get("flipkart") ?? zeroAmt();
      addAmt(a, r);
      t14.set("flipkart", a);
      continue;
    }
    for (const [ch, a] of pos) {
      const f = a.taxable / sum;
      const cur = t14.get(ch) ?? zeroAmt();
      addAmt(cur, { taxable: r.taxable * f, igst: r.igst * f, cgst: r.cgst * f, sgst: r.sgst * f, cess: r.cess * f });
      t14.set(ch, cur);
    }
  }
  const table14: Gstr1Result["table14"] = [];
  for (const ch of ["flipkart", "amazon", "myntra"] as const) {
    const a = t14.get(ch);
    if (!a || Math.abs(a.taxable) <= EPS) continue;
    const etin = etinFor(ch, b2c.find((l) => l.channel === ch && l.ecoGstin));
    if (!etin) warnings.push(`Add ${CHANNEL_LABEL[ch]}'s GSTIN in Settings to fill its Table 14 row.`);
    table14.push({ etin, channel: ch, ...roundAmt(a) });
  }
  if (mixed.length)
    warnings.push(
      `In ${[...new Set(mixed)].join(", ")}, returns on one channel were netted against another channel's sales in Table 7. Table 14 shares that state by each channel's own sales — check it with your CA.`,
    );
  if (unshared && table14.length > 1)
    warnings.push("A balance carried from earlier months with no sales this month was put on Flipkart's Table 14 row.");
  const etin = etinFor("flipkart");
  const table14a = table14aFor(table10, input.filed, settings.ecoGstin);
  const known = new Set([etin, etinFor("amazon"), etinFor("myntra")].filter(Boolean));
  for (const f of input.filed) {
    if (known.size && f.eco.some((e) => e.etin && !known.has(e.etin.toUpperCase())))
      warnings.push(`Your ${f.period} GSTR-1 used marketplace GSTIN ${f.eco.map((e) => e.etin).join(", ")}, which isn't one of the GSTINs in Settings.`);
  }

  const marketplaceNet = zeroAmt();
  for (const l of b2c) if (l.rate > 0 && l.channel === "flipkart") addAmt(marketplaceNet, l);

  return {
    month,
    sellerGstin: input.sellerGstin,
    ownState,
    posNet,
    table7,
    table8: { intra: r2(zeroRated.intra), inter: r2(zeroRated.inter), kind: settings.zeroRatedAs },
    table10,
    notPlaced,
    carryIn,
    carryOut,
    table12b2c,
    table12b2b,
    table12b2bPlaceholder,
    b2bLines,
    table13: docRanges(b2c.concat(b2bLines)),
    table14,
    table14a,
    marketplaceNet: roundAmt(marketplaceNet),
    warnings: [...new Set(warnings)],
  };
}

// ─────────────────────────── ITC vs ledger ───────────────────────────

export type LedgerInvoice = {
  id: string;
  vendor_name: string;
  vendor_gstin: string | null;
  invoice_number: string;
  invoice_date: string;
  total: number;
  cgst: number;
  sgst: number;
  igst: number;
  itc_eligible: boolean;
};

export type ItcMatch = {
  matched: { doc: TwoBDoc; inv: LedgerInvoice; how: string }[];
  notInLedger: TwoBDoc[];
  notIn2B: LedgerInvoice[];
  noGstin: LedgerInvoice[];
  reverse: { doc: TwoBDoc; inv: LedgerInvoice }[]; // in 2B but marked "not for ITC" in the ledger
};

const normNo = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const normName = (s: string) => s.toUpperCase().replace(/\b(PVT|PRIVATE|LTD|LIMITED|LLP|AND|THE|M\/S)\b/g, "").replace(/[^A-Z0-9]/g, "");

export function matchItc(docs: TwoBDoc[], ledger: LedgerInvoice[], month: string): ItcMatch {
  const used = new Set<string>();
  const out: ItcMatch = { matched: [], notInLedger: [], notIn2B: [], noGstin: [], reverse: [] };
  for (const d of docs) {
    const dn = normNo(d.number);
    const tries: [string, (i: LedgerInvoice) => boolean][] = [
      ["GSTIN + invoice no.", (i) => (i.vendor_gstin ?? "").toUpperCase() === d.gstin && normNo(i.invoice_number) === dn],
      ["invoice no.", (i) => dn.length >= 4 && normNo(i.invoice_number) === dn],
      [
        "GSTIN + amount",
        (i) => (i.vendor_gstin ?? "").toUpperCase() === d.gstin && Math.abs(Number(i.total) - Math.abs(d.value)) <= 2,
      ],
      [
        "supplier name + amount",
        (i) => {
          const a = normName(i.vendor_name);
          const b = normName(d.name);
          return a.length >= 4 && (a.includes(b) || b.includes(a)) && Math.abs(Number(i.total) - Math.abs(d.value)) <= 2;
        },
      ],
    ];
    let hit: { inv: LedgerInvoice; how: string } | null = null;
    for (const [how, test] of tries) {
      const inv = ledger.find((i) => !used.has(i.id) && test(i));
      if (inv) {
        hit = { inv, how };
        break;
      }
    }
    if (hit) {
      used.add(hit.inv.id);
      out.matched.push({ doc: d, ...hit });
      if (!hit.inv.itc_eligible && d.itcAvailable) out.reverse.push({ doc: d, inv: hit.inv });
    } else out.notInLedger.push(d);
  }
  for (const i of ledger) {
    if (used.has(i.id) || !i.itc_eligible || !i.invoice_date.startsWith(month)) continue;
    const t = Number(i.cgst) + Number(i.sgst) + Number(i.igst);
    if (!i.vendor_gstin) {
      if (t > 0) out.noGstin.push(i);
    } else out.notIn2B.push(i);
  }
  return out;
}

// ─────────────────────────────── GSTR-3B ───────────────────────────────

export type Heads = { igst: number; cgst: number; sgst: number };
export type Gstr3bResult = {
  t31a: Amt;
  t31c: number;
  t31d: Tax4 & { taxable: number };
  t32: { pos: string; taxable: number; igst: number }[];
  itc: { a1: Tax4; a3: Tax4; a4: Tax4; a5: Tax4; b1: Tax4; b2: Tax4; c: Tax4; d2: Tax4 };
  payment: {
    liability: Heads;
    negativeAdjusted: Heads;
    creditUsed: { igstFor: Heads; cgstFor: Heads; sgstFor: Heads };
    cashOutput: Heads;
    rcmCash: Heads;
    cashNeeded: number;
    cashAfterBalance: number;
    creditLeft: Heads;
  };
  warnings: string[];
};

const clamp0 = (n: number) => (n > 0 ? n : 0);

export function compute3B(input: {
  g1: Gstr1Result;
  twoB: Gstr2B | null;
  itc: ItcMatch | null;
  openingCredit: Heads;
  cashBalance: number;
  negativeLiability: Heads;
}): Gstr3bResult {
  const { g1, twoB } = input;
  const warnings: string[] = [];
  const t31a = zeroAmt();
  for (const r of g1.table7) addAmt(t31a, r);
  for (const a of g1.table10) addAmt(t31a, a.change);
  const t31aR = roundAmt(t31a);
  if (t31aR.taxable < -EPS || tax(t31aR) < -EPS)
    warnings.push(
      "3.1(a) comes out negative. The portal can't take a negative here: it shows 0 and records the negative in your Negative Liability Statement, which is used up against later months. Check with your CA.",
    );

  const t32map = new Map<string, { taxable: number; igst: number }>();
  for (const r of g1.table7) if (!r.intra) {
    const cur = t32map.get(r.pos) ?? { taxable: 0, igst: 0 };
    cur.taxable += r.taxable;
    cur.igst += r.igst;
    t32map.set(r.pos, cur);
  }
  for (const a of g1.table10) if (!a.intra) {
    const cur = t32map.get(a.pos) ?? { taxable: 0, igst: 0 };
    cur.taxable += a.change.taxable;
    cur.igst += a.change.igst;
    t32map.set(a.pos, cur);
  }
  const t32 = [...t32map.entries()]
    .map(([pos, v]) => ({ pos, taxable: r2(v.taxable), igst: r2(v.igst) }))
    .filter((r) => Math.abs(r.taxable) > EPS)
    .sort((a, b) => a.pos.localeCompare(b.pos));

  const s = twoB?.summary;
  const a1 = s?.["4A1"] ?? zero4();
  const a3 = s?.["4A3"] ?? zero4();
  const a4 = s?.["4A4"] ?? zero4();
  const a5 = s?.["4A5"] ?? zero4();
  const b2 = s?.["4B2"] ?? zero4();
  const d2 = s?.["4D2"] ?? zero4();
  const b1 = zero4();
  for (const r of input.itc?.reverse ?? []) {
    b1.igst += r.doc.tax.igst;
    b1.cgst += r.doc.tax.cgst;
    b1.sgst += r.doc.tax.sgst;
    b1.cess += r.doc.tax.cess;
  }
  const c: Tax4 = {
    igst: r2(a1.igst + a3.igst + a4.igst + a5.igst - b1.igst - b2.igst),
    cgst: r2(a1.cgst + a3.cgst + a4.cgst + a5.cgst - b1.cgst - b2.cgst),
    sgst: r2(a1.sgst + a3.sgst + a4.sgst + a5.sgst - b1.sgst - b2.sgst),
    cess: r2(a1.cess + a3.cess + a4.cess + a5.cess - b1.cess - b2.cess),
  };
  const rcmTaxable = (twoB?.docs ?? []).filter((d) => d.reverseCharge && d.section === "B2B").reduce((t, d) => t + d.taxable, 0);
  const t31d = { ...a3, taxable: r2(rcmTaxable) };
  if (!twoB) warnings.push("Upload your GSTR-2B to fill Table 4 (ITC) and 3.1(d).");

  // Payment (Rule 88A order). Output tax net of negative liability carried from earlier months.
  const liability: Heads = { igst: clamp0(t31aR.igst), cgst: clamp0(t31aR.cgst), sgst: clamp0(t31aR.sgst) };
  const neg = input.negativeLiability;
  const negativeAdjusted: Heads = {
    igst: Math.min(liability.igst, clamp0(neg.igst)),
    cgst: Math.min(liability.cgst, clamp0(neg.cgst)),
    sgst: Math.min(liability.sgst, clamp0(neg.sgst)),
  };
  const due: Heads = {
    igst: liability.igst - negativeAdjusted.igst,
    cgst: liability.cgst - negativeAdjusted.cgst,
    sgst: liability.sgst - negativeAdjusted.sgst,
  };
  const credit: Heads = {
    igst: clamp0(input.openingCredit.igst + c.igst),
    cgst: clamp0(input.openingCredit.cgst + c.cgst),
    sgst: clamp0(input.openingCredit.sgst + c.sgst),
  };
  const igstFor: Heads = { igst: 0, cgst: 0, sgst: 0 };
  const cgstFor: Heads = { igst: 0, cgst: 0, sgst: 0 };
  const sgstFor: Heads = { igst: 0, cgst: 0, sgst: 0 };
  // 1. IGST credit: IGST first, then the CGST/SGST shortfalls, then any CGST/SGST left.
  igstFor.igst = Math.min(credit.igst, due.igst);
  credit.igst -= igstFor.igst;
  due.igst -= igstFor.igst;
  const shortC = clamp0(due.cgst - credit.cgst);
  const shortS = clamp0(due.sgst - credit.sgst);
  igstFor.cgst = Math.min(credit.igst, shortC);
  credit.igst -= igstFor.cgst;
  igstFor.sgst = Math.min(credit.igst, shortS);
  credit.igst -= igstFor.sgst;
  const moreC = Math.min(credit.igst, due.cgst - igstFor.cgst);
  igstFor.cgst += moreC;
  credit.igst -= moreC;
  const moreS = Math.min(credit.igst, due.sgst - igstFor.sgst);
  igstFor.sgst += moreS;
  credit.igst -= moreS;
  due.cgst -= igstFor.cgst;
  due.sgst -= igstFor.sgst;
  // 2. CGST credit: CGST, then IGST.  3. SGST credit: SGST, then IGST. (CGST ↔ SGST never.)
  cgstFor.cgst = Math.min(credit.cgst, due.cgst);
  credit.cgst -= cgstFor.cgst;
  due.cgst -= cgstFor.cgst;
  sgstFor.sgst = Math.min(credit.sgst, due.sgst);
  credit.sgst -= sgstFor.sgst;
  due.sgst -= sgstFor.sgst;
  cgstFor.igst = Math.min(credit.cgst, due.igst);
  credit.cgst -= cgstFor.igst;
  due.igst -= cgstFor.igst;
  sgstFor.igst = Math.min(credit.sgst, due.igst);
  credit.sgst -= sgstFor.igst;
  due.igst -= sgstFor.igst;

  const rh = (h: Heads): Heads => ({ igst: r2(h.igst), cgst: r2(h.cgst), sgst: r2(h.sgst) });
  const cashOutput = rh(due);
  const rcmCash = rh({ igst: a3.igst, cgst: a3.cgst, sgst: a3.sgst });
  const cashNeeded = r2(cashOutput.igst + cashOutput.cgst + cashOutput.sgst + rcmCash.igst + rcmCash.cgst + rcmCash.sgst);
  if (input.itc && (input.itc.notInLedger.length || input.itc.noGstin.length))
    warnings.push("Some purchases don't line up between your 2B and the ledger — see the ITC check.");

  return {
    t31a: t31aR,
    t31c: r2(g1.table8.inter + g1.table8.intra),
    t31d,
    t32,
    itc: { a1, a3, a4, a5, b1: { igst: r2(b1.igst), cgst: r2(b1.cgst), sgst: r2(b1.sgst), cess: r2(b1.cess) }, b2, c, d2 },
    payment: {
      liability: rh(liability),
      negativeAdjusted: rh(negativeAdjusted),
      creditUsed: { igstFor: rh(igstFor), cgstFor: rh(cgstFor), sgstFor: rh(sgstFor) },
      cashOutput,
      rcmCash,
      cashNeeded,
      cashAfterBalance: r2(clamp0(cashNeeded - input.cashBalance)),
      creditLeft: rh(credit),
    },
    warnings,
  };
}

/** Most common YYYY-MM among the report's document dates. */
export function guessMonth(lines: SaleLine[]): string {
  const counts = new Map<string, number>();
  for (const l of lines) if (l.docDate) counts.set(l.docDate.slice(0, 7), (counts.get(l.docDate.slice(0, 7)) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
}

// ───────────────────── Several months at once (re-check filed months) ─────────────────────

export type MonthReport = { month: string; lines: SaleLine[] };
export type Recheck = {
  month: string;
  /** B2CS of an already-filed month that differs from what its Flipkart report says */
  ownFixes: Amendment[];
  /** Table 10 changes that filed month needed but never got */
  missed: Amendment[];
};
export type FilingResult = { g1: Gstr1Result; rechecks: Recheck[]; allTable10: Amendment[] };

const same = (a: Amt, b: Amt) =>
  Math.abs(a.taxable - b.taxable) < 0.01 && Math.abs(a.igst - b.igst) < 0.02 && Math.abs(a.cgst - b.cgst) < 0.02 && Math.abs(a.sgst - b.sgst) < 0.02;

/**
 * target = the month being filed now. Reports for earlier months are re-checked against
 * their filed GSTR-1: anything that should have been reported (or amended) and wasn't is
 * added to this month's Table 10, then this month's own returns are placed.
 */
export function computeFiling(input: {
  target: string;
  reports: MonthReport[];
  sellerGstin: string;
  filed: FiledGstr1[];
  settings: Settings;
  /** Carry-forward mode: a saved closing balance, valid for months after `after`. */
  opening?: { after: string; carry: Map<string, Amt> } | null;
}): FilingResult {
  const { target, settings, filed, sellerGstin } = input;
  if (settings.returnsMode === "carry") return carryForwardFiling(input);
  const working = effectiveB2cs(filed, target);
  const original = effectiveB2cs(filed, target); // untouched copy for "original" values
  const rechecks: Recheck[] = [];
  const earlier = input.reports.filter((r) => r.month < target).sort((a, b) => a.month.localeCompare(b.month));
  for (const rep of earlier) {
    const filedHere = filed.some((f) => f.period === rep.month);
    if (!filedHere) continue;
    // What the month should have been (its own returns placed against months before it).
    const before = new Map([...working].filter(([m]) => m < rep.month).map(([m, v]) => [m, new Map(v)] as const));
    const should = computeGstr1({ month: rep.month, lines: rep.lines, sellerGstin, filed, settings, baseline: before });
    const ownFixes: Amendment[] = [];
    const cur = working.get(rep.month) ?? new Map<string, Amt>();
    const keys = new Set<string>([...cur.keys(), ...should.table7.map((r) => groupKey(r.pos, r.rate, r.intra))]);
    for (const k of keys) {
      const [pos = "", rate = "0", kind = "inter"] = k.split("|");
      const filedAmt = roundAmt(cur.get(k) ?? zeroAmt());
      const t7 = should.table7.find((r) => groupKey(r.pos, r.rate, r.intra) === k);
      const want = roundAmt(t7 ?? zeroAmt());
      if (same(filedAmt, want)) continue;
      ownFixes.push({
        month: rep.month,
        pos,
        rate: Number(rate),
        intra: kind === "intra",
        original: filedAmt,
        revised: want,
        change: roundAmt({ taxable: want.taxable - filedAmt.taxable, igst: want.igst - filedAmt.igst, cgst: want.cgst - filedAmt.cgst, sgst: want.sgst - filedAmt.sgst, cess: want.cess - filedAmt.cess }),
        reason: "filed value differs from the Flipkart report",
      });
      cur.set(k, want);
    }
    working.set(rep.month, cur);
    const missed: Amendment[] = [];
    for (const a of should.table10) {
      const k = groupKey(a.pos, a.rate, a.intra);
      const now = roundAmt(working.get(a.month)?.get(k) ?? zeroAmt());
      if (same(now, a.revised)) continue; // already amended earlier
      const revised = roundAmt({
        taxable: Math.max(0, now.taxable + a.change.taxable),
        igst: Math.max(0, now.igst + a.change.igst),
        cgst: Math.max(0, now.cgst + a.change.cgst),
        sgst: Math.max(0, now.sgst + a.change.sgst),
        cess: Math.max(0, now.cess + a.change.cess),
      });
      if (revised.taxable <= EPS) Object.assign(revised, zeroAmt());
      const m = working.get(a.month) ?? new Map<string, Amt>();
      m.set(k, revised);
      working.set(a.month, m);
      missed.push({ ...a, original: now, revised, change: roundAmt({ taxable: revised.taxable - now.taxable, igst: revised.igst - now.igst, cgst: revised.cgst - now.cgst, sgst: revised.sgst - now.sgst, cess: revised.cess - now.cess }), reason: `missed when ${rep.month} was filed` });
    }
    if (ownFixes.length || missed.length) rechecks.push({ month: rep.month, ownFixes, missed });
  }

  const targetReport = input.reports.find((r) => r.month === target);
  const g1 = computeGstr1({ month: target, lines: targetReport?.lines ?? [], sellerGstin, filed, settings, baseline: working });

  // Merge every change per month + POS + rate: original = value on the portal now, revised = final value.
  const merged = new Map<string, Amendment>();
  const all = [...rechecks.flatMap((r) => [...r.ownFixes, ...r.missed]), ...g1.table10];
  for (const a of all) {
    const k = `${a.month}|${groupKey(a.pos, a.rate, a.intra)}`;
    const prev = merged.get(k);
    const orig = prev?.original ?? roundAmt(original.get(a.month)?.get(groupKey(a.pos, a.rate, a.intra)) ?? zeroAmt());
    const revised = a.revised;
    merged.set(k, {
      ...a,
      original: orig,
      revised,
      change: roundAmt({ taxable: revised.taxable - orig.taxable, igst: revised.igst - orig.igst, cgst: revised.cgst - orig.cgst, sgst: revised.sgst - orig.sgst, cess: revised.cess - orig.cess }),
      reason: prev ? `${prev.reason}; ${a.reason}` : a.reason,
    });
  }
  const allTable10 = [...merged.values()].filter((a) => !same(a.original, a.revised)).sort((a, b) => a.month.localeCompare(b.month) || a.pos.localeCompare(b.pos));
  // Table 14A follows the merged Table 10.
  g1.table10 = allTable10;
  g1.table14a = table14aFor(allTable10, filed, settings.ecoGstin);
  return { g1, rechecks, allTable10 };
}

function table14aFor(t10: Amendment[], filed: FiledGstr1[], ecoGstin: string) {
  const etin = ecoGstin.trim().toUpperCase();
  const byMonth = new Map<string, Amt>();
  for (const a of t10) {
    const cur = byMonth.get(a.month) ?? zeroAmt();
    addAmt(cur, a.change);
    byMonth.set(a.month, cur);
  }
  return [...byMonth.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([mm, change]) => {
      const f = filed.find((x) => x.period === mm);
      const e = f?.eco.find((x) => !etin || x.etin.toUpperCase() === etin) ?? f?.eco[0];
      const original = e ? roundAmt({ taxable: e.taxable, igst: e.igst, cgst: e.cgst, sgst: e.sgst, cess: 0 }) : null;
      const revised = original
        ? roundAmt({
            taxable: original.taxable + change.taxable,
            igst: original.igst + change.igst,
            cgst: original.cgst + change.cgst,
            sgst: original.sgst + change.sgst,
            cess: 0,
          })
        : null;
      return { month: mm, etin: e?.etin || etin, original, revised, change: roundAmt(change) };
    });
}

/**
 * Carry-forward mode. Walks the earlier months that were uploaded, oldest first:
 *  - a month with its filed GSTR-1 uploaded: balance = carried in + report net − filed value
 *    (this also catches a month filed higher or lower than Flipkart's report);
 *  - a month without it: assumed filed as this page worked it out, so only its carry-out goes on.
 * Starts from a saved closing balance when one is given for a month before the earliest upload.
 */
function carryForwardFiling(input: {
  target: string;
  reports: MonthReport[];
  sellerGstin: string;
  filed: FiledGstr1[];
  settings: Settings;
  opening?: { after: string; carry: Map<string, Amt> } | null;
}): FilingResult {
  const { target, settings, filed, sellerGstin } = input;
  const eff = effectiveB2cs(filed, target);
  const start = input.opening && input.opening.after < target ? input.opening : null;
  let carry = new Map<string, Amt>(start ? [...start.carry].map(([k, v]) => [k, amtOf(v)] as const) : []);
  const earlier = input.reports
    .filter((r) => r.month < target && (!start || r.month > start.after))
    .sort((a, b) => a.month.localeCompare(b.month));
  for (const rep of earlier) {
    const res = computeGstr1({ month: rep.month, lines: rep.lines, sellerGstin, filed, settings, carryIn: carry });
    const next = new Map<string, Amt>();
    if (filed.some((f) => f.period === rep.month)) {
      const fm = eff.get(rep.month) ?? new Map<string, Amt>();
      const net = new Map(res.posNet.map((r) => [keyOf(r), amtOf(r)] as const));
      for (const k of new Set([...carry.keys(), ...net.keys(), ...fm.keys()])) {
        const v = zeroAmt();
        addAmt(v, carry.get(k) ?? zeroAmt());
        addAmt(v, net.get(k) ?? zeroAmt());
        addAmt(v, fm.get(k) ?? zeroAmt(), -1);
        const r = roundAmt(v);
        if (Math.abs(r.taxable) >= 1) next.set(k, r); // ignore paise differences from rounding
      }
    } else {
      for (const r of res.carryOut) next.set(keyOf(r), amtOf(r));
    }
    carry = next;
  }
  const targetReport = input.reports.find((r) => r.month === target);
  const g1 = computeGstr1({ month: target, lines: targetReport?.lines ?? [], sellerGstin, filed, settings, carryIn: carry });
  return { g1, rechecks: [], allTable10: [] };
}
