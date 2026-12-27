import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Skeleton } from "@/components/shadcn/skeleton";
import { TableCell, TableRow } from "@/components/shadcn/table";

export function TableState({
  columns,
  loading,
  children,
}: {
  columns: number;
  loading: boolean;
  children: ReactNode;
}) {
  const t = useTranslations("Business");
  if (loading)
    return (
      <>
        {[0, 1, 2].map((row) => (
          <TableRow key={row} aria-label={t("loading")}>
            {[...Array(columns).keys()].map((column) => (
              <TableCell key={column}>
                <Skeleton className="my-2 h-4" />
              </TableCell>
            ))}
          </TableRow>
        ))}
      </>
    );
  return children ? (
    <TableRow>
      <TableCell colSpan={columns}>
        <div
          style={{
            position: "sticky",
            insetInlineStart: "1rem",
            width: "min(100%, calc(100cqi - 2rem))",
            textAlign: "start",
            whiteSpace: "normal",
          }}
        >
          {children}
        </div>
      </TableCell>
    </TableRow>
  ) : null;
}
