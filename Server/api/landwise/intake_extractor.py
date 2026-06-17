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
