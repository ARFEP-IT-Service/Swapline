; Swapline Desktop (Tauri) – Ergänzungen zum Installationsprogramm.
; Vorher: Swapline bis 0.25 (Electron, %LOCALAPPDATA%\Programs\swapline) still entfernen. Einstellungen, Konten, Chats und
; gekoppelte Geräte liegen in %APPDATA%\Swapline und bleiben (die Electron-Version löscht sie beim Entfernen nicht).
; Danach: kam das Update aus der Electron-Version (electron-updater startet mit --force-run), Swapline gleich starten.
!macro NSIS_HOOK_PREINSTALL
  IfFileExists "$LOCALAPPDATA\Programs\swapline\Uninstall Swapline.exe" 0 swapline_no_electron
    DetailPrint "Swapline (Electron) wird entfernt – Einstellungen und Chats bleiben"
    ExecWait '"$LOCALAPPDATA\Programs\swapline\Uninstall Swapline.exe" /currentuser /S _?=$LOCALAPPDATA\Programs\swapline'
    Delete "$LOCALAPPDATA\Programs\swapline\Uninstall Swapline.exe"
    RMDir /r "$LOCALAPPDATA\Programs\swapline"
  swapline_no_electron:
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "--force-run" $R1
  IfErrors swapline_no_run 0
    Exec '"$INSTDIR\Swapline.exe"'
  swapline_no_run:
!macroend
