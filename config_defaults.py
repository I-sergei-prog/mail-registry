"""Значения по умолчанию для настроек UI и справочников."""

import json

DEFAULT_LISTS: dict[str, list[dict[str, str]]] = {
    "channel": [
        {"value": "email", "label": "E-mail"},
        {"value": "post", "label": "Почта"},
        {"value": "edo", "label": "ЭДО"},
        {"value": "courier", "label": "Курьер / лично"},
        {"value": "other", "label": "Иное"},
    ],
    "status": [
        {"value": "registered", "label": "Зарегистрировано"},
        {"value": "in_progress", "label": "В работе"},
        {"value": "answered", "label": "Ответ дан"},
        {"value": "closed", "label": "Закрыто"},
        {"value": "escalation", "label": "Эскалация"},
    ],
}

# Базовый тип встроенного поля; для counterparty/subject/external_ref/notes в UI можно выбрать text или textarea.
BUILTIN_FIELD_TYPES: dict[str, str] = {
    "direction": "direction",
    "registered_at": "datetime",
    "document_date": "date",
    "counterparty": "text",
    "subject": "textarea",
    "external_ref": "text",
    "channel": "select",
    "status": "select",
    "linked_letter_id": "number",
    "notes": "textarea",
}

# Порядок полей в форме и таблице по умолчанию
BUILTIN_FIELD_ORDER: list[str] = [
    "direction",
    "registered_at",
    "document_date",
    "counterparty",
    "subject",
    "external_ref",
    "channel",
    "status",
    "linked_letter_id",
    "notes",
]

DEFAULT_BUILTIN_LABELS: dict[str, str] = {
    "direction": "Направление",
    "registered_at": "Дата и время регистрации",
    "document_date": "Дата документа (у контрагента)",
    "counterparty": "От кого / кому (контрагент)",
    "subject": "Тема или краткое содержание",
    "external_ref": "Исходящий № контрагента (если есть)",
    "channel": "Канал",
    "status": "Статус",
    "linked_letter_id": "ID связанной записи (ответ на входящее и т.п.)",
    "notes": "Примечания",
}

REQUIRED_BUILTIN_KEYS = frozenset({"direction", "registered_at", "counterparty", "subject"})

# --- Поля реестра файлов (только встроенные колонки FileRecord) ---
FILE_BUILTIN_FIELD_TYPES: dict[str, str] = {
    "registry_number": "text",
    "direction": "direction",
    "registered_at": "datetime",
    "title": "text",
    "file_names": "textarea",
    "counterparty": "text",
    "storage_ref": "text",
    "letter_id": "number",
    "notes": "textarea",
}

FILE_BUILTIN_FIELD_ORDER: list[str] = [
    "registry_number",
    "direction",
    "registered_at",
    "title",
    "file_names",
    "counterparty",
    "storage_ref",
    "letter_id",
    "notes",
]

DEFAULT_FILE_LABELS: dict[str, str] = {
    "registry_number": "Рег. №",
    "direction": "Тип",
    "registered_at": "Дата регистрации",
    "title": "Название / пакет",
    "file_names": "Файлы (перечень)",
    "counterparty": "От кого / кому",
    "storage_ref": "Где хранится",
    "letter_id": "Связь с письмом (ID)",
    "notes": "Примечания",
}

# Обязательные поля по умолчанию (фактически проверяются в file_validate)
REQUIRED_FILE_KEYS = frozenset({"direction", "registered_at", "title", "counterparty"})


def default_fields() -> list[dict]:
    out = []
    for key in BUILTIN_FIELD_ORDER:
        if key not in BUILTIN_FIELD_TYPES:
            continue
        out.append(
            {
                "key": key,
                "builtin": True,
                "label": DEFAULT_BUILTIN_LABELS.get(key, key),
                "required": key in REQUIRED_BUILTIN_KEYS,
                "show_form": True,
                "show_table": key != "notes",
                "form_width": "full",
            }
        )
    return out


def default_file_fields() -> list[dict]:
    out = []
    for key in FILE_BUILTIN_FIELD_ORDER:
        if key not in FILE_BUILTIN_FIELD_TYPES:
            continue
        ft = FILE_BUILTIN_FIELD_TYPES[key]
        out.append(
            {
                "key": key,
                "builtin": True,
                "type": ft,
                "label": DEFAULT_FILE_LABELS.get(key, key),
                "required": key in REQUIRED_FILE_KEYS,
                "show_form": key != "registry_number",
                "show_table": True,
                "form_width": "full",
            }
        )
    return out


def default_ui_config() -> dict:
    return {
        "fields": default_fields(),
        "lists": json.loads(json.dumps(DEFAULT_LISTS)),
        "file_fields": default_file_fields(),
    }


def attach_config_meta(cfg: dict) -> dict:
    """Добавляет meta для UI (список стандартных полей)."""
    from config_validate import ALLOWED_CUSTOM_FIELD_TYPES

    return {
        **cfg,
        "meta": {
            "builtin_field_order": list(BUILTIN_FIELD_ORDER),
            "builtin_labels": dict(DEFAULT_BUILTIN_LABELS),
            "builtin_types": dict(BUILTIN_FIELD_TYPES),
            "allowed_custom_field_types": sorted(ALLOWED_CUSTOM_FIELD_TYPES),
            "file_field_order": list(FILE_BUILTIN_FIELD_ORDER),
            "file_labels": dict(DEFAULT_FILE_LABELS),
            "file_builtin_types": dict(FILE_BUILTIN_FIELD_TYPES),
        },
    }
