import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Talks to the Divine Perception 11:11 Stockroom (Stock Pop, divine-perception-stash).
// The shared LEDGER_SYNC_TOKEN secret must be set in BOTH apps with the same value.
const STOCKROOM_INTAKE_URL = "https://divine-perception-stash.lovable.app/api/public/ledger-intake";

export type StockroomMaterial = {
  id: number;
  name: string;
  category: string;
  unit: "cm" | "cm2" | "count" | string;
  width_cm: number | null;
  quantity: number;
  cost_per_unit: number;
  supplier_name: string;
};

async function callStockroom(method: "GET" | "POST", body?: unknown) {
  const token = process.env["LEDGER_SYNC_TOKEN"];
  if (!token) throw new Error("Add the LEDGER_SYNC_TOKEN secret to this app first.");
  const res = await fetch(STOCKROOM_INTAKE_URL, {
    method,
    headers: { "content-type": "application/json", "x-ledger-token": token },
    body: body === undefined ? null : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg = typeof json["error"] === "string" ? json["error"] : `Stock Pop replied ${res.status}`;
    throw new Error(msg);
  }
  return json;
}

export const listStockroomMaterials = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const json = await callStockroom("GET");
    return (json["materials"] ?? []) as StockroomMaterial[];
  });

const partRequest = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("add_stock"),
    material_id: z.number().int().positive(),
    amount: z.number().positive(),
    paid_inr: z.number().min(0),
    width_cm: z.number().positive().nullable(),
  }),
  z.object({
    mode: z.literal("new"),
    name: z.string().trim().min(1).max(150),
    category: z.string().trim().min(1).max(50),
    unit: z.enum(["cm", "cm2", "count"]),
    amount: z.number().min(0),
    paid_inr: z.number().min(0),
    width_cm: z.number().positive().nullable(),
    supplier_name: z.string().max(150),
    supplier_phone: z.string().max(30),
    low_stock_threshold: z.number().min(0),
    is_undyed: z.boolean(),
  }),
]);

export type StockroomPartRequest = z.infer<typeof partRequest>;

const pushInput = z.object({
  ledger_material_id: z.string().uuid(),
  // One part normally; several when a line is ✂️ split (e.g. gold bags in 3 sizes).
  parts: z.array(partRequest).min(1).max(10),
});

export type SentPart = { part: number; stockroom_id: number; name: string; duplicate: boolean };

// A note line per part sent, e.g. "Stockroom ✓ part 1: added to #38 Gold Bag 200g".
// The ledger reads these back to remember where each item went last time.
export const STOCKROOM_TAG = /Stockroom(?: ✓ part (\d+))?: (?:created|added to) #(\d+)/g;

export const pushToStockroom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => pushInput.parse(input))
  .handler(async ({ data, context }) => {
       const { data: row, error: readError } = await context.supabase
      .from("materials")
      .select("notes, image_path")
      .eq("id", data.ledger_material_id)
      .single();
    if (readError) throw new Error(readError.message);

    // A 30-minute photo link so Stock Pop can copy the picture.
    let image_url: string | null = null;
    if (row.image_path) {
      if (row.image_path.startsWith("/")) {
        image_url = `https://divine-fabric-ledger.lovable.app${row.image_path}`;
      } else {
        const { data: signed } = await context.supabase.storage
          .from("material-images")
          .createSignedUrl(row.image_path, 60 * 30);
        image_url = signed?.signedUrl ?? null;
      }
    }

    let notes = row.notes ?? "";
    const sent: SentPart[] = [];
    let failure: string | null = null;

    for (const [index, part] of data.parts.entries()) {
      const partNo = index + 1;
      try {
        // Same key every time this part is sent, so Stock Pop never adds it twice.
               const result = await callStockroom("POST", {
          ...part,
          transfer_key: `${data.ledger_material_id}:${partNo}`,
          image_url,
        });
        const stockId = Number(result["material_id"]);
        const stockName = String(result["name"] ?? "");
        sent.push({ part: partNo, stockroom_id: stockId, name: stockName, duplicate: result["duplicate"] === true });
        const tag = `Stockroom ✓ part ${partNo}:`;
        if (!notes.includes(tag)) {
          const line = `${tag} ${part.mode === "new" ? "created" : "added to"} #${stockId} ${stockName}`;
          notes = [notes, line].filter(Boolean).join("\n");
        }
      } catch (e) {
        failure = `Part ${partNo}: ${e instanceof Error ? e.message : "could not reach Stock Pop"}`;
        break;
      }
    }

    const done = failure === null;
    if (sent.length > 0) {
      const { error } = await context.supabase
        .from("materials")
        .update({ stash_status: done ? "pushed" : "partial", stash_pushed_at: new Date().toISOString(), notes })
        .eq("id", data.ledger_material_id);
      if (error) throw new Error(`Sent to Stock Pop, but the ledger could not be marked: ${error.message}`);
    }
    return { done, sent, error: failure };
  });
