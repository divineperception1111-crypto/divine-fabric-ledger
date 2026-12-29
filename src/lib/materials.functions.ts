import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { findLineMaterial, guessMaterialCategory, lineMaterialName } from "@/lib/line-material";
import { needsRepair, normalizeAmounts } from "@/lib/material-math";

const materialInput = z.object({
  id: z.string().uuid().nullable(),
  name: z.string().min(1),
  category: z.string().min(1),
  supplier: z.string().nullable(),
  invoice_id: z.string().uuid().nullable(),
  purchase_date: z.string().nullable(),
  color: z.string().nullable(),
  quantity: z.number().min(0),
  unit: z.string().min(1),
  width_cm: z.number().min(0).nullable(),
  length_m: z.number().min(0).nullable(),
  cost_per_m: z.number().min(0).nullable(),
  total_cost: z.number().min(0),
  image_path: z.string().nullable(),
  notes: z.string().nullable(),
  for_stash: z.boolean(),
});

export const listMaterials = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("materials")
      .select("*, invoices(invoice_number, vendor_name, invoice_date)")
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return data;
  });

export const saveMaterial = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => materialInput.parse(input))
  .handler(async ({ data, context }) => {
    const { id, ...raw } = data;
    // Quantity in metres is the length; fill a missing total or ₹/m from the other.
    const values = normalizeAmounts(raw);
    if (id) {
      const { error } = await context.supabase.from("materials").update(values).eq("id", id);
      if (error) throw new Error(error.message);
      return { id };
    }
    const { data: created, error } = await context.supabase
      .from("materials")
      .insert(values)
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return { id: created!.id };
  });

// One-off clean-up: fill the length and total of saved materials that are missing them.
export const repairMaterials = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: rows, error } = await context.supabase
      .from("materials")
      .select("id, quantity, unit, length_m, cost_per_m, total_cost");
    if (error) throw new Error(error.message);
    let fixed = 0;
    for (const m of rows ?? []) {
      if (!needsRepair(m)) continue;
      const v = normalizeAmounts({
        quantity: Number(m.quantity) || 0,
        unit: m.unit,
        length_m: m.length_m != null ? Number(m.length_m) : null,
        cost_per_m: m.cost_per_m != null ? Number(m.cost_per_m) : null,
        total_cost: Number(m.total_cost) || 0,
      });
      const { error: upErr } = await context.supabase
        .from("materials")
        .update({ length_m: v.length_m, cost_per_m: v.cost_per_m, total_cost: v.total_cost })
        .eq("id", m.id);
      if (upErr) throw new Error(upErr.message);
      fixed++;
    }
    return { fixed };
  });

export const deleteMaterial = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.from("materials").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const setStashStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: unknown) => z.object({ id: z.string().uuid(), pushed: z.boolean() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("materials")
      .update({
        stash_status: data.pushed ? "pushed" : "pending",
        stash_pushed_at: data.pushed ? new Date().toISOString() : null,
      })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const setMaterialDesignStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: unknown) => z.object({ id: z.string().uuid(), in_design: z.boolean() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("materials")
      .update({ in_design: data.in_design })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// Swap a material's photo (from the camera pop-up). Colour is only filled when it was empty.
export const setMaterialImage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        image_path: z.string().min(1).max(300),
        color: z.string().max(60).nullable(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const values: { image_path: string; color?: string } = { image_path: data.image_path };
    if (data.color) values.color = data.color;
    const { error } = await context.supabase.from("materials").update(values).eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// Turn one invoice line into a material (name, supplier, date and cost filled in).
// If that line already has a material, it is returned instead of making a second one.
export const addMaterialFromLine = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ item_id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    const { data: item, error } = await supabase
      .from("invoice_items")
      .select("*")
      .eq("id", data.item_id)
      .single();
    if (error || !item) throw new Error(error?.message ?? "Invoice line not found.");

    const { data: inv, error: invErr } = await supabase
      .from("invoices")
      .select("id, vendor_name, vendor_gstin, invoice_date, itc_eligible")
      .eq("id", item.invoice_id)
      .single();
    if (invErr || !inv) throw new Error(invErr?.message ?? "Invoice not found.");

    const { data: existing } = await supabase
      .from("materials")
      .select("id, name, category, image_path, color")
      .eq("invoice_id", inv.id);
    const already = findLineMaterial(item.description, existing ?? []);
    if (already) return { ...already, created: false };

    const category = guessMaterialCategory(item.description) ?? "other";
    // GST you claim back isn't a cost; without a GSTIN / claim, the full amount is.
    const claimItc = inv.itc_eligible && !!inv.vendor_gstin;
    const cost = Math.round(Number(claimItc ? item.taxable_amount : item.total) * 100) / 100;
    const qty = Number(item.quantity) || 0;
    const metres = /^(m|mtrs?|meters?|metres?)$/i.test((item.unit ?? "").trim());

    const { data: created, error: insErr } = await supabase
      .from("materials")
      .insert({
        name: lineMaterialName(item.description),
        category,
        supplier: inv.vendor_name,
        invoice_id: inv.id,
        purchase_date: inv.invoice_date,
        quantity: qty,
        unit: metres ? "m" : item.unit || "pcs",
        length_m: metres ? qty : null,
        cost_per_m: metres && qty > 0 ? Math.round((cost / qty) * 100) / 100 : null,
        total_cost: cost,
        for_stash: ["fabric", "elastic", "trim"].includes(category),
        notes: `Added from invoice line: ${item.description}`,
      })
      .select("id, name, category, image_path, color")
      .single();
    if (insErr || !created) throw new Error(insErr?.message ?? "Could not add the material.");
    return { ...created, created: true };
  });
