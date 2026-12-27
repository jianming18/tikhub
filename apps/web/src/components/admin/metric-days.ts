import { utcDays } from "@tikhub/shared";

export function storageDays(
  range: { from: string; to: string },
  nodes: { id: string }[],
  rows: { date: string; storageNodeId: string; usedBytes: number }[],
) {
  const samples = new Map(
    rows.map((row) => [`${row.date}/${row.storageNodeId}`, row.usedBytes]),
  );
  return utcDays(range.from, range.to).map((date) => {
    const values = nodes.map((node) => samples.get(`${date}/${node.id}`));
    // 当天任何当前节点缺测时，全站用量未知，不能用部分节点合计代替。
    return {
      date,
      used:
        values.length && values.every((value) => value !== undefined)
          ? values.reduce((sum, value) => sum + value, 0)
          : null,
    };
  });
}
