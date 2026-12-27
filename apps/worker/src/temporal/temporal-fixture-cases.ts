import { once } from "node:events";
import { createServer } from "node:http";

export type S3Fixture = {
  endpoint: string;
  deletes: string[];
  setClip(buffer: Buffer | undefined): void;
  getCover(): Buffer | undefined;
  setRejectCover(value: boolean): void;
  close(): void;
};

export async function startS3Fixture(): Promise<S3Fixture> {
  let clip: Buffer | undefined;
  let cover: Buffer | undefined;
  let rejectCover = false;
  const deletes: string[] = [];
  const server = createServer(async (request, response) => {
    if (request.method === "GET" && clip) {
      const parts = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? "");
      if (!parts) return response.writeHead(416).end();
      const bytes = clip.subarray(Number(parts[1]), Number(parts[2]) + 1);
      return response
        .writeHead(206, {
          "Content-Range": `bytes ${parts[1]}-${parts[2]}/${clip.length}`,
          "Content-Length": bytes.length,
        })
        .end(bytes);
    }
    if (request.method === "HEAD") return response.writeHead(200).end();
    if (request.method === "PUT") {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      cover = Buffer.concat(chunks);
      if (rejectCover) return response.writeHead(503).end();
      return response.writeHead(200).end();
    }
    if (request.method === "DELETE") {
      const url = new URL(request.url ?? "/", "http://localhost");
      deletes.push(url.searchParams.get("uploadId") ?? url.pathname);
      return response.writeHead(204).end();
    }
    response.writeHead(405).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing S3 test endpoint");
  return {
    endpoint: `http://127.0.0.1:${address.port}`,
    deletes,
    setClip: (buffer) => {
      clip = buffer;
    },
    getCover: () => cover,
    setRejectCover: (value) => {
      rejectCover = value;
    },
    close: () => {
      server.close();
    },
  };
}
