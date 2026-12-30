#!/usr/bin/env bash
# PageStudio One-Command Setup & Launcher (macOS / Linux)
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if [ ! -x "backend/.venv/bin/python" ]; then
  echo "[PageStudio] Creating Python virtual environment..."
  python3 -m venv backend/.venv
  backend/.venv/bin/python -m pip install --upgrade pip
  backend/.venv/bin/python -m pip install -r backend/requirements.txt
fi

if [ ! -d "frontend/node_modules" ]; then
  echo "[PageStudio] Installing frontend dependencies..."
  npm --prefix frontend install
fi

echo "[PageStudio] Starting PageStudio (Frontend: http://localhost:5173 | Backend: http://127.0.0.1:8765)..."
node scripts/dev.mjs
