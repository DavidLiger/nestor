@echo off
rem Lanceur d essai : passe ses arguments a npm run projet -- depuis le dossier de travail du lot,
rem avec les donnees d essai (D:\dev\nestor\essai). L instance en service n est jamais touchee.
rem Les arguments sont transmis tels quels par scripts\essai-projet.mjs : un texte entre guillemets
rem avec des espaces (--demande "...") reste un seul argument.
rem   essai-projet.cmd ^<lot^> ^<arguments^>
rem   ex. essai-projet.cmd L1-07b1 ajouter bac-a-sable --dossier D:\dev\nestor\projets\bac-a-sable
rem       essai-projet.cmd L1-07b1 lot lancer bac-a-sable BAS-01 --demande "texte de la demande"
rem       essai-projet.cmd L1-07b1 lot annuler bac-a-sable BAS-01
setlocal
set "REELLES=D:\dev\nestor\donnees"
set "ESSAI=D:\dev\nestor\essai"
if "%~1"=="" goto :aide
if "%~2"=="" goto :aide
node "%~dp0..\essai-projet.mjs" "%REELLES%" "%ESSAI%" %*
exit /b %ERRORLEVEL%

:aide
>&2 echo usage : essai-projet.cmd lot arguments
>&2 echo   ex. essai-projet.cmd L1-07b1 ajouter bac-a-sable --dossier D:\dev\nestor\projets\bac-a-sable
>&2 echo   ex. essai-projet.cmd L1-07b1 lot lancer bac-a-sable BAS-01 --demande "texte de la demande"
>&2 echo   ex. essai-projet.cmd L1-07b1 lot annuler bac-a-sable BAS-01
exit /b 2
