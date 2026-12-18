import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { Field, PopButton, PopCard, PopInput, PopSelect } from "@/components/pop";
import { inr } from "@/lib/format";
import type { MaterialRow } from "@/lib/stash-types";
import { listStockroomMaterials, pushToStockroom } from "@/lib/stockroom.functions";

// Stockroom categories (same keys as the stockroom app) and their stored unit.
const STOCK_CATEGORIES: { key: string; label: string; unit: "cm" | "cm2" | "count" }[] = [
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


/** Ledger purchase → amount in the stockroom's stored unit. */
function stockAmount(m: MaterialRow, unit: string, widthCm: number): number {
  const lengthM = m.length_m ?? (m.unit === "m" ? Number(m.quantity) : 0);
  if (unit === "cm2") return Math.round(lengthM * 100 * widthCm * 100) / 100;
  if (unit === "cm") return Math.round(lengthM * 100 * 100) / 100;
  return Number(m.quantity) || 0;
}

export function StockroomPush({
  m,
  onClose,
  onDone,
}: {
  m: MaterialRow;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const listFn = useServerFn(listStockroomMaterials);
  const pushFn = useServerFn(pushToStockroom);
  const stock = useQuery({ queryKey: ["stockroom-materials"], queryFn: () => listFn() });

  const [mode, setMode] = useState<"add_stock" | "new">("add_stock");
  const [search, setSearch] = useState("");
  const [targetId, setTargetId] = useState<number | null>(null);
  const [name, setName] = useState(m.name);
  const [category, setCategory] = useState(guessCategory(m));
  const [width, setWidth] = useState(m.width_cm ? String(m.width_cm) : "");
  const [paid, setPaid] = useState(String(m.total_cost || ""));
  const [alertAt, setAlertAt] = useState("0");
  const [undyed, setUndyed] = useState(/undyed|white|off.?white|rfd/i.test(`${m.name} ${m.color ?? ""}`));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const target = (stock.data ?? []).find((s) => s.id === targetId) ?? null;
  const unit = mode === "add_stock" ? (target?.unit ?? "count") : (STOCK_CATEGORIES.find((c) => c.key === category)?.unit ?? "count");
  const widthCm = Number(width) || Number(target?.width_cm) || 0;
  const amount = stockAmount(m, unit, widthCm);
  const paidInr = Number(paid) || 0;
  const newCpu =
    mode === "add_stock" && target
      ? paidInr > 0
        ? (Number(target.quantity) * Number(target.cost_per_unit) + paidInr) / (Number(target.quantity) + amount)
        : Number(target.cost_per_unit)
      : amount > 0
        ? paidInr / amount
        : 0;

  const options = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (stock.data ?? []).filter((s) => !q || `${s.name} ${s.category} ${s.supplier_name}`.toLowerCase().includes(q));
  }, [stock.data, search]);

  const needsWidth = unit === "cm2" && widthCm <= 0;
  const canSend = !busy && amount > 0 && !needsWidth && (mode === "new" ? name.trim() !== "" : target != null);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const res = await pushFn({
        data: {
          ledger_material_id: m.id,
          request:
            mode === "add_stock"
              ? { mode, material_id: target!.id, amount, paid_inr: paidInr, width_cm: widthCm > 0 ? widthCm : null }
              : {
                  mode,
                  name: name.trim(),
                  category,
                  unit: unit as "cm" | "cm2" | "count",
                  amount,
                  paid_inr: paidInr,
                  width_cm: unit === "cm2" && widthCm > 0 ? widthCm : null,
                  supplier_name: m.supplier ?? "",
                  supplier_phone: "",
                  low_stock_threshold: Number(alertAt) || 0,
                  is_undyed: undyed,
                },
        },
      });
      onDone(
        res.mode === "new"
          ? `"${res.name}" is now on the stockroom shelf. 💞`
          : `Added ${amount} ${UNIT_LABEL[unit] ?? unit} to "${res.name}" in the stockroom. 💞`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reach the stockroom.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <PopCard className="mb-6 p-5">
      <h2 className="mb-1 font-display text-xl font-extrabold">⬆️ Send “{m.name}” to the stockroom</h2>
      <p className="mb-4 text-sm font-semibold text-muted-foreground">
        {m.length_m ? `${m.length_m} m` : `${m.quantity} ${m.unit}`} · {inr(m.total_cost, 0)}
        {m.supplier ? ` · ${m.supplier}` : ""}
      </p>

      <div className="mb-4 flex gap-2">
        <PopButton variant={mode === "add_stock" ? "primary" : "ghost"} onClick={() => setMode("add_stock")}>
          🛒 Add stock to existing
        </PopButton>
        <PopButton variant={mode === "new" ? "primary" : "ghost"} onClick={() => setMode("new")}>
          ✨ New material
        </PopButton>
      </div>

      {mode === "add_stock" ? (
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Find stockroom material">
            <PopInput value={search} onChange={(e) => setSearch(e.target.value)} placeholder="e.g. foldover, Cream 2, TF" />
          </Field>
          <Field label="Material">
            <PopSelect
              value={targetId ?? ""}
              onChange={(e) => setTargetId(e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">{stock.isLoading ? "Loading stockroom…" : "Choose…"}</option>
              {options.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · {s.category.replace(/_/g, " ")} · {Math.round(Number(s.quantity))} {UNIT_LABEL[s.unit] ?? s.unit}
                </option>
              ))}
            </PopSelect>
          </Field>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Name in stockroom">
            <PopInput value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Type">
            <PopSelect value={category} onChange={(e) => setCategory(e.target.value)}>
              {STOCK_CATEGORIES.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </PopSelect>
          </Field>
          <Field label={`Alert at (${UNIT_LABEL[unit] ?? unit})`}>
            <PopInput type="number" value={alertAt} onChange={(e) => setAlertAt(e.target.value)} />
          </Field>
          <label className="inline-flex items-center gap-2 text-sm font-bold">
            <input type="checkbox" checked={undyed} onChange={(e) => setUndyed(e.target.checked)} className="size-4" />
            Undyed (dye into a colour later)
          </label>
        </div>
      )}

      <div className="mt-3 grid gap-3 md:grid-cols-3">
        {unit === "cm2" && (
          <Field label="Roll width (cm)">
            <PopInput type="number" value={width} onChange={(e) => setWidth(e.target.value)} placeholder={target?.width_cm ? String(target.width_cm) : "e.g. 150"} />
          </Field>
        )}
        <Field label="₹ paid (counts toward cost per unit)">
          <PopInput type="number" value={paid} onChange={(e) => setPaid(e.target.value)} />
        </Field>
      </div>

      <div className="mt-4 rounded-2xl border-[3px] border-foreground bg-secondary p-3 text-sm font-bold">
        {needsWidth ? (
          <p>Add the roll width to work out cm².</p>
        ) : (
          <p>
            Adds <span className="text-primary">{amount} {UNIT_LABEL[unit] ?? unit}</span> · cost per unit{" "}
            <span className="text-primary">{inr(newCpu, 4)}/{UNIT_LABEL[unit] ?? unit}</span>
            {mode === "add_stock" && target ? ` · new total ${Math.round(Number(target.quantity) + amount)} ${UNIT_LABEL[unit] ?? unit}` : ""}
          </p>
        )}
      </div>

      {(error || stock.error) && (
        <p className="mt-3 rounded-xl border-[3px] border-foreground bg-destructive px-3 py-2 text-sm font-bold text-destructive-foreground">
          {error ?? (stock.error instanceof Error ? stock.error.message : "Could not load the stockroom.")}
        </p>
      )}

      <div className="mt-4 flex gap-2">
        <PopButton onClick={send} disabled={!canSend}>
          {busy ? "Sending…" : "Send to stockroom"}
        </PopButton>
        <PopButton variant="ghost" onClick={onClose}>
          Cancel
        </PopButton>
      </div>
    </PopCard>
  );
}
