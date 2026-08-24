import React, { useState } from "react";
import { AlertTriangle, Save } from "lucide-react";
import Modal from "./Modal";
import SkillsEditor from "./SkillsEditor";

const MODES = [
  { value: "EITHER", label: "Either" },
  { value: "ONLINE", label: "Online" },
  { value: "IN_PERSON", label: "In person" },
];

/** Create or edit a skill listing. `listing` present means edit. */
export const ListingFormModal = ({ listing, onClose, onSubmit }) => {
  const isEdit = Boolean(listing);

  const [title, setTitle] = useState(listing?.title ?? "");
  const [description, setDescription] = useState(listing?.description ?? "");
  const [tags, setTags] = useState(listing?.tags ?? []);
  const [mode, setMode] = useState(listing?.mode ?? "EITHER");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    if (title.trim().length < 3) {
      setError("Give the listing a title of at least 3 characters.");
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit({
        title: title.trim(),
        description: description.trim(),
        tags,
        mode,
      });
      onClose();
    } catch (err) {
      setError(
        err.response?.data?.message ||
          err.response?.data?.errors?.[0]?.message ||
          "Could not save the listing. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title={isEdit ? "Edit listing" : "Offer a skill"}
      subtitle={
        isEdit
          ? "Changes show up immediately in the marketplace."
          : "Tell the campus what you can teach. Tags are how learners find you."
      }
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn-secondary flex-1">
            Cancel
          </button>
          <button
            type="submit"
            form="listing-form"
            disabled={submitting}
            className="btn-primary flex-1 flex items-center justify-center gap-2"
          >
            {submitting ? (
              <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <>
                <Save className="w-4 h-4" />
                <span>{isEdit ? "Save changes" : "Publish listing"}</span>
              </>
            )}
          </button>
        </>
      }
    >
      <form id="listing-form" onSubmit={handleSubmit} className="space-y-5">
        {error && (
          <div className="p-4 bg-red-950/40 border border-red-800/50 rounded-2xl flex items-start gap-3 text-red-200 text-sm">
            <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div>
          <label className="form-label" htmlFor="listing-title">
            What can you teach? *
          </label>
          <input
            id="listing-title"
            type="text"
            className="form-input"
            placeholder="Intro to Python for absolute beginners"
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
        </div>

        <div>
          <label className="form-label" htmlFor="listing-description">
            Details <span className="text-dark-600">(optional)</span>
          </label>
          <textarea
            id="listing-description"
            className="form-input min-h-[100px] resize-y"
            placeholder="What you'll cover, what a learner should bring, how long a session runs."
            maxLength={2000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <SkillsEditor
          label="Tags"
          hint="Learners are matched to listings by tag, so use the words they would search for."
          value={tags}
          onChange={setTags}
          placeholder="python, data structures…"
        />

        <div>
          <label className="form-label">Format</label>
          <div className="flex gap-2">
            {MODES.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setMode(option.value)}
                className={`flex-1 py-2.5 rounded-xl text-sm font-semibold border transition-all active:scale-[0.98] ${
                  mode === option.value
                    ? "bg-brand-600 border-brand-500 text-white"
                    : "bg-dark-900/50 border-dark-800 text-dark-400 hover:text-white hover:bg-dark-800"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </form>
    </Modal>
  );
};

export default ListingFormModal;
