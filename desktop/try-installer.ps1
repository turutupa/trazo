# Installs Trazo, opens it, updates it and removes it (and tries both while it is open), and looks at every step whether it is as it should be.
# Only for a machine nobody writes on (the build's own): it uses the real places, ~\diary too.
param([Parameter(Mandatory)][string]$Setup, [string]$Pictures = 'pictures')
$ErrorActionPreference = 'Stop'
if (-not $env:CI) { throw 'This is for the build machine: it would use your own diary.' }
$app = "$env:LOCALAPPDATA\Programs\Trazo"
$log = "$env:LOCALAPPDATA\trazo\app.log"
$url = 'http://127.0.0.1:7450'
$null = New-Item -ItemType Directory $Pictures -Force
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

function Assert-That($What, $Is) { if ($Is) { "ok    $What" } else { throw "WRONG $What" } }
function Wait-Until($What, [scriptblock]$Is, $Seconds = 60) {
  $end = (Get-Date).AddSeconds($Seconds)
  while (-not (& $Is)) { if ((Get-Date) -gt $end) { throw "WRONG $What (after $Seconds s)" }; Start-Sleep -Milliseconds 250 }
  "ok    $What"
}
function Save-Picture($Name) {
  $r = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $b = [Drawing.Bitmap]::new($r.Width, $r.Height)
  [Drawing.Graphics]::FromImage($b).CopyFromScreen($r.Location, [Drawing.Point]::Empty, $r.Size)
  $b.Save("$((Resolve-Path $Pictures).Path)\$Name.png")
}
function Get-Mine { Get-Process trazo, pythonw -ErrorAction Ignore | Where-Object { $_.Path -like "$app\*" } }
function Start-Setup($Name) {
  (Start-Process $Setup "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG=`"$((Resolve-Path $Pictures).Path)\$Name.log`"" -PassThru -Wait).ExitCode
}
function Install-It($Name) { Assert-That "$Name ends well" ((Start-Setup $Name) -eq 0) }
function Open-It {
  if (Test-Path $log) { Remove-Item -LiteralPath $log }
  Start-Process "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Trazo.lnk"
  Wait-Until 'it opens from the Start menu and the diary is painted' { (Test-Path $log) -and ((Get-Content $log -Raw) -match 'the diary is painted') }
  Start-Sleep 3
  Get-Content $log
}
function Close-It {
  $null = (Get-Mine | Where-Object ProcessName -EQ trazo).CloseMainWindow()
  Wait-Until 'closing the window stops everything' { -not (Get-Mine) } 20
}
function Remove-It {
  # (the uninstaller goes on in a copy of itself, so its own end says nothing)
  Start-Process "$app\unins000.exe" '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -Wait
}

Assert-That 'the machine is new to Trazo' (-not (Test-Path $app) -and -not (Test-Path "$HOME\diary"))
Install-It 'install'
Open-It
Save-Picture 'first-start'
Add-Type -Namespace Look -Name Window -MemberDefinition @'
public struct Box { public int Left, Top, Right, Bottom; }
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Box box);
'@
$box = [Look.Window+Box]::new()
$null = [Look.Window]::GetWindowRect((Get-Mine | Where-Object ProcessName -EQ trazo).MainWindowHandle, [ref]$box)
$room = [Windows.Forms.Screen]::PrimaryScreen.WorkingArea
"window $($box.Left),$($box.Top) to $($box.Right),$($box.Bottom); room $($room.Width) x $($room.Height)"
# (Windows counts an edge of a few pixels that is not seen)
Assert-That 'all of the window is on the screen' ($box.Top -ge 0 -and $box.Left -ge -10 -and $box.Right -le $room.Right + 10 -and $box.Bottom -le $room.Bottom + 10)
Assert-That 'it runs with the Python that came with it' ((Get-Mine).ProcessName -contains 'pythonw')

$day = "$url/api/day/$(Get-Date -Format yyyy-MM-dd)"
Invoke-RestMethod $day | ConvertTo-Json -Compress
$file = "$HOME\diary\$(Get-Date -Format yyyy)\$(Get-Date -Format yyyy-MM-dd).md"
$null = New-Item -ItemType Directory (Split-Path $file) -Force
[IO.File]::WriteAllText($file, "Walked home under the first stars.`n")
Assert-That 'a day in the diary''s folder is read' ((Invoke-RestMethod $day | ConvertTo-Json) -match 'first stars')

Remove-It
Start-Sleep 5
Assert-That 'it is not removed while it is open' ((Test-Path "$app\trazo.exe") -and (Get-Mine))

Assert-That 'nor updated while it is open' (((Start-Setup 'update-refused') -ne 0) -and (Get-Mine))
Close-It
$old = "$app\app\static\from-an-older-version.txt"
Set-Content $old 'old'
Install-It 'update'
Assert-That 'an update takes away what an older version left' (-not (Test-Path $old))
Open-It
Save-Picture 'after-update'
Close-It

Remove-It
Wait-Until 'the uninstall leaves no program behind' { -not (Test-Path $app) } 60
Assert-That 'nor in the Start menu' (-not (Test-Path "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Trazo.lnk"))
Assert-That 'and the diary is as it was' ([IO.File]::ReadAllText($file) -eq "Walked home under the first stars.`n")
