import { expect, it } from "vitest";
import { formatDuration } from "./media-duration";

it.each([
  [0, "00:00"],
  [0.1, "<00:01"],
  [48, "00:48"],
  [59.6, "01:00"],
  [3599.8, "1:00:00"],
  [3723, "1:02:03"],
])("formats %s seconds in the grid and list", (seconds, expected) => {
  expect(formatDuration(seconds)).toBe(expected);
});
