; BookIsland upgrade directory compatibility. This code only reads installer
; records. It never relocates or deletes the application's user-data folders.
!include "LogicLib.nsh"
!include "FileFunc.nsh"

!macro BOOKISLAND_UPGRADE_FUNCTIONS
Var BookIslandPreviousInstallDir

; Stack input/output: a directory, optionally quoted or ending in a slash.
Function BookIslandNormalizeDirectory
  Exch $0
  Push $1
  Push $2
  StrCpy $1 $0 1
  ${If} $1 == '$\"'
    StrCpy $0 $0 "" 1
    StrCpy $1 $0 1 -1
    ${If} $1 == '$\"'
      StrLen $2 $0
      IntOp $2 $2 - 1
      StrCpy $0 $0 $2
    ${EndIf}
  ${EndIf}
  bookisland_trim_slash:
    StrLen $2 $0
    ${If} $2 > 3
      StrCpy $1 $0 1 -1
      ${If} $1 == '\'
      ${OrIf} $1 == '/'
        IntOp $2 $2 - 1
        StrCpy $0 $0 $2
        Goto bookisland_trim_slash
      ${EndIf}
    ${EndIf}
  Pop $2
  Pop $1
  Exch $0
FunctionEnd

; Extract a directory from the registered executable, without executing the
; command or retaining arbitrary arguments. Quoted paths can contain spaces.
Function BookIslandUninstallDirectory
  Exch $0
  Push $1
  Push $2
  StrCpy $1 $0 1
  ${If} $1 == '$\"'
    StrCpy $2 1
    bookisland_find_quote:
      StrCpy $1 $0 1 $2
      ${If} $1 == ''
        StrCpy $0 ''
        Goto bookisland_command_done
      ${EndIf}
      ${If} $1 == '$\"'
        IntOp $2 $2 - 1
        StrCpy $0 $0 $2 1
        Goto bookisland_command_parent
      ${EndIf}
      IntOp $2 $2 + 1
      Goto bookisland_find_quote
  ${Else}
    ${IfNot} ${FileExists} '$0'
      StrCpy $0 ''
      Goto bookisland_command_done
    ${EndIf}
  ${EndIf}
  bookisland_command_parent:
    ${GetParent} '$0' $0
  bookisland_command_done:
  Pop $2
  Pop $1
  Exch $0
FunctionEnd

; Return an existing BookIsland program directory. The stable Windows
; identity-specific uninstall record wins over cached/default locations.
Function BookIslandResolveExistingInstallation
  Push $0
  Push $1
  StrCpy $0 ''
  ReadRegStr $1 SHCTX '${UNINSTKEY}' 'UninstallString'
  Push $1
  Call BookIslandUninstallDirectory
  Pop $1
  ${If} $1 != ''
  ${AndIf} ${FileExists} '$1\${MAINBINARYNAME}.exe'
    StrCpy $0 $1
    Goto bookisland_resolve_done
  ${EndIf}
  ReadRegStr $1 SHCTX '${UNINSTKEY}' 'InstallLocation'
  Push $1
  Call BookIslandNormalizeDirectory
  Pop $1
  ${If} $1 != ''
  ${AndIf} ${FileExists} '$1\${MAINBINARYNAME}.exe'
    StrCpy $0 $1
    Goto bookisland_resolve_done
  ${EndIf}
  ReadRegStr $1 SHCTX '${MANUPRODUCTKEY}' ''
  Push $1
  Call BookIslandNormalizeDirectory
  Pop $1
  ${If} $1 != ''
  ${AndIf} ${FileExists} '$1\${MAINBINARYNAME}.exe'
    StrCpy $0 $1
  ${EndIf}
  bookisland_resolve_done:
  StrCpy $BookIslandPreviousInstallDir $0
  Pop $1
  Exch $0
FunctionEnd

; $0 is the exit status consumed by Tauri's existing uninstall error handling.
; Always use /UPDATE during an upgrade, so old uninstallers retain user data.
Function BookIslandUninstallPrevious
  Push $1
  StrCpy $0 2
  StrCpy $1 $BookIslandPreviousInstallDir
  ${If} $1 == ''
    Call BookIslandResolveExistingInstallation
    Pop $1
  ${EndIf}
  ${If} $1 != ''
  ${AndIf} ${FileExists} '$1\uninstall.exe'
    ClearErrors
    ExecWait '$\"$1\uninstall.exe$\" /UPDATE /P _?=$1' $0
    ${If} ${Errors}
      StrCpy $0 2
    ${EndIf}
  ${Else}
    SetErrors
  ${EndIf}
  Pop $1
FunctionEnd
!macroend