"""Проверка данных записи файла по ui_config.file_fields (как validate_letter_payload для писем)."""

from datetime import date, datetime, timezone
from typing import Any

from fastapi import HTTPException

from config_defaults import FILE_BUILTIN_FIELD_TYPES
from models import FileRecord


def _allowed_values(lists: dict, list_name: str) -> set[str]:
    items = lists.get(list_name) or []
    return {str(x.get("value")) for x in items if isinstance(x, dict) and x.get("value") is not None}


def _db_defaults_file() -> dict[str, Any]:
    return {
        "direction": "incoming",
        "registered_at": datetime.now(timezone.utc).replace(tzinfo=None),
        "title": "—",
        "file_names": "",
        "counterparty": "—",
        "notes": None,
        "storage_ref": None,
        "letter_id": None,
    }


def validate_file_record(
    cfg: dict,
    data: dict[str, Any],
    *,
    preserve_from: dict[str, Any] | None = None,
) -> dict[str, Any]:
    fields = cfg.get("file_fields") or []
    lists = cfg.get("lists") or {}

    custom_in = data.get("custom_fields")
    if custom_in is None:
        custom_in = {}
    if not isinstance(custom_in, dict):
        raise HTTPException(status_code=400, detail="custom_fields должен быть объектом")

    out: dict[str, Any] = {}
    custom_out: dict[str, Any] = {}

    for f in fields:
        key = f.get("key")
        if not key:
            continue
        if key == "registry_number":
            continue

        is_builtin_col = key in FILE_BUILTIN_FIELD_TYPES
        if is_builtin_col:
            ftype = FILE_BUILTIN_FIELD_TYPES[key]
        else:
            ftype = str(f.get("type", "text")).strip().lower()

        required = bool(f.get("required"))
        in_form = f.get("show_form", True) is not False
        need_input = required and in_form
        label = f.get("label") or key

        if is_builtin_col:
            val = data.get(key)
            empty = val is None or (isinstance(val, str) and not str(val).strip())

            if key == "direction":
                if not empty and val not in ("incoming", "outgoing"):
                    raise HTTPException(status_code=400, detail="Направление: входящее или исходящее")
                if empty:
                    if need_input:
                        raise HTTPException(status_code=400, detail=f"Укажите «{label}»")
                    continue
                out[key] = val
            elif key == "registered_at":
                if empty:
                    if need_input:
                        raise HTTPException(status_code=400, detail=f"Укажите «{label}»")
                    continue
                if isinstance(val, datetime):
                    out[key] = val
                else:
                    try:
                        out[key] = datetime.fromisoformat(str(val).replace("Z", "+00:00")).replace(
                            tzinfo=None
                        )
                    except ValueError as e:
                        raise HTTPException(status_code=400, detail="Некорректная дата регистрации") from e
            elif key == "letter_id":
                if val is None or val == "":
                    out[key] = None
                else:
                    try:
                        out[key] = int(val)
                    except (TypeError, ValueError) as e:
                        raise HTTPException(status_code=400, detail=f"«{label}»: целое число или пусто") from e
            elif key in ("title", "file_names", "counterparty"):
                s = (str(val) if val is not None else "").strip()
                if not s:
                    if need_input:
                        raise HTTPException(status_code=400, detail=f"Заполните «{label}»")
                    continue
                max_l = 8000 if key == "file_names" else 512
                if len(s) > max_l:
                    raise HTTPException(status_code=400, detail=f"Слишком длинное поле «{label}»")
                out[key] = s
            elif key == "notes":
                s = (str(val) if val is not None else "").strip()
                out[key] = s if s else None
            elif key == "storage_ref":
                s = (str(val) if val is not None else "").strip()
                out[key] = s[:512] if s else None
        else:
            val = custom_in.get(key)
            empty = val is None or (isinstance(val, str) and not str(val).strip())
            if need_input and empty:
                raise HTTPException(status_code=400, detail=f"Заполните «{label}»")
            if empty:
                custom_out[key] = None
                continue
            if ftype == "text":
                s = str(val).strip()
                if len(s) > 512:
                    raise HTTPException(status_code=400, detail=f"Поле «{label}» слишком длинное")
                custom_out[key] = s
            elif ftype == "textarea":
                s = str(val).strip()
                if len(s) > 4096:
                    raise HTTPException(status_code=400, detail=f"Поле «{label}» слишком длинное")
                custom_out[key] = s
            elif ftype == "number":
                try:
                    custom_out[key] = int(val)
                except (TypeError, ValueError) as e:
                    raise HTTPException(status_code=400, detail=f"«{label}»: целое число") from e
            elif ftype == "date":
                try:
                    date.fromisoformat(str(val)[:10])
                except ValueError as e:
                    raise HTTPException(status_code=400, detail=f"«{label}»: некорректная дата") from e
                custom_out[key] = str(val)[:10]
            elif ftype == "select":
                opt_list = str(f.get("options_list") or "")
                s = str(val).strip()
                allowed = _allowed_values(lists, opt_list)
                if s not in allowed:
                    raise HTTPException(status_code=400, detail=f"Недопустимое значение «{label}»")
                custom_out[key] = s
            elif ftype == "link":
                s = str(val).strip()
                if len(s) > 2048:
                    raise HTTPException(status_code=400, detail=f"Поле «{label}»: ссылка слишком длинная")
                custom_out[key] = s
            elif ftype == "path":
                s = str(val).strip()
                if len(s) > 4096:
                    raise HTTPException(status_code=400, detail=f"Поле «{label}»: путь слишком длинный")
                custom_out[key] = s
            else:
                custom_out[key] = val

    for f in fields:
        k = f.get("key")
        if k and k not in FILE_BUILTIN_FIELD_TYPES and k not in custom_out:
            custom_out[k] = None

    result = _db_defaults_file()
    result.update(out)

    if preserve_from:
        for k in FILE_BUILTIN_FIELD_TYPES:
            if k == "registry_number":
                continue
            if k not in out and k in preserve_from:
                result[k] = preserve_from[k]

    custom_final: dict[str, Any] = {}
    for f in fields:
        fk = f.get("key")
        if fk and fk not in FILE_BUILTIN_FIELD_TYPES:
            custom_final[fk] = custom_out.get(fk)
    result["custom_fields"] = custom_final
    return result


def file_row_to_dict(row: FileRecord) -> dict[str, Any]:
    return {
        "direction": row.direction,
        "registered_at": row.registered_at,
        "title": row.title,
        "file_names": row.file_names,
        "counterparty": row.counterparty,
        "notes": row.notes,
        "storage_ref": row.storage_ref,
        "letter_id": row.letter_id,
        "custom_fields": dict(row.custom_fields or {}),
    }


def merge_patch_file(existing: dict[str, Any], patch: dict[str, Any]) -> dict[str, Any]:
    m = {**existing}
    for k, v in patch.items():
        if k == "custom_fields" and isinstance(v, dict):
            base = dict(existing.get("custom_fields") or {})
            base.update(v)
            m["custom_fields"] = base
        else:
            m[k] = v
    return m
