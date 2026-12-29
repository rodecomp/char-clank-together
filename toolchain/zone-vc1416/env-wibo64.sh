export HOME=/tmp
export TMP='Z:\tmp' TEMP='Z:\tmp'
TD_CL='/opt/toolchain/VC/Tools/MSVC/14.16.27023/bin/Hostx86/x86/cl.exe'
td_cl() {
  wibo32 "$TD_CL" "$@"
}
