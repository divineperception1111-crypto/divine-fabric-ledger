// Works out what each purchase was for, from its vendor, line items, linked
// materials and notes. Type a tag such as #packaging in an invoice's notes to
// override the guess (several tags allowed, e.g. "#fabric #shipping").

export const PURCHASE_CATEGORIES = [
  { key: "fabric", label: "Fabric", emoji: "🧵", className: "bg-primary text-primary-foreground" },
  { key: "elastics", label: "Elastics & trims", emoji: "🎀", className: "bg-secondary" },
  { key: "tools", label: "Tools & equipment", emoji: "🧰", className: "bg-sky" },
  { key: "dyes", label: "Dyes", emoji: "🎨", className: "bg-mint" },
  { key: "packaging", label: "Packaging", emoji: "🛍️", className: "bg-sun" },
  { key: "shipping", label: "Shipping & fees", emoji: "🚚", className: "bg-card" },
  { key: "other", label: "Other", emoji: "📦", className: "bg-card" },
] as const;

export type PurchaseCategory = (typeof PURCHASE_CATEGORIES)[number]["key"];

const KEYWORDS: [PurchaseCategory, RegExp][] = [
  ["dyes", /\bdyes?\b|colorchem|colourchem|pigment/i],
  ["tools", /sewing|machine|singer|usha|juki|cutter|rotary|scissor|iron(ing)?\b|needle|stand\b|overlock|mat\b|tape measure/i],
  ["elastics", /elastic|fold.?over|\bstraps?\b|\bhooks?\b|\beyes?\b|\brings?\b|slider|\blace\b|\btrims?\b|piping/i],
  ["packaging", /\bbags?\b|pouch|box(es)?\b|packag|label|sticker|tissue/i],
  ["fabric", /fabric|lycra|spandex|cotton|modal|chikan|schiffli|chanderi|satin|mesh|jersey|\d+\s*[*x×]\s*\d+/i],
  ["shipping", /\bgta\b|gt charges|shipping|delivery|courier|freight|platform fee/i],
];

const MATERIAL_MAP: Record<string, PurchaseCategory> = {
  fabric: "fabric",
  elastic: "elastics",
  trim: "elastics",
  dye: "dyes",
  equipment: "tools",
};

type InvoiceLike = {
  vendor_name: string;
  notes: string | null;
  invoice_items?: { description: string }[] | null;
  materials?: { category: string; name?: string }[] | null;
};

export function purchaseCategories(inv: InvoiceLike): PurchaseCategory[] {
  const keys = PURCHASE_CATEGORIES.map((c) => c.key as string);
  const tags = [...(inv.notes ?? "").matchAll(/#([a-z]+)/gi)]
    .map((t) => (t[1] ?? "").toLowerCase())
    .filter((t) => keys.includes(t)) as PurchaseCategory[];
  if (tags.length > 0) return [...new Set(tags)];

  const found = new Set<PurchaseCategory>();
  for (const m of inv.materials ?? []) {
    const c = MATERIAL_MAP[m.category];
    if (c) found.add(c);
  }
  const text = [inv.vendor_name, ...(inv.invoice_items ?? []).map((i) => i.description), ...(inv.materials ?? []).map((m) => m.name ?? "")].join(" ");
  if (found.size === 0) {
    // First match wins, so "Fabric Rotary Cutter" is a tool and "Dye (1kg bag)" is a dye.
    const hit = KEYWORDS.find(([, re]) => re.test(text));
    if (hit) found.add(hit[0]);
  }
  return found.size > 0 ? [...found] : ["other"];
}

export function categoryInfo(key: PurchaseCategory) {
  return PURCHASE_CATEGORIES.find((c) => c.key === key) ?? PURCHASE_CATEGORIES[PURCHASE_CATEGORIES.length - 1]!;
}
