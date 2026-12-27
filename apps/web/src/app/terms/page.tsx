import { LegalPage } from "@/components/public/legal-page";
import { publicMetadata } from "@/server/public-metadata";

export const generateMetadata = () => publicMetadata("terms");

export default function PolicyPage() {
  return <LegalPage policy="terms" />;
}
