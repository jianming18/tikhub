import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/shadcn/button";

type LinkProps = { href: string; children: ReactNode };
export function PublicAnchorLink({ href, children }: LinkProps) {
  return (
    <Link className="text-focus underline underline-offset-2" href={href}>
      {children}
    </Link>
  );
}
export function PublicButtonLink({
  href,
  children,
  large,
  prefetch,
}: LinkProps & { large?: boolean; prefetch?: boolean }) {
  return (
    <Button
      asChild
      variant={large ? "default" : "outline"}
      className={large ? "h-11 px-6 text-base" : "h-8 px-3"}
    >
      <Link href={href} prefetch={prefetch}>
        {children}
      </Link>
    </Button>
  );
}
