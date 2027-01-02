/**
 * Lo que depende de "qué hora es" sobre un evento. El intervalo real
 * [starts_at, ends_at) lo calcula el backend (app/core/timezone.py); acá
 * solo se lo compara contra la hora del navegador.
 */
import { differenceInCalendarDays, parseISO } from "date-fns";
import { fromZonedTime, toZonedTime } from "date-fns-tz";

import type { Event } from "@/features/events/types";
import { ARGENTINA_TZ, formatEventTime } from "@/lib/date-helpers";

// De noche el banner pasa de "¿Qué hay hoy?" a "Ahora".
const NIGHT_START_HOUR = 20;
const NIGHT_END_HOUR = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

type Interval = Pick<Event, "starts_at" | "ends_at">;

export function isNightTime(now: Date): boolean {
  const hour = toZonedTime(now, ARGENTINA_TZ).getHours();
  return hour >= NIGHT_START_HOUR || hour < NIGHT_END_HOUR;
}

/** Las próximas 07:00 hora argentina: hasta ahí llega "esta noche". */
function nextNightEnd(now: Date): Date {
  const local = toZonedTime(now, ARGENTINA_TZ);
  if (local.getHours() >= NIGHT_END_HOUR) local.setDate(local.getDate() + 1);
  local.setHours(NIGHT_END_HOUR, 0, 0, 0);
  return fromZonedTime(local, ARGENTINA_TZ);
}

export function isOngoing(event: Interval, now: Date): boolean {
  const time = now.getTime();
  return Date.parse(event.starts_at) <= time && time < Date.parse(event.ends_at);
}

/** Filtro "Ahora": en curso, o empieza antes de que termine esta noche. */
export function isOnTonight(event: Interval, now: Date): boolean {
  return Date.parse(event.ends_at) > now.getTime() && Date.parse(event.starts_at) < nextNightEnd(now).getTime();
}

/**
 * Texto del badge "En curso", o `null` si no está en curso. La hora de
 * cierre solo se muestra si la cargó el organizador y cae dentro de las
 * próximas 24 h (en un evento de varios días "hasta 23:00" sería ambiguo).
 */
export function ongoingLabel(event: Interval & Pick<Event, "time_end">, now: Date): string | null {
  if (!isOngoing(event, now)) return null;
  if (!event.time_end || Date.parse(event.ends_at) - now.getTime() > DAY_MS) return "En curso";
  return `En curso · hasta ${formatEventTime(event.ends_at)}`;
}

/**
 * "Día 2 de 3" para un evento de varios días mirado desde `day`
 * ("YYYY-MM-DD"); "3 días" si ese día está fuera del evento; `null` si el
 * evento es de un solo día (un cruce de medianoche lo es).
 */
export function multiDayLabel(event: Pick<Event, "date" | "last_day">, day: string): string | null {
  if (!event.last_day || event.last_day <= event.date) return null;
  const total = differenceInCalendarDays(parseISO(event.last_day), parseISO(event.date)) + 1;
  if (day < event.date || day > event.last_day) return `${total} días`;
  return `Día ${differenceInCalendarDays(parseISO(day), parseISO(event.date)) + 1} de ${total}`;
}

/** Desde esta hora se sugiere cargar la hora de fin (alta y edición). */
export const LATE_START_TIME = "20:00";
/** Un cruce de medianoche más largo que esto suele ser un error de tipeo. */
export const LONG_OVERNIGHT_MINUTES = 12 * 60;

/** Duración de un evento "HH:mm" → "HH:mm" que termina al día siguiente. */
export function overnightDurationMinutes(time: string, timeEnd: string): number {
  const toMinutes = (value: string) => {
    const [hours, minutes] = value.split(":").map(Number);
    return hours * 60 + minutes;
  };
  return 24 * 60 - toMinutes(time) + toMinutes(timeEnd);
}

/** "21 horas", "20 horas y 30 minutos". */
export function durationLabel(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes ? `${hours} horas y ${minutes} minutos` : `${hours} horas`;
}
