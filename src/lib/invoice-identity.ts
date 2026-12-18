export type InvoiceIdentity = {
  id?: string | null;
  vendor_name: string;
  vendor_gstin: string | null;
  invoice_number: string;
};

const normalize = (value: string) => value.trim().toLowerCase();

export function findDuplicateInvoice<T extends InvoiceIdentity>(
  candidate: InvoiceIdentity,
  invoices: T[],
): T | undefined {
  return invoices.find(
    (invoice) =>
      (candidate.id == null || invoice.id !== candidate.id) && sameInvoiceIdentity(invoice, candidate),
  );
}

export function sameInvoiceIdentity(a: InvoiceIdentity, b: InvoiceIdentity) {
  const aVendor = normalize(a.vendor_gstin == null || a.vendor_gstin === "" ? a.vendor_name : a.vendor_gstin);
  const bVendor = normalize(b.vendor_gstin == null || b.vendor_gstin === "" ? b.vendor_name : b.vendor_gstin);
  return aVendor === bVendor && normalize(a.invoice_number) === normalize(b.invoice_number);
}

export function isDuplicateInvoice(
  candidate: InvoiceIdentity,
  invoices: InvoiceIdentity[],
) {
  return findDuplicateInvoice(candidate, invoices) !== undefined;
}