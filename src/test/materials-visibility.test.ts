import { describe, expect, it } from "vitest";
import { filterVisibleFabrics } from "@/lib/materials-visibility";

describe("fabric inventory visibility", () => {
  const materials = [
    { id: "unused-fabric", category: "fabric", in_design: false },
    { id: "used-fabric", category: "fabric", in_design: true },
    { id: "dye", category: "dye", in_design: false },
    { id: "elastic", category: "elastic", in_design: false },
  ];

  it("shows only unused fabrics in the default inventory", () => {
    expect(filterVisibleFabrics(materials, "unused").map(({ id }) => id)).toEqual([
      "unused-fabric",
    ]);
  });

  it("keeps already-in-design fabrics separate so their status can be reversed", () => {
    expect(filterVisibleFabrics(materials, "in_design").map(({ id }) => id)).toEqual([
      "used-fabric",
    ]);
  });
});