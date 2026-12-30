"use client";

import { useObjectUrl } from "@/hooks/useObjectUrl";

/** Vista previa 4:5 de un flyer elegido en el dispositivo y todavía no
 * subido. */
export function LocalFlyerPreview({ file }: { file: File }) {
  const url = useObjectUrl(file);
  if (!url) return null;

  return (
    // `blob:` local: no hay nada que optimizar del lado de next/image.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt="Vista previa del flyer"
      className="aspect-[1080/1350] w-full max-w-[280px] rounded-xl border border-border object-cover"
    />
  );
}
