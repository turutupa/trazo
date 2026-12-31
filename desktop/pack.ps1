# Makes the installer: desktop\target\installer\Trazo-<version>-setup.exe
# Needs trazo.exe (build.ps1), the page (npm ci && npm run build) and Inno Setup 6. The version is the one in tauri.conf.json.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Set-Location $PSScriptRoot
$root = Split-Path $PSScriptRoot
$stage = "$PSScriptRoot\target\stage"
$version = (Get-Content tauri.conf.json -Raw | ConvertFrom-Json).version
$exe = "$PSScriptRoot\target\x86_64-pc-windows-msvc\release\trazo.exe"

# The Python that comes with the app: the official embeddable one, always this very file
$pythonUrl = 'https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip'
$pythonHash = '4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3'

if (Test-Path $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
$null = New-Item -ItemType Directory "$stage\app"

Copy-Item $exe $stage
if ([Text.Encoding]::Latin1.GetString([IO.File]::ReadAllBytes($exe)) -match '(?i)vcruntime140\.dll') {
  throw 'trazo.exe asks for vcruntime140.dll, which a new Windows does not have'
}

$zip = "$PSScriptRoot\target\python.zip"
if (-not (Test-Path $zip)) { Invoke-WebRequest $pythonUrl -OutFile $zip }
if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $pythonHash) { throw 'python.zip is not the file it should be' }
Expand-Archive $zip "$stage\python"
Add-Content "$stage\python\python312._pth" "`n..\app"

if (-not (Test-Path "$root\static\app.js")) { throw 'static\app.js is missing: npm ci && npm run build' }
Copy-Item "$root\server.py", "$root\ai_engine.py", "$root\catalog.json" "$stage\app"
Copy-Item "$root\static" "$stage\app\static" -Recurse

# The licences of what is built into the page and into trazo.exe (fonts, sounds and Python carry their own)
$parts = @(Get-ChildItem "$root\node_modules" -Recurse -Depth 2 -Filter package.json | ForEach-Object {
    $p = Get-Content $_ -Raw | ConvertFrom-Json
    if ($p.name -and $p.name -notmatch '^(@esbuild/|esbuild$)') { [pscustomobject]@{ name = $p.name; version = $p.version; license = $p.license; dir = $_.DirectoryName } }
  })
$crates = cargo metadata --format-version 1 --locked --filter-platform x86_64-pc-windows-msvc | ConvertFrom-Json
if ($LASTEXITCODE) { throw 'cargo metadata failed' }
$parts += $crates.packages | Where-Object source | ForEach-Object {
  [pscustomobject]@{ name = $_.name; version = $_.version; license = $_.license; dir = Split-Path $_.manifest_path }
}
$text = foreach ($p in $parts) {
  '=' * 100; "$($p.name) $($p.version)  ($($p.license))"; ''
  Get-ChildItem $p.dir -File | Where-Object Name -Match '^(licen[sc]e|copying|notice)' | ForEach-Object { Get-Content $_ -Raw }
}
Set-Content "$stage\LICENCES.txt" $text
"licences of $($parts.Count) parts"

$iscc = @("${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe") |
  Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw 'Inno Setup 6 is missing: https://jrsoftware.org/isinfo.php' }
& $iscc /Qp "/DVersion=$version" installer.iss
if ($LASTEXITCODE) { exit $LASTEXITCODE }
Get-Item "target\installer\Trazo-$version-setup.exe" | Select-Object FullName, Length
