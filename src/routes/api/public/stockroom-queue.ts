import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

// Lets Stock Pop pull the "Waiting for Stock Pop" items and mark them sent.
// Only callers holding the shared LEDGER_SYNC_TOKEN secret get in.

const TAG = /Stockroom(?: ✓ part (\d+))?: (?:created|added to) #(\d+)/g;
const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function denied(request: Request): Response | null {
  const expected = process.env["LEDGER_SYNC_TOKEN"];
  if (!expected) return Response.json({ error: "LEDGER_SYNC_TOKEN not set in the Ledger" }, { status: 503 });
  if ((request.headers.get("x-ledger-token") ?? "") !== expected) {
    return Response.json({ error: "Invalid ledger token" }, { status: 401 });
  }
  return null;
}

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

const markSchema = z.object({
  ledger_material_id: z.string().uuid(),
  done: z.boolean(),
  sent: z
    .array(
      z.object({
        part: z.number().int().positive(),
        stockroom_id: z.number().int().positive(),
        name: z.string().max(200),
        mode: z.enum(["new", "add_stock"]),
      }),
    )
    .min(1)
    .max(10),
});

export const Route = createFileRoute("/api/public/stockroom-queue")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const no = denied(request);
        if (no) return no;
        const db = await admin();
        const { data, error } = await db
          .from("materials")
          .select(
            "id, name, category, color, supplier, quantity, unit, width_cm, length_m, total_cost, notes, stash_status, purchase_date, created_at, image_path, invoices(invoice_number, vendor_name, invoice_date)",
          )
          .eq("for_stash", true)
          .order("created_at");
        if (error) return Response.json({ error: error.message }, { status: 500 });
        const rows = data ?? [];

        // 30-minute photo links so Stock Pop can show and copy each picture.
        const photoPaths = rows
          .filter((m) => m.stash_status !== "pushed")
          .map((m) => m.image_path)
          .filter((p): p is string => !!p && !p.startsWith("/"));
        const signed = new Map<string, string>();
        if (photoPaths.length > 0) {
          const { data: urls } = await db.storage.from("material-images").createSignedUrls(photoPaths, 60 * 30);
          for (const u of urls ?? []) if (u.path && u.signedUrl) signed.set(u.path, u.signedUrl);
        }
        const origin = new URL(request.url).origin;
        const photoUrl = (p: string | null) => (!p ? null : p.startsWith("/") ? `${origin}${p}` : (signed.get(p) ?? null));

        // Where the same item went last time (only items sent to a single material).
        const history = new Map<string, number>();
        for (const m of rows) {
          const ids = [...new Set([...(m.notes ?? "").matchAll(TAG)].map((t) => Number(t[2])))];
          const only = ids[0];
          if (ids.length !== 1 || !only) continue;
          history.set(`${norm(m.supplier)}|${norm(m.name)}`, only);
          history.set(`|${norm(m.name)}`, only);
        }

        const items = rows
          .filter((m) => m.stash_status !== "pushed")
          .map((m) => ({
            id: m.id,
            name: m.name,
            category: m.category,
            color: m.color,
            supplier: m.supplier ?? m.invoices?.vendor_name ?? null,
            quantity: Number(m.quantity) || 0,
            unit: m.unit,
            width_cm: m.width_cm,
            length_m: m.length_m,
            total_cost: Number(m.total_cost) || 0,
            status: m.stash_status,
            date: m.invoices?.invoice_date ?? m.purchase_date ?? m.created_at,
            invoice_number: m.invoices?.invoice_number ?? null,
            last_sent_to:
              history.get(`${norm(m.supplier)}|${norm(m.name)}`) ?? history.get(`|${norm(m.name)}`) ?? null,
            image_url: photoUrl(m.image_path),
          }));
        return Response.json({ items }, { headers: { "Cache-Control": "no-store" } });
      },

      // Stock Pop calls this after adding an item, so the Ledger shows it as sent.
      POST: async ({ request }) => {
        const no = denied(request);
        if (no) return no;
        let body: z.infer<typeof markSchema>;
        try {
          body = markSchema.parse(await request.json());
        } catch {
          return Response.json({ error: "Bad request" }, { status: 400 });
        }
        const db = await admin();
        const { data: row, error } = await db
          .from("materials")
          .select("notes")
          .eq("id", body.ledger_material_id)
          .maybeSingle();
        if (error) return Response.json({ error: error.message }, { status: 500 });
        if (!row) return Response.json({ error: "Ledger item not found" }, { status: 404 });

        let notes = row.notes ?? "";
        for (const s of body.sent) {
          const tag = `Stockroom ✓ part ${s.part}:`;
          if (!notes.includes(tag)) {
            const line = `${tag} ${s.mode === "new" ? "created" : "added to"} #${s.stockroom_id} ${s.name}`;
            notes = [notes, line].filter(Boolean).join("\n");
          }
        }
        const { error: upErr } = await db
          .from("materials")
          .update({
            notes,
            stash_status: body.done ? "pushed" : "partial",
            stash_pushed_at: new Date().toISOString(),
          })
          .eq("id", body.ledger_material_id);
        if (upErr) return Response.json({ error: upErr.message }, { status: 500 });
        return Response.json({ ok: true });
      },
    },
  },
});
