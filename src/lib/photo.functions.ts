import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Free online helpers for photos. Neither is required: without its key, the app just skips it.
//  - POLLINATIONS_KEY: "✨ AI polish" (free models only, paid from your free Pollinations credit)
//  - GROQ_API_KEY:     suggests a colour and short name from the photo (Groq free tier)
// Optional overrides: POLLINATIONS_MODEL, GROQ_VISION_MODEL.

const POLLINATIONS_EDIT_URL = "https://gen.pollinations.ai/v1/images/edits";
const DEFAULT_POLLINATIONS_MODEL = "microsoft/mai-image-2.7-flash"; // a free (not paid-only) edit model
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const DEFAULT_GROQ_MODEL = "meta-llama/llama-4-scout-17b-16e-instruct";

const photoInput = z.object({
  image: z.string().startsWith("data:image/").max(4_000_000),
  kind: z.enum(["fabric", "item"]),
});

const PROMPTS = {
  fabric:
    "Edit this photo, don't create a new one. Keep this exact fabric: the same colour, the same print or pattern at the same scale, the same weave and texture. " +
    "Smooth out creases and wrinkles so it lies perfectly flat, light it evenly with soft daylight and no shadows, and let the fabric fill the whole square frame, seen straight from above. " +
    "Do not add objects, text, logos or new patterns, and do not change the colour.",
  item:
    "Edit this product photo, don't create a new one. Keep the exact same item with the same shape, colour, size and finish. " +
    "Place it centred on a pure white (#FFFFFF) background with soft, even studio lighting and only a faint shadow. Do not add anything.",
} as const;

export const polishPhoto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => photoInput.parse(input))
  .handler(async ({ data }) => {
    const key = process.env["POLLINATIONS_KEY"];
    if (!key) throw new Error("AI polish needs the POLLINATIONS_KEY secret. Your on-device photo is still fine to use.");

    const res = await fetch(POLLINATIONS_EDIT_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: process.env["POLLINATIONS_MODEL"] || DEFAULT_POLLINATIONS_MODEL,
        prompt: PROMPTS[data.kind],
        image: data.image,
        n: 1,
        size: "1024x1024",
        response_format: "b64_json",
      }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      data?: { b64_json?: string; url?: string }[];
      error?: { message?: string } | string;
    };
    if (!res.ok) {
      const msg = typeof json.error === "string" ? json.error : json.error?.message;
      if (res.status === 402 || /balance|credit|pollen/i.test(msg ?? ""))
        throw new Error("Your free Pollinations credit has run out for now. Use the on-device photo instead.");
      throw new Error(`AI polish failed (${res.status}${msg ? `: ${msg}` : ""}). Use the on-device photo instead.`);
    }
    const first = json.data?.[0];
    if (first?.b64_json) return { image: `data:image/png;base64,${first.b64_json}` };
    if (first?.url) {
      const img = await fetch(first.url);
      if (!img.ok) throw new Error("AI polish returned no picture.");
      const type = img.headers.get("content-type") ?? "image/png";
      const b64 = Buffer.from(await img.arrayBuffer()).toString("base64");
      return { image: `data:${type};base64,${b64}` };
    }
    throw new Error("AI polish returned no picture.");
  });

export const describePhoto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => photoInput.parse(input))
  .handler(async ({ data }): Promise<{ color: string; name: string } | null> => {
    const key = process.env["GROQ_API_KEY"];
    if (!key) return null; // naming is optional

    const ask =
      data.kind === "fabric"
        ? 'This is a fabric for making undergarments. Reply with JSON only: {"color": "<main colour, 1-3 words, e.g. Peacock green>", "name": "<short name, e.g. Peacock green floral modal fabric>"}.'
        : 'This is a sewing or packaging supply (e.g. slider, ring, hook, elastic, bag). Reply with JSON only: {"color": "<main colour, 1-3 words>", "name": "<short name, e.g. Gold metal strap slider 12mm>"}.';

    try {
      const res = await fetch(GROQ_URL, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: process.env["GROQ_VISION_MODEL"] || DEFAULT_GROQ_MODEL,
          temperature: 0.2,
          max_tokens: 120,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: ask },
                { type: "image_url", image_url: { url: data.image } },
              ],
            },
          ],
        }),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      const parsed = JSON.parse(json.choices?.[0]?.message?.content ?? "{}") as { color?: unknown; name?: unknown };
      const color = typeof parsed.color === "string" ? parsed.color.trim().slice(0, 40) : "";
      const name = typeof parsed.name === "string" ? parsed.name.trim().slice(0, 80) : "";
      return color || name ? { color, name } : null;
    } catch {
      return null;
    }
  });
