// On-device photo clean-up. Runs entirely in the browser: free, and the photo never leaves the device.
//  - "fabric": square close-up crop, even lighting (softens shadows and folds), gentle contrast.
//    Colours are NOT re-balanced, so a peacock green stays peacock green.
//  - "item":   cuts the item out and puts it on a pure white square (sliders, rings, bags, elastic…).

export type PhotoKind = "fabric" | "item";

const OUT = 1024; // final square size in px
const JPEG_QUALITY = 0.88;

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("This browser can't edit photos.");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return { c, ctx };
}

function toJpeg(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not encode the photo."))), "image/jpeg", JPEG_QUALITY),
  );
}

async function bitmap(blob: Blob) {
  return createImageBitmap(blob, { imageOrientation: "from-image" });
}

/** A heavily blurred copy of the canvas, made by shrinking it in halves and scaling back up. */
function blurred(src: HTMLCanvasElement, cells: number) {
  let cur = src;
  while (cur.width / 2 >= cells) {
    const { c, ctx } = canvas(Math.max(1, Math.round(cur.width / 2)), Math.max(1, Math.round(cur.height / 2)));
    ctx.drawImage(cur, 0, 0, c.width, c.height);
    cur = c;
  }
  const { c, ctx } = canvas(src.width, src.height);
  ctx.drawImage(cur, 0, 0, c.width, c.height);
  return ctx.getImageData(0, 0, c.width, c.height).data;
}

const lum = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

/** Even out lighting, then stretch brightness so the photo isn't dull. Hue is kept. */
function evenLightAndLevels(c: HTMLCanvasElement, ctx: CanvasRenderingContext2D, strength = 0.75) {
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const px = img.data;
  const blur = blurred(c, 24);

  let total = 0;
  for (let i = 0; i < blur.length; i += 4) total += lum(blur[i]!, blur[i + 1]!, blur[i + 2]!);
  const mean = total / (blur.length / 4);

  for (let i = 0; i < px.length; i += 4) {
    const local = Math.max(8, lum(blur[i]!, blur[i + 1]!, blur[i + 2]!));
    const gain = Math.min(1.8, Math.max(0.6, 1 + (mean / local - 1) * strength));
    px[i] = Math.min(255, px[i]! * gain);
    px[i + 1] = Math.min(255, px[i + 1]! * gain);
    px[i + 2] = Math.min(255, px[i + 2]! * gain);
  }

  // Levels: map the 1st–99.5th brightness percentile to 0–255. Each pixel is scaled as a whole,
  // so the mix of red/green/blue (the actual colour) stays the same.
  const hist = new Uint32Array(256);
  for (let i = 0; i < px.length; i += 4) hist[Math.round(lum(px[i]!, px[i + 1]!, px[i + 2]!))]!++;
  const n = px.length / 4;
  let acc = 0;
  let lo = 0;
  let hi = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v]!;
    if (acc < n * 0.01) lo = v;
    if (acc < n * 0.995) hi = v;
  }
  if (hi - lo > 40) {
    const scale = 255 / (hi - lo);
    for (let i = 0; i < px.length; i += 4) {
      const l = Math.max(1, lum(px[i]!, px[i + 1]!, px[i + 2]!));
      const f = Math.max(0, Math.min(255, (l - lo) * scale)) / l;
      px[i] = Math.min(255, px[i]! * f);
      px[i + 1] = Math.min(255, px[i + 1]! * f);
      px[i + 2] = Math.min(255, px[i + 2]! * f);
    }
  }
  ctx.putImageData(img, 0, 0);
}

async function fabric(blob: Blob): Promise<Blob> {
  const bmp = await bitmap(blob);
  // Centre square, zoomed in a little so table edges and hands drop out of the thumbnail.
  const side = Math.min(bmp.width, bmp.height) * 0.85;
  const sx = (bmp.width - side) / 2;
  const sy = (bmp.height - side) / 2;
  const { c, ctx } = canvas(OUT, OUT);
  ctx.drawImage(bmp, sx, sy, side, side, 0, 0, OUT, OUT);
  bmp.close();
  evenLightAndLevels(c, ctx);
  return toJpeg(c);
}

async function onWhite(cutout: ImageBitmap, trim: boolean): Promise<Blob> {
  // Find the item's edges from the alpha channel so it can be centred.
  let x0 = 0;
  let y0 = 0;
  let x1 = cutout.width;
  let y1 = cutout.height;
  if (trim) {
    const scan = canvas(cutout.width, cutout.height);
    scan.ctx.drawImage(cutout, 0, 0);
    const a = scan.ctx.getImageData(0, 0, cutout.width, cutout.height).data;
    x0 = cutout.width;
    y0 = cutout.height;
    x1 = 0;
    y1 = 0;
    for (let y = 0; y < cutout.height; y++) {
      for (let x = 0; x < cutout.width; x++) {
        if (a[(y * cutout.width + x) * 4 + 3]! > 24) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 <= x0 || y1 <= y0) throw new Error("Couldn't find the item in the photo.");
  }
  const w = x1 - x0;
  const h = y1 - y0;
  const box = Math.max(w, h) * 1.18; // breathing room around the item
  const { c, ctx } = canvas(OUT, OUT);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, OUT, OUT);
  const k = OUT / box;
  ctx.drawImage(cutout, x0, y0, w, h, (OUT - w * k) / 2, (OUT - h * k) / 2, w * k, h * k);
  return toJpeg(c);
}

async function item(blob: Blob, onProgress?: (msg: string) => void): Promise<{ blob: Blob; note?: string }> {
  // Shrink first: faster cut-out on phones, and 1600px is plenty for a 1024px result.
  const src = await bitmap(blob);
  const k = Math.min(1, 1600 / Math.max(src.width, src.height));
  const small = canvas(Math.round(src.width * k), Math.round(src.height * k));
  small.ctx.drawImage(src, 0, 0, small.c.width, small.c.height);
  src.close();
  const smallBlob = await toJpeg(small.c);

  try {
    const { removeBackground } = await import("@imgly/background-removal");
    let lastPct = -1;
    const cut = await removeBackground(smallBlob, {
      model: "isnet_fp16",
      output: { format: "image/png" },
      progress: (key, current, total) => {
        if (!onProgress || !key.startsWith("fetch")) return;
        const pct = total ? Math.round((current / total) * 100) : 0;
        if (pct !== lastPct) {
          lastPct = pct;
          onProgress(`Getting the cut-out tool ready (first time only)… ${pct}%`);
        }
      },
    });
    onProgress?.("Putting it on white…");
    const bmp = await bitmap(cut);
    const out = await onWhite(bmp, true);
    bmp.close();
    return { blob: out };
  } catch (e) {
    // No cut-out (offline, old phone…): keep the whole photo, padded onto white.
    const bmp = await bitmap(smallBlob);
    const out = await onWhite(bmp, false);
    bmp.close();
    return {
      blob: out,
      note: `Background couldn't be removed (${e instanceof Error ? e.message : "unknown error"}), so the photo was padded onto white instead.`,
    };
  }
}

export async function enhancePhoto(
  blob: Blob,
  kind: PhotoKind,
  onProgress?: (msg: string) => void,
): Promise<{ blob: Blob; note?: string }> {
  if (kind === "fabric") return { blob: await fabric(blob) };
  return item(blob, onProgress);
}

/** A small JPEG data URL, for sending a photo to an online helper. */
export async function toDataUrl(blob: Blob, maxSide: number): Promise<string> {
  const bmp = await bitmap(blob);
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const { c, ctx } = canvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c.toDataURL("image/jpeg", JPEG_QUALITY);
}

export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  return (await fetch(dataUrl)).blob();
}
