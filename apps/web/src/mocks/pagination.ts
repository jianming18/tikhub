import { paginate } from "@/server/serialization";
export function mockPage<T>(
  items: T[],
  { page, pageSize }: { page: number; pageSize: number },
) {
  return paginate(
    items.slice((page - 1) * pageSize, page * pageSize),
    items.length,
    { page, pageSize },
  );
}
