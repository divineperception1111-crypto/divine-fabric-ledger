import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const invoiceInput = z.object({
  vendor_name: z.string().min(1),
  vendor_gstin: z.string().nullable(),
  invoice_number: z.string().min(1),
  invoice_date: z.string().min(8),
  doc_type: z.string(),
  source: z.string().nullable(),
  order_ref: z.string().nullable(),
  place_of_supply: z.string().nullable(),
  taxable_amount: z.number().min(0),
  cgst: z.number().min(0),
  sgst: z.number().min(0),
  igst: z.number().min(0),
  other_charges: z.number().min(0),
  total: z.number().min(0),
  itc_eligible: z.boolean(),
  notes: z.string().nullable(),
  file_path: z.string().nullable(),
});

const itemInput = z.object({
  description: z.string().min(1),
  hsn: z.string().nullable(),
  quantity: z.number(),
  unit: z.string(),
  rate: z.number().min(0),
  taxable_amount: z.number().min(0),
  gst_rate: z.number().min(0),
  cgst: z.number().min(0),
  sgst: z.number().min(0),
  igst: z.number().min(0),
  total: z.number().min(0),
});

function saveErrorMessage(error: { code?: string; message: string }) {
  return error.code === "23505"
    ? "This invoice is already in the ledger. Open the existing entry instead of saving it again."
    : error.message;
}

export const saveInvoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: unknown) =>
      z
        .object({
          id: z.string().uuid().nullable(),
          invoice: invoiceInput,
          items: z.array(itemInput),
        })
        .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    const { id, invoice, items } = data;
    let invoiceId = id;
    if (invoiceId) {
      const { error } = await supabase.from("invoices").update(invoice).eq("id", invoiceId);
      if (error) throw new Error(saveErrorMessage(error));
    } else {
      const { data: created, error } = await supabase
        .from("invoices")
        .insert(invoice)
        .select("id")
        .single();
      if (error) throw new Error(saveErrorMessage(error));
      invoiceId = created!.id;
    }
    if (id) {
      const { error } = await supabase.from("invoice_items").delete().eq("invoice_id", invoiceId);
      if (error) throw new Error(error.message);
    }
    if (items.length > 0) {
      const { error } = await supabase
        .from("invoice_items")
        .insert(items.map((it) => ({ ...it, invoice_id: invoiceId })));
      if (error) throw new Error(error.message);
    }
    return { id: invoiceId };
  });

export const listInvoices = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
           .from("invoices")
      .select("*, invoice_items(description), materials(category, name)")
      .order("invoice_date", { ascending: false });
    if (error) throw new Error(error.message);
    return data;
  });

export const getInvoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: invoice, error } = await context.supabase
      .from("invoices")
      .select("*, invoice_items(*), materials(id, name, category, image_path, color)")
      .eq("id", data.id)
      .single();
    if (error) throw new Error(error.message);
    return invoice;
  });

export const setInvoiceItc = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: unknown) => z.object({ id: z.string().uuid(), itc_eligible: z.boolean() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("invoices")
      .update({ itc_eligible: data.itc_eligible })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const deleteInvoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.from("invoices").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export type GstMonthRow = {
  month: string;
  invoice_count: number;
  taxable_amount: number;
  cgst: number;
  sgst: number;
  igst: number;
  other_charges: number;
  total: number;
};

export const getGstMonthly = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("invoices")
      .select(
        "id, invoice_date, place_of_supply, taxable_amount, cgst, sgst, igst, other_charges, total, itc_eligible, vendor_name, vendor_gstin, invoice_number, invoice_items(hsn, taxable_amount, cgst, sgst, igst, total)",
      )
      .eq("itc_eligible", true)
      .order("invoice_date", { ascending: false });
    if (error) throw new Error(error.message);

    const months = new Map<string, GstMonthRow>();
    for (const inv of data) {
      const month = inv.invoice_date.slice(0, 7);
      const row =
        months.get(month) ??
        { month, invoice_count: 0, taxable_amount: 0, cgst: 0, sgst: 0, igst: 0, other_charges: 0, total: 0 };
      row.invoice_count += 1;
      row.taxable_amount += Number(inv.taxable_amount);
      row.cgst += Number(inv.cgst);
      row.sgst += Number(inv.sgst);
      row.igst += Number(inv.igst);
      row.other_charges += Number(inv.other_charges);
      row.total += Number(inv.total);
      months.set(month, row);
    }
    const monthly = [...months.values()].sort((a, b) => b.month.localeCompare(a.month));

    // HSN-wise summary across the whole returned set, grouped per month.
    const hsnMonths = new Map<string, Map<string, { hsn: string; taxable: number; cgst: number; sgst: number; igst: number; total: number }>>();
    for (const inv of data) {
      const month = inv.invoice_date.slice(0, 7);
      const byHsn = hsnMonths.get(month) ?? new Map();
      for (const item of inv.invoice_items ?? []) {
        const hsn = item.hsn || "—";
        const cur = byHsn.get(hsn) ?? { hsn, taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 };
        cur.taxable += Number(item.taxable_amount);
        cur.cgst += Number(item.cgst);
        cur.sgst += Number(item.sgst);
        cur.igst += Number(item.igst);
        cur.total += Number(item.total);
        byHsn.set(hsn, cur);
      }
      hsnMonths.set(month, byHsn);
    }
    const hsnSummary = [...hsnMonths.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([month, byHsn]) => ({
        month,
        rows: [...byHsn.values()].sort((a, b) => b.total - a.total),
      }));

    return { monthly, hsnSummary, invoiceRows: data };
  });
