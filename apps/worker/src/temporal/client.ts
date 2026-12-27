import { Client } from "@temporalio/client";
import { NativeConnection } from "@temporalio/worker";
import type { parseWorkerEnv } from "@tikhub/shared/server";

export type TemporalEnv = Pick<
  ReturnType<typeof parseWorkerEnv>,
  | "TEMPORAL_ADDRESS"
  | "TEMPORAL_NAMESPACE"
  | "TEMPORAL_TLS"
  | "TEMPORAL_API_KEY"
>;

export async function connectTemporal(env: TemporalEnv) {
  const connection = await NativeConnection.connect({
    address: env.TEMPORAL_ADDRESS,
    ...(env.TEMPORAL_TLS === "true" ? { tls: true } : {}),
    ...(env.TEMPORAL_API_KEY ? { apiKey: env.TEMPORAL_API_KEY } : {}),
  });
  const client = new Client({
    connection,
    namespace: env.TEMPORAL_NAMESPACE,
  });
  return { connection, client };
}
