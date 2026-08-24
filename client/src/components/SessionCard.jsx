import React from "react";
import { Check, X, Clock, CircleCheck, Ban, CalendarX, Coins, Hourglass, Star } from "lucide-react";

const STATUS_STYLE = {
  REQUESTED: { label: "Awaiting reply", cls: "bg-amber-500/10 border-amber-500/25 text-amber-300", Icon: Clock },
  ACCEPTED: { label: "Accepted", cls: "bg-brand-500/10 border-brand-500/25 text-brand-300", Icon: Hourglass },
  COMPLETED: { label: "Completed", cls: "bg-emerald-500/10 border-emerald-500/25 text-emerald-300", Icon: CircleCheck },
  DECLINED: { label: "Declined", cls: "bg-dark-800 border-dark-700 text-dark-400", Icon: X },
  CANCELLED: { label: "Cancelled", cls: "bg-dark-800 border-dark-700 text-dark-400", Icon: Ban },
  EXPIRED: { label: "Expired", cls: "bg-dark-800 border-dark-700 text-dark-400", Icon: CalendarX },
};

const initials = (name) =>
  (name || "?")
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

const formatDate = (value) =>
  value ? new Date(value).toLocaleDateString([], { day: "numeric", month: "short" }) : "";

export const SessionCard = ({ session, currentUserId, onAction, onRate, rated, busy }) => {
  const teacher = session.teacherId || {};
  const learner = session.learnerId || {};

  const iAmTeacher = String(teacher._id) === String(currentUserId);
  const counterpart = iAmTeacher ? learner : teacher;

  const status = STATUS_STYLE[session.status] ?? STATUS_STYLE.REQUESTED;

  const myConfirmation = iAmTeacher ? session.teacherConfirmed : session.learnerConfirmed;
  const theirConfirmation = iAmTeacher ? session.learnerConfirmed : session.teacherConfirmed;

  const act = (action) => () => onAction(action, session._id);

  return (
    <article className="glass-card rounded-2xl p-5 flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-bold text-white text-base leading-snug break-words">
            {session.skill}
          </h3>
          <p className="text-xs text-dark-500 font-medium mt-1">
            {iAmTeacher ? "You are teaching" : "You are learning"} · requested{" "}
            {formatDate(session.requestedAt)}
          </p>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-bold uppercase tracking-wide shrink-0 ${status.cls}`}
        >
          <status.Icon className="w-3 h-3" />
          {status.label}
        </span>
      </div>

      <div className="flex items-center gap-3">
        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 flex items-center justify-center font-bold text-xs text-white shrink-0">
          {initials(counterpart.name)}
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-dark-200 truncate">
            {counterpart.name || "Unknown student"}
          </p>
          {counterpart.branch && (
            <p className="text-[11px] text-dark-500 truncate">{counterpart.branch}</p>
          )}
        </div>
      </div>

      {session.message && (
        <p className="text-sm text-dark-400 leading-relaxed bg-dark-900/40 border border-dark-850 rounded-xl p-3">
          {session.message}
        </p>
      )}

      {/* Confirmation state — completion needs both sides, so show both. */}
      {session.status === "ACCEPTED" && (
        <div className="flex flex-col gap-1.5 text-xs font-medium">
          <span className={myConfirmation ? "text-emerald-400" : "text-dark-500"}>
            {myConfirmation ? "✓ You confirmed this happened" : "○ You haven't confirmed yet"}
          </span>
          <span className={theirConfirmation ? "text-emerald-400" : "text-dark-500"}>
            {theirConfirmation
              ? `✓ ${counterpart.name || "They"} confirmed`
              : `○ Waiting on ${counterpart.name || "the other student"}`}
          </span>
        </div>
      )}

      {session.status === "COMPLETED" && (
        <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300 bg-emerald-500/5 border border-emerald-500/20 rounded-xl px-3 py-2.5">
          <Coins className="w-4 h-4 shrink-0" />
          <span>
            {iAmTeacher
              ? `You earned ${session.pointsAwarded} points${session.bonusApplied ? " (includes a new-learner bonus)" : ""}`
              : `You spent ${session.pointsDeducted} points`}
          </span>
        </div>
      )}

      {/*
        Repeat sessions with the same person are worth less (ADR-006). Said here,
        on the session that earned the smaller amount, rather than left to look
        like a miscalculation.
      */}
      {session.status === "COMPLETED" && iAmTeacher && session.pairSessionIndex > 1 && (
        <p className="text-[11px] text-dark-500 leading-relaxed -mt-2">
          Session #{session.pairSessionIndex} with this learner, so the award was
          reduced — points reward reaching new people.
        </p>
      )}

      {/* Clarity rating (P2-05) — the learner rates, once, after completion. */}
      {session.status === "COMPLETED" && !iAmTeacher && (
        <>
          <div className="h-[1px] bg-dark-850" />
          {rated ? (
            <p className="flex items-center gap-2 text-xs font-semibold text-dark-500">
              <Star className="w-3.5 h-3.5" />
              You rated this session
            </p>
          ) : (
            <button
              onClick={() => onRate(session)}
              className="btn-secondary text-sm py-2.5 flex items-center justify-center gap-1.5"
            >
              <Star className="w-4 h-4" />
              Rate the clarity
            </button>
          )}
        </>
      )}

      {/* Actions available in this state, for this role — docs/STATES.md §1. */}
      {(session.status === "REQUESTED" || session.status === "ACCEPTED") && (
        <>
          <div className="h-[1px] bg-dark-850" />
          <div className="flex flex-wrap gap-2">
            {session.status === "REQUESTED" && iAmTeacher && (
              <>
                <button
                  onClick={act("accept")}
                  disabled={busy}
                  className="btn-primary text-sm py-2.5 flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  Accept
                </button>
                <button
                  onClick={act("decline")}
                  disabled={busy}
                  className="btn-secondary text-sm py-2.5 flex items-center gap-1.5 disabled:opacity-50"
                >
                  <X className="w-4 h-4" />
                  Decline
                </button>
              </>
            )}

            {session.status === "ACCEPTED" && !myConfirmation && (
              <button
                onClick={act("confirm")}
                disabled={busy}
                className="btn-primary text-sm py-2.5 flex items-center gap-1.5 disabled:opacity-50"
              >
                <CircleCheck className="w-4 h-4" />
                Confirm it happened
              </button>
            )}

            <button
              onClick={act("cancel")}
              disabled={busy}
              className="px-4 py-2.5 rounded-xl border border-dark-800 text-dark-400 hover:text-red-400 hover:bg-red-950/20 hover:border-red-900/30 text-sm font-semibold transition-all active:scale-[0.98] disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
        </>
      )}
    </article>
  );
};

export default SessionCard;
