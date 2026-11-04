export const inr = (n: number | null | undefined, frac = 2) =>
  n == null
    ? "—"
    : new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        minimumFractionDigits: frac,
        maximumFractionDigits: frac,
      }).format(n);

export const monthLabel = (ym: string) => {
  const [y = 0, m = 1] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
  });
};

export const dateLabel = (iso: string | null | undefined) =>
  iso
    ? new Date(iso + (iso.length === 10 ? "T00:00:00" : "")).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "—";

export const DOC_TYPE_LABEL: Record<string, string> = {
  tax_invoice: "Tax invoice",
  bill_of_supply: "Bill of supply",
  proforma: "Proforma invoice",
  receipt: "Receipt",
  order_summary: "Order summary",
};
