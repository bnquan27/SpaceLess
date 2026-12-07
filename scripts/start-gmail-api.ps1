param([switch]$CheckOnly)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$credentialPath = Join-Path $root '.runtime.local/gmail-credential.clixml'
if (!(Test-Path -LiteralPath $credentialPath)) { throw 'Gmail is not configured. Run npm run smtp:configure in your own VS Code terminal first.' }
$credential = Import-Clixml -LiteralPath $credentialPath
if ($credential -isnot [PSCredential] -or $credential.UserName -notmatch '^[^\s@]+@gmail\.com$') { throw 'Invalid Gmail credential file. Run npm run smtp:configure again.' }
$secret = $credential.GetNetworkCredential().Password
try {
    @{username=$credential.UserName;password=$secret} | ConvertTo-Json -Compress | node (Join-Path $PSScriptRoot 'gmail-smtp-probe.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Gmail SMTP verification failed; backend was not started.' }
    if ($CheckOnly) { exit 0 }
    $env:SMTP_HOST = 'smtp.gmail.com'
    $env:SMTP_PORT = '465'
    $env:SMTP_TLS = 'tls'
    $env:SMTP_FROM = "SpaceLess <$($credential.UserName)>"
    $env:SMTP_USERNAME = $credential.UserName
    $env:SMTP_PASSWORD = $secret
    $env:PASSWORD_RESET_URL = 'http://127.0.0.1:1421/reset-password'
    Write-Host 'Gmail delivery enabled. Use your registered REAL email on the Forgot Password page.'
    & (Join-Path $PSScriptRoot 'start-local-api.ps1')
} finally {
    $secret = $null
    Remove-Item Env:SMTP_PASSWORD -ErrorAction SilentlyContinue
}
