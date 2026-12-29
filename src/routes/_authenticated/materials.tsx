import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { deleteMaterial, listMaterials, saveMaterial, setMaterialImage } from "@/lib/materials.functions";
import { PhotoCapture, type PhotoResult } from "@/components/PhotoCapture";
import { StockroomQueue } from "@/components/StockroomQueue";
import { buildStashPayload } from "@/lib/stash";
import type { MaterialRow } from "@/lib/stash-types";
import { Field, PageTitle, PopButton, PopCard, PopInput, PopSelect, PopTextarea } from "@/components/pop";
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
});

const num = (s: string) => (s.trim() === "" ? null : Number(s) || null);

function MaterialsPage() {
  const listFn = useServerFn(listMaterials);
  const saveFn = useServerFn(saveMaterial);
  const deleteFn = useServerFn(deleteMaterial);
  const setImageFn = useServerFn(setMaterialImage);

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

  // Live converter preview — mirrors the database trigger.
  const preview = useMemo(() => {
    if (!draft) return null;
    const lengthM = num(draft.length_m);
    const widthCm = num(draft.width_cm);
    let total = num(draft.total_cost);
    const perM = num(draft.cost_per_m);
    if (total == null && perM != null && lengthM) total = Math.round(perM * lengthM * 100) / 100;
    const lengthCm = lengthM ? Math.round(lengthM * 100 * 1000) / 1000 : null;
    const area = lengthCm != null && widthCm != null ? Math.round(lengthCm * widthCm * 100) / 100 : null;
    return {
      total,
      lengthCm,
      area,
      perCm: total != null && lengthCm ? Math.round((total / lengthCm) * 10000) / 10000 : null,
      perCm2: total != null && area ? Math.round((total / area) * 1000000) / 1000000 : null,
    };
  }, [draft]);

  const shown = (materials ?? []).filter((m) => filter === "all" || m.category === filter);
  const stashPending = (materials ?? []).filter((m) => m.for_stash && m.stash_status !== "pushed").length;

  function set<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((d) => (d ? { ...d, [key]: value } : d));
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
          width_cm: num(draft.width_cm),
          length_m: num(draft.length_m),
          cost_per_m: num(draft.cost_per_m),
          total_cost: preview?.total ?? num(draft.total_cost) ?? 0,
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
      quantity: String(m.quantity ?? ""),
      unit: m.unit,
      width_cm: m.width_cm != null ? String(m.width_cm) : "",
      length_m: m.length_m != null ? String(m.length_m) : "",
      cost_per_m: m.cost_per_m != null ? String(m.cost_per_m) : "",
      total_cost: m.total_cost ? String(m.total_cost) : "",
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

      {tab === "materials" && draft && (
        <PopCard className="mb-6 p-5">

          <h2 className="mb-4 font-display text-xl font-extrabold">
            {draft.id ? "Edit material" : "New material"}
          </h2>
          <div className="grid gap-3 md:grid-cols-4">
            <div className="md:col-span-2">
              <Field label="Name">
                <PopInput value={draft.name} onChange={(e) => set("name", e.target.value)} />
              </Field>
            </div>
            <Field label="Type">
              <PopSelect                 value={draft.category}                 onChange={(e) => {                   const c = e.target.value;                   setDraft((d) => (d ? { ...d, category: c, for_stash: !["dye", "equipment"].includes(c) } : d));                 }}               >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </PopSelect>
            </Field>
            <Field label="Colour">
              <PopInput value={draft.color} onChange={(e) => set("color", e.target.value)} />
            </Field>
            <Field label="Supplier">
              <PopInput value={draft.supplier} onChange={(e) => set("supplier", e.target.value)} />
            </Field>
            <Field label="Purchase date">
              <PopInput type="date" value={draft.purchase_date} onChange={(e) => set("purchase_date", e.target.value)} />
            </Field>
            <Field label={`Quantity (${draft.unit})`}>
              <PopInput type="number" value={draft.quantity} onChange={(e) => set("quantity", e.target.value)} />
            </Field>
            <Field label="Unit">
              <PopSelect value={draft.unit} onChange={(e) => set("unit", e.target.value)}>
                <option value="m">meters</option>
                <option value="kg">kg</option>
                <option value="pcs">pieces</option>
              </PopSelect>
            </Field>
            <Field label="Length (m)">
              <PopInput type="number" value={draft.length_m} onChange={(e) => set("length_m", e.target.value)} />
            </Field>
            <Field label="Width (cm) — for fabric area">
              <PopInput type="number" value={draft.width_cm} onChange={(e) => set("width_cm", e.target.value)} />
            </Field>
            <Field label="Cost ₹/m">
              <PopInput type="number" value={draft.cost_per_m} onChange={(e) => set("cost_per_m", e.target.value)} />
            </Field>
            <Field label="Total cost ₹">
              <PopInput type="number" value={draft.total_cost} onChange={(e) => set("total_cost", e.target.value)} />
            </Field>
            <div className="md:col-span-2">
              <Field label="Notes">
                <PopTextarea rows={2} value={draft.notes} onChange={(e) => set("notes", e.target.value)} />
              </Field>
            </div>
            <div className="md:col-span-2">
              <Field label="Photo">
                <div className="flex items-center gap-2">
                  <PopButton type="button" variant="sky" className="px-3 py-1.5 text-xs" onClick={() => setPhotoFor("draft")}>
                    📸 {draft.image_path ? "Retake photo" : "Take photo"}
                  </PopButton>
                  {draft.image_path && <ChipLike>📸 attached</ChipLike>}
                </div>
              </Field>
            </div>
          </div>

          {preview && (
            <div className="mt-4 rounded-2xl border-[3px] border-foreground bg-secondary p-4">
              <h3 className="font-display text-base font-extrabold">Converter → stash units</h3>
              <div className="mt-2 grid gap-x-6 gap-y-1 text-sm font-bold sm:grid-cols-2 lg:grid-cols-4">
                <p>
                  Length: <span className="text-primary">{preview.lengthCm ? `${preview.lengthCm} cm` : "—"}</span>
                </p>
                <p>
                  Total: <span className="text-primary">{preview.total != null ? inr(preview.total) : "—"}</span>
                </p>
                <p>
                  Area: <span className="text-primary">{preview.area ? `${preview.area} cm²` : "needs width"}</span>
                </p>
                <p>
                  Cost/cm: <span className="text-primary">{preview.perCm != null ? inr(preview.perCm, 4) : "—"}</span>
                </p>
                <p>
                  Cost/cm²: <span className="text-primary">{preview.perCm2 != null ? inr(preview.perCm2, 4) : "—"}</span>
                </p>
              </div>
            </div>
          )}

          <label className="mt-3 inline-flex items-center gap-2 rounded-xl border-[3px] border-foreground bg-lav px-3 py-2 font-display text-sm font-bold shadow-pop-sm">
            <input
              type="checkbox"
              checked={draft.for_stash}
              onChange={(e) => set("for_stash", e.target.checked)}
              className="size-4"
            />
            Belongs in the Stash stockroom
          </label>

          <div className="mt-4 flex gap-2">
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
        <p>
          {inr(m.total_cost, 0)}
          {m.cost_per_m ? ` · ${inr(m.cost_per_m, 2)}/m` : ""}
        </p>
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
