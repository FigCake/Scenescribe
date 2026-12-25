!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$INSTDIR\language.txt"
  RmDir "$INSTDIR"
  ${If} $UpdateMode <> 1
    SetShellVarContext current
    RmDir /r "$LOCALAPPDATA\${BUNDLEID}\work"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  FileOpen $0 "$INSTDIR\language.txt" w
  FileWrite $0 "$LANGUAGE"
  FileClose $0
!macroend
