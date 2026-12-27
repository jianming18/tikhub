import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import {
  publishCoverBytes,
  thumbnailMaxBytes,
  thumbnailMaxEdge,
} from "@tikhub/shared";
import { mediaToolEnv } from "@tikhub/shared/server";
import type { videoSource } from "./storage.js";

type Source = Pick<ReturnType<typeof videoSource>, "read" | "size">;
const execute = promisify(execFile);

// A pipe cannot seek to a trailing MP4 index. Only expose this task's object to the local decoder.
async function withSource<T>(
  source: Source,
  signal: AbortSignal,
  run: (url: string) => Promise<T>,
) {
  const path = `/${randomUUID()}`;
  let requests = 0;
  const server = createServer(async (req, res) => {
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "bytes=0-");
    const start = Number(range?.[1]);
    const end = Math.min(
      Number(range?.[2] || source.size - 1),
      source.size - 1,
    );
    if (
      req.url !== path ||
      req.method !== "GET" ||
      ++requests > 128 ||
      !Number.isSafeInteger(start) ||
      !(start <= end)
    ) {
      res.writeHead(416).end();
      return;
    }
    const controller = new AbortController();
    res.once("close", () => controller.abort());
    const cancel = AbortSignal.any([signal, controller.signal]);
    try {
      const body = await source.read(start, end, cancel);
      res.writeHead(req.headers.range ? 206 : 200, {
        "Accept-Ranges": "bytes",
        "Content-Length": end - start + 1,
        "Content-Range": `bytes ${start}-${end}/${source.size}`,
      });
      await pipeline(body, res, { signal: cancel });
    } catch {
      res.destroy();
    }
  });
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Cannot bind video reader");
    return await run(`http://127.0.0.1:${address.port}${path}`);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

function tool(
  program: "ffmpeg" | "ffprobe",
  args: string[],
  signal: AbortSignal,
  maxBuffer = thumbnailMaxBytes,
) {
  return execute(
    program,
    [
      "-v",
      "error",
      "-max_alloc",
      "67108864",
      "-protocol_whitelist",
      "http,tcp",
      "-format_whitelist",
      "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm",
      "-threads",
      "1",
      ...args,
    ],
    {
      signal,
      timeout: 25_000,
      killSignal: "SIGKILL",
      maxBuffer,
      encoding: "buffer",
      env: mediaToolEnv(),
    },
  );
}

type Track = {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  duration?: string;
  side_data_list?: { rotation?: number }[];
  disposition?: { attached_pic?: number };
};
function codec(track?: Track) {
  return track?.codec_name && /^[a-z0-9_]{1,64}$/i.test(track.codec_name)
    ? track.codec_name
    : null;
}

export async function inspectVideo(
  source: Source,
  signal: AbortSignal,
  generateCover: boolean,
) {
  return withSource(source, signal, async (url) => {
    const { stdout } = await tool(
      "ffprobe",
      [
        "-show_entries",
        "format=duration:stream=codec_type,codec_name,width,height,duration:stream_side_data=rotation:stream_disposition=attached_pic",
        "-of",
        "json",
        url,
      ],
      signal,
    );
    const { streams, format } = JSON.parse(stdout.toString()) as {
      streams: Track[];
      format?: { duration?: string };
    };
    const index = streams.findIndex(
      (track) =>
        track.codec_type === "video" && !track.disposition?.attached_pic,
    );
    const video = streams[index];
    const { width, height } = video ?? {};
    if (
      !width ||
      !height ||
      !Number.isSafeInteger(width) ||
      !Number.isSafeInteger(height) ||
      width < 1 ||
      height < 1 ||
      width * height > 67108864
    )
      throw new Error("Invalid video dimensions");
    const rotation =
      video.side_data_list?.find((row) => row.rotation != null)?.rotation ?? 0;
    const portrait = Math.abs(rotation) % 180 === 90;
    const duration = Number(format?.duration ?? video.duration);
    const metadata = {
      width: portrait ? height : width,
      height: portrait ? width : height,
      durationSeconds:
        duration >= 0.001 && duration < 999999999.999
          ? Math.round(duration * 1000) / 1000
          : undefined,
      videoCodec: codec(video),
      audioCodec: codec(streams.find((track) => track.codec_type === "audio")),
    };
    if (!generateCover) return { metadata, cover: null };
    const edge = thumbnailMaxEdge;
    const frame = await tool(
      "ffmpeg",
      [
        "-nostdin",
        "-i",
        url,
        "-map",
        `0:${index}`,
        "-frames:v",
        "1",
        "-vf",
        `scale=w='min(iw,${edge})':h='min(ih,${edge})':force_original_aspect_ratio=decrease`,
        "-threads",
        "1",
        "-c:v",
        "mjpeg",
        "-q:v",
        "5",
        "-f",
        "image2pipe",
        "-protocol_whitelist",
        "pipe",
        "pipe:1",
      ],
      signal,
    );
    signal.throwIfAborted();
    if (!frame.stdout.length) throw new Error("Missing video frame");
    return { metadata, cover: frame.stdout };
  });
}

export function extractPublishFrame(
  source: Source,
  ms: number,
  signal: AbortSignal,
) {
  return withSource(source, signal, async (url) => {
    const frame = await tool(
      "ffmpeg",
      [
        "-nostdin",
        "-ss",
        (ms / 1000).toFixed(3),
        "-i",
        url,
        "-map",
        "0:V:0",
        "-frames:v",
        "1",
        "-vf",
        "scale=w='min(iw,1280)':h='min(ih,1280)':force_original_aspect_ratio=decrease",
        "-threads",
        "1",
        "-c:v",
        "mjpeg",
        "-q:v",
        "3",
        "-f",
        "image2pipe",
        "-protocol_whitelist",
        "pipe",
        "pipe:1",
      ],
      signal,
      publishCoverBytes,
    );
    if (!frame.stdout.length) throw new Error("Missing publish frame");
    return frame.stdout;
  });
}
