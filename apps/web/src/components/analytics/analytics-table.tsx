import { IconTable } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/shadcn/button";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/shadcn/table";
import {
  OverlayPanel,
  TableViewport,
} from "@/components/shadcn/workspace-elements";
import { useDisclosure } from "@/lib/workspace-hooks";

export function AnalyticsTable({
  title,
  columns,
  rows,
}: {
  title: string;
  columns: string[];
  rows: string[][];
}) {
  const t = useTranslations("Analytics");
  const business = useTranslations("Business");
  const [opened, modal] = useDisclosure();
  const label = t("table", { title });
  return (
    <>
      <Button
        size="icon"
        variant="ghost"
        className="size-8"
        onClick={modal.open}
        aria-label={label}
      >
        <IconTable size={16} />
      </Button>
      <OverlayPanel
        closeLabel={business("close")}
        open={opened}
        onClose={modal.close}
        title={title}
        size={columns.length > 3 ? "lg" : "md"}
      >
        <TableViewport
          className="rounded-control bg-panel-overlay"
          minWidth={Math.max(310, columns.length * 72)}
          maxHeight="52dvh"
          style={{ contain: "inline-size" }}
          role="region"
          aria-label={label}
          tabIndex={0}
        >
          <table className="w-full border-collapse whitespace-nowrap text-left text-sm tabular-nums [&_tbody_th]:font-medium [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-10 [&_thead_th]:z-20 [&_thead_th]:bg-panel [&_tr>:not(:first-child)]:text-right [&_tr>th:first-child]:sticky [&_tr>th:first-child]:left-0 [&_tr>th:first-child]:z-[1] [&_tr>th:first-child]:bg-panel [&_tr>th:first-child]:shadow-[1px_0_var(--color-border)]">
            <TableHeader className="bg-panel">
              <TableRow>
                {columns.map((col) => (
                  <TableHead scope="col" key={col}>
                    {col}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(([key, ...values]) => (
                <TableRow key={key}>
                  <TableHead scope="row">{key}</TableHead>
                  {values.map((value, i) => (
                    <TableCell key={columns[i + 1]}>{value}</TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </table>
        </TableViewport>
      </OverlayPanel>
    </>
  );
}
