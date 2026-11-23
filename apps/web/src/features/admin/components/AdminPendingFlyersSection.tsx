"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { useAdminPendingFlyers } from "@/features/events/hooks/useAdminPendingFlyers";
import { useApproveEventFlyer } from "@/features/events/hooks/useApproveEventFlyer";
import { useRejectEventFlyer } from "@/features/events/hooks/useRejectEventFlyer";
import { resolveMediaUrl } from "@/lib/media";

/**
 * Flyers de eventos esperando revisión — Etapa "publicación libre +
 * moderación de flyers" (ver a_revisar.md). Cualquier evento puede subir
 * un flyer; el que sube el organizador dueño queda acá hasta que el
 * admin lo apruebe o rechace. No se muestra nada si no hay pendientes.
 */
export function AdminPendingFlyersSection() {
  const { data: events, isLoading } = useAdminPendingFlyers();
  const approve = useApproveEventFlyer();
  const reject = useRejectEventFlyer();
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  if (isLoading || !events || events.length === 0) return null;

  function handleReject(eventId: string) {
    reject.mutate(
      { eventId, reason: reason.trim() || null },
      { onSuccess: () => { setRejectingId(null); setReason(""); } },
    );
  }

  return (
    <section className="flex flex-col gap-3" data-testid="admin-pending-flyers-section">
      <h3 className="px-1 text-sm font-bold text-foreground">
        Flyers pendientes de revisión ({events.length})
      </h3>
      <div className="flex flex-col gap-3">
        {events.map((event) => {
          const flyerUrl = resolveMediaUrl(event.flyer_pending_url);
          return (
            <Card key={event.id} data-testid="pending-flyer-row">
              <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start">
                {flyerUrl && (
                  // eslint-disable-next-line @next/next/no-img-element -- preview chico, no vale la pena next/image
                  <img
                    src={flyerUrl}
                    alt={`Flyer pendiente de ${event.title}`}
                    className="h-32 w-auto flex-shrink-0 rounded-lg object-cover"
                  />
                )}
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <p className="text-sm font-bold text-foreground">{event.title}</p>
                  <p className="text-xs text-ink-4">{event.organizer_public_name}</p>

                  {rejectingId === event.id ? (
                    <div className="flex flex-col gap-2">
                      <Textarea
                        aria-label={`Motivo del rechazo — ${event.title}`}
                        placeholder="Motivo (opcional, se le muestra al organizador)"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        className="text-sm"
                      />
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="bg-destructive/15 text-destructive"
                          disabled={reject.isPending}
                          onClick={() => handleReject(event.id)}
                        >
                          Confirmar rechazo
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => { setRejectingId(null); setReason(""); }}
                        >
                          Cancelar
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        disabled={approve.isPending}
                        onClick={() => approve.mutate(event.id)}
                      >
                        Aprobar
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="bg-destructive/15 text-destructive"
                        onClick={() => { setRejectingId(event.id); setReason(""); }}
                      >
                        Rechazar
                      </Button>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </section>
  );
}
