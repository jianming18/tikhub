import { overviewSchema } from "@tikhub/shared";
import { expect, it } from "vitest";
import { workspaceQueryOptions } from "./workspace-api";

it("keeps the session user in the query key", () => {
  const first = workspaceQueryOptions(
    "/api/overview",
    overviewSchema,
    "user-a",
  );
  const second = workspaceQueryOptions(
    "/api/overview",
    overviewSchema,
    "user-b",
  );
  expect(first.queryKey).toEqual([
    "workspace",
    "GET",
    "/api/overview",
    "user-a",
  ]);
  expect(second.queryKey).not.toEqual(first.queryKey);
});

it("keeps the refresh counter in the query key", () => {
  expect(
    workspaceQueryOptions("/api/overview", overviewSchema, 2).queryKey,
  ).toEqual(["workspace", "GET", "/api/overview", 2]);
});
