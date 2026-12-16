@echo off
rem Lanceur de Nestor (appele par la tache planifiee "Nestor" a l'ouverture de session).
rem Variables propres a Nestor : uniquement ici, jamais en variables globales.
setlocal
set "NESTOR_DONNEES=D:\dev\nestor\donnees"
if not exist "%NESTOR_DONNEES%\logs" mkdir "%NESTOR_DONNEES%\logs"
set "LOG=%NESTOR_DONNEES%\logs\lanceur.log"
cd /d "%~dp0..\.."
echo [%date% %time%] Lancement de Nestor >> "%LOG%"
node --disable-warning=ExperimentalWarning dist\server\index.js >> "%LOG%" 2>&1
echo [%date% %time%] Nestor arrete, code %errorlevel% >> "%LOG%"
