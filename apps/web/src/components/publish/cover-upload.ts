import type { RowForm } from "./publish-editor-model";

export type CoverSelection = {
  coverTimestampMs?: number;
  coverFileId?: string;
};
export function applyCover(form: RowForm, selection: CoverSelection) {
  const update = (params: RowForm["params"], base = false) => ({
    ...(params.tiktok || base
      ? {
          tiktok: {
            ...params.tiktok,
            coverTimestampMs: selection.coverTimestampMs,
          },
        }
      : {}),
    ...(params.youtube || base
      ? {
          youtube: {
            ...params.youtube,
            coverTimestampMs: selection.coverTimestampMs,
            coverFileId: selection.coverFileId,
          },
        }
      : {}),
  });
  return {
    ...form,
    params: update(form.params, true),
    variants: Object.fromEntries(
      Object.entries(form.variants).map(([id, edit]) => [
        id,
        { ...edit, platformParams: update(edit.platformParams) },
      ]),
    ),
  };
}
