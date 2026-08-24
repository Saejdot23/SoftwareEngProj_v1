import React from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import {
  Hash,
  Repeat2,
  CalendarCheck,
  Trophy,
  User as UserIcon,
  LogOut,
  Coins,
  ShieldCheck,
} from "lucide-react";
import NotificationBell from "./NotificationBell";

const NAV = [
  { to: "/", label: "Channels", Icon: Hash },
  { to: "/skills", label: "Skill Swap", Icon: Repeat2 },
  { to: "/sessions", label: "Sessions", Icon: CalendarCheck },
  { to: "/leaderboard", label: "Leaderboard", Icon: Trophy },
  { to: "/profile", label: "Profile", Icon: UserIcon },
];

/**
 * Scrolling page frame with the top-level nav.
 *
 * `body` is `overflow: hidden` for the chat layout, so any page that scrolls has
 * to own its own scroll container.
 */
export const PageShell = ({ title, subtitle, actions, children, maxWidth = "max-w-6xl" }) => {
  const { user, logout } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  return (
    <div className="h-screen overflow-y-auto bg-dark-950">
      <header className="sticky top-0 z-20 glass-panel bg-dark-950/85 border-b border-dark-800">
        <div className={`${maxWidth} mx-auto px-4 sm:px-6`}>
          <div className="h-16 flex items-center justify-between gap-4">
            <Link to="/" className="flex items-center gap-3 shrink-0">
              <div className="w-8 h-8 rounded-lg bg-brand-600 flex items-center justify-center font-extrabold text-white">
                U
              </div>
              <span className="font-extrabold text-lg tracking-tight bg-gradient-to-r from-white to-dark-300 bg-clip-text text-transparent hidden sm:inline">
                UniVerse
              </span>
            </Link>

            <nav className="flex items-center gap-1 overflow-x-auto">
              {NAV.map(({ to, label, Icon }) => {
                const isActive = to === "/" ? pathname === "/" : pathname.startsWith(to);
                return (
                  <Link
                    key={to}
                    to={to}
                    className={`flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-semibold transition-all shrink-0 ${
                      isActive
                        ? "bg-brand-600 text-white"
                        : "text-dark-400 hover:bg-dark-900/60 hover:text-dark-100"
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span className="hidden md:inline">{label}</span>
                  </Link>
                );
              })}

              {/* Only admins have anything to see behind this. */}
              {user?.role === "ADMIN" && (
                <Link
                  to="/admin"
                  title="Metrics and audit"
                  className={`flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-semibold transition-all shrink-0 ${
                    pathname.startsWith("/admin")
                      ? "bg-brand-600 text-white"
                      : "text-dark-400 hover:bg-dark-900/60 hover:text-dark-100"
                  }`}
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span className="hidden md:inline">Admin</span>
                </Link>
              )}
            </nav>

            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              <span
                className="hidden sm:flex items-center gap-1.5 px-3 py-2 rounded-xl bg-brand-500/10 border border-brand-500/25 text-brand-300 text-sm font-bold"
                title="Your points balance"
              >
                <Coins className="w-4 h-4" />
                {user?.pointsBalance ?? 0}
              </span>

              {/* P2-07. In the shell rather than on one page, because the point is
                  to be seen without going looking for it. */}
              <NotificationBell />

              <button
                onClick={handleLogout}
                title="Log out"
                aria-label="Log out"
                className="p-2.5 rounded-xl border border-dark-800 text-dark-400 hover:text-red-400 hover:bg-red-950/20 hover:border-red-900/30 transition-all active:scale-95"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className={`${maxWidth} mx-auto px-4 sm:px-6 py-8 animate-fade-in`}>
        {(title || actions) && (
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
            <div>
              {title && (
                <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                  {title}
                </h1>
              )}
              {subtitle && <p className="text-sm text-dark-400 mt-2 max-w-2xl">{subtitle}</p>}
            </div>
            {actions && <div className="flex gap-3 shrink-0">{actions}</div>}
          </div>
        )}

        {children}
      </main>
    </div>
  );
};

export default PageShell;
