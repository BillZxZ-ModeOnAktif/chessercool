; Custom NSIS steps for Chess Vision AI.
; The desktop shortcut is optional: the user is asked during a normal (interactive) installation.
; Silent runs (including automatic updates) never create one, so an update cannot bring back a shortcut the user declined.

!macro customInstall
  IfSilent skipDesktopShortcut
  MessageBox MB_YESNO|MB_ICONQUESTION "Create a desktop shortcut for ${PRODUCT_NAME}?" IDNO skipDesktopShortcut
    CreateShortCut "$DESKTOP\${PRODUCT_FILENAME}.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0
  skipDesktopShortcut:
!macroend

!macro customUnInstall
  ; Remove only the shortcut and program files. %APPDATA%\Chess Vision AI (user data) is intentionally left untouched.
  Delete "$DESKTOP\${PRODUCT_FILENAME}.lnk"
!macroend
