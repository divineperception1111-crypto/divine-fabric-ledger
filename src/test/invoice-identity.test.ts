import { describe, expect, it } from "vitest";
import { isDuplicateInvoice } from "@/lib/invoice-identity";

describe("invoice identity matching", () => {
  it("treats the same GSTIN and invoice number as a duplicate despite casing and spaces", () => {
    expect(
      isDuplicateInvoice(
        { vendor_name: "New seller label", vendor_gstin: " 09BRDPM3440D2Z1 ", invoice_number: " INV-7 " },
        [{ id: "existing", vendor_name: "Old seller label", vendor_gstin: "09brdpm3440d2z1", invoice_number: "inv-7" }],
      ),
    ).toBe(true);
  });

  it("uses the seller name when GSTIN is unavailable", () => {
    expect(
      isDuplicateInvoice(
        { vendor_name: " Local Shop ", vendor_gstin: null, invoice_number: "bucket-700" },
        [{ vendor_name: "local shop", vendor_gstin: null, invoice_number: "BUCKET-700" }],
      ),
    ).toBe(true);
  });

  it("allows the invoice being edited and distinct invoices", () => {
    const existing = [{ id: "same", vendor_name: "Seller", vendor_gstin: null, invoice_number: "A-1" }];
    expect(isDuplicateInvoice({ ...existing[0]!, id: "same" }, existing)).toBe(false);
    expect(isDuplicateInvoice({ vendor_name: "Seller", vendor_gstin: null, invoice_number: "A-2" }, existing)).toBe(false);
  });
});