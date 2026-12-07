import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const WIDTH = 640;
const HEIGHT = 480;
const FPS = 5;
const SECONDS_PER_IMAGE = 2;

const mediaDir = path.resolve('photos and videos');
const outFile = path.resolve('media/snap.y4m');

const imageFiles = fs
  .readdirSync(mediaDir)
  .filter((f) => /\.(png|jpe?g|webp)$/i.test(f))
  .map((f) => path.join(mediaDir, f));

if (imageFiles.length === 0) {
  throw new Error(`No images found in ${mediaDir}`);
}

function rgbaToYuv420p(rgba: number[], width: number, height: number): Buffer {
  const ySize = width * height;
  const uvSize = (width >> 1) * (height >> 1);
  const out = Buffer.allocUnsafe(ySize + uvSize * 2);

  let uvIndex = 0;
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const idx = (j * width + i) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];

      const y = ((66 * r + 129 * g + 25 * b + 128) >> 8) + 16;
      out[j * width + i] = Math.max(0, Math.min(255, y));

      if (j % 2 === 0 && i % 2 === 0) {
        const u = ((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128;
        const v = ((112 * r - 94 * g - 18 * b + 128) >> 8) + 128;
        out[ySize + uvIndex] = Math.max(0, Math.min(255, u));
        out[ySize + uvSize + uvIndex] = Math.max(0, Math.min(255, v));
        uvIndex++;
      }
    }
  }
  return out;
}

async function main(): Promise<void> {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  const header = Buffer.from(`YUV4MPEG2 W${WIDTH} H${HEIGHT} F${FPS}:1 Ip A1:1 C420jpeg\n`, 'ascii');
  const frameHeader = Buffer.from('FRAME\n', 'ascii');
  const chunks: Buffer[] = [header];

  for (const file of imageFiles) {
    const ext = path.extname(file).slice(1).toLowerCase();
    const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    const dataUrl = `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;

    const rgba = await page.evaluate(
      async ({ src, w, h }) => {
        const img = new Image();
        img.src = src;
        await new Promise<void>((res, rej) => {
          img.onload = () => res();
          img.onerror = () => rej(new Error('Failed to load image'));
        });

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, w, h);

        const scale = Math.min(w / img.width, h / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
        return Array.from(ctx.getImageData(0, 0, w, h).data);
      },
      { src: dataUrl, w: WIDTH, h: HEIGHT }
    );

    const yuv = rgbaToYuv420p(rgba, WIDTH, HEIGHT);
    const repeat = FPS * SECONDS_PER_IMAGE;
    for (let k = 0; k < repeat; k++) {
      chunks.push(frameHeader, yuv);
    }
    console.log(`Added ${path.basename(file)} (${repeat} frames)`);
  }

  await browser.close();
  fs.writeFileSync(outFile, Buffer.concat(chunks));
  const mb = (fs.statSync(outFile).size / (1024 * 1024)).toFixed(2);
  console.log(`Created ${outFile} (${mb} MB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
