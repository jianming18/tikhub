import { expect, it, vi } from "vitest";

const { readSetting } = vi.hoisted(() => ({ readSetting: vi.fn() }));
vi.mock("@tikhub/db", async (load) => ({
  ...(await load<typeof import("@tikhub/db")>()),
  readSetting,
}));
vi.mock("../../config/env.js", () => ({
  getApiEnv: () => ({
    CADDY_ADMIN_URL: "http://caddy:2019",
    BETTER_AUTH_URL: "http://127.0.0.1:3001",
  }),
}));

import { SettingsDomainService } from "./settings-domain.service.js";

const site = {
  valueJson: { domain: "site.example.test" },
  updatedBy: "admin",
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

function service(transaction = vi.fn()) {
  const logger = { warn: vi.fn(), error: vi.fn(), info: vi.fn() };
  const domain = new SettingsDomainService(
    { getDb: () => ({ transaction }) } as never,
    {} as never,
    {} as never,
    {} as never,
    logger as never,
  );
  return { domain, logger, transaction };
}

it("logs probe failures without updating the site", async () => {
  readSetting.mockResolvedValue(site);
  const error = new Error("offline");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(error));
  const { domain, logger, transaction } = service();
  try {
    await expect(domain.reconcileDomain()).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      { err: error, domain: "site.example.test", reason: "probe_failed" },
      "Domain verification probe failed",
    );
    expect(transaction).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("logs non-2xx probe responses without updating the site", async () => {
  readSetting.mockResolvedValue(site);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("nope", { status: 502 })),
  );
  const { domain, logger, transaction } = service();
  try {
    await expect(domain.reconcileDomain()).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      { domain: "site.example.test", reason: "http_status", status: 502 },
      "Domain verification probe did not confirm the site",
    );
    expect(transaction).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("logs invalid status payloads without updating the site", async () => {
  readSetting.mockResolvedValue(site);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ ok: true, data: { initialized: false } }),
    ),
  );
  const { domain, logger, transaction } = service();
  try {
    await expect(domain.reconcileDomain()).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      { domain: "site.example.test", reason: "invalid_status" },
      "Domain verification probe did not confirm the site",
    );
    expect(transaction).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("logs malformed probe bodies as probe failures", async () => {
  readSetting.mockResolvedValue(site);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("not-json", { status: 200 })),
  );
  const { domain, logger, transaction } = service();
  try {
    await expect(domain.reconcileDomain()).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      {
        err: expect.any(Error),
        domain: "site.example.test",
        reason: "probe_failed",
      },
      "Domain verification probe failed",
    );
    expect(transaction).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("applies the verified domain after a successful probe", async () => {
  readSetting.mockResolvedValue(site);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ ok: true, data: { initialized: true } })),
  );
  const sentinel = new Error("transaction reached");
  const transaction = vi.fn(async () => {
    throw sentinel;
  });
  const { domain, logger } = service(transaction);
  try {
    await expect(domain.reconcileDomain()).rejects.toBe(sentinel);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(logger.warn).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
