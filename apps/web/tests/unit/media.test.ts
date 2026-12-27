import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// isOptimizableMediaUrl() lee NEXT_PUBLIC_SUPABASE_URL al importar el módulo
// (ver src/lib/media.ts) — hay que setearla ANTES del import y resetear
// módulos entre tests para que cada uno vea el valor que necesita.
const TEST_SUPABASE_URL = "https://abcd.supabase.co";

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("resolveMediaUrl", () => {
  it("returns null for null/undefined", async () => {
    const { resolveMediaUrl } = await import("@/lib/media");
    expect(resolveMediaUrl(null)).toBeNull();
    expect(resolveMediaUrl(undefined)).toBeNull();
  });

  it("leaves absolute URLs untouched (Supabase Storage en producción, o cualquier storage externo)", async () => {
    const { resolveMediaUrl } = await import("@/lib/media");
    expect(resolveMediaUrl("https://storage.supabase.co/flyers/abc.jpg")).toBe(
      "https://storage.supabase.co/flyers/abc.jpg",
    );
    expect(resolveMediaUrl("http://localhost:8000/uploads/flyers/abc.jpg")).toBe(
      "http://localhost:8000/uploads/flyers/abc.jpg",
    );
  });

  it("resolves a relative path against NEXT_PUBLIC_API_URL (fallback local de development)", async () => {
    const { resolveMediaUrl } = await import("@/lib/media");
    expect(resolveMediaUrl("/uploads/flyers/11111111-1111-1111-1111-111111111111/flyer.jpg")).toBe(
      "http://localhost:8000/uploads/flyers/11111111-1111-1111-1111-111111111111/flyer.jpg",
    );
  });
});

// P0-4 — tiene que coincidir con images.remotePatterns de next.config.js:
// mismo hostname EXACTO de NEXT_PUBLIC_SUPABASE_URL, sin comodín *.supabase.co.
describe("isOptimizableMediaUrl", () => {
  it("accepts Supabase Storage public URLs del hostname configurado", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", TEST_SUPABASE_URL);
    const { isOptimizableMediaUrl } = await import("@/lib/media");
    expect(
      isOptimizableMediaUrl("https://abcd.supabase.co/storage/v1/object/public/flyers/1/1-ab12cd34.webp"),
    ).toBe(true);
  });

  it("rejects un hostname de Supabase distinto al configurado", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", TEST_SUPABASE_URL);
    const { isOptimizableMediaUrl } = await import("@/lib/media");
    expect(
      isOptimizableMediaUrl("https://otro-proyecto.supabase.co/storage/v1/object/public/flyers/1/a.webp"),
    ).toBe(false);
  });

  it("rejects cualquier URL de Supabase si NEXT_PUBLIC_SUPABASE_URL no está configurada", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    const { isOptimizableMediaUrl } = await import("@/lib/media");
    expect(
      isOptimizableMediaUrl("https://abcd.supabase.co/storage/v1/object/public/flyers/1/1-ab12cd34.webp"),
    ).toBe(false);
  });

  it("accepts the backend's local /uploads fallback", async () => {
    const { isOptimizableMediaUrl } = await import("@/lib/media");
    expect(isOptimizableMediaUrl("http://localhost:8000/uploads/flyers/1/flyer.webp")).toBe(true);
  });

  it("rejects external hosts, non-public Supabase paths, other backend paths and GIFs", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", TEST_SUPABASE_URL);
    const { isOptimizableMediaUrl } = await import("@/lib/media");
    expect(isOptimizableMediaUrl("https://x.com/a.jpg")).toBe(false);
    expect(isOptimizableMediaUrl("http://abcd.supabase.co/storage/v1/object/public/flyers/a.jpg")).toBe(false);
    expect(isOptimizableMediaUrl("https://abcd.supabase.co/storage/v1/object/sign/flyers/a.jpg")).toBe(false);
    expect(isOptimizableMediaUrl("http://localhost:8000/api/events")).toBe(false);
    expect(isOptimizableMediaUrl("https://abcd.supabase.co/storage/v1/object/public/banners/1/a.GIF")).toBe(false);
  });

  it("rejects empty values, relative paths and blob: previews", async () => {
    const { isOptimizableMediaUrl } = await import("@/lib/media");
    expect(isOptimizableMediaUrl(null)).toBe(false);
    expect(isOptimizableMediaUrl(undefined)).toBe(false);
    expect(isOptimizableMediaUrl("/uploads/flyers/1/flyer.jpg")).toBe(false);
    expect(isOptimizableMediaUrl("blob:http://localhost:3000/abc")).toBe(false);
  });
});
