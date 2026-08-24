import React, { useState, useEffect, useCallback } from "react";
import {
  Loader2,
  AlertTriangle,
  Target,
  ShieldCheck,
  ShieldAlert,
  Users,
  Star,
  Package,
  Coins,
  Repeat,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import adminService from "../services/admin.service";
import PageShell from "../components/PageShell";

/**
 * Admin surfaces: the §6 metrics (P2-04) and the points audit (P2-08).
 *
 * Reads only. The ledger is append-only at the model layer, so there is nothing to
 * expose here that could edit it — a balance is corrected by appending a
 * compensating movement, never by rewriting history.
 */

/** A unit fraction as a percentage, or an em dash when it was not measurable. */
const pct = (value) => (value === null || value === undefined ? "—" : `${Math.round(value * 100)}%`);
const num = (value) => (value === null || value === undefined ? "—" : value);

const Tile = ({ Icon, label, value, sub, tone = "default" }) => (
  <div className="glass-card rounded-2xl px-4 py-4">
    <div className="flex items-center gap-2 text-dark-500 mb-2">
      <Icon className="w-3.5 h-3.5" />
      <span className="text-[11px] font-bold uppercase tracking-wider">{label}</span>
    </div>
    <p
      className={`text-2xl font-extrabold leading-none ${
        tone === "good" ? "text-emerald-300" : tone === "bad" ? "text-amber-300" : "text-white"
      }`}
    >
      {value}
    </p>
    {sub && <p className="text-xs text-dark-500 mt-2 leading-snug">{sub}</p>}
  </div>
);

const Section = ({ title, note, children }) => (
  <section className="glass-panel rounded-3xl p-6 sm:p-7 mb-6">
    <h2 className="font-bold text-white">{title}</h2>
    {note && <p className="text-sm text-dark-400 mt-1.5 mb-5 leading-relaxed">{note}</p>}
    {children}
  </section>
);

const Check = ({ label, check }) => (
  <div className="flex items-start gap-2.5 py-2">
    {check?.pass ? (
      <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
    ) : (
      <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
    )}
    <div className="min-w-0">
      <p className={`text-sm font-semibold ${check?.pass ? "text-dark-200" : "text-red-200"}`}>
        {label}
      </p>
      {!check?.pass && (
        <p className="text-xs text-red-300/80 mt-0.5">
          {check?.offenderCount ?? check?.total ?? 0} affected
        </p>
      )}
    </div>
  </div>
);

export const Admin = () => {
  const { user } = useAuth();

  const [metrics, setMetrics] = useState(null);
  const [audit, setAudit] = useState(null);
  const [range, setRange] = useState({ from: "", to: "" });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [metricsData, auditData] = await Promise.all([
        adminService.getMetrics({ from: range.from || undefined, to: range.to || undefined }),
        adminService.getAudit({ limit: 25 }),
      ]);
      setMetrics(metricsData);
      setAudit(auditData);
    } catch (err) {
      setError(err.response?.data?.message || "Could not load the admin data.");
    } finally {
      setLoading(false);
    }
  }, [range.from, range.to]);

  useEffect(() => {
    if (user?.role === "ADMIN") load();
    else setLoading(false);
  }, [load, user?.role]);

  if (user && user.role !== "ADMIN") {
    return (
      <PageShell title="Admin" maxWidth="max-w-3xl">
        <div className="glass-panel rounded-3xl p-8 text-center">
          <ShieldAlert className="w-8 h-8 text-dark-600 mx-auto mb-4" />
          <p className="font-semibold text-dark-200">This page is for administrators.</p>
          <p className="text-sm text-dark-500 mt-2">
            The metrics and audit endpoints read across every student's activity, so
            they are not a student-facing surface.
          </p>
        </div>
      </PageShell>
    );
  }

  const primary = metrics?.primary;
  const secondary = metrics?.secondary;

  return (
    <PageShell
      title="Metrics and audit"
      subtitle="The measurement surface §6 is graded on. Every figure reads a timestamp stamped by a state transition — the formulas are in docs/METRICS.md."
      maxWidth="max-w-5xl"
    >
      {/* Window */}
      <div className="flex flex-wrap items-end gap-3 mb-6">
        <div>
          <label className="form-label" htmlFor="metrics-from">
            From
          </label>
          <input
            id="metrics-from"
            type="date"
            className="form-input"
            value={range.from}
            onChange={(e) => setRange((prev) => ({ ...prev, from: e.target.value }))}
          />
        </div>
        <div>
          <label className="form-label" htmlFor="metrics-to">
            To
          </label>
          <input
            id="metrics-to"
            type="date"
            className="form-input"
            value={range.to}
            onChange={(e) => setRange((prev) => ({ ...prev, to: e.target.value }))}
          />
        </div>
        {(range.from || range.to) && (
          <button onClick={() => setRange({ from: "", to: "" })} className="btn-secondary">
            All time
          </button>
        )}
      </div>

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

      {!loading && metrics && (
        <>
          <Section
            title="Primary metric — session completion rate (§6.1)"
            note="Completed ÷ requested, over sessions requested in the window. Cohort-based on purpose: counting completions stamped inside the window against requests made inside it can exceed 100%."
          >
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <Tile
                Icon={Target}
                label="Completion rate"
                value={pct(primary.completionRate)}
                sub={`Target ${pct(primary.target)}`}
                tone={
                  primary.meetsTarget === null ? "default" : primary.meetsTarget ? "good" : "bad"
                }
              />
              <Tile Icon={Target} label="Requested" value={primary.requested} />
              <Tile Icon={Target} label="Completed" value={primary.completed} />
              <Tile
                Icon={AlertTriangle}
                label="Half confirmed"
                value={primary.funnel.halfConfirmed}
                sub="Taught, waiting on one click"
                tone={primary.funnel.halfConfirmed > 0 ? "bad" : "default"}
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mt-4 text-sm">
              {[
                ["Accepted", primary.funnel.accepted],
                ["Declined", primary.funnel.declined],
                ["Cancelled", primary.funnel.cancelled],
                ["Expired", primary.funnel.expired],
                ["Still open", primary.funnel.stillOpen],
                ["Median h to accept", num(primary.latency.medianHoursToAccept)],
              ].map(([label, value]) => (
                <div key={label} className="rounded-xl bg-dark-900/40 border border-dark-850 px-3 py-2.5">
                  <p className="text-[11px] text-dark-500 font-semibold">{label}</p>
                  <p className="text-base font-bold text-dark-200 tabular-nums">{value}</p>
                </div>
              ))}
            </div>

            {primary.funnel.halfConfirmed > 0 && (
              <p className="text-xs text-amber-300/80 mt-4 leading-relaxed">
                {primary.funnel.halfConfirmed} session
                {primary.funnel.halfConfirmed === 1 ? " was" : "s were"} taught but never
                settled, because only one party confirmed. Those are completions the
                rate has lost, not sessions that failed.
              </p>
            )}
          </Section>

          <Section title="Secondary metrics (§6.2)">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <Tile
                Icon={Users}
                label="Unique mentee reach"
                value={num(secondary.uniqueMenteeReach.uniqueMenteeReach)}
                sub={`Mean distinct learners across ${secondary.uniqueMenteeReach.activeMentors} active mentor${
                  secondary.uniqueMenteeReach.activeMentors === 1 ? "" : "s"
                }`}
              />
              <Tile
                Icon={Users}
                label="Branch reach"
                value={num(secondary.uniqueMenteeReach.meanBranchReach)}
                sub="Mean distinct branches per mentor"
              />
              <Tile
                Icon={Package}
                label="Item resolution"
                value={pct(secondary.channelActivity.overallResolutionRate)}
                sub={`${secondary.channelActivity.resolved} of ${secondary.channelActivity.posted} posts`}
              />
              <Tile
                Icon={Star}
                label="Clarity"
                value={
                  secondary.clarity.clarityScore === null
                    ? "—"
                    : `${secondary.clarity.clarityScore}/5`
                }
                sub={`${secondary.clarity.responseCount} response${
                  secondary.clarity.responseCount === 1 ? "" : "s"
                } · ${pct(secondary.clarity.responseRate)} of completions`}
              />
            </div>

            <div className="overflow-x-auto mt-5 -mx-1">
              <table className="w-full min-w-[420px] text-sm">
                <thead>
                  <tr className="text-left text-[11px] font-bold uppercase tracking-wider text-dark-500">
                    <th className="px-2 pb-3">Item type</th>
                    <th className="px-2 pb-3 text-right">Posted</th>
                    <th className="px-2 pb-3 text-right">Resolved</th>
                    <th className="px-2 pb-3 text-right">Rate</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(secondary.channelActivity.byKind).map(([kind, row]) => (
                    <tr key={kind} className="border-t border-dark-850">
                      <td className="px-2 py-2.5 font-semibold text-dark-200">{kind}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums text-dark-400">
                        {row.posted}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums text-dark-400">
                        {row.resolved}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums font-bold text-dark-200">
                        {pct(row.resolutionRate)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <p className="text-xs text-dark-500 mt-5 leading-relaxed">
              <strong className="text-dark-300">Uptime is not here.</strong>{" "}
              {secondary.uptime.reason} Owned by {secondary.uptime.owner}.
            </p>
          </Section>

          <Section
            title="Points economy"
            note="Summed from the immutable ledger. The economy inflates by design (ADR-003) — this is where that gets quantified rather than assumed."
          >
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <Tile Icon={Coins} label="Minted" value={metrics.economy.minted} />
              <Tile Icon={Coins} label="Burned" value={metrics.economy.burned} />
              <Tile Icon={Coins} label="Net" value={metrics.economy.net} />
              <Tile Icon={Coins} label="Ledger rows" value={metrics.economy.ledgerRows} />
            </div>
          </Section>

          <Section
            title="Integrity"
            note="Operational assertions, not §6 metrics. A failing check is a real defect."
          >
            <Check label="Every balance reconciles with its ledger rows" check={metrics.integrity.ledgerReconciles} />
            <Check label="No settled session is missing its ledger rows" check={metrics.integrity.orphanSettlements} />
            <Check label="No mentor is past the bonus cap" check={metrics.integrity.bonusCapRespected} />
            <Check label="No balance is negative" check={metrics.integrity.negativeBalances} />
          </Section>
        </>
      )}

      {!loading && audit && (
        <Section
          title="Points-gaming audit (P2-08)"
          note={audit.guards.note}
        >
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
            <Tile Icon={Coins} label="Teach award" value={audit.guards.teachAward} />
            <Tile Icon={Coins} label="Learn cost" value={audit.guards.learnCost} />
            <Tile Icon={Repeat} label="Repeat decay" value={audit.guards.repeatPairDecay} />
            <Tile
              Icon={Repeat}
              label="Pair limit"
              value={`${audit.guards.pairSessionMaxPerWindow} / ${audit.guards.pairSessionWindowDays}d`}
            />
          </div>

          <h3 className="text-sm font-bold text-dark-200 mb-1">
            Reciprocal pairs
            {audit.reciprocalPairs.flaggedCount > 0 && (
              <span className="ml-2 text-xs font-bold text-amber-300">
                {audit.reciprocalPairs.flaggedCount} flagged
              </span>
            )}
          </h3>
          <p className="text-xs text-dark-500 mb-4 leading-relaxed">
            Surfaced, not blocked. A genuine mentorship is lopsided — one person
            mostly teaches — so an evenly alternating pair is worth a look. The
            decay already removes most of the incentive.
          </p>

          {audit.reciprocalPairs.pairs.length === 0 ? (
            <p className="text-sm text-dark-500 py-3">No pairs above the threshold.</p>
          ) : (
            <div className="overflow-x-auto -mx-1">
              <table className="w-full min-w-[480px] text-sm">
                <thead>
                  <tr className="text-left text-[11px] font-bold uppercase tracking-wider text-dark-500">
                    <th className="px-2 pb-3">Pair</th>
                    <th className="px-2 pb-3 text-right">Sessions</th>
                    <th className="px-2 pb-3 text-right">Split</th>
                    <th className="px-2 pb-3 text-right">Reciprocity</th>
                  </tr>
                </thead>
                <tbody>
                  {audit.reciprocalPairs.pairs.map((pair, index) => (
                    <tr
                      key={`${pair.users[0]?.id}-${pair.users[1]?.id}-${index}`}
                      className={`border-t border-dark-850 ${pair.flagged ? "bg-amber-500/[0.04]" : ""}`}
                    >
                      <td className="px-2 py-2.5 font-semibold text-dark-200">
                        {pair.users.map((u) => u?.name ?? "unknown").join(" ↔ ")}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums text-dark-400">
                        {pair.sessionCount}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums text-dark-400">
                        {pair.teachCountByLow} / {pair.teachCountByHigh}
                      </td>
                      <td
                        className={`px-2 py-2.5 text-right tabular-nums font-bold ${
                          pair.flagged ? "text-amber-300" : "text-dark-400"
                        }`}
                      >
                        {pair.reciprocity}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h3 className="text-sm font-bold text-dark-200 mt-8 mb-1">Recent ledger movements</h3>
          <p className="text-xs text-dark-500 mb-4">
            Append-only. {audit.ledger.totalTransactions} row
            {audit.ledger.totalTransactions === 1 ? "" : "s"} in total.
          </p>

          <div className="overflow-x-auto -mx-1">
            <table className="w-full min-w-[520px] text-sm">
              <thead>
                <tr className="text-left text-[11px] font-bold uppercase tracking-wider text-dark-500">
                  <th className="px-2 pb-3">Student</th>
                  <th className="px-2 pb-3">Type</th>
                  <th className="px-2 pb-3">Session</th>
                  <th className="px-2 pb-3 text-right">Amount</th>
                  <th className="px-2 pb-3 text-right">Balance</th>
                </tr>
              </thead>
              <tbody>
                {audit.ledger.transactions.map((row) => (
                  <tr key={row._id} className="border-t border-dark-850">
                    <td className="px-2 py-2.5 text-dark-300 truncate max-w-[10rem]">
                      {row.userId?.name ?? "—"}
                    </td>
                    <td className="px-2 py-2.5 text-dark-400 text-xs font-semibold">{row.type}</td>
                    <td className="px-2 py-2.5 text-dark-500 text-xs truncate max-w-[12rem]">
                      {row.sessionId?.skill ?? "—"}
                      {row.sessionId?.pairSessionIndex > 1 && (
                        <span className="text-amber-400/70"> (#{row.sessionId.pairSessionIndex})</span>
                      )}
                    </td>
                    <td
                      className={`px-2 py-2.5 text-right font-bold tabular-nums ${
                        row.amount >= 0 ? "text-emerald-400" : "text-dark-300"
                      }`}
                    >
                      {row.amount >= 0 ? `+${row.amount}` : row.amount}
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-dark-400">
                      {row.balanceAfter}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
    </PageShell>
  );
};

export default Admin;
