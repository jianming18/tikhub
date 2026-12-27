import { execFileSync, spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { extractPublishFrame, inspectVideo } from "./video-tools.js";

const available = ["ffmpeg", "ffprobe"].every(
  (name) => spawnSync(name, ["-version"]).status === 0,
);
it.runIf(available)(
  "probes a seekable S3 range source and generates a bounded JPEG",
  async () => {
    const data = execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=s=854x480:r=10:d=1",
      "-c:v",
      "mpeg4",
      "-movflags",
      "frag_keyframe+empty_moov",
      "-f",
      "mp4",
      "pipe:1",
    ]);
    const source = {
      size: data.length,
      read: async (start: number, end: number) => {
        const body = new Response(data.subarray(start, end + 1)).body;
        if (!body) throw new Error("Missing stream");
        return body;
      },
    };
    const result = await inspectVideo(
      source,
      new AbortController().signal,
      true,
    );
    expect(result.metadata).toMatchObject({
      width: 854,
      height: 480,
      durationSeconds: 1,
      videoCodec: "mpeg4",
      audioCodec: null,
    });
    expect(result.cover?.subarray(0, 2)).toEqual(Buffer.from([255, 216]));
    expect(result.cover?.length).toBeLessThanOrEqual(262144);
    const frame = await extractPublishFrame(
      source,
      500,
      new AbortController().signal,
    );
    expect([...frame.slice(0, 2)]).toEqual([255, 216]);
    const aborted = AbortSignal.abort();
    await expect(inspectVideo(source, aborted, false)).rejects.toThrow();
  },
);
