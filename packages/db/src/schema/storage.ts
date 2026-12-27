import {
  mediaFileStatusSchema,
  mediaMetadataStatusSchema,
  storageNodeStatusSchema,
} from "@tikhub/shared";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  unique,
} from "drizzle-orm/pg-core";
import { users } from "./auth.js";
import { mediaFolders, mediaTags } from "./collections.js";
import {
  auditTimestamps,
  enumValues,
  exactBigint,
  instant,
} from "./columns.js";

export const storageNodes = pgTable(
  "storage_nodes",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull().unique(),
    status: text("status")
      .$type<(typeof storageNodeStatusSchema.options)[number]>()
      .default(storageNodeStatusSchema.enum.active)
      .notNull(),
    capacityLimitBytes: exactBigint("capacity_limit_bytes")
      .default(sql`0`)
      .notNull(),
    usedBytes: exactBigint("used_bytes").default(sql`0`).notNull(),
    lastSelectedAt: instant("last_selected_at"),
    accountingGeneration: exactBigint("accounting_generation")
      .default(sql`0`)
      .notNull(),
    accountId: text("account_id").notNull().unique(),
    analyticsEncrypted: text("analytics_encrypted").notNull(),
    configVersion: integer("config_version").default(1).notNull(),
    lastSuccessAt: instant("last_success_at"),
    periodStart: instant("period_start").notNull(),
    periodEnd: instant("period_end").notNull(),
    objectBytes: exactBigint("object_bytes"),
    classA: integer("class_a"),
    classB: integer("class_b"),
    sampleAt: instant("sample_at"),
    operationsAt: instant("operations_at"),
    nextSyncAt: instant("next_sync_at").defaultNow(),
    failures: integer("failures").notNull().default(0),
    syncError:
      text("sync_error").$type<
        typeof import("@tikhub/shared").r2FailureSchema.options[number]
      >(),
    bucket: text("bucket").notNull(),
    accessKeyEncrypted: text("access_key_encrypted").notNull(),
    secretKeyEncrypted: text("secret_key_encrypted").notNull(),
    ...auditTimestamps(),
  },
  (table) => [
    index("storage_sync_due").on(table.nextSyncAt),
    check("storage_period", sql`${table.periodStart}<${table.periodEnd}`),
    check(
      "storage_nodes_status_check",
      enumValues(table.status, storageNodeStatusSchema.options),
    ),
  ],
);

export const r2Budgets = pgTable(
  "r2_budgets",
  {
    // Account budgets survive node removal and reconnection within a period.
    accountId: text("account_id").notNull(),
    period: instant("period").notNull(),
    kind: text("kind").$type<"a" | "b">().notNull(),
    baseline: integer("baseline").notNull(),
    reserved: integer("reserved").default(0).notNull(),
    consumed: integer("consumed").default(0).notNull(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.period, t.kind] })],
);

export const mediaFiles = pgTable(
  "media_files",
  {
    id: text("id").primaryKey(),
    // The SQL detach trigger clears classification while retaining the object for cleanup.
    userId: text("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    storageNodeId: text("storage_node_id").references(() => storageNodes.id, {
      onDelete: "set null",
    }),
    coverForId: text("cover_for_id"),
    objectKey: text("object_key").notNull().unique(),
    multipartId: text("multipart_id"),
    multipartStarted: boolean("multipart_started").notNull().default(false),
    uploadLease: text("upload_lease"),
    uploadLeaseUntil: instant("upload_lease_until"),
    uploadFingerprint: text("upload_fingerprint"),
    originalFilename: text("original_filename").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: exactBigint("size_bytes").notNull(),
    durationSeconds: numeric("duration_seconds", {
      precision: 12,
      scale: 3,
      mode: "number",
    }),
    folderId: text("folder_id"),
    width: integer("width"),
    height: integer("height"),
    videoCodec: text("video_codec"),
    audioCodec: text("audio_codec"),
    thumbnailPending: boolean("thumbnail_pending").notNull().default(false),
    thumbnailKey: text("thumbnail_key"),
    thumbnailSizeBytes: exactBigint("thumbnail_size_bytes"),
    metadataStatus: text("metadata_status")
      .$type<(typeof mediaMetadataStatusSchema.options)[number]>()
      .notNull()
      .default(mediaMetadataStatusSchema.enum.pending),
    status: text("status")
      .$type<(typeof mediaFileStatusSchema.options)[number]>()
      .default(mediaFileStatusSchema.enum.pending_upload)
      .notNull(),
    expiresAt: instant("expires_at"),
    deleteAfterAt: instant("delete_after_at"),
    cleanupAccountingGeneration: exactBigint("cleanup_accounting_generation"),
    ...auditTimestamps(),
  },
  (table) => [
    // PostgreSQL column-specific SET NULL is recorded in the SQL migration.
    foreignKey({
      name: "media_files_owned_folder_fk",
      columns: [table.userId, table.folderId],
      foreignColumns: [mediaFolders.userId, mediaFolders.id],
    }).onDelete("set null"),
    unique("media_files_user_id_key").on(table.userId, table.id),
    index("media_files_user_created_idx").on(
      table.userId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    index("media_files_user_folder_idx").on(
      table.userId,
      table.folderId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    check(
      "media_files_metadata_status_check",
      enumValues(table.metadataStatus, mediaMetadataStatusSchema.options),
    ),
    check(
      "media_files_thumbnail_size_check",
      sql`${table.thumbnailSizeBytes} is null or (${table.thumbnailKey} is not null and ${table.thumbnailSizeBytes} between 1 and 262144)`,
    ),
    check("media_files_duration_check", sql`${table.durationSeconds} > 0`),
    check(
      "media_files_dimensions_check",
      sql`(${table.width} is null and ${table.height} is null) or (${table.width} is not null and ${table.height} is not null and ${table.width} > 0 and ${table.height} > 0)`,
    ),
    check(
      "media_files_status_check",
      enumValues(table.status, mediaFileStatusSchema.options),
    ),
    check(
      "media_files_live_node_check",
      sql`${table.storageNodeId} is not null or ${table.status} = ${mediaFileStatusSchema.enum.deleted}`.inlineParams(),
    ),
    index("media_files_user_status_idx").on(table.userId, table.status),
    index("media_files_storage_node_status_idx").on(
      table.storageNodeId,
      table.status,
    ),
  ],
);

export const mediaFileTags = pgTable(
  "media_file_tags",
  {
    userId: text("user_id").notNull(),
    mediaFileId: text("media_file_id").notNull(),
    tagId: text("tag_id").notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.mediaFileId, table.tagId] }),
    foreignKey({
      name: "media_file_tags_owned_media_fk",
      columns: [table.userId, table.mediaFileId],
      foreignColumns: [mediaFiles.userId, mediaFiles.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "media_file_tags_owned_tag_fk",
      columns: [table.userId, table.tagId],
      foreignColumns: [mediaTags.userId, mediaTags.id],
    }).onDelete("cascade"),
    index("media_file_tags_tag_idx").on(
      table.userId,
      table.tagId,
      table.mediaFileId,
    ),
  ],
);

// A null expiry retains an asset for the saved site configuration, including hidden variants.
export const tourAssets = pgTable(
  "tour_assets",
  {
    id: text("id").primaryKey(),
    storageNodeId: text("storage_node_id")
      .notNull()
      .references(() => storageNodes.id, { onDelete: "restrict" }),
    mime: text("mime").notNull(),
    sizeBytes: exactBigint("size_bytes").notNull(),
    expiresAt: instant("expires_at"),
    retired: boolean("retired").notNull().default(false),
  },
  (table) => [
    index("tour_assets_expiry").on(table.expiresAt),
    index("tour_assets_node").on(table.storageNodeId),
    check("tour_assets_size", sql`${table.sizeBytes} > 0`),
  ],
);

// Separate from media_files so a committed S3 attempt survives a failed confirmation transaction.
export const r2UploadHolds = pgTable(
  "r2_upload_holds",
  {
    fileId: text("file_id")
      .primaryKey()
      .references(() => mediaFiles.id, { onDelete: "cascade" }),
    nodeId: text("node_id")
      .notNull()
      .references(() => storageNodes.id, { onDelete: "cascade" }),
    period: instant("period").notNull(),
    remainingA: integer("remaining_a").notNull(),
    remainingB: integer("remaining_b").notNull(),
    issuedSteps: text("issued_steps")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
  },
  (t) => [
    index("r2_holds_period").on(t.nodeId, t.period),
    check(
      "r2_nonnegative_hold",
      sql`${t.remainingA}>=0 and ${t.remainingB}>=0`,
    ),
  ],
);
