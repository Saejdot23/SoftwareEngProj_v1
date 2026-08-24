import React, { useState } from "react";
import { Loader2, Star } from "lucide-react";
import Modal from "./Modal";

/**
 * Clarity rating on a completed session (P2-05).
 *
 * Feeds the §6.2 clarity score. Two things the copy has to be honest about,
 * because both are irreversible: the rating cannot be changed once submitted, and
 * the comment reaches the mentor without the rater's name attached.
 */

const LABELS = {
  1: "Hard to follow",
  2: "Somewhat unclear",
  3: "Clear enough",
  4: "Clear and easy to follow",
  5: "Exceptionally clear",
};

export const FeedbackModal = ({ session, onClose, onSubmit }) => {
  const [clarity, setClarity] = useState(0);
  const [hovered, setHovered] = useState(0);
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const teacherName = session.teacherId?.name ?? "your mentor";
  const shown = hovered || clarity;

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!clarity) {
      setError("Pick a rating from 1 to 5.");
      return;
    }

    setError("");
    setSaving(true);
    try {
      await onSubmit({ clarity, comment: comment.trim() });
      onClose();
    } catch (err) {
      setError(
        err.response?.data?.message ||
          err.response?.data?.errors?.[0]?.message ||
          "Could not submit that rating."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`How clearly did ${teacherName} explain ${session.skill}?`}
      subtitle="Ratings are averaged into their clarity score. You can only rate a session once, and it can't be changed afterwards."
      onClose={onClose}
      footer={
        <>
          <button
            onClick={handleSubmit}
            disabled={saving || !clarity}
            className="btn-primary flex-1 flex items-center justify-center gap-2"
          >
            {saving ? <Loader2 className="w-5 h-5 animate-spin" /> : <span>Submit rating</span>}
          </button>
          <button onClick={onClose} className="btn-secondary flex-1">
            Not now
          </button>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-5 pb-2">
        <div>
          <div
            className="flex items-center gap-2"
            onMouseLeave={() => setHovered(0)}
            role="radiogroup"
            aria-label="Clarity rating"
          >
            {[1, 2, 3, 4, 5].map((value) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={clarity === value}
                aria-label={`${value} — ${LABELS[value]}`}
                onClick={() => setClarity(value)}
                onMouseEnter={() => setHovered(value)}
                className="p-1.5 rounded-lg transition-transform active:scale-90 hover:scale-110"
              >
                <Star
                  className={`w-8 h-8 transition-colors ${
                    value <= shown ? "text-amber-400 fill-amber-400" : "text-dark-700"
                  }`}
                />
              </button>
            ))}
          </div>

          <p className="text-sm font-semibold text-dark-300 mt-3 h-5">
            {shown ? `${shown} — ${LABELS[shown]}` : "Tap a star"}
          </p>
        </div>

        <div>
          <label className="form-label" htmlFor="feedback-comment">
            Anything worth passing on? <span className="text-dark-500">(optional)</span>
          </label>
          <textarea
            id="feedback-comment"
            className="form-input min-h-[96px] resize-y"
            placeholder="What worked, or what would have helped…"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={1000}
          />
          <p className="text-xs text-dark-500 mt-2">
            They see the comment, but not who wrote it.
          </p>
        </div>

        {error && (
          <p className="text-sm text-red-300 bg-red-950/40 border border-red-800/50 rounded-xl px-3 py-2.5">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
};

export default FeedbackModal;
