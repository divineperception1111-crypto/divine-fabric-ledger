/**
 * Parsers for the monthly GST source files. Nothing here is specific to one month:
 * every figure comes from the uploaded files.
 *  - Flipkart "Sales Report" (.xlsx, sheets "Sales Report" + "Cash Back Report")
 *  - Flipkart "GST report" (.xlsx with "Section … in GSTR-1/GSTR-8" sheets) — optional cross-check
 *  - GSTR-2B (.xlsx downloaded from the GST portal)
 *  - Filed GSTR-1 (.zip or .json downloaded from the GST portal) — earlier months, for Table 10
 */
import type { Cell, Sheet } from "./xlsx-lite";
import { stateCode } from "./states";

export const STANDARD_RATES = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];

export const num = (v: Cell | undefined): number => {
  if (v == null || v === "") return 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const n = Number(String(v).replace(/[₹,\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
};
export const str = (v: Cell | undefined): string => (v == null ? "" : String(v).trim());
export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const normHead = (v: Cell | undefined) => str(v).toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ").trim();

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Excel serial date or text date → "YYYY-MM-DD" (or "" if unknown). */
export function isoDate(v: Cell | undefined): string {
  if (v == null || v === "") return "";
  if (typeof v === "number") {
    const d = new Date(Math.round((v - 25569) * 86400000));
    return d.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{4})[/.](\d{1,2})[/.](\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${(m[2] ?? "").padStart(2, "0")}-${(m[3] ?? "").padStart(2, "0")}`;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(s);
  if (m) return `${m[3]}-${(m[2] ?? "").padStart(2, "0")}-${(m[1] ?? "").padStart(2, "0")}`;
  m = /^(\d{1,2})[\s/-]([A-Za-z]{3})[A-Za-z]*[\s/,-]+(\d{4})/.exec(s);
  if (m) {
    const mon = MONTHS.indexOf((m[2] ?? "").toLowerCase()) + 1;
    if (mon > 0) return `${m[3]}-${String(mon).padStart(2, "0")}-${(m[1] ?? "").padStart(2, "0")}`;
  }
  return "";
}

export const GSTIN_RE = /^[0-9]{2}[A-Z0-9]{13}$/;
/** Only a real 15-character GSTIN counts ("NA", "-", blanks are ignored). */
export const gstinOrEmpty = (v: Cell | undefined) => {
  const s = str(v).toUpperCase();
  return GSTIN_RE.test(s) ? s : "";
};

export function snapRate(rate: number) {
  let best = rate;
  let diff = Infinity;
  for (const r of STANDARD_RATES) {
    const d = Math.abs(r - rate);
    if (d < diff) {
      diff = d;
      best = r;
    }
  }
  return diff <= 0.6 ? best : r2(rate);
}

function findHeader(sheet: Sheet, mustHave: string[]) {
  for (let i = 0; i < Math.min(sheet.rows.length, 30); i++) {
    const heads = (sheet.rows[i] ?? []).map(normHead);
    if (mustHave.every((h) => heads.some((x) => x.startsWith(h)))) return { index: i, heads };
  }
  return null;
}

function colFinder(heads: string[]) {
  return (...starts: string[]) => {
    for (const s of starts) {
      const i = heads.findIndex((h) => h === s);
      if (i >= 0) return i;
    }
    for (const s of starts) {
      const i = heads.findIndex((h) => h.startsWith(s));
      if (i >= 0) return i;
    }
    return -1;
  };
}

// ───────────────────────── Flipkart sales report ─────────────────────────

export type Channel = "flipkart" | "amazon" | "myntra" | "website";
export const CHANNEL_LABEL: Record<Channel, string> = { flipkart: "Flipkart", amazon: "Amazon", myntra: "Myntra", website: "Website" };

export type SaleLine = {
  channel: Channel;
  /** Marketplace (e-commerce operator) GSTIN for Table 14. "" = take it from Settings; website sales never go in Table 14. */
  ecoGstin: string;
  /** Tax was worked out from a tax-inclusive total: the calculator splits it into IGST or CGST + SGST from your own state. */
  splitLater?: boolean;
  kind: "sale" | "return" | "cashback";
  docType: "invoice" | "credit" | "debit";
  docNo: string;
  docDate: string;
  orderId: string;
  orderItemId: string;
  orderMonth: string; // YYYY-MM of the original order, when known
  hsn: string;
  qty: number; // signed
  taxable: number; // signed
  igst: number;
  cgst: number;
  sgst: number;
  cess: number;
  rate: number;
  state: string;
  pos: string | null; // two-digit state code
  buyerGstin: string; // set only for B2B sales
  sellerGstin: string;
};

export type SalesReport = { lines: SaleLine[]; sellerGstin: string; warnings: string[]; channel: Channel };

export function parseFlipkartSalesReport(sheets: Sheet[]): SalesReport {
  const warnings: string[] = [];
  const lines: SaleLine[] = [];
  let sellerGstin = "";

  const salesSheet = sheets.find((s) => findHeader(s, ["event type", "customer's delivery state"]));
  if (!salesSheet) throw new Error("Couldn't find the 'Sales Report' sheet. Upload Flipkart's monthly Sales Report (.xlsx).");
  {
    const h = findHeader(salesSheet, ["event type", "customer's delivery state"])!;
    const c = colFinder(h.heads);
    const col = {
      seller: c("seller gstin"),
      order: c("order id"),
      item: c("order item id"),
      hsn: c("hsn code"),
      event: c("event type"),
      sub: c("event sub type"),
      orderDate: c("order date"),
      qty: c("item quantity"),
      taxable: c("taxable value"),
      igstRate: c("igst rate"),
      igst: c("igst amount"),
      cgstRate: c("cgst rate"),
      cgst: c("cgst amount"),
      sgstRate: c("sgst rate"),
      sgst: c("sgst amount"),
      cess: c("luxury cess amount", "cess amount"),
      inv: c("buyer invoice id"),
      invDate: c("buyer invoice date"),
      state: c("customer's delivery state"),
      billState: c("customer's billing state"),
      b2b: c("business gst number"),
    };
    for (const row of salesSheet.rows.slice(h.index + 1)) {
      const event = str(row[col.event]).toLowerCase();
      if (!event) continue;
      const isReturn = event.startsWith("return") || event.startsWith("cancel");
      if (!isReturn && !event.startsWith("sale")) {
        warnings.push(`Skipped a Sales Report row with event type "${str(row[col.event])}".`);
        continue;
      }
      const sign = isReturn ? -1 : 1;
      const fix = (v: number) => (isReturn ? -Math.abs(v) : v);
      const taxable = fix(num(row[col.taxable]));
      const igst = fix(num(row[col.igst]));
      const cgst = fix(num(row[col.cgst]));
      const sgst = fix(num(row[col.sgst]));
      const cess = fix(num(row[col.cess]));
      let rate = num(row[col.igstRate]) || num(row[col.cgstRate]) + num(row[col.sgstRate]);
      if (rate > 0 && rate < 1 && Math.abs(taxable) > 0 && Math.abs(igst + cgst + sgst) / Math.abs(taxable) > 0.009) rate *= 100;
      if (!rate && taxable) rate = (Math.abs(igst + cgst + sgst) / Math.abs(taxable)) * 100;
      rate = snapRate(rate);
      const state = str(row[col.state]) || str(row[col.billState]);
      const pos = stateCode(state);
      if (!pos) warnings.push(`Unknown delivery state "${state}" on order ${str(row[col.order])}.`);
      const seller = str(row[col.seller]);
      if (seller) sellerGstin ||= seller;
      lines.push({
        channel: "flipkart",
        ecoGstin: "",
        kind: isReturn ? "return" : "sale",
        docType: isReturn ? "credit" : "invoice",
        docNo: str(row[col.inv]),
        docDate: isoDate(row[col.invDate]),
        orderId: str(row[col.order]),
        orderItemId: str(row[col.item]),
        orderMonth: isoDate(row[col.orderDate]).slice(0, 7),
        hsn: str(row[col.hsn]),
        qty: sign * Math.abs(num(row[col.qty])),
        taxable,
        igst,
        cgst,
        sgst,
        cess,
        rate,
        state,
        pos,
        buyerGstin: gstinOrEmpty(col.b2b >= 0 ? row[col.b2b] : null),
        sellerGstin: seller,
      });
    }
  }

  const cbSheet = sheets.find((s) => findHeader(s, ["document type", "credit note id"]));
  if (cbSheet) {
    const h = findHeader(cbSheet, ["document type", "credit note id"])!;
    const c = colFinder(h.heads);
    const col = {
      order: c("order id"),
      item: c("order item id"),
      type: c("document type"),
      id: c("credit note id"),
      date: c("invoice date"),
      taxable: c("taxable value"),
      igstRate: c("igst rate"),
      igst: c("igst amount"),
      cgstRate: c("cgst rate"),
      cgst: c("cgst amount"),
      sgstRate: c("sgst rate"),
      sgst: c("sgst amount"),
      cess: c("luxury cess amount", "cess amount"),
      state: c("customer's delivery state"),
      b2b: c("business gst number"),
      seller: c("seller gstin"),
    };
    for (const row of cbSheet.rows.slice(h.index + 1)) {
      const type = str(row[col.type]).toLowerCase();
      if (!type) continue;
      const taxable = num(row[col.taxable]);
      const igst = num(row[col.igst]);
      const cgst = num(row[col.cgst]);
      const sgst = num(row[col.sgst]);
      let rate = num(row[col.igstRate]) || num(row[col.cgstRate]) + num(row[col.sgstRate]);
      if (!rate && taxable) rate = (Math.abs(igst + cgst + sgst) / Math.abs(taxable)) * 100;
      rate = snapRate(rate);
      const state = str(row[col.state]);
      lines.push({
        channel: "flipkart",
        ecoGstin: "",
        kind: "cashback",
        docType: type.startsWith("debit") ? "debit" : "credit",
        docNo: str(row[col.id]),
        docDate: isoDate(row[col.date]),
        orderId: str(row[col.order]),
        orderItemId: str(row[col.item]),
        orderMonth: "",
        hsn: "",
        qty: 0,
        taxable,
        igst,
        cgst,
        sgst,
        cess: num(row[col.cess]),
        rate,
        state,
        pos: stateCode(state),
        buyerGstin: gstinOrEmpty(col.b2b >= 0 ? row[col.b2b] : null),
        sellerGstin: str(row[col.seller]),
      });
    }
  } else {
    warnings.push("No 'Cash Back Report' sheet found — bank-offer debit/credit notes (if any) are not included.");
  }

  // Cashback notes carry no HSN: take it (and the original order month) from the matching sale/return row.
  for (const l of lines) {
    if (l.kind !== "cashback") continue;
    const match =
      lines.find((x) => x.kind !== "cashback" && x.orderItemId && x.orderItemId === l.orderItemId && x.rate === l.rate) ??
      lines.find((x) => x.kind !== "cashback" && x.orderId === l.orderId && x.rate === l.rate) ??
      lines.find((x) => x.kind !== "cashback" && x.orderId === l.orderId);
    if (match) {
      l.hsn = match.hsn;
      l.orderMonth = match.orderMonth;
    } else warnings.push(`Cashback note ${l.docNo} (order ${l.orderId}) has no matching sale/return row, so its HSN is unknown.`);
  }

  return { lines, sellerGstin: sellerGstin.toUpperCase(), warnings, channel: "flipkart" };
}

// ─────────────── Amazon MTR, Myntra GST report, own website orders ───────────────
//
// Each channel has its own column map (case, spaces and underscores ignored: "customer_state" =
// "Customer State"). Exact names are tried first, then "starts with".

type ColMap = Record<string, readonly string[]>;
type Cols = Record<string, number>;

/** Amazon Merchant Tax Report (MTR B2C / B2B). */
const AMAZON_COLS = {
  type: ["transaction type"],
  invoice: ["invoice number"],
  creditNote: ["credit note no", "credit note number"],
  invoiceDate: ["invoice date"],
  creditDate: ["credit note date"],
  orderDate: ["order date"],
  order: ["order id"],
  item: ["shipment item id", "order item id"],
  hsn: ["hsn/sac"],
  qty: ["quantity"],
  taxable: ["tax exclusive gross", "taxable value"],
  total: ["invoice amount"],
  igstRate: ["igst rate"],
  cgstRate: ["cgst rate"],
  sgstRate: ["sgst rate", "utgst rate"],
  igst: ["igst tax", "igst amount"],
  cgst: ["cgst tax", "cgst amount"],
  sgst: ["sgst tax", "sgst amount"],
  utgst: ["utgst tax", "utgst amount"],
  cess: ["compensatory cess tax", "compensatory cess amount", "cess amount"],
  state: ["ship to state"],
  stateCode: ["ship to state code"],
  buyerGstin: ["customer bill to gstid", "buyer gstin"],
  seller: ["seller gstin"],
} as const satisfies ColMap;

/** Myntra GST report (.csv / .xlsx). */
const MYNTRA_COLS = {
  type: ["order status", "event type"],
  invoice: ["invoice number"],
  invoiceDate: ["invoice date"],
  order: ["seller order id", "order release id", "order id"],
  state: ["customer state", "delivery state"],
  hsn: ["hsn code"],
  qty: ["quantity"],
  taxable: ["taxable value"],
  igst: ["igst amount"],
  cgst: ["cgst amount"],
  sgst: ["sgst amount"],
  rate: ["tax rate"],
  buyerGstin: ["buyer gstin", "customer gstin"],
  seller: ["seller gstin"],
} as const satisfies ColMap;

/** Your own website's orders export (.csv). */
const WEBSITE_COLS = {
  invoice: ["invoice no"],
  orderDate: ["order date"],
  type: ["status"],
  state: ["delivery state"],
  hsn: ["hsn"],
  qty: ["quantity"],
  rate: ["gst rate"],
  total: ["total amount"],
  taxable: ["taxable value"],
  igst: ["igst"],
  cgst: ["cgst"],
  sgst: ["sgst"],
  buyerGstin: ["buyer gstin"],
} as const satisfies ColMap;

function pickCols(heads: string[], map: ColMap): Cols {
  const c = colFinder(heads);
  const out: Cols = {};
  for (const [k, names] of Object.entries(map)) out[k] = c(...names);
  return out;
}

function headerRow(sheet: Sheet, test: (heads: string[]) => boolean) {
  for (let i = 0; i < Math.min(sheet.rows.length, 30); i++) {
    const heads = (sheet.rows[i] ?? []).map(normHead);
    if (test(heads)) return { index: i, heads };
  }
  return null;
}
const hasExact = (heads: string[], ...names: string[]) => names.every((n) => heads.includes(n));
const has = (heads: string[], ...names: string[]) => names.every((n) => heads.some((h) => h === n || h.startsWith(n)));

/** Columns that only marketplace reports have — a file with any of these is never read as a website export. */
const MARKETPLACE_MARK = /myntra|flipkart|amazon|^seller order id|^order release id|^customer state|^transaction type|^event type|^ship to state|^tax exclusive gross|^seller gstin/;

/** Which channel a sheet comes from, judged by its column headers. */
export function detectChannel(sheet: Sheet): { channel: Channel; index: number; heads: string[] } | null {
  const amazon = headerRow(sheet, (h) => has(h, "transaction type", "ship to state") && (has(h, "tax exclusive gross") || has(h, "hsn/sac")));
  if (amazon) return { channel: "amazon", ...amazon };
  const myntra = headerRow(
    sheet,
    (h) => hasExact(h, "customer state") || h.some((x) => x.includes("myntra")) || hasExact(h, "seller order id", "taxable value"),
  );
  if (myntra) return { channel: "myntra", ...myntra };
  const site = headerRow(
    sheet,
    (h) => hasExact(h, "invoice no", "delivery state", "total amount") && !h.some((x) => MARKETPLACE_MARK.test(x)),
  );
  if (site) return { channel: "website", ...site };
  return null;
}

/** Rate as a percentage: 0.05 → 5, "5%" → 5. */
const pct = (v: Cell | undefined) => {
  const n = num(typeof v === "string" ? v.replace("%", "") : v);
  return n > 0 && n < 1 ? n * 100 : n;
};

/**
 * Amazon "Merchant Tax Report" (MTR B2C / B2B), Myntra GST report, or your own website's orders CSV.
 * Website rows with only a tax-inclusive "Total Amount" are split back using "GST Rate"
 * (or `defaultRate`, 5% unless you change it, when it's blank).
 */
export function parseChannelSales(sheets: Sheet[], _fileName = "", defaultRate = 5): SalesReport {
  const warnings: string[] = [];
  const lines: SaleLine[] = [];
  let sellerGstin = "";
  let channel: Channel | null = null;

  for (const sheet of sheets) {
    const d = detectChannel(sheet);
    if (!d) continue;
    if (channel && channel !== d.channel) {
      warnings.push(`Sheet "${sheet.name}" looks like a ${CHANNEL_LABEL[d.channel]} report; only ${CHANNEL_LABEL[channel]} sheets were read. Upload it as its own file.`);
      continue;
    }
    channel = d.channel;
    const map: ColMap = d.channel === "amazon" ? AMAZON_COLS : d.channel === "myntra" ? MYNTRA_COLS : WEBSITE_COLS;
    const col = pickCols(d.heads, map);
    const at = (row: Cell[], k: string) => ((col[k] ?? -1) >= 0 ? row[col[k]!] : null);
    if (d.channel === "myntra") {
      const missing = ["invoice", "state", "taxable"].filter((k) => (col[k] ?? -1) < 0);
      if (missing.length) warnings.push(`Myntra file is missing: ${missing.map((k) => MYNTRA_COLS[k as keyof typeof MYNTRA_COLS][0].replace(/ /g, "_")).join(", ")}.`);
    }
    if (d.channel === "website" && (col.type ?? -1) < 0) warnings.push('Website file has no "Status" column, so every row was read as a paid sale.');
    let defaulted = 0;
    const skipped = new Map<string, number>();
    const skip = (why: string) => skipped.set(why, (skipped.get(why) ?? 0) + 1);
    let siteCancelled = 0;

    for (const row of sheet.rows.slice(d.index + 1)) {
      if (!row.some((c) => c != null && c !== "")) continue;
      if (/total/.test(str(row[0]).toLowerCase())) continue; // summary rows at the bottom
      const typeRaw = str(at(row, "type"));
      const type = typeRaw.toLowerCase();

      let rate = pct(at(row, "rate")) || pct(at(row, "igstRate")) || pct(at(row, "cgstRate")) + pct(at(row, "sgstRate"));
      let taxable = num(at(row, "taxable"));
      let igst = num(at(row, "igst"));
      let cgst = num(at(row, "cgst"));
      let sgst = num(at(row, "sgst")) + num(at(row, "utgst"));
      const cess = num(at(row, "cess"));
      const total = num(at(row, "total"));

      let isReturn: boolean;
      if (d.channel === "myntra") {
        // return / RTO / cancel, or a negative taxable value = return; anything else = sale
        isReturn = /return|rto|cancel/.test(type) || taxable < 0;
      } else if (d.channel === "website") {
        // "cancelled" = an unpaid checkout that never got a tax invoice: ignore it.
        // Only "refunded" / "returned" undo a sale.
        if (/cancel/.test(type)) {
          siteCancelled++;
          continue;
        }
        if (/refund|return/.test(type)) isReturn = true;
        else if (!type || /^paid/.test(type)) isReturn = false;
        else {
          skip(typeRaw);
          continue;
        }
      } else {
        // Amazon: Shipment = sale; Refund / Cancel undo a sale; FreeReplacement isn't a supply
        if (/replacement/.test(type)) {
          skip(typeRaw);
          continue;
        }
        isReturn = /refund|return|cancel/.test(type);
      }
      const fix = (v: number) => (isReturn ? -Math.abs(v) : Math.abs(v));

      let splitLater = false;
      const taxSum = Math.abs(igst) + Math.abs(cgst) + Math.abs(sgst);
      if (taxable) {
        if (!rate) rate = (taxSum / Math.abs(taxable)) * 100;
        if (!taxSum && rate) {
          // no tax amounts in the file: work them out from the rate
          igst = (Math.abs(taxable) * rate) / 100;
          cgst = 0;
          sgst = 0;
          splitLater = true;
        }
      } else {
        if (!total) continue;
        if (!rate) {
          rate = defaultRate;
          defaulted++;
        }
        if (taxSum) taxable = Math.abs(total) - taxSum - Math.abs(cess);
        else {
          taxable = Math.abs(total) / (1 + rate / 100);
          igst = Math.abs(total) - taxable; // split into IGST or CGST + SGST once your own state is known
          cgst = 0;
          sgst = 0;
          splitLater = true;
        }
      }
      rate = snapRate(rate);

      const code = str(at(row, "stateCode"));
      const state = str(at(row, "state"));
      const pos = (/^\d{1,2}$/.test(code) ? stateCode(code.padStart(2, "0")) : null) ?? stateCode(state);
      const invNo = str(at(row, "invoice"));
      const order = str(at(row, "order")) || invNo;
      if (!pos) warnings.push(`Unknown delivery state "${state || code}" on ${order || "a row"}.`);
      const seller = str(at(row, "seller"));
      if (seller) sellerGstin ||= seller;
      const cnNo = str(at(row, "creditNote"));
      const invDate = isoDate(at(row, "invoiceDate")) || isoDate(at(row, "orderDate"));
      const cnDate = isoDate(at(row, "creditDate"));
      lines.push({
        channel: d.channel,
        ecoGstin: "",
        splitLater,
        kind: isReturn ? "return" : "sale",
        docType: isReturn ? "credit" : "invoice",
        // Myntra's return rows carry their own note number in invoice_number. Amazon uses a credit-note column.
        // A website refund keeps the original invoice number, so it isn't listed as a credit note in Table 13.
        docNo: isReturn ? (d.channel === "myntra" ? invNo : cnNo) : invNo,
        docDate: isReturn ? cnDate || invDate : invDate,
        orderId: order,
        orderItemId: str(at(row, "item")),
        orderMonth: (isoDate(at(row, "orderDate")) || invDate).slice(0, 7),
        hsn: str(at(row, "hsn")),
        qty: (isReturn ? -1 : 1) * Math.abs(num(at(row, "qty")) || 1),
        taxable: fix(taxable),
        igst: fix(igst),
        cgst: fix(cgst),
        sgst: fix(sgst),
        cess: fix(cess),
        rate,
        state,
        pos,
        buyerGstin: gstinOrEmpty(at(row, "buyerGstin")),
        sellerGstin: seller,
      });
    }
    if (defaulted) warnings.push(`${defaulted} row(s) had no GST Rate, so ${defaultRate}% was assumed and the tax was taken out of Total Amount.`);
    for (const [why, n] of skipped) warnings.push(`${n} row(s) with status "${why}" were skipped (not paid, refunded or returned).`);
    if (d.channel === "myntra") {
      // A return that reuses a sale's invoice number in the same file is the original invoice, not a new note.
      const saleNos = new Set(lines.filter((l) => l.kind === "sale" && l.docNo).map((l) => l.docNo));
      for (const l of lines) if (l.kind === "return" && saleNos.has(l.docNo)) l.docNo = "";
    }
    if (d.channel === "website") {
      if (siteCancelled) warnings.push(`${siteCancelled} cancelled website row(s) were skipped (unpaid checkouts, no tax invoice). If a paid order was cancelled and refunded, mark it "refunded" in the file.`);
      const paid = new Set(lines.filter((l) => l.kind === "sale").map((l) => l.orderId));
      const lonely = [...new Set(lines.filter((l) => l.kind === "return" && !paid.has(l.orderId)).map((l) => l.orderId))];
      if (lonely.length)
        warnings.push(
          `${lonely.length} refunded/returned invoice(s) have no "paid" row in this file (${lonely.slice(0, 5).join(", ")}${lonely.length > 5 ? "…" : ""}). If the sale was in an earlier month that's right; if your export shows each order only once with its latest status, that sale was never counted and this month comes out too low.`,
        );
    }
  }
  if (!channel)
    throw new Error(
      'Couldn\'t tell which report this is. Expected a Flipkart Sales Report, an Amazon MTR, a Myntra GST report (customer_state / seller_order_id + taxable_value) or your website export (Invoice No, Delivery State, Total Amount).',
    );
  if (channel === "website" && !lines.some((l) => l.hsn)) warnings.push("The website file has no HSN values, so Table 12 will show those sales as UNKNOWN.");
  return { lines, sellerGstin: sellerGstin.toUpperCase(), warnings, channel };
}

/** Any sales file from Box 1: Flipkart's Sales Report, or Amazon / Myntra / website. */
export function parseAnySalesReport(sheets: Sheet[], fileName = "", defaultRate = 5): SalesReport {
  if (sheets.some((s) => findHeader(s, ["event type", "customer's delivery state"]))) return parseFlipkartSalesReport(sheets);
  return parseChannelSales(sheets, fileName, defaultRate);
}

// ───────────────────── Flipkart GST report (optional) ─────────────────────

export type FlipkartGstReport = {
  ecoGstin: string;
  tcsNetTaxable: number;
  tcsTax: { igst: number; cgst: number; sgst: number };
  tcsCollected: number;
  byState: { pos: string | null; state: string; taxable: number; tax: number; rate: number }[];
};

export function parseFlipkartGstReport(sheets: Sheet[]): FlipkartGstReport | null {
  const g8 = sheets.find((s) => /gstr-8/i.test(s.name));
  if (!g8) return null;
  const h = findHeader(g8, ["gstin of flipkart"]) ?? findHeader(g8, ["net taxable value"]);
  if (!h) return null;
  const c = colFinder(h.heads);
  const out: FlipkartGstReport = {
    ecoGstin: "",
    tcsNetTaxable: 0,
    tcsTax: { igst: 0, cgst: 0, sgst: 0 },
    tcsCollected: 0,
    byState: [],
  };
  for (const row of g8.rows.slice(h.index + 1)) {
    if (!str(row[0])) continue;
    out.ecoGstin ||= str(row[c("gstin of flipkart")]).toUpperCase();
    out.tcsNetTaxable += num(row[c("net taxable value")]);
    out.tcsTax.igst += num(row[c("igst amount")]);
    out.tcsTax.cgst += num(row[c("cgst amount")]);
    out.tcsTax.sgst += num(row[c("sgst amount")]);
    out.tcsCollected += num(row[c("tcs igst amount")]) + num(row[c("tcs cgst amount")]) + num(row[c("tcs sgst amount")]);
  }
  for (const s of sheets) {
    const inter = /7\s*\(\s*b\s*\)/i.test(s.name);
    const intra = /7\s*\(\s*a\s*\)/i.test(s.name);
    if (!inter && !intra) continue;
    const hh = findHeader(s, ["aggregate taxable value"]);
    if (!hh) continue;
    const c2 = colFinder(hh.heads);
    for (const row of s.rows.slice(hh.index + 1)) {
      if (!str(row[0])) continue;
      const state = inter ? str(row[c2("delivered state (pos)")]) : "own state";
      const tax = inter ? num(row[c2("igst amount")]) : num(row[c2("cgst amount")]) + num(row[c2("sgst /ut amount", "sgst/ut amount")]);
      const rate = inter ? num(row[c2("igst %")]) : num(row[c2("cgst %")]) * 2;
      out.byState.push({ pos: inter ? stateCode(state) : null, state, taxable: num(row[c2("aggregate taxable value")]), tax, rate: snapRate(rate) });
    }
  }
  return out;
}

// ─────────────────────────────── GSTR-2B ───────────────────────────────

export type Tax4 = { igst: number; cgst: number; sgst: number; cess: number };
export const zero4 = (): Tax4 => ({ igst: 0, cgst: 0, sgst: 0, cess: 0 });
const add4 = (a: Tax4, b: Tax4, sign = 1) => {
  a.igst += sign * b.igst;
  a.cgst += sign * b.cgst;
  a.sgst += sign * b.sgst;
  a.cess += sign * b.cess;
};

export type TwoBDoc = {
  section: "B2B" | "B2B-CDNR" | "ECO" | "B2BA" | "B2B-CDNRA";
  gstin: string;
  name: string;
  number: string;
  type: string; // Regular / Credit Note / Debit Note …
  date: string;
  value: number;
  taxable: number;
  tax: Tax4;
  reverseCharge: boolean;
  itcAvailable: boolean;
  reason: string;
};

export type Gstr2B = {
  /** 3B table → amounts, already netted for credit notes, straight from the 2B summary sheets */
  summary: Record<"4A1" | "4A3" | "4A4" | "4A5" | "4B2" | "4D2", Tax4>;
  docs: TwoBDoc[];
  warnings: string[];
};

const ROMAN = /^(i|ii|iii|iv|v|vi|vii|viii|ix|x)$/i;

function tableKey(code: string): keyof Gstr2B["summary"] | null {
  const all = [...code.replace(/\s+/g, "").matchAll(/4\(([A-D])\)\((\d)\)/gi)];
  const last = all[all.length - 1];
  if (!last) return null;
  const k = `4${(last[1] ?? "").toUpperCase()}${last[2]}`;
  return (["4A1", "4A3", "4A4", "4A5", "4B2", "4D2"] as const).find((x) => x === k) ?? null;
}

function readSummarySheet(sheet: Sheet | undefined, into: Gstr2B["summary"], partBSign: number) {
  if (!sheet) return;
  let partB = false;
  for (const row of sheet.rows) {
    const c0 = str(row[0]);
    if (/^part\s*b/i.test(c0)) partB = true;
    if (/^part\s*a/i.test(c0)) partB = false;
    const code = str(row[2]);
    if (!code) continue;
    const isTotalRow = ROMAN.test(c0);
    // Part A: use the section totals (roman-numbered rows). Part B (credit notes): use the detail rows.
    if (!partB && !isTotalRow) continue;
    if (partB && isTotalRow) continue;
    const key = tableKey(code);
    if (!key) continue;
    const t: Tax4 = { igst: num(row[3]), cgst: num(row[4]), sgst: num(row[5]), cess: num(row[6]) };
    add4(into[key], t, partB ? partBSign : 1);
  }
}

function readDocSheet(sheet: Sheet | undefined, section: TwoBDoc["section"]): TwoBDoc[] {
  if (!sheet) return [];
  const hi = sheet.rows.findIndex((r) => r.some((c) => /^gstin of (supplier|eco)$/i.test(str(c))));
  if (hi < 0) return [];
  const top = sheet.rows[hi] ?? [];
  const sub = sheet.rows[hi + 1] ?? [];
  const width = Math.max(top.length, sub.length);
  const heads: string[] = [];
  for (let i = 0; i < width; i++) heads.push(normHead(sub[i]) || normHead(top[i]));
  const c = colFinder(heads);
  const col = {
    gstin: c("gstin of supplier", "gstin of eco"),
    name: c("trade/legal name"),
    number: c("invoice number", "note number", "document number"),
    type: c("invoice type", "note type", "document type"),
    date: c("invoice date", "note date", "document date"),
    value: c("invoice value(₹)", "note value (₹)", "document value(₹)", "invoice value", "note value", "document value"),
    rcm: c("supply attract reverse charge"),
    taxable: c("taxable value (₹)", "taxable value"),
    igst: c("integrated tax(₹)"),
    cgst: c("central tax(₹)"),
    sgst: c("state/ut tax(₹)"),
    cess: c("cess(₹)"),
    itc: c("itc availability"),
    reason: c("reason"),
  };
  const out: TwoBDoc[] = [];
  for (const row of sheet.rows.slice(hi + 2)) {
    const gstin = str(row[col.gstin]);
    if (!/^[0-9]{2}[A-Z0-9]{13}$/i.test(gstin)) continue;
    const type = str(row[col.type]);
    // Credit notes reduce ITC — store their tax as negative.
    const sign = /credit/i.test(type) ? -1 : 1;
    out.push({
      section,
      gstin: gstin.toUpperCase(),
      name: str(row[col.name]),
      number: str(row[col.number]),
      type,
      date: isoDate(row[col.date]),
      value: sign * num(row[col.value]),
      taxable: sign * num(row[col.taxable]),
      tax: {
        igst: sign * num(row[col.igst]),
        cgst: sign * num(row[col.cgst]),
        sgst: sign * num(row[col.sgst]),
        cess: sign * num(row[col.cess]),
      },
      reverseCharge: /^y/i.test(str(row[col.rcm])),
      itcAvailable: col.itc < 0 ? true : !/^no/i.test(str(row[col.itc])),
      reason: str(row[col.reason]),
    });
  }
  return out;
}

export function parseGstr2B(sheets: Sheet[]): Gstr2B {
  const byName = (n: string) => sheets.find((s) => s.name.trim().toLowerCase() === n.toLowerCase());
  if (!byName("ITC Available")) throw new Error("Couldn't find the 'ITC Available' sheet. Upload the GSTR-2B Excel from the GST portal.");
  const summary: Gstr2B["summary"] = { "4A1": zero4(), "4A3": zero4(), "4A4": zero4(), "4A5": zero4(), "4B2": zero4(), "4D2": zero4() };
  readSummarySheet(byName("ITC Available"), summary, -1);
  const notAvail: Gstr2B["summary"] = { "4A1": zero4(), "4A3": zero4(), "4A4": zero4(), "4A5": zero4(), "4B2": zero4(), "4D2": zero4() };
  readSummarySheet(byName("ITC not available"), notAvail, -1);
  add4(summary["4D2"], notAvail["4D2"]);
  readSummarySheet(byName("ITC Reversal"), summary, -1);
  for (const k of Object.keys(summary) as (keyof Gstr2B["summary"])[]) {
    const t = summary[k];
    t.igst = r2(t.igst);
    t.cgst = r2(t.cgst);
    t.sgst = r2(t.sgst);
    t.cess = r2(t.cess);
  }
  const docs = [
    ...readDocSheet(byName("B2B"), "B2B"),
    ...readDocSheet(byName("B2B-CDNR"), "B2B-CDNR"),
    ...readDocSheet(byName("ECO"), "ECO"),
    ...readDocSheet(byName("B2BA"), "B2BA"),
    ...readDocSheet(byName("B2B-CDNRA"), "B2B-CDNRA"),
  ];
  const warnings: string[] = [];
  if (docs.some((d) => d.section === "B2BA" || d.section === "B2B-CDNRA"))
    warnings.push("Your 2B has supplier amendments (B2BA / CDNRA). They are counted in the 2B summary, but check them with your CA.");
  return { summary, docs, warnings };
}

// ─────────────────────────── Filed GSTR-1 (JSON) ───────────────────────────

export type B2csRow = { pos: string; rate: number; intra: boolean; txval: number; igst: number; cgst: number; sgst: number; cess: number };
export type FiledGstr1 = {
  gstin: string;
  period: string; // YYYY-MM
  b2cs: B2csRow[];
  /** amendments filed in this return, for earlier months */
  b2csa: (B2csRow & { month: string })[];
  eco: { etin: string; taxable: number; igst: number; cgst: number; sgst: number }[];
};

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const jn = (v: unknown) => num(typeof v === "number" || typeof v === "string" ? v : null);
const fpToMonth = (fp: string) => (/^\d{6}$/.test(fp) ? `${fp.slice(2)}-${fp.slice(0, 2)}` : "");

function b2csRow(o: Json, fallback?: Json): B2csRow {
  const f = fallback ?? {};
  const pos = String(o["pos"] ?? f["pos"] ?? "").padStart(2, "0");
  const sply = String(o["sply_ty"] ?? f["sply_ty"] ?? "INTER").toUpperCase();
  return {
    pos,
    rate: snapRate(jn(o["rt"])),
    intra: sply.startsWith("INTRA"),
    txval: jn(o["txval"]),
    igst: jn(o["iamt"]),
    cgst: jn(o["camt"]),
    sgst: jn(o["samt"]),
    cess: jn(o["csamt"]),
  };
}

export function parseFiledGstr1(text: string): FiledGstr1 {
  let data: Json;
  try {
    data = obj(JSON.parse(text));
  } catch {
    throw new Error("This file isn't a GSTR-1 JSON download.");
  }
  const period = fpToMonth(String(data["fp"] ?? ""));
  if (!period) throw new Error("This JSON has no return period (fp) — is it a GSTR-1 download?");
  const b2cs = arr(data["b2cs"]).map((x) => b2csRow(obj(x)));
  const b2csa: FiledGstr1["b2csa"] = [];
  for (const a of arr(data["b2csa"])) {
    const o = obj(a);
    const month = fpToMonth(String(o["omon"] ?? ""));
    const items = arr(o["itms"]);
    if (items.length) for (const it of items) b2csa.push({ ...b2csRow(obj(it), o), month });
    else b2csa.push({ ...b2csRow(o), month });
  }
  const eco = arr(obj(data["supeco"])["clttx"]).map((x) => {
    const o = obj(x);
    return { etin: String(o["etin"] ?? ""), taxable: jn(o["suppval"]), igst: jn(o["igst"]), cgst: jn(o["cgst"]), sgst: jn(o["sgst"]) };
  });
  return { gstin: String(data["gstin"] ?? ""), period, b2cs, b2csa, eco };
}
