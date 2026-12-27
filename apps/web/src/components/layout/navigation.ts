import {
  IconCalendar,
  IconChartBar,
  IconLayoutGrid,
  IconPhoto,
  IconSend,
  IconSettings,
  IconShieldCog,
  IconUsersGroup,
} from "@tabler/icons-react";

export const navigationGroups = {
  workspace: [
    { href: "/overview", key: "overview", icon: IconLayoutGrid },
    { href: "/publish", key: "publish", icon: IconSend },
    { href: "/calendar", key: "calendar", icon: IconCalendar },
    { href: "/media", key: "media", icon: IconPhoto },
    { href: "/overview?view=analytics", key: "analytics", icon: IconChartBar },
    { href: "/accounts", key: "accounts", icon: IconUsersGroup },
  ],
  system: [
    { href: "/settings", key: "settings", icon: IconSettings },
    { href: "/admin", key: "admin", icon: IconShieldCog, adminOnly: true },
  ],
} as const;
