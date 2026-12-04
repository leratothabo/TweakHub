"use client";

import { useEffect, useState } from "react";
import { api, MyReview, PublicReview } from "@/lib/api";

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

  const fillPercent = Math.max(0, Math.min(5, value)) / 5 * 100;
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

interface Props {
  token: string | null;
}

/** Public review list + average (visible to everyone, no sign-in
 * needed) with a submit/edit form underneath for whoever's signed in.
 * New and edited reviews sit unapproved until an admin reviews them
 * (routes/admin.py) — this component shows that pending state honestly
 * rather than implying the review is already live. */
export default function Reviews({ token }: Props) {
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
      <div style={styles.summaryRow}>
        {averageRating !== null ? (
          <>
            <StarRating value={averageRating} size={24} />
            <span style={styles.summaryText}>
              {averageRating.toFixed(1)} out of 5 · {count} review{count === 1 ? "" : "s"}
            </span>
          </>
        ) : (
          <span style={styles.summaryText}>No reviews yet — be the first.</span>
        )}
      </div>

      {reviews.length > 0 && (
        <div style={styles.list}>
          {reviews.map((review) => (
            <div key={review.id} style={styles.reviewCard}>
              <div style={styles.reviewHeader}>
                <StarRating value={review.rating} size={16} />
                <span style={styles.reviewerName}>{review.reviewer_name}</span>
              </div>
              {review.comment && <p style={styles.reviewComment}>{review.comment}</p>}
            </div>
          ))}
        </div>
      )}

      {token && (
        <div style={styles.formCard}>
          <p style={styles.formLabel}>{myReview ? "Update your review" : "Leave a review"}</p>
          <StarRating value={draftRating} onRate={setDraftRating} size={28} />
          <textarea
            value={draftComment}
            onChange={(e) => setDraftComment(e.target.value)}
            placeholder="What was your experience like? (optional)"
            rows={3}
            style={styles.textarea}
          />
          <button disabled={busy || draftRating < 1} onClick={submit} style={styles.submitButton}>
            {busy ? "Submitting…" : myReview ? "Update review" : "Submit review"}
          </button>
          {myReview && (
            <p style={styles.pendingNote}>
              {myReview.is_approved
                ? "Your review is live above."
                : "Thanks! Your review is awaiting a quick approval before it shows publicly."}
            </p>
          )}
          {error && <p style={{ color: "var(--danger)", fontSize: 13, margin: "8px 0 0" }}>{error}</p>}
        </div>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  summaryRow: { display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 20 },
  summaryText: { fontSize: 14, color: "var(--text-muted)" },
  list: { display: "flex", flexDirection: "column", gap: 12, marginBottom: 24 },
  reviewCard: {
    padding: 16,
    background: "var(--surface)",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius)",
  },
  reviewHeader: { display: "flex", alignItems: "center", gap: 10, marginBottom: 6 },
  reviewerName: { fontSize: 13, fontWeight: 700, color: "var(--text-muted)" },
  reviewComment: { margin: 0, fontSize: 14, lineHeight: 1.5 },
  formCard: {
    padding: 20,
    background: "var(--surface)",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius)",
  },
  formLabel: { margin: "0 0 10px", fontSize: 14, fontWeight: 700 },
  textarea: {
    display: "block",
    width: "100%",
    marginTop: 12,
    padding: 10,
    borderRadius: 8,
    border: "1px solid var(--border)",
    background: "var(--bg)",
    color: "var(--text)",
    fontSize: 14,
    fontFamily: "inherit",
    resize: "vertical",
  },
  submitButton: {
    marginTop: 12,
    padding: "10px 20px",
    borderRadius: 8,
    border: "none",
    background: "var(--accent)",
    color: "#12151c",
    fontWeight: 700,
  },
  pendingNote: { margin: "10px 0 0", fontSize: 12, color: "var(--text-muted)" },
};
