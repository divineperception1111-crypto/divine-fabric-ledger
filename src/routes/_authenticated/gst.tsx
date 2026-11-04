import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { getGstMonthly } from "@/lib/invoices.functions";
import { Field, PageTitle, PopButton, PopCard, PopSelect } from "@/components/pop";
import { dateLabel, inr, monthLabel } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/gst")({
  head: () => ({
    meta: [
      {
        title: "Monthly GST — Divine Perception 11:11",
        description: "Month-wise GST breakdown with HSN summary, vendor GSTINs and CSV export.",
        property: [
          { property: "og:title", content: "Monthly GST — Divine Perception 11:11" },
          { property: "og:description", content: "Month-wise GST ready for filing." },
          { property: "og:type", content: "website" },
        ],
        name: [{ name: "twitter:card", content: "summary_large_image" }],
      },
    ],
  }),
  component: GstPage,
});

function GstPage() {
  const gstFn = useServerFn(getGstMonthly);
  const { data } = useQuery({ queryKey: ["gst"], queryFn: gstFn });
  const [month, setMonth] = useState<string>("");

  const monthly = data?.monthly ?? [];
  const selected = month || monthly[0]?.month || "";
  const hsnRows = data?.hsnSummary.find((h) => h.month === selected)?.rows ?? [];
  const invoiceRows = (data?.invoiceRows ?? []).filter((i) => i.invoice_date.startsWith(selected));

  const csvHref = useMemo(() => {
    if (!selected) return "";
    const header = "Invoice date,Vendor,Vendor GSTIN,Invoice number,Place of supply,Taxable,CGST,SGST,IGST,Other charges,Total";
    const lines = invoiceRows.map((i) =>
      [
        i.invoice_date,
        JSON.stringify(i.vendor_name),
        i.vendor_gstin ?? "",
        i.invoice_number,
        i.place_of_supply ?? "",
        i.taxable_amount,
        i.cgst,
        i.sgst,
        i.igst,
        i.other_charges,
        i.total,
      ].join(","),
    );
    return URL.createObjectURL(new Blob([[header, ...lines].join("\n")], { type: "text/csv;charset=utf-8" }));
  }, [selected, invoiceRows]);

  const sum = (key: "taxable_amount" | "cgst" | "sgst" | "igst" | "other_charges" | "total") =>
    invoiceRows.reduce((acc, i) => acc + Number(i[key]), 0);

  return (
    <main className="mx-auto max-w-6xl p-4 md:p-8">
      <PageTitle
        title="Monthly GST"
        subtitle="Everything that counts for filing, month by month. Personal purchases are left out."
        action={
          csvHref ? (
            <a
              href={csvHref}
              download={`gst-${selected}.csv`}
              className="rounded-xl border-[3px] border-foreground bg-mint px-4 py-2 font-display text-sm font-bold shadow-pop-sm press"
            >
              ⬇️ Export {selected} CSV
            </a>
          ) : undefined
        }
      />

      {monthly.length === 0 && (
        <PopCard className="p-8 text-center font-semibold text-muted-foreground">
          No GST-eligible purchases recorded yet.
        </PopCard>
      )}

      {monthly.length > 0 && (
        <>
          <PopCard className="mb-6 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-secondary">
                  <tr className="text-xs uppercase tracking-wide">
                    <th className="px-4 py-3">Month</th>
                    <th className="px-4 py-3 text-right">Invoices</th>
                    <th className="px-4 py-3 text-right">Taxable</th>
                    <th className="px-4 py-3 text-right">CGST</th>
                    <th className="px-4 py-3 text-right">SGST</th>
                    <th className="px-4 py-3 text-right">IGST</th>
                    <th className="px-4 py-3 text-right">Other</th>
                    <th className="px-4 py-3 text-right">Total paid</th>
                  </tr>
                </thead>
                <tbody>
                  {monthly.map((m) => (
                    <tr
                      key={m.month}
                      className={
                        "cursor-pointer border-t-2 border-dashed border-foreground/25 hover:bg-sun/30 " +
                        (m.month === selected ? "bg-mint/40" : "")
                      }
                      onClick={() => setMonth(m.month)}
                    >
                      <td className="px-4 py-2.5 font-display font-bold">{monthLabel(m.month)}</td>
                      <td className="px-4 py-2.5 text-right">{m.invoice_count}</td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">{inr(m.taxable_amount, 0)}</td>
                      <td className="px-4 py-2.5 text-right">{m.cgst ? inr(m.cgst) : "—"}</td>
                      <td className="px-4 py-2.5 text-right">{m.sgst ? inr(m.sgst) : "—"}</td>
                      <td className="px-4 py-2.5 text-right">{m.igst ? inr(m.igst) : "—"}</td>
                      <td className="px-4 py-2.5 text-right">{m.other_charges ? inr(m.other_charges) : "—"}</td>
                      <td className="px-4 py-2.5 text-right font-extrabold whitespace-nowrap">{inr(m.total, 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PopCard>

          <div className="grid gap-6 lg:grid-cols-2">
            <PopCard className="p-5">
              <h2 className="mb-3 font-display text-xl font-extrabold">
                HSN summary — {monthLabel(selected)}
              </h2>
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="pb-2 pr-3">HSN/SAC</th>
                    <th className="pb-2 pr-3 text-right">Taxable</th>
                    <th className="pb-2 pr-3 text-right">CGST</th>
                    <th className="pb-2 pr-3 text-right">SGST</th>
                    <th className="pb-2 text-right">IGST</th>
                  </tr>
                </thead>
                <tbody>
                  {hsnRows.map((r) => (
                    <tr key={r.hsn ?? "unlisted"} className="border-t-2 border-dashed border-foreground/25">
                      <td className="py-2 pr-3 font-mono font-bold">{r.hsn}</td>
                      <td className="py-2 pr-3 text-right whitespace-nowrap">{inr(r.taxable, 0)}</td>
                      <td className="py-2 pr-3 text-right">{r.cgst ? inr(r.cgst) : "—"}</td>
                      <td className="py-2 pr-3 text-right">{r.sgst ? inr(r.sgst) : "—"}</td>
                      <td className="py-2 text-right">{r.igst ? inr(r.igst) : "—"}</td>
                    </tr>
                  ))}
                  {hsnRows.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-4 text-center font-semibold text-muted-foreground">
                        No line items this month.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </PopCard>

            <PopCard className="p-5">
              <div className="mb-3 flex items-end justify-between gap-3">
                <h2 className="font-display text-xl font-extrabold">
                  Vendor-wise — {monthLabel(selected)}
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="pb-2 pr-3">Vendor</th>
                      <th className="pb-2 pr-3">GSTIN</th>
                      <th className="pb-2 pr-3 text-right">Taxable</th>
                      <th className="pb-2 text-right">Tax</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoiceRows.map((i) => (
                      <tr key={i.id} className="border-t-2 border-dashed border-foreground/25">
                        <td className="py-2 pr-3">
                          <Link to="/invoices/$id" params={{ id: i.id }} className="font-semibold hover:text-primary">
                            {i.vendor_name}
                          </Link>
                          <span className="block text-xs text-muted-foreground">{dateLabel(i.invoice_date)}</span>
                        </td>
                        <td className="py-2 pr-3 font-mono text-xs">{i.vendor_gstin ?? "Unregistered"}</td>
                        <td className="py-2 pr-3 text-right whitespace-nowrap">{inr(i.taxable_amount, 0)}</td>
                        <td className="py-2 text-right font-bold whitespace-nowrap">
                          {inr(i.cgst + i.sgst + i.igst)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 rounded-2xl border-[3px] border-foreground bg-sun p-3 text-sm font-extrabold">
                <div className="flex justify-between">
                  <span>Total tax for {monthLabel(selected)}</span>
                  <span>{inr(sum("cgst") + sum("sgst") + sum("igst"))}</span>
                </div>
                <div className="flex justify-between">
                  <span>Total invoiced</span>
                  <span>{inr(sum("total"), 0)}</span>
                </div>
              </div>
            </PopCard>
          </div>
        </>
      )}
    </main>
  );
}
