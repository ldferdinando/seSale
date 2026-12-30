"use client";

import Link from "next/link";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useCreateEvent } from "@/features/events/hooks/useCreateEvent";
import { useDuplicateEvent } from "@/features/events/hooks/useDuplicateEvent";
import { useUploadEventFlyer } from "@/features/events/hooks/useUploadEventFlyer";
import type { Event, EventCreateInput } from "@/features/events/types";
import { ApiError } from "@/lib/api-client";

/** "editable": se puede volver al formulario. "publishing": hay un alta en
 * curso. "published": el evento ya existe — volver al formulario y publicar
 * de nuevo lo duplicaría. */
export type PublishState = "editable" | "publishing" | "published";

export interface PublishResult {
  /** El flyer subió y quedó esperando aprobación. */
  flyerPending: boolean;
}

function flyerErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 429) return "Hubo demasiados intentos seguidos. Esperá un minuto y reintentá.";
    if (err.status === 400 || err.status === 422) return err.message;
  }
  return "Revisá tu conexión y reintentá.";
}

interface PublishEventButtonProps {
  payload: EventCreateInput;
  /** Flyer elegido en el formulario: se sube apenas el evento existe. */
  flyer?: File | null;
  /** Feature "Duplicar evento": si viene, publicar llama a
   * POST /api/events/{id}/duplicate en vez de POST /api/events. */
  duplicateFromEventId?: string;
  onPublished: (event: Event, result: PublishResult) => void;
  onStateChange?: (state: PublishState) => void;
}

/**
 * Último paso del resumen del evento — Etapa "publicación libre"
 * reemplaza a `EventPlanChooser` (ver a_revisar.md): ya no hay planes
 * pagos que elegir al publicar, el evento se publica de inmediato (sin
 * revisión previa). El flyer sí necesita aprobación.
 *
 * Publicar son dos pasos: crear el evento y, si hay archivo, subir el flyer
 * con el id recién creado. Si falla el segundo, el evento queda publicado y
 * solo se reintenta la subida: `createdEvent` impide volver a crearlo.
 */
export function PublishEventButton({
  payload,
  flyer,
  duplicateFromEventId,
  onPublished,
  onStateChange,
}: PublishEventButtonProps) {
  const createEvent = useCreateEvent();
  const duplicateEvent = useDuplicateEvent(duplicateFromEventId ?? "");
  const uploadFlyer = useUploadEventFlyer();
  // Ref además del estado: corta un segundo clic que llegue antes del
  // re-render que deshabilita el botón.
  const inFlightRef = useRef(false);
  const [phase, setPhase] = useState<"idle" | "publishing" | "uploading">("idle");
  const [createdEvent, setCreatedEvent] = useState<Event | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flyerError, setFlyerError] = useState<string | null>(null);

  // Si todo sale bien no se vuelve a "idle": el botón sigue deshabilitado
  // hasta que termine la redirección.
  async function finish(event: Event) {
    if (!flyer) {
      onPublished(event, { flyerPending: false });
      return;
    }
    setPhase("uploading");
    try {
      const result = await uploadFlyer.mutateAsync({ eventId: event.id, file: flyer });
      onPublished(event, { flyerPending: result.flyer_status === "pending" });
    } catch (err) {
      setFlyerError(flyerErrorMessage(err));
      setPhase("idle");
      inFlightRef.current = false;
    }
  }

  async function handlePublish() {
    if (inFlightRef.current || createdEvent) return;
    inFlightRef.current = true;
    setError(null);
    setPhase("publishing");
    onStateChange?.("publishing");

    let event: Event;
    try {
      event = duplicateFromEventId
        ? await duplicateEvent.mutateAsync({ ...payload, plan: "gratis" })
        : await createEvent.mutateAsync({ ...payload, plan: "gratis" });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "No pudimos publicar el evento.");
      setPhase("idle");
      inFlightRef.current = false;
      onStateChange?.("editable");
      return;
    }

    setCreatedEvent(event);
    onStateChange?.("published");
    await finish(event);
  }

  async function handleRetry() {
    if (inFlightRef.current || !createdEvent) return;
    inFlightRef.current = true;
    await finish(createdEvent);
  }

  if (createdEvent && flyerError) {
    return (
      <div className="flex flex-col gap-3">
        <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3">
          <p className="text-sm font-semibold text-foreground">Tu evento se publicó, pero no pudimos subir el flyer.</p>
          <p className="text-xs text-ink-3">{flyerError}</p>
        </div>
        <Button type="button" disabled={phase !== "idle"} onClick={handleRetry} className="h-11 w-full rounded-xl">
          {phase === "uploading" ? "Subiendo flyer..." : "Reintentar subir el flyer"}
        </Button>
        {phase === "idle" && (
          <Button asChild variant="outline" className="h-11 w-full rounded-xl">
            <Link href={`/eventos/${createdEvent.id}/editar`}>Subirlo después desde &quot;Editar&quot;</Link>
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <Button type="button" disabled={phase !== "idle"} onClick={handlePublish} className="h-11 w-full rounded-xl">
        {phase === "uploading" ? "Subiendo flyer..." : phase === "publishing" ? "Publicando..." : "Publicar evento"}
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
