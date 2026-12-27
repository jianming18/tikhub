import {
  calendarClock,
  calendarDate,
  calendarOffsetTime,
  type Platform,
  type PublishCopy,
  type PublishTarget,
  type PublishTargetEdit,
  platformSchema,
  publishFields,
  resolveCalendarTime,
  type SocialAccount,
} from "@tikhub/shared";
import { type ScheduleValue, scheduledIso } from "./publish-fields";
import {
  defaultTiktok,
  defaultYoutube,
  type PlatformFormParams,
} from "./publish-parameter-fields";

const { tiktok, youtube } = platformSchema.enum;
const emptyCopy: PublishCopy = { title: "", description: "", tags: [] };
const immediate = {
  timing: "now",
  date: { date: null, time: "" },
} as const;

export type Timing = {
  timing: "now" | "scheduled";
  date: ScheduleValue;
  timeZone?: string;
  original?: Pick<PublishTargetEdit, "scheduledAt" | "scheduleTimeZone">;
};

type PlatformOverride = { copy?: PublishCopy; timing?: Timing };
export type RowForm = {
  accountIds: string[];
  copy: PublishCopy;
  timing: Timing;
  params: PlatformFormParams;
  overrides: Partial<Record<Platform, PlatformOverride>>;
  variants: Record<string, PublishTargetEdit>;
  edited: { accounts?: boolean; tags?: boolean; declarations?: boolean };
};
type CopyChanges = Record<string, number>;
export type EditorRow = {
  mediaId: string;
  filename: string;
  form: RowForm;
  copyChanges?: Record<string, CopyChanges>;
};

export function newRow(mediaId: string, filename = mediaId): EditorRow {
  return {
    mediaId,
    filename,
    form: {
      accountIds: [],
      copy: emptyCopy,
      timing: immediate,
      params: {},
      overrides: {},
      variants: {},
      edited: {},
    },
  };
}

function scheduleEdit(timing: Timing) {
  if (timing.timing === "now")
    return { scheduledAt: null, scheduleTimeZone: null };
  if (timing.original) return timing.original;
  if (timing.timeZone) {
    const resolved = resolveCalendarTime(
      timing.date.date,
      timing.date.time,
      timing.timeZone,
    );
    return {
      scheduledAt: resolved.kind === "valid" ? resolved.scheduledAt : null,
      scheduleTimeZone: timing.timeZone,
    };
  }
  const scheduledAt = scheduledIso(timing.date);
  return { scheduledAt, scheduleTimeZone: "UTC" };
}

export function targetEdit(
  form: RowForm,
  platform: Platform,
  accountId: string,
): PublishTargetEdit {
  if (form.variants[accountId]) return form.variants[accountId];
  const override = form.overrides[platform];
  const copy = override?.copy ?? form.copy;
  return {
    copy:
      platform === tiktok
        ? { caption: copy.description, hashtags: copy.tags }
        : { title: copy.title, description: copy.description, tags: copy.tags },
    platformParams:
      platform === tiktok
        ? { [tiktok]: { ...defaultTiktok, ...form.params[tiktok] } }
        : { [youtube]: { ...defaultYoutube, ...form.params[youtube] } },
    ...scheduleEdit(override?.timing ?? form.timing),
  };
}

export function copyFromTarget({
  copy,
}: Pick<PublishTargetEdit, "copy">): PublishCopy {
  if (copy && ("caption" in copy || "hashtags" in copy))
    return {
      title: "",
      description: copy.caption ?? "",
      tags: copy.hashtags ?? [],
    };
  const entry = copy as {
    title?: string | null;
    description?: string | null;
    tags?: string[] | null;
  } | null;
  return {
    title: entry?.title ?? "",
    description: entry?.description ?? "",
    tags: entry?.tags ?? [],
  };
}

export function timingFromTarget({
  scheduledAt,
  scheduleTimeZone,
}: PublishTargetEdit): Timing {
  if (!scheduledAt) return immediate;
  const zone = scheduleTimeZone ?? "UTC";
  return {
    timing: "scheduled",
    date: {
      date: calendarDate(new Date(scheduledAt), zone),
      time: calendarClock(new Date(scheduledAt), zone),
    },
    timeZone: zone,
    original: {
      scheduledAt: calendarOffsetTime(new Date(scheduledAt), zone),
      scheduleTimeZone: zone,
    },
  };
}

export function previewContent(
  form: RowForm,
  account?: { id: string; platform: Platform },
) {
  if (!account) return { copy: form.copy };
  const { id, platform } = account;
  const edit = targetEdit(form, platform, id);
  const timing = timingFromTarget(edit);
  // A partially entered schedule has no instant yet. Never label it as immediate.
  const incomplete =
    !form.variants[id] &&
    !edit.scheduledAt &&
    (form.overrides[platform]?.timing ?? form.timing).timing === "scheduled";
  return {
    copy: copyFromTarget(edit),
    visibility: edit.platformParams?.[platform]?.visibility,
    timing,
    incomplete,
  };
}

function editableTarget(target: PublishTarget): PublishTargetEdit {
  const { platform, platformParams } = target;
  const copy =
    target.copy ??
    (platform === tiktok
      ? { caption: "", hashtags: [] }
      : { title: "", description: "", tags: [] });
  return { copy, platformParams, ...scheduleEdit(timingFromTarget(target)) };
}

export function togglePublishAccount(
  accountIds: string[],
  accounts: Pick<SocialAccount, "id" | "platform">[],
  target: Pick<SocialAccount, "id" | "platform">,
) {
  if (accountIds.includes(target.id)) {
    return accountIds.filter((id) => id !== target.id);
  }
  const byId = new Map(accounts.map((a) => [a.id, a.platform]));
  return [
    ...accountIds.filter((id) => byId.get(id) !== target.platform),
    target.id,
  ];
}

export function rowsFromTargets(targets: PublishTarget[]) {
  const rows = new Map<string, EditorRow>();
  const platformBase = new Map<string, PublishTargetEdit>();
  for (const target of targets) {
    const { mediaFileId, socialAccountId, platform } = target;
    const row =
      rows.get(mediaFileId) ?? newRow(mediaFileId, target.originalFilename);
    const { form } = row;
    const edit = editableTarget(target);
    const key = JSON.stringify([mediaFileId, platform]);
    const base = platformBase.get(key);
    if (!base) {
      platformBase.set(key, edit);
      form.overrides[platform] = {
        copy: copyFromTarget(target),
        timing: timingFromTarget(target),
      };
      Object.assign(form.params, target.platformParams);
      form.accountIds.push(socialAccountId);
    }
    form.edited = { accounts: true, tags: true, declarations: true };
    rows.set(mediaFileId, row);
  }
  return [...rows.values()];
}

export function missingPlatformFields(
  form: RowForm,
  platform: Platform,
  accountId: string,
) {
  const edit = targetEdit(form, platform, accountId);
  // Cover timestamps require the media duration and are checked at preflight.
  return publishFields(platform, edit.platformParams, edit.copy ?? null).filter(
    (field) =>
      field.startsWith("platformParams.") &&
      !field.endsWith(".coverTimestampMs"),
  );
}

function sameCopyValue(left: unknown, right: unknown) {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

export function recordCopyEdits(
  previous: EditorRow,
  next: EditorRow,
  accounts: SocialAccount[],
) {
  const copyChanges = { ...previous.copyChanges };
  const form = next.form;
  for (const { id, platform } of accounts) {
    if (
      !previous.form.accountIds.includes(id) &&
      !next.form.accountIds.includes(id)
    )
      continue;
    const before = targetEdit(previous.form, platform, id).copy ?? {};
    const after = targetEdit(next.form, platform, id).copy ?? {};
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    const changes = { ...copyChanges[id] };
    const wasSelected = previous.form.accountIds.includes(id);
    const selected = next.form.accountIds.includes(id);
    for (const key of keys) {
      if (
        wasSelected !== selected ||
        !sameCopyValue(
          (before as Record<string, unknown>)[key],
          (after as Record<string, unknown>)[key],
        )
      ) {
        changes[key] = (changes[key] ?? 0) + 1;
      }
    }
    copyChanges[id] = changes;
  }
  return { ...next, form, copyChanges };
}
