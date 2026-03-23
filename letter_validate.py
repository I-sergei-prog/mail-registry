from datetime import date, datetime, timezone
from typing import Any

from fastapi import HTTPException

from config_defaults import BUILTIN_FIELD_TYPES
from models import Letter


def _allowed_values(lists: dict, list_name: str) -> set[str]:
    items = lists.get(list_name) or []
    return {str(x.get("value")) for x in items if isinstance(x, dict) and x.get("value") is not None}


def _first_list_value(lists: dict, name: str) -> str:
    items = lists.get(name) or []
    if not items:
        return ""
    v = items[0].get("value")
    return str(v) if v is not None else ""


def _db_defaults(lists: dict) -> dict[str, Any]:
    ch = _first_list_value(lists, "channel") or "email"
    st = _first_list_value(lists, "status") or "registered"
    return {
        "direction": "incoming",
        "registered_at": datetime.now(timezone.utc).replace(tzinfo=None),
        "document_date": None,
        "counterparty": "—",
        "subject": "—",
        "external_ref": None,
        "notes": None,
        "channel": ch,
        "status": st,
        "linked_letter_id": None,
    }


def validate_letter_payload(
    cfg: dict,
    data: dict[str, Any],
    *,
    preserve_from: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Проверка по ui_config. Поля, которых нет в конфиге, при сохранении берутся из preserve_from (строка БД)
    или из значений по умолчанию (новая запись).
    """
    fields = cfg.get("fields") or []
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
        is_builtin_col = key in BUILTIN_FIELD_TYPES
        if is_builtin_col:
            ftype = BUILTIN_FIELD_TYPES[key]
        else:
            ftype = str(f.get("type", "text")).strip().lower()
        required = bool(f.get("required"))
        # Обязательность только для полей, реально показанных в карточке (иначе клиент не шлёт значение).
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
            elif key == "document_date":
                if empty or val == "":
                    out[key] = None
                elif isinstance(val, date):
                    out[key] = val
                else:
                    try:
                        out[key] = date.fromisoformat(str(val)[:10])
                    except ValueError as e:
                        raise HTTPException(status_code=400, detail="Некорректная дата документа") from e
            elif key in ("counterparty", "subject"):
                s = (str(val) if val is not None else "").strip()
                if not s:
                    if need_input:
                        raise HTTPException(status_code=400, detail=f"Заполните «{label}»")
                    continue
                max_l = 512 if key == "counterparty" else 1024
                if len(s) > max_l:
                    raise HTTPException(status_code=400, detail=f"Слишком длинное поле «{label}»")
                out[key] = s
            elif key == "external_ref":
                s = (str(val) if val is not None else "").strip()
                out[key] = s[:256] if s else None
            elif key == "notes":
                s = (str(val) if val is not None else "").strip()
                out[key] = s if s else None
            elif key == "channel":
                s = (str(val) if val is not None else "").strip()
                allowed = _allowed_values(lists, "channel")
                if not allowed:
                    raise HTTPException(status_code=500, detail="Список каналов пуст")
                if not s:
                    if need_input:
                        raise HTTPException(status_code=400, detail=f"Укажите «{label}»")
                    continue
                if s not in allowed:
                    raise HTTPException(status_code=400, detail="Недопустимое значение канала")
                out[key] = s
            elif key == "status":
                s = (str(val) if val is not None else "").strip()
                allowed = _allowed_values(lists, "status")
                if not allowed:
                    raise HTTPException(status_code=500, detail="Список статусов пуст")
                if not s:
                    if need_input:
                        raise HTTPException(status_code=400, detail=f"Укажите «{label}»")
                    continue
                if s not in allowed:
                    raise HTTPException(status_code=400, detail="Недопустимое значение статуса")
                out[key] = s
            elif key == "linked_letter_id":
                if val is None or val == "":
                    out[key] = None
                else:
                    try:
                        out[key] = int(val)
                    except (TypeError, ValueError) as e:
                        raise HTTPException(status_code=400, detail="Связь: целое число") from e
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
        if k and k not in BUILTIN_FIELD_TYPES and k not in custom_out:
            custom_out[k] = None

    result = _db_defaults(lists)
    result.update(out)

    if preserve_from:
        for k in BUILTIN_FIELD_TYPES:
            if k not in out and k in preserve_from:
                result[k] = preserve_from[k]
    custom_final: dict[str, Any] = {}
    for f in fields:
        fk = f.get("key")
        if fk and fk not in BUILTIN_FIELD_TYPES:
            custom_final[fk] = custom_out.get(fk)
    result["custom_fields"] = custom_final
    return result


def letter_to_payload(row: Letter) -> dict[str, Any]:
    return {
        "direction": row.direction,
        "registered_at": row.registered_at,
        "document_date": row.document_date,
        "counterparty": row.counterparty,
        "subject": row.subject,
        "external_ref": row.external_ref,
        "channel": row.channel,
        "status": row.status,
        "notes": row.notes,
        "linked_letter_id": row.linked_letter_id,
        "custom_fields": dict(row.custom_fields or {}),
    }


def merge_patch_payload(existing: dict[str, Any], patch: dict[str, Any]) -> dict[str, Any]:
    m = {**existing}
    for k, v in patch.items():
        if k == "custom_fields" and isinstance(v, dict):
            base = dict(existing.get("custom_fields") or {})
            base.update(v)
            m["custom_fields"] = base
        else:
            m[k] = v
    return m
