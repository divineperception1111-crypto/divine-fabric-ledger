import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { Chip, PopButton, PopCard, PopInput, PopSelect } from "@/components/pop";
import { StockPicker, bestMatch, matchScore } from "@/components/StockPicker";
import { inr } from "@/lib/format";
import type { MaterialRow } from "@/lib/stash-types";
import {
  STOCKROOM_TAG,
  listStockroomMaterials,
  pushToStockroom,
  type StockroomMaterial,
  type StockroomPartRequest,
} from "@/lib/stockroom.functions";

// Compact "Waiting for Stock Pop" list: every production item not yet sent,
// grouped by invoice, with the destination picked inline.

type Unit = "cm" | "cm2" | "count";

const STOCK_CATEGORIES: { key: string; label: string; unit: Unit }[] = [
  { key: "main_fabric", label: "Main fabric", unit: "cm2" },
  { key: "inner_fabric", label: "Inner fabric", unit: "cm2" },
  { key: "closure_fabric", label: "Closure fabric", unit: "cm2" },
  { key: "band_fabric", label: "Band fabric", unit: "cm2" },
  { key: "closure_band_fabric", label: "Closure + band fabric", unit: "cm2" },
  { key: "foldover_elastic", label: "Foldover elastic", unit: "cm" },
  { key: "band_elastic", label: "Band elastic", unit: "cm" },
  { key: "thread", label: "Thread", unit: "count" },
  { key: "rings", label: "Rings", unit: "count" },
  { key: "sliders", label: "Sliders", unit: "count" },
  { key: "hooks", label: "Hooks", unit: "count" },
  { key: "eyes", label: "Eyes", unit: "count" },
  { key: "sticker_bra", label: "Bra size sticker", unit: "count" },
  { key: "sticker_brief", label: "Brief size sticker", unit: "count" },
  { key: "box", label: "Box", unit: "count" },
  { key: "courier_bag", label: "Courier bag", unit: "count" },
  { key: "packaging_bag", label: "Packaging bag", unit: "count" },
  { key: "fabric_label", label: "Fabric label", unit: "count" },
];

const UNIT_LABEL: Record<string, string> = { cm2: "cm²", cm: "cm", count: "pcs" };
const unitLabel = (u: string) => UNIT_LABEL[u] ?? u;
const categoryUnit = (key: string): Unit => STOCK_CATEGORIES.find((c) => c.key === key)?.unit ?? "count";
const round2 = (n: number) => Math.round(n * 100) / 100;
const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function guessCategory(m: MaterialRow): string {
  const t = `${m.name} ${m.notes ?? ""}`.toLowerCase();
  if (/\bbags?\b/.test(t)) return t.includes("courier") ? "courier_bag" : "packaging_bag";
  if (/\bbox(es)?\b/.test(t)) return "box";
  if (m.category === "elastic") return t.includes("fold") ? "foldover_elastic" : "band_elastic";
  if (/\bhooks?\b/.test(t)) return "hooks";
  if (/\beyes?\b/.test(t)) return "eyes";
  if (/\brings?\b/.test(t)) return "rings";
  if (/slider/.test(t)) return "sliders";
  if (/thread/.test(t)) return "thread";
  if (/sticker/.test(t)) return t.includes("brief") ? "sticker_brief" : "sticker_bra";
  if (/label/.test(t)) return "fabric_label";
  return "main_fabric";
}

/** How much the ledger bought, in the ledger's own unit (metres when a length is known). */
const baseUnit = (m: MaterialRow) => (m.length_m != null ? "m" : m.unit);
const baseQty = (m: MaterialRow) => (m.length_m != null ? Number(m.length_m) : Number(m.quantity) || 0);

/** A share of the ledger purchase → amount in Stock Pop's stored unit. */
function toStockAmount(m: MaterialRow, share: number, unit: Unit, widthCm: number): number {
  const metres = baseUnit(m) === "m";
  if (unit === "cm2") return metres ? round2(share * 100 * widthCm) : 0;
  if (unit === "cm") return metres ? round2(share * 100) : 0;
  return share;
}

// label: what a split part is ("100g", "off-white"…) — helps find its own Stock Pop match.
// auto: the destination was guessed by name, not chosen by you or remembered.
type Part = { target: string; name: string; category: string; undyed: boolean; share: string; label: string; auto: boolean };
type RowState = { parts: Part[]; width: string; paid: string; selected: boolean; remembered: boolean };
type RowResult = { state: "sending" | "sent" | "error"; message: string };

/** Ledger items sent before → Stock Pop id, keyed by supplier + name and by name alone. */
function buildHistory(all: MaterialRow[]) {
  const history = new Map<string, number>();
  const oldestFirst = [...all].sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const m of oldestFirst) {
    const ids = [...new Set([...(m.notes ?? "").matchAll(STOCKROOM_TAG)].map((t) => Number(t[2])))].filter(
      (n) => Number.isFinite(n) && n > 0,
    );
    const only = ids[0];
    if (ids.length !== 1 || only == null) continue; // split items don't teach a single destination
    history.set(`${norm(m.supplier)}|${norm(m.name)}`, only);
    history.set(`|${norm(m.name)}`, only);
  }
  return history;
}

const partHint = (m: MaterialRow, p: Part) => `${p.label} ${m.name} ${m.color ?? ""}`;
const WEAK_MATCH = 0.5;

function initialRow(m: MaterialRow, history: Map<string, number>, stock: StockroomMaterial[]): RowState {
  const remembered = history.get(`${norm(m.supplier)}|${norm(m.name)}`) ?? history.get(`|${norm(m.name)}`);
  const known = remembered != null && stock.some((s) => s.id === remembered);
  const category = guessCategory(m);
  const guess = known ? null : bestMatch(`${m.name} ${m.color ?? ""}`, category, stock, m.supplier);
  return {
    parts: [
      {
        target: known ? String(remembered) : guess ? String(guess.id) : "",
        name: m.name,
        category,
        undyed: /undyed|white|off.?white|rfd/i.test(`${m.name} ${m.color ?? ""}`),
        share: String(baseQty(m)),
        label: "",
        auto: !known && guess != null,
      },
    ],
    width: m.width_cm ? String(m.width_cm) : "",
    paid: m.total_cost ? String(m.total_cost) : "",
    selected: known,
    remembered: known,
  };
}

type PlannedPart = { unit: Unit; amount: number; paid: number; problem: string | null; request: StockroomPartRequest | null };

function planRow(m: MaterialRow, row: RowState, stock: StockroomMaterial[]) {
  const width = Number(row.width) || 0;
  const paid = Number(row.paid) || 0;
  const totalShare = row.parts.reduce((sum, p) => sum + (Number(p.share) || 0), 0);

  const parts: PlannedPart[] = row.parts.map((p) => {
    const target = p.target && p.target !== "new" ? (stock.find((s) => String(s.id) === p.target) ?? null) : null;
    const unit: Unit = p.target === "new" ? categoryUnit(p.category) : ((target?.unit as Unit | undefined) ?? "count");
    const w = width || Number(target?.width_cm) || 0;
    const share = Number(p.share) || 0;
    const amount = toStockAmount(m, share, unit, w);
    // ₹ paid is shared across split parts in proportion to their quantity.
    const partPaid = totalShare > 0 ? round2((paid * share) / totalShare) : 0;

    let problem: string | null = null;
    if (!p.target) problem = "Choose where it goes";
    else if (p.target !== "new" && !target) problem = "That Stock Pop material is gone";
    else if (p.target === "new" && !p.name.trim()) problem = "Name the new material";
    else if (unit === "cm2" && w <= 0) problem = "Add the roll width";
    else if (amount <= 0)
      problem = unit === "count" ? "Quantity is 0" : `Needs a length in metres (this is in ${baseUnit(m)})`;

    let request: StockroomPartRequest | null = null;
    if (!problem && p.target === "new") {
      request = {
        mode: "new",
        name: p.name.trim(),
        category: p.category,
        unit,
        amount,
        paid_inr: partPaid,
        width_cm: unit === "cm2" && w > 0 ? w : null,
        supplier_name: m.supplier ?? "",
        supplier_phone: "",
        low_stock_threshold: 0,
        is_undyed: p.undyed,
      };
    } else if (!problem && target) {
      request = { mode: "add_stock", material_id: target.id, amount, paid_inr: partPaid, width_cm: w > 0 ? w : null };
    }
    return { unit, amount, paid: partPaid, problem, request };
  });

  const over = totalShare > baseQty(m) + 1e-9;
  const problem = over
    ? `Parts add up to more than ${baseQty(m)} ${baseUnit(m)}`
    : (parts.find((p) => p.problem)?.problem ?? null);
  return { parts, problem, totalShare };
}

export function StockroomQueue({
  materials,
  onDone,
}: {
  materials: MaterialRow[];
  onDone: (message: string) => void;
}) {
  const listFn = useServerFn(listStockroomMaterials);
  const pushFn = useServerFn(pushToStockroom);
  const queryClient = useQueryClient();
  const stockQuery = useQuery({ queryKey: ["stockroom-materials"], queryFn: () => listFn() });
  const stock = stockQuery.data ?? [];

  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [results, setResults] = useState<Record<string, RowResult>>({});
  const [busy, setBusy] = useState(false);

  const history = useMemo(() => buildHistory(materials), [materials]);
  const queue = useMemo(
    () => materials.filter((m) => m.for_stash && m.stash_status !== "pushed"),
    [materials],
  );

  const groups = useMemo(() => {
    const map = new Map<string, { label: string; items: MaterialRow[] }>();
    for (const m of queue) {
      const key = m.invoice_id ?? "none";
      const label = m.invoices
        ? `${m.invoices.vendor_name} · № ${m.invoices.invoice_number} · ${m.invoices.invoice_date}`
        : "Not linked to an invoice";
      const g = map.get(key) ?? { label, items: [] };
      g.items.push(m);
      map.set(key, g);
    }
    return [...map.entries()];
  }, [queue]);

  if (queue.length === 0) return null;

  const rowOf = (m: MaterialRow) => rows[m.id] ?? initialRow(m, history, stock);
  const update = (m: MaterialRow, change: (r: RowState) => RowState) =>
    setRows((all) => ({ ...all, [m.id]: change(all[m.id] ?? initialRow(m, history, stock)) }));
  const updatePart = (m: MaterialRow, index: number, change: Partial<Part>) =>
    update(m, (r) => ({ ...r, parts: r.parts.map((p, i) => (i === index ? { ...p, ...change } : p)) }));

  /** Typing a split label ("100g") renames the new-material name and re-guesses the match, unless you picked one yourself. */
  const relabel = (m: MaterialRow, index: number, label: string) =>
    update(m, (r) => ({
      ...r,
      remembered: false,
      parts: r.parts.map((p, i) => {
        if (i !== index) return p;
        const next = { ...p, label, name: `${m.name} ${label}`.trim() };
        if (p.target && !p.auto) return next;
        const guess = bestMatch(partHint(m, next), p.category, stock, m.supplier);
        return { ...next, target: guess ? String(guess.id) : "", auto: guess != null };
      }),
    }));

  function split(m: MaterialRow) {
    update(m, (r) => {
      const used = r.parts.reduce((sum, p) => sum + (Number(p.share) || 0), 0);
      const first = r.parts[0];
      const extra: Part = {
        target: "",
        name: m.name,
        category: first?.category ?? guessCategory(m),
        undyed: first?.undyed ?? false,
        share: String(Math.max(0, round2(baseQty(m) - used))),
        label: "",
        auto: false,
      };
      // A remembered single destination may not fit once split, so let labels re-guess it.
      const parts = r.parts.map((p) => (r.remembered ? { ...p, auto: true } : p));
      return { ...r, remembered: false, parts: [...parts, extra] };
    });
  }

  const selectedIds = queue.filter((m) => rowOf(m).selected).map((m) => m.id);

  async function send(ids: string[]) {
    if (ids.length === 0) return;
    setBusy(true);
    let ok = 0;
    let failed = 0;
    for (const id of ids) {
      const m = queue.find((q) => q.id === id);
      if (!m) continue;
      const plan = planRow(m, rowOf(m), stock);
      const requests = plan.parts.map((p) => p.request).filter((r): r is StockroomPartRequest => r !== null);
      if (plan.problem || requests.length !== plan.parts.length) {
        failed++;
        setResults((r) => ({ ...r, [id]: { state: "error", message: plan.problem ?? "Check this line" } }));
        continue;
      }
      setResults((r) => ({ ...r, [id]: { state: "sending", message: "Sending…" } }));
      try {
        const res = await pushFn({ data: { ledger_material_id: id, parts: requests } });
        const summary = res.sent
          .map((s) => `${s.duplicate ? "already in" : "→"} #${s.stockroom_id} ${s.name}`)
          .join(", ");
        if (res.done) {
          ok++;
          setResults((r) => ({ ...r, [id]: { state: "sent", message: summary } }));
        } else {
          failed++;
          setResults((r) => ({
            ...r,
            [id]: { state: "error", message: `${res.sent.length} of ${requests.length} sent. ${res.error ?? ""}` },
          }));
        }
      } catch (e) {
        failed++;
        setResults((r) => ({
          ...r,
          [id]: { state: "error", message: e instanceof Error ? e.message : "Could not reach Stock Pop." },
        }));
      }
    }
    await queryClient.invalidateQueries({ queryKey: ["materials"] });
    await queryClient.invalidateQueries({ queryKey: ["stockroom-materials"] });
    setBusy(false);
    onDone(
      failed === 0
        ? `Sent ${ok} item${ok === 1 ? "" : "s"} to Stock Pop. 💞`
        : `Sent ${ok}, ${failed} need${failed === 1 ? "s" : ""} attention — see the list.`,
    );
  }

  return (
    <PopCard className="mb-6 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-xl font-extrabold">⬆️ Waiting for Stock Pop ({queue.length})</h2>
          <p className="text-xs font-semibold text-muted-foreground">
            Pick where each item goes, then send. Sending again never adds stock twice.
          </p>
        </div>
        <PopButton onClick={() => send(selectedIds)} disabled={busy || selectedIds.length === 0}>
          {busy ? "Sending…" : `Send selected (${selectedIds.length})`}
        </PopButton>
      </div>

      {stockQuery.error && (
        <p className="mb-3 rounded-xl border-[3px] border-foreground bg-destructive px-3 py-2 text-sm font-bold text-destructive-foreground">
          {stockQuery.error instanceof Error ? stockQuery.error.message : "Could not load Stock Pop."}
        </p>
      )}

      <div className="grid gap-4">
        {groups.map(([key, group]) => {
          const ids = group.items.map((m) => m.id);
          const allOn = group.items.every((m) => rowOf(m).selected);
          return (
            <div key={key} className="rounded-2xl border-[3px] border-foreground">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b-[3px] border-foreground bg-secondary px-3 py-2">
                <p className="font-display text-sm font-extrabold">🧾 {group.label}</p>
                <div className="flex gap-2">
                  <PopButton
                    variant="ghost"
                    className="px-2 py-1 text-xs"
                    onClick={() => group.items.forEach((m) => update(m, (r) => ({ ...r, selected: !allOn })))}
                  >
                    {allOn ? "Unselect all" : "Select all"}
                  </PopButton>
                  <PopButton variant="sky" className="px-2 py-1 text-xs" disabled={busy} onClick={() => send(ids)}>
                    Send this invoice
                  </PopButton>
                </div>
              </div>

              <div className="divide-y-2 divide-foreground/20">
                {group.items.map((m) => {
                  const row = rowOf(m);
                  const plan = planRow(m, row, stock);
                  const result = results[m.id];
                  const needsWidth = plan.parts.some((p) => p.unit === "cm2");
                  return (
                    <div key={m.id} id={`queue-${m.id}`} className="grid gap-2 px-3 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="checkbox"
                          className="size-4"
                          checked={row.selected}
                          onChange={(e) => update(m, (r) => ({ ...r, selected: e.target.checked }))}
                        />
                        <div className="min-w-40 flex-1">
                          <p className="text-sm font-extrabold">{m.name}</p>
                          <p className="text-xs font-semibold text-muted-foreground">
                            {baseQty(m)} {baseUnit(m)} · {inr(m.total_cost, 0)}
                            {m.supplier ? ` · ${m.supplier}` : ""}
                          </p>
                        </div>
                        {row.remembered && <Chip className="bg-mint">🔁 same as last time</Chip>}
                        {m.stash_status === "partial" && <Chip className="bg-sun">partly sent</Chip>}
                        {needsWidth && (
                          <PopInput
                            type="number"
                            className="w-24 px-2 py-1"
                            placeholder="width cm"
                            value={row.width}
                            onChange={(e) => update(m, (r) => ({ ...r, width: e.target.value }))}
                          />
                        )}
                        <PopInput
                          type="number"
                          className="w-28 px-2 py-1"
                          placeholder="₹ paid"
                          title="₹ paid — counts toward cost per unit in Stock Pop"
                          value={row.paid}
                          onChange={(e) => update(m, (r) => ({ ...r, paid: e.target.value }))}
                        />
                        <PopButton variant="ghost" className="px-2 py-1 text-xs" onClick={() => split(m)}>
                          ✂️ Split
                        </PopButton>
                      </div>

                      {row.parts.map((p, i) => {
                        const planned = plan.parts[i];
                        const chosen = p.target && p.target !== "new" ? stock.find((s) => String(s.id) === p.target) : undefined;
                        const weak =
                          chosen != null && !(row.remembered && i === 0) && matchScore(partHint(m, p), chosen, m.supplier) < WEAK_MATCH;
                        return (
                          <div key={i} className="ml-6 flex flex-wrap items-center gap-2">
                            {row.parts.length > 1 && (
                              <>
                                <PopInput
                                  type="number"
                                  className="w-20 px-2 py-1"
                                  value={p.share}
                                  onChange={(e) => updatePart(m, i, { share: e.target.value })}
                                />
                                <span className="text-xs font-bold">{baseUnit(m)}</span>
                                <PopInput
                                  className="w-24 px-2 py-1"
                                  placeholder="e.g. 100g"
                                  title="What this part is — finds its own match in Stock Pop"
                                  value={p.label}
                                  onChange={(e) => relabel(m, i, e.target.value)}
                                />
                                <span className="text-xs font-bold">→</span>
                              </>
                            )}
                            <StockPicker
                              value={p.target}
                              onChange={(v) => updatePart(m, i, { target: v, auto: false })}
                              stock={stock}
                              hint={partHint(m, p)}
                              category={p.category}
                              supplier={m.supplier}
                              loading={stockQuery.isLoading}
                            />
                            {p.auto && !weak && <Chip className="bg-secondary">🤖 best guess — check</Chip>}
                            {weak && <Chip className="bg-sun">⚠️ names don&apos;t look alike — double-check</Chip>}
                            {p.target === "new" && (
                              <>
                                <PopInput
                                  className="w-44 px-2 py-1"
                                  placeholder="Name in Stock Pop"
                                  value={p.name}
                                  onChange={(e) => updatePart(m, i, { name: e.target.value })}
                                />
                                <PopSelect
                                  className="w-auto px-2 py-1"
                                  value={p.category}
                                  onChange={(e) => updatePart(m, i, { category: e.target.value })}
                                >
                                  {STOCK_CATEGORIES.map((c) => (
                                    <option key={c.key} value={c.key}>
                                      {c.label}
                                    </option>
                                  ))}
                                </PopSelect>
                                <label className="inline-flex items-center gap-1 text-xs font-bold">
                                  <input
                                    type="checkbox"
                                    checked={p.undyed}
                                    onChange={(e) => updatePart(m, i, { undyed: e.target.checked })}
                                  />
                                  Undyed
                                </label>
                              </>
                            )}
                            {planned && !planned.problem && (
                              <span className="text-xs font-bold text-primary">
                                +{planned.amount} {unitLabel(planned.unit)} · {inr(planned.paid, 0)}
                              </span>
                            )}
                            {row.parts.length > 1 && (
                              <button
                                className="text-xs font-bold text-muted-foreground hover:text-destructive"
                                onClick={() => update(m, (r) => ({ ...r, parts: r.parts.filter((_, j) => j !== i) }))}
                              >
                                ✕
                              </button>
                            )}
                          </div>
                        );
                      })}

                      {(result || plan.problem) && (
                        <p
                          className={`ml-6 text-xs font-bold ${
                            result?.state === "error" ? "text-destructive" : result?.state === "sent" ? "text-primary" : "text-muted-foreground"
                          }`}
                        >
                          {result ? result.message : `⚠️ ${plan.problem}`}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </PopCard>
  );
}
