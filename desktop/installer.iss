; Trazo's installer for Windows (Inno Setup 6). desktop\pack.ps1 gathers the files and runs this.
; For one person, without administrator rights: %LOCALAPPDATA%\Programs\Trazo. The diary (~\diary) and the choices made
; in Settings (~\.trazo) are never touched, neither by an update nor by an uninstall.

#ifndef Version
  #error Run desktop\pack.ps1
#endif
#define Stage "target\stage"

[Setup]
AppId={{B0E0B1D2-6C0B-4F0B-9A55-7A1C2E9D4F31}
AppName=Trazo
AppVersion={#Version}
AppVerName=Trazo {#Version}
AppPublisher=Trazo
VersionInfoVersion={#Version}
DefaultDirName={localappdata}\Programs\Trazo
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
CloseApplications=no
WizardStyle=modern
SetupIconFile=icons\icon.ico
UninstallDisplayIcon={app}\trazo.exe
Compression=lzma2/max
SolidCompression=yes
OutputDir=target\installer
OutputBaseFilename=Trazo-{#Version}-setup

[Tasks]
Name: desktopicon; Description: "Put Trazo on the desktop too"; Flags: unchecked

[InstallDelete]
; what an earlier version had and this one may not
Type: filesandordirs; Name: "{app}\app\static"
Type: filesandordirs; Name: "{app}\app\__pycache__"

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{userprograms}\Trazo"; Filename: "{app}\trazo.exe"
Name: "{userdesktop}\Trazo"; Filename: "{app}\trazo.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\trazo.exe"; Description: "Open Trazo"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}\app\__pycache__"

[Messages]
ConfirmUninstall=Remove %1 from this computer?%n%nYour diary stays where it is, in the folder "diary" of your user folder.

[Code]
const
  Client = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  OpenApp = 'local.trazo-sim'; { held by the app while it is open }

{ The window is drawn by WebView2, which Windows 11 has and nearly every Windows 10. }
function HasWebView: Boolean;
var
  V: String;
begin
  Result := (RegQueryStringValue(HKLM32, 'SOFTWARE\' + Client, 'pv', V) or RegQueryStringValue(HKCU, 'Software\' + Client, 'pv', V))
    and (V <> '') and (V <> '0.0.0.0');
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
begin
  Result := '';
  if HasWebView then
    Exit;
  try
    DownloadTemporaryFile('https://go.microsoft.com/fwlink/p/?LinkId=2124703', 'webview2.exe', '', nil);
    Exec(ExpandConstant('{tmp}\webview2.exe'), '/silent /install', '', SW_HIDE, ewWaitUntilTerminated, Code);
  except
    Log(GetExceptionMessage);
  end;
  if not HasWebView then
    Result := 'Trazo needs Microsoft Edge WebView2, and it could not be installed. Check the internet connection and try again, '
      + 'or install it from https://developer.microsoft.com/microsoft-edge/webview2';
end;

{ An open diary is never closed from here: someone may be writing in it. }
function IsClosed: Boolean;
begin
  Result := True;
  while Result and CheckForMutexes(OpenApp) do
    Result := SuppressibleMsgBox('Trazo is open. Close it, then choose Retry.', mbError, MB_RETRYCANCEL, IDCANCEL) = IDRETRY;
end;

function InitializeSetup: Boolean;
begin
  Result := IsClosed;
end;

function InitializeUninstall: Boolean;
begin
  Result := IsClosed;
end;
