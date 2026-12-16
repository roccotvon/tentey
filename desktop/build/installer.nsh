; Tentey's walkthrough installer: Welcome -> Installing -> Finish ("Run Tentey" checked).
; electron-builder includes this file ahead of its own installer.nsi (build.nsis.include), so top-level
; !defines here are already set when its assistedInstaller.nsh inserts the MUI pages.
;
; Note: electron-builder inserts the `customHeader` macro AFTER the pages have been inserted, so page
; texts can't live there. The welcome page is added by `customWelcomePage` (assisted installers have no
; welcome page otherwise), and the finish page texts are top-level defines that MUI_PAGE_FINISH picks up.

!ifndef BUILD_UNINSTALLER
  !define MUI_FINISHPAGE_TITLE "Tentey is ready"
  !define MUI_FINISHPAGE_TEXT "Tentey is installed. You'll find it on your desktop and in the Start menu.$\r$\n$\r$\nClick Finish to close this window."
!endif

; Welcome page, with the sidebar art (MUI_WELCOMEFINISHPAGE_BITMAP is set from build.nsis.installerSidebar).
; Its Next button reads "Install", since the next visible page is the install itself.
!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Welcome to Tentey"
  !define MUI_WELCOMEPAGE_TEXT "Tentey takes notes of your meetings and keeps every one of them in one place.$\r$\n$\r$\nIt installs just for you, in under a minute, with no administrator rights needed.$\r$\n$\r$\nClick Install to begin."
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW tenteyWelcomeShow
  !insertmacro MUI_PAGE_WELCOME

  Function tenteyWelcomeShow
    GetDlgItem $0 $HWNDPARENT 1
    SendMessage $0 ${WM_SETTEXT} 0 "STR:&Install"
  FunctionEnd
!macroend

; Per-user only: skip the "Anyone who uses this computer / Only for me" page that assisted installers
; otherwise show, and always install into the current user's profile (no UAC prompt).
!macro customInstallMode
  !ifndef BUILD_UNINSTALLER
    StrCpy $isForceCurrentInstall "1"
  !endif
!macroend
