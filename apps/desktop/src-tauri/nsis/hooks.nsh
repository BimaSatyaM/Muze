!define MUI_HEADERIMAGE_RIGHT

!macro NSIS_HOOK_POSTINSTALL
  Push $0
  Push $1
  FindFirst $0 $1 "$LOCALAPPDATA\Packages\Microsoft.Windows.Search_cw5n1h2txyewy\LocalState\AppIconCache\*"
  _muze_cache_loop:
    StrCmp $1 "" _muze_cache_done
    Delete "$LOCALAPPDATA\Packages\Microsoft.Windows.Search_cw5n1h2txyewy\LocalState\AppIconCache\$1\com_muze_player*"
    FindNext $0 $1
    Goto _muze_cache_loop
  _muze_cache_done:
  FindClose $0
  ClearErrors
  Pop $1
  Pop $0
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
