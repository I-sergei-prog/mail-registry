from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from config_defaults import attach_config_meta
from config_validate import validate_ui_config
from database import get_db
from deps import require_admin
from models import Project
from settings_store import (
    KEY_PASSWORD_HASH,
    change_admin_password,
    get_setting,
    get_ui_config,
    save_ui_config,
    verify_password,
)

router = APIRouter(prefix="/api/admin", tags=["admin"])


def _admin_dep(request: Request) -> None:
    require_admin(request)


class LoginBody(BaseModel):
    password: str = Field(..., min_length=1)


class PasswordChangeBody(BaseModel):
    old_password: str = Field(..., min_length=1)
    new_password: str = Field(..., min_length=4)


class UIConfigIn(BaseModel):
    fields: list[Any]
    lists: dict[str, Any]
    file_fields: list[Any] | None = None


@router.get("/me")
def admin_me(request: Request) -> dict:
    return {"admin": bool(request.session.get("admin"))}


@router.post("/login")
def admin_login(request: Request, body: LoginBody, db: Session = Depends(get_db)):
    stored = get_setting(db, KEY_PASSWORD_HASH)
    if not stored or not verify_password(body.password, stored):
        raise HTTPException(status_code=401, detail="Неверный пароль")
    request.session["admin"] = True
    return {"ok": True}


@router.post("/logout")
def admin_logout(request: Request):
    request.session.clear()
    return {"ok": True}


@router.get("/config", dependencies=[Depends(_admin_dep)])
def admin_get_config(
    project_id: int = Query(1, ge=1),
    db: Session = Depends(get_db),
) -> dict:
    if db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Проект не найден")
    return attach_config_meta(get_ui_config(db, project_id))


@router.put("/config", dependencies=[Depends(_admin_dep)])
def admin_put_config(
    body: UIConfigIn,
    project_id: int = Query(1, ge=1),
    db: Session = Depends(get_db),
) -> dict:
    if db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Проект не найден")
    try:
        normalized = validate_ui_config(
            {"fields": body.fields, "lists": body.lists, "file_fields": body.file_fields}
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    save_ui_config(db, project_id, normalized)
    return attach_config_meta(normalized)


@router.post("/password", dependencies=[Depends(_admin_dep)])
def admin_change_password(body: PasswordChangeBody, db: Session = Depends(get_db)):
    stored = get_setting(db, KEY_PASSWORD_HASH)
    if not stored or not verify_password(body.old_password, stored):
        raise HTTPException(status_code=400, detail="Неверный текущий пароль")
    try:
        change_admin_password(db, body.new_password)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    return {"ok": True}
