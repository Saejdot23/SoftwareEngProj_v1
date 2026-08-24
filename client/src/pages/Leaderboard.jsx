import React, { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import {
  Trophy,
  Loader2,
  AlertTriangle,
  Users,
  Sparkles,
  RefreshCw,
  Star,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import leaderboardService from "../services/leaderboard.service";
import PageShell from "../components/PageShell";

/**
 * The reputation board (P2-02).
 *
 * Ranked on points, which is where §5.1 puts reputation — and because the
 * unique-learner bonus is inside those points, the board shows the bonus and the
 * mentee count next to the total so a rank can be *read* rather than guessed at.
 */

const initials = (name) =>
  (name || "?")
    .split(" ")
    .map((part) => part[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

const MEDAL = { 1: "text-amber-300", 2: "text-dark-300", 3: "text-amber-600" };

const RankBadge = ({ rank }) => (
  <span
    className={`w-9 shrink-0 text-center font-extrabold tabular-nums ${
      MEDAL[rank] ?? "text-dark-500"
    }`}
  >
    {rank <= 3 ? <Trophy className={`w-5 h-5 mx-auto ${MEDAL[rank]}`} /> : rank}
  </span>
);

/** Relative age of the snapshot, so staleness is stated rather than implied. */
const freshness = (generatedAt) => {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(generatedAt).getTime()) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
};

const Row = ({ row, isMe }) => (
  <div
    className={`flex items-center gap-3 px-3 sm:px-4 py-3.5 border-t border-dark-850 ${
      isMe ? "bg-brand-500/[0.07]" : ""
    }`}
  >
    <RankBadge rank={row.rank} />

    <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 flex items-center justify-center font-bold text-xs text-white shrink-0">
      {initials(row.name)}
    </div>

    <div className="min-w-0 flex-1">
      <p className="text-sm font-semibold text-dark-100 truncate">
        {row.handle ? (
          <Link to={`/p/${row.handle}`} className="hover:text-white hover:underline">
            {row.name}
          </Link>
        ) : (
          row.name
        )}
        {isMe && <span className="ml-2 text-[11px] font-bold text-brand-300">you</span>}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5 text-[11px] text-dark-500 font-medium">
        {row.branch && <span className="truncate max-w-[12rem]">{row.branch}</span>}
        <span>{row.sessionsTaught} taught</span>
        <span>{row.sessionsTaken} learned</span>
        {row.clarityScore !== null && (
          <span className="flex items-center gap-1">
            <Star className="w-3 h-3" />
            {row.clarityScore}
          </span>
        )}
      </div>
    </div>

    <div className="hidden sm:flex flex-col items-end shrink-0 w-24">
      <span className="flex items-center gap-1.5 text-sm font-bold text-dark-200 tabular-nums">
        <Users className="w-3.5 h-3.5 text-dark-500" />
        {row.uniqueMentees}
      </span>
      <span className="text-[11px] text-dark-600 font-semibold uppercase tracking-wide">
        reached
      </span>
    </div>

    <div className="flex flex-col items-end shrink-0 w-20">
      <span className="text-base font-extrabold text-white tabular-nums">{row.points}</span>
      {row.bonusPoints > 0 && (
        <span
          className="flex items-center gap-0.5 text-[11px] font-bold text-brand-300"
          title={`${row.bonusPoints} of these points came from reaching new learners`}
        >
          <Sparkles className="w-3 h-3" />+{row.bonusPoints}
        </span>
      )}
    </div>
  </div>
);

export const Leaderboard = () => {
  const { user } = useAuth();

  const [board, setBoard] = useState(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await leaderboardService.getLeaderboard({ page, limit: 20 });
      if (data.success) setBoard(data);
    } catch (err) {
      setError(err.response?.data?.message || "Could not load the leaderboard.");
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    load();
  }, [load]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await leaderboardService.refresh();
      await load();
    } catch (err) {
      setError(err.response?.data?.message || "Could not rebuild the snapshot.");
    } finally {
      setRefreshing(false);
    }
  };

  const rows = board?.rows ?? [];
  const you = board?.you;
  const youOnPage = rows.some((row) => String(row.id) === String(user?.id));

  return (
    <PageShell
      title="Leaderboard"
      subtitle="Ranked on points. Teaching pays more than learning costs, and reaching a new learner pays a bonus on top — so breadth of mentorship moves you up faster than repetition."
      maxWidth="max-w-4xl"
      actions={
        user?.role === "ADMIN" ? (
          <button
            onClick={handleRefresh}
            disabled={refreshing}
            className="btn-secondary flex items-center gap-2 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
            <span>Rebuild</span>
          </button>
        ) : null
      }
    >
      {error && (
        <div className="mb-6 p-4 bg-red-950/40 border border-red-800/50 rounded-2xl flex items-start gap-3 text-red-200 text-sm">
          <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Your own standing, when you are not on the visible page. */}
      {you && !youOnPage && (
        <div className="mb-6 glass-panel rounded-2xl overflow-hidden">
          <p className="px-4 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wider text-dark-500">
            Your standing
          </p>
          {you.ranked ? (
            <Row row={you} isMe />
          ) : (
            <p className="px-4 py-4 text-sm text-dark-400">{you.reason}</p>
          )}
        </div>
      )}

      {loading && !board && (
        <div className="flex items-center justify-center py-20 text-dark-500">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      )}

      {board && (
        <>
          <div className="glass-panel rounded-3xl overflow-hidden">
            <div className="flex items-center gap-3 px-3 sm:px-4 py-3 text-[11px] font-bold uppercase tracking-wider text-dark-500">
              <span className="w-9 text-center">#</span>
              <span className="flex-1">Student</span>
              <span className="hidden sm:block w-24 text-right">Reached</span>
              <span className="w-20 text-right">Points</span>
            </div>

            {rows.length === 0 && (
              <p className="px-4 py-16 text-sm text-dark-500 text-center border-t border-dark-850">
                Nobody has completed a session yet. The first one to finish one is
                first on the board.
              </p>
            )}

            {rows.map((row) => (
              <Row key={row.id} row={row} isMe={String(row.id) === String(user?.id)} />
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 mt-5">
            <p className="text-xs text-dark-500">
              {board.totalRanked} ranked student{board.totalRanked === 1 ? "" : "s"} ·{" "}
              {board.cached ? `snapshot from ${freshness(board.generatedAt)}` : "just recomputed"}
              {board.truncated && ` · showing the top ${board.snapshotRows}`}
            </p>

            {board.totalPages > 1 && (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page === 1 || loading}
                  className="btn-secondary text-sm py-2 disabled:opacity-40"
                >
                  Back
                </button>
                <span className="text-xs text-dark-500 font-semibold tabular-nums">
                  {page} / {board.totalPages}
                </span>
                <button
                  onClick={() => setPage((p) => Math.min(board.totalPages, p + 1))}
                  disabled={page >= board.totalPages || loading}
                  className="btn-secondary text-sm py-2 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}
          </div>

          <p className="text-xs text-dark-600 mt-4 leading-relaxed">
            {board.ranking.eligibility} Ties share a rank.{" "}
            <span className="inline-flex items-center gap-1 text-brand-300 font-semibold">
              <Sparkles className="w-3 h-3" />
              +n
            </span>{" "}
            is how much of a total came from reaching learners for the first time.
          </p>
        </>
      )}
    </PageShell>
  );
};

export default Leaderboard;
