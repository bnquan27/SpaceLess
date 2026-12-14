#ifndef AppExe
  #error "Chạy packaging\build.ps1 để tạo bộ cài."
#endif
#define AppName "SpaceLess"
#define AppId "7B1C2E54-9A0F-4D3E-8C61-5D2F0A7E4B19"

[Setup]
AppId={{{#AppId}}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
VersionInfoVersion={#AppVersion}
DefaultDirName={autopf}\{#AppName}
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.19041
DisableDirPage=yes
DisableProgramGroupPage=yes
AppMutex=SpaceLessDesktop
SetupIconFile=..\desktop\icon.ico
WizardSmallImageFile=logo.png
UninstallDisplayIcon={app}\SpaceLess.exe
UninstallDisplayName={#AppName}
WizardStyle=modern
Compression=lzma2/max
SolidCompression=yes
OutputDir=..\desktop\target\installer
OutputBaseFilename=SpaceLess-{#AppVersion}-x64-Setup
ChangesAssociations=yes

[Files]
Source: "{#AppExe}"; DestDir: "{app}"; DestName: "SpaceLess.exe"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\SpaceLess.exe"

[Registry]
Root: HKCU; Subkey: "Software\Classes\spacelessapp"; ValueType: string; ValueData: "URL:SpaceLess"
Root: HKCU; Subkey: "Software\Classes\spacelessapp"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\spacelessapp\DefaultIcon"; ValueType: string; ValueData: """{app}\SpaceLess.exe"",0"
Root: HKCU; Subkey: "Software\Classes\spacelessapp\shell\open\command"; ValueType: string; ValueData: """{app}\SpaceLess.exe"" ""%1"""
Root: HKCU; Subkey: "Software\Classes\spacelessmembers"; ValueType: string; ValueData: "URL:SpaceLess"
Root: HKCU; Subkey: "Software\Classes\spacelessmembers"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\spacelessmembers\DefaultIcon"; ValueType: string; ValueData: """{app}\SpaceLess.exe"",0"
Root: HKCU; Subkey: "Software\Classes\spacelessmembers\shell\open\command"; ValueType: string; ValueData: """{app}\SpaceLess.exe"" ""%1"""

[Run]
Filename: "{app}\SpaceLess.exe"; Description: "Mở SpaceLess"; Flags: nowait postinstall skipifsilent

[Messages]
SetupAppTitle=Cài đặt
SetupWindowTitle=Cài đặt %1
UninstallAppTitle=Gỡ cài đặt
UninstallAppFullTitle=Gỡ cài đặt %1
ConfirmTitle=Xác nhận
ErrorTitle=Lỗi
InformationTitle=Thông tin
ButtonInstall=&Cài đặt
ButtonBack=< &Quay lại
ButtonNext=&Tiếp tục >
ButtonCancel=Hủy
ButtonFinish=&Hoàn tất
ButtonYes=&Có
ButtonNo=&Không
WizardReady=Sẵn sàng cài đặt
ReadyLabel1=SpaceLess sẽ được cài cho tài khoản Windows của bạn, không cần quyền quản trị.
ReadyLabel2a=Bấm Cài đặt để bắt đầu.
ReadyLabel2b=Bấm Cài đặt để bắt đầu.
WizardPreparing=Đang chuẩn bị
PreparingDesc=Đang chuẩn bị cài [name].
WizardInstalling=Đang cài đặt
InstallingLabel=Chờ một chút, [name] đang được cài trên máy của bạn.
FinishedHeadingLabel=Đã cài xong [name]
FinishedLabelNoIcons=Bạn có thể mở [name] từ menu Start.
FinishedLabel=Bạn có thể mở [name] từ menu Start.
ClickFinish=Bấm Hoàn tất để đóng cửa sổ này.
ExitSetupTitle=Dừng cài đặt
ExitSetupMessage=Chưa cài xong. Nếu dừng bây giờ, SpaceLess sẽ không được cài.%n%nDừng cài đặt?
SetupAppRunningError=%1 đang chạy.%n%nHãy đóng ứng dụng, rồi bấm OK để tiếp tục hoặc Hủy để dừng.
UninstallAppRunningError=%1 đang chạy.%n%nHãy đóng ứng dụng, rồi bấm OK để tiếp tục hoặc Hủy để dừng.
ConfirmUninstall=Gỡ %1 khỏi máy này?
UninstallStatusLabel=Chờ một chút, %1 đang được gỡ khỏi máy của bạn.
WizardUninstalling=Đang gỡ cài đặt
StatusUninstalling=Đang gỡ %1…
UninstalledAll=Đã gỡ %1 khỏi máy của bạn.
UninstalledMost=Đã gỡ %1. Một vài tệp chưa xóa được, bạn có thể tự xóa.
StatusExtractFiles=Đang chép tệp…
StatusCreateIcons=Đang tạo lối tắt…
StatusCreateRegistryEntries=Đang đăng ký liên kết mời…
StatusSavingUninstall=Đang lưu thông tin gỡ cài đặt…
StatusRunProgram=Đang hoàn tất…
StatusClosingApplications=Đang đóng ứng dụng…
StatusRollback=Đang hoàn lại thay đổi…
SetupAborted=Chưa cài được SpaceLess.%n%nHãy xử lý lỗi rồi mở lại bộ cài.
OnlyOnTheseArchitectures=SpaceLess chỉ chạy trên Windows 64-bit.%n%n%1
WinVersionTooLowError=SpaceLess cần %1 phiên bản %2 trở lên.

[Code]
const
  Uninstalls = 'Software\Microsoft\Windows\CurrentVersion\Uninstall';

function OldClient(Root: Integer): String;
var
  Keys: TArrayOfString;
  Name: String;
  Index: Integer;
begin
  Result := '';
  if RegGetSubkeyNames(Root, Uninstalls, Keys) then
    for Index := 0 to GetArrayLength(Keys) - 1 do
      if (Pos('{#AppId}', Keys[Index]) = 0)
        and RegQueryStringValue(Root, Uninstalls + '\' + Keys[Index], 'DisplayName', Name)
        and (Pos('SpaceLess', Name) = 1) then
        Result := Name;
end;

function InitializeSetup(): Boolean;
var
  Name: String;
begin
  Result := True;
  Name := OldClient(HKCU);
  if Name = '' then Name := OldClient(HKLM64);
  if Name = '' then Name := OldClient(HKLM32);
  if Name <> '' then
    SuppressibleMsgBox('Máy này còn bản cũ: ' + Name + '.' + #13#10#13#10
      + 'Bản cũ vẫn được giữ nguyên. Liên kết mời sẽ mở bằng bản mới. '
      + 'Bạn có thể tự gỡ bản cũ trong Cài đặt Windows, mục Ứng dụng.', mbInformation, MB_OK, IDOK);
end;

procedure DropScheme(Name: String);
var
  Command: String;
begin
  Name := 'Software\Classes\' + Name;
  if RegQueryStringValue(HKCU, Name + '\shell\open\command', '', Command)
    and (Pos(Lowercase(ExpandConstant('"{app}\SpaceLess.exe"')), Lowercase(Command)) = 1) then
    RegDeleteKeyIncludingSubkeys(HKCU, Name);
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
var
  Data: String;
  Code: Integer;
begin
  if Step <> usUninstall then Exit;
  DropScheme('spacelessapp');
  DropScheme('spacelessmembers');
  Data := ExpandConstant('{localappdata}\SpaceLess');
  if DirExists(Data)
    and (SuppressibleMsgBox('Xóa luôn cài đặt, bản nháp và đăng nhập đã lưu trên máy này?' + #13#10#13#10
      + 'Tài khoản và tin nhắn trên máy chủ không bị ảnh hưởng.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDNO) = IDYES) then
  begin
    DelTree(Data, True, True, True);
    Exec(ExpandConstant('{sys}\cmdkey.exe'), '/delete:"{#Credential}"', '', SW_HIDE, ewWaitUntilTerminated, Code);
  end;
end;
