import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, createFileRoute, useMatches } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { getInvoice, listInvoices, saveInvoice } from "@/lib/invoices.functions";
import { parseInvoiceFile } from "@/lib/parse-invoice.functions";
import { findDuplicateInvoice } from "@/lib/invoice-identity";
import { Field, PageTitle, PopButton, PopCard, PopInput, PopSelect, PopTextarea } from "@/components/pop";
import { dateLabel, inr } from "@/lib/format";
import { PURCHASE_CATEGORIES, categoryInfo, purchaseCategories } from "@/lib/invoice-category";

export const Route = createFileRoute("/_authenticated/invoices")({
  validateSearch: z.object({ edit: z.string().uuid().optional() }),
  head: () => ({
    meta: [
      { title: "Invoices — Divine Perception 11:11" },
      { description: "All purchase invoices, receipts and order summaries with AI data extraction." },
      { property: "og:title", content: "Invoices — Divine Perception 11:11" },
      { property: "og:description", content: "Every purchase, one place." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: InvoicesPage,
});

type ItemDraft = {
  description: string;
  hsn: string;
  quantity: string;
  unit: string;
  rate: string;
  taxable_amount: string;
  gst_rate: string;
  cgst: string;
  sgst: string;
  igst: string;
  total: string;
};

type InvoiceDraft = {
  id: string | null;
  vendor_name: string;
  vendor_gstin: string;
  invoice_number: string;
  invoice_date: string;
  doc_type: string;
  order_ref: string;
  place_of_supply: string;
  taxable_amount: string;
  cgst: string;
  sgst: string;
  igst: string;
  other_charges: string;
  total: string;
  itc_eligible: boolean;
  notes: string;
  file_path: string;
  items: ItemDraft[];
};

const emptyItem: ItemDraft = {
  description: "",
  hsn: "",
  quantity: "1",
  unit: "pcs",
  rate: "",
  taxable_amount: "",
  gst_rate: "",
  cgst: "",
  sgst: "",
  igst: "",
  total: "",
};

const blankInvoice = (): InvoiceDraft => ({
  id: null,
  vendor_name: "",
  vendor_gstin: "",
  invoice_number: "",
  invoice_date: new Date().toISOString().slice(0, 10),
  doc_type: "tax_invoice",
  order_ref: "",
  place_of_supply: "Uttar Pradesh",
  taxable_amount: "",
  cgst: "",
  sgst: "",
  igst: "",
  other_charges: "",
  total: "",
  itc_eligible: true,
  notes: "",
  file_path: "",
  items: [],
});

const n = (s: string) => (s.trim() === "" ? 0 : Number(s) || 0);
const nn = (s: string) => (s.trim() === "" ? null : Number(s) || null);

function InvoicesPage() {
  const matches = useMatches();

  const listInvoicesFn = useServerFn(listInvoices);
  const saveFn = useServerFn(saveInvoice);
  const parseFn = useServerFn(parseInvoiceFile);
  const getInvoiceFn = useServerFn(getInvoice);
  const queryClient = useQueryClient();
  const navigate = Route.useNavigate();
  const { edit: editId } = Route.useSearch();
  const fileRef = useRef<HTMLInputElement>(null);

  const { data: invoices } = useQuery({ queryKey: ["invoices"], queryFn: listInvoicesFn });
  const invoiceForEdit = useQuery({
    queryKey: ["invoice", editId],
    queryFn: () => getInvoiceFn({ data: { id: editId! } }),
    enabled: Boolean(editId),
  });

  const [draft, setDraft] = useState<InvoiceDraft | null>(null);
  const [loadedEditId, setLoadedEditId] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<{
    id: string;
    vendor_name: string;
    invoice_number: string;
  } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [monthFilter, setMonthFilter] = useState("all");
    const [categoryFilter, setCategoryFilter] = useState("all");
  const [saving, setSaving] = useState(false);

  const months = useMemo(() => {
    const set = new Set((invoices ?? []).map((i) => i.invoice_date.slice(0, 7)));
    return ["all", ...[...set].sort().reverse()];
  }, [invoices]);

  const filtered = (invoices ?? []).filter(
    (i) =>
      (monthFilter === "all" || i.invoice_date.startsWith(monthFilter)) &&
      (categoryFilter === "all" || (purchaseCategories(i) as string[]).includes(categoryFilter)),
  );

  useEffect(() => {
    const invoice = invoiceForEdit.data;
    if (!editId || loadedEditId === editId || !invoice) return;
    setDraft({
      id: invoice.id,
      vendor_name: invoice.vendor_name,
      vendor_gstin: invoice.vendor_gstin ?? "",
      invoice_number: invoice.invoice_number,
      invoice_date: invoice.invoice_date,
      doc_type: invoice.doc_type,
      order_ref: invoice.order_ref ?? "",
      place_of_supply: invoice.place_of_supply ?? "",
      taxable_amount: String(invoice.taxable_amount ?? ""),
      cgst: String(invoice.cgst ?? ""),
      sgst: String(invoice.sgst ?? ""),
      igst: String(invoice.igst ?? ""),
      other_charges: String(invoice.other_charges ?? ""),
      total: String(invoice.total ?? ""),
      itc_eligible: invoice.itc_eligible,
      notes: invoice.notes ?? "",
      file_path: invoice.file_path ?? "",
      items: (invoice.invoice_items ?? []).map((item) => ({
        description: item.description,
        hsn: item.hsn ?? "",
        quantity: String(item.quantity ?? "1"),
        unit: item.unit ?? "pcs",
        rate: String(item.rate ?? ""),
        taxable_amount: String(item.taxable_amount ?? ""),
        gst_rate: String(item.gst_rate ?? ""),
        cgst: String(item.cgst ?? ""),
        sgst: String(item.sgst ?? ""),
        igst: String(item.igst ?? ""),
        total: String(item.total ?? ""),
      })),
    });
    setLoadedEditId(editId);
    setError(null);
  }, [editId, invoiceForEdit.data, loadedEditId]);

  function clearEditSearch() {
    setLoadedEditId(null);
    if (editId) {
      void navigate({
        search: (previous) => ({ ...previous, edit: undefined }),
        replace: true,
      });
    }
  }

  function startNewInvoice() {
    setDuplicate(null);
    setDraft(blankInvoice());
    clearEditSearch();
  }

  function closeDraft() {
    setDraft(null);
    setDuplicate(null);
    clearEditSearch();
  }

  async function handleFile(file: File) {
    setError(null);
    setDuplicate(null);
    setStatus("Reading your document…");
    const path = `uploads/${Date.now()}-${file.name.replace(/[^\w.-]+/g, "_")}`;
    let uploaded = false;
    const upload = async () => {
      const { error: uploadError } = await supabase.storage.from("invoice-docs").upload(path, file, {
        contentType: file.type || "application/pdf",
        upsert: false,
      });
      if (uploadError) throw new Error(uploadError.message);
      uploaded = true;
    };
    try {
      if (!file.type.startsWith("image/") && file.type !== "application/pdf") {
        await upload();
        setStatus("Saved the file. Auto-read works on PDFs and photos — fill in the details below.");
        setDraft({ ...blankInvoice(), file_path: path, invoice_number: file.name });
        return;
      }

      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
        reader.onerror = () => reject(new Error("Could not read the file"));
        reader.readAsDataURL(file);
      });
      setStatus("AI is reading the invoice… ✨");
      const parsed = await parseFn({ data: { fileName: file.name, mimeType: file.type || "application/pdf", base64 } });
      const candidate = {
        vendor_name: parsed.vendor_name ?? "",
        vendor_gstin: parsed.vendor_gstin ?? null,
        invoice_number: parsed.invoice_number ?? "",
      };
            const existing = candidate.vendor_name && candidate.invoice_number
        ? findDuplicateInvoice(
            candidate,
            (invoices ?? []).map((i) => ({
              id: i.id,
              vendor_name: i.vendor_name ?? "",
              vendor_gstin: i.vendor_gstin ?? null,
              invoice_number: i.invoice_number ?? "",
            })),
          )
        : undefined;

      if (existing) {
        setDuplicate({
          id: existing.id,
          vendor_name: existing.vendor_name,
          invoice_number: existing.invoice_number,
        });
        setStatus(null);
        return;
      }

      await upload();
      const t = parsed.totals ?? {};
      setDraft({
        ...blankInvoice(),
        file_path: path,
        vendor_name: parsed.vendor_name ?? "",
        vendor_gstin: parsed.vendor_gstin ?? "",
        invoice_number: parsed.invoice_number ?? "",
        invoice_date: parsed.invoice_date ?? new Date().toISOString().slice(0, 10),
        doc_type: parsed.doc_type ?? "tax_invoice",
        order_ref: parsed.order_ref ?? "",
        place_of_supply: parsed.place_of_supply ?? "",
        taxable_amount: t.taxable_amount != null ? String(t.taxable_amount) : "",
        cgst: t.cgst != null ? String(t.cgst) : "",
        sgst: t.sgst != null ? String(t.sgst) : "",
        igst: t.igst != null ? String(t.igst) : "",
        other_charges: t.other_charges != null ? String(t.other_charges) : "",
        total: t.total != null ? String(t.total) : "",
        notes: parsed.notes ?? "",
        items: (parsed.items ?? []).map((it) => ({
          description: it.description ?? "",
          hsn: it.hsn ?? "",
          quantity: it.quantity != null ? String(it.quantity) : "1",
          unit: it.unit ?? "pcs",
          rate: it.rate != null ? String(it.rate) : "",
          taxable_amount: it.taxable_amount != null ? String(it.taxable_amount) : "",
          gst_rate: it.gst_rate != null ? String(it.gst_rate) : "",
          cgst: it.cgst != null ? String(it.cgst) : "",
          sgst: it.sgst != null ? String(it.sgst) : "",
          igst: it.igst != null ? String(it.igst) : "",
          total: it.total != null ? String(it.total) : "",
        })),
      });
      setStatus("Read it! Check the details below, then save. 💗");
    } catch (e) {
      try {
        if (!uploaded) await upload();
        setDraft({ ...blankInvoice(), file_path: path });
        setStatus("The document is saved. The reader couldn't fill the details, so complete them below.");
        setError(null);
      } catch (uploadError) {
        setStatus(null);
        setError(uploadError instanceof Error ? uploadError.message : e instanceof Error ? e.message : "Something went wrong reading the file.");
      }
    }
  }

  async function save() {
    if (!draft) return;
    const duplicateInvoice = findDuplicateInvoice(
      {
        id: draft.id,
        vendor_name: draft.vendor_name,
        vendor_gstin: draft.vendor_gstin || null,
        invoice_number: draft.invoice_number,
      },
      invoices ?? [],
    );
    if (duplicateInvoice) {
      setError(`This invoice is already saved as ${duplicateInvoice.vendor_name} · ${duplicateInvoice.invoice_number}.`);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const saved = await saveFn({
        data: {
          id: draft.id,
          invoice: {
            vendor_name: draft.vendor_name,
            vendor_gstin: draft.vendor_gstin || null,
            invoice_number: draft.invoice_number,
            invoice_date: draft.invoice_date,
            doc_type: draft.doc_type,
            source: "manual",
            order_ref: draft.order_ref || null,
            place_of_supply: draft.place_of_supply || null,
            taxable_amount: n(draft.taxable_amount),
            cgst: n(draft.cgst),
            sgst: n(draft.sgst),
            igst: n(draft.igst),
            other_charges: n(draft.other_charges),
            total: n(draft.total),
            itc_eligible: draft.itc_eligible,
            notes: draft.notes || null,
            file_path: draft.file_path || null,
          },
          items: draft.items
            .filter((it) => it.description.trim() !== "")
            .map((it) => ({
              description: it.description,
              hsn: it.hsn || null,
              quantity: n(it.quantity) || 1,
              unit: it.unit || "pcs",
              rate: n(it.rate),
              taxable_amount: n(it.taxable_amount),
              gst_rate: n(it.gst_rate),
              cgst: n(it.cgst),
              sgst: n(it.sgst),
              igst: n(it.igst),
              total: n(it.total),
            })),
        },
      });
      await queryClient.invalidateQueries({ queryKey: ["invoices"] });
      await queryClient.invalidateQueries({ queryKey: ["invoice", saved.id] });
      await queryClient.invalidateQueries({ queryKey: ["gst"] });
      setDraft(null);
      setDuplicate(null);
      clearEditSearch();
      setStatus("Saved to the ledger ✅");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  }

  function set(path: string, value: string) {
    setDraft((d) => (d ? { ...d, [path]: value } : d));
  }

  // The detail page is a child route; when it matches, render only it.
  const isDetail = matches.some((m) => m.routeId === "/_authenticated/invoices/$id");
  if (isDetail) return <Outlet />;

  return (
    <main className="mx-auto max-w-6xl p-4 md:p-8">
      <PageTitle
        title="Invoices & purchases"
        subtitle="Every bill, receipt and order — with the numbers pulled out automatically."
        action={
          <div className="flex gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="application/pdf,image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFile(f);
                e.target.value = "";
              }}
            />
            <PopButton variant="sky" onClick={() => fileRef.current?.click()}>
              📄 Upload &amp; auto-read
            </PopButton>
            <PopButton variant="mint" onClick={startNewInvoice}>
              ＋ Add manually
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
        <p className="mb-4 rounded-xl border-[3px] border-foreground bg-destructive px-4 py-2 font-display font-bold text-destructive-foreground shadow-pop-sm">
          {error}
        </p>
      )}
      {duplicate && (
        <p className="mb-4 rounded-xl border-[3px] border-foreground bg-sun px-4 py-2 font-display font-bold shadow-pop-sm">
          This invoice is already in your ledger as {duplicate.vendor_name} · {duplicate.invoice_number}.{" "}
          <Link to="/invoices/$id" params={{ id: duplicate.id }} className="underline">
            Open the existing invoice
          </Link>
        </p>
      )}

      {draft && (
        <PopCard className="mb-6 p-5">
          <h2 className="mb-4 font-display text-xl font-extrabold">
            {draft.id ? "Edit invoice" : "New invoice"}
          </h2>
          <div className="grid gap-3 md:grid-cols-3">
            <Field label="Vendor / seller">
              <PopInput value={draft.vendor_name} onChange={(e) => set("vendor_name", e.target.value)} />
            </Field>
            <Field label="Vendor GSTIN">
              <PopInput value={draft.vendor_gstin} onChange={(e) => set("vendor_gstin", e.target.value)} />
            </Field>
            <Field label="Invoice number">
              <PopInput value={draft.invoice_number} onChange={(e) => set("invoice_number", e.target.value)} />
            </Field>
            <Field label="Date">
              <PopInput type="date" value={draft.invoice_date} onChange={(e) => set("invoice_date", e.target.value)} />
            </Field>
            <Field label="Document type">
              <PopSelect value={draft.doc_type} onChange={(e) => set("doc_type", e.target.value)}>
                <option value="tax_invoice">Tax invoice</option>
                <option value="bill_of_supply">Bill of supply</option>
                <option value="proforma">Proforma</option>
                <option value="receipt">Receipt</option>
                <option value="order_summary">Order summary</option>
              </PopSelect>
            </Field>
            <Field label="Order reference">
              <PopInput value={draft.order_ref} onChange={(e) => set("order_ref", e.target.value)} />
            </Field>
            <Field label="Place of supply">
              <PopInput value={draft.place_of_supply} onChange={(e) => set("place_of_supply", e.target.value)} />
            </Field>
            <Field label="Taxable amount ₹">
              <PopInput type="number" value={draft.taxable_amount} onChange={(e) => set("taxable_amount", e.target.value)} />
            </Field>
            <Field label="CGST ₹">
              <PopInput type="number" value={draft.cgst} onChange={(e) => set("cgst", e.target.value)} />
            </Field>
            <Field label="SGST ₹">
              <PopInput type="number" value={draft.sgst} onChange={(e) => set("sgst", e.target.value)} />
            </Field>
            <Field label="IGST ₹">
              <PopInput type="number" value={draft.igst} onChange={(e) => set("igst", e.target.value)} />
            </Field>
            <Field label="Other charges ₹ (delivery, round off)">
              <PopInput type="number" value={draft.other_charges} onChange={(e) => set("other_charges", e.target.value)} />
            </Field>
            <Field label="Grand total ₹">
              <PopInput type="number" value={draft.total} onChange={(e) => set("total", e.target.value)} />
            </Field>
          </div>

          <div className="mt-4 grid gap-3">
            <div className="grid gap-3 md:grid-cols-3">
              <Field label="Notes">
                <PopTextarea rows={2} value={draft.notes} onChange={(e) => set("notes", e.target.value)} />
              </Field>
              <div className="flex items-end">
                <label className="flex items-center gap-2 rounded-xl border-[3px] border-foreground bg-lav px-3 py-2 font-display text-sm font-bold shadow-pop-sm">
                  <input
                    type="checkbox"
                    checked={draft.itc_eligible}
                    onChange={(e) => setDraft((d) => (d ? { ...d, itc_eligible: e.target.checked } : d))}
                    className="size-4"
                  />
                  Count in GST reports
                </label>
              </div>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="font-display text-lg font-extrabold">Line items</h3>
                <PopButton variant="lav" onClick={() => setDraft((d) => (d ? { ...d, items: [...d.items, { ...emptyItem }] } : d))}>
                  ＋ Add item
                </PopButton>
              </div>
              {draft.items.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="uppercase tracking-wide text-muted-foreground">
                        <th className="pb-1 pr-2">Description</th>
                        <th className="pb-1 pr-2">HSN</th>
                        <th className="pb-1 pr-2">Qty</th>
                        <th className="pb-1 pr-2">Unit</th>
                        <th className="pb-1 pr-2">Rate</th>
                        <th className="pb-1 pr-2">Taxable</th>
                        <th className="pb-1 pr-2">GST %</th>
                        <th className="pb-1 pr-2">CGST</th>
                        <th className="pb-1 pr-2">SGST</th>
                        <th className="pb-1 pr-2">IGST</th>
                        <th className="pb-1 pr-2">Total</th>
                        <th className="pb-1" />
                      </tr>
                    </thead>
                    <tbody>
                      {draft.items.map((it, idx) => (
                        <tr key={idx}>
                          {(
                            [
                              "description",
                              "hsn",
                              "quantity",
                              "unit",
                              "rate",
                              "taxable_amount",
                              "gst_rate",
                              "cgst",
                              "sgst",
                              "igst",
                              "total",
                            ] as const
                          ).map((k) => (
                            <td key={k} className="py-1 pr-2">
                              <PopInput
                                type={k === "description" || k === "unit" || k === "hsn" ? "text" : "number"}
                                value={it[k]}
                                onChange={(e) =>
                                  setDraft((d) => {
                                    if (!d) return d;
                                    const items = [...d.items];
                                    items[idx] = { ...items[idx], [k]: e.target.value } as ItemDraft;
                                    return { ...d, items };
                                  })
                                }
                                className="min-w-16 px-2 py-1 text-xs"
                              />
                            </td>
                          ))}
                          <td className="py-1">
                            <button
                              onClick={() =>
                                setDraft((d) =>
                                  d ? { ...d, items: d.items.filter((_, i) => i !== idx) } : d,
                                )
                              }
                              className="rounded-lg border-2 border-foreground bg-destructive px-2 py-1 font-bold text-destructive-foreground"
                            >
                              ✕
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 flex gap-2">
            <PopButton onClick={save} disabled={saving || draft.vendor_name.trim() === "" || draft.invoice_number.trim() === ""}>
              {saving ? "Saving…" : "Save to ledger"}
            </PopButton>
            <PopButton variant="ghost" onClick={closeDraft}>
              Cancel
            </PopButton>
          </div>
        </PopCard>
      )}

      <div className="mb-3 flex items-center gap-3">
        <span className="font-display text-sm font-bold">Month:</span>
        <PopSelect
          value={monthFilter}
          onChange={(e) => setMonthFilter(e.target.value)}
          className="w-auto"
        >
          {months.map((m) => (
            <option key={m} value={m}>
              {m === "all" ? "All months" : m}
            </option>
          ))}
        </PopSelect>
      </div>

      <div className="mb-3 flex flex-wrap gap-2">
        {[{ key: "all", label: "All", emoji: "✨" }, ...PURCHASE_CATEGORIES].map((c) => (
          <button
            key={c.key}
            onClick={() => setCategoryFilter(c.key)}
            className={`rounded-full border-[3px] border-foreground px-3 py-1 text-xs font-extrabold shadow-pop-sm press ${
              categoryFilter === c.key ? "bg-primary text-primary-foreground" : "bg-card"
            }`}
          >
            {c.emoji} {c.label}
          </button>
        ))}
      </div>
      
      <PopCard className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-secondary">
              <tr className="text-xs uppercase tracking-wide">
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Vendor</th>
                                <th className="px-4 py-3">For</th>
                <th className="px-4 py-3">Number</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3 text-right">Taxable</th>
                <th className="px-4 py-3 text-right">CGST</th>
                <th className="px-4 py-3 text-right">SGST</th>
                <th className="px-4 py-3 text-right">IGST</th>
                <th className="px-4 py-3 text-right">Total</th>
                <th className="px-4 py-3">Doc</th>
                <th className="px-4 py-3">Edit</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((inv) => (
                <tr key={inv.id} className="border-t-2 border-dashed border-foreground/25 hover:bg-sun/30">
                  <td className="px-4 py-2.5 font-bold whitespace-nowrap">{dateLabel(inv.invoice_date)}</td>
                  <td className="px-4 py-2.5">
                    <Link to="/invoices/$id" params={{ id: inv.id }} className="font-semibold hover:text-primary">
                      {inv.vendor_name}
                      {!inv.itc_eligible && (
                        <span className="ml-1 text-xs font-extrabold text-destructive">· personal</span>
                      )}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {purchaseCategories(inv).map((c) => {
                        const info = categoryInfo(c);
                        return (
                          <span
                            key={c}
                            className={`whitespace-nowrap rounded-full border-2 border-foreground px-2 py-0.5 text-[11px] font-extrabold ${info.className}`}
                          >
                            {info.emoji} {info.label}
                          </span>
                        );
                      })}
                    </div>
                  </td>
                  
                  <td className="px-4 py-2.5 font-mono text-xs">{inv.invoice_number}</td>
                  <td className="px-4 py-2.5 text-xs font-bold uppercase">{inv.doc_type.replace(/_/g, " ")}</td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">{inr(inv.taxable_amount, 0)}</td>
                  <td className="px-4 py-2.5 text-right">{inv.cgst ? inr(inv.cgst, 0) : "—"}</td>
                  <td className="px-4 py-2.5 text-right">{inv.sgst ? inr(inv.sgst, 0) : "—"}</td>
                  <td className="px-4 py-2.5 text-right">{inv.igst ? inr(inv.igst, 0) : "—"}</td>
                  <td className="px-4 py-2.5 text-right font-extrabold whitespace-nowrap">{inr(inv.total, 0)}</td>
                  <td className="px-4 py-2.5">{inv.file_path ? "📎" : "—"}</td>
                  <td className="px-4 py-2.5">
                    <Link
                      to="/invoices"
                      search={{ edit: inv.id }}
                      className="rounded-lg border-2 border-foreground bg-sun px-2 py-1 text-xs font-bold shadow-pop-sm press"
                    >
                      ✏️ Edit
                    </Link>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={12} className="px-4 py-6 text-center font-semibold text-muted-foreground">
                    No invoices here yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </PopCard>
      <p className="mt-3 text-xs font-bold text-muted-foreground">
        Click a vendor to open the full invoice, GST breakdown and the original document.
      </p>
    </main>
  );
}
