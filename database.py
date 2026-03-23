import os
from pathlib import Path

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker, declarative_base


def _sqlite_url() -> str:
    """
    Локально: mail_registry.db рядом с модулем.
    На Render: задайте SQLITE_PATH, например /data/mail_registry.db при подключённом Disk.
    """
    raw = os.environ.get("SQLITE_PATH", "").strip()
    root = Path(__file__).resolve().parent
    if raw:
        p = Path(raw).expanduser()
        p = p if p.is_absolute() else root / raw
    else:
        p = root / "mail_registry.db"
    p = p.resolve()
    try:
        p.parent.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass
    # Абсолютный путь: sqlite:////abs/path (четыре слэша после sqlite:)
    return "sqlite:///" + str(p).replace("\\", "/")


SQLALCHEMY_DATABASE_URL = _sqlite_url()

engine = create_engine(
    SQLALCHEMY_DATABASE_URL, connect_args={"check_same_thread": False}
)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
