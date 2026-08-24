import React from "react";
import { Hash, LogOut, Repeat2, CalendarCheck, Coins } from "lucide-react";
import { Link } from "react-router-dom";

const getUserInitials = (name) => {
  if (!name) return "?";
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
};

const SHORTCUTS = [
  { to: "/skills", label: "Skill Swap", Icon: Repeat2 },
  { to: "/sessions", label: "Sessions", Icon: CalendarCheck },
];

export const ChannelSidebar = React.memo(({
  channels,
  activeChannelId,
  user,
  onSelectChannel,
  onLogout
}) => {
  return (
    <aside className="w-80 border-r border-dark-800 bg-dark-950 flex flex-col shrink-0">
      {/* Brand header */}
      <div className="h-16 px-6 border-b border-dark-800 flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg bg-brand-600 flex items-center justify-center font-extrabold text-white">
          U
        </div>
        <span className="font-extrabold text-lg tracking-tight bg-gradient-to-r from-white to-dark-300 bg-clip-text text-transparent">
          UniVerse
        </span>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-6 space-y-7">
        {/* Skill Swap shortcuts */}
        <div>
          <div className="flex items-center justify-between text-dark-500 px-2 mb-3">
            <span className="text-xs font-bold uppercase tracking-wider">SKILL SWAP</span>
          </div>
          <nav className="space-y-1">
            {SHORTCUTS.map(({ to, label, Icon }) => (
              <Link
                key={to}
                to={to}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left font-medium text-sm text-dark-400 hover:bg-dark-900/60 hover:text-dark-100 transition-all duration-150"
              >
                <Icon className="w-4 h-4 shrink-0 text-dark-500" />
                <span className="truncate">{label}</span>
              </Link>
            ))}
          </nav>
        </div>

        {/* Channel navigation list */}
        <div>
          <div className="flex items-center justify-between text-dark-500 px-2 mb-3">
            <span className="text-xs font-bold uppercase tracking-wider">CAMPUS CHANNELS</span>
          </div>
          <nav className="space-y-1">
            {channels.map((ch) => {
              const isActive = ch._id === activeChannelId;
              return (
                <button
                  key={ch._id}
                  onClick={() => onSelectChannel(ch._id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left font-medium text-sm transition-all duration-150 ${
                    isActive
                      ? "bg-brand-600 text-white shadow-lg shadow-brand-500/10"
                      : "text-dark-400 hover:bg-dark-900/60 hover:text-dark-100"
                  }`}
                >
                  <Hash className={`w-4 h-4 shrink-0 ${isActive ? "text-white" : "text-dark-500"}`} />
                  <span className="truncate">{ch.name}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </div>

      {/* User panel */}
      <div className="p-4 border-t border-dark-800 bg-dark-900/40 flex items-center justify-between">
        <Link
          to="/profile"
          className="flex items-center gap-3 group text-left cursor-pointer overflow-hidden max-w-[70%]"
        >
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 flex items-center justify-center font-bold text-white shadow-md shadow-brand-500/10 shrink-0">
            {getUserInitials(user?.name)}
          </div>
          <div className="truncate">
            <p className="text-sm font-semibold text-white group-hover:text-brand-300 transition-colors">
              {user?.name || "Student"}
            </p>
            <p className="text-xs text-dark-500 truncate flex items-center gap-1.5">
              <Coins className="w-3 h-3 shrink-0" />
              {user?.pointsBalance ?? 0} points
              {user?.branch ? ` · ${user.branch}` : ""}
            </p>
          </div>
        </Link>

        <button
          onClick={onLogout}
          title="Log Out"
          className="p-2.5 rounded-xl border border-dark-800 text-dark-400 hover:text-red-400 hover:bg-red-950/20 hover:border-red-900/30 transition-all active:scale-95"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </aside>
  );
});

ChannelSidebar.displayName = "ChannelSidebar";
export default ChannelSidebar;
