import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { deleteInvoice, getInvoice, setInvoiceItc } from "@/lib/invoices.functions";
import { Chip, Field, PageTitle, PopButton, PopCard } from "@/components/pop";
import { dateLabel, DOC_TYPE_LABEL, inr } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/invoices/$id")({
  head: () => ({
    meta: [
      {
        title: "Invoice detail — Divine Perception 11:11",
        description: "Full invoice breakdown with GST and the original document.",
        property: [
          { property: "og:title", content: "Invoice detail — Divine Perception 11:11" },
          { property: "og:description", content: "Full invoice breakdown." },
          { property: "og:type", content: "website" },
        ],
        name: [{ name: "twitter:card", content: "summary_large_image" }],
      },
    ],
  }),
  component: InvoiceDetail,
});

function InvoiceDetail() {
  const { id } = Route.useParams();
  const getFn = useServerFn(getInvoice);
  const itcFn = useServerFn(setInvoiceItc);
  const deleteFn = useServerFn(deleteInvoice);
  const queryClient = useQueryClient();
  const router = useRouter();
  const [docUrl, setDocUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data: invoice } = useQuery({
    queryKey: ["invoice", id],
    queryFn: () => getFn({ data: { id } }),
  });

  useEffect(() => {
    if (!invoice?.file_path) return;
    let active = true;
    supabase.storage
      .from("invoice-docs")
      .createSignedUrl(invoice.file_path, 3600)
      .then(({ data }) => {
        if (active && data) setDocUrl(data.signedUrl);
      });
    return () => {
      active = false;
    };
  }, [invoice?.file_path]);

  if (!invoice) {
    return (
      <main className="mx-auto max-w-4xl p-8">
        <p className="font-display font-bold">Loading invoice…</p>
      </main>
    );
  }

  const items = invoice.invoice_items ?? [];
  const isImage = (invoice.file_path ?? "").match(/\.(png|jpe?g|webp)$/i);

  async function toggleItc() {
    await itcFn({ data: { id, itc_eligible: !invoice!.itc_eligible } });
    await queryClient.invalidateQueries({ queryKey: ["invoice", id] });
    await queryClient.invalidateQueries({ queryKey: ["gst"] });
    router.invalidate();
  }

  async function remove() {
    if (!confirm("Delete this invoice and its line items for good?")) return;
    try {
      await deleteFn({ data: { id } });
      await queryClient.invalidateQueries({ queryKey: ["invoices"] });
      await queryClient.invalidateQueries({ queryKey: ["gst"] });
      router.navigate({ to: "/invoices" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete.");
    }
  }

  return (
    <main className="mx-auto max-w-4xl p-4 md:p-8">
      <Link to="/invoices" className="mb-4 inline-block font-display text-sm font-bold hover:text-primary">
        ← All invoices
      </Link>
      <PageTitle
        title={invoice.vendor_name}
        subtitle={`${DOC_TYPE_LABEL[invoice.doc_type] ?? invoice.doc_type} · ${dateLabel(invoice.invoice_date)}`}
        action={
          <div className="flex gap-2">
            <PopButton variant="lav" onClick={toggleItc}>
              {invoice.itc_eligible ? "✅ In GST reports" : "🚫 Excluded (personal)"}
            </PopButton>
            <PopButton variant="danger" onClick={remove}>
              Delete
            </PopButton>
          </div>
        }
      />
      {error && (
        <p className="mb-4 rounded-xl border-[3px] border-foreground bg-destructive px-4 py-2 font-bold text-destructive-foreground">
          {error}
        </p>
      )}

      <div className="grid gap-6 md:grid-cols-3">
        <PopCard className="p-5 md:col-span-2">
          <div className="mb-4 flex flex-wrap gap-2 text-sm font-bold">
            <Chip className="bg-secondary">№ {invoice.invoice_number}</Chip>
            {invoice.order_ref && <Chip className="bg-sky">Order {invoice.order_ref}</Chip>}
            {invoice.vendor_gstin && <Chip className="bg-mint">GSTIN {invoice.vendor_gstin}</Chip>}
            {invoice.place_of_supply && <Chip className="bg-sun">Supply: {invoice.place_of_supply}</Chip>}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="pb-2 pr-3">Item</th>
                  <th className="pb-2 pr-3">HSN</th>
                  <th className="pb-2 pr-3">Qty</th>
                  <th className="pb-2 pr-3 text-right">Taxable</th>
                  <th className="pb-2 pr-3 text-right">GST</th>
                  <th className="pb-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it) => (
                  <tr key={it.id} className="border-t-2 border-dashed border-foreground/25">
                    <td className="py-2 pr-3 font-semibold">{it.description}</td>
                    <td className="py-2 pr-3 font-mono text-xs">{it.hsn ?? "—"}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {it.quantity} {it.unit}
                    </td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap">{inr(it.taxable_amount)}</td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap">
                      {it.gst_rate ? `${it.gst_rate}% · ${inr(it.cgst + it.sgst + it.igst)}` : "—"}
                    </td>
                    <td className="py-2 text-right font-extrabold whitespace-nowrap">{inr(it.total)}</td>
                  </tr>
                ))}
                {items.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-4 text-center font-semibold text-muted-foreground">
                      No line items recorded.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="mt-5 rounded-2xl border-[3px] border-foreground bg-secondary p-4 text-sm font-bold">
            <div className="grid gap-1">
              <div className="flex justify-between">
                <span>Taxable amount</span>
                <span>{inr(invoice.taxable_amount)}</span>
              </div>
              <div className="flex justify-between">
                <span>CGST</span>
                <span>{inr(invoice.cgst)}</span>
              </div>
              <div className="flex justify-between">
                <span>SGST</span>
                <span>{inr(invoice.sgst)}</span>
              </div>
              <div className="flex justify-between">
                <span>IGST</span>
                <span>{inr(invoice.igst)}</span>
              </div>
              {invoice.other_charges > 0 && (
                <div className="flex justify-between">
                  <span>Other charges (delivery / round off)</span>
                  <span>{inr(invoice.other_charges)}</span>
                </div>
              )}
              <div className="mt-1 flex justify-between border-t-[3px] border-foreground pt-2 font-display text-lg font-extrabold">
                <span>Total</span>
                <span>{inr(invoice.total, 0)}</span>
              </div>
            </div>
          </div>
          {invoice.notes && (
            <p className="mt-4 rounded-xl border-[3px] border-foreground bg-sun/60 px-3 py-2 text-sm font-semibold">
              📝 {invoice.notes}
            </p>
          )}
        </PopCard>

        <div className="grid gap-6">
          {invoice.file_path && (
            <PopCard className="p-5">
              <h2 className="mb-3 font-display text-lg font-extrabold">Original document</h2>
              {docUrl && isImage && (
                <img
                  src={docUrl}
                  alt="Invoice document"
                  className="mb-3 w-full rounded-xl border-[3px] border-foreground"
                />
              )}
              <div className="grid gap-2">
                {docUrl && (
                  <a
                    href={docUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-xl border-[3px] border-foreground bg-sky px-4 py-2 text-center font-display text-sm font-bold shadow-pop-sm press"
                  >
                    🔍 View / open
                  </a>
                )}
                {docUrl && (
                  <a
                    href={`${docUrl}&download=true`}
                    className="rounded-xl border-[3px] border-foreground bg-mint px-4 py-2 text-center font-display text-sm font-bold shadow-pop-sm press"
                  >
                    ⬇️ Download
                  </a>
                )}
              </div>
            </PopCard>
          )}
          <PopCard className="bg-secondary p-5">
            <h2 className="font-display text-lg font-extrabold">Good to know</h2>
            <p className="mt-2 text-sm font-semibold">
              CGST + SGST appear when the seller is inside Uttar Pradesh; IGST when it comes from
              another state. Toggle "In GST reports" off for anything personal so it never lands in
              your monthly filing.
            </p>
          </PopCard>
        </div>
      </div>
    </main>
  );
}
