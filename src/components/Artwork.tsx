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
  const key = id ? `art:${kind}:${id}:${size}` : null;
  // Keep the source tied to the key it belongs to. A track change must never
  // paint the previous track's cover while the new image is still loading.
  const [image, setImage] = useState<{ key: string; src: string } | null>(() => {
    if (!key) return null;
    const cached = getCachedMedia(key);
    return cached ? { key, src: cached } : null;
  });
  const [failedKey, setFailedKey] = useState<string | null>(null);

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
    if (!key || !id) {
      setImage(null);
      setFailedKey(null);
      return;
    }
    const cached = getCachedMedia(key);
    if (cached) {
      setImage({ key, src: cached });
      setFailedKey(null);
      return;
    }
    setImage((current) => (current?.key === key ? current : null));
    if (!visible) return;
    let active = true;
    setFailedKey(null);
    loadCachedMedia(key, () => media.artworkDataUrl(kind, id, size))
      .then((value) => {
        if (active) setImage({ key, src: value });
      })
      .catch(() => {
        if (active) setFailedKey(key);
      });
    return () => {
      active = false;
    };
  }, [key, kind, id, size, visible]);

  // Read the cache during render so switching back to a cached owner does not
  // wait for the effect (and still never shows another owner's image).
  const cached = key ? getCachedMedia(key) : undefined;
  const src = key ? (image?.key === key ? image.src : cached ?? null) : null;
  const failed = key !== null && failedKey === key;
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
          onError={() => setFailedKey(key)}
        />
      ) : (
        <span className="artwork__placeholder" aria-hidden="true">
          <FallbackIcon size={28} strokeWidth={1.4} />
        </span>
      )}
    </span>
  );
}
