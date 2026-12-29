-- Read-only reconciliation queries for the Temporal switch (design 5.3.1).
-- Run before and after switching engines. Production deployment dirs do not include this file:
--   fetch it from the repo/CNB, then from the repo root:
--   docker compose --env-file <deploy-dir>/.env -f deploy/docker-compose.yml exec -T postgres sh -ec 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' < deploy/reconcile.sql
--   or copy reconcile.sql into the deployment dir and run there:
--   docker compose exec -T postgres sh -ec 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' < reconcile.sql

-- 1. 总览
select type, status, count(*) from task_outbox group by 1, 2 order by 1, 2;

-- 2. 未来排期（必须保留，切换后仍由 dispatcher 到期启动）
select count(*) as scheduled, min(run_at) as earliest, max(run_at) as latest
from task_outbox
where status = 'queued' and type = 'publish_video' and run_at > now();

-- 3. 到期未执行（切换后应被 Temporal 处理）
select type, count(*) as due, min(run_at) as oldest
from task_outbox
where status = 'queued' and run_at <= now()
group by 1 order by 1;

-- 4. 在途任务与租约
select id, type, attempts, max_attempts, locked_by, locked_at, locked_until,
       locked_until < now() as lease_expired
from task_outbox
where status = 'running'
order by locked_until;

-- 5. 活跃 dedupeKey 重复（应为 0）
select dedupe_key, count(*) from task_outbox
where status in ('queued', 'running') and dedupe_key is not null
group by 1 having count(*) > 1;

-- 6. queued 发布记录缺少活跃 publish 任务（应为 0）
select p.id from publish_records p
where p.status = 'queued'
  and not exists (
    select 1 from task_outbox j
    where j.dedupe_key = 'publish:' || p.id and j.status in ('queued', 'running')
  );

-- 7. queued 发布记录与 publish 任务 runAt 不一致（应为 0）
select p.id, p.scheduled_at, j.run_at
from publish_records p
join task_outbox j on j.dedupe_key = 'publish:' || p.id and j.status in ('queued', 'running')
where p.status = 'queued' and j.run_at <> p.scheduled_at;

-- 8. deleting 媒体缺少活跃 cleanup 任务（应为 0）
select m.id from media_files m
where m.status = 'deleting'
  and not exists (
    select 1 from task_outbox j
    where j.dedupe_key = 'cleanup:' || m.id and j.status in ('queued', 'running')
  );

-- 9. 待撤销 YouTube 缺少活跃任务（应为 0）
select r.job_id from youtube_revocations r
join task_outbox j on j.id = r.job_id
where j.status not in ('queued', 'running');

-- 10. R2 节点到期但无活跃任务（应为 0）
select n.id from storage_nodes n
where n.status <> 'disabled' and n.next_sync_at <= now()
  and not exists (
    select 1 from task_outbox j
    where j.dedupe_key = 'r2:' || n.id and j.status in ('queued', 'running')
  );

-- 11. 活跃账号到期但无活跃 sync 任务（应为 0）
select s.id from social_accounts s
where s.status = 'active' and s.paused = false and s.next_sync_at <= now()
  and not exists (
    select 1 from task_outbox j
    where j.dedupe_key = 'sync:account:' || s.id and j.status in ('queued', 'running')
  );

-- 12. 信息项：platform_accepted 且 submission_completed_at 为空但无活跃 poll 任务（需人工核对）
select p.id, p.platform, p.updated_at from publish_records p
where p.status = 'platform_accepted' and p.submission_completed_at is null
  and not exists (
    select 1 from task_outbox j
    where j.dedupe_key = 'poll:' || p.id and j.status in ('queued', 'running')
  );
