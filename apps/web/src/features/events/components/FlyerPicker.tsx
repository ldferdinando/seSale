"use client";

import { AlertCircle, ImagePlus, Loader2, Trash2 } from "lucide-react";
import { useRef, useState } from "react";

import { ImageDropZone } from "@/components/ImageDropZone";
import { Button } from "@/components/ui/button";
import { LocalFlyerPreview } from "@/features/events/components/LocalFlyerPreview";
import { FLYER_FORMAT_NOTE, FLYER_MODERATION_NOTE } from "@/features/events/lib/flyer";
import {
  ACCEPTED_IMAGE_EXTENSIONS,
  ACCEPTED_IMAGE_TYPES,
  MAX_IMAGE_SIZE_BYTES,
  validateImageFile,
} from "@/lib/image-file";
import { shrinkImage } from "@/lib/shrink-image";

interface FlyerPickerProps {
  file: File | null;
  onChange: (file: File | null) => void;
  /** El flyer que sube un admin queda aprobado directo: para él el aviso de
   * revisión no corresponde. */
  showModerationNote: boolean;
  /** Avisa mientras se achica una foto pesada: hasta que termine, el
   * formulario no tiene que dejar avanzar (el flyer se perdería). */
  onProcessingChange: (processing: boolean) => void;
}

/**
 * Campo "Flyer" del alta de evento: solo elige el archivo (no sube nada). La
 * subida la hace PublishEventButton recién cuando el evento ya existe. Una
 * foto que supera el máximo se achica acá (ver lib/shrink-image.ts).
 */
export function FlyerPicker({ file, onChange, showModerationNote, onProcessingChange }: FlyerPickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  function setProcessing(processing: boolean) {
    setIsProcessing(processing);
    onProcessingChange(processing);
  }

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0];
    // Se limpia siempre para que volver a elegir el mismo archivo (después de
    // quitarlo o de un error) dispare `change` otra vez.
    event.target.value = "";
    if (!picked) return;

    setError(null);
    let candidate = picked;
    // Solo formatos aceptados: el resto se rechaza igual que antes.
    if (ACCEPTED_IMAGE_TYPES.includes(picked.type) && picked.size > MAX_IMAGE_SIZE_BYTES) {
      setProcessing(true);
      try {
        candidate = await shrinkImage(picked);
      } catch {
        setError("No pudimos achicar la foto. Probá con otra que pese menos de 5MB.");
        return;
      } finally {
        setProcessing(false);
      }
    }

    const validationError = validateImageFile(candidate);
    setError(validationError);
    // Un archivo inválido no pisa el que ya estaba elegido.
    if (!validationError) onChange(candidate);
  }

  return (
    <div className="flex flex-col gap-2" data-testid="flyer-picker">
      <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-ink-3">
        <ImagePlus className="h-3 w-3 text-primary" aria-hidden />
        Flyer <span className="font-normal text-ink-5">(opcional)</span>
      </p>

      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_IMAGE_EXTENSIONS}
        className="hidden"
        onChange={handleFileChange}
        aria-label="Archivo del flyer"
        data-testid="flyer-file-input"
      />

      {file ? (
        <div className="flex flex-col gap-2">
          <LocalFlyerPreview file={file} />
          <div className="flex gap-2">
            <Button type="button" variant="outline" disabled={isProcessing} onClick={() => inputRef.current?.click()}>
              Cambiar
            </Button>
            <Button
              type="button"
              variant="outline"
              className="text-destructive"
              disabled={isProcessing}
              onClick={() => {
                setError(null);
                onChange(null);
              }}
            >
              <Trash2 className="mr-1.5 h-4 w-4" aria-hidden />
              Quitar
            </Button>
          </div>
        </div>
      ) : (
        !isProcessing && (
          <ImageDropZone label="Elegir flyer (JPG, PNG o WEBP)" onClick={() => inputRef.current?.click()} />
        )
      )}

      {isProcessing && (
        <p role="status" className="flex items-center gap-1.5 text-xs font-semibold text-ink-3">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden />
          Preparando la foto...
        </p>
      )}

      {error && (
        <p role="alert" className="flex items-center gap-1.5 text-xs text-destructive">
          <AlertCircle className="h-3.5 w-3.5" aria-hidden />
          {error}
        </p>
      )}

      <p className="text-xs text-ink-5">Recomendado: vertical {FLYER_FORMAT_NOTE}</p>
      {showModerationNote && <p className="text-xs text-ink-4">{FLYER_MODERATION_NOTE}</p>}
    </div>
  );
}
