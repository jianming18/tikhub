import { randomUUID } from "node:crypto";
import {
  emptyTour,
  type Tour,
  type TourUpload,
  tourAssets,
  tourUrl,
} from "@tikhub/shared";
import { invalidUpload } from "@/server/media-thumbnail";
import { checkTourBytes, tourConflict } from "@/server/tour";

type Asset = TourUpload & { data?: Blob; until: number };
const store = globalThis as typeof globalThis & {
  mockTour?: { config: Tour; files: Map<string, Asset> };
};
store.mockTour ??= {
  config: emptyTour(),
  files: new Map<string, Asset>(),
};
const state = store.mockTour;
export function getMockTour() {
  return state.config;
}
export function mockTourFile(id: string) {
  const row = state.files.get(id);
  return row && row.until > Date.now() ? row : undefined;
}
export function reserveMockTour(input: TourUpload) {
  let total = input.size;
  for (const [id, row] of state.files) {
    if (row.until <= Date.now()) state.files.delete(id);
    else total += row.size;
  }
  if (total > 512 * 1024 * 1024) throw invalidUpload();
  const id = randomUUID();
  state.files.set(id, { ...input, until: Date.now() + 86400000 });
  return { id, url: tourUrl(id, true) };
}
export async function putMockTour(id: string, req: Request) {
  const row = mockTourFile(id);
  if (
    !row ||
    row.data ||
    req.headers.get("content-type") !== row.mime ||
    Number(req.headers.get("content-length")) !== row.size
  )
    throw invalidUpload();
  const blob = await req.blob();
  checkTourBytes(
    row.mime,
    new Uint8Array(await blob.slice(0, 512 * 1024).arrayBuffer()),
  );
  if (row.data || row.size !== blob.size) throw invalidUpload();
  row.data = blob;
  return null;
}
export function saveMockTour(input: Tour) {
  if (input.version !== state.config.version) tourConflict();
  const refs = tourAssets(input);
  for (const [id, types] of refs) {
    const file = mockTourFile(id);
    if (!file?.data || !types.includes(file.mime)) throw invalidUpload();
  }
  for (const [id, file] of state.files) {
    if (refs.has(id)) file.until = Infinity;
    else if (file.until === Infinity) state.files.delete(id);
  }
  state.config = { ...input, version: input.version + 1 };
  return state.config;
}
