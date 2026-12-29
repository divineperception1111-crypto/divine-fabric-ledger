import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { deleteMaterial, listMaterials, repairMaterials, saveMaterial, setMaterialImage } from "@/lib/materials.functions";
import { needsRepair } from "@/lib/material-math";
import { PhotoCapture, type PhotoResult } from "@/components/PhotoCapture";
import { StockroomQueue } from "@/components/StockroomQueue";
import { buildStashPayload } from "@/lib/stash";
import type { MaterialRow } from "@/lib/stash-types";
import { Field, FormSection, PageTitle, PopButton, PopCard, PopInput, PopSelect } from "@/components/pop";
import { dateLabel, inr } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/materials")({
  head: () => ({
    meta: [
      { title: "Raw materials — Divine Perception 11:11" },
      { description: "Fabrics, elastics and dyes with meters, images and one-tap stash transfer." },
      { property: "og:title", content: "Raw materials — Divine Perception 11:11" },
      { property: "og:description", content: "Fabrics, elastics and dyes, stash-ready." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: MaterialsPage,
});

const CATEGORIES = ["fabric", "elastic", "dye", "trim", "equipment", "other"] as const;
const CATEGORY_EMOJI: Record<string, string> = {
  fabric: "🧵",
  elastic: "🎀",
  dye: "🎨",
  trim: "✂️",
  equipment: "🧰",
  other: "📦",
};

type Draft = {
  id: string | null;
  name: string;
  category: string;
  supplier: string;
  purchase_date: string;
  color: string;
  quantity: string;
  unit: string;
  width_cm: string;
  length_m: string;
  cost_per_m: string;
  total_cost: string;
  notes: string;
  for_stash: boolean;
  image_path: string;
  invoice_id: string | null;
  // Which cost box you typed in last; the other one is worked out from it.
  costLead: "rate" | "total";
};

const blankDraft = (): Draft => ({
  id: null,
  name: "",
  category: "fabric",
  supplier: "",
  purchase_date: new Date().toISOString().slice(0, 10),
  color: "",
  quantity: "",
  unit: "m",
  width_cm: "",
  length_m: "",
  cost_per_m: "",
  total_cost: "",
  notes: "",
  for_stash: true,
  image_path: "",
  invoice_id: null,
  costLead: "rate",
});

const num = (s: string) => (s.trim() === "" ? null : Number(s) || null);
const r2 = (x: number) => Math.round(x * 100) / 100;
const unitWord = (u: string) => (u === "m" ? "metre" : u === "kg" ? "kg" : "piece");
// Default unit for each type when you start a new material.
const DEFAULT_UNIT: Record<string, string> = { fabric: "m", elastic: "m", trim: "m", dye: "kg", equipment: "pcs", other: "pcs" };

function MaterialsPage() {
  const listFn = useServerFn(listMaterials);
  const saveFn = useServerFn(saveMaterial);
  const deleteFn = useServerFn(deleteMaterial);
  const setImageFn = useServerFn(setMaterialImage);
  const repairFn = useServerFn(repairMaterials);
  const [fixing, setFixing] = useState(false);

  const queryClient = useQueryClient();

  const { data: materials } = useQuery({ queryKey: ["materials"], queryFn: listFn });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("all");
  // Two tabs: the material cards (opens first) and the stash send list.
  const [tab, setTab] = useState<"materials" | "stash">("materials");
  // Camera pop-up: either for a card in the list, or for the open edit form.
  const [photoFor, setPhotoFor] = useState<MaterialRow | "draft" | null>(null);

  // Stash units preview — mirrors the database trigger. In metres, quantity is the length.
  const preview = useMemo(() => {
    if (!draft || draft.unit !== "m") return null;
    const lengthM = num(draft.quantity);
    if (!lengthM) return null;
    const widthCm = num(draft.width_cm);
    const total = num(draft.total_cost);
    const lengthCm = Math.round(lengthM * 100 * 1000) / 1000;
    const area = widthCm != null ? Math.round(lengthCm * widthCm * 100) / 100 : null;
    return {
      lengthCm,
      area,
      perCm: total != null ? Math.round((total / lengthCm) * 10000) / 10000 : null,
      perCm2: total != null && area ? Math.round((total / area) * 1000000) / 1000000 : null,
    };
  }, [draft]);

  const showWidth = !!draft && draft.unit === "m" && ["fabric", "elastic", "trim"].includes(draft.category);

  const suppliers = useMemo(
    () => [...new Set((materials ?? []).map((m) => (m.supplier ?? "").trim()).filter(Boolean))].sort(),
    [materials],
  );

  // Offer the width of the same fabric bought before, or the last one from this supplier.
  const widthHint = useMemo(() => {
    if (!draft || !showWidth || draft.width_cm.trim() !== "") return null;
    const same = (a: string | null | undefined, b: string) => (a ?? "").trim().toLowerCase() === b.trim().toLowerCase();
    const list = (materials ?? []).filter((m) => m.id !== draft.id && Number(m.width_cm) > 0 && m.category === draft.category);
    const hit =
      (draft.name.trim() && list.find((m) => same(m.name, draft.name))) ||
      (draft.supplier.trim() && list.find((m) => same(m.supplier, draft.supplier))) ||
      null;
    return hit ? { width: String(Number(hit.width_cm)), from: hit.name } : null;
  }, [draft, materials, showWidth]);

  const needFix = (materials ?? []).filter((m) => needsRepair(m));

  async function fixAll() {
    setFixing(true);
    setError(null);
    try {
      const { fixed } = await repairFn();
      await queryClient.invalidateQueries({ queryKey: ["materials"] });
      setStatus(`Filled in ${fixed} material${fixed === 1 ? "" : "s"} ✅`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not fix them.");
    } finally {
      setFixing(false);
    }
  }

  const shown = (materials ?? []).filter((m) => filter === "all" || m.category === filter);
  const stashPending = (materials ?? []).filter((m) => m.for_stash && m.stash_status !== "pushed").length;

  function set<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((d) => (d ? { ...d, [key]: value } : d));
  }

  // Quantity, cost per unit and total stay in step: the box you typed in last leads.
  function setAmount(key: "quantity" | "cost_per_m" | "total_cost", value: string) {
    setDraft((d) => {
      if (!d) return d;
      const lead: Draft["costLead"] = key === "cost_per_m" ? "rate" : key === "total_cost" ? "total" : d.costLead;
      const next: Draft = { ...d, [key]: value, costLead: lead };
      const q = num(next.quantity);
      const rate = num(next.cost_per_m);
      const total = num(next.total_cost);
      if (lead === "rate" && q && rate != null) next.total_cost = String(r2(q * rate));
      if (lead === "total" && q && total != null) next.cost_per_m = String(r2(total / q));
      return next;
    });
  }

  function setCategory(c: string) {
    setDraft((d) =>
      d
        ? {
            ...d,
            category: c,
            for_stash: !["dye", "equipment"].includes(c),
            // Only a new, still-empty entry follows the type's usual unit.
            unit: !d.id && d.quantity.trim() === "" ? (DEFAULT_UNIT[c] ?? d.unit) : d.unit,
          }
        : d,
    );
  }

  async function uploadPhoto(blob: Blob) {
    const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    const { error: upErr } = await supabase.storage
      .from("material-images")
      .upload(path, blob, { contentType: blob.type || "image/jpeg" });
    if (upErr) throw new Error(upErr.message);
    return path;
  }

  async function handlePhoto({ blob, suggestion }: PhotoResult) {
    if (!photoFor) return;
    setError(null);
    const path = await uploadPhoto(blob);
    if (photoFor === "draft") {
      setDraft((d) =>
        d
          ? {
              ...d,
              image_path: path,
              color: d.color || suggestion?.color || "",
              name: d.name || suggestion?.name || "",
            }
          : d,
      );
      setStatus("Photo attached 📸 — remember to Save");
      return;
    }
    const m = photoFor;
    await setImageFn({ data: { id: m.id, image_path: path, color: m.color ? null : (suggestion?.color ?? null) } });
    // Tidy up the old photo; harmless if it fails.
    if (m.image_path && !m.image_path.startsWith("/")) {
      void supabase.storage.from("material-images").remove([m.image_path]);
    }
    await queryClient.invalidateQueries({ queryKey: ["materials"] });
    setStatus(`New photo for ${m.name} 📸`);
  }

  async function save() {
    if (!draft) return;
    setError(null);
    try {
      await saveFn({
        data: {
          id: draft.id,
          name: draft.name,
          category: draft.category,
          supplier: draft.supplier || null,
          invoice_id: draft.invoice_id,
          purchase_date: draft.purchase_date || null,
          color: draft.color || null,
          quantity: num(draft.quantity) ?? 0,
          unit: draft.unit,
          width_cm: showWidth ? num(draft.width_cm) : null,
          // In metres, the quantity is the length.
          length_m: draft.unit === "m" ? num(draft.quantity) : num(draft.length_m),
          // The stash reads cost_per_m as ₹ per metre, so other units keep only the total.
          cost_per_m: draft.unit === "m" ? num(draft.cost_per_m) : null,
          total_cost:
            num(draft.total_cost) ??
            (num(draft.cost_per_m) != null && num(draft.quantity) ? r2(num(draft.cost_per_m)! * num(draft.quantity)!) : 0),
          image_path: draft.image_path || null,
          notes: draft.notes || null,
          for_stash: draft.for_stash,
        },
      });
      await queryClient.invalidateQueries({ queryKey: ["materials"] });
      setDraft(null);
      setStatus("Saved 🎀");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
    }
  }

  function pushToStash(m: MaterialRow) {
    setError(null);
    setStatus(null);
    setTab("stash");
    // Wait for the stash tab to show, then jump to this item.
    setTimeout(() => {
      document.getElementById(`queue-${m.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 50);
  }

  
  const edit = (m: MaterialRow) => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    setDraft({
      id: m.id,
      name: m.name,
      category: m.category,
      supplier: m.supplier ?? "",
      purchase_date: m.purchase_date ?? "",
      color: m.color ?? "",
      quantity: Number(m.quantity) > 0 ? String(m.quantity) : m.length_m != null ? String(m.length_m) : "",
      unit: m.unit,
      width_cm: m.width_cm != null ? String(m.width_cm) : "",
      length_m: m.length_m != null ? String(m.length_m) : "",
      cost_per_m:
        m.cost_per_m != null
          ? String(m.cost_per_m)
          : m.total_cost && Number(m.quantity) > 0
            ? String(r2(Number(m.total_cost) / Number(m.quantity)))
            : "",
      total_cost: m.total_cost ? String(m.total_cost) : "",
      costLead: m.cost_per_m != null || !m.total_cost ? "rate" : "total",
      notes: m.notes ?? "",
      for_stash: m.for_stash,
      image_path: m.image_path ?? "",
      invoice_id: m.invoice_id,
    });
  };

  return (
    <main className="mx-auto max-w-6xl p-4 md:p-8">
      <PageTitle
        title="Raw materials"
        subtitle={
          stashPending > 0
            ? `${stashPending} item${stashPending === 1 ? "" : "s"} ready to send to the Stash stockroom.`
            : "Fabrics, elastics and dyes — costed in INR/m and converted for the stash."
        }
        action={
          <div className="flex gap-2">
            <PopSelect value={filter} onChange={(e) => setFilter(e.target.value)} className="w-auto">
              <option value="all">All types</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </PopSelect>
            <PopButton
              variant="primary"
              onClick={() => {
                setTab("materials");
                setDraft(blankDraft());
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            >
              ＋ Add material
            </PopButton>
          </div>
        }
      />

      {status && (
        <p className="mb-4 rounded-xl border-[3px] border-foreground bg-sun px-4 py-2 font-display font-bold shadow-pop-sm">
          {status}
        </p>
      )}
      {error && (
        <p className="mb-4 rounded-xl border-[3px] border-foreground bg-destructive px-4 py-2 font-bold text-destructive-foreground shadow-pop-sm">
          {error}
        </p>
      )}

      <div className="mb-5 flex gap-2">
        <button
          type="button"
          onClick={() => setTab("materials")}
          className={`rounded-xl border-[3px] border-foreground px-4 py-2 font-display text-sm font-extrabold shadow-pop-sm press ${
            tab === "materials" ? "bg-primary text-primary-foreground" : "bg-card"
          }`}
        >
          🧵 Materials ({(materials ?? []).length})
        </button>
        <button
          type="button"
          onClick={() => setTab("stash")}
          className={`rounded-xl border-[3px] border-foreground px-4 py-2 font-display text-sm font-extrabold shadow-pop-sm press ${
            tab === "stash" ? "bg-primary text-primary-foreground" : "bg-card"
          }`}
        >
          ⬆️ Send to stash ({stashPending})
        </button>
      </div>

      {tab === "stash" && (
        <StockroomQueue materials={(materials ?? []) as MaterialRow[]} onDone={(message) => setStatus(message)} />
      )}

      {tab === "materials" && needFix.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border-[3px] border-foreground bg-sun/70 px-4 py-3 shadow-pop-sm">
          <p className="text-sm font-bold">
            ⚠️ {needFix.length} material{needFix.length === 1 ? " is" : "s are"} missing a length or total cost that can be
            worked out from what you entered.
          </p>
          <PopButton variant="ghost" className="px-3 py-1.5 text-xs" disabled={fixing} onClick={fixAll}>
            {fixing ? "Fixing…" : "Fix them"}
          </PopButton>
        </div>
      )}

      {tab === "materials" && draft && (
        <PopCard className="mb-6 p-5">
          <h2 className="mb-4 font-display text-xl font-extrabold">
            {draft.id ? "Edit material" : "New material"}
          </h2>

          <div className="grid gap-3 md:grid-cols-6">
            <div className="md:col-span-3">
              <Field label="Name">
                <PopInput
                  autoFocus={!draft.id}
                  placeholder="e.g. Pink Bandhani cotton"
                  value={draft.name}
                  onChange={(e) => set("name", e.target.value)}
                />
              </Field>
            </div>
            <div className="md:col-span-1">
              <Field label="Type">
                <PopSelect value={draft.category} onChange={(e) => setCategory(e.target.value)}>
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_EMOJI[c]} {c}
                    </option>
                  ))}
                </PopSelect>
              </Field>
            </div>
            <div className="md:col-span-2">
              <Field label="Colour">
                <PopInput placeholder="optional" value={draft.color} onChange={(e) => set("color", e.target.value)} />
              </Field>
            </div>
            <div className="md:col-span-4">
              <Field label="Supplier">
                <PopInput
                  list="material-suppliers"
                  placeholder="Start typing — earlier suppliers appear"
                  value={draft.supplier}
                  onChange={(e) => set("supplier", e.target.value)}
                />
                <datalist id="material-suppliers">
                  {suppliers.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </Field>
            </div>
            <div className="md:col-span-2">
              <Field label="Purchase date">
                <PopInput type="date" value={draft.purchase_date} onChange={(e) => set("purchase_date", e.target.value)} />
              </Field>
            </div>
          </div>

          <FormSection title="How much & what it cost" className="mt-4">
            <div className={`grid gap-3 ${showWidth ? "md:grid-cols-4" : "md:grid-cols-3"}`}>
              <Field label={draft.unit === "m" ? "Quantity (this is the length)" : "Quantity"}>
                <div className="flex gap-2">
                  <PopInput
                    type="number"
                    inputMode="decimal"
                    placeholder="0"
                    value={draft.quantity}
                    onChange={(e) => setAmount("quantity", e.target.value)}
                  />
                  <PopSelect value={draft.unit} onChange={(e) => set("unit", e.target.value)} className="w-24 shrink-0">
                    <option value="m">m</option>
                    <option value="kg">kg</option>
                    <option value="pcs">pcs</option>
                  </PopSelect>
                </div>
              </Field>
              {showWidth && (
                <Field
                  label="Width (cm)"
                  hint={
                    widthHint ? (
                      <button
                        type="button"
                        onClick={() => set("width_cm", widthHint.width)}
                        className="font-bold text-primary underline-offset-2 hover:underline"
                      >
                        Use {widthHint.width} cm (same as {widthHint.from})
                      </button>
                    ) : undefined
                  }
                >
                  <PopInput
                    type="number"
                    inputMode="decimal"
                    placeholder="e.g. 112"
                    value={draft.width_cm}
                    onChange={(e) => set("width_cm", e.target.value)}
                  />
                </Field>
              )}
              <Field label={`Cost ₹ per ${unitWord(draft.unit)}`}>
                <PopInput
                  type="number"
                  inputMode="decimal"
                  placeholder="₹"
                  value={draft.cost_per_m}
                  onChange={(e) => setAmount("cost_per_m", e.target.value)}
                />
              </Field>
              <Field label="Total paid ₹" hint={draft.costLead === "rate" && draft.total_cost ? "worked out for you — type to change" : undefined}>
                <PopInput
                  type="number"
                  inputMode="decimal"
                  placeholder="₹"
                  value={draft.total_cost}
                  onChange={(e) => setAmount("total_cost", e.target.value)}
                />
              </Field>
            </div>

            {preview && (
              <p className="mt-3 rounded-lg bg-secondary/60 px-3 py-2 text-xs font-bold text-secondary-foreground">
                For the stash: {preview.lengthCm} cm long
                {preview.area ? ` · ${preview.area.toLocaleString("en-IN")} cm²` : showWidth ? " · add a width for area" : ""}
                {preview.perCm != null ? ` · ${inr(preview.perCm, 4)}/cm` : ""}
                {preview.perCm2 != null ? ` · ${inr(preview.perCm2, 4)}/cm²` : ""}
              </p>
            )}
          </FormSection>

          <FormSection title="Photo & notes" className="mt-4">
            <div className="grid gap-3 md:grid-cols-[auto_1fr] md:items-start">
              <div className="flex flex-wrap items-center gap-2">
                <PopButton type="button" variant="sky" className="px-3 py-1.5 text-xs" onClick={() => setPhotoFor("draft")}>
                  📸 {draft.image_path ? "Retake photo" : "Take photo"}
                </PopButton>
                {draft.image_path && <ChipLike>📸 attached</ChipLike>}
              </div>
              <PopInput placeholder="Notes (optional)" value={draft.notes} onChange={(e) => set("notes", e.target.value)} />
            </div>
            <label className="mt-3 inline-flex items-center gap-2 text-sm font-bold">
              <input
                type="checkbox"
                checked={draft.for_stash}
                onChange={(e) => set("for_stash", e.target.checked)}
                className="size-4 accent-[var(--color-primary)]"
              />
              Belongs in the Stash stockroom
            </label>
          </FormSection>

          <div className="mt-5 flex gap-2">
            <PopButton onClick={save} disabled={draft.name.trim() === ""}>
              Save
            </PopButton>
            <PopButton variant="ghost" onClick={() => setDraft(null)}>
              Cancel
            </PopButton>
          </div>
        </PopCard>
      )}

      {tab === "materials" && (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((m) => (
          <MaterialCard
            key={m.id}
            m={m as MaterialRow}
            onEdit={() => edit(m as MaterialRow)}
            onDelete={async () => {
              await deleteFn({ data: { id: m.id } });
              await queryClient.invalidateQueries({ queryKey: ["materials"] });
            }}
            onPush={() => pushToStash(m as MaterialRow)}
            onPhoto={() => setPhotoFor(m as MaterialRow)}
          />
        ))}
        {shown.length === 0 && (
          <PopCard className="p-8 text-center font-semibold text-muted-foreground sm:col-span-2 lg:col-span-3">
            Nothing here yet — add your first fabric or elastic.
          </PopCard>
        )}
      </div>
      )}

      <PhotoCapture
        open={photoFor !== null}
        title={photoFor === "draft" ? draft?.name || "New material" : photoFor?.name ?? ""}
        defaultKind={(photoFor === "draft" ? draft?.category : photoFor?.category) === "fabric" ? "fabric" : "item"}
        onClose={() => setPhotoFor(null)}
        onDone={handlePhoto}
      />
    </main>
  );
}

function ChipLike({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-full border-2 border-foreground bg-mint px-2 py-0.5 text-xs font-extrabold">
      {children}
    </span>
  );
}

function MaterialCard({
  m,
  onEdit,
  onDelete,
  onPush,
  onPhoto,
}: {
  m: MaterialRow;
  onEdit: () => void;
  onDelete: () => void;
  onPush: () => void;
  onPhoto: () => void;
}) {
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [showPayload, setShowPayload] = useState(false);

  useEffect(() => {
    if (!m.image_path) {
      setImgUrl(null);
      return;
    }
    if (m.image_path.startsWith("/")) {
      // Product photos saved with the app (public assets).
      setImgUrl(m.image_path);
      return;
    }
    let active = true;
    supabase.storage.from("material-images").createSignedUrl(m.image_path, 3600).then(({ data }) => {
      if (active && data) setImgUrl(data.signedUrl);
    });
    return () => {
      active = false;
    };
  }, [m.image_path]);

  const payload = useMemo(() => JSON.stringify(buildStashPayload(m), null, 2), [m]);

  return (
    <PopCard className="flex flex-col p-4">
      <button
        type="button"
        onClick={onPhoto}
        title="Tap to take a new photo"
        className={`group relative mb-3 grid h-36 place-items-center overflow-hidden rounded-2xl border-[3px] border-foreground text-5xl ${
          m.category === "fabric" || !imgUrl ? "bg-secondary" : "bg-white"
        }`}
      >
        {imgUrl ? (
          <img
            src={imgUrl}
            alt={m.name}
            className={`h-full w-full ${m.category === "fabric" ? "object-cover" : "object-contain"}`}
          />
        ) : (
          <span className="grid place-items-center gap-1">
            {CATEGORY_EMOJI[m.category] ?? "📦"}
            <span className="text-xs font-extrabold">📸 Tap for photo</span>
          </span>
        )}
        {m.color && (
          <span className="absolute bottom-1.5 left-1.5 rounded-full border-2 border-foreground bg-card px-2 py-0.5 text-[11px] font-extrabold">
            {m.color}
          </span>
        )}
        <span className="absolute right-1.5 top-1.5 rounded-full border-2 border-foreground bg-card px-1.5 text-sm opacity-80 group-hover:opacity-100">
          📸
        </span>
      </button>
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-display text-lg font-extrabold leading-tight">{m.name}</h3>
        <ChipLike>{CATEGORY_EMOJI[m.category] ?? "📦"} {m.category}</ChipLike>
      </div>
      <p className="mt-1 text-xs font-bold text-muted-foreground">
        {m.supplier ?? "Supplier not set"}
        {m.purchase_date ? ` · ${dateLabel(m.purchase_date)}` : ""}
      </p>
      <div className="mt-2 grid gap-1 text-sm font-bold">
        <p>
          {m.quantity} {m.unit}
          {m.length_m ? ` · ${m.length_m} m` : ""}
          {m.width_cm ? ` · ${m.width_cm} cm wide` : ""}
        </p>
        {Number(m.total_cost) > 0 ? (
          <p>
            {inr(m.total_cost, 0)}
            {m.cost_per_m ? ` · ${inr(m.cost_per_m, 2)}/m` : ""}
          </p>
        ) : (
          <button type="button" onClick={onEdit} className="w-fit text-left text-xs font-extrabold text-destructive hover:underline">
            ⚠️ No cost yet — tap to add
          </button>
        )}
        {m.area_cm2 ? (
          <p className="text-xs text-muted-foreground">
            {m.area_cm2} cm² · {inr(m.cost_per_cm2, 4)}/cm²
          </p>
        ) : m.cost_per_cm ? (
          <p className="text-xs text-muted-foreground">{inr(m.cost_per_cm, 4)}/cm</p>
        ) : null}
      </div>
      {m.notes && <p className="mt-2 text-xs font-semibold text-muted-foreground">{m.notes}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {m.for_stash &&
          (m.stash_status === "pushed" ? (
            <ChipLike>💞 In stash</ChipLike>
          ) : (
            <PopButton variant="sky" className="px-3 py-1.5 text-xs" onClick={onPush}>
              ⬆️ Push to stash
            </PopButton>
          ))}
        <button
          onClick={() => setShowPayload((s) => !s)}
          className="rounded-lg border-2 border-foreground bg-card px-2 py-1 text-xs font-bold shadow-pop-sm press"
        >
          Stash details
        </button>
        <button
          onClick={onEdit}
          className="rounded-lg border-2 border-foreground bg-sun px-2 py-1 text-xs font-bold shadow-pop-sm press"
        >
          Edit
        </button>
        <button
          onClick={() => {
            if (confirm(`Delete ${m.name}?`)) onDelete();
          }}
          className="rounded-lg border-2 border-foreground bg-destructive px-2 py-1 text-xs font-bold text-destructive-foreground press"
        >
          Delete
        </button>
      </div>
      {showPayload && (
        <pre className="mt-2 max-h-48 overflow-auto rounded-xl border-2 border-foreground bg-secondary p-2 text-[10px] leading-snug">
          {payload}
        </pre>
      )}
    </PopCard>
  );
}
