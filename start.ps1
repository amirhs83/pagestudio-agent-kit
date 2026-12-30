# PageStudio One-Command Launcher (Windows)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

if (-not (Test-Path "backend\.venv\Scripts\python.exe")) {
  Write-Host "Creating Python virtual environment..." -ForegroundColor Cyan
  python -m venv --system-site-packages backend\.venv
  backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
}

if (-not (Test-Path "frontend\node_modules")) {
  Write-Host "Installing frontend dependencies..." -ForegroundColor Cyan
  Push-Location frontend
  & npm.cmd install
  Pop-Location
}

Write-Host "Launching PageStudio (Frontend: http://localhost:5173 | Backend: http://127.0.0.1:8765)..." -ForegroundColor Green
node scripts/dev.mjs
