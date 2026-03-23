from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from database import get_db
from models import Letter, LetterRelation, Project

router = APIRouter(tags=["letter_relations"])


class LetterRelationRead(BaseModel):
    id: int
    project_id: int
    from_letter_id: int
    to_letter_id: int
    relation_type: str
    note: str | None

    class Config:
        from_attributes = True


class LetterRelationCreate(BaseModel):
    to_letter_id: int = Field(..., ge=1)
    relation_type: str = Field("related", max_length=64)
    note: str | None = None


def _ensure_same_project(db: Session, project_id: int, *letter_ids: int) -> None:
    for lid in letter_ids:
        lt = db.get(Letter, lid)
        if not lt or lt.project_id != project_id:
            raise HTTPException(status_code=400, detail=f"Письмо #{lid} не в этом проекте")


@router.get(
    "/api/projects/{project_id}/letters/{letter_id}/relations",
    response_model=list[LetterRelationRead],
)
def list_letter_relations(project_id: int, letter_id: int, db: Session = Depends(get_db)):
    if db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Проект не найден")
    lt = db.get(Letter, letter_id)
    if not lt or lt.project_id != project_id:
        raise HTTPException(status_code=404, detail="Письмо не найдено")
    q = (
        select(LetterRelation)
        .where(
            LetterRelation.project_id == project_id,
            or_(
                LetterRelation.from_letter_id == letter_id,
                LetterRelation.to_letter_id == letter_id,
            ),
        )
        .order_by(LetterRelation.id)
    )
    return list(db.scalars(q).all())


@router.post(
    "/api/projects/{project_id}/letters/{letter_id}/relations",
    response_model=LetterRelationRead,
)
def create_letter_relation(
    project_id: int,
    letter_id: int,
    body: LetterRelationCreate,
    db: Session = Depends(get_db),
):
    if db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Проект не найден")
    _ensure_same_project(db, project_id, letter_id, body.to_letter_id)
    if letter_id == body.to_letter_id:
        raise HTTPException(status_code=400, detail="Нельзя связать письмо само с собой")
    dup = db.scalars(
        select(LetterRelation).where(
            LetterRelation.project_id == project_id,
            LetterRelation.from_letter_id == letter_id,
            LetterRelation.to_letter_id == body.to_letter_id,
        ).limit(1)
    ).first()
    if dup:
        raise HTTPException(status_code=400, detail="Такая связь уже есть")
    row = LetterRelation(
        project_id=project_id,
        from_letter_id=letter_id,
        to_letter_id=body.to_letter_id,
        relation_type=(body.relation_type or "related").strip() or "related",
        note=(body.note or "").strip() or None,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


@router.delete("/api/letter-relations/{relation_id}")
def delete_letter_relation(relation_id: int, db: Session = Depends(get_db)):
    row = db.get(LetterRelation, relation_id)
    if not row:
        raise HTTPException(status_code=404, detail="Связь не найдена")
    db.delete(row)
    db.commit()
    return {"ok": True}
