import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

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
    const { id, ...values } = data;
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
