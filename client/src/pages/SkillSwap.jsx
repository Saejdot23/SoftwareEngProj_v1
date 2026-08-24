import React, { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import {
  Plus,
  Search,
  AlertTriangle,
  Loader2,
  Repeat2,
  CheckCircle2,
  Sparkles,
  Info,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import listingService from "../services/listing.service";
import sessionService from "../services/session.service";
import configService from "../services/config.service";
import PageShell from "../components/PageShell";
import ListingCard from "../components/ListingCard";
import ListingFormModal from "../components/ListingFormModal";
import RequestSessionModal from "../components/RequestSessionModal";

const TABS = [
  { key: "recommended", label: "For you" },
  { key: "browse", label: "Browse skills" },
  { key: "mine", label: "My listings" },
];

const MODES = [
  { key: "", label: "Any mode" },
  { key: "ONLINE", label: "Online" },
  { key: "IN_PERSON", label: "In person" },
];

/**
 * The Skill Swap landing (§4.1, P2-09).
 *
 * Opens on "For you" — tag-overlap recommendations from P2-01 — because the §10
 * risk that matters most here is a learner who cannot find a mentor, and an
 * undifferentiated list of every listing on campus is how that happens. Browse and
 * search are still one click away.
 */
export const SkillSwap = () => {
  const { user, reloadProfile } = useAuth();

  const [tab, setTab] = useState("recommended");
  const [listings, setListings] = useState([]);
  const [totalListings, setTotalListings] = useState(0);
  const [search, setSearch] = useState("");
  const [activeTag, setActiveTag] = useState("");
  const [mode, setMode] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  /** Why the recommendation list looks the way it does, when it fell back. */
  const [basis, setBasis] = useState(null);

  const [pointsConfig, setPointsConfig] = useState(null);
  const [formListing, setFormListing] = useState(undefined); // undefined = closed
  const [requestTarget, setRequestTarget] = useState(null);

  useEffect(() => {
    configService
      .getConfig()
      .then((data) => setPointsConfig(data.points))
      // A missing cost quote is cosmetic; the server still enforces it.
      .catch(() => setPointsConfig(null));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      if (tab === "recommended") {
        const data = await listingService.getRecommended({ limit: 50 });
        if (data.success) {
          setListings(data.listings);
          setTotalListings(data.totalListings);
          setBasis({ basis: data.basis, reason: data.reason, skillsWanted: data.skillsWanted });
        }
        return;
      }

      const data = await listingService.getListings({
        limit: 50,
        mine: tab === "mine",
        q: search.trim() || undefined,
        tag: activeTag || undefined,
        mode: mode || undefined,
      });
      if (data.success) {
        setListings(data.listings);
        setTotalListings(data.totalListings);
        setBasis(null);
      }
    } catch (err) {
      setError(err.response?.data?.message || "Could not load listings. Is the server running?");
    } finally {
      setLoading(false);
    }
  }, [tab, search, activeTag, mode]);

  useEffect(() => {
    // Debounced so typing in the search box doesn't fire a request per keystroke.
    const timer = setTimeout(load, search ? 300 : 0);
    return () => clearTimeout(timer);
  }, [load, search]);

  const handleCreateOrUpdate = async (payload) => {
    if (formListing) {
      await listingService.updateListing(formListing._id, payload);
      setNotice("Listing updated.");
    } else {
      await listingService.createListing(payload);
      setNotice("Listing published — learners can find it now.");
    }
    await load();
  };

  const handleDelete = async (listing) => {
    setError("");
    try {
      await listingService.deleteListing(listing._id);
      setNotice("Listing removed.");
      await load();
    } catch (err) {
      setError(err.response?.data?.message || "Could not remove that listing.");
    }
  };

  const handleRequest = async (payload) => {
    await sessionService.requestSession(payload);
    setNotice("Request sent. You'll see it under Sessions.");
    await reloadProfile();
  };

  const allTags = [...new Set(listings.flatMap((l) => l.tags ?? []))].slice(0, 14);
  const isRecommended = tab === "recommended";
  const matched = isRecommended && basis?.basis === "overlap";

  return (
    <PageShell
      title="Skill Swap"
      subtitle="Find someone on campus who can teach what you want to learn — and list what you can teach in return."
      actions={
        <button
          onClick={() => setFormListing(null)}
          className="btn-primary flex items-center gap-2"
        >
          <Plus className="w-4 h-4" />
          <span>Offer a skill</span>
        </button>
      }
    >
      {/* Tabs */}
      <div className="flex flex-wrap gap-2 mb-6">
        {TABS.map(({ key, label }) => (
          <button
            key={key}
            onClick={() => {
              setTab(key);
              setActiveTag("");
            }}
            className={`px-4 py-2.5 rounded-xl text-sm font-semibold border transition-all active:scale-[0.98] ${
              tab === key
                ? "bg-brand-600 border-brand-500 text-white"
                : "bg-dark-900/50 border-dark-800 text-dark-400 hover:text-white hover:bg-dark-800"
            }`}
          >
            {key === "recommended" ? (
              <span className="flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                {label}
              </span>
            ) : (
              label
            )}
          </button>
        ))}
      </div>

      {/* Search + filters — not on the recommended tab, where the ranking is the query. */}
      {!isRecommended && (
        <div className="space-y-4 mb-8">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-dark-500">
                <Search className="w-5 h-5" />
              </div>
              <input
                type="search"
                className="form-input pl-11"
                placeholder="Search titles, tags and descriptions…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <select
              className="form-input appearance-none sm:w-44"
              value={mode}
              onChange={(e) => setMode(e.target.value)}
              aria-label="Filter by mode"
            >
              {MODES.map(({ key, label }) => (
                <option key={key} value={key} className="bg-dark-900">
                  {label}
                </option>
              ))}
            </select>
          </div>

          {allTags.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {activeTag && (
                <button
                  onClick={() => setActiveTag("")}
                  className="px-3 py-1.5 rounded-full bg-brand-600 border border-brand-500 text-white text-xs font-semibold"
                >
                  {activeTag} ✕
                </button>
              )}
              {!activeTag &&
                allTags.map((tag) => (
                  <button
                    key={tag}
                    onClick={() => setActiveTag(tag)}
                    className="px-3 py-1.5 rounded-full bg-dark-900/60 border border-dark-800 text-dark-400 hover:text-white hover:border-dark-700 text-xs font-semibold transition-all"
                  >
                    {tag}
                  </button>
                ))}
            </div>
          )}
        </div>
      )}

      {/* How the recommendation list was built. Saying so matters: a fallback that
          looks like a ranked match reads as a bad recommendation. */}
      {isRecommended && basis && !loading && (
        <div className="mb-8 p-4 bg-dark-900/40 border border-dark-850 rounded-2xl flex items-start gap-3 text-sm">
          <Info className="w-4 h-4 text-brand-400 shrink-0 mt-0.5" />
          <div className="min-w-0">
            {matched ? (
              <p className="text-dark-300">
                Ranked by how many of your{" "}
                <Link to="/profile" className="text-brand-300 font-semibold hover:underline">
                  learning goals
                </Link>{" "}
                each listing matches:{" "}
                <span className="text-dark-200 font-semibold">
                  {basis.skillsWanted.join(", ")}
                </span>
                .
              </p>
            ) : (
              <p className="text-dark-300">
                {basis.reason}{" "}
                <Link to="/profile" className="text-brand-300 font-semibold hover:underline">
                  Edit your learning goals
                </Link>
                .
              </p>
            )}
          </div>
        </div>
      )}

      {notice && (
        <div className="mb-6 p-4 bg-emerald-950/30 border border-emerald-800/40 rounded-2xl flex items-start gap-3 text-emerald-200 text-sm">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          <span className="flex-1">{notice}</span>
          <button onClick={() => setNotice("")} className="text-emerald-400/70 hover:text-white">
            ✕
          </button>
        </div>
      )}

      {error && (
        <div className="mb-6 p-4 bg-red-950/40 border border-red-800/50 rounded-2xl flex items-start gap-3 text-red-200 text-sm">
          <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {loading && (
        <div className="flex items-center justify-center py-20 text-dark-500">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      )}

      {!loading && listings.length === 0 && (
        <div className="text-center py-20 px-4">
          <Repeat2 className="w-10 h-10 text-dark-700 mx-auto mb-4" />
          <p className="text-base font-semibold text-dark-300">
            {tab === "mine"
              ? "You haven't listed a skill yet."
              : isRecommended
                ? "Nothing to recommend yet."
                : "No listings match that."}
          </p>
          <p className="text-sm text-dark-500 mt-2 max-w-md mx-auto">
            {tab === "mine"
              ? "Teaching earns more points than learning costs, so listing something is the fastest way to build a balance."
              : isRecommended
                ? "Nobody has published a listing yet. Offer a skill and you will be the first thing other students see."
                : "Try a different search, or be the first to offer this skill yourself."}
          </p>
        </div>
      )}

      {!loading && listings.length > 0 && (
        <>
          <p className="text-xs text-dark-500 font-semibold uppercase tracking-wider mb-4">
            {totalListings} listing{totalListings === 1 ? "" : "s"}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
            {listings.map((listing) => (
              <ListingCard
                key={listing._id}
                listing={listing}
                isOwn={String(listing.ownerId?._id) === String(user?.id)}
                matchedTags={matched ? listing.matchedTags : null}
                onRequest={setRequestTarget}
                onEdit={setFormListing}
                onDelete={handleDelete}
              />
            ))}
          </div>
        </>
      )}

      {formListing !== undefined && (
        <ListingFormModal
          listing={formListing}
          onClose={() => setFormListing(undefined)}
          onSubmit={handleCreateOrUpdate}
        />
      )}

      {requestTarget && (
        <RequestSessionModal
          listing={requestTarget}
          learnerBalance={user?.pointsBalance ?? 0}
          learnCost={pointsConfig?.learnCost}
          onClose={() => setRequestTarget(null)}
          onSubmit={handleRequest}
        />
      )}
    </PageShell>
  );
};

export default SkillSwap;
