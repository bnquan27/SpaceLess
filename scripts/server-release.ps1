[CmdletBinding()]
param(
    [ValidateSet('BuildTest', 'RunTest')][string]$Action = 'BuildTest',
    [string]$TestDatabaseUrl = $env:SPACELESS_TEST_DATABASE_URL,
    [string]$Psql = 'psql.exe'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$target = Join-Path $root 'server/target'
$slot = Join-Path $target 'server-test'
$testExe = Join-Path $slot 'spaceless-server.exe'
$bind = '127.0.0.1:55640'
$db = [uri]$TestDatabaseUrl
if (!$db.IsAbsoluteUri -or $db.Scheme -notin 'postgresql','postgres' -or
    $db.Host -ne '127.0.0.1' -or $db.Port -ne 55639 -or $db.Query -or $db.Fragment) {
    throw 'Use a PostgreSQL URL on the isolated 127.0.0.1:55639 QA cluster (no URI options).'
}
if (($Action -eq 'RunTest' -and $db.AbsolutePath -cne '/spaceless_test_server') -or
    ($Action -eq 'BuildTest' -and $db.AbsolutePath -cnotmatch '^/spaceless_test_ci_[a-z0-9_]+$')) {
    throw 'RunTest requires spaceless_test_server; BuildTest requires an empty spaceless_test_ci_* database.'
}

# Never inherit Stable configuration into a Test process. Save and restore the
# caller's environment without printing secrets.
$variables = @(Get-ChildItem Env: | Where-Object Name -Match '^(AWS_|S3_|SMTP_|LIVEKIT_|FILE_GATEWAY_|SERVER_|GOOGLE_OAUTH_|APP_WEB_RISK_|SNOWFLAKE_|SPACELESS_MAINTENANCE$|SPACELESS_TEST_WEB_RISK_LIVE$|PG)' | Select-Object -ExpandProperty Name)
$variables += 'APP_JWT_SECRET','DATABASE_URL','SERVER_BIND','SERVER_MODE','CARGO_TARGET_DIR'
$saved = @{}
foreach ($name in $variables) { $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }

function Invoke-Checked([scriptblock]$Command, [string]$Failure) {
    # Native stderr is progress for Cargo, not the result of the command.
    $ErrorActionPreference = 'Continue'
    & $Command 2>&1 | ForEach-Object { Write-Host $_ }
    if ($LASTEXITCODE -ne 0) { throw "$Failure (exit $LASTEXITCODE)." }
}

New-Item -ItemType Directory -Path $slot -Force | Out-Null
$lock = [IO.File]::Open((Join-Path $slot 'channel.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
$pending = Join-Path $slot 'spaceless-server.pending.exe'
Push-Location -LiteralPath $root
try {
    foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name, $null, 'Process') }
    $env:DATABASE_URL = $TestDatabaseUrl
    if ($Action -eq 'RunTest') {
        $key = $env:SPACELESS_TEST_SERVER_JWT_SECRET
        if ($key.Length -lt 32 -or $key -ceq $saved['APP_JWT_SECRET']) { throw 'Set a separate SPACELESS_TEST_SERVER_JWT_SECRET of at least 32 characters.' }
        if (!(Test-Path -LiteralPath $testExe -PathType Leaf)) { throw 'Build and verify Test first.' }
        if (Get-NetTCPConnection -LocalPort 55640 -State Listen -ErrorAction SilentlyContinue) { throw 'QA port 55640 is already in use.' }
        $env:APP_JWT_SECRET = $key
        $env:SERVER_MODE = 'api'
        $env:SERVER_BIND = $bind
        Invoke-Checked { & $testExe } 'Test server failed'
        return
    }

    $commit = git rev-parse HEAD
    if ($LASTEXITCODE -ne 0) { throw 'Git revision unavailable.' }
    $changes = git status --porcelain --untracked-files=normal
    if ($LASTEXITCODE -ne 0) { throw 'Git status unavailable.' }
    $env:CARGO_TARGET_DIR = $target
    Invoke-Checked { cargo build --manifest-path server/Cargo.toml --locked } 'Rust server build failed'
    Copy-Item -LiteralPath (Join-Path $target 'debug/spaceless-server.exe') -Destination $pending
    $hash = (Get-FileHash -LiteralPath $pending).Hash
    $evidence = Join-Path $root ('docs/qa/server-release-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
    # The runner creates separate API/gateway ports and generates QA provider keys.
    Invoke-Checked { node server/test/api-integration.mjs $pending $Psql $evidence } 'Server integration QA failed'
    if ((Get-FileHash -LiteralPath $pending).Hash -ne $hash) { throw 'Candidate changed during QA.' }
    $afterCommit = git rev-parse HEAD
    if ($LASTEXITCODE -ne 0 -or $commit -ne $afterCommit) { throw 'Git revision changed during QA.' }
    $afterChanges = git status --porcelain --untracked-files=normal
    if ($LASTEXITCODE -ne 0 -or (!$changes -and $afterChanges)) { throw 'Checkout changed during QA.' }
    if (Test-Path -LiteralPath $testExe) { [IO.File]::Replace($pending, $testExe, [NullString]::Value) }
    else { [IO.File]::Move($pending, $testExe) }
    @{ sha256 = $hash; commit = $commit; clean = !$changes; evidence = $evidence } | ConvertTo-Json |
        Set-Content -LiteralPath (Join-Path $slot 'build.json') -Encoding UTF8
    Write-Output "Test published: $testExe"
    Write-Output "SHA-256: $hash"
    if ($changes) { Write-Warning 'Dirty checkout: Test only; rebuild from a clean revision before approving for Stable.' }
} finally {
    if (Test-Path -LiteralPath $pending) { Remove-Item -LiteralPath $pending }
    Pop-Location
    foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name, $saved[$name], 'Process') }
    $lock.Dispose()
}