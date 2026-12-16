# Tache planifiee "Nestor" : a l'ouverture de session de l'utilisateur courant, sans fenetre,
# sans limite de duree (par defaut Windows arrete une tache au bout de 3 jours).
$ErrorActionPreference = 'Stop'
$lanceur = Join-Path $PSScriptRoot 'nestor.cmd'
$utilisateur = "$env:USERDOMAIN\$env:USERNAME"

$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless cmd.exe /c `"$lanceur`""
$declencheur = New-ScheduledTaskTrigger -AtLogOn -User $utilisateur
$principal = New-ScheduledTaskPrincipal -UserId $utilisateur -LogonType Interactive -RunLevel Limited
$reglages = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName 'Nestor' -Action $action -Trigger $declencheur -Principal $principal `
  -Settings $reglages -Force | Out-Null
Write-Output "Tache 'Nestor' enregistree pour $utilisateur -> $lanceur"

Start-ScheduledTask -TaskName 'Nestor'
Write-Output "Tache 'Nestor' lancee"
