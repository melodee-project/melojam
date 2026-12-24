import { useQueryClient } from "@tanstack/react-query";
import { Heart } from "lucide-react";
import { useEffect, useState } from "react";
import { errorMessage, setFavorite } from "../lib/api";
import { invalidateFeedbackQueries } from "../lib/feedbackQueries";
import { notify } from "../lib/toast";

type Props = {
  kind: "track" | "artist" | "release";
  id: string;
  initial: boolean;
  label: string;
  size?: number;
  className?: string;
  onChanged?: (value: boolean) => void;
};

export function FavoriteButton({ kind, id, initial, label, size = 18, className = "", onChanged }: Props) {
  const [active, setActive] = useState(initial);
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    setActive(initial);
  }, [initial]);

  async function toggle() {
    if (busy) return;
    const next = !active;
    setActive(next);
    setBusy(true);
    try {
      await setFavorite(kind, id, next);
      onChanged?.(next);
      const title = next ? "Added to favorites" : "Removed from favorites";
      const name = next ? `${label} is now in your favorites.` : `${label} was removed from your favorites.`;
      notify(title, name, "success");
      invalidateFeedbackQueries(queryClient, kind, id);
    } catch (error) {
      setActive(!next);
      notify(`Could not update ${kind} favorite`, errorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      className={`favorite-button ${active ? "is-active" : ""} ${className}`}
      aria-label={active ? `Remove ${label} from favorites` : `Add ${label} to favorites`}
      aria-pressed={active}
      title={active ? "Remove from favorites" : "Add to favorites"}
      disabled={busy}
      onClick={() => void toggle()}
    >
      <Heart size={size} fill={active ? "currentColor" : "none"} strokeWidth={active ? 1.8 : 1.8} />
    </button>
  );
}
