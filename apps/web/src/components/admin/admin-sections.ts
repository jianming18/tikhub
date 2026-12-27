export const sections = ["users", "storage", "logs", "settings"] as const;
export type AdminSectionKey = (typeof sections)[number];

export function parseAdminTab(value: string | null): AdminSectionKey | null {
  return sections.find((item) => item === value) ?? null;
}
