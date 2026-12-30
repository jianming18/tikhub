import { platformSchema } from "@tikhub/shared";
import { tiktok } from "./tiktok.js";
import { youtube } from "./youtube.js";

export const platformAdapters = {
  [platformSchema.enum.tiktok]: tiktok,
  [platformSchema.enum.youtube]: youtube,
};
export { PlatformRequestError } from "./oauth.js";
export {
  checkCreator,
  checkPublication,
  publicationFailure,
  queryCreator,
  setYoutubeThumbnail,
  submitMedia,
} from "./publishing.js";
export { observePlatformRequests, reservePublishInit } from "./traffic.js";
export {
  fetchPublicPage,
  fetchVideoMetrics,
  fetchVideoViews,
} from "./video-metrics.js";
export { revokeYoutubeToken } from "./youtube.js";
export { fetchYoutubeDays } from "./youtube-reports.js";
