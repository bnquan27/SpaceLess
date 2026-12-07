param([string]$ToolRoot = (Join-Path (Split-Path $PSScriptRoot -Parent) '.runtime.local'))
$ErrorActionPreference = 'Stop'
$ToolRoot = [IO.Path]::GetFullPath($ToolRoot)
$pgCtl = Join-Path $ToolRoot 'pgsql/bin/pg_ctl.exe'
if (Test-Path -LiteralPath $pgCtl) { & $pgCtl --version; exit $LASTEXITCODE }
New-Item -ItemType Directory -Path $ToolRoot -Force | Out-Null
$archivePath = Join-Path $ToolRoot 'postgresql-17.12-1-windows-x64-binaries.zip'
$expected = 'A2CD8A774389347B70BE7748AC4A37EF43CB6EE539C5FC3E85AE264B15E4A04C'
$uri = 'https://get.enterprisedb.com/postgresql/postgresql-17.12-1-windows-x64-binaries.zip'
if (!(Test-Path -LiteralPath $archivePath)) { Invoke-WebRequest $uri -OutFile $archivePath -TimeoutSec 300 }
if ((Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash -ne $expected) {
    throw 'PostgreSQL archive SHA256 does not match the verified EDB release. No files were installed.'
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($archivePath)
try {
    foreach ($entry in $archive.Entries) {
        if ($entry.FullName -notmatch '^pgsql/(bin|lib|share)/' -or !$entry.Name) { continue }
        $destination = [IO.Path]::GetFullPath((Join-Path $ToolRoot $entry.FullName))
        if (!$destination.StartsWith($ToolRoot + [IO.Path]::DirectorySeparatorChar)) { throw 'Archive path outside runtime root' }
        New-Item -ItemType Directory -Path (Split-Path $destination -Parent) -Force | Out-Null
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$destination,$true)
    }
} finally { $archive.Dispose() }
& $pgCtl --version
if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL could not start; check the Windows runtime requirements.' }
Write-Host 'Ready. Run npm run backend. Local data stays in .runtime.local/data; preserve this directory.'
