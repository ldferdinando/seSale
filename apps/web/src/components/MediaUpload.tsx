"use client";

import { AlertCircle, CheckCircle2, ImagePlus, Loader2, Trash2 } from "lucide-react";
import Image from "next/image";
import { useRef, useState } from "react";

import { ImageDropZone } from "@/components/ImageDropZone";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/features/admin/components/ConfirmDialog";
import { deleteEventFlyer, uploadEventFlyer } from "@/features/events/services/events-api";
import {
  deleteGastroCover,
  deleteGastroFeaturedBanner,
  uploadGastroCover,
  uploadGastroFeaturedBanner,
} from "@/features/gastro/services/gastro-api";
import { ApiError } from "@/lib/api-client";
import {
  ACCEPTED_IMAGE_EXTENSIONS,
  needsShrink,
  PREPARING_PHOTO_MESSAGE,
  SHRINK_ERROR_MESSAGE,
  validateImageFile,
} from "@/lib/image-file";
import { isOptimizableMediaUrl, resolveMediaUrl } from "@/lib/media";
import { shrinkImage } from "@/lib/shrink-image";

export type MediaUploadType = "flyer" | "cover" | "featured-banner";

/** Config por tipo — Etapa 8e: FlyerUpload.tsx (Etapa 8b) generalizado a
 * MediaUpload.tsx para no duplicar código entre el flyer de eventos y la
 * portada de lugares gastronómicos. Etapa "Diseño v3": el flyer vuelve a
 * ser único (4:5, 1080×1350), deprecando el flyer dual desktop/mobile de la
 * Etapa 12b. Mismos límites/formatos, solo cambian el endpoint, el texto y
 * el aspect-ratio de la preview. */
const MEDIA_CONFIG: Record<
  MediaUploadType,
  {
    label: string;
    dropZoneLabel: string;
    imageAlt: string;
    aspectClassName: string;
    /** `sizes` de next/image para la preview de la imagen ya subida. */
    imageSizes: string;
    successMessage: string;
    deleteConfirmTitle: string;
    upload: (id: string, file: File) => Promise<{ url: string | null }>;
    remove: (id: string) => Promise<{ url: string | null }>;
  }
> = {
  flyer: {
    label: "Flyer del evento",
    dropZoneLabel: "Subir flyer (JPG, PNG o WEBP)",
    imageAlt: "Flyer del evento",
    aspectClassName: "aspect-[1080/1350] w-full max-w-[280px]",
    imageSizes: "280px",
    successMessage: "Flyer subido correctamente.",
    deleteConfirmTitle: "¿Eliminar el flyer?",
    upload: async (id, file) => {
      const res = await uploadEventFlyer(id, file);
      // Etapa "publicación libre": si lo sube el organizador dueño queda
      // pendiente (flyer_url sigue null/el anterior) — igual hay que
      // avisarle al caller que algo cambió, para que refresque el estado
      // de moderación (ver FlyerUpload.tsx statusNote).
      return { url: res.flyer_url ?? res.flyer_pending_url };
    },
    remove: async (id) => {
      const res = await deleteEventFlyer(id);
      return { url: res.flyer_url };
    },
  },
  cover: {
    label: "Foto de portada",
    dropZoneLabel: "Subir portada (JPG, PNG o WEBP, máx. 5MB)",
    imageAlt: "Foto de portada del lugar",
    aspectClassName: "aspect-[16/9] w-full",
    imageSizes: "(max-width: 672px) 100vw, 672px",
    successMessage: "Portada subida correctamente.",
    deleteConfirmTitle: "¿Eliminar la portada?",
    upload: async (id, file) => {
      const res = await uploadGastroCover(id, file);
      return { url: res.cover_img_url };
    },
    remove: async (id) => {
      const res = await deleteGastroCover(id);
      return { url: res.cover_img_url };
    },
  },
  "featured-banner": {
    label: "Banner de Destacado Plus",
    dropZoneLabel: "Subir banner (JPG, PNG o WEBP, máx. 5MB)",
    imageAlt: "Banner de Destacado Plus del lugar",
    aspectClassName: "aspect-[1080/1350] w-full max-w-[280px]",
    imageSizes: "280px",
    successMessage: "Banner subido correctamente.",
    deleteConfirmTitle: "¿Eliminar el banner?",
    upload: async (id, file) => {
      const res = await uploadGastroFeaturedBanner(id, file);
      return { url: res.featured_banner_url };
    },
    remove: async (id) => {
      const res = await deleteGastroFeaturedBanner(id);
      return { url: res.featured_banner_url };
    },
  },
};

interface MediaUploadProps {
  type: MediaUploadType;
  entityId: string;
  currentUrl: string | null;
  onUploadSuccess: (url: string) => void;
  onDeleteSuccess: () => void;
}

/**
 * Subir/cambiar/eliminar una imagen (flyer de evento o portada de lugar
 * gastronómico) — mismo patrón visual y de storage para los dos casos, ver
 * MEDIA_CONFIG arriba. El caller decide cuándo renderizarlo (ej.
 * FlyerUpload solo se mostraba con event.plan === "pro" — esa regla sigue
 * viviendo en el caller, no acá).
 */
export function MediaUpload({ type, entityId, currentUrl, onUploadSuccess, onDeleteSuccess }: MediaUploadProps) {
  const config = MEDIA_CONFIG[type];
  const inputRef = useRef<HTMLInputElement>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  function rejectFile(message: string) {
    setValidationError(message);
    setSelectedFile(null);
    setPreviewUrl(null);
  }

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0];
    // Se limpia para que volver a elegir el mismo archivo dispare `change`.
    event.target.value = "";
    if (!picked) return;

    setSuccessMessage(null);
    setUploadError(null);
    setValidationError(null);

    let file = picked;
    // Solo el flyer se achica, igual que en el alta (FlyerPicker).
    if (type === "flyer" && needsShrink(picked)) {
      setIsProcessing(true);
      try {
        file = await shrinkImage(picked);
      } catch {
        rejectFile(SHRINK_ERROR_MESSAGE);
        return;
      } finally {
        setIsProcessing(false);
      }
    }

    const error = validateImageFile(file);
    if (error) {
      rejectFile(error);
      return;
    }

    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  }

  async function handleUpload() {
    if (!selectedFile) return;

    setIsUploading(true);
    setUploadError(null);
    try {
      const { url } = await config.upload(entityId, selectedFile);
      setSuccessMessage(config.successMessage);
      setSelectedFile(null);
      setPreviewUrl(null);
      if (url) onUploadSuccess(url);
    } catch (error) {
      setUploadError(
        error instanceof ApiError ? error.message : "No pudimos subir la imagen. Intentá de nuevo.",
      );
    } finally {
      setIsUploading(false);
    }
  }

  async function handleDelete() {
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await config.remove(entityId);
      setConfirmingDelete(false);
      onDeleteSuccess();
    } catch (error) {
      setDeleteError(
        error instanceof ApiError ? error.message : "No pudimos eliminar la imagen. Intentá de nuevo.",
      );
    } finally {
      setIsDeleting(false);
    }
  }

  function handleCancelPreview() {
    setSelectedFile(null);
    setPreviewUrl(null);
    setValidationError(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  const showExisting = currentUrl && !previewUrl;
  const existingUrl = resolveMediaUrl(currentUrl);

  return (
    <div className="flex flex-col gap-3">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-ink-3">
        <ImagePlus className="h-3.5 w-3.5 text-primary" aria-hidden />
        {config.label}
      </p>

      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_IMAGE_EXTENSIONS}
        className="hidden"
        onChange={handleFileChange}
        data-testid="media-file-input"
      />

      {showExisting && (
        <div className="flex flex-col gap-3" data-testid="media-current-preview">
          {existingUrl && (
            <div
              className={`relative overflow-hidden rounded-xl border border-border ${config.aspectClassName}`}
            >
              <Image
                src={existingUrl}
                alt={config.imageAlt}
                fill
                sizes={config.imageSizes}
                unoptimized={!isOptimizableMediaUrl(existingUrl)}
                className="object-cover"
              />
            </div>
          )}
          <div className="flex gap-2">
            <Button type="button" variant="outline" disabled={isProcessing} onClick={() => inputRef.current?.click()}>
              Cambiar
            </Button>
            <Button
              type="button"
              variant="outline"
              className="text-destructive"
              disabled={isProcessing}
              onClick={() => setConfirmingDelete(true)}
            >
              <Trash2 className="mr-1.5 h-4 w-4" aria-hidden />
              Eliminar
            </Button>
          </div>
          {deleteError && (
            <p role="alert" className="flex items-center gap-1.5 text-xs text-destructive">
              <AlertCircle className="h-3.5 w-3.5" aria-hidden />
              {deleteError}
            </p>
          )}
        </div>
      )}

      {isProcessing && (
        <p role="status" className="flex items-center gap-1.5 text-xs font-semibold text-ink-3">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden />
          {PREPARING_PHOTO_MESSAGE}
        </p>
      )}

      {!showExisting && !previewUrl && !isProcessing && (
        <ImageDropZone label={config.dropZoneLabel} onClick={() => inputRef.current?.click()} />
      )}

      {previewUrl && (
        <div className="flex flex-col gap-3" data-testid="media-new-preview">
          {/* Preview local (blob: URL del archivo elegido, todavía no
              subido): queda <img> — no hay nada que optimizar del lado de
              next/image. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={previewUrl}
            alt={`Vista previa: ${config.imageAlt.toLowerCase()}`}
            className={`rounded-xl border border-border object-cover ${config.aspectClassName}`}
          />
          <div className="flex gap-2">
            <Button type="button" onClick={handleUpload} disabled={isUploading || isProcessing}>
              {isUploading ? (
                <>
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />
                  Subiendo...
                </>
              ) : (
                "Subir"
              )}
            </Button>
            <Button type="button" variant="ghost" onClick={handleCancelPreview} disabled={isUploading}>
              Cancelar
            </Button>
          </div>
          {uploadError && (
            <p role="alert" className="flex items-center gap-1.5 text-xs text-destructive">
              <AlertCircle className="h-3.5 w-3.5" aria-hidden />
              {uploadError}
            </p>
          )}
        </div>
      )}

      {validationError && (
        <p role="alert" className="flex items-center gap-1.5 text-xs text-destructive">
          <AlertCircle className="h-3.5 w-3.5" aria-hidden />
          {validationError}
        </p>
      )}

      {successMessage && (
        <p className="flex items-center gap-1.5 text-xs font-semibold text-brand-green">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
          {successMessage}
        </p>
      )}

      {confirmingDelete && (
        <ConfirmDialog
          title={config.deleteConfirmTitle}
          description="Esta acción borra la imagen. Vas a poder subir otra cuando quieras."
          confirmLabel="Sí, eliminar"
          isConfirming={isDeleting}
          onConfirm={handleDelete}
          onClose={() => setConfirmingDelete(false)}
        />
      )}
    </div>
  );
}
