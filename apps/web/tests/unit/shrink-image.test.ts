import { afterEach, describe, expect, it, vi } from "vitest";

import { shrinkImage } from "@/lib/shrink-image";

/** jsdom no implementa createImageBitmap ni el canvas: se simulan y se
 * verifica qué se les pide. */
function mockCanvas(width: number, height: number, blob: Blob | null = new Blob(["x"], { type: "image/jpeg" })) {
  const close = vi.fn();
  const createBitmap = vi.fn().mockResolvedValue({ width, height, close });
  vi.stubGlobal("createImageBitmap", createBitmap);
  const context = { fillRect: vi.fn(), drawImage: vi.fn() };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as never);
  const toBlob = vi
    .spyOn(HTMLCanvasElement.prototype, "toBlob")
    .mockImplementation((callback: BlobCallback) => callback(blob));
  return { close, createBitmap, context, toBlob };
}

const photo = new File(["original"], "IMG_0001.PNG", { type: "image/png" });

describe("shrinkImage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("achica a 1080px de ancho y devuelve un JPEG", async () => {
    const { createBitmap, context, toBlob, close } = mockCanvas(3000, 4000);

    const result = await shrinkImage(photo);

    expect(createBitmap).toHaveBeenCalledWith(photo, { imageOrientation: "from-image" });
    expect(context.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1080, 1440);
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), "image/jpeg", 0.85);
    expect(result.name).toBe("IMG_0001.jpg");
    expect(result.type).toBe("image/jpeg");
    expect(close).toHaveBeenCalled();
  });

  it("limita el alto de una imagen muy larga a 2160px", async () => {
    const { context } = mockCanvas(2000, 10000);

    await shrinkImage(photo);

    expect(context.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 432, 2160);
  });

  it("no agranda una imagen chica", async () => {
    const { context } = mockCanvas(800, 1000);

    await shrinkImage(photo);

    expect(context.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 800, 1000);
  });

  it("falla si el navegador no puede generar la imagen, y libera el bitmap", async () => {
    const { close } = mockCanvas(3000, 4000, null);

    await expect(shrinkImage(photo)).rejects.toThrow("No se pudo generar la imagen");
    expect(close).toHaveBeenCalled();
  });
});
