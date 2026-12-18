@echo off
rem Installe la tache planifiee "Nestor" (ouverture de session), la lance,
rem puis publie Nestor sur le reseau Tailscale en HTTPS (tailscale serve) : instance en service (443 vers 4317)
rem et instance d essai (8443 vers 4319, instance-essai.cmd).
rem Demande les droits administrateur (fenetre UAC).
setlocal
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
set "LOGS=D:\dev\nestor\donnees\logs"
if not exist "%LOGS%" mkdir "%LOGS%"
set "LOG=%LOGS%\installation.log"
echo === Installation %date% %time% === > "%LOG%"

echo [1/3] Tache planifiee...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0installer-tache.ps1" >> "%LOG%" 2>&1
if errorlevel 1 (echo ECHEC tache planifiee >> "%LOG%" & goto fin)

echo [2/3] Attente du demarrage de Nestor...
timeout /t 5 /nobreak >nul
curl.exe -s http://127.0.0.1:4317/api/sante >> "%LOG%" 2>&1
if errorlevel 1 (echo ECHEC : Nestor ne repond pas sur 127.0.0.1:4317 >> "%LOG%" & goto fin)
echo. >> "%LOG%"
echo Nestor repond sur 127.0.0.1:4317 >> "%LOG%"

echo [3/3] tailscale serve (si un lien s'affiche : l'ouvrir pour activer HTTPS, puis revenir)...
tailscale serve --bg http://127.0.0.1:4317
if errorlevel 1 (echo ECHEC tailscale serve >> "%LOG%" & goto fin)
tailscale serve --bg --https=8443 http://127.0.0.1:4319
if errorlevel 1 (echo ECHEC tailscale serve 8443 >> "%LOG%" & goto fin)
tailscale serve status >> "%LOG%" 2>&1
echo INSTALLATION OK >> "%LOG%"

:fin
echo.
type "%LOG%"
pause
