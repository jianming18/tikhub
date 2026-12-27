import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { CopyButton } from "@/components/shadcn/admin-fields";
import { Button } from "@/components/shadcn/button";
import { OverlayPanel } from "@/components/shadcn/workspace-elements";
import { useAdminDetailFocus } from "./admin-ui";
export function AdminLongText({
  value,
  display = value,
  label,
  drawer = false,
}: {
  value: string;
  display?: string;
  color?: string;
  label?: string;
  drawer?: boolean;
}) {
  const t = useTranslations("AdminInsights");
  const [opened, setOpened] = useState(false);
  const contentRef = useRef<HTMLElement>(null);
  useAdminDetailFocus(opened);
  const common = useTranslations("Business");
  const title = label ?? t("fullText");
  return (
    <>
      <button
        type="button"
        style={{ maxWidth: 220 }}
        className="cursor-pointer border-0 bg-transparent p-0 text-inherit disabled:cursor-not-allowed block"
        onClick={() => setOpened(true)}
        aria-label={`${title} · ${display.slice(0, 100)}`}
      >
        <span className="m-0 text-xs truncate block">{display}</span>
      </button>
      <OverlayPanel
        sheet={drawer}
        open={opened}
        onClose={() => setOpened(false)}
        title={
          <span
            className="m-0 text-sm font-semibold"
            style={{ overflowWrap: "anywhere" }}
          >
            {title}
          </span>
        }
        closeLabel={common("close")}
        initialFocusRef={contentRef}
      >
        <div className="flex min-w-0 flex-col gap-4">
          <section
            ref={contentRef}
            aria-label={title}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: 长文本区需要支持键盘滚动。
            tabIndex={0}
            style={{
              maxHeight: "min(48dvh, 24rem)",
              overflow: "auto",
              overscrollBehavior: "contain",
              overflowWrap: "anywhere",
              whiteSpace: "pre-wrap",
              padding: "0.625rem",
              background: "var(--color-muted)",
              borderRadius: "var(--radius-control)",
            }}
          >
            {value}
          </section>
          <CopyButton value={value}>
            {({ copied, copy }) => (
              <Button variant="outline" onClick={copy}>
                {t(copied ? "copiedText" : "copyText")}
              </Button>
            )}
          </CopyButton>
        </div>
      </OverlayPanel>
    </>
  );
}
