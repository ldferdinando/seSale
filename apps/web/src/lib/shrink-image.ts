/**
 * Achica en el navegador una foto que supera el tamaño máximo de subida (las
 * de celular suelen pesar 5-12 MB). Mismas medidas que el backend
 * (`optimize_image` en apps/api/app/core/storage.py): 1080 px de ancho y alto
 * de hasta el doble, sin agrandar nunca.
 *
 * Sale en JPEG y no en WebP porque Safari no codifica WebP desde canvas. JPEG
 * no tiene transparencia: el fondo de un PNG transparente queda blanco.
 */
const MAX_WIDTH = 1080;
const MAX_HEIGHT = MAX_WIDTH * 2;
const JPEG_QUALITY = 0.85;

export async function shrinkImage(file: File): Promise<File> {
  // "from-image": respeta la orientación EXIF (fotos verticales del celular).
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, MAX_WIDTH / bitmap.width, MAX_HEIGHT / bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);

    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas no disponible");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
    if (!blob) throw new Error("No se pudo generar la imagen");
    return new File([blob], `${file.name.replace(/\.[^.]+$/, "")}.jpg`, { type: "image/jpeg" });
  } finally {
    bitmap.close();
  }
}
