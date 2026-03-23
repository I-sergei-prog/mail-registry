import re
import unicodedata

from config_defaults import (
    BUILTIN_FIELD_TYPES,
    DEFAULT_BUILTIN_LABELS,
    DEFAULT_FILE_LABELS,
    FILE_BUILTIN_FIELD_TYPES,
    default_file_fields,
    default_ui_config,
)

CUSTOM_KEY_RE = re.compile(r"^extra_[a-z0-9_]{1,48}$")
LIST_NAME_RE = re.compile(r"^[a-z][a-z0-9_]{0,31}$")
FORM_WIDTHS = frozenset({"full", "half", "third"})
FILE_STRING_KEYS = frozenset({"counterparty", "file_names", "notes"})
# Типы для своих полей (extra_*). Должны совпадать с letter_validate и UI.
ALLOWED_CUSTOM_FIELD_TYPES = frozenset(
    {"text", "textarea", "date", "number", "select", "link", "path"}
)

# Синонимы и опечатки → каноническое имя типа
_CUSTOM_TYPE_ALIASES = {
    "local_path": "path",
    "filepath": "path",
    "file_path": "path",
}


def _norm_custom_field_type(raw: object) -> str:
    """Нормализация type из JSON: пробелы, невидимые символы, NFKC, алиасы."""
    t = unicodedata.normalize("NFKC", str(raw or "text")).strip().lower()
    for z in ("\u200b", "\u200c", "\u200d", "\ufeff"):
        t = t.replace(z, "")
    t = _CUSTOM_TYPE_ALIASES.get(t, t)
    return t


def _norm_label(s: str) -> str:
    t = (s or "").strip()
    if len(t) > 200:
        t = t[:200]
    return t


def validate_ui_config(data: dict) -> dict:
    """Возвращает нормализованный конфиг или бросает ValueError."""
    if not isinstance(data, dict):
        raise ValueError("Некорректный формат")

    lists_raw = data.get("lists")
    if not isinstance(lists_raw, dict):
        raise ValueError("Списки (lists) должны быть объектом")
    lists: dict[str, list[dict[str, str]]] = {}
    for list_name, items in lists_raw.items():
        if not isinstance(list_name, str) or not LIST_NAME_RE.match(list_name):
            raise ValueError(f"Недопустимое имя списка: {list_name!r}")
        if not isinstance(items, list) or not items:
            raise ValueError(f"Список «{list_name}» не должен быть пустым")
        seen = set()
        norm_items = []
        for it in items:
            if not isinstance(it, dict):
                raise ValueError(f"Элемент списка «{list_name}» должен быть объектом")
            v = str(it.get("value", "")).strip()
            lab = _norm_label(str(it.get("label", "")))
            if not v or not lab:
                raise ValueError(f"В списке «{list_name}» укажите value и label")
            if v in seen:
                raise ValueError(f"Дублируется value «{v}» в списке «{list_name}»")
            seen.add(v)
            norm_items.append({"value": v[:128], "label": lab})
        lists[list_name] = norm_items

    if "channel" not in lists or "status" not in lists:
        raise ValueError("Обязательны списки channel и status")

    fields_raw = data.get("fields")
    if not isinstance(fields_raw, list):
        raise ValueError("Поле fields должно быть массивом")

    builtin_seen = set()
    custom_keys = set()
    fields_out = []

    for i, f in enumerate(fields_raw):
        if not isinstance(f, dict):
            raise ValueError(f"Поле #{i + 1}: ожидается объект")
        key = str(f.get("key", "")).strip()
        if not key:
            raise ValueError(f"Поле #{i + 1}: пустой key")

        is_builtin = key in BUILTIN_FIELD_TYPES
        if is_builtin:
            if key in builtin_seen:
                raise ValueError(f"Ключ «{key}» повторяется")
            builtin_seen.add(key)
            base = BUILTIN_FIELD_TYPES[key]
            if key in ("counterparty", "subject", "external_ref", "notes"):
                ot = str(f.get("type", "")).strip()
                if ot not in ("text", "textarea"):
                    ot = base if base in ("text", "textarea") else "text"
                ftype = ot
            else:
                ftype = base
            options_list = None
            if ftype == "select":
                options_list = "channel" if key == "channel" else "status"
        else:
            if not CUSTOM_KEY_RE.match(key):
                raise ValueError(
                    f"Ключ «{key}»: стандартные поля — из системного набора; свои — в формате extra_имя (латиница)"
                )
            if key in custom_keys:
                raise ValueError(f"Ключ «{key}» повторяется")
            custom_keys.add(key)
            ftype = _norm_custom_field_type(f.get("type", "text"))
            if ftype not in ALLOWED_CUSTOM_FIELD_TYPES:
                raise ValueError(f"Поле «{key}»: недопустимый type «{ftype}»")
            options_list = f.get("options_list")
            if ftype == "select":
                options_list = str(options_list or "").strip()
                if not options_list or options_list not in lists:
                    raise ValueError(
                        f"Поле «{key}»: для type=select укажите options_list из существующего списка"
                    )
            else:
                options_list = None

        label = _norm_label(str(f.get("label", "")))
        if not label:
            label = DEFAULT_BUILTIN_LABELS.get(key, key)

        required = bool(f.get("required", False))
        show_form = bool(f.get("show_form", True))
        show_table = bool(f.get("show_table", True))

        fw = str(f.get("form_width", "full")).strip().lower()
        if fw not in FORM_WIDTHS:
            fw = "full"

        entry = {
            "key": key,
            "builtin": is_builtin,
            "label": label,
            "type": ftype,
            "required": required,
            "show_form": show_form,
            "show_table": show_table,
            "form_width": fw,
        }
        if options_list is not None:
            entry["options_list"] = options_list
        fields_out.append(entry)

    file_fields_out = _validate_file_fields_with_lists(data.get("file_fields"), lists)

    return {"fields": fields_out, "lists": lists, "file_fields": file_fields_out}


def _default_file_field_dict(key: str) -> dict:
    ft = FILE_BUILTIN_FIELD_TYPES[key]
    label = DEFAULT_FILE_LABELS.get(key, key)
    req = key in {"direction", "registered_at", "title", "counterparty"}
    return {
        "key": key,
        "builtin": True,
        "label": label,
        "type": ft,
        "required": req,
        "show_form": key != "registry_number",
        "show_table": True,
        "form_width": "full",
    }


def _validate_file_fields_with_lists(
    fields_raw: object, lists: dict[str, list[dict[str, str]]]
) -> list[dict]:
    if fields_raw is None or (isinstance(fields_raw, list) and len(fields_raw) == 0):
        return default_file_fields()
    if not isinstance(fields_raw, list):
        raise ValueError("file_fields должно быть массивом")

    builtin_seen: set[str] = set()
    custom_keys: set[str] = set()
    fields_out: list[dict] = []

    for i, f in enumerate(fields_raw):
        if not isinstance(f, dict):
            raise ValueError(f"file_fields[{i}]: ожидается объект")
        key = str(f.get("key", "")).strip()
        if not key:
            raise ValueError(f"file_fields[{i}]: пустой key")

        is_builtin = key in FILE_BUILTIN_FIELD_TYPES
        if is_builtin:
            if key in builtin_seen:
                raise ValueError(f"Ключ файла «{key}» повторяется")
            builtin_seen.add(key)
            base = FILE_BUILTIN_FIELD_TYPES[key]
            if key in FILE_STRING_KEYS:
                ot = str(f.get("type", "")).strip()
                if ot not in ("text", "textarea"):
                    ot = base if base in ("text", "textarea") else "text"
                ftype = ot
            else:
                ftype = base
            options_list = None
        else:
            if not CUSTOM_KEY_RE.match(key):
                raise ValueError(
                    f"Ключ «{key}»: стандартные поля — из набора реестра файлов; свои — в формате extra_имя (латиница)"
                )
            if key in custom_keys:
                raise ValueError(f"Ключ «{key}» повторяется")
            custom_keys.add(key)
            ftype = _norm_custom_field_type(f.get("type", "text"))
            if ftype not in ALLOWED_CUSTOM_FIELD_TYPES:
                raise ValueError(f"Поле файла «{key}»: недопустимый type «{ftype}»")
            options_list = f.get("options_list")
            if ftype == "select":
                options_list = str(options_list or "").strip()
                if not options_list or options_list not in lists:
                    raise ValueError(
                        f"Поле файла «{key}»: для type=select укажите options_list из существующего списка"
                    )
            else:
                options_list = None

        label = _norm_label(str(f.get("label", "")))
        if not label:
            label = DEFAULT_FILE_LABELS.get(key, key) if is_builtin else key

        required = bool(f.get("required", False))
        show_table = bool(f.get("show_table", True))
        if is_builtin and key == "registry_number":
            show_form = False
        else:
            show_form = bool(f.get("show_form", True))

        fw = str(f.get("form_width", "full")).strip().lower()
        if fw not in FORM_WIDTHS:
            fw = "full"

        entry: dict = {
            "key": key,
            "builtin": is_builtin,
            "label": label,
            "type": ftype,
            "required": required,
            "show_form": show_form,
            "show_table": show_table,
            "form_width": fw,
        }
        if options_list is not None:
            entry["options_list"] = options_list
        fields_out.append(entry)

    return fields_out


def merge_with_defaults_on_error(data: dict) -> dict:
    try:
        return validate_ui_config(data)
    except ValueError:
        return default_ui_config()
