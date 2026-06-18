# Workspace Nav, Checklist Selection & Full UI Polish — Design

**Date:** 2026-06-18
**Status:** Draft for review
**Scope:** Frontend (React/TS) + targeted backend (FastAPI) change for check gating.

## Problem

Three requests from the product owner:

1. **Workspace side panel** — "Document Repository" currently sits 2nd in the
   single `WORKSPACE` nav group. It should move to the **bottom** under its own
   header/category.
2. **"Checks to Run" modal** — today the AI-automatable checks are
   **pre-selected** and the selection only filters the report. The owner wants:
   everything **unselected by default**, a **search bar** and **category
   filter**, and only the **selected** checks to actually run / appear — across
   single or multiple categories.
3. **Full app UI pass** — raise visual polish and consistency across the main
   screens using the existing design language.

## Current State (verified)

- **Nav:** `Client/src/components/ParcelWorkspaceLayout.tsx` renders a flat
  `WORKSPACE_ITEMS` array (lines 41–54) under one "Workspace" header. IDs map
  1:1 to `LegalDashboard`'s `activeTab`; the layout is pure chrome.
- **Checklist:** `ChecklistModal` at `Client/src/pages/LegalDashboard.tsx:3360`
  defaults `selectedChecks` to `AUTOMATED_CHECK_IDS`, has a "Select all / Clear
  all" toggle, sticky category headers, and AI/Manual badges. No search/filter.
  Check data: `Client/src/lib/landwise-checks.ts` (`LANDWISE_CHECKS`,
  `CHECK_CATEGORIES`, `AUTOMATED_CHECK_IDS`, `ALL_CHECK_IDS`, plus
  `getSelectedChecks`/`setSelectedChecks` localStorage helpers, per-parcel key).
- **Selection plumbing:** On approve, `onApprove(ids)` →
  `persistSelectedChecks(parcelId, ids)` (localStorage only) →
  `runStreamingAnalyze(parcelId, limit)`. **The selected ids are NOT sent to the
  backend.** They are read back by `getSelectedChecks` (LegalDashboard.tsx:1644)
  purely to filter the report/checklist display.
- **Backend pipeline:** `POST /parcels/{id}/analyze` → `handle_validate` runs a
  fixed, **interdependent** stage chain:
  `ec_extraction → matching → sale_deed_extraction → hierarchy → validation`
  (`Server/api/validate/handler.py`). Risk Score and Legal Opinion are computed
  as **separable post-stages** (risk_score_engine / opinion drafting), not part
  of this chain.
- **Design system:** `Client/src/index.css` already defines a mature language —
  navy primary `#1A367E → #3B82F6`, Inter + Plus Jakarta Sans, `--radius:14px`,
  glass cards, `hover-lift`, `shine-sweep`, `text-gradient-primary`, a large
  animation library, and `prefers-reduced-motion` support.

## Approach

### Phase 1 — Workspace side panel

Replace the flat `WORKSPACE_ITEMS` list with a declarative `NAV_GROUPS`
structure so headers and ordering are data-driven:

```ts
const NAV_GROUPS = [
  { header: "Workspace", items: [overview, documents, timeline,
                                  ownership-audit, risks, opinion] },
  { header: "Documents", items: [pdf-vault /* Document Repository */] },
];
```

- "Document Repository" (`pdf-vault`) is removed from the main group and placed
  in a new **DOCUMENTS** group at the bottom, separated by a thin divider.
- Rendering loops over groups; the existing per-item button markup, active
  styling, icons, and `setActiveTab` wiring are unchanged.
- No parent (`LegalDashboard`) changes — IDs and props are untouched.

### Phase 2 — "Checks to Run" modal + selected-only run

**Frontend (`ChecklistModal`, landwise-checks.ts):**

1. **Default unselected:** open with `selectedChecks = []`. Reset to `[]` on
   each open (replaces the `AUTOMATED_CHECK_IDS` pre-fill).
2. **Search bar:** a text input filtering visible items by `label` (and category
   name), case-insensitive, live. Clear-button affordance.
3. **Category filter:** a horizontal chip row — `All` + one chip per
   `CHECK_CATEGORIES` entry. Selecting a chip narrows the visible list;
   combines (AND) with the search term. `All` is the default.
4. **Per-category select-all:** the sticky category header gets a toggle that
   selects/deselects all **currently-visible** items in that category (useful
   now that nothing is pre-selected). Header count reflects selected/visible.
5. **Empty + zero states:** "no matches" message when search/filter yields
   nothing; a "0 selected — pick the checks to run" hint; **Approve button
   disabled while 0 selected**.
6. Keep AI/Manual badges, running `n/total selected` counter, gradient header.

**Selected-only run (the honest gating model):**

The owner asked for true backend gating, not just report filtering. The pipeline
architecture constrains what is possible:

- **Separable → genuinely gated (skipped when unticked):**
  - `risk_score` → skip Risk Score computation.
  - `legal_opinion` → skip Legal Opinion drafting.
  - `supporting_docs` → skip the SupportingVerifier pass.
  (These are discrete post/side stages with no downstream dependents.)
- **Core chain → always runs, surface-filtered:** `ec_extraction`, `matching`,
  `sale_deed_extraction`, `hierarchy`, `validation` are an interdependent
  foundation — `validation` requires `matching` requires `ec_extraction`. They
  cannot be per-check skipped without breaking the analysis. The individual
  checks derived from them (ownership_chain, mortgage, lis_pendens, gap,
  sequence, deed_validation, …) are **excluded from the report, the Checklist
  tab, and the Score-Factor breakdown** when unticked, and excluded from all
  counts — so the *deliverable* contains only selected entities.

**Plumbing changes to make gating real:**

- Send selected ids to the backend: extend `analyzeParcelStream` /
  `POST /parcels/{id}/analyze` with a `selected_checks: string[]` body (optional;
  omitted = current behavior for backward compatibility).
- Persist selected ids on the parcel server-side (so report generation and the
  separable-stage gates read the same source of truth instead of localStorage
  only). Keep the localStorage cache for instant UI.
- `handle_validate` receives the selected ids and **skips the separable stages**
  (risk/opinion/supporting) when their check id is absent. The core chain is
  unconditional.
- Report / Checklist-tab / Score-Factor rendering filters to selected ids
  (extends the existing `getSelectedChecks` filtering to all three surfaces).

**Backward compatibility:** if `selected_checks` is omitted/empty on an API call
that isn't from the new modal, fall back to running everything (today's
behavior) so existing callers and re-runs don't silently produce empty reports.

### Phase 3 — Full app UI pass

Apply the **existing** design language consistently; no new theme, no new deps.
Each screen is a discrete, independently-verifiable task:

1. **Parcel Overview** — risk/documents/chain stat cards, AI Title Health card,
   Workflow Phase rail, Score-Factor row.
2. **Project Command Center** — stat cards + project list cards.
3. **Login / Landing**.
4. **Workspace tab shells** — Document Analysis, Timeline, Ownership Audit, Risk
   Score, Legal Opinion (headers, spacing, empty/loading states).

**Polish rules (consistency checklist applied to each screen):**

- Card surfaces: unified radius (`--radius`/`rounded-2xl`), border
  (`border-slate-200`/`100`), and shadow tier; `hover-lift` on interactive
  cards only.
- Section headers: consistent size/weight/tracking; gradient accent reserved
  for primary titles.
- Stats: `tabular-nums` everywhere a number can change.
- Empty + loading states: every data region has a defined skeleton/empty state
  (reuse `animate-skeleton`).
- Motion: entrance animations via existing utilities; respect
  `prefers-reduced-motion` (already global).
- No behavioral changes beyond Phases 1–2.

## Components / Boundaries

| Unit | Responsibility | Depends on |
|------|----------------|------------|
| `ParcelWorkspaceLayout` | Sidebar chrome, grouped nav | `NAV_GROUPS` data |
| `landwise-checks.ts` | Check catalog + selection helpers + stage map | localStorage |
| `ChecklistModal` | Select checks (search/filter/default-empty) | landwise-checks |
| `LegalDashboard` (analyze) | Send selected ids, run stream, filter report | landwise-api |
| `landwise/router.analyze` + `handle_validate` | Accept ids, gate separable stages | check→stage map |

A new **check → stage** map (which check ids correspond to the separable,
gateable stages) lives in `landwise-checks.ts` (frontend) and a mirror in the
backend (e.g. `Server/services/checklist_service.py`) so both sides agree on
what "selected" gates.

## Data Flow (Phase 2)

```
Modal (ids) ──onApprove──▶ persist localStorage + POST analyze {selected_checks}
                                        │
                                        ▼
                         parcel.selected_checks (server)
                                        │
              ┌─────────────────────────┴───────────────────────┐
              ▼                                                   ▼
   core chain (always runs)                    separable stages gated by ids:
   ec→match→deed→hierarchy→validation          risk_score / legal_opinion / supporting
                                        │
                                        ▼
              report / checklist tab / score-factor  ── filtered to selected ids
```

## Error Handling

- Approve disabled at 0 selected — cannot start an empty run.
- Missing `selected_checks` on the API → run-all fallback (no empty reports).
- Skipped separable stage → report notes "not selected" rather than "failed",
  so a skip is never mistaken for an error.
- Search/filter producing 0 visible items → explicit empty state, not a blank
  panel.

## Testing

- **landwise-checks:** unit-test the search/filter predicate, per-category
  select-all over a filtered subset, and the check→stage map.
- **ChecklistModal:** render tests — default 0 selected, Approve disabled at 0,
  search narrows list, category chip narrows list, combined search+chip.
- **Backend gating:** test that omitting a separable check id skips that stage
  and that the core chain always runs; run-all fallback when ids omitted.
- **Manual/visual:** verify each Phase-3 screen against the polish checklist;
  confirm reduced-motion still suppresses animation.

## Out of Scope / Non-goals

- Per-check gating of the **core interdependent chain** (architecturally
  infeasible without a pipeline rewrite). Documented, not attempted.
- New design theme, fonts, or color system — we reuse `index.css`.
- New dependencies.

## Open Risks

- Server-side persistence: `parcels` (`Server/common/landwise_models.py:122`)
  has no general-purpose metadata column, so the plan adds a nullable
  `selected_checks = Column(JSONB, nullable=True)` to `Parcel` plus the matching
  migration. Confirmed during design — not an open question, just a tracked
  schema touch.
- `LegalDashboard.tsx` is very large (~4700 lines); Phase-2 edits must stay
  localized to the modal + analyze callback to avoid regressions.
- Separable stages confirmed in `handle_validate`: `SupportingVerifier`
  (line ~1755), Legal Opinion drafting (~2756+), and Risk Score
  (risk_score_engine, computed post-pipeline) — these are the gateable units.
