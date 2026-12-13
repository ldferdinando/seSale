import { ArrowLeft } from "lucide-react";
import Link from "next/link";

import { PublishFlow } from "@/features/events/components/PublishFlow";

interface PublicarEventoPageProps {
  // Feature "Duplicar evento": `?duplicar=<id>` precarga el formulario con
  // los datos del evento original — ver MyEventsView/AdminEventsPanel.
  searchParams: Promise<{ duplicar?: string }>;
}

export default async function PublicarEventoPage({ searchParams }: PublicarEventoPageProps) {
  const { duplicar } = await searchParams;

  return (
    <main className="container mx-auto flex max-w-2xl flex-col gap-6 py-6">
      <header className="flex flex-col gap-4">
        <Link href="/" className="flex items-center gap-3 border-b border-border pb-3 text-ink-3">
          <ArrowLeft className="h-5 w-5 text-primary" aria-hidden />
          <span className="text-sm font-medium">Volver</span>
        </Link>
        <div className="flex flex-col gap-1 px-1">
          <h1 className="text-2xl font-black tracking-tight">{duplicar ? "Duplicar evento" : "Publicar evento"}</h1>
          <p className="text-sm text-ink-4">
            {duplicar
              ? "Revisá los datos, elegí la nueva fecha y hora, y editá lo que haga falta."
              : "Tu evento se publica al instante, sin esperar aprobación. Si subís un flyer, pasa por una revisión rápida antes de mostrarse."}
          </p>
        </div>
      </header>

      <PublishFlow duplicateFromEventId={duplicar} />
    </main>
  );
}
