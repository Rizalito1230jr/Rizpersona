// Image helpers (all done in the browser with <canvas>)
export function fileToImage(file) {
  return new Promise((ok, no) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => no(new Error("That file is not an image"));
    img.src = URL.createObjectURL(file);
  });
}

// Shrink a post photo so uploads stay small
export function resizePost(img, max = 1000) {
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * k);
  c.height = Math.round(img.height * k);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85);
}

// Crop to a square, then turn it into a manga-style avatar:
// 4 flat ink tones in the Riz palette + black outlines (Sobel edges).
export function mangaAvatar(img, size = 160) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d");
  const s = Math.min(img.width, img.height);
  ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);

  const data = ctx.getImageData(0, 0, size, size);
  const px = data.data;
  const gray = new Float32Array(size * size);
  for (let i = 0; i < gray.length; i++) gray[i] = 0.3 * px[i * 4] + 0.59 * px[i * 4 + 1] + 0.11 * px[i * 4 + 2];

  const palette = [[13, 13, 18], [70, 28, 130], [138, 43, 226], [235, 228, 255]];
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const i = y * size + x;
      const edge = Math.hypot(gray[i + 1] - gray[i - 1], gray[i + size] - gray[i - size]);
      const tone = gray[i] < 70 ? 0 : gray[i] < 130 ? 1 : gray[i] < 190 ? 2 : 3;
      const [r, g, b] = edge > 40 ? palette[0] : palette[tone];
      px[i * 4] = r; px[i * 4 + 1] = g; px[i * 4 + 2] = b; px[i * 4 + 3] = 255;
    }
  }
  ctx.putImageData(data, 0, 0);
  ctx.strokeStyle = "#8A2BE2";
  ctx.lineWidth = 6;
  ctx.strokeRect(0, 0, size, size);
  return c.toDataURL("image/png");
}
