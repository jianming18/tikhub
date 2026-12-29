import "reflect-metadata";
import { pathToFileURL } from "node:url";
import { NestFactory } from "@nestjs/core";
import { parseRedisEnv } from "@tikhub/shared/server";
import express from "express";
import { AppModule } from "./app.module.js";
import { LoggerService } from "./common/logger.service.js";
import { securityHeadersMiddleware } from "./common/security-headers.middleware.js";
import { getApiEnv } from "./config/env.js";

export function startupEnv() {
  const env = getApiEnv();
  parseRedisEnv();
  return env;
}

async function start() {
  const env = startupEnv();
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.setGlobalPrefix("api");
  app.getHttpAdapter().getInstance().disable("x-powered-by");
  app.use(securityHeadersMiddleware);
  app.use(express.raw({ type: "*/*", limit: env.API_BODY_LIMIT }));
  app.enableShutdownHooks();
  const server = app.getHttpServer();
  server.keepAliveTimeout = 905_000;
  server.headersTimeout = 906_000;
  await app.listen(env.API_PORT, env.API_HOST);
  app
    .get(LoggerService)
    .info({ port: env.API_PORT, host: env.API_HOST }, "API server listening");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await start();
}
