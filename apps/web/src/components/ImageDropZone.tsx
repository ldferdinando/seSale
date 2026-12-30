import { Upload } from "lucide-react";

interface ImageDropZoneProps {
  label: string;
  onClick: () => void;
}

/** Zona vacía "elegir una imagen" — compartida por MediaUpload (subida
 * directa a una entidad que ya existe) y FlyerPicker (alta de evento). */
export function ImageDropZone({ label, onClick }: ImageDropZoneProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid="media-drop-zone"
      className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-surface-4 bg-surface-2 px-4 py-8 text-center text-ink-3 transition-colors hover:border-primary/60 hover:text-foreground"
    >
      <Upload className="h-6 w-6 text-primary" aria-hidden />
      <span className="text-xs font-bold">{label}</span>
    </button>
  );
}
