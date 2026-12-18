@echo off
rem Instance d essai de Nestor : construit le dossier de travail (worktree) d un lot de Nestor et le lance sur le
rem port 4319, avec ses propres donnees D:\dev\nestor\essai (base, worktrees, preuves, journal) ; config.yaml d essai :
rem port 4319, mot de passe et reglages IA repris de la config reelle (lue seulement, jamais ecrite).
rem L instance en service (port 4317, D:\dev\nestor\donnees) n est jamais touchee.
rem   instance-essai.cmd ^<lot^>     ex. instance-essai.cmd L1-07a (dossier D:\dev\nestor\donnees\worktrees\nestor\L1-07a)
rem   instance-essai.cmd arreter   arrete l instance d essai
rem Telephone : https://desktop-0l02o67.tail2ae135.ts.net:8443 (tailscale serve, pose par installer-windows.cmd).
setlocal
set "REELLES=D:\dev\nestor\donnees"
set "ESSAI=D:\dev\nestor\essai"
set "NESTOR=%~dp0..\.."
set "PORT=4319"
if "%~1"=="" (echo usage : instance-essai.cmd lot ^| arreter & exit /b 2)
call :arreter
if /i "%~1"=="arreter" exit /b 0
set "WT=%REELLES%\worktrees\nestor\%~1"
if not exist "%WT%\package.json" (echo Dossier de travail du lot absent : %WT% & exit /b 2)
if not exist "%ESSAI%\logs" mkdir "%ESSAI%\logs"
set "LOG=%ESSAI%\logs\instance-essai.log"
>> "%LOG%" echo === Instance d essai %date% %time% : lot %~1 (%WT%)
node "%NESTOR%\scripts\preparer-essai.mjs" "%REELLES%" "%ESSAI%" %PORT% >> "%LOG%" 2>&1 || (echo ECHEC de la config d essai, voir %LOG% & exit /b 1)
set "NO_COLOR=1"
pushd "%WT%"
if not exist node_modules (
  echo npm ci...
  call npm ci --no-audit --no-fund >> "%LOG%" 2>&1 || (echo ECHEC npm ci, voir %LOG% & popd & exit /b 1)
)
echo npm run build...
call npm run build >> "%LOG%" 2>&1 || (echo ECHEC du build, voir %LOG% & popd & exit /b 1)
set "NESTOR_DONNEES=%ESSAI%"
rem Lance par Start-Process (ShellExecute) : le processus n herite d aucun fichier ouvert par l appelant ;
rem avec start, il garderait ouvert le .log de l appelant tant que l instance tourne. Journal dans %ESSAI%\logs.
set "NODE="
for /f "delims=" %%n in ('where node') do if not defined NODE set "NODE=%%n"
powershell -NoProfile -Command "Start-Process -FilePath '%NODE%' -ArgumentList '--disable-warning=ExperimentalWarning','dist\server\index.js' -WorkingDirectory '%WT%' -WindowStyle Minimized" || (echo ECHEC du lancement & popd & exit /b 1)
popd
for /l %%i in (1,1,30) do (
  curl -s -f -o nul http://127.0.0.1:%PORT%/api/sante && (>> "%LOG%" echo Instance d essai prete sur le port %PORT% & echo Instance d essai prete : http://127.0.0.1:%PORT% et https://desktop-0l02o67.tail2ae135.ts.net:8443 & exit /b 0)
  ping -n 2 127.0.0.1 >nul
)
echo ECHEC : l instance d essai ne repond pas sur le port %PORT% (journal dans %ESSAI%\logs)
exit /b 1

:arreter
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /c:"127.0.0.1:%PORT%" ^| findstr LISTENING') do (
  echo Arret de l instance d essai ^(pid %%p^)
  taskkill /PID %%p /T /F >nul
)
exit /b 0
