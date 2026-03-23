import json
import re
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from config_defaults import default_ui_config
from database import get_db
from models import Letter, FileRecord, Project

router = APIRouter(prefix="/api/projects", tags=["projects"])


class ProjectRead(BaseModel):
    id: int
    name: str
    slug: str
    created_at: datetime | None = None

    class Config:
        from_attributes = True


class ProjectCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=256)
    slug: str | None = Field(None, max_length=64)


class ProjectUpdate(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=256)


def _slug_base(name: str) -> str:
    s = name.lower().strip()
    s = re.sub(r"[^a-z0-9]+", "-", s)
    s = s.strip("-")[:48]
    return s or "project"


def _unique_slug(db: Session, base: str) -> str:
    slug = base[:64]
    n = 0
    while True:
        cand = slug if n == 0 else f"{slug[:50]}-{n}"
        exists = db.scalar(select(func.count()).select_from(Project).where(Project.slug == cand))
        if not exists:
            return cand[:64]
        n += 1


@router.get("", response_model=list[ProjectRead])
def list_projects(db: Session = Depends(get_db)):
    rows = db.scalars(select(Project).order_by(Project.id)).all()
    return list(rows)


@router.post("", response_model=ProjectRead)
def create_project(body: ProjectCreate, db: Session = Depends(get_db)):
    name = body.name.strip()
    base = (body.slug or "").strip().lower() or _slug_base(name)
    if not re.match(r"^[a-z0-9][a-z0-9_-]{0,62}$", base):
        raise HTTPException(status_code=400, detail="Некорректный slug")
    slug = _unique_slug(db, base)
    cfg = json.dumps(default_ui_config(), ensure_ascii=False)
    row = Project(name=name, slug=slug, ui_config=cfg)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


@router.patch("/{project_id}", response_model=ProjectRead)
def update_project(project_id: int, body: ProjectUpdate, db: Session = Depends(get_db)):
    row = db.get(Project, project_id)
    if not row:
        raise HTTPException(status_code=404, detail="Проект не найден")
    if body.name is not None:
        row.name = body.name.strip()
    db.commit()
    db.refresh(row)
    return row


@router.delete("/{project_id}")
def delete_project(project_id: int, db: Session = Depends(get_db)):
    total = db.scalar(select(func.count()).select_from(Project))
    if total is not None and total <= 1:
        raise HTTPException(status_code=400, detail="Нельзя удалить единственный проект")
    row = db.get(Project, project_id)
    if not row:
        raise HTTPException(status_code=404, detail="Проект не найден")
    db.delete(row)
    db.commit()
    return {"ok": True}


@router.get("/{project_id}/stats")
def project_stats(project_id: int, db: Session = Depends(get_db)):
    if db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Проект не найден")
    lc = db.scalar(select(func.count()).select_from(Letter).where(Letter.project_id == project_id)) or 0
    fc = db.scalar(select(func.count()).select_from(FileRecord).where(FileRecord.project_id == project_id)) or 0
    return {"letters": lc, "files": fc}
