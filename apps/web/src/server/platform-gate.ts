import { createPlatformGate } from "@tikhub/redis";
import { webCore } from "./redis";

export const webPlatformGate = createPlatformGate({ core: webCore });
