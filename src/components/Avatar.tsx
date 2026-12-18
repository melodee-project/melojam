import { useEffect, useRef, useState } from "react";
import { media } from "../lib/api";
import { getCachedMedia, loadCachedMedia } from "../lib/mediaCache";
import { initials } from "../lib/format";

type AvatarProps = {
  revision?: number | null;
  displayName: string;
  size?: number;
  className?: string;
  priority?: boolean;
};

export function Avatar({ revision, displayName, size = 64, className = "", priority = false }: AvatarProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(priority);
  const key = revision === null || revision === undefined ? null : `avatar:${revision}:${size}`;
  const [src, setSrc] = useState<string | null>(() => (key ? getCachedMedia(key) ?? null : null));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (priority) {
      setVisible(true);
      return;
    }
    const node = ref.current;
    if (!node || !("IntersectionObserver" in window)) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "160px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [priority]);

  useEffect(() => {
    if (!key) {
      setSrc(null);
      setFailed(false);
      return;
    }
    const cached = getCachedMedia(key);
    if (cached) {
      setSrc(cached);
      setFailed(false);
      return;
    }
    if (!visible) return;
    let active = true;
    loadCachedMedia(key, () => media.avatarDataUrl(revision ?? null, size))
      .then((value) => {
        if (active) {
          setSrc(value);
          setFailed(false);
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [key, revision, size, visible]);

  return (
    <span
      ref={ref}
      className={`avatar ${className}`}
      aria-label={`${displayName}'s avatar`}
      role="img"
    >
      {src && !failed ? (
        <img src={src} alt="" draggable={false} onError={() => setFailed(true)} />
      ) : (
        <span className="avatar__fallback" aria-hidden="true">
          {initials(displayName) || "M"}
        </span>
      )}
    </span>
  );
}
