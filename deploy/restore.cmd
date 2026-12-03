@echo off
setlocal
if "%~1"=="" (
  echo Usage: deploy\restore.cmd backup-name.sqlite
  exit /b 2
)
if not exist "%~1" (
  echo Backup file not found: %~1
  exit /b 2
)
docker compose stop web api
if errorlevel 1 exit /b 1
docker compose cp "%~1" api:/data/restore.sqlite
if errorlevel 1 exit /b 1
docker compose run --rm --no-deps --entrypoint python api -c "import sqlite3; src=sqlite3.connect('/data/restore.sqlite'); dst=sqlite3.connect('/data/lloom.db'); src.backup(dst); dst.close(); src.close()"
if errorlevel 1 exit /b 1
docker compose start api web
endlocal
