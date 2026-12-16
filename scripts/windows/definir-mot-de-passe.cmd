@echo off
rem Definit (ou change) le mot de passe de Nestor ; seul le hache est ecrit dans config.yaml.
setlocal
set "NESTOR_DONNEES=D:\dev\nestor\donnees"
cd /d "%~dp0..\.."
node --disable-warning=ExperimentalWarning dist\server\cli\definir-mot-de-passe.js
pause
