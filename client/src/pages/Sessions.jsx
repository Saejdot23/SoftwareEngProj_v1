import React, { useState, useEffect, useCallback } from "react";
import { AlertTriangle, Loader2, CalendarCheck, CheckCircle2 } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import sessionService from "../services/session.service";
import feedbackService from "../services/feedback.service";
import PageShell from "../components/PageShell";
import SessionCard from "../components/SessionCard";
import FeedbackModal from "../components/FeedbackModal";

const ROLE_TABS = [
  { key: "all", label: "All" },
  { key: "teacher", label: "Teaching" },
  { key: "learner", label: "Learning" },
];

const STATUS_TABS = [
  { key: "", label: "Active" },
  { key: "COMPLETED", label: "Completed" },
];

/**
 * The session inbox.
 *
 * Completion rate is the §6.1 primary metric, and it collapses if people don't
 * notice incoming requests — so pending actions are surfaced at the top, and P2-07
 * puts the same nudges in the notification bell for when this page is not open.
 */
export const Sessions = () => {
  const { user, reloadProfile } = useAuth();

  const [role, setRole] = useState("all");
  const [statusFilter, setStatusFilter] = useState("");
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState(null);

  /** Session ids the caller has already rated, so the button is not offered twice. */
  const [ratedIds, setRatedIds] = useState(() => new Set());
  const [ratingTarget, setRatingTarget] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await sessionService.getSessions({
        role,
        status: statusFilter || undefined,
        limit: 50,
      });
      if (data.success) {
        // "Active" means everything still in play — the API filters one status at
        // a time, so the open set is assembled here.
        const filtered = statusFilter
          ? data.sessions
          : data.sessions.filter((s) => s.status === "REQUESTED" || s.status === "ACCEPTED");
        setSessions(filtered);

        // Which completed sessions this user has already rated. Only fetched for
        // the ones where they were the learner, since only a learner can rate.
        const mine = filtered.filter(
          (s) => s.status === "COMPLETED" && String(s.learnerId?._id) === String(user?.id)
        );
        if (mine.length > 0) {
          const results = await Promise.all(
            mine.map((s) =>
              feedbackService
                .getForSession(s._id)
                .then((r) => (r.feedback ? s._id : null))
                .catch(() => null)
            )
          );
          setRatedIds(new Set(results.filter(Boolean)));
        }
      }
    } catch (err) {
      setError(err.response?.data?.message || "Could not load sessions. Is the server running?");
    } finally {
      setLoading(false);
    }
  }, [role, statusFilter, user?.id]);

  useEffect(() => {
    load();
  }, [load]);

  const handleAction = async (action, sessionId) => {
    setBusyId(sessionId);
    setError("");
    setNotice("");

    try {
      const data = await sessionService[action](sessionId);

      if (action === "confirm") {
        setNotice(
          data.settled
            ? "Session completed — points have settled and the transaction is in your ledger."
            : "Your confirmation is recorded. It completes once the other student confirms too."
        );
      } else {
        setNotice(data.message || "Done.");
      }

      // A settlement changes the balance in the header.
      await Promise.all([load(), reloadProfile()]);
    } catch (err) {
      setError(err.response?.data?.message || `Could not ${action} that session.`);
    } finally {
      setBusyId(null);
    }
  };

  const handleRate = async ({ clarity, comment }) => {
    await feedbackService.submit(ratingTarget._id, { clarity, comment });
    setRatedIds((prev) => new Set(prev).add(ratingTarget._id));
    setNotice("Thanks — that feeds their clarity score.");
  };

  const needsMyAction = sessions.filter((s) => {
    const iAmTeacher = String(s.teacherId?._id) === String(user?.id);
    if (s.status === "REQUESTED") return iAmTeacher;
    if (s.status === "ACCEPTED") {
      return iAmTeacher ? !s.teacherConfirmed : !s.learnerConfirmed;
    }
    return false;
  });

  return (
    <PageShell
      title="Sessions"
      subtitle="Requests you've sent and received. A session completes — and points move — only when both students confirm it happened."
    >
      {needsMyAction.length > 0 && (
        <div className="mb-6 p-4 bg-brand-500/10 border border-brand-500/25 rounded-2xl flex items-start gap-3 text-brand-200 text-sm">
          <CalendarCheck className="w-5 h-5 text-brand-400 shrink-0 mt-0.5" />
          <span>
            <strong className="text-white">
              {needsMyAction.length} session{needsMyAction.length === 1 ? "" : "s"}
            </strong>{" "}
            need{needsMyAction.length === 1 ? "s" : ""} something from you.
          </span>
        </div>
      )}

      <div className="flex flex-wrap gap-2 mb-8">
        {ROLE_TABS.map(({ key, label }) => (
          <button
            key={key}
            onClick={() => setRole(key)}
            className={`px-4 py-2.5 rounded-xl text-sm font-semibold border transition-all active:scale-[0.98] ${
              role === key
                ? "bg-brand-600 border-brand-500 text-white"
                : "bg-dark-900/50 border-dark-800 text-dark-400 hover:text-white hover:bg-dark-800"
            }`}
          >
            {label}
          </button>
        ))}

        <span className="w-[1px] bg-dark-800 mx-1 self-stretch" />

        {STATUS_TABS.map(({ key, label }) => (
          <button
            key={key || "active"}
            onClick={() => setStatusFilter(key)}
            className={`px-4 py-2.5 rounded-xl text-sm font-semibold border transition-all active:scale-[0.98] ${
              statusFilter === key
                ? "bg-dark-100 border-dark-100 text-dark-950"
                : "bg-dark-900/50 border-dark-800 text-dark-400 hover:text-white hover:bg-dark-800"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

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

      {!loading && sessions.length === 0 && (
        <div className="text-center py-20 px-4">
          <CalendarCheck className="w-10 h-10 text-dark-700 mx-auto mb-4" />
          <p className="text-base font-semibold text-dark-300">
            {statusFilter === "COMPLETED" ? "No completed sessions yet." : "Nothing active here."}
          </p>
          <p className="text-sm text-dark-500 mt-2 max-w-md mx-auto">
            Head to Skill Swap to request a session, or list a skill so learners can find you.
          </p>
        </div>
      )}

      {!loading && sessions.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {sessions.map((session) => (
            <SessionCard
              key={session._id}
              session={session}
              currentUserId={user?.id}
              onAction={handleAction}
              onRate={setRatingTarget}
              rated={ratedIds.has(session._id)}
              busy={busyId === session._id}
            />
          ))}
        </div>
      )}

      {ratingTarget && (
        <FeedbackModal
          session={ratingTarget}
          onClose={() => setRatingTarget(null)}
          onSubmit={handleRate}
        />
      )}
    </PageShell>
  );
};

export default Sessions;
