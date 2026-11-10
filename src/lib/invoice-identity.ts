export type InvoiceIdentity = {
  id?: string | null;
  vendor_name: string;
  vendor_gstin: string | null;
  invoice_number: string;
};

const normalize = (value: string) => value.trim().toLocaleLowerCase();

export function sameInvoiceIdentity(a: InvoiceIdentity, b: InvoiceIdentity) {
  const aVendor = normalize(a.vendor_gstin ?? "") || normalize(a.vendor_name);
  const bVendor = normalize(b.vendor_gstin ?? "") || normalize(b.vendor_name);
  return aVendor === bVendor && normalize(a.invoice_number) === normalize(b.invoice_number);
}

export function isDuplicateInvoice(
  candidate: InvoiceIdentity,
  invoices: InvoiceIdentity[],
) {
  return invoices.some(
    (invoice) => invoice.id !== candidate.id && sameInvoiceIdentity(invoice, candidate),
  );
}