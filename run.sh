#!/usr/bin/env bash
cd "$(dirname "$0")"
export PYTHONPATH="${PYTHONPATH:+$PYTHONPATH:}$(pwd)/vendor"
exec python3 -m uvicorn main:app --host 127.0.0.1 --port 8000 "$@"
