import React, { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, Loader2, CheckCheck } from "lucide-react";
import notificationService from "../services/notification.service";
import useSocket from "../hooks/useSocket";

/**
 * The notification bell (P2-07).
 *
 * Live over Socket.IO where the connection is up, with a slow poll behind it.
 * Both, deliberately: the socket makes a nudge arrive in seconds, and the poll
 * means a dropped connection degrades the feature to "a bit late" rather than
 * "silently broken" — and a session that stalls at one confirmation is a
 * completion the §6.1 metric loses.
 */

const POLL_MS = 60_000;

const RELATIVE = [
  [60, "s"],
  [60, "m"],
  [24, "h"],
  [7, "d"],
];

/** "3m", "5h", "2d" — compact enough for a dropdown row. */
const ago = (value) => {
  let amount = (Date.now() - new Date(value).getTime()) / 1000;
  if (amount < 45) return "now";

  for (const [step, unit] of RELATIVE) {
    if (amount < step) return `${Math.floor(amount)}${unit}`;
    amount /= step;
  }
  return `${Math.floor(amount)}w`;
};

/** Types that need something from the recipient, so they read as urgent. */
const ACTIONABLE = new Set(["SESSION_REQUESTED", "CONFIRM_NEEDED"]);

export const NotificationBell = () => {
  const navigate = useNavigate();
  const { socket } = useSocket();

  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(false);
  const panelRef = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await notificationService.getNotifications({ limit: 12 });
      setItems(data.notifications ?? []);
      setUnread(data.unreadCount ?? 0);
    } catch {
      // A failed poll is not worth an error banner over the whole app — the next
      // one will pick it up, and the count simply stays where it was.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  // Live delivery. The server pushes to a room joined from the authenticated
  // handshake, so there is nothing to subscribe to by id here.
  useEffect(() => {
    if (!socket) return undefined;

    const onNotification = (notification) => {
      setItems((prev) => [notification, ...prev].slice(0, 12));
      setUnread((prev) => prev + 1);
    };

    socket.on("notification", onNotification);
    return () => socket.off("notification", onNotification);
  }, [socket]);

  // Close on an outside click or Escape.
  useEffect(() => {
    if (!open) return undefined;

    const onPointerDown = (event) => {
      if (panelRef.current && !panelRef.current.contains(event.target)) setOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === "Escape") setOpen(false);
    };

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const openPanel = () => {
    setOpen((prev) => !prev);
    if (!open) load();
  };

  const handleClick = async (notification) => {
    setOpen(false);

    if (!notification.readAt) {
      // Optimistic: the badge should drop the instant it is clicked, and a failed
      // write only means the row comes back unread on the next poll.
      setItems((prev) =>
        prev.map((row) =>
          row._id === notification._id ? { ...row, readAt: new Date().toISOString() } : row
        )
      );
      setUnread((prev) => Math.max(0, prev - 1));
      notificationService.markRead(notification._id).catch(() => {});
    }

    navigate(notification.link || "/sessions");
  };

  const handleMarkAll = async () => {
    setUnread(0);
    setItems((prev) => prev.map((row) => ({ ...row, readAt: row.readAt ?? new Date().toISOString() })));
    try {
      await notificationService.markAllRead();
    } catch {
      load();
    }
  };

  return (
    <div className="relative" ref={panelRef}>
      <button
        onClick={openPanel}
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        aria-expanded={open}
        title="Notifications"
        className="relative p-2.5 rounded-xl border border-dark-800 text-dark-400 hover:text-white hover:bg-dark-800 transition-all active:scale-95"
      >
        <Bell className="w-4 h-4" />
        {unread > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-brand-500 text-white text-[10px] font-bold flex items-center justify-center border-2 border-dark-950">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-[min(22rem,calc(100vw-2rem))] glass-panel bg-dark-950/95 rounded-2xl shadow-2xl z-50 overflow-hidden animate-fade-in">
          <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-dark-850">
            <p className="text-sm font-bold text-white">Notifications</p>
            {unread > 0 && (
              <button
                onClick={handleMarkAll}
                className="flex items-center gap-1.5 text-xs font-semibold text-dark-400 hover:text-white transition-colors"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Mark all read
              </button>
            )}
          </div>

          <div className="max-h-[22rem] overflow-y-auto">
            {loading && items.length === 0 && (
              <div className="flex items-center justify-center py-10 text-dark-500">
                <Loader2 className="w-5 h-5 animate-spin" />
              </div>
            )}

            {!loading && items.length === 0 && (
              <p className="px-4 py-10 text-sm text-dark-500 text-center">
                Nothing yet. Requests and confirmations show up here.
              </p>
            )}

            {items.map((notification) => (
              <button
                key={notification._id}
                onClick={() => handleClick(notification)}
                className={`w-full text-left px-4 py-3 border-b border-dark-850/60 last:border-0 transition-colors hover:bg-dark-900/60 ${
                  notification.readAt ? "" : "bg-brand-500/[0.06]"
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <span
                    className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${
                      notification.readAt
                        ? "bg-transparent"
                        : ACTIONABLE.has(notification.type)
                          ? "bg-amber-400"
                          : "bg-brand-400"
                    }`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-sm leading-snug ${
                        notification.readAt ? "text-dark-300" : "text-white font-semibold"
                      }`}
                    >
                      {notification.title}
                    </p>
                    {notification.body && (
                      <p className="text-xs text-dark-500 mt-1 leading-relaxed">
                        {notification.body}
                      </p>
                    )}
                  </div>
                  <span className="text-[11px] text-dark-600 font-medium shrink-0 tabular-nums">
                    {ago(notification.createdAt)}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default NotificationBell;
