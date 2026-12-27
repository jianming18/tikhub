import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(
  new URL("../packages/db/package.json", import.meta.url),
);
const { Client } = require("pg");

const url = process.env.TIKHUB_BROWSER_DATABASE_URL ?? process.env.DATABASE_URL;
assert.ok(
  url,
  "Set TIKHUB_BROWSER_DATABASE_URL (or DATABASE_URL) to an isolated test database",
);
const database = new URL(url).pathname.slice(1);
assert.ok(
  /test/i.test(database),
  `Refusing to seed non-test database: ${database}`,
);

const memberEmail = process.env.TIKHUB_BROWSER_EMAIL ?? "jamie@example.test";
const adminEmail =
  process.env.TIKHUB_BROWSER_ADMIN_EMAIL ?? "alex@example.test";
const username = process.env.TIKHUB_BROWSER_ACCOUNT_USERNAME ?? "jamieframes";
const videoCount = Number(process.env.TIKHUB_BROWSER_VIDEO_COUNT ?? 25);

const client = new Client({ connectionString: url });
await client.connect();
try {
  const member = (
    await client.query("select id from users where email = $1", [memberEmail])
  ).rows[0];
  const admin = (
    await client.query("select id from users where email = $1", [adminEmail])
  ).rows[0];
  assert.ok(
    member,
    `Create the member account ${memberEmail} through the real registration flow first`,
  );
  assert.ok(
    admin,
    `Create the admin account ${adminEmail} through /setup first`,
  );

  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const periodStart = new Date(now.getTime() - 86400000).toISOString();
  const periodEnd = new Date(now.getTime() + 27 * 86400000).toISOString();

  await client.query(
    `insert into social_accounts (
       id, user_id, platform, platform_account_id, username, display_name,
       platform_profile, status, access_token_encrypted, follower_count,
       total_views, total_likes, video_count, last_synced_at, created_at, updated_at
     ) values ($1, $2, 'youtube', $3, $4, $5, $6::jsonb, 'active', 'v1:fixture',
       4860, null, 35700, 29, $7, now(), now())
     on conflict (id) do update set
       username = excluded.username,
       display_name = excluded.display_name,
       status = 'active'`,
    [
      "fixture-account-youtube",
      member.id,
      "UCfixtureAccount00000001",
      username,
      "Jamie Frames",
      JSON.stringify({
        followingCount: 0,
        verified: false,
        biography: "Jamie Frames · Travel and photography",
      }),
      now.toISOString(),
    ],
  );

  await client.query(
    `insert into storage_nodes (
       id, name, status, capacity_limit_bytes, used_bytes, account_id,
       analytics_encrypted, config_version, last_success_at, period_start,
       period_end, object_bytes, class_a, class_b, sample_at, operations_at,
       next_sync_at, failures, bucket, access_key_encrypted,
       secret_key_encrypted, created_at, updated_at
     ) values ('storage-primary', 'Primary', 'active', 2000000000, 0, $1,
       'v1:fixture', 1, $2, $3, $4, 200000000, 1200, 9000, $2, $2, $2, 0,
       'tikhub-media', 'v1:fixture', 'v1:fixture', now(), now())
     on conflict do nothing`,
    ["1".repeat(32), now.toISOString(), periodStart, periodEnd],
  );

  for (let i = 1; i <= videoCount; i++) {
    const id = `fixture-video-${String(i).padStart(2, "0")}`;
    const publishedAt = new Date(now.getTime() - i * 86400000).toISOString();
    await client.query(
      `insert into video_performance_snapshots (
         user_id, platform, social_account_id, platform_video_id, metric_date,
         collected_at, view_count, like_count, share_count, comment_count,
         platform_title, platform_published_at, data_status, metric_states
       ) values ($1, 'youtube', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
         'available', '{}'::jsonb)
       on conflict do nothing`,
      [
        member.id,
        "fixture-account-youtube",
        id,
        today,
        now.toISOString(),
        1000 + i,
        100 + i,
        10 + i,
        5 + i,
        `Fixture video ${i}`,
        publishedAt,
      ],
    );
  }

  console.log(
    `Seeded isolated browser fixtures in ${database}: account @${username}, storage node Primary, ${videoCount} video snapshots`,
  );
} finally {
  await client.end();
}
