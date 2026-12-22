import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { listInvoices } from "@/lib/invoices.functions";
import { Chip, Field, PageTitle, PopButton, PopCard, PopInput, PopSelect } from "@/components/pop";
import { inr, monthLabel } from "@/lib/format";
import { readCsv, readXlsx, readZipText, type Sheet } from "@/lib/gst/xlsx-lite";
import {
  parseFiledGstr1,
  parseFlipkartGstReport,
  parseAnySalesReport,
  parseGstr2B,
  CHANNEL_LABEL,
  type Channel,
  type FiledGstr1,
  type FlipkartGstReport,
  type Gstr2B,
  type SaleLine,
  type Tax4,
} from "@/lib/gst/parse";
import {
  carryMap,
  compute3B,
  computeFiling,
  guessMonth,
  matchItc,
  type Amendment,
  type LedgerInvoice,
  type PosRow,
  type Settings,
} from "@/lib/gst/compute";
import { stateLabel } from "@/lib/gst/states";

export const Route = createFileRoute("/_authenticated/gst-file")({
  head: () => ({
    meta: [
      { title: "File GST — Divine Perception 11:11" },
      { name: "description", content: "Monthly GSTR-1 and GSTR-3B values worked out from your Flipkart, Amazon, Myntra and website sales and GSTR-2B." },
    ],
  }),
  component: GstFilePage,
});

type SalesFile = { name: string; channel: Channel; month: string; lines: SaleLine[]; sellerGstin: string; warnings: string[] };
type FiledFile = { name: string; ret: FiledGstr1 };

const SETTINGS_KEY = "gst-file-settings-v1";
const DEFAULT_SETTINGS: Settings = {
  zeroRatedAs: "exempt",
  uqc: "NOS",
  ecoGstin: "",
  amazonEcoGstin: "",
  myntraEcoGstin: "",
  websiteRate: 5,
  returnsMode: "carry",
};
const CARRY_KEY = "gst-carry-forward-v1";
type SavedCarry = { after: string; rows: PosRow[] };

function loadCarry(): SavedCarry | null {
  try {
    const raw = localStorage.getItem(CARRY_KEY);
    return raw ? (JSON.parse(raw) as SavedCarry) : null;
  } catch {
    return null;
  }
}

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<Settings>) } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

const n2 = (n: number) => (Math.abs(n) < 0.005 ? "0.00" : n.toFixed(2));
const DOC_LABEL = { invoice: "Invoices for outward supply", credit: "Credit Note", debit: "Debit Note" } as const;

function GstFilePage() {
  const invoicesFn = useServerFn(listInvoices);
  const { data: invoices } = useQuery({ queryKey: ["invoices"], queryFn: () => invoicesFn() });

  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  useEffect(() => setSettings(loadSettings()), []);
  const saveSettings = (s: Settings) => {
    setSettings(s);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  };

  const [sales, setSales] = useState<SalesFile[]>([]);
  const [fk, setFk] = useState<{ name: string; report: FlipkartGstReport } | null>(null);
  const [twoB, setTwoB] = useState<{ name: string; data: Gstr2B } | null>(null);
  const [filed, setFiled] = useState<FiledFile[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [target, setTarget] = useState("");
  const [opening, setOpening] = useState({ igst: 0, cgst: 0, sgst: 0 });
  const [negative, setNegative] = useState({ igst: 0, cgst: 0, sgst: 0 });
  const [cash, setCash] = useState(0);
  const [savedCarry, setSavedCarry] = useState<SavedCarry | null>(null);
  useEffect(() => setSavedCarry(loadCarry()), []);
  const saveCarry = (c: SavedCarry | null) => {
    setSavedCarry(c);
    if (c) localStorage.setItem(CARRY_KEY, JSON.stringify(c));
    else localStorage.removeItem(CARRY_KEY);
  };

  const fail = (file: string, e: unknown) => setErrors((x) => [...x, `${file}: ${e instanceof Error ? e.message : String(e)}`]);

  async function addSales(files: FileList | null) {
    for (const f of Array.from(files ?? [])) {
      try {
        const isCsv = f.name.toLowerCase().endsWith(".csv");
        const sheets: Sheet[] = isCsv ? [readCsv(await f.text(), f.name)] : await readXlsx(await f.arrayBuffer());
        // A Flipkart "GST report" (Section … sheets) can be dropped here too.
        const maybeFk = isCsv ? null : parseFlipkartGstReport(sheets);
        if (maybeFk && !sheets.some((s) => s.name.toLowerCase().includes("sales report"))) {
          setFk({ name: f.name, report: maybeFk });
          if (maybeFk.ecoGstin && !settings.ecoGstin) saveSettings({ ...settings, ecoGstin: maybeFk.ecoGstin });
          continue;
        }
        const r = parseAnySalesReport(sheets, f.name, settings.websiteRate);
        // Marketplace reports are one month each. A website export may cover several months,
        // so its rows are split by invoice date.
        const parts = new Map<string, SaleLine[]>();
        const fileMonth = guessMonth(r.lines);
        for (const l of r.lines) {
          const m = r.channel === "website" ? l.docDate.slice(0, 7) || fileMonth : fileMonth;
          parts.set(m, [...(parts.get(m) ?? []), l]);
        }
        const added: SalesFile[] = [...parts].map(([month, lines]) => ({
          name: f.name,
          channel: r.channel,
          month,
          lines,
          sellerGstin: r.sellerGstin,
          warnings: r.warnings,
        }));
        // Keyed by channel + month: a new file replaces the same channel's month, other channels stay.
        setSales((x) => [...x.filter((s) => !added.some((a) => a.channel === s.channel && a.month === s.month)), ...added]);
      } catch (e) {
        fail(f.name, e);
      }
    }
  }
  async function add2B(files: FileList | null) {
    const f = files?.[0];
    if (!f) return;
    try {
      setTwoB({ name: f.name, data: parseGstr2B(await readXlsx(await f.arrayBuffer())) });
    } catch (e) {
      fail(f.name, e);
    }
  }
  async function addFiled(files: FileList | null) {
    for (const f of Array.from(files ?? [])) {
      try {
        const texts = f.name.toLowerCase().endsWith(".zip")
          ? [...(await readZipText(await f.arrayBuffer(), (n) => n.toLowerCase().endsWith(".json"))).values()]
          : [await f.text()];
        for (const t of texts) {
          const ret = parseFiledGstr1(t);
          setFiled((x) => [...x.filter((y) => y.ret.period !== ret.period), { name: f.name, ret }]);
        }
      } catch (e) {
        fail(f.name, e);
      }
    }
  }

  // The month being filed: the latest uploaded sales month that isn't filed yet (else the latest).
  const months = useMemo(() => [...new Set(sales.map((s) => s.month))].sort(), [sales]);
  const autoTarget = useMemo(() => {
    const unfiled = months.filter((m) => !filed.some((f) => f.ret.period === m));
    return unfiled[unfiled.length - 1] ?? months[months.length - 1] ?? "";
  }, [months, filed]);
  const month = target || autoTarget;
  const sellerGstin = sales.find((s) => s.sellerGstin)?.sellerGstin ?? filed[0]?.ret.gstin ?? "";

  const ledger: LedgerInvoice[] = useMemo(
    () =>
      (invoices ?? []).map((i) => ({
        id: i.id,
        vendor_name: i.vendor_name ?? "",
        vendor_gstin: i.vendor_gstin ?? null,
        invoice_number: i.invoice_number ?? "",
        invoice_date: i.invoice_date ?? "",
        total: Number(i.total ?? 0),
        cgst: Number(i.cgst ?? 0),
        sgst: Number(i.sgst ?? 0),
        igst: Number(i.igst ?? 0),
        itc_eligible: Boolean(i.itc_eligible),
      })),
    [invoices],
  );

  const result = useMemo(() => {
    if (!month || (!sales.length && !twoB)) return null;
    const filing = computeFiling({
      target: month,
      reports: months.map((m) => ({ month: m, lines: sales.filter((s) => s.month === m).flatMap((s) => s.lines) })),
      sellerGstin,
      filed: filed.map((f) => f.ret),
      settings,
      opening: savedCarry ? { after: savedCarry.after, carry: carryMap(savedCarry.rows) } : null,
    });
    const itc = twoB ? matchItc(twoB.data.docs, ledger, month) : null;
    const g3 = compute3B({ g1: filing.g1, twoB: twoB?.data ?? null, itc, openingCredit: opening, cashBalance: cash, negativeLiability: negative });
    return { ...filing, itc, g3 };
  }, [month, months, sales, sellerGstin, filed, settings, twoB, ledger, opening, cash, negative, savedCarry]);

  const alreadyFiled = filed.some((f) => f.ret.period === month);
  const g1 = result?.g1;
  const warnings = [
    ...errors,
    ...sales.flatMap((s) => s.warnings.map((w) => `${s.name}: ${w}`)),
    ...(twoB?.data.warnings ?? []),
    ...(g1?.warnings ?? []),
    ...(result?.g3.warnings ?? []),
  ];
  const carryMode = settings.returnsMode === "carry";
  if (alreadyFiled)
    warnings.unshift(
      `${month} is already filed — anything to correct is picked up when you file the next month${carryMode ? " (as a carry-forward)" : " (in Table 10)"}. Pick the next month to file.`,
    );
  if (fk && g1) {
    if (Math.abs(fk.report.tcsNetTaxable - g1.marketplaceNet.taxable) > 1)
      warnings.push(
        `Flipkart's GSTR-8 net (${n2(fk.report.tcsNetTaxable)}) doesn't match the Sales Report (${n2(g1.marketplaceNet.taxable)}). Check you uploaded the same month.`,
      );
    if (fk.report.ecoGstin && settings.ecoGstin && fk.report.ecoGstin !== settings.ecoGstin.toUpperCase())
      warnings.push(
        `Flipkart's report shows its GSTIN as ${fk.report.ecoGstin}; Settings use ${settings.ecoGstin}. Use the one shown on the portal under "TDS and TCS credit received".`,
      );
  }

  return (
    <main className="mx-auto max-w-6xl p-4 md:p-8">
      <PageTitle title="File GST" subtitle="Upload this month's files — the page works out what to type into GSTR-1 and GSTR-3B. Nothing is uploaded to a server." />

      <div className="mb-6 grid gap-4 md:grid-cols-2">
        <Upload
          title="1. Sales Reports — Flipkart, Amazon, Myntra & Website (.xlsx / .csv)"
          hint={
            <>
              <span className="block">Flipkart: Seller Hub → Reports → Sales Report (.xlsx). Its GST report (Section sheets) can go here as a cross-check.</span>
              <span className="block">Amazon: Seller Central → Reports → Tax Document Library → Merchant Tax Reports (GST MTR B2C &amp; B2B .csv)</span>
                           <span className="block">Myntra: Partner Portal → Tax Reports → GST Sales Report (.csv / .xlsx) — needs invoice_number, customer_state, taxable_value</span>
              <span className="block">Personal website: orders export (.csv) with Invoice No, Order Date, Status, Delivery State, Total Amount (HSN, Quantity, GST Rate optional)</span>              <span className="mt-1 block">Add last month's files too, to re-check what was filed.</span>
            </>
          }
          accept=".xlsx,.csv,.zip,.json"
          multiple
          onFiles={addSales}
          files={[...sales.map((s) => `${CHANNEL_LABEL[s.channel]} · ${monthLabel(s.month)} · ${s.name}`), ...(fk ? [`${fk.name} · Flipkart GST report`] : [])]}
          onClear={() => {
            setSales([]);
            setFk(null);
          }}
        />
        <Upload title="2. GSTR-2B (.xlsx)" hint="GST portal → Returns → GSTR-2B → Download Excel." onFiles={add2B} files={twoB ? [twoB.name] : []} onClear={() => setTwoB(null)} />
        <Upload
          title="3. Earlier filed GSTR-1 (.zip / .json)"
          hint="GST portal → Returns → GSTR-1 → Download (filed return). Add the filed returns of the months whose Sales Reports you added, so the page can check what was actually filed."
          multiple
          onFiles={addFiled}
          files={filed.map((f) => `${f.name} · ${monthLabel(f.ret.period)}`)}
          onClear={() => setFiled([])}
        />
        <PopCard className="grid gap-3 p-5">
          <h2 className="font-display text-lg font-extrabold">Settings</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Month to file">
              <PopInput type="month" value={month} onChange={(e) => setTarget(e.target.value)} />
            </Field>
            <Field label="Flipkart TCS GSTIN (Table 14)">
              <PopInput value={settings.ecoGstin} placeholder="from 'TDS and TCS credit received'" onChange={(e) => saveSettings({ ...settings, ecoGstin: e.target.value.trim().toUpperCase() })} />
            </Field>
            <Field label="Amazon TCS GSTIN (Table 14)">
              <PopInput value={settings.amazonEcoGstin} placeholder="from 'TDS and TCS credit received'" onChange={(e) => saveSettings({ ...settings, amazonEcoGstin: e.target.value.trim().toUpperCase() })} />
            </Field>
            <Field label="Myntra TCS GSTIN (Table 14)">
              <PopInput value={settings.myntraEcoGstin} placeholder="from 'TDS and TCS credit received'" onChange={(e) => saveSettings({ ...settings, myntraEcoGstin: e.target.value.trim().toUpperCase() })} />
            </Field>
            <Field label="Website GST rate when only a total is given (%)">
              <PopInput
                type="number"
                min={0}
                step="0.1"
                value={settings.websiteRate}
                onChange={(e) => saveSettings({ ...settings, websiteRate: Math.max(0, Number(e.target.value) || 0) })}
              />
            </Field>
            <Field label="0% sales are">
              <PopSelect value={settings.zeroRatedAs} onChange={(e) => saveSettings({ ...settings, zeroRatedAs: e.target.value === "nil" ? "nil" : "exempt" })}>
                <option value="exempt">Exempted</option>
                <option value="nil">Nil rated</option>
              </PopSelect>
            </Field>
            <Field label="When returns push a state below ₹0">
              <PopSelect value={settings.returnsMode} onChange={(e) => saveSettings({ ...settings, returnsMode: e.target.value === "table10" ? "table10" : "carry" })}>
                <option value="carry">Carry forward to later months</option>
                <option value="table10">Amend earlier months (Table 10)</option>
              </PopSelect>
            </Field>
            <Field label="HSN unit (UQC)">
              <PopInput value={settings.uqc} onChange={(e) => saveSettings({ ...settings, uqc: e.target.value.trim().toUpperCase() || "NOS" })} />
            </Field>
          </div>
        </PopCard>
      </div>

      {warnings.length > 0 && (
        <PopCard className="mb-6 bg-sun/40 p-5">
          <h2 className="mb-2 font-display text-lg font-extrabold">⚠️ Check before filing</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm font-semibold">
            {warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </PopCard>
      )}

      {!result && (
        <PopCard className="p-8 text-center font-semibold text-muted-foreground">Upload a sales report (Flipkart, Amazon, Myntra or website) or a GSTR-2B to start.</PopCard>
      )}

      {result && g1 && (
        <div className="grid gap-6">
          <h2 className="font-display text-2xl font-extrabold">GSTR-1 · {monthLabel(month)}</h2>

          {result.rechecks.length > 0 && (
            <Section title="Re-check of filed months" note="These were missed or differ from Flipkart's report. They are already included in Table 10 below.">
              {result.rechecks.map((r) => (
                <p key={r.month} className="text-sm font-semibold">
                  {monthLabel(r.month)}: {r.ownFixes.length} value(s) differ from the report, {r.missed.length} return adjustment(s) were never filed.
                </p>
              ))}
            </Section>
          )}

          <Section
            title="Table 7 — B2C (others)"
            note={
              carryMode
                ? "Net of this month's returns, cashback notes and any balance carried from earlier months. States still below zero carry on to next month."
                : "Net of this month's returns and cashback notes. States that net negative go to Table 10 instead."
            }
          >
            <T
              head={["Place of supply", "Rate", "Type", "Taxable", "IGST", "CGST", "SGST"]}
              rows={g1.table7.map((r) => [stateLabel(r.pos), `${r.rate}%`, r.intra ? "Intra-state" : "Inter-state", n2(r.taxable), n2(r.igst), n2(r.cgst), n2(r.sgst)])}
              empty="Nothing to report."
            />
            {g1.posNet.some((r) => r.taxable < -0.005) && (
              <p className="mt-3 text-xs font-semibold text-muted-foreground">
                Negative this month (not in Table 7):{" "}
                {g1.posNet
                  .filter((r) => r.taxable < -0.005)
                  .map((r) => `${stateLabel(r.pos)} ${n2(r.taxable)}`)
                  .join(" · ")}
              </p>
            )}
          </Section>

          <Section title="Table 8 — Nil rated / exempted (B2C)">
            <T
              head={["Description", g1.table8.kind === "exempt" ? "Exempted" : "Nil rated"]}
              rows={[
                ["Inter-state supplies to unregistered persons", n2(g1.table8.inter)],
                ["Intra-state supplies to unregistered persons", n2(g1.table8.intra)],
              ]}
            />
          </Section>

          {carryMode ? (
            <Section
              title="Carry-forward — returns not yet adjusted"
              note="No amendments to earlier months. A state's negative balance is taken off its next positive sales at the same rate. Table 10 stays empty."
            >
              <p className="mb-2 text-sm font-extrabold">Brought in from earlier months</p>
              <T
                head={["Place of supply", "Rate", "Taxable", "IGST", "CGST", "SGST"]}
                rows={g1.carryIn.map((r) => [stateLabel(r.pos), `${r.rate}%`, n2(r.taxable), n2(r.igst), n2(r.cgst), n2(r.sgst)])}
                empty={savedCarry || sales.some((x) => x.month < month) ? "Nothing carried in." : "Nothing carried in. Add last month's Sales Report and filed GSTR-1, or save a balance after filing."}
              />
              <p className="mb-2 mt-4 text-sm font-extrabold">Left to carry into next month</p>
              <T
                head={["Place of supply", "Rate", "Taxable", "IGST", "CGST", "SGST"]}
                rows={g1.carryOut.map((r) => [stateLabel(r.pos), `${r.rate}%`, n2(r.taxable), n2(r.igst), n2(r.cgst), n2(r.sgst)])}
                empty="Nothing left over."
              />
              <div className="mt-3 flex flex-wrap items-center gap-3 text-xs font-semibold text-muted-foreground">
                <PopButton type="button" variant="ghost" onClick={() => saveCarry({ after: month, rows: g1.carryOut })}>
                  💾 Save this as the balance after {monthLabel(month)}
                </PopButton>
                {savedCarry && (
                  <span>
                    Saved balance after {monthLabel(savedCarry.after)} (this browser only).{" "}
                    <button type="button" className="font-bold underline" onClick={() => saveCarry(null)}>
                      Clear
                    </button>
                  </span>
                )}
              </div>
              <p className="mt-2 text-xs font-semibold text-muted-foreground">
                Save only after you've filed with these numbers. Uploading the earlier month's Sales Report and filed GSTR-1 is the more exact check.
              </p>
            </Section>
          ) : (
            <Section title="Table 10 — Amendments to B2C (others)" note="Open Table 10, pick the original month and place of supply, and type the revised values.">
              <T
                head={["Original month", "Place of supply", "Rate", "Filed taxable", "Revised taxable", "Revised IGST", "Revised CGST", "Revised SGST", "Why"]}
                rows={g1.table10.map((a: Amendment) => [
                  monthLabel(a.month),
                  stateLabel(a.pos),
                  `${a.rate}%`,
                  n2(a.original.taxable),
                  <b key="t">{n2(a.revised.taxable)}</b>,
                  n2(a.revised.igst),
                  n2(a.revised.cgst),
                  n2(a.revised.sgst),
                  <span key="w" className="text-xs">{a.reason}</span>,
                ])}
                empty="No amendments needed."
              />
              {g1.notPlaced.length > 0 && (
                <p className="mt-3 text-sm font-bold text-destructive">
                  Not placed (no earlier filed value): {g1.notPlaced.map((r) => `${stateLabel(r.pos)} ${n2(r.taxable)}`).join(" · ")}
                </p>
              )}
            </Section>
          )}

          <Section title="Table 12 — HSN summary (B2C tab)">
            <T
              head={["HSN", "UQC", "Qty", "Rate", "Taxable", "IGST", "CGST", "SGST"]}
              rows={g1.table12b2c.map((r) => [r.hsn, r.uqc, String(r.qty), `${r.rate}%`, n2(r.taxable), n2(r.igst), n2(r.cgst), n2(r.sgst)])}
              empty="No HSN rows."
            />
            {g1.table12b2b.length > 0 && (
              <div className="mt-4">
                <p className="mb-2 text-sm font-extrabold">
                  B2B tab
                  {g1.table12b2bPlaceholder && (
                    <span className="ml-2 text-xs font-semibold text-muted-foreground">
                      ₹0 workaround row — add it only if the portal says "HSN wise B2B Supplies are not reported in Table 12"
                    </span>
                  )}
                </p>
                <T
                  head={["HSN", "UQC", "Qty", "Rate", "Taxable", "IGST", "CGST", "SGST"]}
                  rows={g1.table12b2b.map((r) => [r.hsn, r.uqc, String(r.qty), `${r.rate}%`, n2(r.taxable), n2(r.igst), n2(r.cgst), n2(r.sgst)])}
                />
              </div>
            )}
          </Section>

          <Section title="Table 13 — Documents issued">
            <T
              head={["Nature of document", "From", "To", "Total", "Cancelled", "Net issued"]}
              rows={g1.table13.map((d) => [DOC_LABEL[d.kind], d.from, d.to, String(d.total), String(d.cancelled), String(d.net)])}
              empty="No documents."
            />
          </Section>

          <Section title="Table 14 — Supplies through e-commerce operators (TCS)" note="One row per marketplace. Website sales are in Tables 7, 8, 12 and 13 but not here.">
            <T
              head={["Marketplace", "Operator GSTIN", "Taxable", "IGST", "CGST", "SGST"]}
              rows={g1.table14.map((r) => [CHANNEL_LABEL[r.channel], r.etin || "add in Settings", n2(r.taxable), n2(r.igst), n2(r.cgst), n2(r.sgst)])}
              empty="No marketplace sales this month."
            />
            {g1.table14a.length > 0 && (
              <div className="mt-4">
                <p className="mb-2 text-sm font-extrabold">Table 14A — amend earlier months (follows Table 10)</p>
                <T
                  head={["Month", "Operator GSTIN", "Filed taxable", "Revised taxable", "Revised IGST", "Change"]}
                  rows={g1.table14a.map((a) => [
                    monthLabel(a.month),
                    a.etin,
                    a.original ? n2(a.original.taxable) : "not filed",
                    a.revised ? n2(a.revised.taxable) : "—",
                    a.revised ? n2(a.revised.igst) : "—",
                    n2(a.change.taxable),
                  ])}
                />
                {g1.table14a.some((a) => !a.original) && (
                  <p className="mt-2 text-xs font-semibold text-muted-foreground">
                    "Not filed" = that month had no Table 14 entry. Enter only its Table 10 rows on the portal and skip Table 14A for that month.
                  </p>
                )}
              </div>
            )}
            {fk && (
              <p className="mt-3 text-xs font-semibold text-muted-foreground">
                Flipkart GSTR-8 net for the month: {n2(fk.report.tcsNetTaxable)} (tax {n2(fk.report.tcsTax.igst + fk.report.tcsTax.cgst + fk.report.tcsTax.sgst)}), TCS
                collected {n2(fk.report.tcsCollected)}. Table 14 + 14A changes ={" "}
                {n2((g1.table14.find((r) => r.channel === "flipkart")?.taxable ?? 0) + g1.table14a.reduce((t, a) => t + a.change.taxable, 0))} (Flipkart row).
              </p>
            )}
          </Section>

          <h2 className="mt-4 font-display text-2xl font-extrabold">GSTR-3B · {monthLabel(month)}</h2>
          <Section title="3.1 — Outward supplies and reverse charge">
            <T
              head={["Row", "Taxable", "IGST", "CGST", "SGST"]}
              rows={[
                ["(a) Outward taxable supplies", n2(result.g3.t31a.taxable), n2(result.g3.t31a.igst), n2(result.g3.t31a.cgst), n2(result.g3.t31a.sgst)],
                ["(c) Nil rated / exempted", n2(result.g3.t31c), "—", "—", "—"],
                ["(d) Inward supplies (reverse charge)", n2(result.g3.t31d.taxable), n2(result.g3.t31d.igst), n2(result.g3.t31d.cgst), n2(result.g3.t31d.sgst)],
              ]}
            />
            <p className="mt-2 text-xs font-semibold text-muted-foreground">
              3.1(a) = Table 7 + Table 10 changes. 3.2 (inter-state to unregistered, by state):{" "}
              {result.g3.t32.map((r) => `${stateLabel(r.pos)} ${n2(r.taxable)} / ${n2(r.igst)}`).join(" · ") || "none"}
            </p>
          </Section>

          <Section title="4 — Eligible ITC" note="From your GSTR-2B (credit notes already taken off). 4B(1) lists 2B purchases your ledger marks as not for ITC.">
            <T
              head={["Row", "IGST", "CGST", "SGST", "Cess"]}
              rows={(
                [
                  ["A(1) Import of goods", result.g3.itc.a1],
                  ["A(3) Reverse charge", result.g3.itc.a3],
                  ["A(4) From ISD", result.g3.itc.a4],
                  ["A(5) All other ITC", result.g3.itc.a5],
                  ["B(1) Reversed — rules 38/42/43, sec 17(5)", result.g3.itc.b1],
                  ["B(2) Reversed — others", result.g3.itc.b2],
                  ["C Net ITC", result.g3.itc.c],
                  ["D(2) Not available (info)", result.g3.itc.d2],
                ] as [string, Tax4][]
              ).map(([label, t]) => [label, n2(t.igst), n2(t.cgst), n2(t.sgst), n2(t.cess)])}
            />
          </Section>

          <Section title="6.1 — Payment" note="Enter the balances shown on the portal before you pay. Set-off follows the legal order: IGST credit first, then CGST, then SGST. Reverse charge is paid in cash.">
            <div className="mb-4 grid gap-3 sm:grid-cols-4">
              {(["igst", "cgst", "sgst"] as const).map((h) => (
                <Field key={h} label={`Credit ledger ${h.toUpperCase()}`}>
                  <PopInput type="number" step="0.01" value={opening[h] || ""} onChange={(e) => setOpening({ ...opening, [h]: Number(e.target.value) || 0 })} />
                </Field>
              ))}
              <Field label="Cash ledger (incl. accepted TCS)">
                <PopInput type="number" step="0.01" value={cash || ""} onChange={(e) => setCash(Number(e.target.value) || 0)} />
              </Field>
              {(["igst", "cgst", "sgst"] as const).map((h) => (
                <Field key={h} label={`Negative liability ${h.toUpperCase()}`}>
                  <PopInput type="number" step="0.01" value={negative[h] || ""} onChange={(e) => setNegative({ ...negative, [h]: Number(e.target.value) || 0 })} />
                </Field>
              ))}
            </div>
            {(() => {
              const p = result.g3.payment;
              return (
                <>
                  <T
                    head={["Tax", "Payable", "Negative liability used", "Paid by IGST credit", "Paid by CGST credit", "Paid by SGST credit", "Cash"]}
                    rows={(["igst", "cgst", "sgst"] as const).map((h) => [
                      h.toUpperCase(),
                      n2(p.liability[h]),
                      n2(p.negativeAdjusted[h]),
                      n2(p.creditUsed.igstFor[h]),
                      n2(p.creditUsed.cgstFor[h]),
                      n2(p.creditUsed.sgstFor[h]),
                      n2(p.cashOutput[h]),
                    ])}
                  />
                  <div className="mt-4 grid gap-2 rounded-2xl border-[3px] border-foreground bg-sun p-4 text-sm font-extrabold">
                    <div className="flex justify-between">
                      <span>Reverse charge (cash only)</span>
                      <span>{inr(p.rcmCash.igst + p.rcmCash.cgst + p.rcmCash.sgst)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Total cash needed</span>
                      <span>{inr(p.cashNeeded)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>To deposit after your cash balance</span>
                      <span>{inr(p.cashAfterBalance)}</span>
                    </div>
                    <div className="flex justify-between text-xs">
                      <span>Credit left for next month</span>
                      <span>
                        IGST {n2(p.creditLeft.igst)} · CGST {n2(p.creditLeft.cgst)} · SGST {n2(p.creditLeft.sgst)}
                      </span>
                    </div>
                  </div>
                </>
              );
            })()}
          </Section>

          {result.itc && (
            <Section title="ITC check — GSTR-2B vs your ledger">
              <div className="grid gap-4">
                <Bucket title={`In 2B but not in the ledger (${result.itc.notInLedger.length})`} tone="bg-sun/40">
                  {result.itc.notInLedger.map((d, i) => (
                    <li key={i}>
                      {d.name} · {d.number} · {d.date} · {inr(d.value)} · tax {inr(d.tax.igst + d.tax.cgst + d.tax.sgst)}
                      {d.reverseCharge ? " · reverse charge" : ""}
                    </li>
                  ))}
                </Bucket>
                <Bucket title={`In the ledger for ${monthLabel(month)}, not in 2B (${result.itc.notIn2B.length})`} tone="bg-secondary/40">
                  {result.itc.notIn2B.map((i) => (
                    <li key={i.id}>
                      {i.vendor_name} · {i.invoice_number} · {inr(i.total)} — not claimable until the supplier files it
                    </li>
                  ))}
                </Bucket>
                <Bucket title={`Marked for ITC but no supplier GSTIN (${result.itc.noGstin.length})`} tone="bg-destructive/10">
                  {result.itc.noGstin.map((i) => (
                    <li key={i.id}>
                      {i.vendor_name} · {i.invoice_number} · tax {inr(i.cgst + i.sgst + i.igst)} — can't be claimed
                    </li>
                  ))}
                </Bucket>
                <Bucket title={`Matched (${result.itc.matched.length})`} tone="bg-mint/40">
                  {result.itc.matched.map((m, i) => (
                    <li key={i}>
                      {m.doc.name} · {m.doc.number} ↔ {m.inv.vendor_name} · {m.inv.invoice_number} <Chip className="ml-1">{m.how}</Chip>
                      {!m.inv.itc_eligible && <Chip className="ml-1 bg-destructive/20">not for ITC → 4B(1)</Chip>}
                    </li>
                  ))}
                </Bucket>
              </div>
            </Section>
          )}
        </div>
      )}
    </main>
  );
}

function Upload(props: { title: string; hint: ReactNode; accept?: string; multiple?: boolean; files: string[]; onFiles: (f: FileList | null) => void; onClear: () => void }) {
  return (
    <PopCard className="grid gap-2 p-5">
      <h2 className="font-display text-lg font-extrabold">{props.title}</h2>
      <div className="text-xs font-semibold text-muted-foreground">{props.hint}</div>
      <input
        type="file"
        multiple={props.multiple ?? false}
        accept={props.accept ?? ".xlsx,.zip,.json"}
        className="text-sm font-semibold"
        onChange={(e) => {
          props.onFiles(e.target.files);
          e.target.value = "";
        }}
      />
      {props.files.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {props.files.map((f) => (
            <Chip key={f} className="bg-mint">
              {f}
            </Chip>
          ))}
          <button type="button" onClick={props.onClear} className="text-xs font-bold underline">
            clear
          </button>
        </div>
      )}
    </PopCard>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <PopCard className="p-5">
      <h3 className="font-display text-lg font-extrabold">{title}</h3>
      {note && <p className="mb-3 text-xs font-semibold text-muted-foreground">{note}</p>}
      <div className={note ? "" : "mt-3"}>{children}</div>
    </PopCard>
  );
}

function T({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty?: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="text-xs uppercase tracking-wide text-muted-foreground">
            {head.map((h, i) => (
              <th key={i} className={"pb-2 pr-3 " + (i > 0 ? "text-right" : "")}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t-2 border-dashed border-foreground/25">
              {r.map((c, j) => (
                <td key={j} className={"py-2 pr-3 " + (j > 0 ? "text-right font-mono whitespace-nowrap" : "font-semibold")}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={head.length} className="py-3 text-center font-semibold text-muted-foreground">
                {empty ?? "—"}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function Bucket({ title, tone, children }: { title: string; tone: string; children: ReactNode }) {
  return (
    <div className={`rounded-2xl border-[3px] border-foreground p-4 ${tone}`}>
      <p className="mb-2 font-display font-extrabold">{title}</p>
      <ul className="list-disc space-y-1 pl-5 text-sm font-semibold">{children}</ul>
    </div>
  );
}
