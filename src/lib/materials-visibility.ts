export type FabricInventoryView = "unused" | "in_design";

export function filterVisibleFabrics<T extends { category: string; in_design: boolean }>(
  materials: T[],
  view: FabricInventoryView,
) {
  return materials.filter(
    (material) =>
      material.category === "fabric" &&
      material.in_design === (view === "in_design"),
  );
}