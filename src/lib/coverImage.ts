/** Visuel d'un projet : la photo choisie, réduite à 900 px de large en JPEG (≈ 100 à 250 Ko en data URL). */
export async function shrinkImage(file: File, width = 900, quality = 0.78): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, width / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image illisible.');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  // Rarement trop lourde (photo très détaillée) : on baisse la qualité.
  for (let q = quality; q > 0.3; q -= 0.15) {
    const url = canvas.toDataURL('image/jpeg', q);
    if (url.length <= 380_000) return url;
  }
  throw new Error('Image trop lourde.');
}
