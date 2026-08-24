import React, { useState, useEffect } from "react";
import { useParams, Link } from "react-router-dom";
import {
  Loader2,
  Trophy,
  Users,
  BookOpen,
  GraduationCap,
  Star,
  Link2,
  Check,
  ImageDown,
  AlertTriangle,
} from "lucide-react";
import userService from "../services/user.service";
import { downloadShareCardPng } from "../utils/shareCard";

/**
 * The public profile page behind a shared link (P2-03).
 *
 * Deliberately **not** wrapped in `ProtectedRoute` or `PageShell`: this is the one
 * page a stranger can open, and the nav in the shell assumes a signed-in user.
 * Open-graph tags for the same URL are injected server-side, because a crawler
 * never runs this component (see `sharecard.middleware.js`).
 */

const initials = (name) =>
  (name || "?")
    .split(" ")
    .map((part) => part[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

const Stat = ({ Icon, label, value, hint }) => (
  <div className="glass-card rounded-2xl px-4 py-4" title={hint}>
    <div className="flex items-center gap-2 text-dark-500 mb-2">
      <Icon className="w-3.5 h-3.5" />
      <span className="text-[11px] font-bold uppercase tracking-wider">{label}</span>
    </div>
    <p className="text-2xl font-extrabold text-white leading-none">{value}</p>
  </div>
);

export const PublicProfile = () => {
  const { handle } = useParams();

  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let cancelled = false;

    userService
      .getSummary(handle)
      .then((data) => {
        if (!cancelled) setSummary(data.summary);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err.response?.status === 404
              ? "No student found at this address."
              : "Could not load this profile."
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [handle]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Could not copy the link — your browser blocked clipboard access.");
    }
  };

  const handleExport = async () => {
    setExporting(true);
    setError("");
    try {
      await downloadShareCardPng(summary);
    } catch {
      setError("Could not build the image on this browser.");
    } finally {
      setExporting(false);
    }
  };

  if (loading) {
    return (
      <div className="h-screen flex items-center justify-center bg-dark-950 text-dark-500">
        <Loader2 className="w-6 h-6 animate-spin" />
      </div>
    );
  }

  if (!summary) {
    return (
      <div className="h-screen flex flex-col items-center justify-center gap-4 bg-dark-950 px-6 text-center">
        <p className="text-lg font-bold text-white">{error || "Profile not found"}</p>
        <Link to="/" className="btn-primary">
          Go to UniVerse
        </Link>
      </div>
    );
  }

  return (
    <div className="h-screen overflow-y-auto bg-dark-950">
      <header className="border-b border-dark-850">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-brand-600 flex items-center justify-center font-extrabold text-white">
              U
            </div>
            <span className="font-extrabold text-lg tracking-tight text-white">UniVerse</span>
          </Link>
          <Link to="/register" className="btn-secondary text-sm py-2">
            Join
          </Link>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 sm:px-6 py-10 animate-fade-in">
        <section className="glass-panel rounded-3xl p-6 sm:p-8">
          <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5">
            <div className="w-20 h-20 rounded-3xl bg-gradient-to-br from-brand-500 to-brand-700 flex items-center justify-center font-bold text-3xl text-white shadow-xl shadow-brand-500/15 border border-brand-400/25 shrink-0">
              {initials(summary.name)}
            </div>

            <div className="text-center sm:text-left min-w-0 flex-1">
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white">{summary.name}</h1>
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-3 gap-y-1.5 mt-2 text-xs font-semibold text-dark-400">
                {summary.branch && (
                  <span className="flex items-center gap-1.5">
                    <GraduationCap className="w-3.5 h-3.5" />
                    {summary.branch}
                  </span>
                )}
                {summary.year && <span>Year {summary.year}</span>}
                {summary.rank && (
                  <span className="flex items-center gap-1.5 text-brand-300">
                    <Trophy className="w-3.5 h-3.5" />
                    Ranked #{summary.rank}
                    {summary.rankOf ? ` of ${summary.rankOf}` : ""}
                  </span>
                )}
              </div>
            </div>
          </div>

          {summary.skillsOffered.length > 0 && (
            <div className="mt-7">
              <p className="text-[11px] font-bold uppercase tracking-wider text-dark-500 mb-3">
                Can teach
              </p>
              <div className="flex flex-wrap gap-2">
                {summary.skillsOffered.map((skill) => (
                  <span
                    key={skill}
                    className="px-3 py-1.5 rounded-full bg-dark-800/70 border border-dark-750 text-dark-200 text-xs font-semibold"
                  >
                    {skill}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-7">
            <Stat Icon={BookOpen} label="Taught" value={summary.sessionsTaught} />
            <Stat
              Icon={Users}
              label="Students reached"
              value={summary.uniqueMentees}
              hint="Distinct learners, so repeat sessions with one person count once"
            />
            <Stat Icon={GraduationCap} label="Learned" value={summary.sessionsTaken} />
            <Stat
              Icon={Star}
              label="Clarity"
              value={summary.clarityScore ? `${summary.clarityScore}/5` : "—"}
              hint={
                summary.clarityRatings
                  ? `Mean of ${summary.clarityRatings} rating${summary.clarityRatings === 1 ? "" : "s"}`
                  : "Not rated yet"
              }
            />
          </div>

          {summary.clarityScore !== null && (
            <p className="text-xs text-dark-600 mt-3">
              Clarity is the mean of {summary.clarityRatings} learner rating
              {summary.clarityRatings === 1 ? "" : "s"} out of 5.
            </p>
          )}
        </section>

        <div className="flex flex-col sm:flex-row gap-3 mt-6">
          <button onClick={handleCopy} className="btn-secondary flex items-center justify-center gap-2">
            {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Link2 className="w-4 h-4" />}
            <span>{copied ? "Link copied" : "Copy link"}</span>
          </button>
          <button
            onClick={handleExport}
            disabled={exporting}
            className="btn-secondary flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {exporting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ImageDown className="w-4 h-4" />
            )}
            <span>Download image</span>
          </button>
        </div>

        {error && (
          <div className="mt-4 p-4 bg-red-950/40 border border-red-800/50 rounded-2xl flex items-start gap-3 text-red-200 text-sm">
            <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <p className="text-xs text-dark-600 mt-8 leading-relaxed">
          Points come from teaching peers: each completed session pays the teacher
          more than it costs the learner, with a bonus the first time a mentor
          reaches a new student. A session only completes when both people confirm
          it happened.
        </p>
      </main>
    </div>
  );
};

export default PublicProfile;
