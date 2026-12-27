import { Landing } from "@/components/public/landing";
import { PublicShell } from "@/components/public/public-shell";
import { publicMetadata } from "@/server/public-metadata";
import { hasPublicSession } from "@/server/public-site";

export const generateMetadata = () => publicMetadata("home");

export default async function HomePage() {
  const signedIn = await hasPublicSession();
  return (
    <PublicShell signedIn={signedIn} isHome>
      <Landing signedIn={signedIn} />
    </PublicShell>
  );
}
