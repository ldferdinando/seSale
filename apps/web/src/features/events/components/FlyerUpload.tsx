"use client";

import { ImagePlus } from "lucide-react";
import Image from "next/image";

import { MediaUpload } from "@/components/MediaUpload";
import { isOptimizableMediaUrl, resolveMediaUrl } from "@/lib/media";

interface FlyerUploadProps {
  eventId: string;
  flyerUrl: string | null;
  /** Quién puede subir/cambiar/eliminar: el organizador dueño o un admin —
   * Etapa "publicación libre" sacó el requisito de plan (ver
   * a_revisar.md). Si es `false`, solo se muestra el preview de lo que ya
   * haya cargado, sin acciones. */
  canUpload: boolean;
  /** Estado de moderación a mostrarle al organizador (pendiente de
   * aprobación / rechazado, con motivo) — `null`/`undefined` si no hay
   * nada que avisar. `flyerUrl` sigue siendo siempre el aprobado. */
  statusNote?: string | null;
  onChange: () => void;
}

const FLYER_NOTE = "1080×1350px (proporción 4:5, como una publicación de Instagram).";

/**
 * Etapa "Diseño v3" — vuelve a una única zona de subida de flyer (antes
 * dos, desktop/mobile, Etapa 12b): reusa `MediaUpload` (estados vacío /
 * preview / cargando / con imagen).
 */
export function FlyerUpload({ eventId, flyerUrl, canUpload, statusNote, onChange }: FlyerUploadProps) {
  const note = statusNote && (
    <p data-testid="flyer-status-note" className="text-xs font-semibold text-ink-3">
      {statusNote}
    </p>
  );

  if (!canUpload) {
    const resolvedFlyerUrl = resolveMediaUrl(flyerUrl);
    return (
      <div className="flex flex-col gap-2" data-testid="flyer-upload-readonly">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-ink-3">
          <ImagePlus className="h-3.5 w-3.5 text-primary" aria-hidden />
          Flyer del evento
        </p>
        {resolvedFlyerUrl ? (
          <div className="relative aspect-[1080/1350] w-full max-w-[280px] overflow-hidden rounded-xl border border-border">
            <Image
              src={resolvedFlyerUrl}
              alt="Flyer del evento"
              fill
              sizes="280px"
              unoptimized={!isOptimizableMediaUrl(resolvedFlyerUrl)}
              className="object-cover"
            />
          </div>
        ) : (
          <p className="text-xs text-ink-5">Sin imagen cargada.</p>
        )}
        {note}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2" data-testid="flyer-upload">
      <MediaUpload
        type="flyer"
        entityId={eventId}
        currentUrl={flyerUrl}
        onUploadSuccess={onChange}
        onDeleteSuccess={onChange}
      />
      <p className="text-xs text-ink-5">{FLYER_NOTE}</p>
      {note}
    </div>
  );
}
