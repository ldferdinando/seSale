"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { addDays, format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import {
  AlarmClockOff,
  ArrowRight,
  Banknote,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  DollarSign,
  Facebook,
  FileText,
  Globe,
  Info,
  Instagram,
  LayoutGrid,
  Link2,
  Mail,
  MapPin,
  MapPinned,
  MessageCircle,
  Pencil,
  Tag,
  Ticket,
  type LucideIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Calendar as CalendarWidget } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useCities } from "@/features/auth/hooks/useCities";
import { useCurrentUser } from "@/features/auth/hooks/useCurrentUser";
import { CategoryMultiSelect } from "@/features/events/components/CategoryMultiSelect";
import { EventLocationField } from "@/features/events/components/EventLocationField";
import { FlyerPicker } from "@/features/events/components/FlyerPicker";
import { OrganizerPicker } from "@/features/events/components/OrganizerPicker";
import { TimePicker } from "@/features/events/components/TimePicker";
import { useUpdateEvent } from "@/features/events/hooks/useUpdateEvent";
import {
  LATE_START_TIME,
  LONG_OVERNIGHT_MINUTES,
  durationLabel,
  overnightDurationMinutes,
} from "@/features/events/lib/eventTiming";
import { eventFormSchema, type EventFormValues } from "@/features/events/schemas/event-schema";
import type { Event, EventCreateInput, PriceMode, TicketType } from "@/features/events/types";
import { useActiveCity } from "@/hooks/useActiveCity";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";

/** "YYYY-MM-DD" + N días, mismo formato de vuelta. */
function addDaysIso(iso: string, days: number): string {
  return format(addDays(parseISO(iso), days), "yyyy-MM-dd");
}

const TICKET_TYPE_STYLES: { value: TicketType; label: string; icon: LucideIcon }[] = [
  { value: "gratis", label: "Gratis", icon: CheckCircle2 },
  { value: "pago", label: "Pago", icon: Banknote },
  { value: "anticipo", label: "Entrada anticipada", icon: Tag },
];

// Solo aplica a ticket_type="pago" — ver _validate_price_mode en el backend.
const PRICE_MODE_STYLES: { value: PriceMode; label: string; icon: LucideIcon }[] = [
  { value: "fixed", label: "Monto fijo", icon: DollarSign },
  { value: "consultar", label: "Consultar", icon: Info },
  { value: "ver_descripcion", label: "Ver en descripción", icon: FileText },
];

interface FieldErrorProps {
  message?: string;
}

function FieldError({ message }: FieldErrorProps) {
  if (!message) return null;
  return <p className="text-xs text-destructive">{message}</p>;
}

interface FieldLabelProps {
  icon: LucideIcon;
  htmlFor?: string;
  required?: boolean;
  children: React.ReactNode;
}

function FieldLabel({ icon: Icon, htmlFor, required, children }: FieldLabelProps) {
  return (
    <Label htmlFor={htmlFor} className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-ink-3">
      <Icon className="h-3 w-3 text-primary" aria-hidden />
      {children}
      {required && <em className="not-italic text-primary"> *</em>}
    </Label>
  );
}

interface ToggleGridProps<T extends string> {
  options: { value: T; label: string; icon: LucideIcon }[];
  value: T;
  onChange: (value: T) => void;
  columns?: 2 | 3;
}

function ToggleGrid<T extends string>({ options, value, onChange, columns = 2 }: ToggleGridProps<T>) {
  return (
    <div className={cn("grid gap-2", columns === 3 ? "grid-cols-3" : "grid-cols-2")}>
      {options.map((option) => {
        const Icon = option.icon;
        const on = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            className={cn(
              "flex flex-col items-center gap-1.5 rounded-xl px-2 py-3 text-center transition-colors",
              on ? "bg-primary text-primary-foreground" : "bg-surface-5 text-ink-2 hover:bg-surface-6",
            )}
          >
            <Icon className="h-5 w-5" aria-hidden />
            <span className="text-xs font-semibold">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

interface AcquisitionCheckProps {
  icon: LucideIcon;
  iconColor?: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

function AcquisitionCheck({ icon: Icon, iconColor, label, checked, onChange }: AcquisitionCheckProps) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm text-ink-2">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 accent-primary"
      />
      <Icon className="h-3.5 w-3.5" style={{ color: iconColor }} aria-hidden />
      {label}
    </label>
  );
}

interface EventFormProps {
  mode?: "create" | "edit";
  eventId?: string;
  initialValues?: Partial<EventFormValues>;
  onSuccess?: (event: Event) => void;
  /** Modo create: pasa los datos cargados al resumen — la visibilidad
   * (plan) se elige ahí, no en este formulario (Etapa 9b). */
  onContinue?: (payload: EventCreateInput) => void;
  /** Etapa 12a: si viene seteado, el formulario completo queda deshabilitado
   * y se muestra este mensaje — usado por EditarEventoClient.tsx cuando el
   * evento ya pasó (date<=hoy) y quien edita es el organizador dueño, no un
   * admin (el admin siempre puede editar sin restricción). */
  disabledReason?: string;
  /** Feature "Duplicar evento": el organizador de la copia siempre es el
   * del evento original (nunca se reasigna, ni siquiera por un admin), así
   * que el selector de organizador no tiene efecto — se oculta para no
   * confundir a quien lo use pensando que puede cambiarlo. */
  hideOrganizerPicker?: boolean;
  /** Modo create: organizador ya elegido por el admin, para conservarlo al
   * volver del resumen. */
  initialOrganizerId?: string;
  /** Modo create: flyer elegido. El archivo lo guarda PublishFlow, así
   * sobrevive al ir y volver del resumen. Sin `onFlyerChange` no se muestra
   * el campo (la edición usa FlyerUpload, que sube directo). */
  flyer?: File | null;
  onFlyerChange?: (file: File | null) => void;
}

export function EventForm({
  mode = "create",
  eventId,
  initialValues,
  onSuccess,
  onContinue,
  disabledReason,
  hideOrganizerPicker,
  initialOrganizerId,
  flyer = null,
  onFlyerChange,
}: EventFormProps) {
  const updateEvent = useUpdateEvent(eventId ?? "");
  const { data: currentUser } = useCurrentUser();
  const { data: cities } = useCities();
  const { activeCity } = useActiveCity();

  const [organizerId, setOrganizerId] = useState<string | undefined>(initialOrganizerId);
  const [isPreparingFlyer, setIsPreparingFlyer] = useState(false);
  const [showCalendar, setShowCalendar] = useState(false);
  const [showEndCalendar, setShowEndCalendar] = useState(false);
  const [acquisition, setAcquisition] = useState({
    // Etapa 12a: antes era siempre `true` sin input real detrás (ver
    // a_revisar.md) — ahora refleja el valor cargado en edición, igual que
    // el resto de los medios de contacto; en alta arranca abierto (`true`)
    // porque es el canal más usado.
    whatsapp: initialValues ? Boolean(initialValues?.contact_whatsapp) : true,
    instagram: Boolean(initialValues?.contact_instagram),
    facebook: Boolean(initialValues?.contact_facebook),
    web: Boolean(initialValues?.contact_web),
    email: Boolean(initialValues?.contact_email),
    onSite: initialValues?.available_on_site ?? true,
  });

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    trigger,
    formState: { errors, isSubmitting },
  } = useForm<EventFormValues>({
    resolver: zodResolver(eventFormSchema),
    defaultValues: {
      title: "",
      description: "",
      date: "",
      time: "",
      time_end: "",
      date_end: "",
      categories: [],
      city_id: "",
      location_mode: "preset",
      location_id: "",
      location_name: "",
      location_address: "",
      location_text: "",
      ticket_type: "gratis",
      price_mode: "fixed",
      price_at_door: "",
      price_advance: "",
      available_on_site: true,
      contact_whatsapp: "",
      contact_instagram: "",
      contact_facebook: "",
      contact_web: "",
      contact_email: "",
      info_url: "",
      ...initialValues,
    },
  });

  const ticketType = watch("ticket_type");
  const priceMode = watch("price_mode");
  const categories = watch("categories");
  const dateValue = watch("date");
  const dateEndValue = watch("date_end");
  const timeValue = watch("time");
  const timeEndValue = watch("time_end");
  const cityIdValue = watch("city_id");
  const locationMode = watch("location_mode");
  const locationIdValue = watch("location_id");
  const locationNameValue = watch("location_name");
  const locationAddressValue = watch("location_address");
  const locationLatitudeValue = watch("location_latitude");
  const locationLongitudeValue = watch("location_longitude");
  const locationTextValue = watch("location_text");

  const selectedCity = (cities ?? []).find((c) => c.id === cityIdValue);

  // Preselecciona la ciudad activa del usuario apenas está disponible — solo
  // si el formulario todavía no tiene una ciudad cargada (create sin
  // initialValues, o volviendo del resumen sin haberla tocado).
  useEffect(() => {
    if (!cityIdValue && activeCity) {
      setValue("city_id", activeCity.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCity]);

  // true mientras el "día siguiente" de "Fecha fin" lo haya puesto el
  // formulario por la hora de fin (y no la persona): así se puede deshacer
  // si la hora cambia. Al editar un evento ya guardado así, se infiere.
  const autoNextDay = useRef(
    Boolean(
      initialValues?.date &&
        initialValues.date_end === addDaysIso(initialValues.date, 1) &&
        initialValues.time &&
        initialValues.time_end &&
        initialValues.time_end <= initialValues.time &&
        initialValues.time_end <= "07:00",
    ),
  );

  // Etapa 10b — "Fecha fin" en relación a "Fecha inicio" y a las horas:
  // - Hora de fin menor o igual a la de inicio en el mismo día (22:00 →
  //   03:00): el evento cruza la medianoche, "Fecha fin" pasa al día
  //   siguiente. Si la hora deja de cruzar (o se borra), vuelve.
  // - Vacía o anterior a "Fecha inicio": se completa sola.
  // - Cualquier otro valor lo eligió la persona (evento de varios días) y no
  //   se toca.
  //
  // "Hora fin" es opcional (migración 0036 del backend) y NO se
  // autocompleta: sin ella el evento sigue visible hasta las 00:00 de su día.
  useEffect(() => {
    if (!dateValue) return;
    const crossesMidnight = Boolean(timeValue && timeEndValue && timeEndValue <= timeValue);
    const expected = crossesMidnight ? addDaysIso(dateValue, 1) : dateValue;
    const mustFill =
      !dateEndValue ||
      dateEndValue < dateValue ||
      (crossesMidnight && dateEndValue === dateValue) ||
      (autoNextDay.current && dateEndValue !== expected);
    if (!mustFill) return;
    autoNextDay.current = crossesMidnight;
    setValue("date_end", expected);
    // La regla "el fin es posterior al inicio" marca el error en `time_end`:
    // hay que revalidar los dos para que no quede el de la fecha anterior.
    void trigger(["date_end", "time_end"]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateValue, timeValue, timeEndValue]);

  // Fin al día siguiente y más de 12 h: casi siempre es un error de tipeo
  // (21:00 → 18:00), así que se pide confirmación antes de seguir. `key`
  // ata la pregunta a esos horarios: si cambian, deja de aplicar.
  const [longDuration, setLongDuration] = useState<{ key: string; minutes: number } | null>(null);
  const confirmedDuration = useRef<string | null>(null);
  const fixDurationRef = useRef<HTMLButtonElement>(null);
  const spanKey = `${dateValue}|${timeValue}|${dateEndValue}|${timeEndValue}`;
  const askLongDuration = longDuration !== null && longDuration.key === spanKey;

  useEffect(() => {
    if (askLongDuration) fixDurationRef.current?.focus();
  }, [askLongDuration, longDuration]);

  /** `true` si hay que frenar el envío y preguntar. */
  function needsDurationConfirmation(values: EventFormValues): boolean {
    const { date, time, date_end: dateEnd, time_end: timeEnd } = values;
    if (!timeEnd || timeEnd > time || dateEnd !== addDaysIso(date, 1)) return false;
    const minutes = overnightDurationMinutes(time, timeEnd);
    if (minutes <= LONG_OVERNIGHT_MINUTES) return false;
    // En una edición, unos horarios que ya estaban guardados no se repreguntan.
    const unchanged =
      mode === "edit" &&
      initialValues?.date === date &&
      initialValues.time === time &&
      initialValues.date_end === dateEnd &&
      initialValues.time_end === timeEnd;
    const key = `${date}|${time}|${dateEnd}|${timeEnd}`;
    if (unchanged || confirmedDuration.current === key) return false;
    setLongDuration({ key, minutes });
    return true;
  }

  function confirmLongDuration() {
    confirmedDuration.current = longDuration?.key ?? null;
    setLongDuration(null);
    void handleSubmit(onSubmit)();
  }

  async function onSubmit(values: EventFormValues) {
    if (needsDurationConfirmation(values)) return;

    const payload: EventCreateInput = {
      title: values.title,
      description: values.description || undefined,
      date: values.date,
      time: values.time,
      time_end: values.time_end || null,
      date_end: values.date_end,
      categories: values.categories,
      city_id: values.city_id || undefined,
      ...(values.location_mode === "preset"
        ? { location_id: values.location_id || undefined }
        : values.location_mode === "text"
        ? { location_text: values.location_text?.trim() || undefined }
        : {
            location_data: {
              name: values.location_name || undefined,
              address: values.location_address ?? "",
              city_id: values.city_id || activeCity?.id || "",
              latitude: values.location_latitude,
              longitude: values.location_longitude,
            },
          }),
      ticket_type: values.ticket_type,
      price_mode: values.ticket_type === "pago" ? values.price_mode : "fixed",
      // Con "Consultar"/"Ver en la descripción" no se manda monto — el
      // backend rechaza price_at_door junto con un price_mode distinto de
      // "fixed" (ver _validate_price_mode). En una EDICIÓN hace falta mandar
      // `null` explícito (no omitir el campo): el backend solo mira las
      // claves presentes en el payload (`exclude_unset`) y, si no viene
      // price_at_door, compara el price_mode nuevo contra el precio YA
      // guardado en el evento — bug real: editar un evento con precio
      // cargado y pasarlo a "Consultar"/"Ver en descripción" quedaba
      // bloqueado porque el precio viejo seguía ahí (ver a_revisar.md).
      price_at_door:
        values.ticket_type === "pago" && values.price_mode !== "fixed"
          ? mode === "edit"
            ? null
            : undefined
          : values.price_at_door
          ? Number(values.price_at_door)
          : undefined,
      price_advance: values.price_advance ? Number(values.price_advance) : undefined,
      available_on_site: acquisition.onSite,
      contact_whatsapp: acquisition.whatsapp ? values.contact_whatsapp || undefined : undefined,
      contact_instagram: acquisition.instagram ? values.contact_instagram || undefined : undefined,
      contact_facebook: acquisition.facebook ? values.contact_facebook || undefined : undefined,
      contact_web: acquisition.web ? values.contact_web || undefined : undefined,
      contact_email: acquisition.email ? values.contact_email || undefined : undefined,
      info_url: values.info_url || undefined,
      ...(mode === "create" && currentUser?.role === "admin" ? { organizer_id: organizerId } : {}),
    };

    if (mode === "edit") {
      let result: Event;
      try {
        result = await updateEvent.mutateAsync(payload);
      } catch {
        return;
      }
      onSuccess?.(result);
      return;
    }

    // El evento todavía no se publica acá — el resumen (EventSummaryView /
    // PublishEventButton) es donde recién se llama a POST /api/events.
    onContinue?.(payload);
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-5" noValidate>
      {disabledReason && (
        <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm font-semibold text-destructive">
          {disabledReason}
        </p>
      )}
      <fieldset disabled={Boolean(disabledReason)} className="flex flex-col gap-5 disabled:opacity-60">
      {mode === "create" && currentUser?.role === "admin" && !hideOrganizerPicker && (
        <OrganizerPicker value={organizerId} onChange={setOrganizerId} />
      )}

      <div className="flex flex-col gap-1">
        <FieldLabel icon={Pencil} htmlFor="title" required>
          Nombre del evento
        </FieldLabel>
        <Input id="title" {...register("title")} placeholder="Ej: Noche de Jazz en vivo" />
        <FieldError message={errors.title?.message} />
      </div>

      <div className="flex flex-col gap-1">
        <FieldLabel icon={LayoutGrid} required>
          Categorías (hasta 3)
        </FieldLabel>
        <CategoryMultiSelect
          value={categories ?? []}
          onChange={(value) => setValue("categories", value, { shouldValidate: true })}
        />
        <FieldError message={errors.categories?.message} />
      </div>

      {/* Fecha y hora, inicio y fin, van juntas en dos columnas —
          layout de seSALE.html ("Inicio: [fecha][hora] -> Fin: [fecha][hora]"). */}
      <div className="grid grid-cols-2 gap-4">
        <div className="flex flex-col gap-1">
          <FieldLabel icon={Calendar} required>
            Fecha inicio
          </FieldLabel>
          <button
            id="date"
            type="button"
            aria-label="Fecha inicio"
            onClick={() => setShowCalendar((s) => !s)}
            className={cn(
              "flex h-9 items-center rounded-full border border-border bg-card px-4 text-left text-sm",
              dateValue ? "text-foreground" : "text-ink-5",
            )}
          >
            {dateValue ? format(parseISO(dateValue), "d MMM yyyy", { locale: es }) : "Elegir fecha"}
          </button>
          <FieldError message={errors.date?.message} />
        </div>
        <div className="flex flex-col gap-1">
          <FieldLabel icon={Calendar} htmlFor="date_end" required>
            Fecha fin
          </FieldLabel>
          <button
            id="date_end"
            type="button"
            aria-label="Fecha fin"
            onClick={() => setShowEndCalendar((s) => !s)}
            className={cn(
              "flex h-9 items-center rounded-full border border-border bg-card px-4 text-left text-sm",
              dateEndValue ? "text-foreground" : "text-ink-5",
            )}
          >
            {dateEndValue ? format(parseISO(dateEndValue), "d MMM yyyy", { locale: es }) : "Elegir fecha"}
          </button>
          {timeEndValue && dateValue && dateEndValue === addDaysIso(dateValue, 1) && timeEndValue <= timeValue && (
            <p className="text-xs text-ink-4">Termina al día siguiente.</p>
          )}
          <FieldError message={errors.date_end?.message} />
        </div>
      </div>

      {showCalendar && (
        <CalendarWidget
          selected={dateValue ? parseISO(dateValue) : undefined}
          onSelect={(day) => {
            setValue("date", format(day, "yyyy-MM-dd"), { shouldValidate: true });
            setShowCalendar(false);
          }}
        />
      )}

      {showEndCalendar && (
        <CalendarWidget
          selected={dateEndValue ? parseISO(dateEndValue) : undefined}
          onSelect={(day) => {
            autoNextDay.current = false;
            setValue("date_end", format(day, "yyyy-MM-dd"), { shouldValidate: true });
            setShowEndCalendar(false);
          }}
        />
      )}

      <div className="grid grid-cols-2 gap-4">
        <div className="flex flex-col gap-1">
          <FieldLabel icon={Clock} htmlFor="time" required>
            Hora inicio
          </FieldLabel>
          <TimePicker
            id="time"
            label="Hora inicio"
            value={timeValue}
            onChange={(value) => setValue("time", value, { shouldValidate: true })}
          />
          <FieldError message={errors.time?.message} />
        </div>
        <div className="flex flex-col gap-1">
          <FieldLabel icon={AlarmClockOff} htmlFor="time_end">
            Hora fin <span className="font-normal text-ink-5">(opcional)</span>
          </FieldLabel>
          <TimePicker
            id="time_end"
            label="Hora fin"
            value={timeEndValue ?? ""}
            onChange={(value) => setValue("time_end", value, { shouldValidate: true })}
          />
          {timeEndValue && (
            <button
              type="button"
              onClick={() => setValue("time_end", "", { shouldValidate: true })}
              className="w-fit text-xs font-semibold text-ink-4 underline"
            >
              Sin hora de fin
            </button>
          )}
          <FieldError message={errors.time_end?.message} />
        </div>
      </div>

      {/* Aviso suave, no bloquea: la hora de fin sigue siendo opcional. */}
      {timeValue >= LATE_START_TIME && !timeEndValue && (
        <p role="status" data-testid="time-end-hint" className="-mt-3 flex items-start gap-1.5 text-xs text-ink-3">
          <Info className="mt-px h-3.5 w-3.5 flex-shrink-0 text-primary" aria-hidden />
          ¿A qué hora termina? Así lo seguimos mostrando mientras dure.
        </p>
      )}

      <div className="flex flex-col gap-1">
        <FieldLabel icon={MapPin}>Ciudad del evento</FieldLabel>
        <Select value={cityIdValue || undefined} onValueChange={(value) => setValue("city_id", value)}>
          <SelectTrigger aria-label="Ciudad del evento">
            <SelectValue placeholder="Elegí una ciudad" />
          </SelectTrigger>
          <SelectContent>
            {(cities ?? [])
              .filter((city) => city.is_active)
              .map((city) => (
                <SelectItem key={city.id} value={city.id}>
                  {city.emoji} {city.name}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-1">
        <FieldLabel icon={Building2} required>
          Lugar
        </FieldLabel>
        <EventLocationField
          cityId={cityIdValue || undefined}
          cityLatitude={selectedCity?.latitude ?? activeCity?.latitude}
          cityLongitude={selectedCity?.longitude ?? activeCity?.longitude}
          cityName={selectedCity?.name ?? activeCity?.name}
          mode={locationMode}
          onModeChange={(mode) => {
            // Al salir de "dirección libre" se descarta lo escrito, para no
            // mandar datos mezclados si después vuelve a ese modo.
            if (locationMode === "text" && mode !== "text") setValue("location_text", "");
            setValue("location_mode", mode, { shouldValidate: true });
          }}
          locationId={locationIdValue || undefined}
          onLocationIdChange={(id) => setValue("location_id", id, { shouldValidate: true })}
          mapName={locationNameValue ?? ""}
          mapAddress={locationAddressValue ?? ""}
          mapLatitude={locationLatitudeValue}
          mapLongitude={locationLongitudeValue}
          onMapChange={(fields) => {
            if (fields.name !== undefined) setValue("location_name", fields.name);
            if (fields.address !== undefined) setValue("location_address", fields.address, { shouldValidate: true });
            if (fields.latitude !== undefined) setValue("location_latitude", fields.latitude);
            if (fields.longitude !== undefined) setValue("location_longitude", fields.longitude);
          }}
          locationText={locationTextValue ?? ""}
          onLocationTextChange={(text) => setValue("location_text", text, { shouldValidate: true })}
          locationIdError={errors.location_id?.message}
          addressError={errors.location_address?.message}
          locationTextError={errors.location_text?.message}
        />
      </div>

      <div className="flex flex-col gap-1">
        <FieldLabel icon={FileText} htmlFor="description">
          Descripción
        </FieldLabel>
        <Textarea id="description" rows={3} {...register("description")} placeholder="Contá de qué se trata..." />
        <FieldError message={errors.description?.message} />
      </div>

      {/* Festivales/ciclos con cronograma propio ya publicado en otro lado
          (web, Instagram, Linktree) — no es un medio de contacto (va en
          "¿Dónde conseguirlas?" más abajo), así que vive acá, cerca de la
          info del evento en sí. Ver EventDetailView y a_revisar.md. */}
      <div className="flex flex-col gap-1">
        <FieldLabel icon={Link2} htmlFor="info_url">
          Link con más información (cronograma, actividades, etc.)
        </FieldLabel>
        <Input id="info_url" type="url" {...register("info_url")} placeholder="https://..." />
        <FieldError message={errors.info_url?.message} />
      </div>

      {mode === "create" && onFlyerChange && (
        <FlyerPicker
          file={flyer}
          onChange={onFlyerChange}
          onProcessingChange={setIsPreparingFlyer}
          showModerationNote={currentUser?.role !== "admin"}
        />
      )}

      <div className="flex flex-col gap-1">
        <FieldLabel icon={Ticket} required>
          Tipo de entrada
        </FieldLabel>
        <ToggleGrid
          options={TICKET_TYPE_STYLES}
          value={ticketType}
          onChange={(value) => {
            setValue("ticket_type", value, { shouldValidate: true });
            // price_mode solo tiene sentido con "pago" — se resetea al
            // cambiar a cualquier otro tipo para no mandar una combinación
            // que el backend rechaza (ver _validate_price_mode).
            if (value !== "pago") {
              setValue("price_mode", "fixed", { shouldValidate: true });
            }
          }}
          columns={3}
        />
      </div>

      {ticketType !== "gratis" && (
        <div className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4">
          <p className="flex items-center gap-1.5 text-sm font-bold text-ink-2">
            <Info className="h-3.5 w-3.5 text-primary" aria-hidden />
            Información de entradas
          </p>

          {ticketType === "pago" && (
            <div className="flex flex-col gap-1">
              <FieldLabel icon={Ticket}>Cómo se muestra el precio</FieldLabel>
              <ToggleGrid
                options={PRICE_MODE_STYLES}
                value={priceMode}
                onChange={(value) => setValue("price_mode", value, { shouldValidate: true })}
                columns={3}
              />
            </div>
          )}

          {(ticketType !== "pago" || priceMode === "fixed") && (
            <div className="flex flex-col gap-1">
              <FieldLabel icon={DollarSign} htmlFor="price_at_door">
                Precio en puerta
              </FieldLabel>
              <Input id="price_at_door" type="number" min={0} {...register("price_at_door")} placeholder="Ej: 3000" />
            </div>
          )}

          {ticketType === "anticipo" && (
            <div className="flex flex-col gap-1">
              <FieldLabel icon={Tag} htmlFor="price_advance">
                Precio entrada anticipada
              </FieldLabel>
              <Input id="price_advance" type="number" min={0} {...register("price_advance")} placeholder="Ej: 2000" />
            </div>
          )}
          <FieldError message={errors.price_at_door?.message} />

          <div className="flex flex-col gap-2">
            <FieldLabel icon={MapPinned}>¿Dónde se consiguen?</FieldLabel>
            <p className="text-xs text-ink-4">Vos elegís el medio de contacto — seSALE no vende entradas.</p>

            {/* "en el lugar" es solo un check por ahora: ver informe de campos faltantes.
                Etapa 12a: WhatsApp pasa a tener un input real (antes era solo
                un check sin forma de cargar el número, ver a_revisar.md). */}
            <AcquisitionCheck
              icon={MessageCircle}
              iconColor="#25D366"
              label="WhatsApp del organizador"
              checked={acquisition.whatsapp}
              onChange={(checked) => setAcquisition((a) => ({ ...a, whatsapp: checked }))}
            />
            {acquisition.whatsapp && (
              <div className="flex flex-col gap-1 pl-6">
                <FieldLabel icon={MessageCircle} htmlFor="contact_whatsapp">
                  Número de WhatsApp
                </FieldLabel>
                <Input id="contact_whatsapp" {...register("contact_whatsapp")} placeholder="Ej: 2984123456" />
                <p className="text-xs text-ink-4">Sin el +54 ni el 0</p>
              </div>
            )}

            <AcquisitionCheck
              icon={Instagram}
              label="Instagram / redes sociales"
              checked={acquisition.instagram}
              onChange={(checked) => setAcquisition((a) => ({ ...a, instagram: checked }))}
            />
            {acquisition.instagram && (
              <div className="flex flex-col gap-1 pl-6">
                <FieldLabel icon={Instagram} htmlFor="contact_instagram">
                  Usuario de Instagram
                </FieldLabel>
                <Input id="contact_instagram" {...register("contact_instagram")} placeholder="Ej: mi_cuenta (sin @)" />
              </div>
            )}

            <AcquisitionCheck
              icon={Facebook}
              label="Facebook"
              checked={acquisition.facebook}
              onChange={(checked) => setAcquisition((a) => ({ ...a, facebook: checked }))}
            />
            {acquisition.facebook && (
              <div className="flex flex-col gap-1 pl-6">
                <FieldLabel icon={Facebook} htmlFor="contact_facebook">
                  Página de Facebook
                </FieldLabel>
                <Input id="contact_facebook" {...register("contact_facebook")} placeholder="Ej: MiPáginaFacebook" />
              </div>
            )}

            <AcquisitionCheck
              icon={Globe}
              label="Página web / ticketera externa"
              checked={acquisition.web}
              onChange={(checked) => setAcquisition((a) => ({ ...a, web: checked }))}
            />
            {acquisition.web && (
              <div className="flex flex-col gap-1 pl-6">
                <FieldLabel icon={Globe} htmlFor="contact_web">
                  Link
                </FieldLabel>
                <Input id="contact_web" type="url" {...register("contact_web")} placeholder="Ej: https://mievento.com" />
              </div>
            )}

            <AcquisitionCheck
              icon={Mail}
              label="Email de contacto"
              checked={acquisition.email}
              onChange={(checked) => setAcquisition((a) => ({ ...a, email: checked }))}
            />
            {acquisition.email && (
              <div className="flex flex-col gap-1 pl-6">
                <FieldLabel icon={Mail} htmlFor="contact_email">
                  Email
                </FieldLabel>
                <Input id="contact_email" type="email" {...register("contact_email")} placeholder="Ej: contacto@mievento.com" />
                <FieldError message={errors.contact_email?.message} />
              </div>
            )}

            <AcquisitionCheck
              icon={MapPin}
              label="En el lugar / mapa el día del evento"
              checked={acquisition.onSite}
              onChange={(checked) => setAcquisition((a) => ({ ...a, onSite: checked }))}
            />
          </div>
        </div>
      )}

      {mode === "edit" && updateEvent.isError && (
        <p className="text-sm text-destructive">
          {updateEvent.error instanceof ApiError ? updateEvent.error.message : "No pudimos guardar el evento."}
        </p>
      )}

      {askLongDuration && (
        <div
          role="alertdialog"
          aria-labelledby="long-duration-question"
          className="flex flex-col gap-3 rounded-xl border-2 border-primary bg-card p-4"
        >
          <p id="long-duration-question" className="text-sm font-bold text-foreground">
            ¿El evento dura {durationLabel(longDuration.minutes)}?
          </p>
          <p className="text-xs text-ink-3">
            Empieza a las {timeValue} y termina a las {timeEndValue} del día siguiente.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button ref={fixDurationRef} type="button" variant="outline" onClick={() => setLongDuration(null)}>
              Corregir la hora
            </Button>
            <Button type="button" onClick={confirmLongDuration}>
              Sí, dura {durationLabel(longDuration.minutes)}
            </Button>
          </div>
        </div>
      )}

      <Button
        type="submit"
        disabled={isSubmitting || isPreparingFlyer || Boolean(disabledReason)}
        className="h-12 w-full rounded-xl text-base"
      >
        {isPreparingFlyer
          ? "Preparando flyer..."
          : isSubmitting
            ? "Guardando..."
            : mode === "edit"
              ? "Guardar cambios"
              : "Continuar"}
        <ArrowRight className="h-4 w-4" aria-hidden />
      </Button>
      </fieldset>
    </form>
  );
}
