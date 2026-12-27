"use client";

import { useEffect } from "react";
import { RecoveryPanel } from "@/components/layout/recovery-panel";
import { Button } from "@/components/shadcn/button";
import { reportClientError } from "@/lib/client-errors";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    void error;
    reportClientError("CLIENT_ERROR");
  }, [error]);
  return (
    <html lang="zh-CN">
      <body>
        <RecoveryPanel
          title="页面暂时无法显示"
          description="系统遇到意外错误，请重试或返回首页。"
        >
          <Button onClick={reset}>重试</Button>
          <Button variant="outline" asChild>
            <a href="/">返回首页</a>
          </Button>
        </RecoveryPanel>
      </body>
    </html>
  );
}
