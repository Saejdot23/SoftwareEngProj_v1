import React from "react";
import { Link } from "react-router-dom";
import { Award, Users, MapPin, Globe, Trash2, Pencil, Star } from "lucide-react";

const MODE_LABEL = {
  ONLINE: { text: "Online", Icon: Globe },
  IN_PERSON: { text: "In person", Icon: MapPin },
  EITHER: { text: "Either", Icon: Globe },
};

const initials = (name) =>
  (name || "?")
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

/**
 * @param matchedTags When present (the P2-01 "For you" tab), these tags are the
 *   reason this listing was recommended, so they are highlighted. Null elsewhere —
 *   emphasising a tag with nothing behind it would be noise.
 */
export const ListingCard = ({ listing, isOwn, matchedTags, onRequest, onEdit, onDelete }) => {
  const owner = listing.ownerId || {};
  const mode = MODE_LABEL[listing.mode] || MODE_LABEL.EITHER;
  const matched = new Set(matchedTags ?? []);

  return (
    <article className="glass-card rounded-2xl p-5 flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-bold text-white text-base leading-snug break-words">
            {listing.title}
          </h3>
          <div className="flex items-center gap-1.5 mt-1.5 text-xs text-dark-500 font-medium">
            <mode.Icon className="w-3.5 h-3.5" />
            <span>{mode.text}</span>
            {matched.size > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-brand-300 font-semibold">
                  matches {matched.size} of your goals
                </span>
              </>
            )}
          </div>
        </div>

        <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 flex items-center justify-center font-bold text-sm text-white shrink-0">
          {initials(owner.name)}
        </div>
      </div>

      {listing.description && (
        <p className="text-sm text-dark-400 leading-relaxed line-clamp-3">{listing.description}</p>
      )}

      {listing.tags?.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {listing.tags.map((tag) => (
            <span
              key={tag}
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                matched.has(tag)
                  ? "bg-brand-500/15 border-brand-500/40 text-brand-200"
                  : "bg-dark-800/70 border-dark-750 text-dark-300"
              }`}
            >
              {tag}
            </span>
          ))}
        </div>
      )}

      <div className="h-[1px] bg-dark-850" />

      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-dark-200 truncate">
            {owner.handle ? (
              <Link to={`/p/${owner.handle}`} className="hover:text-white hover:underline">
                {owner.name || "Unknown student"}
              </Link>
            ) : (
              owner.name || "Unknown student"
            )}
          </p>
          <div className="flex items-center gap-3 mt-1 text-[11px] text-dark-500 font-medium">
            {owner.branch && <span className="truncate">{owner.branch}</span>}
            <span className="flex items-center gap-1" title="Points balance">
              <Award className="w-3 h-3" />
              {owner.pointsBalance ?? 0}
            </span>
            <span className="flex items-center gap-1" title="Distinct students taught">
              <Users className="w-3 h-3" />
              {owner.uniqueMenteeCount ?? 0}
            </span>
            {owner.clarityScore != null && (
              <span
                className="flex items-center gap-1"
                title={`Mean clarity from ${owner.clarityRatings} rating${owner.clarityRatings === 1 ? "" : "s"}`}
              >
                <Star className="w-3 h-3" />
                {owner.clarityScore}
              </span>
            )}
          </div>
        </div>

        {isOwn ? (
          <div className="flex gap-2 shrink-0">
            <button
              onClick={() => onEdit(listing)}
              title="Edit listing"
              className="p-2.5 rounded-xl border border-dark-800 text-dark-400 hover:text-white hover:bg-dark-800 transition-all active:scale-95"
            >
              <Pencil className="w-4 h-4" />
            </button>
            <button
              onClick={() => onDelete(listing)}
              title="Remove listing"
              className="p-2.5 rounded-xl border border-dark-800 text-dark-400 hover:text-red-400 hover:bg-red-950/20 hover:border-red-900/30 transition-all active:scale-95"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <button onClick={() => onRequest(listing)} className="btn-primary shrink-0 text-sm py-2.5">
            Request
          </button>
        )}
      </div>
    </article>
  );
};

export default ListingCard;
