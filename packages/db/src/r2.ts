import {
  platformSchema,
  publishChunks,
  publishStatusSchema,
  r2Limits,
  storageNodeStatusSchema,
} from "@tikhub/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "./client.js";
import { enqueue, jobState, jobType, type Transaction } from "./queue.js";
import {
  r2Budgets as budgets,
  r2UploadHolds as holds,
  jobs,
  mediaFiles,
  storageNodes as nodes,
  publishRecords,
} from "./schema/index.js";
import { reservedNodeBytes } from "./storage-accounting.js";

type Node = typeof nodes.$inferSelect;
const status = storageNodeStatusSchema.enum;

export async function scheduleR2(tx: Transaction, node: Node) {
  if (node.status === status.disabled) return;
  const dedupeKey = `r2:${node.id}`;
  const existing = async () => {
    const [pending] = await tx
      .select({ taskId: jobs.id })
      .from(jobs)
      .where(
        and(
          eq(jobs.dedupeKey, dedupeKey),
          inArray(jobs.status, [jobState.running, jobState.queued]),
        ),
      );
    return pending && { ...pending, reused: true };
  };
  const pending = await existing();
  if (pending) return pending;
  if (!node.nextSyncAt) return;
  if (node.nextSyncAt > new Date())
    return { retryAt: node.nextSyncAt.toISOString() };
  const [job] = await enqueue(tx, {
    type: jobType.r2_usage_sync,
    dedupeKey,
    payload: { nodeId: node.id, version: node.configVersion },
  });
  return job ? { taskId: job.id, reused: false } : existing();
}

export function r2ReadFresh(n: Node, now = Date.now()) {
  return Boolean(
    (n.syncError === "missing" ||
      n.syncError === "inventory" ||
      n.syncError === "budget" ||
      !n.syncError) &&
      n.periodStart.getTime() <= now &&
      now < n.periodEnd.getTime() &&
      n.classB !== null &&
      n.operationsAt &&
      n.operationsAt >= n.periodStart &&
      n.operationsAt.getTime() <= now &&
      now - n.operationsAt.getTime() < r2Limits.freshnessMs,
  );
}
// A shared projection keeps encrypted credentials out of scheduling, alert and dashboard reads.
export const r2SampleFields = {
  syncError: nodes.syncError,
  periodStart: nodes.periodStart,
  periodEnd: nodes.periodEnd,
  objectBytes: nodes.objectBytes,
  classA: nodes.classA,
  classB: nodes.classB,
  sampleAt: nodes.sampleAt,
  operationsAt: nodes.operationsAt,
};
type UsageSample = Pick<Node, keyof typeof r2SampleFields>;
export function r2Fresh(n: UsageSample, now = Date.now()) {
  const recent = (d: Date | null) =>
    d && d.getTime() <= now && now - d.getTime() < r2Limits.freshnessMs;
  return Boolean(
    !n.syncError &&
      n.periodStart.getTime() <= now &&
      now < n.periodEnd.getTime() &&
      n.objectBytes !== null &&
      n.classA !== null &&
      n.classB !== null &&
      recent(n.sampleAt) &&
      recent(n.operationsAt) &&
      n.operationsAt &&
      n.operationsAt >= n.periodStart,
  );
}

export function r2Space(tx: Transaction, bytes: bigint) {
  return sql`greatest(${nodes.usedBytes},${nodes.objectBytes})+(${reservedNodeBytes(tx)})+${bytes} <= least(nullif(${nodes.capacityLimitBytes},0),${r2Limits.bytes}::bigint)`;
}

// Queued demand follows cancellations and reschedules without a second publication ledger.
// At submission, the same transaction changes queued to running and charges the actual read plan.
export function queuedR2Reads(node?: Pick<Node, "id" | "periodEnd">) {
  const { youtube, tiktok, tiktokLimit } = publishChunks;
  const source = node?.id ?? sql`${nodes}.${sql.identifier(nodes.id.name)}`;
  const end =
    node?.periodEnd.toISOString() ??
    sql`${nodes}.${sql.identifier(nodes.periodEnd.name)}`;
  return sql<number>`(select coalesce(sum(case when p.platform=${platformSchema.enum.youtube}
   then (m.size_bytes+${youtube - 1}::bigint)/${youtube}::bigint
   else greatest(1,m.size_bytes/greatest(${tiktok}::bigint,(m.size_bytes+${tiktokLimit - 1}::bigint)/${tiktokLimit}::bigint)) end),0)
   from ${publishRecords} p inner join ${mediaFiles} m on m.id=p.media_file_id and m.user_id=p.user_id
   where m.storage_node_id=${source} and p.status=${publishStatusSchema.enum.queued} and p.scheduled_at<${end})`.mapWith(
    Number,
  );
}

export function estimatedR2(kind: "a" | "b", includeQueued = true) {
  const cloud = kind === "a" ? nodes.classA : nodes.classB;
  // Qualify the outer account explicitly. Drizzle strips columns in single-table projections.
  const remaining = kind === "a" ? holds.remainingA : holds.remainingB;
  return sql<
    number | null
  >`case when ${cloud} is not null then ${kind === "b" && includeQueued ? queuedR2Reads() : sql`0`}+(select coalesce(sum(${remaining}),0) from ${holds} where ${holds.nodeId}=${nodes.id} and ${holds.period}=${nodes.periodStart})+greatest(${cloud},(select baseline::bigint+reserved+consumed from ${budgets} where account_id=${nodes}.${sql.identifier(nodes.accountId.name)} and period=${nodes.periodStart} and kind=${kind})) end`.mapWith(
    Number,
  );
}

// When the provider overtakes the ledger, absorb the gap before adding a new attempt.
// Otherwise a large provider total could hide arbitrarily many new local charges.
async function recordAttempt(
  tx: Transaction,
  node: Pick<Node, "accountId" | "periodStart">,
  kind: "a" | "b",
  baseline: number,
  reserved: number,
  consumed: number,
) {
  await tx
    .insert(budgets)
    .values({
      accountId: node.accountId,
      period: node.periodStart,
      kind,
      baseline,
      reserved,
      consumed,
    })
    .onConflictDoUpdate({
      target: [budgets.accountId, budgets.period, budgets.kind],
      set: {
        baseline: sql`greatest(${budgets.baseline},excluded.baseline-${budgets.reserved}-${budgets.consumed})`,
        reserved: sql`${budgets.reserved}+excluded.reserved`,
        consumed: sql`${budgets.consumed}+excluded.consumed`,
      },
    });
}

// Lock before reading the budget in a separate statement so concurrent reservations are visible.
export async function chargeR2(
  tx: Transaction,
  source: Node,
  a: number,
  b: number,
  mode: "normal" | "finish" | "link" | "publish" = "normal",
  fileId?: string,
  step?: string,
) {
  const [n] = await tx
    .select()
    .from(nodes)
    .where(eq(nodes.id, source.id))
    .for("no key update");
  if (
    !n ||
    n.configVersion !== source.configVersion ||
    n.periodStart.getTime() !== source.periodStart.getTime() ||
    n.status === status.disabled ||
    (a && n.classA === null) ||
    !(a && !fileId ? r2Fresh(n) : r2ReadFresh(n)) ||
    (a && n.status !== status.active && mode !== "finish" && !fileId)
  )
    return false;
  // No signed URL can outlive its budget window.
  if (
    mode === "link" &&
    n.periodEnd.getTime() - Date.now() < (a ? 900000 : 300000)
  )
    return false;
  // An attempt consumes its own committed allowance, never another file's.
  const [hold] = fileId
    ? await tx
        .select()
        .from(holds)
        .where(
          and(
            eq(holds.fileId, fileId),
            eq(holds.nodeId, n.id),
            eq(holds.period, n.periodStart),
          ),
        )
        .for("update")
    : [];
  if (fileId && !hold) return false;
  // Duplicate signatures, retries and resume listings are extra calls. Never use another step's hold.
  const first = step && !hold?.issuedSteps.includes(step);
  const preA = first ? Math.min(a, hold?.remainingA ?? 0) : 0,
    preB = first ? Math.min(b, hold?.remainingB ?? 0) : 0;
  if (n.status !== status.active && a && !hold && mode !== "finish")
    return false;
  const [usage] = await tx
    .select({
      a: a ? estimatedR2("a") : sql<number>`0`,
      b: b
        ? estimatedR2("b", mode !== "publish" && mode !== "finish")
        : sql<number>`0`,
    })
    .from(nodes)
    .where(eq(nodes.id, n.id));
  // Keep a small margin for completion and confirmation of already accepted uploads.
  const margin = mode === "finish" ? 0 : r2Limits.margin;
  if (
    (a && (usage.a ?? r2Limits.a) + a - preA > r2Limits.a - margin) ||
    (b && (usage.b ?? r2Limits.b) + b - preB > r2Limits.b - margin)
  )
    return false;
  if (hold && (preA || preB))
    await tx
      .update(holds)
      .set({
        issuedSteps: sql`array_append(${holds.issuedSteps},${step}::text)`,
        remainingA: hold.remainingA - preA,
        remainingB: hold.remainingB - preB,
      })
      .where(eq(holds.fileId, hold.fileId));
  for (const kind of ["a", "b"] as const) {
    const delta = kind === "a" ? a : b;
    if (!delta) continue;
    const baseline = kind === "a" ? n.classA : n.classB;
    if (baseline === null) return false;
    const reserved = mode === "link" ? delta : 0,
      consumed = delta - reserved;
    await recordAttempt(tx, n, kind, baseline, reserved, consumed);
  }
  return true;
}

// Diagnostic S3 requests must also fit inside the budget, even before the first successful sample.
export async function reserveR2Probe(
  db: Db,
  node: Pick<Node, "accountId" | "periodStart" | "periodEnd"> &
    Partial<Pick<Node, "id" | "configVersion">>,
  ops: { classA: number; classB: number } | undefined,
  a: number,
  b: number,
) {
  return db.transaction(async (tx) => {
    // A new connection can run diagnostics before a node exists.
    if (!node.id)
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${node.accountId}, 1))`,
      );
    const [current] = await tx
      .select()
      .from(nodes)
      .where(eq(nodes.accountId, node.accountId))
      .for("no key update");
    if (
      node.id &&
      (!current ||
        current.id !== node.id ||
        current.configVersion !== node.configVersion ||
        current.status === status.disabled)
    )
      return false;
    const now = new Date();
    if (
      node.periodStart > now ||
      node.periodEnd <= now ||
      node.periodEnd.getTime() - node.periodStart.getTime() > 32 * 86400000
    )
      return false;
    const same = current?.periodStart.getTime() === node.periodStart.getTime();
    if (current && !same && current.periodEnd > now) return false;
    const [held] = await tx
      .select({
        a: sql<number>`coalesce(sum(${holds.remainingA}),0)`.mapWith(Number),
        b: sql<number>`coalesce(sum(${holds.remainingB}),0)+${b && current ? queuedR2Reads({ id: current.id, periodEnd: node.periodEnd }) : sql`0`}`.mapWith(
          Number,
        ),
      })
      .from(holds)
      .where(eq(holds.nodeId, current?.id ?? ""));
    const local = await tx
      .select()
      .from(budgets)
      .where(
        and(
          eq(budgets.accountId, node.accountId),
          eq(budgets.period, node.periodStart),
        ),
      );
    for (const kind of ["a", "b"] as const) {
      const delta = kind === "a" ? a : b;
      if (!delta) continue;
      const previous = local.find((row) => row.kind === kind);
      const cloud = kind === "a" ? "classA" : "classB";
      const attempted = previous
        ? previous.baseline + previous.reserved + previous.consumed
        : 0;
      const high = Math.max(
        attempted,
        ops?.[cloud] ?? 0,
        same ? (current[cloud] ?? 0) : 0,
      );
      // An empty operations dataset cannot be treated as measured zero. One probe can seed a quiet period.
      if (!ops && (a > 0 || attempted > 0 || high > 0)) return false;
      if (high + held[kind] + delta > r2Limits[kind] - r2Limits.margin)
        return false;
    }
    for (const kind of ["a", "b"] as const) {
      const delta = kind === "a" ? a : b;
      if (!delta) continue;
      const field = kind === "a" ? "classA" : "classB";
      const baseline = Math.max(
        ops?.[field] ?? 0,
        same ? (current[field] ?? 0) : 0,
      );
      await recordAttempt(tx, node, kind, baseline, 0, delta);
    }
    return true;
  });
}
