import { useState } from "react";
import { Star } from "lucide-react";

type Props = {
  value: number | null;
  onChange: (value: number | null) => void;
  label: string;
  disabled?: boolean;
  size?: number;
  showClear?: boolean;
  className?: string;
};

export function StarRating({
  value,
  onChange,
  label,
  disabled = false,
  size = 18,
  showClear = false,
  className = "",
}: Props) {
  const [hovered, setHovered] = useState<number | null>(null);
  const shown = hovered ?? value ?? 0;

  return (
    <div
      className={`star-rating ${className}`}
      role="group"
      aria-label={`Rate ${label}`}
      onMouseLeave={() => setHovered(null)}
    >
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          key={star}
          type="button"
          className={`star-rating__star ${star <= shown ? "is-filled" : ""}`}
          aria-label={
            value === star
              ? `Clear rating for ${label}`
              : `Rate ${label} ${star} out of 5`
          }
          aria-pressed={value === star}
          title={value === star ? "Click again to clear" : `Rate ${star} out of 5`}
          disabled={disabled}
          onMouseEnter={() => setHovered(star)}
          onClick={() => onChange(value === star ? null : star)}
        >
          <Star size={size} fill={star <= shown ? "currentColor" : "none"} />
        </button>
      ))}
      {showClear && value !== null ? (
        <button
          type="button"
          className="star-rating__clear"
          aria-label={`Clear rating for ${label}`}
          disabled={disabled}
          onClick={() => onChange(null)}
        >
          Clear
        </button>
      ) : null}
    </div>
  );
}
