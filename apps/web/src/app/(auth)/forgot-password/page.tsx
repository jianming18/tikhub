import { AuthAccessPage } from "@/components/auth/access-pages";
import { authMetadata } from "@/lib/page-metadata";

export const generateMetadata = () => authMetadata("forgot");

export default function Page() {
  return <AuthAccessPage page="forgot" />;
}
