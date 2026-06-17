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
