export HOME=/tmp
export TMP='Z:\tmp' TEMP='Z:\tmp'
TD_CL='/opt/toolchain/VC/bin/cl.exe'
td_cl() {
  wibo "$TD_CL" "$@"
}
