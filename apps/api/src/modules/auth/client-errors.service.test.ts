import { describe, expect, it, vi } from "vitest";
import { WebErrorsService } from "../../common/web-errors.service.js";
import { ClientErrorsService } from "./client-errors.service.js";

function request(
  body: string,
  headers: Record<string, string> = {
    origin: "http://localhost",
    "content-type": "application/json",
  },
) {
  return new Request("http://localhost/api/client-errors", {
    method: "POST",
    headers,
    body,
  });
}

describe("ClientErrorsService", () => {
  it("returns empty status responses for invalid reports", async () => {
    const webErrors = { recordClientError: vi.fn() };
    const service = new ClientErrorsService(
      webErrors as unknown as WebErrorsService,
    );
    const valid = JSON.stringify({ code: "NETWORK", page: "overview" });
    expect(
      (
        await service.report(
          request(valid, { "content-type": "application/json" }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await service.report(
          request(valid, {
            origin: "http://localhost",
            "content-type": "text/plain",
          }),
        )
      ).status,
    ).toBe(415);
    expect(
      (
        await service.report(
          request(JSON.stringify({ code: "NETWORK", page: "overview", x: 1 })),
        )
      ).status,
    ).toBe(400);
    expect((await service.report(request("x".repeat(600)))).status).toBe(400);
    expect(webErrors.recordClientError).not.toHaveBeenCalled();
  });

  it("records valid reports and returns 204", async () => {
    const webErrors = {
      recordClientError: vi.fn().mockResolvedValue(undefined),
    };
    const service = new ClientErrorsService(
      webErrors as unknown as WebErrorsService,
    );
    const response = await service.report(
      request(JSON.stringify({ code: "NETWORK", page: "overview" })),
    );
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(webErrors.recordClientError).toHaveBeenCalledWith({
      code: "NETWORK",
      page: "overview",
    });
  });

  it("returns 503 when the error store is unavailable", async () => {
    const webErrors = {
      recordClientError: vi.fn().mockRejectedValue(new Error("offline")),
    };
    const service = new ClientErrorsService(
      webErrors as unknown as WebErrorsService,
    );
    const response = await service.report(
      request(JSON.stringify({ code: "NETWORK", page: "overview" })),
    );
    expect(response.status).toBe(503);
    expect(await response.text()).toBe("");
  });
});
