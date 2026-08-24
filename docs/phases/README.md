# Phase plan — UniVerse

Three phase files track delivery of the UCS503P project proposal. Section references (§) point at
`projectProposal.pdf`.

| Phase | Window (indicative) | Scope |
|---|---|---|
| [Phase 1](PHASE-1.md) | Weeks 1–3, Aug 22 → Sep 12 | §9.1 initial deliverable, on staging, deployed by CI |
| [Phase 2](PHASE-2.md) | Weeks 4–6, Sep 12 → Oct 3 | §9.2 subsequent deliverables + the §6 measurement surface |
| [Phase 3](PHASE-3.md) | Weeks 7–9, Oct 3 → Oct 24 | §7 scalability readiness, §6.3 pilot, final report |

## Maintenance protocol

- Mark task status inline in the table: `☐` not started, `◐` in progress, `☑` done, `⊘` dropped
  (with a reason).
- Append one row to the phase's status log per merged task — date, task ID, note. That log is what
  the final report's timeline is built from.
- A task only closes when its acceptance criteria are demonstrably met, not when the code exists.
- Scope changes get an ADR in `docs/DECISIONS.md` and an edit to the phase file in the same commit,
  so the plan never silently drifts from the submitted proposal.

## Owners

| Initials | Name |
|---|---|
| SK | Sehajneet Kaur |
| RJ | Raynee Jindal |
| SS | Sahejbir Singh |
| SR | Shaurya Ranjan |

Reassign freely — the dependency column is the part that matters for ordering.
