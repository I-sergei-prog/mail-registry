import hashlib
import json
import secrets
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from config_defaults import default_file_fields, default_ui_config
from models import AppSetting, Project

KEY_PASSWORD_HASH = "admin_password_hash"
KEY_UI_CONFIG = "ui_config"

DEFAULT_ADMIN_PASSWORD = "1234"


def _hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 310_000)
    return salt.hex() + ":" + dk.hex()


def verify_password(password: str, stored: str) -> bool:
    try:
        salt_hex, hash_hex = stored.split(":", 1)
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 310_000)
        return secrets.compare_digest(dk, expected)
    except (ValueError, AttributeError):
        return False


def get_setting(db: Session, key: str) -> str | None:
    row = db.get(AppSetting, key)
    return row.value if row else None


def set_setting(db: Session, key: str, value: str) -> None:
    row = db.get(AppSetting, key)
    if row:
        row.value = value
    else:
        db.add(AppSetting(key=key, value=value))
    db.commit()


def ensure_bootstrap(db: Session) -> None:
    if get_setting(db, KEY_PASSWORD_HASH) is None:
        set_setting(db, KEY_PASSWORD_HASH, _hash_password(DEFAULT_ADMIN_PASSWORD))

    n = db.scalar(select(func.count()).select_from(Project))
    if n == 0:
        raw = get_setting(db, KEY_UI_CONFIG)
        cfg_json: str
        if raw:
            try:
                json.loads(raw)
                cfg_json = raw
            except json.JSONDecodeError:
                cfg_json = json.dumps(default_ui_config(), ensure_ascii=False)
        else:
            cfg_json = json.dumps(default_ui_config(), ensure_ascii=False)
        db.add(
            Project(
                name="По умолчанию",
                slug="default",
                ui_config=cfg_json,
            )
        )
        db.commit()


def _parse_ui(raw: str) -> dict[str, Any]:
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return default_ui_config()
    if not isinstance(data, dict):
        return default_ui_config()
    if "fields" not in data or "lists" not in data:
        return default_ui_config()
    ff = data.get("file_fields")
    if not isinstance(ff, list) or len(ff) == 0:
        data = {**data, "file_fields": default_file_fields()}
    return data


def get_ui_config(db: Session, project_id: int = 1) -> dict[str, Any]:
    proj = db.get(Project, project_id)
    if proj:
        return _parse_ui(proj.ui_config)
    raw = get_setting(db, KEY_UI_CONFIG)
    if raw:
        return _parse_ui(raw)
    return default_ui_config()


def save_ui_config(db: Session, project_id: int, data: dict[str, Any]) -> None:
    proj = db.get(Project, project_id)
    if not proj:
        raise ValueError("Проект не найден")
    proj.ui_config = json.dumps(data, ensure_ascii=False)
    db.commit()


def change_admin_password(db: Session, new_password: str) -> None:
    if len(new_password) < 4:
        raise ValueError("Пароль не короче 4 символов")
    set_setting(db, KEY_PASSWORD_HASH, _hash_password(new_password))
