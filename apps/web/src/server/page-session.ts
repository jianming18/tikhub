import { socialAccounts } from "@tikhub/db";
import { ERROR_CODES } from "@tikhub/shared";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { loginHrefWithNext } from "@/lib/login-next";
import { readCurrentSession } from "./auth-guard";
import { isInitialized, webDb } from "./database";
import { ApiFailure } from "./http";

export async function getPageSession() {
  await connection();
  if (!(await isInitialized())) redirect("/setup");
  try {
    const session = await readCurrentSession();
    if (session) {
      const account = socialAccounts;
      const connections = session.consentRequired
        ? await webDb()
            .select({
              id: account.id,
              platform: account.platform,
              displayName: account.displayName,
              username: account.username,
            })
            .from(account)
            .where(eq(account.userId, session.user.id))
            .orderBy(account.id)
        : null;
      return { user: session.user, connections };
    }
  } catch (error) {
    if (
      !(error instanceof ApiFailure && error.code === ERROR_CODES.USER_DISABLED)
    )
      throw error;
  }
  const next = (await headers()).get("x-tikhub-next");
  redirect(loginHrefWithNext(next));
}
