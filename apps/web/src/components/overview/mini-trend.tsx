"use client";

import { isIsolatedPoint } from "./platform-trend";

export function isolatedDots(values: (number | null)[], color: string) {
  return ({ index, cx, cy }: { index: number; cx?: number; cy?: number }) =>
    isIsolatedPoint(values, index) ? (
      <circle cx={cx} cy={cy} r={2} fill={color} />
    ) : null;
}
