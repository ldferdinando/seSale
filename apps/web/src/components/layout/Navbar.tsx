"use client";

import { ChevronRight, LogOut, MapPin, Shield, User } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Logo } from "@/components/Logo";
import { ThemeToggleButton } from "@/components/layout/ThemeToggleButton";
import { useCities } from "@/features/auth/hooks/useCities";
import { useCurrentUser } from "@/features/auth/hooks/useCurrentUser";
import { useLogout } from "@/features/auth/hooks/useLogout";
import { useActiveCity } from "@/hooks/useActiveCity";
import { citiesSummary } from "@/lib/city-selection";
import { cn } from "@/lib/utils";

const OPTION_CLASS =
  "flex min-h-10 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-sm text-foreground hover:bg-surface-5";

function CityOption({ label, checked, onChange }: { label: ReactNode; checked: boolean; onChange: () => void }) {
  return (
    <label className={OPTION_CLASS}>
      <input type="checkbox" checked={checked} onChange={onChange} className="h-4 w-4 flex-shrink-0 accent-[#E91E8C]" />
      {label}
    </label>
  );
}

/** Selector de una o varias ciudades. "Todas" y las casillas individuales se
 * excluyen: marcar "Todas" desmarca el resto, marcar una ciudad desmarca
 * "Todas" y desmarcar la última vuelve a "Todas". */
function CitySelector() {
  const { selectedCities, isAll, isReady, isLocating, toggleCity, selectAll, resetToDetected } = useActiveCity();
  const { data: cities } = useCities();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    panelRef.current?.querySelector("input")?.focus();
    function closeOnOutsidePress(e: PointerEvent) {
      if (!containerRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", closeOnOutsidePress);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePress);
  }, [open]);

  if (!isReady) {
    return (
      <div
        data-testid="city-selector-skeleton"
        className="h-10 w-[92px] animate-pulse rounded-full border border-border bg-card"
        aria-hidden
      />
    );
  }

  function close() {
    setOpen(false);
    buttonRef.current?.focus();
  }

  return (
    <div
      ref={containerRef}
      // En celular el panel ocupa el ancho del nav (no queda cortado según
      // dónde caiga el botón); desde `sm` cuelga del botón.
      className="sm:relative"
      onKeyDown={(e) => {
        if (open && e.key === "Escape") close();
      }}
      onBlur={(e) => {
        // Salir con Tab lo cierra. Sin `relatedTarget` (clic en algo no
        // enfocable) no se toca: de eso se ocupa el pointerdown de afuera.
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="flex min-h-10 items-center gap-[7px] rounded-full border border-[#E91E8C55] bg-card px-3.5 text-[13px] font-semibold text-ink-2"
      >
        <MapPin className="h-3.5 w-3.5 text-primary" aria-hidden />
        <span className="sr-only">Ciudades: </span>
        {selectedCities.length === 1 && !isAll && <span aria-hidden>{selectedCities[0].emoji}</span>}
        {citiesSummary(selectedCities, isAll)}
        <ChevronRight className={`h-2.5 w-2.5 rotate-90 transition-transform ${open ? "-scale-y-100" : ""}`} aria-hidden />
      </button>

      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Elegir ciudades"
          className="absolute inset-x-4 top-full z-50 max-h-[60vh] overflow-y-auto rounded-xl border border-border bg-card p-1.5 shadow-lg sm:inset-x-auto sm:right-0 sm:top-[calc(100%+6px)] sm:min-w-[230px]"
        >
          <fieldset>
            <legend className="sr-only">Ciudades a mostrar</legend>
            <CityOption label={<span className="font-semibold">Todas las ciudades</span>} checked={isAll} onChange={selectAll} />
            <div className="my-1 h-px bg-border" />
            {(cities ?? []).map((city) => (
              <CityOption
                key={city.id}
                label={
                  <span className="flex items-center gap-1.5">
                    <span aria-hidden>{city.emoji}</span>
                    {city.name}
                  </span>
                }
                checked={!isAll && selectedCities.some((selected) => selected.id === city.id)}
                onChange={() => toggleCity(city)}
              />
            ))}
          </fieldset>

          <div className="my-1 h-px bg-border" />

          <button
            type="button"
            onClick={() => {
              resetToDetected();
              close();
            }}
            disabled={isLocating}
            className="flex min-h-10 w-full items-center gap-1.5 rounded-lg px-2.5 text-left text-sm font-semibold text-brand-pinkText hover:bg-surface-5 disabled:opacity-60"
          >
            {isLocating ? "📍 Detectando ubicación…" : "📍 Detectar mi ubicación"}
          </button>
          <button
            type="button"
            onClick={close}
            className="mt-1 flex min-h-10 w-full items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground"
          >
            Listo
          </button>
        </div>
      )}
    </div>
  );
}

export function Navbar() {
  const { data: currentUser } = useCurrentUser();
  const router = useRouter();
  const pathname = usePathname();
  const logout = useLogout();
  // Punto 12 (layout centrado desktop): /admin queda afuera, ver AppShell.tsx.
  const isAdmin = pathname?.startsWith("/admin") ?? false;

  async function handleLogout() {
    try {
      await logout.mutateAsync();
    } catch {
      // El estado local se limpia igual en onSettled de useLogout.
    }
    router.push("/");
  }

  return (
    <header
      // Lo mide scrollToResults para no dejar los resultados debajo del nav.
      data-sticky-header
      className={cn(
        // Etapa "Logo: variante para modo oscuro": el nav ya no fuerza
        // fondo claro fijo (ver `.sesale-navbar-fixed-light`, eliminado de
        // globals.css) — el logo ahora tiene variante blanca para tema
        // oscuro (`Logo.tsx`), así que el nav puede seguir el tema activo
        // de la app como el resto de la UI, igual que en seSALE.html.
        "sticky top-0 z-50 border-b border-border bg-background",
        // `w-full` es necesario acá, no solo decorativo: <body> es un flex
        // container (`flex flex-col`, ver app/layout.tsx) y este <header>
        // es un flex item — con `mx-auto` solo (sin `width` explícito) un
        // flex item se encoge a su contenido en el eje cruzado en vez de
        // estirarse, así que `max-w-[560px]` nunca llegaba a aplicarse de
        // verdad (quedaba angosto, ~420px). `AppShell` ya tenía `w-full`
        // por la misma razón; a `BottomNav` no le hacía falta porque es
        // `fixed inset-x-0` (fuera del flujo, otro cálculo de ancho).
        !isAdmin && "md:mx-auto md:w-full md:max-w-[560px]",
      )}
    >
      {/* Bug real reportado por la usuaria (Etapa 9b): este contenedor tenía
          overflow-hidden pensado solo para contener el fondo de puntos y la
          línea de degradé de abajo (ambos ya están pineados con inset-0 /
          inset-x-0 bottom-0, no necesitan overflow-hidden para no
          desbordar) — pero de paso clipeaba el dropdown de CitySelector
          (absolute, ~200px de alto) contra los ~104px de este contenedor
          (72px hasta la etapa TIPO A de seSALE_v2.html),
          dejando visible solo una tira de ~40px del menú. El mecanismo del
          selector (abrir/elegir/persistir/refiltrar eventos) funcionaba
          bien — el problema era 100% visual, invisible en el árbol de
          accesibilidad (por eso el diagnóstico anterior, hecho sin abrir el
          navegador de verdad, no lo detectó). No agregar overflow-hidden
          acá de nuevo sin envolver únicamente los dos divs decorativos. */}
      <div className="relative min-h-[104px]">
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              "radial-gradient(circle at 1px 1px, rgba(255,255,255,.05) 1px, transparent 1px)",
            backgroundSize: "16px 16px",
          }}
          aria-hidden
        />
        <div className="absolute inset-x-0 bottom-0 h-[2px] bg-gradient-to-r from-primary to-transparent" />
        <div className="container mx-auto flex min-h-[104px] max-w-2xl flex-wrap items-end justify-between gap-2 px-4 py-2">
          <Link href="/">
            <Logo />
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            <ThemeToggleButton />
            <CitySelector />

            <Link
              href="/que-es-sesale"
              className="text-[11px] font-semibold text-ink-4 underline-offset-2 hover:text-ink-2 hover:underline"
            >
              ¿Qué es seSALE?
            </Link>

            {currentUser && (
              <>
                <Link
                  href="/mi-cuenta"
                  className="flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-xs font-bold text-foreground"
                >
                  <User className="h-3.5 w-3.5 text-primary" aria-hidden />
                  {currentUser.public_name || currentUser.email}
                </Link>

                <Link
                  href="/publicar"
                  className="flex items-center gap-1.5 rounded-full bg-primary px-3.5 py-1.5 text-xs font-bold text-primary-foreground"
                >
                  Publicar evento
                </Link>

                {currentUser.role === "admin" && (
                  <Link
                    href="/admin"
                    className="flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-xs font-bold text-foreground"
                  >
                    <Shield className="h-3.5 w-3.5 text-primary" aria-hidden />
                    Panel admin
                  </Link>
                )}

                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={logout.isPending}
                  className="flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-xs font-bold text-ink-2"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden />
                  Cerrar sesión
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
