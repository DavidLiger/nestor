@echo off
rem Arrete Nestor (processus node qui ecoute sur 127.0.0.1:4317) et ses enfants (commande en cours).
setlocal
set "TROUVE="
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /c:"127.0.0.1:4317" ^| findstr LISTENING') do (
  taskkill /PID %%p /T /F
  set "TROUVE=1"
)
if not defined TROUVE echo Nestor ne tourne pas.
pause
