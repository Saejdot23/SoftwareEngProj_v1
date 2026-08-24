import React, { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import {
  Mail,
  School,
  Save,
  AlertTriangle,
  CheckCircle2,
  Coins,
  GraduationCap,
  Users,
  BookOpen,
  Loader2,
  History,
  Star,
  Link2,
  ImageDown,
  Check,
  Share2,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import userService from "../services/user.service";
import PageShell from "../components/PageShell";
import SkillsEditor from "../components/SkillsEditor";
import { downloadShareCardPng } from "../utils/shareCard";

const YEAR_LABEL = {
  1: "1st Year",
  2: "2nd Year",
  3: "3rd Year",
  4: "4th Year",
  5: "5th Year / Other",
};

const TRANSACTION_LABEL = {
  SIGNUP_GRANT: "Welcome grant",
  TEACH_AWARD: "Taught a session",
  LEARN_COST: "Learned a session",
  UNIQUE_LEARNER_BONUS: "New-learner bonus",
};

const initials = (name) =>
  (name || "?")
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

const StatTile = ({ Icon, label, value }) => (
  <div className="glass-card rounded-2xl px-4 py-4">
    <div className="flex items-center gap-2 text-dark-500 mb-2">
      <Icon className="w-3.5 h-3.5" />
      <span className="text-[11px] font-bold uppercase tracking-wider">{label}</span>
    </div>
    <p className="text-2xl font-extrabold text-white leading-none">{value}</p>
  </div>
);

export const Profile = () => {
  const { user, reloadProfile } = useAuth();

  const [form, setForm] = useState({
    name: "",
    handle: "",
    university: "",
    branch: "",
    year: "",
    skillsOffered: [],
    skillsWanted: [],
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [ledger, setLedger] = useState([]);
  const [ledgerLoading, setLedgerLoading] = useState(true);

  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Seed the form from the loaded profile.
  useEffect(() => {
    if (!user) return;
    setForm({
      name: user.name ?? "",
      handle: user.handle ?? "",
      university: user.university ?? "",
      branch: user.branch ?? "",
      year: user.year ? String(user.year) : "",
      skillsOffered: user.skillsOffered ?? [],
      skillsWanted: user.skillsWanted ?? [],
    });
  }, [user]);

  useEffect(() => {
    userService
      .getPointsHistory({ limit: 20 })
      .then((data) => setLedger(data.transactions ?? []))
      .catch(() => setLedger([]))
      .finally(() => setLedgerLoading(false));
  }, [user?.pointsBalance]);

  const shareUrl = user?.handle
    ? `${window.location.origin}/p/${user.handle}`
    : user?.id
      ? `${window.location.origin}/p/${user.id}`
      : "";

  const handleSave = async (e) => {
    e.preventDefault();
    setError("");
    setNotice("");
    setSaving(true);

    try {
      await userService.updateMe({
        name: form.name.trim(),
        university: form.university.trim(),
        branch: form.branch.trim(),
        ...(form.year ? { year: Number(form.year) } : {}),
        // Only sent when actually changed — a handle change breaks links already
        // shared, so it should not ride along with an unrelated edit.
        ...(form.handle.trim() && form.handle.trim() !== (user?.handle ?? "")
          ? { handle: form.handle.trim().toLowerCase() }
          : {}),
        skillsOffered: form.skillsOffered,
        skillsWanted: form.skillsWanted,
      });
      setNotice("Profile saved.");
      await reloadProfile();
    } catch (err) {
      setError(
        err.response?.data?.message ||
          err.response?.data?.errors?.[0]?.message ||
          "Could not save your profile."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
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
      // Read the public summary rather than the signed-in profile, so the card
      // shows exactly what a stranger would see — including the rank, which is a
      // property of the board and not of this row.
      const data = await userService.getSummary(user.handle ?? user.id);
      await downloadShareCardPng(data.summary);
    } catch {
      setError("Could not build the image on this browser.");
    } finally {
      setExporting(false);
    }
  };

  const setField = (field) => (e) => setForm((prev) => ({ ...prev, [field]: e.target.value }));

  return (
    <PageShell
      title="Your profile"
      subtitle="What you can teach and what you want to learn. Skill Swap matches learners to teachers on these tags."
      maxWidth="max-w-5xl"
    >
      {/* Identity + stats */}
      <section className="glass-panel rounded-3xl p-6 sm:p-8 mb-8">
        <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5 mb-8">
          <div className="w-20 h-20 rounded-3xl bg-gradient-to-br from-brand-500 to-brand-700 flex items-center justify-center font-bold text-3xl text-white shadow-xl shadow-brand-500/15 border border-brand-400/25 shrink-0">
            {initials(user?.name)}
          </div>
          <div className="text-center sm:text-left min-w-0">
            <h2 className="text-2xl font-bold text-white">{user?.name || "Student"}</h2>
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-3 gap-y-1.5 mt-2 text-xs font-semibold text-dark-400">
              <span className="flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5" />
                {user?.email}
              </span>
              {user?.branch && (
                <span className="flex items-center gap-1.5">
                  <GraduationCap className="w-3.5 h-3.5" />
                  {user.branch}
                </span>
              )}
              {user?.university && (
                <span className="flex items-center gap-1.5">
                  <School className="w-3.5 h-3.5" />
                  {user.university}
                </span>
              )}
              {user?.year && <span>{YEAR_LABEL[user.year]}</span>}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <StatTile Icon={Coins} label="Points" value={user?.pointsBalance ?? 0} />
          <StatTile Icon={BookOpen} label="Taught" value={user?.sessionsTaught ?? 0} />
          <StatTile Icon={GraduationCap} label="Learned" value={user?.sessionsTaken ?? 0} />
          <StatTile Icon={Users} label="Unique mentees" value={user?.uniqueMenteeCount ?? 0} />
        </div>

        {/* Clarity, once anyone has rated them (P2-05). Hidden rather than shown as
            a zero — 0 is not on a 1–5 scale and would read as the worst score. */}
        {user?.clarityScore != null && (
          <p className="flex items-center gap-2 text-sm text-dark-400 mt-4">
            <Star className="w-4 h-4 text-amber-400" />
            <span>
              <strong className="text-white">{user.clarityScore}/5</strong> mean clarity from{" "}
              {user.clarityRatings} learner rating{user.clarityRatings === 1 ? "" : "s"}
            </span>
          </p>
        )}
      </section>

      {/* Shareable summary (P2-03) */}
      <section className="glass-panel rounded-3xl p-6 sm:p-8 mb-8">
        <div className="flex items-center gap-2 mb-1">
          <Share2 className="w-4 h-4 text-brand-400" />
          <h3 className="font-bold text-white">Share your mentoring record</h3>
        </div>
        <p className="text-sm text-dark-400 mb-5 leading-relaxed">
          A read-only page anyone can open — no login needed. It shows what you
          teach, how many students you have reached, your clarity score and your
          rank. It never shows your email or what you are learning.
        </p>

        <div className="flex items-center gap-2 mb-4 p-3 rounded-xl bg-dark-900/50 border border-dark-850 font-mono text-xs text-dark-400 overflow-x-auto">
          {shareUrl}
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <button
            onClick={handleCopy}
            className="btn-secondary flex items-center justify-center gap-2"
          >
            {copied ? (
              <Check className="w-4 h-4 text-emerald-400" />
            ) : (
              <Link2 className="w-4 h-4" />
            )}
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

          <Link
            to={`/p/${user?.handle ?? user?.id}`}
            className="btn-secondary flex items-center justify-center gap-2"
          >
            <Share2 className="w-4 h-4" />
            <span>Preview</span>
          </Link>
        </div>
      </section>

      {notice && (
        <div className="mb-6 p-4 bg-emerald-950/30 border border-emerald-800/40 rounded-2xl flex items-start gap-3 text-emerald-200 text-sm">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div className="mb-6 p-4 bg-red-950/40 border border-red-800/50 rounded-2xl flex items-start gap-3 text-red-200 text-sm">
          <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Editable details */}
      <form onSubmit={handleSave} className="glass-panel rounded-3xl p-6 sm:p-8 mb-8 space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div>
            <label className="form-label" htmlFor="profile-name">
              Full name
            </label>
            <input
              id="profile-name"
              type="text"
              className="form-input"
              value={form.name}
              onChange={setField("name")}
              maxLength={80}
            />
          </div>

          <div>
            <label className="form-label" htmlFor="profile-branch">
              Branch
            </label>
            <input
              id="profile-branch"
              type="text"
              className="form-input"
              placeholder="Computer Science"
              value={form.branch}
              onChange={setField("branch")}
              maxLength={120}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div>
            <label className="form-label" htmlFor="profile-university">
              University
            </label>
            <input
              id="profile-university"
              type="text"
              className="form-input"
              value={form.university}
              onChange={setField("university")}
              maxLength={120}
            />
          </div>

          <div>
            <label className="form-label" htmlFor="profile-year">
              Academic year
            </label>
            <select
              id="profile-year"
              className="form-input appearance-none"
              value={form.year}
              onChange={setField("year")}
            >
              <option value="" className="bg-dark-900">
                Not specified
              </option>
              {Object.entries(YEAR_LABEL).map(([value, label]) => (
                <option key={value} value={value} className="bg-dark-900">
                  {label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="form-label" htmlFor="profile-handle">
            Share address
          </label>
          <div className="flex items-center gap-2">
            <span className="text-sm text-dark-500 font-mono shrink-0">/p/</span>
            <input
              id="profile-handle"
              type="text"
              className="form-input font-mono"
              placeholder="your-name"
              value={form.handle}
              onChange={(e) => setForm((prev) => ({ ...prev, handle: e.target.value }))}
              maxLength={30}
            />
          </div>
          <p className="text-xs text-dark-500 mt-2">
            3–30 characters: lowercase letters, numbers and hyphens.{" "}
            <strong className="text-dark-400">
              Changing this breaks any link you have already shared
            </strong>{" "}
            — the old address is not kept.
          </p>
        </div>

        <div className="h-[1px] bg-dark-850" />

        <SkillsEditor
          label="I can teach"
          hint="These appear on your profile and are what learners search for."
          value={form.skillsOffered}
          onChange={(skillsOffered) => setForm((prev) => ({ ...prev, skillsOffered }))}
          placeholder="python, guitar, circuit design…"
        />

        <SkillsEditor
          label="I want to learn"
          hint="Used to recommend listings to you on the Skill Swap page."
          value={form.skillsWanted}
          onChange={(skillsWanted) => setForm((prev) => ({ ...prev, skillsWanted }))}
          placeholder="public speaking, machine learning…"
        />

        <button
          type="submit"
          disabled={saving}
          className="btn-primary w-full sm:w-auto flex items-center justify-center gap-2"
        >
          {saving ? (
            <Loader2 className="w-5 h-5 animate-spin" />
          ) : (
            <>
              <Save className="w-4 h-4" />
              <span>Save profile</span>
            </>
          )}
        </button>
      </form>

      {/* Points ledger — §5.1 requires transactions be auditable, so they're visible. */}
      <section className="glass-panel rounded-3xl p-6 sm:p-8">
        <div className="flex items-center gap-2 mb-1">
          <History className="w-4 h-4 text-brand-400" />
          <h3 className="font-bold text-white">Points history</h3>
        </div>
        <p className="text-sm text-dark-400 mb-6">
          Every movement is recorded and cannot be edited afterwards.
        </p>

        {ledgerLoading && (
          <div className="flex items-center justify-center py-10 text-dark-500">
            <Loader2 className="w-5 h-5 animate-spin" />
          </div>
        )}

        {!ledgerLoading && ledger.length === 0 && (
          <p className="text-sm text-dark-500 py-6 text-center">No transactions yet.</p>
        )}

        {ledger.length > 0 && (
          <div className="overflow-x-auto -mx-2">
            <table className="w-full min-w-[420px] text-sm">
              <thead>
                <tr className="text-left text-[11px] font-bold uppercase tracking-wider text-dark-500">
                  <th className="px-2 pb-3">What</th>
                  <th className="px-2 pb-3">When</th>
                  <th className="px-2 pb-3 text-right">Change</th>
                  <th className="px-2 pb-3 text-right">Balance</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((row) => (
                  <tr key={row._id} className="border-t border-dark-850">
                    <td className="px-2 py-3">
                      <p className="font-semibold text-dark-200">
                        {TRANSACTION_LABEL[row.type] ?? row.type}
                      </p>
                      {row.sessionId?.skill && (
                        <p className="text-xs text-dark-500 mt-0.5">{row.sessionId.skill}</p>
                      )}
                    </td>
                    <td className="px-2 py-3 text-dark-500 text-xs whitespace-nowrap">
                      {new Date(row.createdAt).toLocaleDateString([], {
                        day: "numeric",
                        month: "short",
                      })}
                    </td>
                    <td
                      className={`px-2 py-3 text-right font-bold tabular-nums ${
                        row.amount >= 0 ? "text-emerald-400" : "text-dark-300"
                      }`}
                    >
                      {row.amount >= 0 ? `+${row.amount}` : row.amount}
                    </td>
                    <td className="px-2 py-3 text-right font-semibold text-dark-400 tabular-nums">
                      {row.balanceAfter}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </PageShell>
  );
};

export default Profile;
