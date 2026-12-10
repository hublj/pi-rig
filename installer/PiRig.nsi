Unicode true

!include "MUI2.nsh"
!include "FileFunc.nsh"

!define APP_NAME "PiRig"
!define APP_VERSION "1.2.0"
!define APP_EXE "PiRig.exe"
!define APP_PUBLISHER "PiRig"
!define SRC_DIR "D:\gp-build"
!define ICON_FILE "D:\gp-ico\PiRig.ico"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\PiRig"

Name "${APP_NAME} ${APP_VERSION}"
OutFile "D:\gp-release\PiRig-Setup-${APP_VERSION}.exe"
; 软件一律装 D 盘，不占系统盘（安装向导里可改）
InstallDir "D:\Programs\${APP_NAME}"
InstallDirRegKey HKCU "Software\${APP_NAME}" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 64
BrandingText "${APP_NAME} ${APP_VERSION}"
ShowInstDetails show
ShowUninstDetails show

VIProductVersion "1.2.0.0"
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "FileDescription" "PiRig Setup"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "ProductVersion" "${APP_VERSION}"
VIAddVersionKey "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey "LegalCopyright" "${APP_PUBLISHER}"

!define MUI_ICON "${ICON_FILE}"
!define MUI_UNICON "${ICON_FILE}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "立即启动 PiRig"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ; 单实例安装检查：已在安装中就不再开第二个
  System::Call 'kernel32::CreateMutex(p 0, i 0, t "PiRigSetupMutex") p .r1 ?e'
  Pop $R0
  StrCmp $R0 "183" 0 +3
    MessageBox MB_OK|MB_ICONEXCLAMATION "安装程序已经在运行。"
    Abort
FunctionEnd

Section "PiRig 主程序" SEC_MAIN
  SectionIn RO
  SetOutPath "$INSTDIR"
  SetOverwrite on

  ; Electron 运行时 + 应用代码 + 生产依赖（整份目录，约 691 MB）
  File /r "${SRC_DIR}\*.*"

  ; 应用图标（快捷方式与安装信息共用）
  SetOutPath "$INSTDIR"
  File "${ICON_FILE}"

  ; 卸载器
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  ; 桌面与开始菜单快捷方式
  CreateShortCut "$DESKTOP\PiRig.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\PiRig.ico" 0 SW_SHOWNORMAL "" "PiRig 1.2.0 中文版"
  CreateDirectory "$SMPROGRAMS\PiRig"
  CreateShortCut "$SMPROGRAMS\PiRig\PiRig.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\PiRig.ico" 0 SW_SHOWNORMAL "" "PiRig 1.2.0 中文版"
  CreateShortCut "$SMPROGRAMS\PiRig\卸载 PiRig.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\PiRig.ico" 0

  ; 控制面板卸载入口
  WriteRegStr HKCU "Software\${APP_NAME}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\${APP_NAME}" "Version" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APP_NAME} ${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\PiRig.ico"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" "$\"$INSTDIR\Uninstall.exe$\""
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" "$\"$INSTDIR\Uninstall.exe$\" /S"
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1

  ; 记录安装体积，供“应用和功能”显示
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" "$0"
SectionEnd

Section "Uninstall"
  ; 结束正在运行的实例，避免文件占用删不掉
  ExecWait 'taskkill /F /IM ${APP_EXE}'
  Sleep 800

  Delete "$DESKTOP\PiRig.lnk"
  RMDir /r "$SMPROGRAMS\PiRig"

  ; 用户数据（会话、模型配置）保留在 %APPDATA%\pirig，卸载不删除
  RMDir /r "$INSTDIR"

  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "Software\${APP_NAME}"
SectionEnd
