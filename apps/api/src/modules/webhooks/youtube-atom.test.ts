import { expect, it } from "vitest";
import { YouTubeAtomService } from "./youtube-atom.service.js";

const channel = `UC${"a".repeat(22)}`;
const entry = `<entry><y:channelId>${channel}</y:channelId><y:videoId>0123456789A</y:videoId><updated>2025-01-03T01:00:00.123456789+00:00</updated></entry>`;
const feed = (contents: string) =>
  `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:y="http://www.youtube.com/xml/schemas/2015">${contents}</feed>`;
const atom = new YouTubeAtomService();
const parse = (xml: string) => atom.latestUpdate(Buffer.from(xml), channel);

it("uses the newest entry timestamp and validates the whole Atom feed", () => {
  expect(parse(feed(entry + entry.replace("01-03", "01-02")))).toEqual(
    new Date("2025-01-03T01:00:00.123Z"),
  );
  expect(parse(feed(""))).toBeNull();
  for (const xml of [
    feed(entry + entry.replace(channel, "unknown")),
    feed(entry.replace("<updated>", "<updated>duplicate</updated><updated>")),
    feed(entry).replace("schemas/2015", "schemas/other"),
    feed(entry).slice(0, -1),
    `<!DOCTYPE feed>${feed(entry)}`,
    feed("<a>".repeat(17) + "</a>".repeat(17)),
    feed("<a/>".repeat(2048)),
  ])
    expect(() => parse(xml)).toThrow();
});
