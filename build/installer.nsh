; Runs at the end of the KeySound install: sets up the VB-CABLE virtual microphone.
!macro customInstall
  DetailPrint "Setting up the virtual microphone (VB-CABLE)..."
  ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --install-cable'
!macroend
