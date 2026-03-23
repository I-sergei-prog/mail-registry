"""Оценка сохранённых правил фильтрации для записей реестра."""

from __future__ import annotations

import json
from typing import Any

from models import FileRecord, Letter


def _norm(s: Any) -> str:
    if s is None:
        return ""
    return str(s).strip().lower()


def _get_letter_value(letter: Letter, field: str) -> Any:
    if field in {
        "id",
        "direction",
        "registry_number",
        "registered_at",
        "document_date",
        "counterparty",
        "subject",
        "external_ref",
        "channel",
        "status",
        "notes",
        "linked_letter_id",
    }:
        return getattr(letter, field, None)
    cf = letter.custom_fields or {}
    return cf.get(field)


def _get_file_value(rec: FileRecord, field: str) -> Any:
    if field in {
        "id",
        "direction",
        "registry_number",
        "registered_at",
        "title",
        "file_names",
        "counterparty",
        "notes",
        "storage_ref",
        "letter_id",
    }:
        return getattr(rec, field, None)
    cf = rec.custom_fields or {}
    return cf.get(field)


def _apply_op(actual: Any, op: str, expected: Any) -> bool:
    op = (op or "eq").lower()
    if op == "eq":
        if actual is None and (expected is None or expected == ""):
            return True
        return str(actual) == str(expected)
    if op == "neq":
        if actual is None and (expected is None or expected == ""):
            return False
        return str(actual) != str(expected)
    if op == "contains":
        return _norm(expected) in _norm(actual)
    if op == "startswith":
        return _norm(actual).startswith(_norm(expected))
    if op == "endswith":
        return _norm(actual).endswith(_norm(expected))
    if op == "empty":
        v = actual
        if v is None:
            return True
        if isinstance(v, str) and not v.strip():
            return True
        return False
    if op == "not_empty":
        return not _apply_op(actual, "empty", None)
    if op == "in":
        if not isinstance(expected, list):
            return False
        av = str(actual) if actual is not None else ""
        return av in [str(x) for x in expected]
    if op == "gt":
        try:
            return float(actual) > float(expected)  # type: ignore[arg-type]
        except (TypeError, ValueError):
            return str(actual) > str(expected)
    if op == "lt":
        try:
            return float(actual) < float(expected)  # type: ignore[arg-type]
        except (TypeError, ValueError):
            return str(actual) < str(expected)
    return _norm(actual) == _norm(expected)


def letter_matches_rules(letter: Letter, rules: list[dict[str, Any]]) -> bool:
    for r in rules:
        field = r.get("field")
        if not field:
            continue
        op = r.get("op", "eq")
        expected = r.get("value")
        actual = _get_letter_value(letter, str(field))
        if not _apply_op(actual, str(op), expected):
            return False
    return True


def file_matches_rules(rec: FileRecord, rules: list[dict[str, Any]]) -> bool:
    for r in rules:
        field = r.get("field")
        if not field:
            continue
        op = r.get("op", "eq")
        expected = r.get("value")
        actual = _get_file_value(rec, str(field))
        if not _apply_op(actual, str(op), expected):
            return False
    return True


def parse_rules_json(raw: str) -> list[dict[str, Any]]:
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return []
    if not isinstance(data, list):
        return []
    out: list[dict[str, Any]] = []
    for item in data:
        if isinstance(item, dict):
            out.append(item)
    return out
