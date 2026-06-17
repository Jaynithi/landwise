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
