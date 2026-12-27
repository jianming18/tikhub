type Email =
  | { kind: "reset" | "verification"; url: string; expiresInSeconds: number }
  | {
      kind: "alert";
      label: string;
      target: string;
      value: bigint;
      url: string | null;
      id: string;
    }
  | { kind: "test" };

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function renderEmail(input: Email, siteName?: string) {
  const brand = siteName?.replace(/[\r\n]+/g, " ").trim() || "Tikhub";
  const text: string[] = [];
  const html: string[] = [];
  function paragraph(content: string) {
    text.push(content);
    html.push(`<p style="margin:16px 0">${escapeHtml(content)}</p>`);
  }
  function action(label: string, url: string) {
    const link = URL.parse(url);
    if (!link || !["http:", "https:"].includes(link.protocol))
      throw new Error("邮件链接无效");
    text.push(`${label}\n${link.href}`);
    html.push(
      `<table role="presentation" cellspacing="0" cellpadding="0"><tr><td bgcolor="#183e85" style="border-radius:6px;padding:10px 20px"><a style="color:#fff;font-weight:bold;text-decoration:none" href="${escapeHtml(link.href)}">${escapeHtml(label)}</a></td></tr></table>`,
    );
  }
  let title: string;
  switch (input.kind) {
    case "verification":
    case "reset": {
      const reset = input.kind === "reset";
      title = reset ? "重置密码" : "验证邮箱";
      const seconds = input.expiresInSeconds;
      const duration =
        seconds % 3600 === 0
          ? `${seconds / 3600} 小时`
          : seconds % 60 === 0
            ? `${seconds / 60} 分钟`
            : `${seconds} 秒`;
      paragraph(
        `${reset ? "请点击下方按钮设置新密码。" : "请点击下方按钮确认您的邮箱地址。"}链接有效期为 ${duration}。`,
      );
      action(title, input.url);
      paragraph("如果您没有发起此操作，请忽略这封邮件。请勿将链接转发给他人。");
      break;
    }
    case "alert": {
      title = input.label;
      const fields = [
        ["告警类型", title],
        ["告警对象", input.target],
        ["观测值", String(input.value)],
      ] as const;
      text.push(fields.map(([key, value]) => `${key}：${value}`).join("\n"));
      html.push(
        `<table width="100%" cellpadding="8" cellspacing="0" style="margin:16px 0;background:#f4f6fa;table-layout:fixed">${fields.map(([key, value]) => `<tr><th scope="row" width="80" align="left">${escapeHtml(key)}</th><td>${escapeHtml(value)}</td></tr>`).join("")}</table>`,
      );
      if (input.url) action("查看告警详情", input.url);
      else paragraph(`请登录管理后台，在日志中心查看告警记录 ${input.id}`);
      break;
    }
    case "test":
      title = "邮件服务测试";
      paragraph("收到这封测试邮件，说明当前 SMTP 配置可以正常发送邮件。");
      break;
  }
  const subject = `${brand} · ${title.replace(/[\r\n]+/g, " ")}`;
  return {
    subject,
    text: [subject, ...text].join("\n\n"),
    html: `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;background:#f4f6fa">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:560px;table-layout:fixed;border-radius:12px">
<tr><td style="padding:28px 24px;font:16px/1.65 Arial,'Microsoft YaHei',sans-serif;color:#202936;word-break:break-word;overflow-wrap:anywhere">
<strong style="color:#183e85">${escapeHtml(brand)}</strong>
<h1 style="font-size:23px;margin:20px 0 12px">${escapeHtml(title)}</h1>
${html.join("\n")}
<p style="border-top:1px solid #e3e7ed;color:#58657a;font-size:13px;margin:24px 0 0;padding-top:16px">此邮件由 ${escapeHtml(brand)} 自动发送，请勿直接回复。</p>
</td></tr></table></td></tr></table></body></html>`,
  };
}
