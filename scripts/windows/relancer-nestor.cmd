@echo off
rem Relance Nestor : arret du processus qui ecoute sur 127.0.0.1:4317 (taskkill /T /F, commande en cours comprise),
rem puis tache planifiee "Nestor". Attend que /api/sante reponde (30 s au plus). Code 0 si Nestor repond.
rem Une etape de lot interrompue par l arret est relancee depuis son debut au demarrage.
setlocal
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /c:"127.0.0.1:4317" ^| findstr LISTENING') do (
  echo Arret de Nestor ^(pid %%p^)
  taskkill /PID %%p /T /F >nul
)
rem Fin de l instance de la tache planifiee (MultipleInstances IgnoreNew) : 5 s.
ping -n 6 127.0.0.1 >nul
schtasks /Run /TN Nestor >nul
for /l %%i in (1,1,30) do (
  curl -s -f -o nul http://127.0.0.1:4317/api/sante && (echo Nestor repond sur le port 4317 & exit /b 0)
  ping -n 2 127.0.0.1 >nul
)
echo Nestor ne repond pas apres 30 s : lancer scripts\windows\nestor.cmd
exit /b 1
