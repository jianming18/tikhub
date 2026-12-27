// 站点审计记录公告开关快照，只有 changedFields 中的开关才发生了切换。
export function availabilityChange(
  field: string,
  summary: { [key: string]: unknown },
) {
  if (
    field === "announcement.enabled" &&
    typeof summary.announcementEnabled === "boolean"
  )
    return summary.announcementEnabled
      ? "announcementEnabled"
      : "announcementDisabled";
  return null;
}
