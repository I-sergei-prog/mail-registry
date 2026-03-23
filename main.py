import os
import pathlib
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select, update
from sqlalchemy.orm import Session
from starlette.middleware.sessions import SessionMiddleware

from admin_api import router as admin_router
from database import Base, SessionLocal, engine, get_db
from db_migrate import migrate_db
from export_routes import router as export_router
from files_routes import router as files_router
from filter_eval import letter_matches_rules, parse_rules_json
from letter_validate import letter_to_payload, merge_patch_payload, validate_letter_payload
from models import Letter, Project, SavedFilter
from projects_routes import router as projects_router
from relations_routes import router as relations_router
from saved_filters_routes import router as saved_filters_router
from schemas import LetterCreate, LetterRead, LetterUpdate
from settings_store import ensure_bootstrap, get_ui_config


def _session_secret() -> str:
    env = os.environ.get("SESSION_SECRET", "").strip()
    if len(env) >= 16:
        return env
    p = pathlib.Path(__file__).resolve().parent / ".session_secret"
    if p.is_file():
        s = p.read_text(encoding="utf-8").strip()
        if len(s) >= 16:
            return s
    import secrets

    s = secrets.token_hex(32)
    p.write_text(s, encoding="utf-8")
    return s


@asynccontextmanager
async def lifespan(app: FastAPI):
    import logging

    import config_validate as _cv

    log = logging.getLogger("uvicorn.error")
    log.info("mail-registry: config_validate loaded from %s", getattr(_cv, "__file__", "?"))
    log.info("mail-registry: ALLOWED_CUSTOM_FIELD_TYPES = %s", sorted(_cv.ALLOWED_CUSTOM_FIELD_TYPES))

    Base.metadata.create_all(bind=engine)
    migrate_db()
    db = SessionLocal()
    try:
        ensure_bootstrap(db)
    finally:
        db.close()
    yield


app = FastAPI(title="Реестр писем", version="1.2.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(SessionMiddleware, secret_key=_session_secret(), max_age=86400 * 14, same_site="lax")

app.include_router(admin_router)
app.include_router(files_router)
app.include_router(projects_router)
app.include_router(export_router)
app.include_router(relations_router)
app.include_router(saved_filters_router)


def _next_registry_number(db: Session, project_id: int, direction: str) -> str:
    prefix = "ВХ" if direction == "incoming" else "ИС"
    year = datetime.now().year
    pattern = f"{prefix}-{year}-%"
    rows = db.scalars(
        select(Letter.registry_number).where(
            Letter.project_id == project_id,
            Letter.registry_number.like(pattern),
        )
    ).all()
    max_seq = 0
    for r in rows:
        parts = r.split("-")
        if len(parts) == 3 and parts[1].isdigit() and int(parts[1]) == year:
            try:
                max_seq = max(max_seq, int(parts[2]))
            except ValueError:
                continue
    return f"{prefix}-{year}-{max_seq + 1:04d}"


@app.get("/api/config")
def public_config(project_id: int = Query(1, ge=1), db: Session = Depends(get_db)) -> dict:
    from config_defaults import attach_config_meta

    if db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Проект не найден")
    return attach_config_meta(get_ui_config(db, project_id))


@app.get("/api/letters", response_model=list[LetterRead])
def list_letters(
    project_id: int = Query(1, ge=1),
    direction: str | None = None,
    saved_filter_id: int | None = None,
    rules_json: str | None = None,
    db: Session = Depends(get_db),
):
    if db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Проект не найден")
    q = select(Letter).where(Letter.project_id == project_id).order_by(
        Letter.registered_at.desc(), Letter.id.desc()
    )
    if direction in ("incoming", "outgoing"):
        q = q.where(Letter.direction == direction)
    rows = list(db.scalars(q).all())
    if saved_filter_id is not None:
        sf = db.get(SavedFilter, saved_filter_id)
        if not sf or sf.project_id != project_id or sf.entity != "letters":
            raise HTTPException(status_code=404, detail="Фильтр не найден")
        rules = parse_rules_json(sf.rules_json)
        rows = [r for r in rows if letter_matches_rules(r, rules)]
    if rules_json is not None and str(rules_json).strip():
        rules2 = parse_rules_json(str(rules_json))
        if rules2:
            rows = [r for r in rows if letter_matches_rules(r, rules2)]
    return rows


@app.get("/api/letters/{letter_id}", response_model=LetterRead)
def get_letter(
    letter_id: int,
    project_id: int = Query(1, ge=1),
    db: Session = Depends(get_db),
):
    if db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Проект не найден")
    row = db.get(Letter, letter_id)
    if not row or row.project_id != project_id:
        raise HTTPException(status_code=404, detail="Запись не найдена")
    return row


@app.post("/api/letters", response_model=LetterRead)
def create_letter(
    body: LetterCreate,
    project_id: int = Query(1, ge=1),
    db: Session = Depends(get_db),
):
    if db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Проект не найден")
    if body.linked_letter_id is not None:
        linked = db.get(Letter, body.linked_letter_id)
        if not linked or linked.project_id != project_id:
            raise HTTPException(status_code=400, detail="Связанная запись не найдена в проекте")
    cfg = get_ui_config(db, project_id)
    data = body.model_dump()
    if data.get("registered_at") is None:
        data["registered_at"] = datetime.now(timezone.utc).replace(tzinfo=None)
    try:
        v = validate_letter_payload(cfg, data)
    except HTTPException:
        raise
    reg = _next_registry_number(db, project_id, v["direction"])
    registered_at = v["registered_at"]
    row = Letter(
        project_id=project_id,
        direction=v["direction"],
        registry_number=reg,
        registered_at=registered_at,
        document_date=v.get("document_date"),
        counterparty=v["counterparty"],
        subject=v["subject"],
        external_ref=v.get("external_ref"),
        channel=v["channel"],
        status=v["status"],
        notes=v.get("notes"),
        linked_letter_id=v.get("linked_letter_id"),
        custom_fields=v.get("custom_fields") or {},
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


@app.patch("/api/letters/{letter_id}", response_model=LetterRead)
def update_letter(
    letter_id: int,
    body: LetterUpdate,
    project_id: int = Query(1, ge=1),
    db: Session = Depends(get_db),
):
    if db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Проект не найден")
    row = db.get(Letter, letter_id)
    if not row or row.project_id != project_id:
        raise HTTPException(status_code=404, detail="Запись не найдена")
    patch = body.model_dump(exclude_unset=True)
    if "linked_letter_id" in patch and patch["linked_letter_id"] is not None:
        if patch["linked_letter_id"] == letter_id:
            raise HTTPException(status_code=400, detail="Нельзя связать запись саму с собой")
        linked = db.get(Letter, patch["linked_letter_id"])
        if not linked or linked.project_id != project_id:
            raise HTTPException(status_code=400, detail="Связанная запись не найдена в проекте")
    cfg = get_ui_config(db, project_id)
    base = letter_to_payload(row)
    merged = merge_patch_payload(base, patch)
    try:
        v = validate_letter_payload(cfg, merged, preserve_from=base)
    except HTTPException:
        raise
    row.registered_at = v["registered_at"]
    row.document_date = v.get("document_date")
    row.counterparty = v["counterparty"]
    row.subject = v["subject"]
    row.external_ref = v.get("external_ref")
    row.channel = v["channel"]
    row.status = v["status"]
    row.notes = v.get("notes")
    row.linked_letter_id = v.get("linked_letter_id")
    row.custom_fields = v.get("custom_fields") or {}
    db.commit()
    db.refresh(row)
    return row


@app.delete("/api/letters/{letter_id}")
def delete_letter(
    letter_id: int,
    project_id: int = Query(1, ge=1),
    db: Session = Depends(get_db),
):
    if db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Проект не найден")
    row = db.get(Letter, letter_id)
    if not row or row.project_id != project_id:
        raise HTTPException(status_code=404, detail="Запись не найдена")
    db.execute(
        update(Letter).where(Letter.linked_letter_id == letter_id).values(linked_letter_id=None)
    )
    db.delete(row)
    db.commit()
    return {"ok": True}


STATIC = pathlib.Path(__file__).parent / "static"
if STATIC.exists():
    app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.get("/")
def index():
    index_path = STATIC / "index.html"
    if not index_path.is_file():
        raise HTTPException(status_code=500, detail="static/index.html отсутствует")
    return FileResponse(index_path)
