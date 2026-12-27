import { publicationErrorSchema } from "./errors.js";
// Historical task errors can contain arbitrary text. The cross-source response only carries recognized codes.
export function incidentCode(value: unknown) {
  return publicationErrorSchema.safeParse(value).data ?? null;
}
export type AdminIncident = { code: ReturnType<typeof incidentCode> };
