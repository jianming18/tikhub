import { expect, it } from "vitest";
import {
  ERROR_CODES,
  kpiStatusSchema,
  platformSchema,
  publicationTimeSourceSchema,
  publicationTimes,
} from "../../index.js";
import { csvResponse, exportMaxRows } from "./csv.js";
import { videosCsv, weeklyCsv } from "./rows.js";

it("emits a UTF-8 BOM, CRLF and RFC-style quoting after neutralizing formulas", async () => {
  const response = csvResponse({
    name: "test.csv",
    headers: ["header"],
    rows: [
      ["=CMD|example"],
      ["+1"],
      ["  -1"],
      ["\u0000 @SUM(1)"],
      ["\ttext"],
      ["\rtext"],
      ["\ntext"],
      ['引号,"\n'],
      [null],
      [0],
    ],
  });
  expect(response.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
  expect(response.headers.get("Content-Disposition")).toBe(
    'attachment; filename="test.csv"',
  );
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  const bytes = Buffer.from(await response.arrayBuffer());
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  expect(bytes.subarray(3).toString()).toBe(
    'header\r\n\'=CMD|example\r\n\'+1\r\n\'  -1\r\n\'\u0000 @SUM(1)\r\n\'\ttext\r\n"\'\rtext"\r\n"\'\ntext"\r\n"引号,""\n"\r\n\r\n0\r\n',
  );
});

it("keeps unavailable metrics blank and keeps observed zero", () => {
  const status = kpiStatusSchema.enum;
  const rows = videosCsv(
    [
      status.platform_unavailable,
      status.sync_failed,
      status.insufficient_snapshots,
    ].map((dataStatus) => ({
      socialAccountId: "account",
      platformVideoId: "work",
      platform: platformSchema.enum.youtube,
      mediaFileId: null,
      publishRecordId: null,
      platformUrl: null,
      title: null,
      publishedAt: null,
      publishedAtSource: null,
      confirmedAt: null,
      platformPublishedAt: null,
      shares: null,
      sharesStatus: dataStatus,
      lastCollectedAt: null,
      dataStatus,
      metrics: {
        views: { status: dataStatus, value: null, collectedAt: null },
        likes: {
          status: status.available,
          value: 0,
          collectedAt: "2026-01-01T00:00:00.000Z",
        },
        comments: { status: dataStatus, value: null, collectedAt: null },
      },
    })),
  ).rows;
  for (const [index, kind] of [
    status.platform_unavailable,
    status.sync_failed,
    status.insufficient_snapshots,
  ].entries()) {
    expect(rows[index].slice(6)).toEqual([
      null,
      kind,
      null,
      0,
      status.available,
      "2026-01-01T00:00:00.000Z",
      null,
      kind,
      null,
      null,
      kind,
      null,
      null,
      null,
      null,
    ]);
  }
});

it("rejects 10,001 data rows before constructing a response", () => {
  const report = {
    name: "test.csv",
    headers: ["id"],
    rows: Array.from({ length: exportMaxRows }, () => ["id"]),
  };
  expect(csvResponse(report).status).toBe(200);
  expect(() =>
    csvResponse({ ...report, rows: [...report.rows, ["extra"]] }),
  ).toThrow(
    expect.objectContaining({
      code: ERROR_CODES.EXPORT_ROW_LIMIT_EXCEEDED,
      details: { maxRows: 10_000 },
    }),
  );
});

it("retains both timestamps, prefers the platform date and exports a measured zero shares", () => {
  const platformDate = "2025-01-15T00:00:00.000Z";
  const confirmation = "2025-01-16T00:07:00.000Z";
  const times = publicationTimes(platformDate, confirmation);
  expect(times.publishedAt).toBe(platformDate);
  const zero = {
    value: 0,
    status: kpiStatusSchema.enum.available,
    collectedAt: confirmation,
  } as const;
  const { headers, rows } = videosCsv([
    {
      ...times,
      platform: platformSchema.enum.tiktok,
      socialAccountId: "a",
      platformVideoId: "v",
      mediaFileId: null,
      publishRecordId: "r",
      platformUrl: null,
      title: null,
      viewChange: 0,
      shares: 0,
      sharesStatus: zero.status,
      dataStatus: zero.status,
      lastCollectedAt: confirmation,
      metrics: { views: zero, likes: zero, comments: zero },
    },
  ]);
  expect(headers).toHaveLength(rows[0].length);
  expect(headers.every((label) => /\p{Script=Han}/u.test(label))).toBe(true);
  expect(headers.at(-1)).toBe("播放变化");
  expect(rows[0].slice(headers.indexOf("累计分享"))).toEqual([
    0,
    zero.status,
    confirmation,
    platformDate,
    confirmation,
    publicationTimeSourceSchema.enum.platform,
    0,
  ]);
});

it("exports unique Chinese weekly headers even without accounts", async () => {
  const report = weeklyCsv({
    from: "2026-01-05",
    to: "2026-01-12",
    groups: [],
    unusedMedia: [],
  });
  expect(new Set(report.headers).size).toBe(46);
  expect(report.headers).toEqual(
    expect.arrayContaining([
      "账号粉丝 / 订阅变化",
      "账号公开作品数变化",
      "作品播放量平台未提供作品数",
    ]),
  );
  for (const label of report.headers)
    expect(label.replace("UTC", "")).not.toMatch(/[a-z]/i);
  expect((await csvResponse(report).text()).trim()).toBe(
    report.headers.join(","),
  );
});
