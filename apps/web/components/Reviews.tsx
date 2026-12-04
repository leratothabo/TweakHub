"use client";

import { useEffect, useState } from "react";
import { api, MyReview, PublicReview } from "@/lib/api";
import { useAuth } from "@/lib/auth";

/** Five-star display, with an optional fractional fill (e.g. 4.3) for
 * the aggregate average — built from two stacked star rows rather than
 * rounding to the nearest whole star, so "4.3 average" actually looks
 * like slightly more than four stars instead of silently becoming "4"
 * or "4.5". Pass `onRate` to make it an interactive 1-5 picker instead
 * of a read-only display. */
function StarRating({
  value,
  onRate,
  size = 20,
}: {
  value: number;
  onRate?: (rating: number) => void;
  size?: number;
}) {
  if (onRate) {
    return (
      <div style={{ display: "flex", gap: 4 }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => onRate(n)}
            aria-label={`Rate ${n} star${n === 1 ? "" : "s"}`}
            style={{
              background: "none",
              border: "none",
              cursor: "pointer",
              padding: 2,
              fontSize: size,
              lineHeight: 1,
              color: n <= value ? "var(--accent)" : "var(--border)",
            }}
          >
            ★
          </button>
        ))}
      </div>
    );
  }

  const fillPercent = (Math.max(0, Math.min(5, value)) / 5) * 100;
  return (
    <span style={{ position: "relative", display: "inline-block", fontSize: size, lineHeight: 1 }} aria-hidden="true">
      <span style={{ color: "var(--border)" }}>★★★★★</span>
      <span
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          overflow: "hidden",
          width: `${fillPercent}%`,
          color: "var(--accent)",
          whiteSpace: "nowrap",
        }}
      >
        ★★★★★
      </span>
    </span>
  );
}

/** Public review list + average (visible to everyone, no sign-in needed)
 * with a submit/edit form underneath for whoever's signed in — reads the
 * site-wide sign-in (lib/auth.tsx) itself rather than taking a token prop,
 * since its parent (the homepage) is a server component. New and edited
 * reviews sit unapproved until an admin reviews them (routes/admin.py) —
 * this honestly shows that pending state rather than implying the review
 * is already live. */
export default function Reviews() {
  const { token, ready, openAuth } = useAuth();
  const [reviews, setReviews] = useState<PublicReview[]>([]);
  const [averageRating, setAverageRating] = useState<number | null>(null);
  const [count, setCount] = useState(0);
  const [myReview, setMyReview] = useState<MyReview | null>(null);
  const [draftRating, setDraftRating] = useState(0);
  const [draftComment, setDraftComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function loadPublicReviews() {
    api
      .getReviews()
      .then((res) => {
        setReviews(res.reviews);
        setAverageRating(res.average_rating);
        setCount(res.count);
      })
      .catch(() => {
        /* Non-critical — the rest of the homepage still works without
           reviews loaded, so this fails silently rather than showing an
           error banner for a section nobody has to interact with. */
      });
  }

  useEffect(() => {
    loadPublicReviews();
  }, []);

  useEffect(() => {
    if (!token) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMyReview(null);
      return;
    }
    api
      .getMyReview(token)
      .then((review) => {
        setMyReview(review);
        if (review) {
          setDraftRating(review.rating);
          setDraftComment(review.comment ?? "");
        }
      })
      .catch(() => setMyReview(null));
  }, [token]);

  async function submit() {
    if (!token || draftRating < 1) return;
    setBusy(true);
    setError(null);
    try {
      const review = await api.submitReview(draftRating, draftComment.trim() || null, token);
      setMyReview(review);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit your review.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 24 }}>
        {averageRating !== null ? (
          <>
            <StarRating value={averageRating} size={26} />
            <span style={{ fontSize: 15, color: "var(--text-muted)" }}>
              {averageRating.toFixed(1)} out of 5 · {count} review{count === 1 ? "" : "s"}
            </span>
          </>
        ) : (
          <span style={{ fontSize: 15, color: "var(--text-muted)" }}>No reviews yet — be the first.</span>
        )}
      </div>

      {reviews.length > 0 && (
        <div className="features" style={{ marginBottom: 28 }}>
          {reviews.map((review) => (
            <div key={review.id} className="card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <StarRating value={review.rating} size={16} />
              {review.comment && <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>{review.comment}</p>}
              <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text-muted)" }}>{review.reviewer_name}</span>
            </div>
          ))}
        </div>
      )}

      {ready && !token && (
        <div className="card" style={{ maxWidth: 480 }}>
          <p style={{ margin: "0 0 12px", fontSize: 14, color: "var(--text-muted)" }}>Used TweakHub? Tell us about it.</p>
          <button className="btn btn-secondary" onClick={() => openAuth("login")}>
            Sign in to leave a review
          </button>
        </div>
      )}

      {token && (
        <div className="card" style={{ maxWidth: 480 }}>
          <p style={{ margin: "0 0 12px", fontSize: 14, fontWeight: 700 }}>{myReview ? "Update your review" : "Leave a review"}</p>
          <StarRating value={draftRating} onRate={setDraftRating} size={28} />
          <label className="field" style={{ marginTop: 14 }}>
            <span className="field__label">Comment (optional)</span>
            <textarea
              className="textarea"
              value={draftComment}
              onChange={(e) => setDraftComment(e.target.value)}
              placeholder="What was your experience like?"
              rows={3}
            />
          </label>
          <button className="btn btn-primary" disabled={busy || draftRating < 1} onClick={submit}>
            {busy ? "Submitting…" : myReview ? "Update review" : "Submit review"}
          </button>
          {myReview && (
            <p className="field__help" style={{ marginTop: 10 }}>
              {myReview.is_approved
                ? "Your review is live above."
                : "Thanks! Your review is awaiting a quick approval before it shows publicly."}
            </p>
          )}
          {error && <p className="alert alert--error">{error}</p>}
        </div>
      )}
    </div>
  );
}
