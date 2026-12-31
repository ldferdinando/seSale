"""Helpers de timezone para Argentina (UTC-3, sin horario de verano).

El resto de la app almacena `date`/`date_end` como el día de negocio en Argentina
(no se convierte) y `time`/`time_end` en UTC. Estos helpers evitan
hardcodear el offset y centralizan la conversión.
"""

from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

ARGENTINA_TZ = ZoneInfo("America/Argentina/Buenos_Aires")
_UTC = ZoneInfo("UTC")


def argentina_now() -> datetime:
    """Momento actual, aware, en hora Argentina."""
    return datetime.now(ARGENTINA_TZ)


def argentina_today() -> date:
    """Fecha de hoy en Argentina (no la fecha UTC del servidor)."""
    return argentina_now().date()


def utc_time_to_argentina(event_date: date, value: time) -> time:
    """Convierte una hora almacenada en UTC a hora Argentina.

    `event_date` solo se usa como referencia para armar el datetime a
    convertir — no afecta el resultado ya que Argentina no tiene DST.
    """
    utc_dt = datetime.combine(event_date, value, tzinfo=_UTC)
    return utc_dt.astimezone(ARGENTINA_TZ).time()


# Criterio único "¿a qué día pertenece un evento?" — ver a_revisar.md,
# sección "Fix producción — evento nocturno en el día equivocado".
#
# `Event.date`/`Event.date_end` son SIEMPRE el día de negocio en Argentina
# (lo que eligió la persona en el calendario), mientras que `time`/
# `time_end` son horas UTC. Nunca combinar `date` + `time` directo como si
# fueran del mismo huso: para ART >= 21:00 la hora UTC ya es del día
# siguiente. Estos helpers arman el instante real (aware, en hora
# Argentina) a partir de ese par mixto.


def event_local_datetime(business_day: date, utc_time: time) -> datetime:
    """Instante (aware, ART) de `business_day` (día ART) a la hora `utc_time`.

    Ej.: (sábado 17/10, 01:00 UTC) -> sábado 17/10 22:00 ART. Argentina no
    tiene DST, así que la hora local no depende del día de referencia.
    """
    local_time = utc_time_to_argentina(business_day, utc_time)
    return datetime.combine(business_day, local_time, tzinfo=ARGENTINA_TZ)


def event_end_datetime(
    event_date: date, time_start: time, date_end: date | None, time_end: time | None
) -> datetime:
    """Instante (aware, ART) en que termina un evento. Es el único cálculo
    del fin: el intervalo real del evento es [inicio, fin), con inicio =
    `event_local_datetime(event_date, time_start)`.

    - `time_end=None` (hora de fin opcional) -> 00:00 ART del día siguiente
      a `date_end` (o a `event_date`). No se asume ninguna duración: quien
      quiere que termine de madrugada carga la hora de fin.
    - Con `time_end`, sobre `date_end` (o `event_date`).
    - Si la fecha de fin es la del inicio (o no hay) y la hora de fin no es
      posterior a la de inicio, el evento cruza la medianoche: termina al
      día siguiente (sáb 22:00 -> "03:00" es dom 03:00).
    """
    effective_date_end = date_end or event_date
    if time_end is None:
        return datetime.combine(effective_date_end + timedelta(days=1), time(0, 0), tzinfo=ARGENTINA_TZ)
    end = event_local_datetime(effective_date_end, time_end)
    if effective_date_end == event_date and end <= event_local_datetime(event_date, time_start):
        end += timedelta(days=1)
    return end


# Una noche que termina hasta esta hora sigue siendo del día anterior: no
# suma un día al evento (mismo corte diurno/nocturno de core/moment.py).
NIGHT_END: time = time(7, 0)


def event_last_day(event_date: date, ends_at: datetime) -> date:
    """Último día de negocio que abarca un evento que termina en `ends_at`.

    Sáb 22:00 -> dom 03:00 abarca solo el sábado; un festival del 1 18:00 al
    3 23:00 abarca 1, 2 y 3.
    """
    shifted = ends_at - timedelta(hours=NIGHT_END.hour, microseconds=1)
    return max(event_date, shifted.date())


def event_has_ended(
    event_date: date, time_start: time, date_end: date | None, time_end: time | None, now: datetime
) -> bool:
    """`now` es un datetime aware (cualquier huso). El fin es exclusivo."""
    return event_end_datetime(event_date, time_start, date_end, time_end) <= now


# Hora UTC a la que empieza el día en Argentina (03:00 UTC = 00:00 ART).
# Las horas UTC menores a esta corresponden a la noche (21:00–23:59 ART)
# del mismo día de negocio — se usa para ordenar por hora local en SQL.
ARGENTINA_DAY_START_UTC: time = (
    datetime.combine(date(2000, 1, 1), time(0, 0), tzinfo=ARGENTINA_TZ).astimezone(_UTC).time()
)
