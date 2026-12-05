[CmdletBinding()]
param(
    [ValidateSet('Test', 'Stable')][string]$Channel = 'Test',
    [ValidatePattern('^[0-9a-fA-F]{64}$')][string]$ApprovedTestSha256
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$target = Join-Path $root 'src-tauri/target'
$api = 'https://spaceless-staging-api.whgaming200.workers.dev/api/v1'
$googleClientId = $env:VITE_GOOGLE_CLIENT_ID
if (!$googleClientId) { $googleClientId = $env:GOOGLE_OAUTH_CLIENT_ID }
if (!$googleClientId -or !$googleClientId.EndsWith('.apps.googleusercontent.com') -or
    $googleClientId.Length -gt 255 -or $googleClientId -match '\s') {
    throw 'Set VITE_GOOGLE_CLIENT_ID (public OAuth Client ID) before releasing desktop. Never put GOOGLE_OAUTH_CLIENT_SECRET in VITE_*.'
}
$stable = $Channel -eq 'Stable'
$testExe = Join-Path $target 'desktop-test/SpaceLessApp-Test.exe'
$testRecord = Join-Path $target 'desktop-test/build.json'
$output = $testExe
$identifier = 'app.spaceless.desktop.lobbyorbitindicatorlocal'
if ($stable) {
    $output = Join-Path $target 'desktop-stable/SpaceLessApp.exe'
    $identifier = 'app.spaceless.desktop.lobbyorbittouchpadlocal'
    if (!$ApprovedTestSha256) { throw 'Stable requires -ApprovedTestSha256 from an accepted Test build.' }
}

function Assert-Closed {
    if (Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($output)) -ErrorAction SilentlyContinue |
        Where-Object { !$_.Path -or $_.Path -eq $output }) {
        throw "Close the app before replacing $output."
    }
}

function Assert-SameSource {
    $head = git rev-parse HEAD
    if ($LASTEXITCODE -ne 0 -or $head -ne $commit) { throw 'The Git revision changed during release.' }
    $changes = git status --porcelain --untracked-files=normal
    if ($LASTEXITCODE -ne 0 -or $changes) { throw 'This release requires the same clean Git checkout as the accepted Test build.' }
}

function Publish-File([string]$Source, [string]$Destination) {
    $pending = "$Destination.pending"
    try {
        Copy-Item -LiteralPath $Source -Destination $pending
        if ((Get-FileHash -LiteralPath $Source).Hash -ne (Get-FileHash -LiteralPath $pending).Hash) {
            throw "Copy verification failed: $Destination"
        }
        if (Test-Path -LiteralPath $Destination) { [IO.File]::Replace($pending, $Destination, [NullString]::Value) }
        else { [IO.File]::Move($pending, $Destination) }
    } finally {
        if (Test-Path -LiteralPath $pending) { Remove-Item -LiteralPath $pending }
    }
}

New-Item -ItemType Directory -Path $target, (Split-Path -Parent $output) -Force | Out-Null
$lock = [IO.File]::Open((Join-Path $target 'desktop-release.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
$scratch = Join-Path ([IO.Path]::GetTempPath()) ('spaceless-desktop-release-' + [guid]::NewGuid())
$settings = @('VITE_SPACELESS_API_URL', 'VITE_GOOGLE_CLIENT_ID', 'CARGO_TARGET_DIR', 'SPACELESS_VERIFY_EXE', 'SPACELESS_VERIFY_GOOGLE_AUTH', 'SPACELESS_DESKTOP_STAGING', 'SPACELESS_DESKTOP_STAGING_TOKEN')
$previous = @{}
foreach ($name in $settings) { $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
Push-Location -LiteralPath $root
try {
    Assert-Closed
    $commit = git rev-parse HEAD
    if ($LASTEXITCODE -ne 0) { throw 'Could not identify the source revision.' }
    $changes = git status --porcelain --untracked-files=normal
    if ($LASTEXITCODE -ne 0) { throw 'Could not inspect the source checkout.' }
    $clean = !$changes
    if ($stable) {
        Assert-SameSource
        if (!(Test-Path -LiteralPath $testRecord) -or !(Test-Path -LiteralPath $testExe)) {
            throw 'Build and accept Test before publishing Stable.'
        }
        $approved = Get-Content -LiteralPath $testRecord -Raw | ConvertFrom-Json
        if (!$approved.clean -or $approved.commit -ne $commit -or $approved.sha256 -ne $ApprovedTestSha256 -or
            (Get-FileHash -LiteralPath $testExe).Hash -ne $ApprovedTestSha256) {
            throw 'The accepted Test hash must match Test and a clean build of the current Git revision.'
        }
    }

    New-Item -ItemType Directory -Path $scratch | Out-Null
    $config = Join-Path $scratch 'tauri.release.json'
    @{ identifier = $identifier } | ConvertTo-Json -Compress | Set-Content -LiteralPath $config -Encoding ASCII
    $env:VITE_SPACELESS_API_URL = $api
    $env:VITE_GOOGLE_CLIENT_ID = $googleClientId
    $env:CARGO_TARGET_DIR = Join-Path $target 'windows-release-qa'
    [Environment]::SetEnvironmentVariable('SPACELESS_DESKTOP_STAGING', $null, 'Process')
    [Environment]::SetEnvironmentVariable('SPACELESS_DESKTOP_STAGING_TOKEN', $null, 'Process')
    # Tauri writes progress to stderr; Windows PowerShell may turn that into
    # error records when output is redirected. Use the native exit code.
    $buildExit = & {
        $ErrorActionPreference = 'Continue'
        npm run tauri -- build --no-bundle --config $config 2>&1 | ForEach-Object { Write-Host $_ }
        $LASTEXITCODE
    }
    if ($buildExit -ne 0) { throw "Tauri build failed ($buildExit)." }

    $candidate = Join-Path $scratch ([IO.Path]::GetFileName($output))
    Copy-Item -LiteralPath (Join-Path $env:CARGO_TARGET_DIR 'release/spaceless-app.exe') -Destination $candidate
    $binaryText = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($candidate))
    if (!$binaryText.Contains($api) -or !$binaryText.Contains($identifier)) {
        throw 'Candidate API or application identifier does not match the release channel.'
    }
    if (!$binaryText.Contains($googleClientId)) {
        throw 'Candidate is missing the public Google Client ID; refusing to publish.'
    }
    $env:SPACELESS_VERIFY_EXE = $candidate
    $env:SPACELESS_VERIFY_GOOGLE_AUTH = '1'
    node scripts/qa/verify-ui.mjs desktop sign-in
    if ($LASTEXITCODE -ne 0) { throw 'Desktop sign-in smoke failed; the published EXE is unchanged.' }

    if ($clean) { Assert-SameSource }
    Assert-Closed
    $hash = (Get-FileHash -LiteralPath $candidate).Hash
    if ($stable -and (Test-Path -LiteralPath $output)) {
        $backup = Join-Path $scratch 'previous.zip'
        Compress-Archive -LiteralPath $output -DestinationPath $backup
        Publish-File $backup (Join-Path (Split-Path -Parent $output) 'previous.zip')
    }
    Publish-File $candidate $output
    if (!$stable) {
        $record = Join-Path $scratch 'build.json'
        @{ sha256 = $hash; commit = $commit; clean = $clean } | ConvertTo-Json | Set-Content -LiteralPath $record -Encoding ASCII
        Publish-File $record $testRecord
        if (!$clean) { Write-Warning 'Test was built from a dirty checkout; rebuild from a clean revision before accepting for Stable.' }
    }
    Write-Output "$Channel published: $output"
    Write-Output "SHA-256: $hash"
} finally {
    Pop-Location
    foreach ($name in $settings) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
    $lock.Dispose()
    if (Test-Path -LiteralPath $scratch) { Remove-Item -LiteralPath $scratch -Recurse }
}
