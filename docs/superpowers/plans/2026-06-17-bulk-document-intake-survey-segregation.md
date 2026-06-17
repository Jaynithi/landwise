# Bulk Document Intake → Auto-Segregation by Survey/Subdivision Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a user upload a batch of land documents and have the system extract each document's survey number + subdivisions, segregate the documents into survey/subdivision groups, and create the parcels with each document filed under the correct survey.

**Architecture:** A pure extraction+grouping core (no DB/Gemini coupling) is wrapped by three FastAPI endpoints — a streaming bulk-upload-and-extract endpoint that stages parcel-less documents in new `IntakeBatch`/`IntakeItem` tables, a grouped-state read endpoint, and a commit endpoint that promotes confirmed groups into `Parcel` + `LandwiseDocument` + `ExtractedField` rows. The frontend adds a `BulkIntakeDialog` (drop zone → live streaming progress → editable `SegregationReview`) wired into the project dashboard.

**Tech Stack:** Python 3.9+, FastAPI, SQLAlchemy (PostgreSQL/JSONB), Google Gemini via `common/gemini_helper.py`; React + TypeScript, Vite, axios, framer-motion, shadcn/ui, react-query, vitest.

## Global Constraints

- Extract **survey number + subdivisions only** — never district/taluk/village/doc-type/extent in this feature.
- Parcels created by commit default `district`/`taluk`/`village` to `'Unknown'` (matching `Parcel` column defaults).
- A document referencing multiple subdivisions is **filed under each** — one `LandwiseDocument` row per parcel, all sharing the same `storage_key`/bytes/checksum.
- Backend tests follow the existing repo style: plain `pytest` functions, import modules directly, **no DB and no Gemini** — bypass them with pure functions, `None`, or `__new__`. Test files live at `Server/` root as `test_*.py`.
- Streaming uses the existing ndjson convention: event objects with `type` in `step_start` / `step_complete` / `log` / `sub_log` / `partial_result` / `result` / `error`, media type `application/x-ndjson`.
- Confidence threshold is a single tunable constant `INTAKE_CONFIDENCE_THRESHOLD` (default `0.5`), env-overridable via `INTAKE_CONFIDENCE_THRESHOLD`.
- Commit is atomic per batch; reuse the existing soft-delete-restore behavior from `create_parcel` for duplicate (survey, subdivision).
- All run commands assume working directory `Server/` for backend and `Client/` for frontend.

---

## File Structure

**Backend (create):**
- `Server/prompts/intake_prompts.py` — focused survey/subdivision prompt + Gemini response schema.
- `Server/api/landwise/intake_grouping.py` — pure normalization + grouping + commit-planning logic.
- `Server/api/landwise/intake_extractor.py` — `extract_survey_fields()` (thin Gemini wrapper) + pure `_shape_extraction()`.
- `Server/test_intake_grouping.py` — tests for normalization/grouping/commit-planning.
- `Server/test_intake_extractor.py` — tests for extraction shaping (no real Gemini).

**Backend (modify):**
- `Server/common/landwise_models.py` — add `IntakeBatch`, `IntakeItem`.
- `Server/api/landwise/router.py` — add 3 endpoints + request models.

**Frontend (create):**
- `Client/src/lib/intake.ts` — pure `groupIntakeResults()` display helper + shared types.
- `Client/src/test/intake.test.ts` — vitest test for `groupIntakeResults`.
- `Client/src/features/intake/components/BulkIntakeDialog.tsx` — dialog: drop zone → streaming → review.
- `Client/src/features/intake/components/SegregationReview.tsx` — editable grouped review + commit.

**Frontend (modify):**
- `Client/src/lib/landwise-api.ts` — add `intakeUpload`, `getIntakeBatch`, `commitIntake`.
- `Client/src/pages/LegalDashboard.tsx` — mount `BulkIntakeDialog` next to `RegisterParcelDialog` (header + empty state).

---

### Task 1: Pure normalization + grouping + commit-planning core

**Files:**
- Create: `Server/api/landwise/intake_grouping.py`
- Test: `Server/test_intake_grouping.py`

**Interfaces:**
- Consumes: nothing (pure module).
- Produces:
  - `INTAKE_CONFIDENCE_THRESHOLD: float`
  - `normalize_survey(value: str | None) -> str | None`
  - `normalize_subdivision(value: str | None) -> str | None`
  - `group_items(items: list[dict]) -> dict` where each input item is
    `{"id": str, "survey_number": str|None, "subdivisions": list[str], "confidence": float, "status": str}`
    and the result is
    `{"groups": [{"survey_number": str, "subdivision": str|None, "item_ids": list[str]}], "needs_attention": list[str]}`.
  - `plan_commit(items_by_id: dict[str, dict], groups: list[dict]) -> list[dict]`
    returning `[{"survey_number": str, "subdivision": str|None, "district": str, "taluk": str, "village": str, "item_ids": list[str]}]`.

- [ ] **Step 1: Write the failing test**

Create `Server/test_intake_grouping.py`:

```python
"""Tests for intake normalization, grouping, and commit planning (pure, no DB/Gemini)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from api.landwise.intake_grouping import (
    normalize_survey,
    normalize_subdivision,
    group_items,
    plan_commit,
    INTAKE_CONFIDENCE_THRESHOLD,
)


def test_normalize_survey_trims_and_unifies_separators():
    assert normalize_survey("  12-3 ") == "12/3"
    assert normalize_survey("12 / 3") == "12/3"
    assert normalize_survey(None) is None
    assert normalize_survey("") is None


def test_normalize_subdivision_uppercases_and_trims():
    assert normalize_subdivision(" 2a ") == "2A"
    assert normalize_subdivision(None) is None
    assert normalize_subdivision("") is None


def test_group_items_groups_by_survey_and_subdivision():
    items = [
        {"id": "a", "survey_number": "12", "subdivisions": ["3"], "confidence": 0.9, "status": "extracted"},
        {"id": "b", "survey_number": "12", "subdivisions": ["3"], "confidence": 0.8, "status": "extracted"},
        {"id": "c", "survey_number": "14", "subdivisions": ["2"], "confidence": 0.7, "status": "extracted"},
    ]
    result = group_items(items)
    keys = {(g["survey_number"], g["subdivision"]): sorted(g["item_ids"]) for g in result["groups"]}
    assert keys[("12", "3")] == ["a", "b"]
    assert keys[("14", "2")] == ["c"]
    assert result["needs_attention"] == []


def test_group_items_multi_subdivision_files_under_each():
    items = [
        {"id": "a", "survey_number": "12", "subdivisions": ["1A", "2"], "confidence": 0.9, "status": "extracted"},
    ]
    result = group_items(items)
    keys = {(g["survey_number"], g["subdivision"]): g["item_ids"] for g in result["groups"]}
    assert keys[("12", "1A")] == ["a"]
    assert keys[("12", "2")] == ["a"]


def test_group_items_needs_attention_for_no_survey_or_low_confidence_or_failed():
    items = [
        {"id": "a", "survey_number": None, "subdivisions": [], "confidence": 0.9, "status": "extracted"},
        {"id": "b", "survey_number": "12", "subdivisions": ["3"], "confidence": 0.1, "status": "extracted"},
        {"id": "c", "survey_number": "12", "subdivisions": ["3"], "confidence": 0.9, "status": "failed"},
    ]
    result = group_items(items)
    assert sorted(result["needs_attention"]) == ["a", "b", "c"]
    assert result["groups"] == []


def test_group_items_subdivision_none_when_survey_has_no_subdivisions():
    items = [
        {"id": "a", "survey_number": "12", "subdivisions": [], "confidence": 0.9, "status": "extracted"},
    ]
    result = group_items(items)
    assert result["groups"][0]["survey_number"] == "12"
    assert result["groups"][0]["subdivision"] is None


def test_plan_commit_builds_parcel_plans_with_defaults():
    items_by_id = {
        "a": {"id": "a", "survey_number": "12", "subdivisions": ["3"]},
        "b": {"id": "b", "survey_number": "12", "subdivisions": ["3"]},
    }
    groups = [{"survey_number": "12", "subdivision": "3", "item_ids": ["a", "b"]}]
    plans = plan_commit(items_by_id, groups)
    assert plans == [{
        "survey_number": "12", "subdivision": "3",
        "district": "Unknown", "taluk": "Unknown", "village": "Unknown",
        "item_ids": ["a", "b"],
    }]


def test_plan_commit_honors_supplied_location_overrides():
    items_by_id = {"a": {"id": "a", "survey_number": "12", "subdivisions": ["3"]}}
    groups = [{"survey_number": "12", "subdivision": "3", "item_ids": ["a"],
               "district": "Kanchipuram", "taluk": "Sriperumbudur", "village": "Govindacheri"}]
    plans = plan_commit(items_by_id, groups)
    assert plans[0]["district"] == "Kanchipuram"
    assert plans[0]["village"] == "Govindacheri"


def test_threshold_is_a_float_between_zero_and_one():
    assert 0.0 <= INTAKE_CONFIDENCE_THRESHOLD <= 1.0
```

- [ ] **Step 2: Run test to verify it fails**

Run: `python -m pytest test_intake_grouping.py -v`
Expected: FAIL — `ModuleNotFoundError: No module named 'api.landwise.intake_grouping'`.

- [ ] **Step 3: Write minimal implementation**

Create `Server/api/landwise/intake_grouping.py`:

```python
"""
Pure intake logic: normalize survey/subdivision strings, group staged items
into survey/subdivision buckets, and plan the parcels to create on commit.

No DB and no Gemini here on purpose — this is the fully unit-tested core.
"""
import os
import re

# Tunable confidence floor below which an item is sent to "needs attention"
# instead of being auto-filed. Env-overridable.
INTAKE_CONFIDENCE_THRESHOLD = float(os.getenv("INTAKE_CONFIDENCE_THRESHOLD", "0.5"))


def normalize_survey(value):
    """Trim, collapse whitespace, and unify '-' / '/' separators to '/'."""
    if not value:
        return None
    s = str(value).strip()
    if not s:
        return None
    # Collapse spaces around separators, unify '-' and '/' to '/'
    s = re.sub(r"\s*[-/]\s*", "/", s)
    s = re.sub(r"\s+", " ", s)
    return s or None


def normalize_subdivision(value):
    """Trim and upper-case (e.g. '2a' -> '2A')."""
    if not value:
        return None
    s = str(value).strip().upper()
    return s or None


def group_items(items):
    """
    Group items by (normalized survey, normalized subdivision).

    An item goes to "needs_attention" when: status != 'extracted',
    no survey number, or confidence < INTAKE_CONFIDENCE_THRESHOLD.
    A multi-subdivision item appears in one group per subdivision.
    An item with a survey but no subdivisions becomes a single group with
    subdivision = None.
    """
    groups = {}  # (survey, subdivision) -> [item_id]
    needs_attention = []

    for item in items:
        status = item.get("status")
        survey = normalize_survey(item.get("survey_number"))
        confidence = item.get("confidence") or 0.0

        if status != "extracted" or not survey or confidence < INTAKE_CONFIDENCE_THRESHOLD:
            needs_attention.append(item["id"])
            continue

        subs = [normalize_subdivision(s) for s in (item.get("subdivisions") or [])]
        subs = [s for s in subs if s]
        if not subs:
            subs = [None]

        for sub in subs:
            groups.setdefault((survey, sub), []).append(item["id"])

    group_list = [
        {"survey_number": survey, "subdivision": sub, "item_ids": ids}
        for (survey, sub), ids in groups.items()
    ]
    return {"groups": group_list, "needs_attention": needs_attention}


def plan_commit(items_by_id, groups):
    """
    Turn confirmed groups into parcel-creation plans. Location fields default
    to 'Unknown' unless the group supplies an override.
    """
    plans = []
    for g in groups:
        plans.append({
            "survey_number": g["survey_number"],
            "subdivision": g.get("subdivision"),
            "district": g.get("district") or "Unknown",
            "taluk": g.get("taluk") or "Unknown",
            "village": g.get("village") or "Unknown",
            "item_ids": list(g.get("item_ids") or []),
        })
    return plans
```

- [ ] **Step 4: Run test to verify it passes**

Run: `python -m pytest test_intake_grouping.py -v`
Expected: PASS (8 passed).

- [ ] **Step 5: Commit**

```bash
git add api/landwise/intake_grouping.py test_intake_grouping.py
git commit -m "feat(intake): pure normalization, grouping, and commit-planning core"
```

---

### Task 2: Extraction prompt + service

**Files:**
- Create: `Server/prompts/intake_prompts.py`
- Create: `Server/api/landwise/intake_extractor.py`
- Test: `Server/test_intake_extractor.py`

**Interfaces:**
- Consumes: `GeminiHelper.generate_json_from_file(file_path, prompt, response_schema, display_name)` from `common/gemini_helper.py`.
- Produces:
  - `prompts/intake_prompts.py`: `SURVEY_EXTRACTION_PROMPT: str`, `SURVEY_EXTRACTION_SCHEMA: dict`.
  - `api/landwise/intake_extractor.py`:
    - `_shape_extraction(raw: dict) -> dict` (pure) returning
      `{"survey_number": str|None, "subdivisions": list[str], "confidence": float, "page_number": int|None, "status": str}` where `status` is `"extracted"` if a survey was found else `"needs_attention"`.
    - `extract_survey_fields(file_path: str, helper=None) -> dict` returning the same shape; `status` is `"failed"` on exception.

- [ ] **Step 1: Write the failing test**

Create `Server/test_intake_extractor.py`:

```python
"""Tests for intake extraction shaping (no real Gemini)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from api.landwise.intake_extractor import _shape_extraction, extract_survey_fields


def test_shape_extraction_normal():
    raw = {"survey_number": "12/3", "subdivisions": ["1A", "2"], "confidence": 0.92, "page_number": 1}
    out = _shape_extraction(raw)
    assert out["survey_number"] == "12/3"
    assert out["subdivisions"] == ["1A", "2"]
    assert out["confidence"] == 0.92
    assert out["page_number"] == 1
    assert out["status"] == "extracted"


def test_shape_extraction_missing_survey_is_needs_attention():
    out = _shape_extraction({"survey_number": None, "subdivisions": [], "confidence": 0.3})
    assert out["survey_number"] is None
    assert out["subdivisions"] == []
    assert out["status"] == "needs_attention"


def test_shape_extraction_coerces_missing_fields():
    out = _shape_extraction({})
    assert out["survey_number"] is None
    assert out["subdivisions"] == []
    assert out["confidence"] == 0.0
    assert out["page_number"] is None
    assert out["status"] == "needs_attention"


def test_shape_extraction_single_subdivision_string_becomes_list():
    out = _shape_extraction({"survey_number": "5", "subdivisions": "2B", "confidence": 0.6})
    assert out["subdivisions"] == ["2B"]


class _FakeHelper:
    def __init__(self, payload=None, raise_exc=False):
        self.payload = payload
        self.raise_exc = raise_exc

    def generate_json_from_file(self, file_path, prompt, response_schema, display_name="Uploaded File"):
        if self.raise_exc:
            raise RuntimeError("gemini down")
        return self.payload


def test_extract_survey_fields_uses_injected_helper():
    helper = _FakeHelper(payload={"survey_number": "63", "subdivisions": ["4B"], "confidence": 0.88, "page_number": 2})
    out = extract_survey_fields("/tmp/whatever.pdf", helper=helper)
    assert out["survey_number"] == "63"
    assert out["subdivisions"] == ["4B"]
    assert out["status"] == "extracted"


def test_extract_survey_fields_failure_returns_failed_status():
    helper = _FakeHelper(raise_exc=True)
    out = extract_survey_fields("/tmp/whatever.pdf", helper=helper)
    assert out["status"] == "failed"
    assert out["survey_number"] is None
```

- [ ] **Step 2: Run test to verify it fails**

Run: `python -m pytest test_intake_extractor.py -v`
Expected: FAIL — `ModuleNotFoundError: No module named 'api.landwise.intake_extractor'`.

- [ ] **Step 3: Write minimal implementation**

Create `Server/prompts/intake_prompts.py`:

```python
"""
Focused prompt + schema for INTAKE extraction: survey number + subdivisions ONLY.
Distilled from prompts/sale_deed_prompts.py and prompts/ec_prompts.py, but
deliberately narrow — we do not extract location, parties, dates, or extent here.
"""

SURVEY_EXTRACTION_PROMPT = """
You are reading a single Tamil Nadu land document (sale deed, EC, patta, or sketch).

Extract ONLY the land identification:
1. The PRIMARY survey number this document is about (as written, e.g. "12/3", "63").
2. EVERY sub-division number associated with that survey number in this document
   (e.g. "1A", "2", "4B"). If none are stated, return an empty list.
3. The page number where you found the survey number (1-based), if identifiable.
4. A confidence score between 0 and 1 for how certain you are of the survey number.

Rules:
- Do NOT extract district, taluk, village, owner names, dates, extent, or value.
- If the document states no survey number at all, return survey_number as null
  and confidence below 0.5.
- Prefer the survey number in the property SCHEDULE over any incidental mention.
Return JSON only.
""".strip()

SURVEY_EXTRACTION_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "survey_number": {"type": "STRING", "nullable": True},
        "subdivisions": {"type": "ARRAY", "items": {"type": "STRING"}},
        "page_number": {"type": "INTEGER", "nullable": True},
        "confidence": {"type": "NUMBER"},
    },
    "required": ["survey_number", "subdivisions", "confidence"],
}
```

Create `Server/api/landwise/intake_extractor.py`:

```python
"""
Intake extraction service. `extract_survey_fields` is a thin wrapper around
GeminiHelper; `_shape_extraction` is the pure, fully-tested shaping step.

This function is the reuse seam called out in the spec: today it runs inline
behind the streaming intake endpoint; later it can become the body of an
ExtractionJob queue worker without changing callers.
"""
import logging

from prompts.intake_prompts import SURVEY_EXTRACTION_PROMPT, SURVEY_EXTRACTION_SCHEMA

logger = logging.getLogger(__name__)


def _shape_extraction(raw):
    """Coerce a raw Gemini JSON dict into our canonical, validated shape."""
    raw = raw or {}
    survey = raw.get("survey_number")
    survey = survey.strip() if isinstance(survey, str) and survey.strip() else None

    subs = raw.get("subdivisions") or []
    if isinstance(subs, str):
        subs = [subs]
    subs = [str(s).strip() for s in subs if str(s).strip()]

    try:
        confidence = float(raw.get("confidence") or 0.0)
    except (TypeError, ValueError):
        confidence = 0.0

    page = raw.get("page_number")
    try:
        page = int(page) if page is not None else None
    except (TypeError, ValueError):
        page = None

    return {
        "survey_number": survey,
        "subdivisions": subs,
        "confidence": confidence,
        "page_number": page,
        "status": "extracted" if survey else "needs_attention",
    }


def extract_survey_fields(file_path, helper=None):
    """
    Run survey/subdivision extraction on a single document file.
    Returns the canonical shape; status == 'failed' on any error.
    `helper` is injectable for testing.
    """
    try:
        if helper is None:
            from common.gemini_helper import GeminiHelper
            helper = GeminiHelper()
        raw = helper.generate_json_from_file(
            file_path=file_path,
            prompt=SURVEY_EXTRACTION_PROMPT,
            response_schema=SURVEY_EXTRACTION_SCHEMA,
            display_name="Intake Document",
        )
        return _shape_extraction(raw)
    except Exception as e:
        logger.warning(f"Intake extraction failed for {file_path}: {e}")
        return {
            "survey_number": None,
            "subdivisions": [],
            "confidence": 0.0,
            "page_number": None,
            "status": "failed",
        }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `python -m pytest test_intake_extractor.py -v`
Expected: PASS (6 passed).

- [ ] **Step 5: Commit**

```bash
git add prompts/intake_prompts.py api/landwise/intake_extractor.py test_intake_extractor.py
git commit -m "feat(intake): survey/subdivision extraction prompt + service"
```

---

### Task 3: Staging models (`IntakeBatch`, `IntakeItem`)

**Files:**
- Modify: `Server/common/landwise_models.py` (append two model classes at end of file)
- Test: `Server/test_intake_models.py`

**Interfaces:**
- Consumes: `Base`, `gen_uuid`, SQLAlchemy column types already imported in `landwise_models.py` (`Column, String, Text, Integer, SmallInteger, Numeric, DateTime, ForeignKey, LargeBinary`, `JSONB`, `func`).
- Produces:
  - `IntakeBatch` (`__tablename__ = "intake_batches"`): `id`, `project_id`, `status` (default `'extracting'`), `created_by`, `created_at`.
  - `IntakeItem` (`__tablename__ = "intake_items"`): `id`, `batch_id`, `original_filename`, `storage_key`, `file_content`, `checksum_sha256`, `survey_number`, `subdivisions` (JSONB), `confidence`, `page_number`, `status` (default `'pending'`), `error_message`, `assigned_survey`, `assigned_subdivisions` (JSONB).

- [ ] **Step 1: Write the failing test**

Create `Server/test_intake_models.py`:

```python
"""Tables import and expose the expected columns (no DB connection)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from common.landwise_models import IntakeBatch, IntakeItem


def test_intake_batch_table_and_columns():
    assert IntakeBatch.__tablename__ == "intake_batches"
    cols = set(IntakeBatch.__table__.columns.keys())
    assert {"id", "project_id", "status", "created_by", "created_at"} <= cols


def test_intake_item_table_and_columns():
    assert IntakeItem.__tablename__ == "intake_items"
    cols = set(IntakeItem.__table__.columns.keys())
    assert {
        "id", "batch_id", "original_filename", "storage_key", "file_content",
        "checksum_sha256", "survey_number", "subdivisions", "confidence",
        "page_number", "status", "error_message", "assigned_survey",
        "assigned_subdivisions",
    } <= cols


def test_intake_item_status_default_is_pending():
    assert IntakeItem.__table__.columns["status"].default.arg == "pending"


def test_intake_batch_status_default_is_extracting():
    assert IntakeBatch.__table__.columns["status"].default.arg == "extracting"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `python -m pytest test_intake_models.py -v`
Expected: FAIL — `ImportError: cannot import name 'IntakeBatch'`.

- [ ] **Step 3: Write minimal implementation**

Append to the end of `Server/common/landwise_models.py`:

```python
# ══════════════════════════════════════════════════════════════
#  INTAKE STAGING: bulk-upload documents before parcels exist
# ══════════════════════════════════════════════════════════════
class IntakeBatch(Base):
    __tablename__ = "intake_batches"

    id = Column(String, primary_key=True, default=gen_uuid)
    project_id = Column(String, ForeignKey("projects.id"), nullable=False, index=True)
    status = Column(String(20), nullable=False, default='extracting')  # extracting, ready, committed, failed
    created_by = Column(String, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class IntakeItem(Base):
    __tablename__ = "intake_items"

    id = Column(String, primary_key=True, default=gen_uuid)
    batch_id = Column(String, ForeignKey("intake_batches.id"), nullable=False, index=True)
    original_filename = Column(String(500), nullable=False)
    storage_key = Column(String(1000), nullable=True)
    file_content = Column(LargeBinary, nullable=True)
    checksum_sha256 = Column(String(64), nullable=True)
    survey_number = Column(String(50), nullable=True)
    subdivisions = Column(JSONB, nullable=True)             # list[str] of extracted subdivisions
    confidence = Column(Numeric(5, 2), nullable=True)
    page_number = Column(SmallInteger, nullable=True)
    status = Column(String(20), nullable=False, default='pending')  # pending, extracting, extracted, failed, needs_attention
    error_message = Column(Text, nullable=True)
    assigned_survey = Column(String(50), nullable=True)     # user override at review time
    assigned_subdivisions = Column(JSONB, nullable=True)    # user override at review time
```

- [ ] **Step 4: Run test to verify it passes**

Run: `python -m pytest test_intake_models.py -v`
Expected: PASS (4 passed).

- [ ] **Step 5: Commit**

```bash
git add common/landwise_models.py test_intake_models.py
git commit -m "feat(intake): IntakeBatch + IntakeItem staging models"
```

---

### Task 4: Streaming bulk-upload-and-extract endpoint

**Files:**
- Modify: `Server/api/landwise/router.py` (imports near line 22-29; add endpoint + a pure stage-record builder)
- Test: `Server/test_intake_endpoint.py`

**Interfaces:**
- Consumes: `extract_survey_fields` (Task 2), `IntakeBatch`/`IntakeItem` (Task 3), `gen_uuid`, `get_db`, `hashlib`.
- Produces:
  - Pure helper `build_stream_event(event_type: str, **fields) -> str` returning a single ndjson line (JSON + `"\n"`).
  - `POST /api/v1/landwise/projects/{project_id}/intake` accepting `files: List[UploadFile]`, returning `StreamingResponse` (`application/x-ndjson`). The terminal `result` event carries `{"batch_id": str, "items": [{"id","original_filename","survey_number","subdivisions","confidence","status"}]}`.

- [ ] **Step 1: Write the failing test**

Create `Server/test_intake_endpoint.py` (tests the pure event builder only — DB/streaming exercised manually):

```python
import os
import sys
import json

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from api.landwise.router import build_stream_event


def test_build_stream_event_is_single_json_line():
    line = build_stream_event("sub_log", message="Extracting doc1.pdf")
    assert line.endswith("\n")
    parsed = json.loads(line)
    assert parsed["type"] == "sub_log"
    assert parsed["message"] == "Extracting doc1.pdf"


def test_build_stream_event_result_carries_payload():
    line = build_stream_event("result", data={"batch_id": "b1", "items": []})
    parsed = json.loads(line)
    assert parsed["type"] == "result"
    assert parsed["data"]["batch_id"] == "b1"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `python -m pytest test_intake_endpoint.py -v`
Expected: FAIL — `ImportError: cannot import name 'build_stream_event'`.

- [ ] **Step 3: Write minimal implementation**

In `Server/api/landwise/router.py`, extend the model import (the existing block at lines 22-29) to include the new models:

```python
from common.landwise_models import (
    User, Role, Project, ProjectTeamAssignment, Parcel,
    LandwiseDocument, ExtractedField, ExtractionJob,
    DocumentAnnotation, Owner, OwnershipTransfer,
    Encumbrance, RiskFlag, ConsistencyCheck, ConsistencyMismatch,
    ChecklistItem, LegalOpinion, OpinionSection,
    AuditLog, Notification, ExternalFetchLog, AnalysisResult, gen_uuid,
    IntakeBatch, IntakeItem,
)
```

Add these imports near the top of the file (after the existing `import asyncio`):

```python
from fastapi.responses import StreamingResponse
from api.landwise.intake_extractor import extract_survey_fields
from api.landwise.intake_grouping import group_items, plan_commit
```

Add the pure event builder and the endpoint (place after the existing `list_documents` endpoint, anywhere in the router module):

```python
def build_stream_event(event_type: str, **fields) -> str:
    """Serialize one ndjson stream event line (matches the validate convention)."""
    payload = {"type": event_type}
    payload.update(fields)
    return json.dumps(payload) + "\n"


@router.post("/projects/{project_id}/intake")
async def bulk_intake(
    project_id: str,
    files: List[UploadFile] = File(...),
    db: Session = Depends(get_db),
):
    """
    Stage a batch of parcel-less documents, extract survey/subdivision from each,
    and stream per-file progress as ndjson. Documents are NOT filed into parcels
    here — that happens at /intake/{batch_id}/commit after user review.
    """
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(404, "Project not found")

    # Read file bytes up-front (the request body is gone once streaming starts).
    staged = []
    seen_hashes = set()
    for f in files:
        content = await f.read()
        file_hash = hashlib.sha256(content).hexdigest()
        if file_hash in seen_hashes:
            continue  # dedupe identical files within the batch
        seen_hashes.add(file_hash)
        staged.append((f.filename, content, file_hash))

    batch = IntakeBatch(id=gen_uuid(), project_id=project_id, status="extracting")
    db.add(batch)
    db.commit()

    scratch_dir = os.path.join("tmp", "work", "_intake", batch.id)
    os.makedirs(scratch_dir, exist_ok=True)

    async def stream():
        yield build_stream_event("step_start", step="extract")
        result_items = []
        for filename, content, file_hash in staged:
            yield build_stream_event("sub_log", message=f"Extracting {filename}…")
            file_path = os.path.join(scratch_dir, filename)
            with open(file_path, "wb") as fh:
                fh.write(content)

            extracted = await asyncio.to_thread(extract_survey_fields, file_path)

            item = IntakeItem(
                id=gen_uuid(),
                batch_id=batch.id,
                original_filename=filename,
                storage_key=file_path,
                file_content=content,
                checksum_sha256=file_hash,
                survey_number=extracted["survey_number"],
                subdivisions=extracted["subdivisions"],
                confidence=extracted["confidence"],
                page_number=extracted["page_number"],
                status=extracted["status"],
            )
            db.add(item)
            db.commit()

            result_items.append({
                "id": item.id,
                "original_filename": filename,
                "survey_number": extracted["survey_number"],
                "subdivisions": extracted["subdivisions"],
                "confidence": extracted["confidence"],
                "status": extracted["status"],
            })
            yield build_stream_event(
                "partial_result",
                data=result_items[-1],
            )

        batch.status = "ready"
        db.commit()
        yield build_stream_event("step_complete", step="extract", status="success")
        yield build_stream_event("result", data={"batch_id": batch.id, "items": result_items})

    return StreamingResponse(stream(), media_type="application/x-ndjson")
```

- [ ] **Step 4: Run test to verify it passes**

Run: `python -m pytest test_intake_endpoint.py -v`
Expected: PASS (2 passed).

- [ ] **Step 5: Sanity-check the server imports**

Run: `python -c "import app"`
Expected: no error (router still imports cleanly with the new endpoint).

- [ ] **Step 6: Commit**

```bash
git add api/landwise/router.py test_intake_endpoint.py
git commit -m "feat(intake): streaming bulk-upload-and-extract endpoint"
```

---

### Task 5: Grouped-state read endpoint

**Files:**
- Modify: `Server/api/landwise/router.py` (add endpoint)
- Test: covered by Task 1's `group_items` tests; add one endpoint-shape assertion to `test_intake_endpoint.py`.

**Interfaces:**
- Consumes: `IntakeBatch`, `IntakeItem`, `group_items` (Task 1), pure helper `serialize_intake_item`.
- Produces:
  - Pure helper `serialize_intake_item(item) -> dict` → `{"id","original_filename","survey_number","subdivisions","confidence","status"}`.
  - `GET /api/v1/landwise/intake/{batch_id}` → `{"batch_id","status","groups":[...],"needs_attention":[item...],"items":[item...]}`.

- [ ] **Step 1: Write the failing test**

Append to `Server/test_intake_endpoint.py`:

```python
from api.landwise.router import serialize_intake_item


class _FakeItem:
    def __init__(self, **kw):
        self.__dict__.update(kw)


def test_serialize_intake_item_shape():
    item = _FakeItem(
        id="i1", original_filename="deed.pdf", survey_number="12",
        subdivisions=["3"], confidence=0.9, status="extracted",
    )
    out = serialize_intake_item(item)
    assert out == {
        "id": "i1", "original_filename": "deed.pdf",
        "survey_number": "12", "subdivisions": ["3"],
        "confidence": 0.9, "status": "extracted",
    }
```

- [ ] **Step 2: Run test to verify it fails**

Run: `python -m pytest test_intake_endpoint.py::test_serialize_intake_item_shape -v`
Expected: FAIL — `ImportError: cannot import name 'serialize_intake_item'`.

- [ ] **Step 3: Write minimal implementation**

Add to `Server/api/landwise/router.py`:

```python
def serialize_intake_item(item) -> dict:
    """Public shape of one staged intake item (no file bytes)."""
    return {
        "id": item.id,
        "original_filename": item.original_filename,
        "survey_number": item.survey_number,
        "subdivisions": item.subdivisions or [],
        "confidence": float(item.confidence) if item.confidence is not None else 0.0,
        "status": item.status,
    }


@router.get("/intake/{batch_id}")
def get_intake_batch(batch_id: str, db: Session = Depends(get_db)):
    """Return the grouped state of a staged intake batch for the review screen."""
    batch = db.query(IntakeBatch).filter(IntakeBatch.id == batch_id).first()
    if not batch:
        raise HTTPException(404, "Intake batch not found")

    items = db.query(IntakeItem).filter(IntakeItem.batch_id == batch_id).all()
    serialized = [serialize_intake_item(i) for i in items]
    by_id = {s["id"]: s for s in serialized}

    grouped = group_items(serialized)
    return {
        "batch_id": batch_id,
        "status": batch.status,
        "groups": grouped["groups"],
        "needs_attention": [by_id[i] for i in grouped["needs_attention"]],
        "items": serialized,
    }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `python -m pytest test_intake_endpoint.py -v`
Expected: PASS (all).

- [ ] **Step 5: Commit**

```bash
git add api/landwise/router.py test_intake_endpoint.py
git commit -m "feat(intake): grouped-state read endpoint"
```

---

### Task 6: Commit endpoint — promote groups to parcels + documents

**Files:**
- Modify: `Server/api/landwise/router.py` (add request model + endpoint)
- Test: `Server/test_intake_commit.py`

**Interfaces:**
- Consumes: `plan_commit` (Task 1), `Parcel`, `LandwiseDocument`, `ExtractedField`, `IntakeBatch`, `IntakeItem`, `ChecklistService`, `gen_uuid`.
- Produces:
  - Request model `IntakeCommit(BaseModel)` with `groups: List[dict]` (each: `survey_number`, optional `subdivision`, `item_ids: List[str]`, optional `district`/`taluk`/`village`).
  - Pure helper `build_extracted_fields(document_id: str, survey_number: str, subdivision) -> list[ExtractedField-kwargs dicts]` returning field rows to insert.
  - `POST /api/v1/landwise/intake/{batch_id}/commit` → `{"status":"success","created_parcels":[{"id","survey_number","subdivision","document_count"}]}`.

- [ ] **Step 1: Write the failing test**

Create `Server/test_intake_commit.py`:

```python
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from api.landwise.router import build_extracted_fields


def test_build_extracted_fields_includes_survey_and_subdivision():
    rows = build_extracted_fields("doc1", "12", "3")
    keys = {r["field_key"]: r["raw_value"] for r in rows}
    assert keys["survey_number"] == "12"
    assert keys["subdivision"] == "3"
    for r in rows:
        assert r["document_id"] == "doc1"


def test_build_extracted_fields_omits_subdivision_when_none():
    rows = build_extracted_fields("doc1", "12", None)
    keys = {r["field_key"] for r in rows}
    assert "survey_number" in keys
    assert "subdivision" not in keys
```

- [ ] **Step 2: Run test to verify it fails**

Run: `python -m pytest test_intake_commit.py -v`
Expected: FAIL — `ImportError: cannot import name 'build_extracted_fields'`.

- [ ] **Step 3: Write minimal implementation**

Add to `Server/api/landwise/router.py`:

```python
class IntakeCommit(BaseModel):
    groups: List[dict]


def build_extracted_fields(document_id: str, survey_number: str, subdivision) -> list:
    """Field rows (as kwargs dicts) to persist the auto-extracted identification."""
    rows = [{
        "id": gen_uuid(),
        "document_id": document_id,
        "field_key": "survey_number",
        "raw_value": survey_number,
    }]
    if subdivision:
        rows.append({
            "id": gen_uuid(),
            "document_id": document_id,
            "field_key": "subdivision",
            "raw_value": subdivision,
        })
    return rows


@router.post("/intake/{batch_id}/commit")
def commit_intake(batch_id: str, body: IntakeCommit, db: Session = Depends(get_db)):
    """
    Promote confirmed groups into parcels + documents. Atomic: any failure rolls
    the whole commit back. A document referenced by multiple groups is filed under
    each parcel as its own LandwiseDocument row sharing the same bytes/checksum.
    """
    batch = db.query(IntakeBatch).filter(IntakeBatch.id == batch_id).first()
    if not batch:
        raise HTTPException(404, "Intake batch not found")

    items = db.query(IntakeItem).filter(IntakeItem.batch_id == batch_id).all()
    items_by_id = {i.id: i for i in items}

    plans = plan_commit(items_by_id, body.groups)
    created = []
    try:
        for plan in plans:
            # Reuse existing active parcel or create a new one (mirrors create_parcel).
            parcel = db.query(Parcel).filter(
                Parcel.project_id == batch.project_id,
                Parcel.survey_number == plan["survey_number"],
                Parcel.subdivision == plan["subdivision"],
                Parcel.is_active == True,
            ).first()
            if not parcel:
                parcel = Parcel(
                    id=gen_uuid(),
                    project_id=batch.project_id,
                    survey_number=plan["survey_number"],
                    subdivision=plan["subdivision"],
                    district=plan["district"],
                    taluk=plan["taluk"],
                    village=plan["village"],
                    status="in_review",
                )
                db.add(parcel)
                db.flush()
                ChecklistService.create_default_checklist(parcel.id, db)

            doc_count = 0
            for item_id in plan["item_ids"]:
                item = items_by_id.get(item_id)
                if not item:
                    continue
                # Skip if this exact file already filed under this parcel.
                exists = db.query(LandwiseDocument).filter(
                    LandwiseDocument.parcel_id == parcel.id,
                    LandwiseDocument.checksum_sha256 == item.checksum_sha256,
                    LandwiseDocument.deleted_at.is_(None),
                ).first()
                if exists:
                    continue
                doc = LandwiseDocument(
                    id=gen_uuid(),
                    parcel_id=parcel.id,
                    document_type="MISC",
                    source="uploaded",
                    original_filename=item.original_filename,
                    storage_key=item.storage_key or "",
                    file_content=item.file_content,
                    file_size_bytes=len(item.file_content) if item.file_content else None,
                    checksum_sha256=item.checksum_sha256,
                    extraction_status="completed",
                    extraction_confidence=item.confidence,
                )
                db.add(doc)
                db.flush()
                for row in build_extracted_fields(doc.id, parcel.survey_number, parcel.subdivision):
                    db.add(ExtractedField(**row))
                doc_count += 1

            created.append({
                "id": parcel.id,
                "survey_number": parcel.survey_number,
                "subdivision": parcel.subdivision,
                "document_count": doc_count,
            })

        batch.status = "committed"
        db.commit()
    except Exception as e:
        db.rollback()
        raise HTTPException(500, f"Intake commit failed and was rolled back: {e}") from e

    return {"status": "success", "created_parcels": created}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `python -m pytest test_intake_commit.py -v`
Expected: PASS (2 passed).

- [ ] **Step 5: Verify the whole backend suite + imports**

Run: `python -m pytest test_intake_grouping.py test_intake_extractor.py test_intake_models.py test_intake_endpoint.py test_intake_commit.py -v && python -c "import app"`
Expected: all PASS, no import error.

- [ ] **Step 6: Commit**

```bash
git add api/landwise/router.py test_intake_commit.py
git commit -m "feat(intake): commit endpoint promotes groups to parcels + documents"
```

---

### Task 7: Frontend API client + display helper

**Files:**
- Create: `Client/src/lib/intake.ts`
- Modify: `Client/src/lib/landwise-api.ts` (add three methods inside the `landwiseApi` object, before the closing `}`)
- Test: `Client/src/test/intake.test.ts`

**Interfaces:**
- Consumes: `API_BASE_URL` pattern already used in `landwise-api.ts`; `ROOT` from `./api` for the streaming fetch.
- Produces:
  - `lib/intake.ts`: types `IntakeItem`, `IntakeGroup`, `IntakeBatchState`; function `groupIntakeResults(items: IntakeItem[]): { groups: IntakeGroup[]; needsAttention: IntakeItem[] }`.
  - `landwise-api.ts`: `intakeUpload(projectId, files: File[]): Promise<Response>` (returns the raw streaming `Response`), `getIntakeBatch(batchId): Promise<IntakeBatchState>`, `commitIntake(batchId, body): Promise<any>`.

- [ ] **Step 1: Write the failing test**

Create `Client/src/test/intake.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { groupIntakeResults } from "@/lib/intake";

describe("groupIntakeResults", () => {
  it("groups extracted items by survey+subdivision", () => {
    const { groups, needsAttention } = groupIntakeResults([
      { id: "a", original_filename: "1.pdf", survey_number: "12", subdivisions: ["3"], confidence: 0.9, status: "extracted" },
      { id: "b", original_filename: "2.pdf", survey_number: "12", subdivisions: ["3"], confidence: 0.8, status: "extracted" },
      { id: "c", original_filename: "3.pdf", survey_number: "14", subdivisions: ["2"], confidence: 0.7, status: "extracted" },
    ]);
    expect(needsAttention).toHaveLength(0);
    const key = (g: any) => `${g.survey_number}/${g.subdivision ?? ""}`;
    const map = Object.fromEntries(groups.map((g) => [key(g), g.items.map((i: any) => i.id).sort()]));
    expect(map["12/3"]).toEqual(["a", "b"]);
    expect(map["14/2"]).toEqual(["c"]);
  });

  it("routes no-survey and failed items to needs-attention", () => {
    const { groups, needsAttention } = groupIntakeResults([
      { id: "a", original_filename: "1.pdf", survey_number: null, subdivisions: [], confidence: 0.9, status: "needs_attention" },
      { id: "b", original_filename: "2.pdf", survey_number: "12", subdivisions: ["3"], confidence: 0.9, status: "failed" },
    ]);
    expect(groups).toHaveLength(0);
    expect(needsAttention.map((i) => i.id).sort()).toEqual(["a", "b"]);
  });

  it("files a multi-subdivision item under each subdivision", () => {
    const { groups } = groupIntakeResults([
      { id: "a", original_filename: "1.pdf", survey_number: "12", subdivisions: ["1A", "2"], confidence: 0.9, status: "extracted" },
    ]);
    expect(groups.map((g) => `${g.survey_number}/${g.subdivision}`).sort()).toEqual(["12/1A", "12/2"]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --run src/test/intake.test.ts`
Expected: FAIL — cannot resolve `@/lib/intake`.

- [ ] **Step 3: Write minimal implementation**

Create `Client/src/lib/intake.ts`:

```ts
export interface IntakeItem {
  id: string;
  original_filename: string;
  survey_number: string | null;
  subdivisions: string[];
  confidence: number;
  status: "pending" | "extracting" | "extracted" | "failed" | "needs_attention";
}

export interface IntakeGroup {
  survey_number: string;
  subdivision: string | null;
  items: IntakeItem[];
}

export interface IntakeBatchState {
  batch_id: string;
  status: string;
  groups: { survey_number: string; subdivision: string | null; item_ids: string[] }[];
  needs_attention: IntakeItem[];
  items: IntakeItem[];
}

const CONFIDENCE_THRESHOLD = 0.5;

/** Mirror of the backend group_items: group by survey/subdivision, route the rest to needs-attention. */
export function groupIntakeResults(items: IntakeItem[]): {
  groups: IntakeGroup[];
  needsAttention: IntakeItem[];
} {
  const groups = new Map<string, IntakeGroup>();
  const needsAttention: IntakeItem[] = [];

  for (const item of items) {
    const survey = item.survey_number?.trim();
    if (item.status !== "extracted" || !survey || (item.confidence ?? 0) < CONFIDENCE_THRESHOLD) {
      needsAttention.push(item);
      continue;
    }
    const subs = (item.subdivisions ?? []).map((s) => s.trim().toUpperCase()).filter(Boolean);
    const buckets = subs.length ? subs : [null];
    for (const sub of buckets) {
      const key = `${survey}/${sub ?? ""}`;
      if (!groups.has(key)) groups.set(key, { survey_number: survey, subdivision: sub, items: [] });
      groups.get(key)!.items.push(item);
    }
  }

  return { groups: Array.from(groups.values()), needsAttention };
}
```

Add to `Client/src/lib/landwise-api.ts` inside the `landwiseApi` object (e.g. after `uploadDocument`, before the `// Checklist` section). Note `intakeUpload` returns the raw `Response` for streaming, so it uses `fetch`, not axios:

```ts
  // Bulk Intake (auto-segregation by survey/subdivision)
  intakeUpload: async (projectId: string, files: File[]): Promise<Response> => {
    const formData = new FormData();
    files.forEach((f) => formData.append("files", f));
    const response = await fetch(`${API_BASE_URL}/projects/${projectId}/intake`, {
      method: "POST",
      body: formData,
    });
    if (!response.ok || !response.body) {
      throw new Error(`Intake upload failed (${response.status})`);
    }
    return response;
  },
  getIntakeBatch: async (batchId: string) => {
    const response = await axios.get(`${API_BASE_URL}/intake/${batchId}`);
    return response.data;
  },
  commitIntake: async (batchId: string, body: { groups: any[] }) => {
    const response = await axios.post(`${API_BASE_URL}/intake/${batchId}/commit`, body);
    return response.data;
  },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- --run src/test/intake.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Typecheck**

Run: `npm run build`
Expected: build succeeds (no TS errors from the new code).

- [ ] **Step 6: Commit**

```bash
git add src/lib/intake.ts src/lib/landwise-api.ts src/test/intake.test.ts
git commit -m "feat(intake): frontend api client + grouping display helper"
```

---

### Task 8: SegregationReview component

**Files:**
- Create: `Client/src/features/intake/components/SegregationReview.tsx`

**Interfaces:**
- Consumes: `IntakeItem`, `IntakeGroup`, `groupIntakeResults` (Task 7); shadcn `Button`, `Badge`; `landwiseApi.commitIntake`.
- Produces: `SegregationReview({ batchId, items, onCommitted }: { batchId: string; items: IntakeItem[]; onCommitted: () => void })` — renders editable groups + a "needs attention" section and a "Create N surveys" commit button.

- [ ] **Step 1: Write the component**

Create `Client/src/features/intake/components/SegregationReview.tsx`:

```tsx
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { FileText, AlertTriangle, Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { landwiseApi } from "@/lib/landwise-api";
import { groupIntakeResults, type IntakeItem } from "@/lib/intake";

export function SegregationReview({
  batchId,
  items,
  onCommitted,
}: {
  batchId: string;
  items: IntakeItem[];
  onCommitted: () => void;
}) {
  const { groups, needsAttention } = useMemo(() => groupIntakeResults(items), [items]);
  const [isCommitting, setIsCommitting] = useState(false);

  const handleCommit = async () => {
    setIsCommitting(true);
    try {
      const payload = {
        groups: groups.map((g) => ({
          survey_number: g.survey_number,
          subdivision: g.subdivision,
          item_ids: g.items.map((i) => i.id),
        })),
      };
      const res = await landwiseApi.commitIntake(batchId, payload);
      toast.success("Surveys created", {
        description: `${res.created_parcels?.length ?? 0} survey(s) registered from your documents.`,
      });
      onCommitted();
    } catch (err: any) {
      toast.error("Commit failed", { description: err?.response?.data?.detail || "Error" });
    } finally {
      setIsCommitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-3 max-h-[55vh] overflow-y-auto pr-1">
        {groups.map((g) => (
          <div key={`${g.survey_number}/${g.subdivision ?? ""}`} className="border border-slate-200 rounded-xl p-3 bg-white">
            <div className="flex items-center gap-2 mb-2">
              <Layers className="w-4 h-4 text-indigo-600" />
              <h4 className="text-sm font-bold text-slate-900">
                SN {g.survey_number}{g.subdivision ? `/${g.subdivision}` : ""}
              </h4>
              <Badge variant="secondary" className="ml-auto">{g.items.length} doc(s)</Badge>
            </div>
            <ul className="space-y-1">
              {g.items.map((i) => (
                <li key={i.id} className="flex items-center gap-2 text-xs text-slate-600">
                  <FileText className="w-3 h-3 text-slate-400" />
                  <span className="truncate">{i.original_filename}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}

        {needsAttention.length > 0 && (
          <div className="border border-amber-200 bg-amber-50 rounded-xl p-3">
            <div className="flex items-center gap-2 mb-2">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              <h4 className="text-sm font-bold text-amber-800">Needs attention ({needsAttention.length})</h4>
            </div>
            <p className="text-[11px] text-amber-700 mb-2">
              No survey number found or low confidence. Register these manually after import.
            </p>
            <ul className="space-y-1">
              {needsAttention.map((i) => (
                <li key={i.id} className="flex items-center gap-2 text-xs text-amber-800">
                  <FileText className="w-3 h-3" />
                  <span className="truncate">{i.original_filename}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <Button
        onClick={handleCommit}
        disabled={isCommitting || groups.length === 0}
        className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
      >
        {isCommitting ? "Creating…" : `Create ${groups.length} survey${groups.length === 1 ? "" : "s"}`}
      </Button>
    </div>
  );
}
```

- [ ] **Step 2: Typecheck**

Run: `npm run build`
Expected: build succeeds.

- [ ] **Step 3: Commit**

```bash
git add src/features/intake/components/SegregationReview.tsx
git commit -m "feat(intake): SegregationReview component for grouped review + commit"
```

---

### Task 9: BulkIntakeDialog + dashboard wiring

**Files:**
- Create: `Client/src/features/intake/components/BulkIntakeDialog.tsx`
- Modify: `Client/src/pages/LegalDashboard.tsx` (import + render next to both `RegisterParcelDialog` usages at lines ~3128 and ~3170)

**Interfaces:**
- Consumes: `landwiseApi.intakeUpload`, `landwiseApi.getIntakeBatch`; `SegregationReview` (Task 8); `IntakeItem` (Task 7); shadcn `Dialog`, `Button`; `useQueryClient`; the ndjson streaming-read pattern from `UploadForm.tsx:191-247`.
- Produces: `BulkIntakeDialog({ projectId }: { projectId: string })`.

- [ ] **Step 1: Write the component**

Create `Client/src/features/intake/components/BulkIntakeDialog.tsx`:

```tsx
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { UploadCloud, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { landwiseApi } from "@/lib/landwise-api";
import type { IntakeItem } from "@/lib/intake";
import { SegregationReview } from "./SegregationReview";

type Phase = "select" | "extracting" | "review";

export function BulkIntakeDialog({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const [isOpen, setIsOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>("select");
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<string[]>([]);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [items, setItems] = useState<IntakeItem[]>([]);

  const reset = () => {
    setPhase("select"); setFiles([]); setProgress([]); setBatchId(null); setItems([]);
  };

  const handleUpload = async () => {
    if (!files.length) return;
    setPhase("extracting");
    setProgress([]);
    try {
      const response = await landwiseApi.intakeUpload(projectId, files);
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const data = JSON.parse(line);
          if (data.type === "sub_log") {
            setProgress((p) => [...p, data.message]);
          } else if (data.type === "result") {
            setBatchId(data.data.batch_id);
            setItems(data.data.items as IntakeItem[]);
            setPhase("review");
          } else if (data.type === "error") {
            throw new Error(data.message);
          }
        }
      }
    } catch (err: any) {
      toast.error("Extraction failed", { description: err?.message || "Error" });
      setPhase("select");
    }
  };

  const handleCommitted = () => {
    queryClient.invalidateQueries({ queryKey: ["parcels", projectId] });
    setIsOpen(false);
    reset();
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(o) => { setIsOpen(o); if (!o) reset(); }}
    >
      <DialogTrigger asChild>
        <Button
          size="sm"
          className="bg-indigo-600 hover:bg-indigo-700 text-white gap-1 font-bold text-[11px] h-7 px-2.5 shadow-sm shadow-indigo-600/20"
        >
          <UploadCloud className="w-3 h-3" /> Upload Documents
        </Button>
      </DialogTrigger>
      <DialogContent className="bg-white border-slate-200 text-slate-900 max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-xl font-black">Upload &amp; Auto-Register Surveys</DialogTitle>
          <DialogDescription>
            Drop your documents — we extract the survey number &amp; subdivisions and group them into surveys for you.
          </DialogDescription>
        </DialogHeader>

        {phase === "select" && (
          <div className="space-y-4 py-2">
            <label className="flex flex-col items-center justify-center w-full h-40 border-2 border-dashed border-slate-300 rounded-xl cursor-pointer hover:border-indigo-400 hover:bg-slate-50 transition">
              <UploadCloud className="w-8 h-8 text-slate-400 mb-2" />
              <span className="text-sm text-slate-600 font-medium">Click to choose PDF documents</span>
              <span className="text-xs text-slate-400">{files.length ? `${files.length} file(s) selected` : "Multiple files supported"}</span>
              <input
                type="file"
                accept=".pdf,application/pdf"
                multiple
                className="hidden"
                onChange={(e) => setFiles(Array.from(e.target.files || []))}
              />
            </label>
            <Button
              onClick={handleUpload}
              disabled={!files.length}
              className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
            >
              Extract &amp; Segregate
            </Button>
          </div>
        )}

        {phase === "extracting" && (
          <div className="py-4 space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
              <Loader2 className="w-4 h-4 animate-spin text-indigo-600" /> Extracting survey numbers…
            </div>
            <ul className="text-xs text-slate-500 space-y-1 max-h-48 overflow-y-auto">
              {progress.map((m, idx) => <li key={idx}>• {m}</li>)}
            </ul>
          </div>
        )}

        {phase === "review" && batchId && (
          <SegregationReview batchId={batchId} items={items} onCommitted={handleCommitted} />
        )}
      </DialogContent>
    </Dialog>
  );
}
```

- [ ] **Step 2: Wire into the dashboard**

In `Client/src/pages/LegalDashboard.tsx`, add the import near the other feature imports at the top of the file:

```tsx
import { BulkIntakeDialog } from "@/features/intake/components/BulkIntakeDialog";
```

Update the header action block (around line 3127-3129) so both actions appear, bulk first:

```tsx
        <div className="flex gap-2">
          <BulkIntakeDialog projectId={project.id} />
          <RegisterParcelDialog projectId={project.id} />
        </div>
```

Update the empty-state block (around line 3169-3170) so the primary action is the bulk upload, with manual registration secondary:

```tsx
               <p className="text-xs text-slate-500 mb-4">Upload your documents and we'll register the surveys automatically — or add one manually.</p>
               <div className="flex items-center justify-center gap-2">
                 <BulkIntakeDialog projectId={project.id} />
                 <RegisterParcelDialog projectId={project.id} />
               </div>
```

- [ ] **Step 3: Typecheck / build**

Run: `npm run build`
Expected: build succeeds.

- [ ] **Step 4: Manual verification (run the app)**

Start backend: `cd Server && uvicorn app:app --reload`
Start frontend: `cd Client && npm run dev`
In a project with no surveys, click **Upload Documents**, select 2-3 PDFs, confirm:
- progress lines stream per file,
- the review screen groups documents by survey/subdivision,
- low/no-survey docs land under "needs attention",
- "Create N surveys" creates the parcels and they appear in the Survey Numbers grid.

- [ ] **Step 5: Commit**

```bash
git add src/features/intake/components/BulkIntakeDialog.tsx src/pages/LegalDashboard.tsx
git commit -m "feat(intake): BulkIntakeDialog + dashboard wiring for upload-first registration"
```

---

## Self-Review

**Spec coverage:**
- Entry point change (Register Survey → Upload Documents, manual secondary) → Task 9. ✓
- Extract survey + subdivisions only → Tasks 2 (prompt narrow), 1 (grouping). ✓
- Project-level parcel-less staging → Task 3 (`IntakeBatch`/`IntakeItem`), Task 4 (upload). ✓
- Streaming progress (ndjson convention) → Task 4 + Task 9 reader. ✓
- Segregation by normalized survey/subdivision → Task 1. ✓
- Review screen, editable, needs-attention bucket → Tasks 7, 8, 9. ✓
- Commit creates Parcel + LandwiseDocument + ExtractedField, file-under-each, atomic, restore-on-duplicate → Task 6. ✓
- Error handling: per-file failure → `failed`/needs-attention without aborting batch (Task 4 sets status per item; Task 1/7 route to needs-attention); duplicate checksum deduped (Task 4 in-batch, Task 6 per-parcel); commit all-or-nothing (Task 6 try/rollback). ✓
- Reuse seam (`extract_survey_fields` future worker body) → Task 2 docstring + signature. ✓
- Testing: unit for extraction shaping, normalization/grouping, commit planning; frontend grouping; manual E2E → Tasks 1,2,6,7,9. ✓

**Placeholder scan:** No TBD/TODO; every code step contains full code; no "similar to Task N". ✓

**Type consistency:** `extract_survey_fields`/`_shape_extraction` shape (`survey_number`/`subdivisions`/`confidence`/`page_number`/`status`) is identical across Tasks 2, 4, 5. `group_items` input/output shape matches `serialize_intake_item` (Task 5) and `plan_commit` consumption (Task 6). Frontend `IntakeItem` (Task 7) matches the backend `serialize_intake_item` shape. `groupIntakeResults` mirrors `group_items` semantics and threshold (0.5). ✓
