@echo off
REM Solo para DESARROLLO local (PocketBase + app en este PC).
REM Inicia PocketBase local (127.0.0.1:8090) y la app en http://localhost:8765
cd /d "%~dp0"
start "PocketBase (local)" /min backend\pocketbase-win\pocketbase.exe serve --http=127.0.0.1:8090 --dir=backend\pb_data --migrationsDir=backend\pb_migrations
start "" http://localhost:8765
python -m http.server 8765 --bind 127.0.0.1
