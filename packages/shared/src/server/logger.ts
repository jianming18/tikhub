import { createRequire } from "node:module";
import pino, { type DestinationStream, type Level } from "pino";
import { isDevelopmentEnvironment } from "./env.js";

const sensitiveFields = [
  "token",
  "accessToken",
  "refreshToken",
  "secret",
  "password",
  "apiKey",
  "presignedUrl",
  "authorization",
  "cookie",
  "set-cookie",
];
const sensitiveKeys = new Set(
  sensitiveFields.map((field) => field.toLowerCase()),
);
const censor = "[Redacted]";

const redact = {
  paths: [
    ...sensitiveFields.flatMap((field) => [field, `*.${field}`]),
    "req.headers.cookie",
    "req.headers.authorization",
  ],
  censor,
};

function redactNestedFields(line: string): string {
  // Pino path wildcards cover a fixed depth. Scrub serialized fields at any depth,
  // including values emitted by child bindings, serializers and toJSON methods.
  const value = JSON.parse(line, (key, value: unknown) =>
    sensitiveKeys.has(key.toLowerCase()) ? censor : value,
  );
  return `${JSON.stringify(value)}\n`;
}

export function createLogger({
  service,
  level = "info",
  destination,
}: {
  service: string;
  level?: Level;
  destination?: DestinationStream;
}) {
  const options = {
    name: service,
    level,
    redact,
    hooks: { streamWrite: redactNestedFields },
  };

  if (destination) {
    return pino(options, destination);
  }
  if (isDevelopmentEnvironment()) {
    // The development dependency is resolved only when pretty output is requested.
    const require = createRequire(import.meta.url);
    const pretty: typeof import("pino-pretty") = require("pino-pretty");
    return pino(options, pretty({ sync: true }));
  }
  return pino(options);
}
