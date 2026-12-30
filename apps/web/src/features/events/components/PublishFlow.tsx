"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { EventForm } from "@/features/events/components/EventForm";
import { EventSummaryView } from "@/features/events/components/EventSummaryView";
import { useEvent } from "@/features/events/hooks/useEvent";
import { duplicateEventToFormValues, payloadToFormValues } from "@/features/events/lib/eventPayload";
import type { EventCreateInput } from "@/features/events/types";

type Step = { name: "form"; payload?: EventCreateInput } | { name: "resumen"; payload: EventCreateInput };

interface PublishFlowProps {
  /** Feature "Duplicar evento": id del evento original a precargar. El
   * alta sigue siendo una normal (misma validación) — solo cambia qué
   * endpoint se llama al publicar (ver PublishEventButton). */
  duplicateFromEventId?: string;
}

/**
 * Orquesta el alta de un evento: formulario → resumen → publicar. Ya no hay
 * planes pagos de evento que elegir — PublishEventButton (resumen) siempre
 * publica gratis y de inmediato.
 */
export function PublishFlow({ duplicateFromEventId }: PublishFlowProps) {
  const router = useRouter();
  const [step, setStep] = useState<Step>({ name: "form" });
  // El File no entra en el payload: vive acá para sobrevivir al cambio de
  // paso (EventForm se desmonta al mostrar el resumen).
  const [flyer, setFlyer] = useState<File | null>(null);
  const { data: sourceEvent, isLoading: isLoadingSource } = useEvent(duplicateFromEventId ?? "", {
    enabled: Boolean(duplicateFromEventId),
  });

  if (duplicateFromEventId && isLoadingSource) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-6 w-1/2" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (step.name === "resumen") {
    return (
      <EventSummaryView
        payload={step.payload}
        flyer={flyer}
        duplicateFromEventId={duplicateFromEventId}
        onBack={() => setStep({ name: "form", payload: step.payload })}
        onPublished={(_event, { flyerPending }) =>
          router.push(`/mis-eventos?published=1${flyerPending ? "&flyer=pending" : ""}`)
        }
      />
    );
  }

  const duplicateInitialValues =
    duplicateFromEventId && sourceEvent ? duplicateEventToFormValues(sourceEvent) : undefined;

  return (
    <EventForm
      mode="create"
      initialValues={step.payload ? payloadToFormValues(step.payload) : duplicateInitialValues}
      hideOrganizerPicker={Boolean(duplicateFromEventId)}
      initialOrganizerId={step.payload?.organizer_id}
      flyer={flyer}
      onFlyerChange={setFlyer}
      onContinue={(payload) => setStep({ name: "resumen", payload })}
    />
  );
}
