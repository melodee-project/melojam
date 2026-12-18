import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Heart, LoaderCircle, RefreshCw, ThumbsDown } from "lucide-react";
import {
  errorMessage,
  getListenerState,
  setDislike,
  setFavorite,
  setRating,
} from "../lib/api";
import { invalidateFeedbackQueries } from "../lib/feedbackQueries";
import { notify } from "../lib/toast";
import type { FeedbackKind, ListenerState } from "../lib/types";
import { StarRating } from "./StarRating";

type Props = {
  kind: FeedbackKind;
  id: string;
  name: string;
  initial?: Partial<ListenerState> | null;
  /** Fetch the current account state when this control is mounted. */
  fetchState?: boolean;
  allowRating?: boolean;
  variant?: "pill" | "menu";
  className?: string;
};

type Busy = "favorite" | "dislike" | "rating" | null;

export function FeedbackControls({
  kind,
  id,
  name,
  initial,
  fetchState = false,
  allowRating = true,
  variant = "pill",
  className = "",
}: Props) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["listener-state", kind, id],
    queryFn: () => getListenerState(kind, id),
    enabled: fetchState,
    staleTime: 10_000,
  });

  const seed = fetchState ? query.data : initial;
  const [favorite, setFavoriteValue] = useState(seed?.favorite ?? false);
  const [disliked, setDislikedValue] = useState(seed?.disliked ?? false);
  const [rating, setRatingValue] = useState<number | null>(seed?.rating ?? null);
  const [busy, setBusy] = useState<Busy>(null);

  useEffect(() => {
    if (!fetchState || !query.data) return;
    setFavoriteValue(query.data.favorite ?? false);
    setDislikedValue(query.data.disliked ?? false);
    setRatingValue(query.data.rating ?? null);
  }, [fetchState, query.data]);

  useEffect(() => {
    if (fetchState) return;
    setFavoriteValue(initial?.favorite ?? false);
    setDislikedValue(initial?.disliked ?? false);
    setRatingValue(initial?.rating ?? null);
  }, [fetchState, initial?.favorite, initial?.disliked, initial?.rating]);

  const loading = fetchState && query.isPending;
  const failed = fetchState && query.isError;

  async function toggleFavorite() {
    if (busy) return;
    const previous = favorite;
    const next = !favorite;
    setFavoriteValue(next);
    setBusy("favorite");
    try {
      await setFavorite(kind, id, next);
      notify(
        next ? "Liked" : "Like removed",
        next ? `${name} is now in your favorites.` : `${name} was removed from your favorites.`,
        "success",
      );
      invalidateFeedbackQueries(queryClient, kind, id);
    } catch (error) {
      setFavoriteValue(previous);
      notify("Could not update like", errorMessage(error), "error");
    } finally {
      setBusy(null);
    }
  }

  async function toggleDislike() {
    if (busy) return;
    const previous = disliked;
    const next = !disliked;
    setDislikedValue(next);
    setBusy("dislike");
    try {
      await setDislike(kind, id, next);
      notify(
        next ? "Disliked" : "Dislike removed",
        next ? `${name} is marked as disliked.` : `${name} is no longer marked as disliked.`,
        "success",
      );
      invalidateFeedbackQueries(queryClient, kind, id);
    } catch (error) {
      setDislikedValue(previous);
      notify("Could not update dislike", errorMessage(error), "error");
    } finally {
      setBusy(null);
    }
  }

  async function changeRating(next: number | null) {
    if (busy || next === rating) return;
    const previous = rating;
    setRatingValue(next);
    setBusy("rating");
    try {
      await setRating(kind, id, next);
      notify(
        next === null ? "Rating cleared" : "Rating saved",
        next === null
          ? `The rating for ${name} was removed.`
          : `${name} was rated ${next} out of 5.`,
        "success",
      );
      invalidateFeedbackQueries(queryClient, kind, id);
    } catch (error) {
      setRatingValue(previous);
      notify("Could not save your rating", errorMessage(error), "error");
    } finally {
      setBusy(null);
    }
  }

  if (loading) {
    return (
      <div className={`feedback-controls feedback-controls--${variant} ${className} feedback-controls--loading`} role="status">
        <LoaderCircle size={15} className="spin" /> Loading your feedback…
      </div>
    );
  }

  if (failed) {
    return (
      <div className={`feedback-controls feedback-controls--${variant} ${className}`}>
        <span className="feedback-controls__error">Feedback unavailable.</span>
        <button type="button" className="feedback-retry" onClick={() => void query.refetch()}>
          <RefreshCw size={14} /> Try again
        </button>
      </div>
    );
  }

  return (
    <div
      className={`feedback-controls feedback-controls--${variant} ${className}`}
      aria-busy={busy !== null}
    >
      <div className="feedback-controls__toggles" role="group" aria-label={`Like or dislike ${name}`}>
        <button
          type="button"
          className={`feedback-toggle ${favorite ? "is-active" : ""}`}
          aria-label={favorite ? `Unlike ${name}` : `Like ${name}`}
          aria-pressed={favorite}
          title={favorite ? "Remove from favorites" : "Add to favorites"}
          disabled={busy !== null}
          onClick={() => void toggleFavorite()}
        >
          {busy === "favorite" ? (
            <LoaderCircle size={15} className="spin" />
          ) : (
            <Heart size={15} fill={favorite ? "currentColor" : "none"} />
          )}
          {favorite ? "Liked" : "Like"}
        </button>
        <button
          type="button"
          className={`feedback-toggle feedback-toggle--dislike ${disliked ? "is-active" : ""}`}
          aria-label={disliked ? `Remove dislike from ${name}` : `Dislike ${name}`}
          aria-pressed={disliked}
          title={disliked ? "Remove dislike" : "Mark as disliked"}
          disabled={busy !== null}
          onClick={() => void toggleDislike()}
        >
          {busy === "dislike" ? (
            <LoaderCircle size={15} className="spin" />
          ) : (
            <ThumbsDown size={15} fill={disliked ? "currentColor" : "none"} />
          )}
          {disliked ? "Disliked" : "Dislike"}
        </button>
      </div>
      {allowRating ? (
        <div className="feedback-controls__rating">
          {variant === "pill" ? <span className="feedback-controls__label">Your rating</span> : null}
          <StarRating
            value={rating}
            onChange={(next) => void changeRating(next)}
            label={name}
            disabled={busy !== null}
            size={variant === "menu" ? 17 : 19}
            showClear
          />
          {rating !== null ? <span className="feedback-rating__value">{rating}/5</span> : null}
        </div>
      ) : null}
    </div>
  );
}
