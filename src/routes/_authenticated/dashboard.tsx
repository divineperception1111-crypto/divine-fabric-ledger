import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { getGstMonthly, listInvoices } from "@/lib/invoices.functions";
import { listMaterials } from "@/lib/materials.functions";
import { Chip, PageTitle, PopCard } from "@/components/pop";
import { dateLabel, inr, monthLabel } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      {
        title: "Dashboard — Divine Perception 11:11",
        description: "Monthly GST snapshot, spending and stash transfers for Divine Perception 11:11.",
        property: [
          { property: "og:title", content: "Dashboard — Divine Perception 11:11" },
          { property: "og:description", content: "GST, spending and stash at a glance." },
          { property: "og:type", content: "website" },
        ],
        name: [{ name: "twitter:card", content: "summary_large_image" }],
      },
    ],
  }),
  component: Dashboard,
});

const CATEGORY_EMOJI: Record<string, string> = {
  fabric: "🧵",
  elastic: "🎀",
  dye: "🎨",
  trim: "✂️",
  equipment: "🧰",
  other: "📦",
};

function Dashboard() {
  const invoices = useServerFn(listInvoices);
  const gst = useServerFn(getGstMonthly);
  const materials = useServerFn(listMaterials);

  const { data: invoiceData } = useQuery({ queryKey: ["invoices"], queryFn: invoices });
  const { data: gstData } = useQuery({ queryKey: ["gst"], queryFn: gst });
  const { data: materialData } = useQuery({ queryKey: ["materials"], queryFn: materials });

  const thisMonth = gstData?.monthly[0];
  const stashPending = (materialData ?? []).filter((m) => m.for_stash && m.stash_status === "pending");

  const cards = [
    {
      label: "GST this month",
      value: thisMonth ? inr(thisMonth.cgst + thisMonth.sgst + thisMonth.igst) : "₹0",
      sub: thisMonth ? `${thisMonth.invoice_count} invoices · ${monthLabel(thisMonth.month)}` : "No purchases yet this month",
      bg: "bg-primary text-primary-foreground",
    },
    {
      label: "Invoices on file",
      value: String(invoiceData?.length ?? 0),
      sub: "PDFs, receipts & order summaries",
      bg: "bg-sky",
    },
    {
      label: "Materials tracked",
      value: String(materialData?.length ?? 0),
      sub: "Fabrics, elastics, dyes & more",
      bg: "bg-mint",
    },
    {
      label: "Waiting for the stash",
      value: String(stashPending.length),
      sub: "Ready to push to the stockroom app",
      bg: "bg-sun",
    },
  ];

  return (
    <main className="mx-auto max-w-6xl p-4 md:p-8">
      <PageTitle
        title="Namaste, Parikha ✨"
        subtitle="Everything Divine Perception 11:11 buys, in one place."
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => (
          <PopCard key={c.label} className={`p-4 ${c.bg}`}>
            <p className="text-xs font-extrabold uppercase tracking-wide opacity-80">{c.label}</p>
            <p className="font-display text-3xl font-extrabold">{c.value}</p>
            <p className="mt-1 text-xs font-bold opacity-80">{c.sub}</p>
          </PopCard>
        ))}
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-3">
        <PopCard className="p-5 lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-xl font-extrabold">Latest invoices</h2>
            <Link
              to="/invoices"
              className="rounded-lg border-2 border-foreground bg-sun px-2.5 py-1 font-display text-xs font-bold shadow-pop-sm press"
            >
              See all
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="pb-2 pr-3">Date</th>
                  <th className="pb-2 pr-3">Vendor</th>
                  <th className="pb-2 pr-3">Type</th>
                  <th className="pb-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {(invoiceData ?? []).slice(0, 7).map((inv) => (
                  <tr key={inv.id} className="border-t-2 border-dashed border-foreground/25">
                    <td className="py-2 pr-3 font-bold whitespace-nowrap">{dateLabel(inv.invoice_date)}</td>
                    <td className="py-2 pr-3 font-semibold">
                      <Link to="/invoices/$id" params={{ id: inv.id }} className="hover:text-primary">
                        {inv.vendor_name}
                      </Link>
                    </td>
                    <td className="py-2 pr-3">
                      <Chip className="bg-secondary">{inv.doc_type.replace(/_/g, " ")}</Chip>
                    </td>
                    <td className="py-2 text-right font-extrabold whitespace-nowrap">{inr(inv.total, 0)}</td>
                  </tr>
                ))}
                {(invoiceData ?? []).length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-4 text-center font-semibold text-muted-foreground">
                      Nothing yet — add your first invoice.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </PopCard>

        <PopCard className="p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-xl font-extrabold">Stash queue</h2>
            <Link
              to="/materials"
              className="rounded-lg border-2 border-foreground bg-mint px-2.5 py-1 font-display text-xs font-bold shadow-pop-sm press"
            >
              Materials
            </Link>
          </div>
          <ul className="grid gap-2">
            {stashPending.slice(0, 6).map((m) => (
              <li
                key={m.id}
                className="flex items-center gap-2 rounded-xl border-2 border-foreground bg-card px-3 py-2 shadow-pop-sm"
              >
                <span className="text-lg">{CATEGORY_EMOJI[m.category] ?? "📦"}</span>
                <span className="min-w-0 flex-1 truncate text-sm font-bold">{m.name}</span>
                <span className="text-xs font-extrabold text-muted-foreground whitespace-nowrap">
                  {m.quantity} {m.unit}
                </span>
              </li>
            ))}
            {stashPending.length === 0 && (
              <li className="py-4 text-center text-sm font-semibold text-muted-foreground">
                All caught up! 🎉
              </li>
            )}
          </ul>
        </PopCard>
      </div>
    </main>
  );
}
