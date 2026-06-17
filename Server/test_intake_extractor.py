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
