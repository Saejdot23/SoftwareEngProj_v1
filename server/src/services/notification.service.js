import Notification, { NOTIFICATION_TYPE } from "../models/Notification.js";
import { emitNotification } from "./socket.service.js";

/**
 * Session notifications (P2-07).
 *
 * The highest-leverage task in Phase 2, and the reasoning is worth restating:
 * §6.1 grades us on session completion rate, a session needs four separate
 * human actions to complete (request, accept, confirm, confirm), and nobody
 * refreshes an inbox they have no reason to think changed. Every notification
 * below sits on one of those four edges.
 *
 * Delivery is best-effort and deliberately non-blocking. A state transition that
 * already succeeded must not be reported as failed because a notification write
 * or a socket emit fell over — so `notify` swallows its own errors and the
 * transition returns 200 regardless.
 */

const COPY = {
  [NOTIFICATION_TYPE.SESSION_REQUESTED]: ({ actorName, skill }) => ({
    title: `${actorName} wants to learn ${skill}`,
    body: "Accept or decline the request from your Sessions inbox.",
  }),
  [NOTIFICATION_TYPE.SESSION_ACCEPTED]: ({ actorName, skill }) => ({
    title: `${actorName} accepted your ${skill} request`,
    body: "Arrange a time between you. Both of you confirm afterwards, and the points settle then.",
  }),
  [NOTIFICATION_TYPE.SESSION_DECLINED]: ({ actorName, skill }) => ({
    title: `${actorName} declined your ${skill} request`,
    body: "Nothing was charged. Other students may offer the same skill.",
  }),
  [NOTIFICATION_TYPE.SESSION_CANCELLED]: ({ actorName, skill }) => ({
    title: `${actorName} cancelled the ${skill} session`,
    body: "Nothing was charged.",
  }),
  [NOTIFICATION_TYPE.CONFIRM_NEEDED]: ({ actorName, skill }) => ({
    title: `${actorName} confirmed your ${skill} session — your turn`,
    body: "It only counts as completed once you confirm too, and points settle at that moment.",
  }),
  [NOTIFICATION_TYPE.SESSION_COMPLETED]: ({ skill }) => ({
    title: `Your ${skill} session is complete`,
    body: "Points have settled and the transaction is in your ledger.",
  }),
  [NOTIFICATION_TYPE.FEEDBACK_RECEIVED]: ({ clarity, skill }) => ({
    title: `You were rated ${clarity}/5 for clarity on ${skill}`,
    body: "Ratings feed the clarity score on your profile.",
  }),
};

/**
 * Write one notification and push it over the socket if the recipient is online.
 *
 * `actorId` is never the recipient — a user does not need telling about their own
 * click — so a call where they match is dropped silently.
 */
export const notify = async ({
  userId,
  type,
  sessionId = null,
  actorId = null,
  actorName = "Someone",
  skill = "a session",
  link = "/sessions",
  clarity = null,
}) => {
  try {
    if (!userId) return null;
    if (actorId && String(actorId) === String(userId)) return null;

    const render = COPY[type];
    if (!render) return null;

    const { title, body } = render({ actorName, skill, clarity });

    const notification = await Notification.create({
      userId,
      type,
      sessionId,
      actorId,
      title,
      body,
      link,
    });

    // Live delivery. A user with no open socket simply reads it from the bell on
    // their next load — the row is the source of truth, the emit is an optimisation.
    emitNotification(userId, notification.toObject());

    // Optional email (P2-07). Off unless configured; see sendEmailIfEnabled.
    await sendEmailIfEnabled({ userId, title, body, link });

    return notification;
  } catch (error) {
    // Never let notification delivery fail the transition that caused it.
    console.error(`Notification (${type}) failed:`, error.message);
    return null;
  }
};

/**
 * Email delivery — **not enabled**, and honest about it.
 *
 * P2-07 lists email as optional. Sending it needs an SMTP transport, a
 * deliverable from-address on the college domain, and a dependency this project
 * does not currently carry. Rather than ship a half-transport that silently
 * drops mail, this is a single documented seam: set `EMAIL_ENABLED=true` and the
 * calls are logged, so the integration point is visible and testable without
 * pretending mail is going out.
 *
 * State plainly in P3-10 that the pilot ran on in-app notifications only.
 */
const sendEmailIfEnabled = async ({ userId, title, body, link }) => {
  if (process.env.EMAIL_ENABLED !== "true") return false;

  // Deliberately a log, not a send. Wiring a real transport is Phase 3 work and
  // should not be faked here.
  console.log(`[email:not-sent] to=${userId} subject="${title}" body="${body}" link=${link}`);
  return false;
};

/** A learner asked a teacher to teach. Nothing happens until the teacher sees it. */
export const notifySessionRequested = (session, learner) =>
  notify({
    userId: session.teacherId,
    type: NOTIFICATION_TYPE.SESSION_REQUESTED,
    sessionId: session._id,
    actorId: learner._id,
    actorName: learner.name,
    skill: session.skill,
  });

export const notifySessionAccepted = (session, teacher) =>
  notify({
    userId: session.learnerId,
    type: NOTIFICATION_TYPE.SESSION_ACCEPTED,
    sessionId: session._id,
    actorId: teacher._id,
    actorName: teacher.name,
    skill: session.skill,
  });

export const notifySessionDeclined = (session, teacher) =>
  notify({
    userId: session.learnerId,
    type: NOTIFICATION_TYPE.SESSION_DECLINED,
    sessionId: session._id,
    actorId: teacher._id,
    actorName: teacher.name,
    skill: session.skill,
  });

/** Cancellation can come from either side, so the recipient is whoever did not act. */
export const notifySessionCancelled = (session, actor) => {
  const isTeacher = String(session.teacherId) === String(actor._id);
  return notify({
    userId: isTeacher ? session.learnerId : session.teacherId,
    type: NOTIFICATION_TYPE.SESSION_CANCELLED,
    sessionId: session._id,
    actorId: actor._id,
    actorName: actor.name,
    skill: session.skill,
  });
};

/**
 * One party confirmed; the other has to as well before anything settles.
 *
 * This is the notification that most directly protects the graded metric. A
 * session that was taught but sits at one confirmation is a completion the §6.1
 * rate loses — see the `halfConfirmed` figure in docs/METRICS.md §1.
 */
export const notifyConfirmNeeded = (session, actor) => {
  const isTeacher = String(session.teacherId) === String(actor._id);
  return notify({
    userId: isTeacher ? session.learnerId : session.teacherId,
    type: NOTIFICATION_TYPE.CONFIRM_NEEDED,
    sessionId: session._id,
    actorId: actor._id,
    actorName: actor.name,
    skill: session.skill,
  });
};

/** Both parties confirmed — tell both, since settlement moved both balances. */
export const notifySessionCompleted = (session) =>
  Promise.all([
    notify({
      userId: session.teacherId,
      type: NOTIFICATION_TYPE.SESSION_COMPLETED,
      sessionId: session._id,
      skill: session.skill,
    }),
    notify({
      userId: session.learnerId,
      type: NOTIFICATION_TYPE.SESSION_COMPLETED,
      sessionId: session._id,
      skill: session.skill,
    }),
  ]);

export const notifyFeedbackReceived = (session, feedback) =>
  notify({
    userId: session.teacherId,
    type: NOTIFICATION_TYPE.FEEDBACK_RECEIVED,
    sessionId: session._id,
    skill: session.skill,
    clarity: feedback.clarity,
    link: "/profile",
  });

export default {
  notify,
  notifySessionRequested,
  notifySessionAccepted,
  notifySessionDeclined,
  notifySessionCancelled,
  notifyConfirmNeeded,
  notifySessionCompleted,
  notifyFeedbackReceived,
};
