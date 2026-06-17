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
