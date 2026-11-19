@echo off
setlocal
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
    echo The project Python environment is missing. Run these commands first:
    echo   python -m venv .venv
    echo   .venv\Scripts\python.exe -m pip install -r requirements.txt
    pause
    exit /b 1
)

".venv\Scripts\python.exe" -c "import socket; probe = socket.socket(); probe.settimeout(0.5); port_in_use = probe.connect_ex(('127.0.0.1', 8000)) == 0; probe.close(); raise SystemExit(1 if port_in_use else 0)"
if errorlevel 1 (
    echo Port 8000 already has a running server. Stop it before starting Bookshelf again.
    pause
    exit /b 1
)

echo Starting Bookshelf. Once the server starts, open http://127.0.0.1:8000
echo Keep this window open while using the app. Press Ctrl+C to stop.
".venv\Scripts\python.exe" app.py
if errorlevel 1 (
    echo.
    echo Bookshelf could not start. Check the error above.
    echo To install missing packages, run:
    echo   .venv\Scripts\python.exe -m pip install -r requirements.txt
    pause
    exit /b 1
)
