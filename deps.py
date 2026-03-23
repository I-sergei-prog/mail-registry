from fastapi import HTTPException, Request


def require_admin(request: Request) -> None:
    if not request.session.get("admin"):
        raise HTTPException(status_code=401, detail="Требуется вход администратора")
