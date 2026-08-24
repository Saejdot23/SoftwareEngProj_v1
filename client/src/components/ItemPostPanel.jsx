import React, { useState, useEffect, useCallback } from "react";
import { Plus, CircleCheck, Package, AlertTriangle, Loader2 } from "lucide-react";
import itemService from "../services/item.service";

const KIND_COPY = {
  LENDING: { heading: "Items on offer", cta: "Offer an item", placeholder: "Lending a TI-84 calculator" },
  BORROWING: { heading: "Borrow requests", cta: "Ask to borrow", placeholder: "Need a lab coat for Thursday" },
  LOST: { heading: "Lost items", cta: "Report something lost", placeholder: "Lost my ID card near H block" },
  FOUND: { heading: "Found items", cta: "Report something found", placeholder: "Found a set of keys in the library" },
};

const formatDate = (value) =>
  value ? new Date(value).toLocaleDateString([], { day: "numeric", month: "short" }) : "";

/**
 * Structured item posts for a lending/borrowing/lost/found channel.
 *
 * Separate from chat on purpose: §6.2 measures resolved-versus-posted per type,
 * and that cannot be recovered from message text later.
 */
export const ItemPostPanel = ({ channel, currentUserId, isAdmin }) => {
  const copy = KIND_COPY[channel?.itemKind] ?? KIND_COPY.LENDING;

  const [items, setItems] = useState([]);
  const [counts, setCounts] = useState({ openCount: 0, resolvedCount: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState(null);

  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const channelId = channel?._id;

  const load = useCallback(async () => {
    if (!channelId) return;

    setLoading(true);
    setError("");
    try {
      const data = await itemService.getChannelItems(channelId, { limit: 50 });
      if (data.success) {
        setItems(data.items);
        setCounts({ openCount: data.openCount, resolvedCount: data.resolvedCount });
      }
    } catch (err) {
      setError(err.response?.data?.message || "Could not load posts.");
    } finally {
      setLoading(false);
    }
  }, [channelId]);

  useEffect(() => {
    load();
    // Reset the composer when switching channels.
    setShowForm(false);
    setTitle("");
    setDescription("");
  }, [load]);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (title.trim().length < 3) {
      setError("Give the post a title of at least 3 characters.");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      await itemService.createItem(channelId, {
        title: title.trim(),
        description: description.trim() || undefined,
      });
      setTitle("");
      setDescription("");
      setShowForm(false);
      await load();
    } catch (err) {
      setError(
        err.response?.data?.message ||
          err.response?.data?.errors?.[0]?.message ||
          "Could not create the post."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleResolve = async (itemId) => {
    setBusyId(itemId);
    setError("");
    try {
      await itemService.resolveItem(itemId);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || "Could not mark that resolved.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <aside className="w-96 border-l border-dark-800 bg-dark-950 flex flex-col shrink-0">
      <header className="h-16 px-5 border-b border-dark-800 flex items-center justify-between shrink-0">
        <div className="min-w-0">
          <h3 className="font-bold text-white text-sm leading-none truncate">{copy.heading}</h3>
          <p className="text-[11px] text-dark-500 font-medium mt-1.5">
            {counts.resolvedCount} of {counts.openCount + counts.resolvedCount} resolved
          </p>
        </div>
        <button
          onClick={() => setShowForm((v) => !v)}
          className="p-2.5 rounded-xl border border-dark-800 text-dark-400 hover:text-white hover:bg-dark-800 transition-all active:scale-95 shrink-0"
          title={copy.cta}
          aria-label={copy.cta}
        >
          <Plus className={`w-4 h-4 transition-transform ${showForm ? "rotate-45" : ""}`} />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {error && (
          <div className="p-3 bg-red-950/40 border border-red-800/50 rounded-xl flex items-start gap-2 text-red-200 text-xs">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {showForm && (
          <form
            onSubmit={handleCreate}
            className="glass-card rounded-2xl p-4 space-y-3 animate-fade-in"
          >
            <input
              type="text"
              className="form-input"
              placeholder={copy.placeholder}
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
            <textarea
              className="form-input min-h-[70px] resize-y text-sm"
              placeholder="Any details worth adding (optional)"
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <button
              type="submit"
              disabled={submitting}
              className="btn-primary w-full text-sm py-2.5 flex items-center justify-center gap-2"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <Plus className="w-4 h-4" />
                  <span>Post</span>
                </>
              )}
            </button>
          </form>
        )}

        {loading && items.length === 0 && (
          <div className="flex items-center justify-center py-10 text-dark-500">
            <Loader2 className="w-5 h-5 animate-spin" />
          </div>
        )}

        {!loading && items.length === 0 && (
          <div className="text-center py-12 px-4">
            <Package className="w-8 h-8 text-dark-700 mx-auto mb-3" />
            <p className="text-sm text-dark-500 font-medium">Nothing posted here yet.</p>
            <p className="text-xs text-dark-600 mt-1">Be the first — it takes ten seconds.</p>
          </div>
        )}

        {items.map((item) => {
          const isResolved = item.status === "RESOLVED";
          const canResolve = !isResolved && (String(item.authorId?._id) === String(currentUserId) || isAdmin);

          return (
            <article
              key={item._id}
              className={`glass-card rounded-2xl p-4 ${isResolved ? "opacity-60" : ""}`}
            >
              <div className="flex items-start justify-between gap-2">
                <h4
                  className={`text-sm font-semibold leading-snug break-words ${
                    isResolved ? "text-dark-400 line-through" : "text-white"
                  }`}
                >
                  {item.title}
                </h4>
                {isResolved && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-[10px] font-bold uppercase shrink-0">
                    <CircleCheck className="w-2.5 h-2.5" />
                    Done
                  </span>
                )}
              </div>

              {item.description && (
                <p className="text-xs text-dark-400 leading-relaxed mt-2">{item.description}</p>
              )}

              <p className="text-[11px] text-dark-600 font-medium mt-2.5">
                {item.authorId?.name || "Unknown"} · {formatDate(item.createdAt)}
                {isResolved && item.resolvedBy && ` · resolved by ${item.resolvedBy.name}`}
              </p>

              {canResolve && (
                <button
                  onClick={() => handleResolve(item._id)}
                  disabled={busyId === item._id}
                  className="mt-3 w-full py-2 rounded-xl border border-dark-800 text-dark-300 hover:text-emerald-300 hover:bg-emerald-950/20 hover:border-emerald-900/30 text-xs font-semibold transition-all active:scale-[0.98] disabled:opacity-50 flex items-center justify-center gap-1.5"
                >
                  {busyId === item._id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <>
                      <CircleCheck className="w-3.5 h-3.5" />
                      Mark resolved
                    </>
                  )}
                </button>
              )}
            </article>
          );
        })}
      </div>
    </aside>
  );
};

export default ItemPostPanel;
