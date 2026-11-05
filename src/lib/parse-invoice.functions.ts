import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { streamObject } from "ai";
import { createGatewayProvider } from "./gateway.server";
import { createGoogleGenerativeAI } from "@ai-sdk/google";

// Strict-compatible schema: single object root, every property required,
// optional values nullable, no additional properties.
const itemSchema = z.object({
  description: z.string().nullable(),
  hsn: z.string().nullable(),
  quantity: z.number().nullable(),
  unit: z.string().nullable(),
  rate: z.number().nullable(),
  taxable_amount: z.number().nullable(),
  gst_rate: z.number().nullable(),
  cgst: z.number().nullable(),
  sgst: z.number().nullable(),
  igst: z.number().nullable(),
  total: z.number().nullable(),
});

export const parsedInvoiceSchema = z.object({
  vendor_name: z.string().nullable(),
  vendor_gstin: z.string().nullable(),
  invoice_number: z.string().nullable(),
  invoice_date: z.string().nullable(),
  doc_type: z
    .enum(["tax_invoice", "bill_of_supply", "proforma", "receipt", "order_summary"])
    .nullable(),
  order_ref: z.string().nullable(),
  place_of_supply: z.string().nullable(),
  items: z.array(itemSchema),
  totals: z.object({
    taxable_amount: z.number().nullable(),
    cgst: z.number().nullable(),
    sgst: z.number().nullable(),
    igst: z.number().nullable(),
    other_charges: z.number().nullable(),
    total: z.number().nullable(),
  }),
  notes: z.string().nullable(),
});

const INSTRUCTIONS = `You extract structured data from Indian purchase invoices, proforma invoices, bills of supply, order summaries and payment receipts for a small GST-registered business (Divine Perception 11:11, GSTIN 09BRDPM3440D2Z1, Lucknow, Uttar Pradesh).

Rules:
- Copy values exactly as printed; use numbers without currency symbols or thousands separators.
- invoice_date must be YYYY-MM-DD. Interpret dd-mm-yyyy and dd-Mon-yy formats.
- gst_rate is the percentage number (e.g. 18 for 18%). For "IGST inclusive" order summaries, compute taxable = total / (1 + rate/100) and igst = total - taxable, and set gst_rate to the inclusive rate you inferred (5 if not stated).
- cgst + sgst appear on intra-state invoices; igst on inter-state. Fill whichever the document shows, 0 for the others.
- other_charges covers untaxed extras: delivery fees, round-off, GTA charges printed without GST.
- Split multi-line orders per seller when the document clearly shows separate seller tax invoices with their own GSTINs; put the overall document number in invoice_number, the order id in order_ref, and mention the split in notes.
- For unregistered sellers (WhatsApp receipts, small traders), vendor_gstin is null.
- hsn is the HSN/SAC code for each item when printed.
- quantity/rate reflect what was purchased (meters, kg, pieces) with unit.
- doc_type: tax_invoice, bill_of_supply, proforma, receipt (WhatsApp/handwritten), order_summary (online order printout).`;

export const parseInvoiceFile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: unknown) =>
      z
        .object({
          fileName: z.string().min(1),
          mimeType: z.string().min(1),
          base64: z.string().min(1).max(14_000_000),
        })
        .parse(input),
  )
  .handler(async ({ data }) => {
    const isPdf = data.mimeType === "application/pdf";
    const content = isPdf
      ? [
          { type: "text" as const, text: INSTRUCTIONS },
          {
            type: "file" as const,
            filename: data.fileName,
            data: data.base64,
            mediaType: "application/pdf" as const,
          },
        ]
      : [
          { type: "text" as const, text: INSTRUCTIONS },
          {
            type: "image" as const,
            image: new URL(`data:${data.mimeType};base64,${data.base64}`),
          },
        ];

    const messages = [{ role: "user" as const, content }];

    try {
      const { provider } = createGatewayProvider();
      const model = provider.responses("openai/gpt-6-astra");
      const result = streamObject({
        model,
        schema: parsedInvoiceSchema,
        messages,
        providerOptions: {
          openai: {
            store: false,
            forceReasoning: true,
            reasoningEffort: "low",
            reasoningSummary: "auto",
            include: ["reasoning.encrypted_content"],
          },
        },
      });
      return await result.object;
    } catch (gatewayError) {
      // User-requested backup: when the Lovable AI gateway is down or out of
      // credits, parse with the owner's free Google Gemini key instead.
      const googleKey = process.env["GOOGLE_API_KEY"];
      if (!googleKey) throw gatewayError;
      const google = createGoogleGenerativeAI({ apiKey: googleKey });
      const result = streamObject({
        model: google("gemini-2.5-flash"),
        schema: parsedInvoiceSchema,
        messages,
      });
      return await result.object;
    }
  });
