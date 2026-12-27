import { Writable } from "node:stream";
import { expect, it } from "vitest";
import { createLogger } from "./index.js";

it("redacts structured secrets at every depth and preserves child context", () => {
  let output = "";
  const destination = new Writable({
    write(chunk, _encoding, done) {
      output += chunk.toString();
      done();
    },
  });
  const logger = createLogger({
    service: "worker",
    level: "debug",
    destination,
  });
  const child = logger.child({
    jobId: "job-1",
    userId: "user-1",
    recordId: "record-1",
    bindings: { session: [{ token: "raw-child-binding" }] },
  });

  child.debug(
    {
      token: "raw-root-token",
      request: {
        token: "raw-token",
        accessToken: "raw-access-token",
        refreshToken: "raw-refresh-token",
        secret: "raw-secret",
        password: "raw-password",
        apiKey: "raw-api-key",
        presignedUrl: "raw-presigned-url",
        authorization: "raw-authorization",
      },
      req: {
        headers: { cookie: "raw-cookie" },
      },
      nested: {
        requests: [
          {
            req: {
              headers: {
                Cookie: "raw-nested-cookie",
                Authorization: "raw-nested-auth",
              },
            },
          },
        ],
        response: {
          toJSON: () => ({ levels: [{ apiKey: "raw-serialized-key" }] }),
        },
      },
    },
    "Job started",
  );

  expect(output).not.toContain("raw-");
  expect(output.trim().split("\n")).toHaveLength(1);
  const event = JSON.parse(output);
  expect(event).toMatchObject({
    name: "worker",
    level: 20,
    msg: "Job started",
    jobId: "job-1",
    userId: "user-1",
    recordId: "record-1",
    token: "[Redacted]",
    bindings: { session: [{ token: "[Redacted]" }] },
    req: { headers: { cookie: "[Redacted]" } },
    nested: {
      requests: [
        {
          req: {
            headers: { Cookie: "[Redacted]", Authorization: "[Redacted]" },
          },
        },
      ],
      response: { levels: [{ apiKey: "[Redacted]" }] },
    },
  });
  expect(Object.values(event.request)).toEqual(Array(8).fill("[Redacted]"));
});

it("defaults to info when the caller omits the level", () => {
  const events: string[] = [];
  const logger = createLogger({
    service: "worker",
    destination: { write: (line) => events.push(line) },
  });

  logger.debug("Debug details");
  logger.info("Worker entry point initialized");

  expect(events).toHaveLength(1);
  expect(JSON.parse(events[0])).toMatchObject({
    level: 30,
    msg: "Worker entry point initialized",
  });
});
