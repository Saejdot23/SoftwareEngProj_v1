import React, { useState } from "react";
import { X, Plus } from "lucide-react";

/**
 * Tag chips with an add/remove input.
 *
 * Tags are normalised to trimmed lowercase here as well as on the server, so
 * what the user sees matches what the tag-overlap recommendation (P2-01) will
 * actually match on.
 */
export const SkillsEditor = ({ label, hint, value = [], onChange, placeholder }) => {
  const [draft, setDraft] = useState("");

  const addTag = () => {
    const tag = draft.trim().toLowerCase();
    if (!tag) return;

    if (value.includes(tag)) {
      setDraft("");
      return;
    }
    if (value.length >= 20) return;

    onChange([...value, tag]);
    setDraft("");
  };

  const removeTag = (tag) => onChange(value.filter((t) => t !== tag));

  const handleKeyDown = (e) => {
    // Enter or comma commits; backspace on an empty box removes the last chip.
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addTag();
    } else if (e.key === "Backspace" && !draft && value.length > 0) {
      removeTag(value[value.length - 1]);
    }
  };

  return (
    <div>
      <label className="form-label">{label}</label>
      {hint && <p className="text-xs text-dark-500 mb-2 -mt-1">{hint}</p>}

      <div className="flex flex-wrap gap-2 mb-2.5">
        {value.length === 0 && (
          <span className="text-xs text-dark-600 italic py-1">Nothing added yet</span>
        )}
        {value.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1.5 pl-3 pr-2 py-1.5 rounded-full bg-brand-500/10 border border-brand-500/25 text-brand-300 text-xs font-semibold"
          >
            {tag}
            <button
              type="button"
              onClick={() => removeTag(tag)}
              aria-label={`Remove ${tag}`}
              className="rounded-full p-0.5 hover:bg-brand-500/20 hover:text-white transition-colors"
            >
              <X className="w-3 h-3" />
            </button>
          </span>
        ))}
      </div>

      <div className="flex gap-2">
        <input
          type="text"
          className="form-input flex-1"
          placeholder={placeholder || "Type a skill and press Enter"}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
        />
        <button
          type="button"
          onClick={addTag}
          disabled={!draft.trim()}
          className="btn-secondary px-4 flex items-center gap-1.5 disabled:opacity-40 disabled:pointer-events-none"
        >
          <Plus className="w-4 h-4" />
          <span className="hidden sm:inline">Add</span>
        </button>
      </div>
    </div>
  );
};

export default SkillsEditor;
