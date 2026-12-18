@echo off
rem Met a jour la copie principale de Nestor apres la fusion d une demande de fusion (MR) par David :
rem git pull --ff-only, npm ci, build, relance (relancer-nestor.cmd), controle de /api/sante.
rem En cas d echec : retour au commit precedent, reinstallation, build, relance, message clair.
rem Options : --sans-pause (appel depuis un autre .cmd), --simuler-echec (le controle final echoue expres :
rem preuve du retour arriere). Journal : D:\dev\nestor\donnees\logs\mise-a-jour.log
rem Le script se recopie dans %TEMP% avant de commencer : git pull et git reset reecrivent ce fichier,
rem et cmd.exe relit un .cmd pendant qu il l execute.
setlocal
if /i not "%~1"=="--copie" (
  copy /y "%~f0" "%TEMP%\nestor-mise-a-jour.cmd" >nul || (echo Copie dans %TEMP% impossible & exit /b 2)
  "%TEMP%\nestor-mise-a-jour.cmd" --copie "%~dp0..\.." %*
)
set "DEPOT=%~f2"
set "SIMULER="
set "SANSPAUSE="
shift
shift
:options
if "%~1"=="" goto options_fin
if /i "%~1"=="--simuler-echec" set "SIMULER=1"
if /i "%~1"=="--sans-pause" set "SANSPAUSE=1"
shift
goto options
:options_fin

set "LOGS=D:\dev\nestor\donnees\logs"
if not exist "%LOGS%" mkdir "%LOGS%"
set "LOG=%LOGS%\mise-a-jour.log"
set "NO_COLOR=1"
set "CODE=0"
pushd "%DEPOT%" || (echo Depot introuvable : %DEPOT% & set "CODE=2" & goto fin)
echo.>> "%LOG%"
call :dire "=== Mise a jour de Nestor %date% %time% (%DEPOT%)"

git diff --quiet HEAD --
if errorlevel 1 (call :dire "ECHEC : fichiers suivis modifies dans la copie principale, rien n est fait" & set "CODE=2" & goto fin)
for /f %%c in ('git rev-parse HEAD') do set "AVANT=%%c"
call :dire "Commit actuel : %AVANT%"
git pull --ff-only -q >> "%LOG%" 2>&1
if errorlevel 1 (call :dire "ECHEC : git pull --ff-only refuse (voir le journal), rien n est change" & set "CODE=2" & goto fin)
for /f %%c in ('git rev-parse HEAD') do set "APRES=%%c"
if "%AVANT%"=="%APRES%" (call :dire "Deja a jour : rien a faire" & goto fin)
call :dire "Nouveau commit : %APRES%"
git log --oneline %AVANT%..%APRES% >> "%LOG%" 2>&1

call :arreter
call :construire || goto retour
call "%DEPOT%\scripts\windows\relancer-nestor.cmd" >> "%LOG%" 2>&1 || (call :dire "Nestor ne redemarre pas" & goto retour)
if defined SIMULER (call :dire "Echec simule du controle de sante (--simuler-echec)" & goto retour)
call :sante || goto retour
call :dire "MISE A JOUR OK : Nestor tourne sur %APRES%"
goto fin

:retour
call :dire "ECHEC de la mise a jour vers %APRES% : retour au commit precedent %AVANT%"
git reset -q --hard %AVANT% >> "%LOG%" 2>&1
if errorlevel 1 (call :dire "RETOUR ARRIERE EN ECHEC : git reset --hard %AVANT% refuse" & set "CODE=3" & goto fin)
call :arreter
call :construire || (call :dire "RETOUR ARRIERE EN ECHEC : installation ou build de %AVANT%" & set "CODE=3" & goto fin)
call "%DEPOT%\scripts\windows\relancer-nestor.cmd" >> "%LOG%" 2>&1
call :sante || (call :dire "RETOUR ARRIERE EN ECHEC : Nestor ne repond pas, lancer scripts\windows\nestor.cmd" & set "CODE=3" & goto fin)
call :dire "RETOUR ARRIERE OK : Nestor tourne sur %AVANT% ; la mise a jour %APRES% est a corriger (voir %LOG%)"
set "CODE=1"
goto fin

:fin
popd
call :dire "Code de sortie : %CODE%"
if not defined SANSPAUSE pause
exit /b %CODE%

rem ----- Sous-programmes -----
:dire
rem Redirection en tete : un message qui finit par un chiffre (ex. code 1) serait pris pour un numero de flux.
echo %~1
>> "%LOG%" echo %~1
exit /b 0

:arreter
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /c:"127.0.0.1:4317" ^| findstr LISTENING') do (
  call :dire "Arret de Nestor (pid %%p)"
  taskkill /PID %%p /T /F >nul
)
exit /b 0

:construire
call :dire "npm ci..."
call npm ci --no-audit --no-fund >> "%LOG%" 2>&1 || (call :dire "npm ci en echec" & exit /b 1)
call :dire "npm run build..."
call npm run build >> "%LOG%" 2>&1 || (call :dire "build en echec" & exit /b 1)
exit /b 0

:sante
curl -s -f -o nul http://127.0.0.1:4317/api/sante || (call :dire "/api/sante ne repond pas" & exit /b 1)
call :dire "/api/sante repond"
exit /b 0
