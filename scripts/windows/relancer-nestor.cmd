@echo off
rem Relance Nestor : arret du processus qui ecoute sur 127.0.0.1:4317 (taskkill /T /F, commande en cours comprise),
rem attente de la fin de la tache planifiee "Nestor" (MultipleInstances IgnoreNew : /Run est ignore tant qu elle tourne),
rem puis /Run, 3 essais au plus. Etats de la tache notes dans donnees\logs\relance.log. Code 0 si Nestor repond.
rem Une etape de lot interrompue par l arret est relancee depuis son debut au demarrage.
setlocal
rem Pas lanceur.log : l instance en cours le garde ouvert.
set "LOG=D:\dev\nestor\donnees\logs\relance.log"
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /c:"127.0.0.1:4317" ^| findstr LISTENING') do (
  echo Arret de Nestor ^(pid %%p^)
  taskkill /PID %%p /T /F >nul
)
set /a N=0
:attente
call :etat
if /i not "%ETAT%"=="Running" goto lancement
set /a N+=1
if %N% geq 20 goto forcer
ping -n 2 127.0.0.1 >nul
goto attente
:forcer
call :noter "tache encore en cours apres l arret : schtasks /End"
schtasks /End /TN Nestor >nul
ping -n 3 127.0.0.1 >nul
:lancement
set /a ESSAI=0
:essai
set /a ESSAI+=1
call :etat
call :noter "essai %ESSAI%, tache %ETAT% avant /Run"
schtasks /Run /TN Nestor >nul
for /l %%i in (1,1,20) do (
  curl -s -f -o nul http://127.0.0.1:4317/api/sante && goto repond
  ping -n 2 127.0.0.1 >nul
)
if %ESSAI% lss 3 goto essai
call :etat
call :noter "Nestor ne repond pas apres 3 essais, tache %ETAT%"
echo Lancer scripts\windows\nestor.cmd
exit /b 1
:repond
call :noter "Nestor repond sur le port 4317, essai %ESSAI%"
exit /b 0

:etat
set "ETAT=inconnu"
for /f %%s in ('powershell -NoProfile -Command "(Get-ScheduledTask -TaskName Nestor).State"') do set "ETAT=%%s"
exit /b 0

:noter
echo %~1
>> "%LOG%" echo [%date% %time%] %~1
exit /b 0
