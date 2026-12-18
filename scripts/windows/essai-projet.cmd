@echo off
rem Lanceur d essai : passe ses arguments a npm run projet -- depuis le dossier de travail du lot,
rem avec les donnees d essai (D:\dev\nestor\essai). L instance en service n est jamais touchee.
rem   essai-projet.cmd ^<lot^> ^<arguments^>
rem   ex. essai-projet.cmd L1-07a ajouter bac-a-sable --dossier D:\dev\nestor\projets\bac-a-sable
rem       essai-projet.cmd L1-07a lancer bac-a-sable BAS-01
rem       essai-projet.cmd L1-07a annuler bac-a-sable BAS-01
setlocal
set "REELLES=D:\dev\nestor\donnees"
set "ESSAI=D:\dev\nestor\essai"
if "%~1"=="" goto :aide
set "WT=%REELLES%\worktrees\nestor\%~1"
if not exist "%WT%\package.json" goto :absent
set "ARGS="
for /f "tokens=1,* delims= " %%a in ("%*") do set "ARGS=%%b"
if "%ARGS%"=="" goto :aide
set "NESTOR_DONNEES=%ESSAI%"
pushd "%WT%"
call npm run projet -- %ARGS%
set "CODE=%ERRORLEVEL%"
popd
exit /b %CODE%

:aide
>&2 echo usage : essai-projet.cmd lot arguments
>&2 echo   ex. essai-projet.cmd L1-07a ajouter bac-a-sable --dossier D:\dev\nestor\projets\bac-a-sable
>&2 echo   ex. essai-projet.cmd L1-07a lancer bac-a-sable BAS-01
>&2 echo   ex. essai-projet.cmd L1-07a annuler bac-a-sable BAS-01
exit /b 2

:absent
>&2 echo Dossier de travail du lot absent : %WT%
exit /b 2
