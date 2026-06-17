# Bulk Document Intake → Auto-Segregation by Survey/Subdivision

**Date:** 2026-06-17
**Module:** LandwiseAI Legal Module
**Status:** Design — awaiting implementation plan

## Problem

Today a Legal Advisor registers a parcel **manually** by typing its survey number,
subdivision, and location (`RegisterParcelDialog` →
`POST /parcels`), then uploads documents into that parcel
(`POST /parcels/{parcel_id}/documents`). The upload endpoint queues an
`ExtractionJob` and sets `extraction_status='pending'`, **but nothing consumes that
queue** — `ExtractedField` rows are only ever written by a seed script, and the only
code that completes extraction is the heavy, manually-triggered `validate` analysis
pipeline.

For a client arriving with **many documents**, registering every survey by hand is the
bottleneck. We want the user to upload a batch and have the system extract the
**survey number + subdivisions** from each document, **segregate** the documents into
groups by survey/subdivision, create the parcels automatically, and file each document
under the correct survey.

For a single document, manual registration remains acceptable and stays available.

## Scope

**In scope**
- Extract **survey number + subdivisions only** from each uploaded document.
- A project-level bulk-upload flow that stages parcel-less documents.
- Segregation: group documents by normalized survey/subdivision.
- A review screen where the user confirms/edits groupings.
- On confirm: create one `Parcel` per survey+subdivision and file each document under it.
- Full pipeline: backend + frontend.

**Out of scope (explicitly not extracted in this feature)**
- District / taluk / village (stay manual or default `'Unknown'`).
- Document type, extent/area, parties, dates.
- The heavy `validate` analysis pipeline (untouched).
- A persistent background worker daemon (extraction runs inline with streaming progress;
  the shared extraction function is designed so it can later become a queue worker body).

## Decisions

| Question | Decision |
|---|---|
| Primary purpose | Auto-fill / auto-register parcels for the **bulk, many-documents** case. Single-doc manual entry stays. |
| Entry point | Replace the dashboard empty-state **"Register Survey"** primary action with **"Upload Documents"**. Manual register remains as a secondary option. |
| Fields extracted | `survey_number` + `subdivisions[]` only. |
| Doc spanning multiple subdivisions | **File under each** — create a parcel per subdivision and attach the document to every matching parcel. |
| Persistence | Full pipeline: staged intake persisted, then promoted to `Parcel` + `LandwiseDocument` + `ExtractedField` on confirm. |

## Architecture

### Data flow

```
User drops batch (project level, no parcel)
        │
        ▼
POST /projects/{id}/intake   ──►  stage files (IntakeBatch + IntakeItem rows)
        │                          run extract_survey_fields() per file
        │                          stream ndjson progress per file
        ▼
GET /intake/{batch_id}       ──►  grouped state: {survey/subdivision → [items]} + "needs attention"
        │
        ▼  (user reviews / edits / confirms in SegregationReview screen)
POST /intake/{batch_id}/commit
        │
        ▼
For each confirmed (survey, subdivision):
   - create Parcel (district/taluk/village default 'Unknown')
   - for each document in the group: create LandwiseDocument under the parcel
       (multi-subdivision doc → one LandwiseDocument row per parcel, shared storage_key)
   - write survey_number + subdivision as ExtractedField rows
   - atomic per-batch commit with _UploadCleanup rollback discipline
```

### Backend components

1. **Extraction service** — `api/landwise/intake_extractor.py` (or `api/validate`-adjacent),
   one shared function:
   ```
   extract_survey_fields(file_path: str) -> {
       survey_number: str | None,
       subdivisions: list[str],
       confidence: float,
       page_number: int | None,
   }
   ```
   Built on `common/gemini_helper.py::GeminiHelper.generate_json_from_file`. Uses a new
   focused prompt in `prompts/intake_prompts.py`, distilled from the survey/sub-division
   language already in `prompts/sale_deed_prompts.py` and `prompts/ec_prompts.py`. Returns
   structured JSON; designed to be reusable as the body of a future `ExtractionJob` worker.

2. **Staging model** — new tables in `common/landwise_models.py`:
   - `IntakeBatch`: `id`, `project_id`, `status` (`extracting`/`ready`/`committed`/`failed`),
     `created_by`, `created_at`.
   - `IntakeItem`: `id`, `batch_id`, `original_filename`, `storage_key`, `file_content`,
     `checksum_sha256`, `survey_number`, `subdivisions` (JSONB), `confidence`,
     `page_number`, `status` (`pending`/`extracting`/`extracted`/`failed`/`needs_attention`),
     `error_message`, `assigned_survey`/`assigned_subdivisions` (JSONB, user overrides).

   Keeps parcel-less documents isolated from `LandwiseDocument` (avoids making
   `parcel_id` nullable on the main table). Tables auto-create via
   `Base.metadata.create_all`.

3. **Endpoints** (in `api/landwise/router.py`):
   - `POST /projects/{project_id}/intake` — accept N files, create `IntakeBatch`, stage
     each file (scratch → S3/local via existing `storage_sync`), run
     `extract_survey_fields` per file, **stream ndjson** progress
     (`step_start` / `sub_log` / `result` / `error`) matching the existing convention.
   - `GET /intake/{batch_id}` — return items grouped by normalized survey/subdivision plus
     the "needs attention" bucket.
   - `POST /intake/{batch_id}/commit` — body carries confirmed groupings (after user edits);
     create parcels + promote documents + write `ExtractedField`; atomic, with
     `_UploadCleanup`-style rollback. Idempotency: a duplicate (survey, subdivision) in the
     project restores/reuses an existing parcel rather than erroring (mirrors current
     `createParcel` soft-delete-restore behavior).

### Segregation logic

- **Normalize** survey + subdivision before grouping: trim, upper-case subdivision letters,
  normalize Tamil/Latin digits, collapse separators (`12-3`, `12/3` → `12/3`).
- **Group** items by `(normalized_survey, normalized_subdivision)`.
- **Multi-subdivision document** → appears in each matching group; on commit becomes one
  `LandwiseDocument` row per parcel, all referencing the same `storage_key`/bytes (dedup
  key remains `(parcel_id, checksum)` so per-parcel rows coexist).
- **Needs attention** bucket: no survey found, confidence below threshold, or extraction
  failed — never auto-filed; surfaced for manual assignment.

### Frontend components

- **`BulkIntakeDialog`** — new component; becomes the primary action on the project
  dashboard empty state and header (`LegalDashboard.tsx`, replacing/augmenting the
  `RegisterParcelDialog` trigger). `RegisterParcelDialog` (manual) stays as a secondary
  "Add manually" option.
- **Drop zone** — reuse the `FileDropZone` pattern.
- **Live progress** — reuse the `StreamingMessages` pattern to render per-file extraction
  progress from the ndjson stream.
- **`SegregationReview`** — groups shown as editable cards ("SN 12/3 → 3 documents"); each
  document reassignable via dropdown; "needs attention" highlighted; "Create N surveys"
  confirm button → calls commit, then `queryClient.invalidateQueries(["parcels", projectId])`.
- **API client** — add `intakeUpload`, `getIntakeBatch`, `commitIntake` to
  `lib/landwise-api.ts`.

## Error handling

- Per-file extraction failure marks that `IntakeItem` `failed` and continues the batch;
  surfaced in review, never blocks other files.
- No survey found / low confidence → `needs_attention`, manual assignment required.
- Duplicate checksum within a batch is deduped.
- Commit is all-or-nothing per batch via the existing `_UploadCleanup` rollback (DB + S3).
- Existing (survey, subdivision) in project → reuse/restore parcel instead of failing.

## Testing

- **Unit:** `extract_survey_fields` against sample deeds / EC PDFs (asserts survey +
  subdivisions); normalization + grouping logic (incl. Tamil/Latin digits, multi-subdivision);
  commit→parcel promotion creates correct rows incl. multi-parcel document filing.
- **Integration / E2E:** a mixed batch produces the right set of parcels with each document
  filed under the correct survey(s); a no-survey document lands in "needs attention";
  failed extraction does not abort the batch.

## Reuse / upgrade path

The single `extract_survey_fields` function is the seam: today it runs inline behind the
streaming intake endpoint; later it can be lifted into a consumer of the already-existing
`ExtractionJob` queue without changing callers.
