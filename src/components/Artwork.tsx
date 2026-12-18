import { useEffect, useRef, useState } from "react";
import { Disc3, Music2, UserRound } from "lucide-react";
import { media } from "../lib/api";
import { getCachedMedia, loadCachedMedia } from "../lib/mediaCache";

type ArtworkProps = {
  kind: "artist" | "release" | "track" | "playlist";
  id?: string | null;
  size?: number;
  className?: string;
  alt?: string;
  priority?: boolean;
  round?: boolean;
  label?: string;
};

export function Artwork({
  kind,
  id,
  size = 256,
  className = "",
  alt,
  priority = false,
  round = false,
  label,
}: ArtworkProps) {
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(priority);
  const [src, setSrc] = useState<string | null>(() => (id ? getCachedMedia(`art:${kind}:${id}:${size}`) ?? null : null));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (priority) {
      setVisible(true);
      return;
    }
    const node = wrapperRef.current;
    if (!node) return;
    if (!("IntersectionObserver" in window)) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (observed) => {
        if (observed.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "320px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [priority]);

  useEffect(() => {
    if (!id) {
      setSrc(null);
      setFailed(false);
      return;
    }
    const key = `art:${kind}:${id}:${size}`;
    const cached = getCachedMedia(key);
    if (cached) {
      setSrc(cached);
      setFailed(false);
      return;
    }
    if (!visible) return;
    let active = true;
    setFailed(false);
    loadCachedMedia(key, () => media.artworkDataUrl(kind, id, size))
      .then((value) => {
        if (active) setSrc(value);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [kind, id, size, visible]);

  const FallbackIcon = kind === "artist" ? UserRound : kind === "playlist" ? Disc3 : Music2;

  return (
    <span
      ref={wrapperRef}
      className={`artwork ${round ? "artwork--round" : ""} ${className}`}
      data-kind={kind}
      aria-label={alt ?? label ?? "Artwork"}
      role="img"
    >
      {src && !failed ? (
        <img
          src={src}
          alt={alt ?? label ?? ""}
          draggable={false}
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="artwork__placeholder" aria-hidden="true">
          <FallbackIcon size={28} strokeWidth={1.4} />
        </span>
      )}
    </span>
  );
}
