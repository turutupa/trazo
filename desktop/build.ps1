# Build the diary's desktop app for Windows x64 (works on x64 or Arm64 Windows with VS Build Tools + rustup).
# Output: target\x86_64-pc-windows-msvc\release\quiet-diary.exe
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
rustup target add x86_64-pc-windows-msvc
cargo build --release --target x86_64-pc-windows-msvc
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Get-Item target\x86_64-pc-windows-msvc\release\quiet-diary.exe | Select-Object FullName, Length
