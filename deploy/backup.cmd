@echo off
setlocal
if "%~1"=="" (
  echo Usage: deploy\backup.cmd backup-name.sqlite
  exit /b 2
)
docker compose exec -T api python -c "import sqlite3; src=sqlite3.connect('/data/lloom.db'); dst=sqlite3.connect('/data/%~1'); src.backup(dst); dst.close(); src.close()"
if errorlevel 1 exit /b 1
echo Backup created inside the Docker volume at /data/%~1
echo Export it with: docker compose cp api:/data/%~1 .\%~1
