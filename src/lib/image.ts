/** Center-crop to 2:3, scale to at most 1080x1620, and encode WebP at <= 300 KB. */
export async function toCardWebp(file: Blob): Promise<{ blob: Blob; width: number; height: number }> {
  const bmp = await createImageBitmap(file);
  const ratio = 2 / 3;
  let sw = bmp.width, sh = bmp.height, sx = 0, sy = 0;
  if (sw / sh > ratio) { sw = Math.round(sh * ratio); sx = Math.round((bmp.width - sw) / 2); }
  else { sh = Math.round(sw / ratio); sy = Math.round((bmp.height - sh) / 2); }
  let w = Math.min(1080, sw), h = Math.round(w / ratio);
  for (let attempt = 0; attempt < 8; attempt++) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d')!.drawImage(bmp, sx, sy, sw, sh, 0, 0, w, h);
    for (const q of [0.9, 0.8, 0.7, 0.6, 0.5]) {
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/webp', q));
      if (blob && blob.type === 'image/webp' && blob.size <= 300 * 1024) return { blob, width: w, height: h };
    }
    w = Math.round(w * 0.8); h = Math.round(w / ratio);
  }
  throw new Error('ย่อภาพให้ไม่เกิน 300 KB ไม่ได้ ลองภาพที่ละเอียดน้อยลง');
}

/** Background photo: keep the whole image (cover-fitted at draw time), long edge <= 2000 px, WebP <= 700 KB. */
export async function toBackdropWebp(file: Blob): Promise<{ blob: Blob; width: number; height: number }> {
  const bmp = await createImageBitmap(file);
  let scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  for (let attempt = 0; attempt < 6; attempt++) {
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
    for (const q of [0.85, 0.75, 0.65]) {
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/webp', q));
      if (blob && blob.type === 'image/webp' && blob.size <= 700 * 1024) return { blob, width: w, height: h };
    }
    scale *= 0.8;
  }
  throw new Error('ย่อภาพพื้นหลังให้ไม่เกิน 700 KB ไม่ได้');
}
