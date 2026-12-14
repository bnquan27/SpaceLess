param([string]$GoogleClientId = $env:SPACELESS_GOOGLE_CLIENT_ID, [switch]$WithoutGoogle)
$ErrorActionPreference = 'Stop'
$desktop = Join-Path (Split-Path $PSScriptRoot) 'desktop'
$version = (Select-String -Path "$desktop\Cargo.toml" -Pattern '^version = "(.+)"').Matches[0].Groups[1].Value

$compiler = @(
    (Get-Command ISCC.exe -ErrorAction SilentlyContinue).Source
    "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe"
    "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (!$compiler) { throw 'Chưa có Inno Setup 6.' }
if ($WithoutGoogle) { $GoogleClientId = '' }
elseif ($GoogleClientId -notlike '*.apps.googleusercontent.com') {
    throw 'Thiếu SPACELESS_GOOGLE_CLIENT_ID. Dùng -WithoutGoogle nếu chấp nhận tắt đăng nhập Google.'
}

$env:SPACELESS_GOOGLE_CLIENT_ID = $GoogleClientId
$env:CARGO_TARGET_DIR = "$desktop\target"
Push-Location $desktop
try { cargo build --release --locked --bin spaceless } finally { Pop-Location }
if ($LASTEXITCODE) { throw 'Build app thất bại.' }

$api = if ($env:SPACELESS_API_URL) { $env:SPACELESS_API_URL } else { (Select-String -Path "$desktop\src\net.rs" -Pattern 'STAGING_API_URL: &str = "(.+)"').Matches[0].Groups[1].Value }
& $compiler /Qp "/DAppVersion=$version" "/DAppExe=$desktop\target\release\spaceless.exe" "/DCredential=SpaceLess/$($api.TrimEnd('/'))/" "$PSScriptRoot\spaceless.iss"
if ($LASTEXITCODE) { throw 'Tạo bộ cài thất bại.' }

$setup = Get-Item "$desktop\target\installer\SpaceLess-$version-x64-Setup.exe"
'{0}  {1:N1} MB  SHA-256 {2}' -f $setup.FullName, ($setup.Length / 1MB), (Get-FileHash $setup).Hash
