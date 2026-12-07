$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) { throw 'This setup uses Windows DPAPI to protect the credential.' }
$root = Split-Path $PSScriptRoot -Parent
$runtime = Join-Path $root '.runtime.local'
$email = (Read-Host 'Gmail used to SEND password reset emails').Trim()
if ($email -notmatch '^[^\s@]+@gmail\.com$') { throw 'Enter the full personal Gmail address.' }
$secret = Read-Host 'Google App Password (16 letters, without spaces; NOT your Gmail password)' -AsSecureString
if ($secret.Length -ne 16) { $secret.Dispose(); throw 'App Password must have 16 characters without spaces.' }
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
$credential = [PSCredential]::new($email,$secret)
$credential | Export-Clixml -LiteralPath (Join-Path $runtime 'gmail-credential.clixml')
$secret.Dispose()
Write-Host 'Saved using Windows DPAPI for this Windows user on this computer only.'
Write-Host 'Run npm run smtp:check. Then stop the old backend terminal (Ctrl+C) and run npm run backend:gmail.'
Write-Host 'Reset links open on this computer: http://127.0.0.1:1421/reset-password'
