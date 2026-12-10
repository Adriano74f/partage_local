@echo off
rem Lance le serveur de partage local, puis ouvre la page dans le navigateur
cd /d "%~dp0"
call .venv\Scripts\activate.bat
start "" cmd /c "timeout /t 2 >nul & start http://localhost:8080"
python serveur.py
pause
