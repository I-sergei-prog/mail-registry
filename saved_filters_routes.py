import json

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from database import get_db
from models import Project, SavedFilter

router = APIRouter(tags=["saved_filters"])


class SavedFilterRead(BaseModel):
    id: int
    project_id: int
    name: str
    entity: str
    rules: list
    sort_order: int

    class Config:
        from_attributes = True

    @classmethod
    def from_row(cls, row: SavedFilter) -> "SavedFilterRead":
        try:
            rules = json.loads(row.rules_json)
        except json.JSONDecodeError:
            rules = []
        if not isinstance(rules, list):
            rules = []
        return cls(
            id=row.id,
            project_id=row.project_id,
            name=row.name,
            entity=row.entity,
            rules=rules,
            sort_order=row.sort_order,
        )


class SavedFilterCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=256)
    entity: str = Field(..., pattern="^(letters|files)$")
    rules: list = Field(default_factory=list)
    sort_order: int = 0


class SavedFilterUpdate(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=256)
    rules: list | None = None
    sort_order: int | None = None


@router.get("/api/projects/{project_id}/saved-filters", response_model=list[SavedFilterRead])
def list_saved_filters(project_id: int, db: Session = Depends(get_db)):
    if db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Проект не найден")
    rows = db.scalars(
        select(SavedFilter)
        .where(SavedFilter.project_id == project_id)
        .order_by(SavedFilter.sort_order, SavedFilter.id)
    ).all()
    return [SavedFilterRead.from_row(r) for r in rows]


@router.post("/api/projects/{project_id}/saved-filters", response_model=SavedFilterRead)
def create_saved_filter(project_id: int, body: SavedFilterCreate, db: Session = Depends(get_db)):
    if db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Проект не найден")
    row = SavedFilter(
        project_id=project_id,
        name=body.name.strip(),
        entity=body.entity,
        rules_json=json.dumps(body.rules, ensure_ascii=False),
        sort_order=body.sort_order,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return SavedFilterRead.from_row(row)


@router.patch("/api/saved-filters/{filter_id}", response_model=SavedFilterRead)
def update_saved_filter(filter_id: int, body: SavedFilterUpdate, db: Session = Depends(get_db)):
    row = db.get(SavedFilter, filter_id)
    if not row:
        raise HTTPException(status_code=404, detail="Фильтр не найден")
    if body.name is not None:
        row.name = body.name.strip()
    if body.rules is not None:
        row.rules_json = json.dumps(body.rules, ensure_ascii=False)
    if body.sort_order is not None:
        row.sort_order = body.sort_order
    db.commit()
    db.refresh(row)
    return SavedFilterRead.from_row(row)


@router.delete("/api/saved-filters/{filter_id}")
def delete_saved_filter(filter_id: int, db: Session = Depends(get_db)):
    row = db.get(SavedFilter, filter_id)
    if not row:
        raise HTTPException(status_code=404, detail="Фильтр не найден")
    db.delete(row)
    db.commit()
    return {"ok": True}
