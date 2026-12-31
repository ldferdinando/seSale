/**
 * Validación en el cliente de una imagen a subir (flyer de evento, portada y
 * banner de gastronomía) — mismos formatos y tamaño que el backend
 * (`validate_flyer_file` en apps/api/app/core/storage.py). Si cambian allá,
 * hay que cambiarlos acá.
 */
export const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
export const ACCEPTED_IMAGE_EXTENSIONS = ".jpg,.jpeg,.png,.webp";
export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;

/** Devuelve el mensaje de error para mostrar, o `null` si el archivo sirve. */
export function validateImageFile(file: File): string | null {
  if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) {
    return "Formato no permitido. Subí un archivo JPG, PNG o WEBP.";
  }
  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    return "El archivo supera el tamaño máximo permitido (5MB).";
  }
  if (file.size === 0) {
    return "El archivo está vacío.";
  }
  return null;
}

export const SHRINK_ERROR_MESSAGE = "No pudimos achicar la foto. Probá con otra que pese menos de 5MB.";
export const PREPARING_PHOTO_MESSAGE = "Preparando la foto...";

/** Foto de un formato aceptado pero más pesada que el máximo: se puede
 * achicar en el navegador (lib/shrink-image.ts) en vez de rechazarla. */
export function needsShrink(file: File): boolean {
  return ACCEPTED_IMAGE_TYPES.includes(file.type) && file.size > MAX_IMAGE_SIZE_BYTES;
}
