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
  ; Programme pro Benutzer gehören nach %LOCALAPPDATA%\Programs (wie bisher) – Standard von Tauri wäre %LOCALAPPDATA%\Swapline.
  ; Ein selbst gewählter Ordner bleibt.
  ; (Tauri hat den Zielordner schon mit SetOutPath angelegt – danach neu setzen und den leeren Ordner entfernen)
  StrCmp $INSTDIR "$LOCALAPPDATA\Swapline" 0 swapline_dir_done
    RMDir "$INSTDIR"
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Swapline"
    SetOutPath $INSTDIR
  swapline_dir_done:
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "--force-run" $R1
  IfErrors swapline_no_run 0
    Exec '"$INSTDIR\Swapline.exe"'
  swapline_no_run:
!macroend
