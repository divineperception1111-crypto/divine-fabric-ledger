import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { PopInput } from "@/components/pop";
import type { StockroomMaterial } from "@/lib/stockroom.functions";

// Search-as-you-type picker for "where does this go in Stock Pop?".
// Shows at most 8 matches, starts filtered to the item's own kind of material,
// and always offers "✨ New material" at the bottom.

const UNIT_LABEL: Record<string, string> = { cm2: "cm²", cm: "cm", count: "pcs" };
const MAX_RESULTS = 8;
const STOP = new Set(["and", "of", "the", "with", "for", "pcs", "pc", "piece", "size", "capacity", "each", "new", "x"]);

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9.]+/g, " ").trim();

/** Kinds of material that are interchangeable enough to search together. */
export function family(category: string): string {
  if (category.includes("fabric")) return "fabric";
  if (category.includes("elastic")) return "elastic";
  if (/bag|box/.test(category)) return "packaging";
  if (/rings|sliders|hooks|eyes/.test(category)) return "hardware";
  if (category.includes("sticker")) return "sticker";
  return category;
}
const FAMILY_LABEL: Record<string, string> = {
  fabric: "fabrics",
  elastic: "elastics",
  packaging: "packaging",
  hardware: "hardware",
  sticker: "stickers",
};

const isSize = (w: string) => /^\d+(\.\d+)?(g|kg|mm|cm|m|ml|in|inch)$/.test(w);

/** Words that matter for matching: "100 g" → "100g", plurals trimmed, bare numbers and filler dropped. */
function words(s: string): string[] {
  return norm(s)
    .replace(/(\d)\s+(g|kg|mm|cm|m|ml|in|inch)\b/g, "$1$2")
    .split(" ")
    .map((w) => (w.length > 3 && w.endsWith("s") && !isSize(w) ? w.slice(0, -1) : w))
    .filter((w) => w.length > 1 && !STOP.has(w) && (isSize(w) || !/^\d+(\.\d+)?$/.test(w)));
}

/** 0–1: how well a Stock Pop material matches what the ledger calls this item. Sizes weigh most. */
export function matchScore(hint: string, s: StockroomMaterial, supplier?: string | null): number {
  const want = [...new Set(words(hint))];
  if (want.length === 0) return 0;
  const have = words(s.name);
  const haveSet = new Set(have);
  const haveSizes = have.filter(isSize);
  let got = 0;
  let max = 0;
  for (const w of want) {
    // A size only counts when the Stock Pop name has one too ("1000m" bought ≠ part of the name).
    if (isSize(w) && haveSizes.length === 0) continue;
    const weight = isSize(w) ? 3 : 1;
    max += weight;
    if (haveSet.has(w)) got += weight;
    else if (!isSize(w) && w.length >= 3 && have.some((h) => h.length >= 3 && (h.startsWith(w) || w.startsWith(h))))
      got += weight * 0.6;
  }
  const wantSizes = want.filter(isSize);
  if (wantSizes.length > 0 && haveSizes.length > 0 && !haveSizes.some((h) => wantSizes.includes(h))) got -= 3;
  if (supplier && s.supplier_name && norm(supplier) === norm(s.supplier_name)) got += 0.5;
  return max === 0 ? 0 : Math.max(0, Math.min(1, got / max));
}

/** Best match of the same kind, or null when nothing is a confident match. */
export function bestMatch(
  hint: string,
  category: string,
  stock: StockroomMaterial[],
  supplier?: string | null,
  minScore = 0.75,
): StockroomMaterial | null {
  const fam = family(category);
  let best: StockroomMaterial | null = null;
  let bestScore = 0;
  let tie = false;
  for (const s of stock) {
    if (family(s.category) !== fam) continue;
    const score = matchScore(hint, s, supplier);
    if (score > bestScore + 1e-9) {
      best = s;
      bestScore = score;
      tie = false;
    } else if (Math.abs(score - bestScore) <= 1e-9) tie = true;
  }
  return best && bestScore >= minScore && !tie ? best : null;
}

export function StockPicker({
  value,
  onChange,
  stock,
  hint,
  category,
  supplier,
  loading,
}: {
  value: string; // "" | "new" | Stock Pop id
  onChange: (value: string) => void;
  stock: StockroomMaterial[];
  hint: string; // what the ledger calls this item (plus a split label)
  category: string; // the Stock Pop type we guessed, to start the search on the right kind
  supplier?: string | null;
  loading?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [allTypes, setAllTypes] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const fam = family(category);
  const { results, more } = useMemo(() => {
    const typed = norm(query).replace(/^#/, "").split(" ").filter(Boolean);
    const rankBy = query.trim() ? `${query} ${hint}` : hint;
    const found = stock
      .filter((s) => allTypes || family(s.category) === fam)
      .filter((s) => {
        const hay = norm(`${s.id} ${s.name} ${s.supplier_name} ${s.category.replace(/_/g, " ")}`);
        return typed.every((w) => hay.includes(w));
      })
      .map((s) => ({ s, score: matchScore(rankBy, s, supplier) }))
      .sort((a, b) => b.score - a.score || a.s.name.localeCompare(b.s.name));
    return { results: found.slice(0, MAX_RESULTS).map((r) => r.s), more: Math.max(0, found.length - MAX_RESULTS) };
  }, [stock, query, hint, allTypes, fam, supplier]);

  const current = value && value !== "new" ? stock.find((s) => String(s.id) === value) : undefined;
  const label = current
    ? `#${current.id} ${current.name} · ${Math.round(Number(current.quantity))} ${UNIT_LABEL[current.unit] ?? current.unit}`
    : value === "new"
      ? "✨ New material"
      : loading
        ? "Loading Stock Pop…"
        : "🔍 Find where it goes…";

  // Results, then "New material" last; arrow keys move through both.
  const choose = (v: string) => {
    onChange(v);
    setOpen(false);
    setQuery("");
  };
  const optionCount = results.length + 1;
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => (a + 1) % optionCount);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (a - 1 + optionCount) % optionCount);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const pick = results[active];
      choose(pick ? String(pick.id) : "new");
    } else if (e.key === "Escape") setOpen(false);
  };

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        className={`max-w-72 truncate rounded-xl border-[3px] border-foreground px-2 py-1 text-left text-sm font-bold shadow-pop-sm ${
          value ? "bg-card" : "bg-sun"
        }`}
        onClick={() => {
          setOpen((o) => !o);
          setActive(0);
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={label}
      >
        {label}
      </button>

      {open && (
        <div className="absolute left-0 top-full z-30 mt-1 w-80 rounded-xl border-[3px] border-foreground bg-card p-2 shadow-pop">
          <PopInput
            autoFocus
            className="w-full px-2 py-1"
            placeholder="Type a name, #id, colour or supplier"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKey}
          />
          <label className="mt-1 flex items-center gap-1 text-xs font-bold text-muted-foreground">
            <input type="checkbox" checked={allTypes} onChange={(e) => setAllTypes(e.target.checked)} />
            Search all types{allTypes ? "" : ` (now: ${FAMILY_LABEL[fam] ?? fam.replace(/_/g, " ")})`}
          </label>

          <ul role="listbox" className="mt-2 grid max-h-72 gap-1 overflow-y-auto">
            {results.map((s, i) => (
              <li key={s.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={String(s.id) === value}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(String(s.id))}
                  className={`w-full rounded-lg px-2 py-1 text-left ${i === active ? "bg-secondary" : ""}`}
                >
                  <span className="block text-sm font-extrabold">
                    #{s.id} {s.name}
                  </span>
                  <span className="block text-xs font-semibold text-muted-foreground">
                    {Math.round(Number(s.quantity))} {UNIT_LABEL[s.unit] ?? s.unit}
                    {s.width_cm ? ` · ${s.width_cm} cm wide` : ""}
                    {s.supplier_name ? ` · ${s.supplier_name}` : ""}
                    {allTypes ? ` · ${s.category.replace(/_/g, " ")}` : ""}
                  </span>
                </button>
              </li>
            ))}
            {results.length === 0 && (
              <li className="px-2 py-1 text-xs font-bold text-muted-foreground">
                {loading ? "Loading Stock Pop…" : allTypes ? "No matches." : "No matches here — try “Search all types”."}
              </li>
            )}
            {more > 0 && (
              <li className="px-2 text-xs font-semibold text-muted-foreground">+{more} more — keep typing to narrow</li>
            )}
            <li className="border-t-2 border-foreground/20 pt-1">
              <button
                type="button"
                role="option"
                aria-selected={value === "new"}
                onMouseEnter={() => setActive(results.length)}
                onClick={() => choose("new")}
                className={`w-full rounded-lg px-2 py-1 text-left text-sm font-extrabold ${
                  active === results.length ? "bg-secondary" : ""
                }`}
              >
                ✨ New material…
              </button>
            </li>
            {value && (
              <li>
                <button
                  type="button"
                  onClick={() => choose("")}
                  className="w-full px-2 py-1 text-left text-xs font-bold text-muted-foreground hover:text-destructive"
                >
                  ✕ Clear choice
                </button>
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
