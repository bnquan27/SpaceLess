param(
    [string]$DatabaseUrl = $env:DATABASE_URL,
    [string]$ToolRoot = '',
    [int]$Port = 18080,
    [switch]$LocalMail
)
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent
Set-Location -LiteralPath $repoRoot
if ($LocalMail -and $DatabaseUrl) {
    throw 'LocalMail refuses an inherited or supplied DATABASE_URL. Clear it; the test mailbox uses its own loopback database only.'
}
$localDatabaseName = if ($LocalMail) { 'spaceless_test_mailbox' } else { 'spaceless_ui_review' }
if (!$ToolRoot) {
    $ToolRoot = Join-Path $repoRoot '.runtime.local'
    $legacyRoot = Join-Path $env:TEMP 'spaceless-api-tools'
    if (!(Test-Path -LiteralPath (Join-Path $ToolRoot 'pgsql/bin/pg_ctl.exe')) -and
        (Test-Path -LiteralPath (Join-Path $legacyRoot 'pgsql/bin/pg_ctl.exe')) -and
        (Test-Path -LiteralPath (Join-Path $legacyRoot 'data-20261126/PG_VERSION'))) {
        $ToolRoot = $legacyRoot
    }
}

# This fallback uses only the isolated database created for the local UI test.
if (!$DatabaseUrl) {
    $pgCtl = Join-Path $ToolRoot 'pgsql/bin/pg_ctl.exe'
    $dataDir = Join-Path $ToolRoot 'data'
    if (Test-Path -LiteralPath (Join-Path $ToolRoot 'data-20261126/PG_VERSION')) { $dataDir = Join-Path $ToolRoot 'data-20261126' }
    if (!(Test-Path -LiteralPath $pgCtl)) {
        throw 'Run scripts/setup-local-postgres.ps1 first, or set DATABASE_URL for an existing PostgreSQL database. See docs/backend-current-ui.md.'
    }
    if (!(Test-Path -LiteralPath (Join-Path $dataDir 'PG_VERSION'))) {
        if ((Test-Path -LiteralPath $dataDir) -and (Get-ChildItem -LiteralPath $dataDir -Force | Select-Object -First 1)) {
            throw 'The local database directory is incomplete. Preserve it and choose a separate ToolRoot; no existing data was overwritten.'
        }
        & (Join-Path $ToolRoot 'pgsql/bin/initdb.exe') -D $dataDir -U spaceless_test -A trust --encoding=UTF8 --locale=C --no-instructions
        if ($LASTEXITCODE -ne 0) { throw 'Could not initialize local PostgreSQL.' }
    }
    & $pgCtl -D $dataDir status *> $null
    if ($LASTEXITCODE -ne 0) {
        & $pgCtl -D $dataDir -o '-h 127.0.0.1 -p 55432' -l (Join-Path $ToolRoot 'postgresql.log') -w start
        if ($LASTEXITCODE -ne 0) { throw 'Local PostgreSQL could not start.' }
    }
    $psql = Join-Path $ToolRoot 'pgsql/bin/psql.exe'
    $exists = & $psql -h 127.0.0.1 -p 55432 -U spaceless_test -d postgres -qAt -c "SELECT 1 FROM pg_database WHERE datname='$localDatabaseName'"
    if ($LASTEXITCODE -ne 0) { throw 'Could not inspect local database.' }
    if ($exists -ne '1') {
        & (Join-Path $ToolRoot 'pgsql/bin/createdb.exe') -h 127.0.0.1 -p 55432 -U spaceless_test $localDatabaseName
        if ($LASTEXITCODE -ne 0) { throw 'Could not create spaceless_current_ui.' }
    }
    $DatabaseUrl = "postgres://spaceless_test@127.0.0.1:55432/$localDatabaseName"
}
$env:DATABASE_URL = $DatabaseUrl
$env:SERVER_BIND = "127.0.0.1:$Port"
if ($LocalMail) {
    $env:SMTP_HOST = '127.0.0.1'
    $env:SMTP_PORT = '11025'
    $env:SMTP_TLS = 'none'
    $env:SMTP_FROM = 'SpaceLess Local <no-reply@example.test>'
    $env:PASSWORD_RESET_URL = 'http://127.0.0.1:1421/reset-password'
    Remove-Item Env:SMTP_USERNAME,Env:SMTP_PASSWORD -ErrorAction SilentlyContinue
    Write-Host 'Local mail mode: start npm run mailbox, then open http://127.0.0.1:18025.'
}
$publicConfig = Join-Path $repoRoot '.env.local'
if (!(Test-Path -LiteralPath $publicConfig)) {
    Set-Content -LiteralPath $publicConfig -Value "VITE_API_ORIGIN=http://127.0.0.1:$Port`nVITE_FILE_ORIGIN=http://127.0.0.1:18081"
}
if (!$env:APP_JWT_SECRET) {
    $secretBytes = New-Object byte[] 48
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($secretBytes)
    $rng.Dispose()
    $env:APP_JWT_SECRET = [Convert]::ToBase64String($secretBytes)
}
$env:RUST_MIN_STACK = '16777216'
$binary = Join-Path $repoRoot 'server/target/debug/spaceless-server.exe'
if (!(Test-Path -LiteralPath $binary)) {
    throw 'Build the server first: cargo build --manifest-path server/Cargo.toml --locked'
}
Write-Host "API: http://127.0.0.1:$Port/api/v1"
Write-Host 'Open the web app at http://127.0.0.1:1421. Use Ctrl+C to stop the API.'
& $binary
exit $LASTEXITCODE
