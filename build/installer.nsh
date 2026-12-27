; Runs at the end of the KeySound install: offers to set up the VB-CABLE virtual microphone.
!macro customInstall
  MessageBox MB_YESNO|MB_ICONQUESTION "KeySound needs a virtual microphone so other apps can hear your sounds.$\r$\n$\r$\nDownload and install the free VB-CABLE audio driver from vb-audio.com now?$\r$\n$\r$\nYou can also do this later from inside KeySound." /SD IDYES IDNO skipCable
    DetailPrint "Setting up the virtual microphone (VB-CABLE)..."
    ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --install-cable'
  skipCable:
!macroend
