import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, delay, http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

// El achicado real usa canvas, que jsdom no implementa (ver shrink-image.test.ts).
vi.mock("@/lib/shrink-image", () => ({ shrinkImage: vi.fn() }));

import { clearToken, setToken } from "@/features/auth/lib/token-store";
import { PublishFlow } from "@/features/events/components/PublishFlow";
import { makeEventDetail, makeUser } from "./mocks/handlers";
import { server } from "./mocks/server";
import { fillRequiredFields } from "./publish-form-helpers";
import { renderWithActiveCity } from "./test-utils";
import { shrinkImage } from "@/lib/shrink-image";

const API_URL = "http://localhost:8000";

type User = ReturnType<typeof userEvent.setup>;

function makeFile(name = "flyer.png", type = "image/png", size = 1024): File {
  return new File([new Uint8Array(size)], name, { type });
}

/** Registra el orden de las llamadas; `uploads` define qué responde cada
 * intento de subida (el último se repite). */
function mockApi(uploads: Array<"pending" | "approved" | "network-error" | "invalid"> = ["pending"]) {
  const calls: string[] = [];
  const bodies: Record<string, unknown>[] = [];
  let attempt = 0;
  server.use(
    http.post(`${API_URL}/api/events`, async ({ request }) => {
      calls.push("create");
      bodies.push((await request.json()) as Record<string, unknown>);
      await delay(20);
      return HttpResponse.json({ id: "new-event", plan: "gratis", status: "approved" }, { status: 201 });
    }),
    http.post(`${API_URL}/api/events/:id/flyer`, ({ params }) => {
      calls.push(`upload:${String(params.id)}`);
      const result = uploads[Math.min(attempt++, uploads.length - 1)];
      if (result === "network-error") return HttpResponse.error();
      if (result === "invalid") {
        return HttpResponse.json({ detail: "La imagen tiene una resolución demasiado grande." }, { status: 422 });
      }
      return HttpResponse.json({
        flyer_url: result === "approved" ? "/uploads/flyers/x.webp" : null,
        flyer_pending_url: result === "pending" ? "/uploads/flyers/x.webp" : null,
        flyer_status: result,
        flyer_rejection_reason: null,
      });
    }),
  );
  return { calls, bodies };
}

async function goToSummary(user: User, file?: File) {
  await fillRequiredFields(user);
  if (file) await user.upload(screen.getByTestId("flyer-file-input"), file);
  await user.click(screen.getByRole("button", { name: "Continuar" }));
  await screen.findByText("Mi evento de prueba");
}

const publishButton = () => screen.getByRole("button", { name: "Publicar evento" });

describe("PublishFlow — flyer en el alta", () => {
  let revoke: ReturnType<typeof vi.fn<(url: string) => void>>;

  beforeEach(() => {
    push.mockClear();
    vi.mocked(shrinkImage).mockReset();
    window.localStorage.clear();
    // jsdom no implementa las URL blob:
    let counter = 0;
    URL.createObjectURL = vi.fn(() => `blob:flyer-${++counter}`);
    revoke = vi.fn<(url: string) => void>();
    URL.revokeObjectURL = revoke;
  });

  afterEach(() => clearToken());

  it("sin flyer solo crea el evento y redirige como antes", async () => {
    const { calls } = mockApi();
    const user = userEvent.setup();
    renderWithActiveCity(<PublishFlow />);

    await goToSummary(user);
    expect(screen.queryByRole("img", { name: "Vista previa del flyer" })).not.toBeInTheDocument();
    await user.click(publishButton());

    await waitFor(() => expect(push).toHaveBeenCalledWith("/mis-eventos?published=1"));
    expect(calls).toEqual(["create"]);
  });

  it("con flyer crea y después sube, y redirige con el aviso de moderación", async () => {
    const { calls } = mockApi(["pending"]);
    const user = userEvent.setup();
    renderWithActiveCity(<PublishFlow />);

    await goToSummary(user, makeFile());
    expect(screen.getByRole("img", { name: "Vista previa del flyer" })).toBeInTheDocument();
    await user.click(publishButton());

    await waitFor(() => expect(push).toHaveBeenCalledWith("/mis-eventos?published=1&flyer=pending"));
    expect(calls).toEqual(["create", "upload:new-event"]);
  });

  it("si el flyer queda aprobado directo (admin), no suma el aviso de moderación", async () => {
    mockApi(["approved"]);
    const user = userEvent.setup();
    renderWithActiveCity(<PublishFlow />);

    await goToSummary(user, makeFile());
    await user.click(publishButton());

    await waitFor(() => expect(push).toHaveBeenCalledWith("/mis-eventos?published=1"));
  });

  it("si falla la subida avisa, y reintentar no vuelve a crear el evento", async () => {
    const { calls } = mockApi(["network-error", "network-error", "pending"]);
    const user = userEvent.setup();
    renderWithActiveCity(<PublishFlow />);

    await goToSummary(user, makeFile());
    await user.click(publishButton());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Tu evento se publicó, pero no pudimos subir el flyer.",
    );
    expect(push).not.toHaveBeenCalled();
    // Ya no hay forma de volver a publicar: ni el botón ni "Editar datos".
    expect(screen.queryByRole("button", { name: "Publicar evento" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Editar datos/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Subirlo después/ })).toHaveAttribute("href", "/eventos/new-event/editar");

    await user.click(screen.getByRole("button", { name: "Reintentar subir el flyer" }));
    await waitFor(() => expect(calls).toHaveLength(3));
    await user.click(await screen.findByRole("button", { name: "Reintentar subir el flyer" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/mis-eventos?published=1&flyer=pending"));
    expect(calls).toEqual(["create", "upload:new-event", "upload:new-event", "upload:new-event"]);
  });

  it("muestra el motivo del backend cuando rechaza la imagen", async () => {
    mockApi(["invalid"]);
    const user = userEvent.setup();
    renderWithActiveCity(<PublishFlow />);

    await goToSummary(user, makeFile());
    await user.click(publishButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("resolución demasiado grande");
  });

  it("dos clics seguidos en Publicar crean un solo evento", async () => {
    const { calls } = mockApi();
    const user = userEvent.setup();
    renderWithActiveCity(<PublishFlow />);

    await goToSummary(user, makeFile());
    const button = publishButton();
    act(() => {
      button.click();
      button.click();
    });

    expect(button).toBeDisabled();
    expect(button).toHaveTextContent("Publicando...");
    expect(screen.getByRole("button", { name: /Editar datos/ })).toBeDisabled();
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(calls.filter((c) => c === "create")).toHaveLength(1);
  });

  it("el flyer sobrevive a ir al resumen y volver con Editar datos", async () => {
    const { calls } = mockApi();
    const user = userEvent.setup();
    renderWithActiveCity(<PublishFlow />);

    await goToSummary(user, makeFile());
    await user.click(screen.getByRole("button", { name: /Editar datos/ }));

    expect(await screen.findByRole("img", { name: "Vista previa del flyer" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Continuar" }));
    await user.click(await screen.findByRole("button", { name: "Publicar evento" }));

    await waitFor(() => expect(calls).toEqual(["create", "upload:new-event"]));
  });

  it("valida el formato, y un archivo inválido no pisa el elegido", async () => {
    const user = userEvent.setup({ applyAccept: false });
    renderWithActiveCity(<PublishFlow />);
    const input = screen.getByTestId("flyer-file-input");

    await user.upload(input, makeFile("flyer.pdf", "application/pdf", 6 * 1024 * 1024));
    expect(screen.getByRole("alert")).toHaveTextContent("Formato no permitido");
    expect(shrinkImage).not.toHaveBeenCalled();

    // Exactamente 5MB entra tal cual (el backend rechaza solo lo que lo supera).
    await user.upload(input, makeFile("foto.jpg", "image/jpeg", 5 * 1024 * 1024));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    const preview = await screen.findByRole("img", { name: "Vista previa del flyer" });
    expect(shrinkImage).not.toHaveBeenCalled();

    await user.upload(input, makeFile("flyer.pdf", "application/pdf"));
    expect(preview).toBeInTheDocument();
  });

  it("achica una foto de más de 5MB, sin dejar avanzar hasta que termine", async () => {
    let finish: (file: File) => void = () => {};
    vi.mocked(shrinkImage).mockImplementationOnce(() => new Promise<File>((resolve) => (finish = resolve)));
    const user = userEvent.setup();
    renderWithActiveCity(<PublishFlow />);
    const photo = makeFile("IMG_0001.jpg", "image/jpeg", 8 * 1024 * 1024);

    await user.upload(screen.getByTestId("flyer-file-input"), photo);

    expect(shrinkImage).toHaveBeenCalledWith(photo);
    expect(screen.getByRole("status")).toHaveTextContent("Preparando la foto...");
    expect(screen.getByRole("button", { name: /Preparando flyer/ })).toBeDisabled();

    await act(async () => finish(makeFile("IMG_0001.jpg", "image/jpeg", 300 * 1024)));

    expect(screen.getByRole("img", { name: "Vista previa del flyer" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continuar" })).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("si no puede achicar la foto, lo avisa y no la elige", async () => {
    vi.mocked(shrinkImage).mockRejectedValueOnce(new Error("sin memoria"));
    const user = userEvent.setup();
    renderWithActiveCity(<PublishFlow />);

    await user.upload(screen.getByTestId("flyer-file-input"), makeFile("foto.jpg", "image/jpeg", 8 * 1024 * 1024));

    expect(await screen.findByRole("alert")).toHaveTextContent("No pudimos achicar la foto");
    expect(screen.queryByRole("img", { name: "Vista previa del flyer" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continuar" })).toBeEnabled();
  });

  it("permite cambiar y quitar el flyer, liberando las URL blob:", async () => {
    const user = userEvent.setup();
    renderWithActiveCity(<PublishFlow />);
    const input = screen.getByTestId("flyer-file-input");

    await user.upload(input, makeFile("a.png"));
    expect(screen.getByRole("img", { name: "Vista previa del flyer" })).toHaveAttribute("src", "blob:flyer-1");

    await user.upload(input, makeFile("b.png"));
    expect(screen.getByRole("img", { name: "Vista previa del flyer" })).toHaveAttribute("src", "blob:flyer-2");
    expect(revoke).toHaveBeenCalledWith("blob:flyer-1");

    await user.click(screen.getByRole("button", { name: "Quitar" }));
    expect(screen.queryByRole("img", { name: "Vista previa del flyer" })).not.toBeInTheDocument();
    expect(revoke).toHaveBeenCalledWith("blob:flyer-2");
  });

  it("muestra el formato recomendado y el aviso de revisión", () => {
    renderWithActiveCity(<PublishFlow />);

    expect(screen.getByText(/Recomendado: vertical 1080×1350px/)).toBeInTheDocument();
    expect(screen.getByText(/El flyer se muestra después de que lo revisemos/)).toBeInTheDocument();
  });

  it("al duplicar, la copia arranca sin flyer y se puede elegir uno nuevo", async () => {
    const { calls } = mockApi();
    server.use(
      http.get(`${API_URL}/api/events/:id`, () =>
        HttpResponse.json(makeEventDetail({ title: "Peña original", flyer_url: "/uploads/flyers/viejo.webp" })),
      ),
      http.post(`${API_URL}/api/events/:id/duplicate`, () => {
        calls.push("duplicate");
        return HttpResponse.json({ id: "copy-event" }, { status: 201 });
      }),
    );
    const user = userEvent.setup();
    renderWithActiveCity(<PublishFlow duplicateFromEventId="original" />);

    expect(await screen.findByLabelText(/Nombre del evento/)).toHaveValue("Peña original");
    expect(screen.queryByRole("img", { name: "Vista previa del flyer" })).not.toBeInTheDocument();
    expect(screen.getByTestId("flyer-picker")).toBeInTheDocument();
    await user.upload(screen.getByTestId("flyer-file-input"), makeFile());
    expect(screen.getByRole("img", { name: "Vista previa del flyer" })).toBeInTheDocument();

    // Fecha y hora quedan vacías a propósito en la copia.
    await user.click(screen.getByRole("button", { name: "Fecha inicio" }));
    await user.click(screen.getByRole("button", { name: "Mes siguiente" }));
    await user.click(screen.getAllByText("15", { selector: "button" })[0]);
    await user.click(screen.getByLabelText("Hora inicio — hora"));
    await user.click(await screen.findByRole("option", { name: "21" }));
    await user.click(screen.getByLabelText("Hora inicio — minutos"));
    await user.click(await screen.findByRole("option", { name: "00" }));
    await user.click(screen.getByRole("button", { name: "Continuar" }));
    await user.click(await screen.findByRole("button", { name: "Publicar evento" }));

    await waitFor(() => expect(calls).toEqual(["duplicate", "upload:copy-event"]));
  });

  it("Editar datos conserva WhatsApp y Facebook", async () => {
    const { bodies } = mockApi();
    const user = userEvent.setup();
    renderWithActiveCity(<PublishFlow />);

    await fillRequiredFields(user);
    await user.click(screen.getByRole("button", { name: "Pago" }));
    await user.type(screen.getByLabelText("Precio en puerta"), "3000");
    await user.type(screen.getByLabelText("Número de WhatsApp"), "2984123456");
    await user.click(screen.getByLabelText("Facebook"));
    await user.type(screen.getByLabelText("Página de Facebook"), "MiPagina");
    await user.click(screen.getByRole("button", { name: "Continuar" }));
    await user.click(await screen.findByRole("button", { name: /Editar datos/ }));

    expect(await screen.findByLabelText("Número de WhatsApp")).toHaveValue("2984123456");
    expect(screen.getByLabelText("Página de Facebook")).toHaveValue("MiPagina");
    await user.click(screen.getByRole("button", { name: "Continuar" }));
    await user.click(await screen.findByRole("button", { name: "Publicar evento" }));

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ contact_whatsapp: "2984123456", contact_facebook: "MiPagina" });
  });

  it("Editar datos conserva el organizador elegido por el admin, sin aviso de revisión", async () => {
    const { bodies } = mockApi(["approved"]);
    const organizer = makeUser({ id: "org-9", public_name: "Centro Cultural Sur", email: "sur@example.com" });
    server.use(
      http.get(`${API_URL}/api/users/me`, () => HttpResponse.json(makeUser({ id: "admin-1", role: "admin" }))),
      http.get(`${API_URL}/api/users`, () => HttpResponse.json([organizer])),
    );
    setToken("token");
    const user = userEvent.setup();
    renderWithActiveCity(<PublishFlow />);

    await user.click(await screen.findByRole("option", { name: /Centro Cultural Sur/ }));
    expect(screen.queryByText(/El flyer se muestra después de que lo revisemos/)).not.toBeInTheDocument();
    await goToSummary(user);
    await user.click(screen.getByRole("button", { name: /Editar datos/ }));

    expect(await screen.findByRole("group", { name: "Usuario seleccionado" })).toHaveTextContent("Centro Cultural Sur");
    await user.click(screen.getByRole("button", { name: "Continuar" }));
    await user.click(await screen.findByRole("button", { name: "Publicar evento" }));

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].organizer_id).toBe("org-9");
  });
});
