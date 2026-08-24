import React, { useState } from "react";
import { Send, AlertTriangle, Coins } from "lucide-react";
import Modal from "./Modal";

/**
 * Ask a mentor for a session.
 *
 * The cost is stated up front: the server checks affordability at request time,
 * but nothing is deducted until both parties confirm the session happened (§5.1).
 */
export const RequestSessionModal = ({ listing, learnerBalance, learnCost, onClose, onSubmit }) => {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const owner = listing.ownerId || {};
  const canAfford = learnCost === undefined || learnerBalance >= learnCost;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);

    try {
      await onSubmit({ listingId: listing._id, message: message.trim() || undefined });
      onClose();
    } catch (err) {
      setError(
        err.response?.data?.message ||
          err.response?.data?.errors?.[0]?.message ||
          "Could not send the request. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title={`Request: ${listing.title}`}
      subtitle={`With ${owner.name || "this student"}${owner.branch ? ` · ${owner.branch}` : ""}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn-secondary flex-1">
            Cancel
          </button>
          <button
            type="submit"
            form="request-session-form"
            disabled={submitting || !canAfford}
            className="btn-primary flex-1 flex items-center justify-center gap-2"
          >
            {submitting ? (
              <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <>
                <Send className="w-4 h-4" />
                <span>Send request</span>
              </>
            )}
          </button>
        </>
      }
    >
      <form id="request-session-form" onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="p-4 bg-red-950/40 border border-red-800/50 rounded-2xl flex items-start gap-3 text-red-200 text-sm">
            <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {learnCost !== undefined && (
          <div
            className={`p-4 rounded-2xl border flex items-start gap-3 text-sm ${
              canAfford
                ? "bg-dark-900/50 border-dark-800 text-dark-300"
                : "bg-red-950/40 border-red-800/50 text-red-200"
            }`}
          >
            <Coins
              className={`w-5 h-5 shrink-0 mt-0.5 ${canAfford ? "text-brand-400" : "text-red-400"}`}
            />
            <span>
              This costs <strong className="text-white">{learnCost} points</strong>, deducted only
              once you both confirm the session happened. Your balance is{" "}
              <strong className="text-white">{learnerBalance}</strong>.
              {!canAfford && " Teach someone first to earn enough."}
            </span>
          </div>
        )}

        <div>
          <label className="form-label" htmlFor="request-message">
            Message <span className="text-dark-600">(optional)</span>
          </label>
          <textarea
            id="request-message"
            className="form-input min-h-[110px] resize-y"
            placeholder="What do you want to cover, and when are you free?"
            maxLength={1000}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
          <p className="text-xs text-dark-600 mt-1.5 text-right">{message.length}/1000</p>
        </div>
      </form>
    </Modal>
  );
};

export default RequestSessionModal;
