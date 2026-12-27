import chineseAnalytics from "@tikhub/shared/messages/zh.analytics.json";
import chineseHome from "@tikhub/shared/messages/zh.home.json";
import chineseInsights from "@tikhub/shared/messages/zh.insights.json";
import { getRequestConfig } from "next-intl/server";
import chineseAdminInsights from "../../messages/zh.admin-insights.json";
import chineseStorage from "../../messages/zh.admin-storage.json";
import chineseGovernance from "../../messages/zh.governance.json";
import chinese from "../../messages/zh.json";
import chineseLegal from "../../messages/zh.legal.json";
import chineseMedia from "../../messages/zh.media.json";
import chinesePersonal from "../../messages/zh.personal-settings.json";
import chinesePublish from "../../messages/zh.publish.json";
import chineseCalendar from "../../messages/zh.publish-calendar.json";
import chineseSite from "../../messages/zh.site-availability.json";

export default getRequestConfig(async () => ({
  locale: "zh",
  formats: {
    number: {
      percent: { style: "percent", maximumFractionDigits: 1 },
    },
  },
  messages: {
    ...chinese,
    ...chineseSite,
    Home: chineseHome,
    PersonalSettings: chinesePersonal,
    Analytics: chineseAnalytics,
    Insights: chineseInsights,
    AdminInsights: chineseAdminInsights,
    Governance: chineseGovernance,
    Admin: { ...chinese.Admin, Storage: chineseStorage },
    Legal: chineseLegal,
    Media: chineseMedia,
    Publish: chinesePublish,
    PublishCalendar: chineseCalendar,
  },
}));
