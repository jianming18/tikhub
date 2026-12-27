import { ERROR_CODES } from "@tikhub/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { fetchApi } from "./api-fetch";
import {
  flushClientErrors,
  installClientErrorListeners,
  reportClientError,
  resetClientErrorStateForTests,
  resolveClientErrorPage,
} from "./client-errors";

afterEach(() => {
  resetClientErrorStateForTests();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("client-errors", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { location: { pathname: "/" } });
  });
  it("does not issue browser reports on the server", () => {
    vi.stubGlobal("window", undefined);
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    reportClientError("NETWORK");
    expect(request).not.toHaveBeenCalled();
  });
  it.each([
    ["/overview", "overview"],
    ["/overview?view=analytics", "overview"],
    ["/accounts", "accounts"],
    ["/publish/calendar", "calendar"],
    ["/publish", "publish"],
    ["/media", "media"],
    ["/settings/profile", "settings"],
    ["/admin?tab=logs", "admin"],
    ["/login", "auth"],
    ["/register", "auth"],
    ["/reset-password", "auth"],
    ["/unknown", "other"],
  ] as const)("maps %s to %s", (pathname, expected) => {
    expect(resolveClientErrorPage(pathname)).toBe(expected);
  });

  it("posts only { code, page } via native fetch and deduplicates within window", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    reportClientError("NETWORK", "overview");
    reportClientError("NETWORK", "overview");
    await Promise.resolve();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/client-errors");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      code: "NETWORK",
      page: "overview",
    });
  });

  it("queues offline reports and flushes when back online", async () => {
    const nav = { onLine: false };
    vi.stubGlobal("navigator", nav);
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    reportClientError("TIMEOUT", "publish");
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();

    nav.onLine = true;
    await flushClientErrors();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse(
        String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body),
      ),
    ).toEqual({
      code: "TIMEOUT",
      page: "publish",
    });
  });

  it("reports INVALID_RESPONSE from fetchApi on malformed payloads", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("<html>503</html>", { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchApi(
      "/api/overview",
      z.object({ ok: z.boolean() }),
    );
    await Promise.resolve();

    expect(result.ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((fetchMock.mock.calls[1] as [string, RequestInit])[0]).toBe(
      "/api/client-errors",
    );
    expect(
      JSON.parse(
        String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body),
      ),
    ).toEqual({
      code: "INVALID_RESPONSE",
      page: "other",
    });
  });

  it("does not report valid server-handled API errors", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json(
        {
          ok: false,
          error: { code: ERROR_CODES.VALIDATION_ERROR, message: "Bad input" },
        },
        { status: 400 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await fetchApi("/api/accounts", z.array(z.string()));
    await Promise.resolve();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not recurse when /api/client-errors itself fails", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("offline"));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchApi("/api/client-errors", z.null())).rejects.toThrow(
      "offline",
    );
    await Promise.resolve();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("queues and sends concurrent distinct errors without dropping them", async () => {
    let resolveFirst!: (value: Response) => void;
    const first = new Promise<Response>((resolve) => {
      resolveFirst = resolve;
    });
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(first)
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    reportClientError("NETWORK", "overview");
    reportClientError("VALIDATION", "settings");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveFirst(new Response(null, { status: 204 }));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      JSON.parse(
        String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body),
      ),
    ).toEqual({ code: "NETWORK", page: "overview" });
    expect(
      JSON.parse(
        String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body),
      ),
    ).toEqual({ code: "VALIDATION", page: "settings" });
  });

  it("captures native invalid events in the capture phase", async () => {
    const listeners = new Map<
      string,
      { handler: EventListener; capture?: boolean }
    >();
    const fakeWindow = {
      location: { pathname: "/login" },
      addEventListener: vi.fn(
        (type: string, handler: EventListener, capture?: boolean) => {
          listeners.set(type, { handler, capture });
        },
      ),
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal("window", fakeWindow);
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const cleanup = installClientErrorListeners();
    expect(listeners.get("invalid")?.capture).toBe(true);

    listeners.get("invalid")?.handler(new Event("invalid"));
    await Promise.resolve();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse(
        String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body),
      ),
    ).toEqual({ code: "VALIDATION", page: "auth" });

    cleanup();
    expect(fakeWindow.removeEventListener).toHaveBeenCalledWith(
      "invalid",
      listeners.get("invalid")?.handler,
      true,
    );
  });
});
