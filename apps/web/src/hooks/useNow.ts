import { useEffect, useState } from "react";

/** Hora actual del navegador, actualizada cada minuto: una pantalla que
 * queda abierta no puede seguir diciendo "En curso" de algo que terminó. */
export function useNow(intervalMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}
