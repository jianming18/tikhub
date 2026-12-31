import type { ReactNode } from "react";
import { TableCell, TableRow } from "@/components/shadcn/table";

export function TableState({
  columns,
  children,
}: {
  columns: number;
  children: ReactNode;
}) {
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
