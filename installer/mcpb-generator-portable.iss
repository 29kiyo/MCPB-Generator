; MCPB Generator - ポータブル版 (1つの exe)
;
; electron-builder の「portable」は、起動のたびに 約400MBを一時フォルダへ展開し直すため、毎回 10 秒以上かかります。
; この版は、初回だけ %LOCALAPPDATA%\MCPB Generator\portable\<バージョン> へ展開し、2回目以降は展開せずにそのまま起動します。
; インストール扱いにはなりません (スタートメニュー・レジストリ・アンインストール情報を作りません)。
; 消したいときは、上記のフォルダを削除してください。
;
; 使い方: ISCC.exe /DMyAppVersion=1.0.0 installer\mcpb-generator-portable.iss
; 事前に `npm run dist` で release\win-unpacked を作っておくこと

#ifndef MyAppVersion
  #define MyAppVersion "0.0.0"
#endif
#define MyAppName "MCPB Generator"
#define MyAppExeName "MCPB Generator.exe"

[Setup]
AppId={{6E0D5B1A-2C7F-4A38-8B6E-3F1D9C4A7E52}
AppName={#MyAppName} (Portable)
AppVersion={#MyAppVersion}
VersionInfoVersion={#MyAppVersion}
DefaultDirName={localappdata}\MCPB Generator\portable\{#MyAppVersion}
UsePreviousAppDir=no
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
DisableFinishedPage=yes
DisableWelcomePage=yes
Uninstallable=no
CreateUninstallRegKey=no
OutputDir=..\release
OutputBaseFilename=MCPB-Generator-{#MyAppVersion}-portable
SetupIconFile=..\build\icon.ico
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
; 言語選択のダイアログを出さず、OS の表示言語に合わせる (確認なしで起動したいため)
ShowLanguageDialog=no
LanguageDetectionMethod=uilanguage

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
#define JapaneseIsl AddBackslash(CompilerPath) + "Languages\Japanese.isl"
#if FileExists(JapaneseIsl)
Name: "japanese"; MessagesFile: "compiler:Languages\Japanese.isl"
#endif

[Files]
Source: "..\release\win-unpacked\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
; 展開が最後まで終わった目印 (スクリプトの順に配置されるので、必ず最後に入る)
Source: "portable-complete.txt"; DestDir: "{app}"; DestName: ".portable-complete"; Flags: ignoreversion

[Run]
; 展開が終わったら、そのままアプリを起動する (/SILENT で展開した場合も実行される)
Filename: "{app}\{#MyAppExeName}"; Parameters: "{code:CmdTail}"; Flags: nowait

[Code]
function PostMessage(hWnd: HWND; Msg: UINT; wParam: LongInt; lParam: LongInt): BOOL;
  external 'PostMessageW@user32.dll stdcall';

function CmdTail(Param: String): String;
begin
  Result := GetCmdTail;
end;

// 展開済みなら、展開せずにそのまま起動して終了する (2回目以降はこちら)
function InitializeSetup(): Boolean;
var
  Dir: String;
  Rc: Integer;
begin
  Result := True;
  Dir := ExpandConstant('{localappdata}\MCPB Generator\portable\{#MyAppVersion}');
  if FileExists(Dir + '\.portable-complete') and FileExists(Dir + '\{#MyAppExeName}') then
  begin
    Exec(Dir + '\{#MyAppExeName}', GetCmdTail, Dir, SW_SHOWNORMAL, ewNoWait, Rc);
    Result := False;
  end;
end;

// 初回の展開では「インストール準備完了」の確認ページを出さず、そのまま展開を始める
function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (PageID = wpReady);
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  // 念のため: 確認ページが表示された場合は、「インストール」ボタンを自動で押す (BM_CLICK)
  if CurPageID = wpReady then
    PostMessage(WizardForm.NextButton.Handle, $00F5, 0, 0);
end;