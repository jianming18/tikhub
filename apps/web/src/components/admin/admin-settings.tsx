"use client";

import type { AdminSettings } from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { SectionBlock } from "@/components/shadcn/sections";
import { AdminSiteAvailability } from "./admin-site-availability";
import { PublicContactEditor, SiteEditor } from "./admin-site-editors";
import { SiteOverview } from "./site-overview";

export function AdminSiteSettings({
  initial,
  registration,
  tour,
}: {
  initial: AdminSettings;
  registration: React.ReactNode;
  tour?: React.ReactNode;
}) {
  const [data, setData] = useState(initial);
  const t = useTranslations("Admin.Settings");
  const invalidGroups = data.invalidGroups ?? [];
  const mergeVersions = (
    current: AdminSettings,
    next: AdminSettings,
    group: keyof NonNullable<AdminSettings["versions"]>,
  ) => {
    const version = next.versions?.[group];
    const versions =
      version !== undefined
        ? { ...current.versions, [group]: version }
        : current.versions;
    const nextInvalid = current.invalidGroups?.filter((item) => item !== group);
    return {
      versions,
      invalidGroups: nextInvalid?.length ? nextInvalid : undefined,
    };
  };
  // 每次只合并当前表单的已保存字段，避免并行请求以旧快照覆盖其他配置。
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {invalidGroups.length > 0 && (
        <div className="m-0 text-sm" role="alert">
          {t("invalidGroupsNotice", { groups: invalidGroups.join(", ") })}
        </div>
      )}
      <div className="grid grid-cols-1 items-start gap-4 @min-[54rem]:grid-cols-12">
        <AdminSiteAvailability
          key={initial.site_availability.updatedAt}
          initial={initial.site_availability}
          leftColumn={
            <>
              <div className="min-w-0">{registration}</div>
              <div className="min-w-0">
                <SiteEditor
                  data={data}
                  saved={(next) =>
                    setData((current) => ({
                      ...current,
                      ...mergeVersions(current, next, "site"),
                      site: next.site,
                      oauthCallbacks: next.oauthCallbacks,
                    }))
                  }
                />
              </div>
              <PublicContactEditor
                value={data.public_contact}
                expectedUpdatedAt={data.versions?.public_contact}
                saved={(next) =>
                  setData((current) => ({
                    ...current,
                    ...mergeVersions(current, next, "public_contact"),
                    public_contact: next.public_contact,
                  }))
                }
              />
            </>
          }
          rightBottom={tour}
        />
      </div>
      <SectionBlock>
        <div id="settings-platforms" tabIndex={-1}>
          <SiteOverview
            data={data}
            onSaved={(platform, next) =>
              setData((current) => ({
                ...current,
                ...mergeVersions(current, next, `platform_${platform}`),
                platforms: {
                  ...current.platforms,
                  [platform]: next.platforms[platform],
                },
              }))
            }
          />
        </div>
      </SectionBlock>
    </div>
  );
}
