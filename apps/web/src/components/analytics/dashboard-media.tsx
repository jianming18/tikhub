"use client";

import { IconVideo } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { loadThumbnailUrl } from "@/components/media/thumbnail-loader";
import { RemoteImage } from "@/components/shadcn/workspace-elements";

export function Cover({
  src,
  id,
  remote,
}: {
  remote?: string | null;
  src?: string;
  id?: string | null;
}) {
  const [resolved, setResolved] = useState<{
    id: string;
    url: string | null;
  }>();
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    if (src || !id) return;
    let active = true;
    void loadThumbnailUrl(id).then((url) => {
      if (active) setResolved({ id, url });
    });
    return () => {
      active = false;
    };
  }, [src, id]);
  const url =
    src ??
    (!id ? remote : null) ??
    (resolved && resolved.id === id ? resolved.url : null);
  return url && url !== failed ? (
    <RemoteImage
      loading="lazy"
      referrerPolicy="no-referrer"
      src={url}
      alt=""
      onError={() => setFailed(url)}
    />
  ) : (
    <IconVideo size={18} aria-hidden="true" />
  );
}
