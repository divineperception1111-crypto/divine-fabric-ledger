import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Talks to the Divine Perception 11:11 Stockroom (divine-perception-stash).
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
    const msg = typeof json["error"] === "string" ? json["error"] : `Stockroom replied ${res.status}`;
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

const pushInput = z.object({
  ledger_material_id: z.string().uuid(),
  request: z.discriminatedUnion("mode", [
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
  ]),
});

export const pushToStockroom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => pushInput.parse(input))
  .handler(async ({ data, context }) => {
    const result = await callStockroom("POST", data.request);
    const stockId = Number(result["material_id"]);
    const stockName = String(result["name"] ?? "");

    const { data: row } = await context.supabase
      .from("materials")
      .select("notes")
      .eq("id", data.ledger_material_id)
      .single();
    const tag =
      data.request.mode === "new"
        ? `Stockroom: created #${stockId} ${stockName}`
        : `Stockroom: added to #${stockId} ${stockName}`;
    const notes = [row?.notes ?? "", tag].filter(Boolean).join("\n");

    const { error } = await context.supabase
      .from("materials")
      .update({ stash_status: "pushed", stash_pushed_at: new Date().toISOString(), notes })
      .eq("id", data.ledger_material_id);
    if (error) throw new Error(`Sent to the stockroom, but the ledger could not be marked: ${error.message}`);
    return { ok: true, stockroom_id: stockId, name: stockName, mode: data.request.mode };
  });
