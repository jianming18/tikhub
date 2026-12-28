import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import {
  allocationUsage,
  estimatedR2,
  mediaFiles,
  r2SampleFields,
  r2UploadHolds,
  recalibrateStorageUsage,
  reservedNodeBytes,
  scheduleR2,
  storageNodes,
  type Transaction,
  tourAssets,
} from "@tikhub/db";
import {
  ApiFailure,
  adminStorageNodeSchema,
  auditActionSchema,
  auditTargetSchema,
  ERROR_CODES,
  mediaFileStatusSchema,
  r2Allocation,
  r2CooldownSchema,
  r2SyncSchema,
  type StorageNodeInput,
  storageNodeStatusSchema,
} from "@tikhub/shared";
import { decryptSecret, encryptSecret } from "@tikhub/shared/server";
import { and, eq, ne, sql } from "drizzle-orm";
import { DatabaseService } from "../../common/database.service.js";
import { getApiEnv } from "../../config/env.js";
import { AdminAuditService } from "./admin-audit.service.js";
import { found } from "./found.js";
import { R2PreflightService } from "./r2-preflight.service.js";

const state = mediaFileStatusSchema.enum;

@Injectable()
export class AdminStorageService {
  constructor(
    private readonly database: DatabaseService,
    private readonly preflight: R2PreflightService,
    private readonly audit: AdminAuditService,
  ) {}

  private async assertNodeEmpty(tx: Transaction, id: string) {
    const [file] = await tx
      .select({ id: mediaFiles.id })
      .from(mediaFiles)
      .where(
        and(
          eq(mediaFiles.storageNodeId, id),
          ne(mediaFiles.status, state.deleted),
        ),
      )
      .limit(1);
    if (
      file ||
      (
        await tx
          .select({ id: tourAssets.id })
          .from(tourAssets)
          .where(eq(tourAssets.storageNodeId, id))
          .limit(1)
      ).length
    )
      throw new ApiFailure(
        ERROR_CODES.STORAGE_NODE_IN_USE,
        "Storage node still has files",
      );
  }

  private async nodeRow(id: string) {
    return found(
      (
        await this.database
          .getDb()
          .select()
          .from(storageNodes)
          .where(eq(storageNodes.id, id))
      )[0],
    );
  }

  async listNodes(id?: string) {
    const n = storageNodes;
    const rows = await this.database.getDb().transaction((tx) =>
      tx
        .select({
          node: {
            ...r2SampleFields,
            id: n.id,
            name: n.name,
            bucket: n.bucket,
            accountId: n.accountId,
            status: n.status,
            usedBytes: n.usedBytes,
            capacityLimitBytes: n.capacityLimitBytes,
            nextSyncAt: n.nextSyncAt,
            lastSuccessAt: n.lastSuccessAt,
            hasCredentials: sql<boolean>`(${n.accessKeyEncrypted}<>'' and ${n.secretKeyEncrypted}<>'')`,
            hasAnalyticsToken: sql<boolean>`${n.analyticsEncrypted}<>''`,
          },
          a: estimatedR2("a"),
          b: estimatedR2("b"),
          reserved: sql<string>`(${reservedNodeBytes(tx)})`,
        })
        .from(storageNodes)
        .where(id ? eq(storageNodes.id, id) : undefined)
        .orderBy(storageNodes.name),
    );
    return rows.map(({ node, a, b, reserved }) => {
      const usage = allocationUsage(node, a, b, reserved);
      const { pauseReason, writeAvailable } = r2Allocation(usage);
      return adminStorageNodeSchema.parse({
        ...node,
        ...usage,
        // Report sampled usage separately from local reservations used for admission.
        classA: node.classA,
        classB: node.classB,
        pauseReason,
        writeAvailable,
        lastSuccessAt: node.lastSuccessAt?.toISOString() ?? null,
        sampleAt: node.sampleAt?.toISOString() ?? null,
        operationsAt: node.operationsAt?.toISOString() ?? null,
        nextSyncAt: node.nextSyncAt?.toISOString() ?? null,
      });
    });
  }

  async recalibrateNodes(actorId?: string) {
    await this.database.getDb().transaction(async (tx) => {
      await recalibrateStorageUsage(tx);
      await this.audit.write(
        tx,
        actorId,
        "recalibrate_storage",
        "storage",
        null,
      );
    });
    return null;
  }

  async saveNode(
    input: Partial<StorageNodeInput>,
    id?: string,
    actorId?: string,
  ) {
    const {
      accessKeyId,
      secretAccessKey,
      analyticsToken,
      capacityLimitBytes,
      ...fields
    } = input;
    const master = getApiEnv().ENCRYPTION_MASTER_KEY;
    const previous = id ? await this.nodeRow(id) : undefined;
    const locationChanged =
      !previous ||
      (fields.accountId !== undefined &&
        fields.accountId !== previous.accountId) ||
      (fields.bucket !== undefined && fields.bucket !== previous.bucket);
    if (
      locationChanged &&
      (!accessKeyId || !secretAccessKey || !analyticsToken)
    )
      throw new ApiFailure(
        ERROR_CODES.VALIDATION_ERROR,
        "Missing R2 credentials",
      );
    const checkRequired =
      locationChanged || accessKeyId || secretAccessKey || analyticsToken;
    let verifiedPeriod:
      | { periodStart: string; periodEnd: string }
      | null
      | undefined;
    if (checkRequired) {
      const resolve = (value: string | undefined, encrypted?: string) =>
        value ?? decryptSecret(found(encrypted), master);
      const credentials = {
        accountId: found(fields.accountId ?? previous?.accountId),
        bucket: found(fields.bucket ?? previous?.bucket),
        accessKeyId: resolve(accessKeyId, previous?.accessKeyEncrypted),
        secretAccessKey: resolve(secretAccessKey, previous?.secretKeyEncrypted),
        analyticsToken: resolve(analyticsToken, previous?.analyticsEncrypted),
      };
      const report = await this.preflight.inspectR2(credentials);
      if (
        !report.storage ||
        !report.analytics ||
        report.cors === "incomplete" ||
        !report.period
      )
        throw new ApiFailure(
          ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
          "R2 configuration check failed",
          {
            storage: report.storage,
            analytics: report.analytics,
            period: report.period,
            cors: report.cors,
            issue: report.issue,
          },
        );
      verifiedPeriod = report.period;
    }
    const node = await this.database.getDb().transaction(async (tx) => {
      const current = id
        ? found(
            (
              await tx
                .select()
                .from(storageNodes)
                .where(eq(storageNodes.id, id))
                .for("update")
            )[0],
          )
        : undefined;
      if (
        current &&
        previous &&
        current.configVersion !== previous.configVersion
      )
        throw new ApiFailure(
          ERROR_CODES.INVALID_STATE_TRANSITION,
          "Storage node changed",
        );
      const accountId = found(fields.accountId ?? current?.accountId);
      const bucket = found(fields.bucket ?? current?.bucket);
      const start = new Date(
        found(verifiedPeriod?.periodStart ?? current?.periodStart),
      );
      const end = new Date(
        found(verifiedPeriod?.periodEnd ?? current?.periodEnd),
      );
      const changed =
        accountId !== current?.accountId || bucket !== current.bucket;
      const periodChanged =
        start.getTime() !== current?.periodStart.getTime() ||
        end.getTime() !== current.periodEnd.getTime();
      if (
        (changed && (!accessKeyId || !secretAccessKey || !analyticsToken)) ||
        start >= end ||
        end.getTime() - start.getTime() > 32 * 86400000 ||
        (periodChanged && (start > new Date() || end <= new Date()))
      )
        throw new ApiFailure(
          ERROR_CODES.VALIDATION_ERROR,
          "Check R2 credentials and billing period",
        );
      if (current && changed) await this.assertNodeEmpty(tx, current.id);
      if (current && !changed && periodChanged) {
        if (
          start.getTime() !== current.periodStart.getTime() &&
          start < current.periodEnd
        )
          throw new ApiFailure(
            ERROR_CODES.VALIDATION_ERROR,
            "Overlapping billing period",
          );
        await tx
          .update(r2UploadHolds)
          .set({ period: start })
          .where(eq(r2UploadHolds.nodeId, current.id));
      }
      const disabled = storageNodeStatusSchema.enum.disabled;
      const paused = (fields.status ?? current?.status) === disabled;
      const samePeriod =
        current?.accountId === accountId &&
        current.periodStart.getTime() === start.getTime();
      // Read-only leaves prior uploads and publication reads usable. New allocations still lock and check status.
      const reset =
        changed ||
        periodChanged ||
        accessKeyId ||
        secretAccessKey ||
        analyticsToken ||
        paused !== (current?.status === disabled);
      const values = {
        ...fields,
        accountId,
        bucket,
        periodStart: start,
        periodEnd: end,
        capacityLimitBytes:
          capacityLimitBytes === undefined
            ? undefined
            : BigInt(capacityLimitBytes),
        accessKeyEncrypted: accessKeyId
          ? encryptSecret(accessKeyId, master)
          : undefined,
        secretKeyEncrypted: secretAccessKey
          ? encryptSecret(secretAccessKey, master)
          : undefined,
        analyticsEncrypted: analyticsToken
          ? encryptSecret(analyticsToken, master)
          : undefined,
        ...(reset
          ? {
              configVersion: (current?.configVersion ?? 0) + 1,
              nextSyncAt: paused ? null : new Date(),
              failures: 0,
              syncError: null,
              operationsAt: null,
              // Credentials and bucket changes invalidate freshness, never the account high-water mark.
              ...(samePeriod
                ? {}
                : {
                    classA: null,
                    classB: null,
                  }),
              ...(changed
                ? {
                    lastSuccessAt: null,
                    objectBytes: null,
                    sampleAt: null,
                  }
                : {}),
            }
          : {}),
        updatedAt: new Date(),
      };
      const nodeId = id ?? randomUUID();
      const [existing] = await tx
        .select({ id: storageNodes.id })
        .from(storageNodes)
        .where(
          and(
            eq(storageNodes.accountId, accountId),
            ne(storageNodes.id, nodeId),
          ),
        );
      if (existing)
        throw new ApiFailure(
          ERROR_CODES.NAME_ALREADY_EXISTS,
          "Duplicate Cloudflare account",
        );
      await this.audit.write(
        tx,
        actorId,
        id ? "update_storage_node" : "create_storage_node",
        "storage_node",
        nodeId,
        input,
      );
      const [saved] = id
        ? await tx
            .update(storageNodes)
            .set(values)
            .where(eq(storageNodes.id, id))
            .returning()
        : await tx
            .insert(storageNodes)
            .values({
              ...values,
              id: nodeId,
              name: found(fields.name),
              accessKeyEncrypted: found(values.accessKeyEncrypted),
              secretKeyEncrypted: found(values.secretKeyEncrypted),
              analyticsEncrypted: found(values.analyticsEncrypted),
            })
            .returning();
      if (reset && saved.status !== storageNodeStatusSchema.enum.disabled)
        await scheduleR2(tx, saved);
      return saved;
    });
    return (await this.listNodes(found(node).id))[0];
  }

  deleteNode(id: string, actorId?: string) {
    return this.database.getDb().transaction(async (tx) => {
      found(
        (
          await tx
            .select()
            .from(storageNodes)
            .where(eq(storageNodes.id, id))
            .for("update")
        )[0],
      );
      await this.assertNodeEmpty(tx, id);
      await tx.delete(storageNodes).where(eq(storageNodes.id, id));
      await this.audit.write(
        tx,
        actorId,
        "delete_storage_node",
        "storage_node",
        id,
      );
      return null;
    });
  }

  async checkNode(id: string) {
    const node = await this.nodeRow(id);
    const master = getApiEnv().ENCRYPTION_MASTER_KEY;
    return this.preflight.inspectR2({
      accountId: node.accountId,
      bucket: node.bucket,
      accessKeyId: decryptSecret(node.accessKeyEncrypted, master),
      secretAccessKey: decryptSecret(node.secretKeyEncrypted, master),
      analyticsToken: decryptSecret(node.analyticsEncrypted, master),
    });
  }

  syncNode(id: string, actorId: string) {
    return this.database.getDb().transaction(async (tx) => {
      const node = found(
        (
          await tx
            .select()
            .from(storageNodes)
            .where(eq(storageNodes.id, id))
            .for("update")
        )[0],
      );
      const result = await scheduleR2(tx, node);
      if (!result)
        throw new ApiFailure(
          ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
          "Check R2 settings",
        );
      if ("retryAt" in result)
        throw new ApiFailure(
          ERROR_CODES.SYNC_COOLDOWN_ACTIVE,
          "Retry later",
          r2CooldownSchema.parse(result),
        );
      // 仅手动受理写审计，复用任务仍需保留本次申请，采集结果由 Worker 结算。
      await this.audit.write(
        tx,
        actorId,
        auditActionSchema.enum.request_r2_sync,
        auditTargetSchema.enum.storage_node,
        id,
        result,
      );
      return r2SyncSchema.parse(result);
    });
  }
}
