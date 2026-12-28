import { Injectable } from "@nestjs/common";
import { youtubeAtomEntrySchema } from "@tikhub/shared";
import { SaxesParser } from "saxes";

const atom = "http://www.w3.org/2005/Atom";
const yt = "http://www.youtube.com/xml/schemas/2015";
const invalid = (): never => {
  throw new Error("Invalid YouTube feed");
};

export function latestUpdate(raw: Uint8Array, channel: string) {
  const parser = new SaxesParser({ xmlns: true });
  let depth = 0;
  let elements = 0;
  let entry: Record<string, string> | undefined;
  let field: string | undefined;
  let latest = 0;
  parser.on("doctype", invalid);
  parser.on("opentag", (tag) => {
    if (++depth > 16 || ++elements > 2048 || field) invalid();
    const { uri, local } = tag;
    if (depth === 1 && (uri !== atom || local !== "feed")) invalid();
    if (depth === 2 && uri === atom && local === "entry") entry = {};
    if (depth !== 3 || !entry) return;
    if (
      (uri === yt && (local === "videoId" || local === "channelId")) ||
      (uri === atom && local === "updated")
    ) {
      if (local in entry) invalid();
      field = local;
      entry[field] = "";
    }
  });
  const append = (text: string) => {
    if (!field || !entry) return;
    entry[field] += text;
    if (entry[field].length > 128) invalid();
  };
  parser.on("text", append);
  parser.on("cdata", append);
  parser.on("closetag", () => {
    if (depth === 3) field = undefined;
    if (depth === 2 && entry) {
      const value = youtubeAtomEntrySchema.parse(entry);
      if (value.channelId !== channel) invalid();
      const time = Date.parse(value.updated);
      if (time > Date.now() + 300000) invalid();
      latest = Math.max(latest, time);
      entry = undefined;
    }
    depth--;
  });
  parser.write(new TextDecoder("utf-8", { fatal: true }).decode(raw)).close();
  return latest ? new Date(latest) : null;
}

@Injectable()
export class YouTubeAtomService {
  latestUpdate(raw: Uint8Array, channel: string) {
    return latestUpdate(raw, channel);
  }
}
