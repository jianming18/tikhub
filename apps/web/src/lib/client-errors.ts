"use client";

import type { clientErrorSchema } from "@tikhub/shared";
import type { z } from "zod";

type ClientErrorReport = z.output<typeof clientErrorSchema>;
type ClientErrorCode = ClientErrorReport["code"];
type ClientErrorPage = ClientErrorReport["page"];

const REPORT_ENDPOINT = "/api/client-errors";
const DEDUPE_MS = 30_000;
const MAX_QUEUE = 20;

const lastReported = new Map<string, number>();
const pendingQueue: ClientErrorReport[] = [];
let flushing = false;

export function resolveClientErrorPage(pathname?: string): ClientErrorPage {
  const path =
    pathname ?? (typeof window !== "undefined" ? window.location.pathname : "");
  if (path.startsWith("/overview") || path.startsWith("/analytics"))
    return "overview";
  if (path.startsWith("/accounts")) return "accounts";
  if (path.startsWith("/publish/calendar")) return "calendar";
  if (path.startsWith("/publish")) return "publish";
  if (path.startsWith("/media")) return "media";
  if (path.startsWith("/settings")) return "settings";
  if (path.startsWith("/admin")) return "admin";
  if (
    path.startsWith("/login") ||
    path.startsWith("/register") ||
    path.startsWith("/forgot-password") ||
    path.startsWith("/reset-password") ||
    path.startsWith("/setup") ||
    path.startsWith("/verify-email") ||
    path.startsWith("/auth")
  ) {
    return "auth";
  }
  return "other";
}

function enqueue(entry: { code: ClientErrorCode; page: ClientErrorPage }) {
  const key = `${entry.code}:${entry.page}`;
  if (
    pendingQueue.some(
      (item) => item.code === entry.code && item.page === entry.page,
    )
  ) {
    return;
  }
  if (pendingQueue.length >= MAX_QUEUE) {
    pendingQueue.shift();
  }
  pendingQueue.push(entry);
  lastReported.set(key, Date.now());
}

async function sendReport(entry: ClientErrorReport): Promise<boolean> {
  if (typeof fetch !== "function") return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return false;
  }
  try {
    const response = await fetch(REPORT_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: entry.code, page: entry.page }),
      keepalive: true,
    });
    // Non-5xx client responses (e.g. 400/429/401) should not be retried infinitely.
    if (response.ok || (response.status >= 400 && response.status < 500)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function reportClientError(
  code: ClientErrorCode,
  page?: ClientErrorPage,
) {
  if (typeof window === "undefined") return;
  const resolvedPage = page ?? resolveClientErrorPage();
  const key = `${code}:${resolvedPage}`;
  const now = Date.now();
  const previous = lastReported.get(key);
  if (previous !== undefined && now - previous < DEDUPE_MS) return;
  lastReported.set(key, now);

  enqueue({ code, page: resolvedPage });
  void flushClientErrors();
}

export async function flushClientErrors() {
  if (flushing || pendingQueue.length === 0) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  flushing = true;
  try {
    while (pendingQueue.length > 0) {
      const next = pendingQueue[0];
      if (!next) break;
      const sent = await sendReport(next);
      if (!sent) break;
      pendingQueue.shift();
    }
  } finally {
    flushing = false;
  }
}

export function isClientErrorReportPath(path: string) {
  return path.startsWith(REPORT_ENDPOINT);
}

export function classifyFetchError(error: unknown): ClientErrorCode | null {
  if (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    typeof error.name === "string"
  ) {
    if (error.name === "AbortError") return null;
    if (error.name === "TimeoutError") return "TIMEOUT";
  }
  return "NETWORK";
}

export function installClientErrorListeners() {
  if (typeof window === "undefined") return () => {};

  const onError = () => {
    reportClientError("CLIENT_ERROR");
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    const classified = classifyFetchError(event.reason);
    if (!classified) return;
    if (classified === "TIMEOUT") {
      reportClientError("TIMEOUT");
    } else if (event.reason instanceof TypeError) {
      reportClientError("NETWORK");
    } else {
      reportClientError("CLIENT_ERROR");
    }
  };
  const onInvalid = () => {
    reportClientError("VALIDATION");
  };
  const onOnline = () => {
    void flushClientErrors();
  };

  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  window.addEventListener("invalid", onInvalid, true);
  window.addEventListener("online", onOnline);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    window.removeEventListener("invalid", onInvalid, true);
    window.removeEventListener("online", onOnline);
  };
}

export function resetClientErrorStateForTests() {
  lastReported.clear();
  pendingQueue.length = 0;
  flushing = false;
}
