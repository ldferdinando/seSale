"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useCreateEvent } from "@/features/events/hooks/useCreateEvent";
import { useDuplicateEvent } from "@/features/events/hooks/useDuplicateEvent";
import type { Event, EventCreateInput } from "@/features/events/types";
import { ApiError } from "@/lib/api-client";

interface PublishEventButtonProps {
  payload: EventCreateInput;
  /** Feature "Duplicar evento": si viene, publicar llama a
   * POST /api/events/{id}/duplicate en vez de POST /api/events. */
  duplicateFromEventId?: string;
  onPublished: (event: Event) => void;
}

/**
 * Último paso del resumen del evento — Etapa "publicación libre"
 * reemplaza a `EventPlanChooser` (ver a_revisar.md): ya no hay planes
 * pagos que elegir al publicar, el evento se publica de inmediato (sin
 * revisión previa). El flyer, si el organizador quiere subir uno después,
 * sí necesita aprobación — ver "Mis eventos"/EventDetailView.
 */
export function PublishEventButton({ payload, duplicateFromEventId, onPublished }: PublishEventButtonProps) {
  const createEvent = useCreateEvent();
  const duplicateEvent = useDuplicateEvent(duplicateFromEventId ?? "");
  const [isPublishing, setIsPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handlePublish() {
    setError(null);
    setIsPublishing(true);
    try {
      const event = duplicateFromEventId
        ? await duplicateEvent.mutateAsync({ ...payload, plan: "gratis" })
        : await createEvent.mutateAsync({ ...payload, plan: "gratis" });
      onPublished(event);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "No pudimos publicar el evento.");
    } finally {
      setIsPublishing(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Button type="button" disabled={isPublishing} onClick={handlePublish} className="h-11 w-full rounded-xl">
        {isPublishing ? "Publicando..." : "Publicar evento"}
      </Button>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <p className="px-1 text-xs text-ink-4">
        Tu evento se publica al instante, sin esperar aprobación. Si subís un flyer, pasa por una revisión rápida
        antes de mostrarse.
      </p>
    </div>
  );
}
