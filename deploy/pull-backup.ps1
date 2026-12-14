# Copies the newest Lumyth server backup to this PC, so the data survives even if the VPS is lost.
# Run:  powershell -ExecutionPolicy Bypass -File deploy\pull-backup.ps1
# The archive holds data/ and .env (API keys): keep the folder private, do not share or upload it.
$ErrorActionPreference = 'Stop'
$Dest = Join-Path $env:USERPROFILE 'Documents\amethex\lumyth-backups'
$Key  = Join-Path $env:USERPROFILE '.ssh\lumyth_vps'
$Host_ = (Get-Content (Join-Path $PSScriptRoot 'server.local') -TotalCount 1).Trim()  # user@server, kept out of git
$Keep = 30

New-Item -ItemType Directory -Force $Dest | Out-Null
$name = (ssh -i $Key -o IdentitiesOnly=yes -o BatchMode=yes $Host_ 'sudo readlink -f /var/backups/lumyth/latest.tgz').Trim()
if (-not $name) { throw 'No backup found on the server' }
$out = Join-Path $Dest ([IO.Path]::GetFileName($name))
if (Test-Path $out) { Write-Output "Already have $out"; exit 0 }

# stream the root-only file through sudo cat; write bytes as-is
$p = Start-Process -FilePath ssh -ArgumentList @('-i', $Key, '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', $Host_, "sudo cat $name") `
  -RedirectStandardOutput "$out.part" -NoNewWindow -Wait -PassThru
if ($p.ExitCode -ne 0) { Remove-Item "$out.part" -ErrorAction SilentlyContinue; throw "Copy failed ($($p.ExitCode))" }
tar -tzf "$out.part" | Out-Null
if ($LASTEXITCODE -ne 0) { Remove-Item "$out.part"; throw 'Copied archive does not read back' }
Move-Item "$out.part" $out

Get-ChildItem $Dest -Filter 'lumyth-*.tgz' | Sort-Object Name -Descending | Select-Object -Skip $Keep | Remove-Item
Write-Output "Saved $out ($([math]::Round((Get-Item $out).Length / 1KB, 1)) KB)"
