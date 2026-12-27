#!/bin/sh
# Installs the KeySound Mic virtual audio driver. Run as root with the driver path as $1.
set -e
DEST="/Library/Audio/Plug-Ins/HAL"
mkdir -p "$DEST"
rm -rf "$DEST/KeySoundMic.driver"
cp -R "$1" "$DEST/KeySoundMic.driver"
chown -R root:wheel "$DEST/KeySoundMic.driver"
xattr -dr com.apple.quarantine "$DEST/KeySoundMic.driver" 2>/dev/null || true
# Restart the audio service so the new device shows up without a reboot.
killall coreaudiod 2>/dev/null || launchctl kickstart -k system/com.apple.audio.coreaudiod 2>/dev/null || true
