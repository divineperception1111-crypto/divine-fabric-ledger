import { purchaseCategories } from "@/lib/invoice-category";

// Helpers for turning an invoice line into a material (used by the invoice page and the server).

// "Chanderi Fabric (2m)" -> "Chanderi Fabric"
export function lineMaterialName(description: string) {
  const cleaned = description.replace(/\s*\([^)]*\)\s*$/, "").trim();
  return cleaned || description.trim();
}

const norm = (s: string) =>
  lineMaterialName(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

// Finds the material already made from this line (same invoice, same name once sizes are dropped).
export function findLineMaterial<T extends { name: string }>(description: string, materials: T[]): T | null {
  const key = norm(description);
  if (!key) return null;
  return materials.find((m) => norm(m.name) === key) ?? null;
}

// Material category for a line, or null for delivery / platform fees (not a material).
export function guessMaterialCategory(description: string): string | null {
  const [cat] = purchaseCategories({ vendor_name: "", notes: null, invoice_items: [{ description }] });
  switch (cat) {
    case "fabric":
      return "fabric";
    case "elastics":
      return /elastic|fold.?over|\bstraps?\b/i.test(description) ? "elastic" : "trim";
    case "dyes":
      return "dye";
    case "tools":
      return "equipment";
    case "shipping":
      return null;
    default:
      return "other";
  }
}
