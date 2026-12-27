<div align="center">

<img src="build/icon-mac.png" width="120" alt="KeySound icon">

# KeySound

**Press a key, play a sound into your microphone.**

A hotkey soundboard for macOS and Windows. Your sounds go into a virtual microphone,
mixed with your real voice, so everyone in your Discord, Zoom, Meet or in-game voice chat hears them.

[**Download the latest release**](https://github.com/smitdudhat/Soundboard/releases/latest)

</div>

![KeySound in dark mode](docs/screenshot-dark.png)

## Features

- **Global hotkeys.** Assign any key or combination to a sound and trigger it from any app, even while a game is in focus.
- **Plays into your microphone.** Sounds are sent to a virtual microphone that other apps can select as their input.
- **Your voice stays in.** Your real microphone is mixed into the same virtual microphone, so people hear you and the sounds together.
- **Hear it yourself.** A separate monitor output with its own volume plays the sounds in your headphones.
- **Ten demo sounds included.** Air Horn, Applause, Boing, Buzzer, Ding, Drum Roll, Laser, Rimshot, Sad Trombone and Ta-Da.
- **Your own sounds.** Add MP3, WAV, OGG, M4A, AAC, FLAC, WebM or Opus files with the button or by dropping them on the window.
- **Per-sound volume, search, and a stop-all key.**
- **Tray icon.** Closing the window keeps KeySound running in the menu bar or system tray so your keys keep working.
- **Light and dark themes**, following your system by default.

<details>
<summary>Light mode</summary>

![KeySound in light mode](docs/screenshot-light.png)

</details>

## Install

Download the installer for your system from the [releases page](https://github.com/smitdudhat/Soundboard/releases/latest).

| System | File | Virtual microphone |
| --- | --- | --- |
| macOS (Intel) | `KeySound-x.y.z.dmg` | **KeySound Mic**, installed by the app on first launch |
| Windows 10/11 (64-bit) | `KeySound-Setup-x.y.z.exe` | **VB-CABLE**, set up by the installer |

### macOS

1. Open the `.dmg` and drag KeySound to Applications.
2. Launch KeySound. It asks for your password once to install its virtual microphone, **KeySound Mic**.
3. Allow microphone access when macOS asks. KeySound needs it to mix your voice in.

### Windows

1. Run the installer. At the end it asks whether to download and open the official [VB-CABLE](https://vb-audio.com/Cable/) setup; choose **Yes**.
2. Click **Install Driver** in the VB-CABLE window, then restart your PC.

> [!NOTE]
> The installers are not code-signed yet. Windows SmartScreen shows a warning (choose **More info → Run anyway**),
> and macOS may block the app (right-click the app and choose **Open**, or allow it under
> **System Settings → Privacy & Security**). The Windows build has not been widely tested yet.

## Use it in a call or game

1. In KeySound, check that the status under the logo says **Live**.
2. In the other app, choose the virtual microphone as your input device:
   - macOS: **KeySound Mic**
   - Windows: **CABLE Output (VB-Audio Virtual Cable)**
3. Click the key badge on a sound, press the key you want, and you are done. Right-click the badge to clear it.

**Discord:** go to **User Settings → Voice & Video**, set **Input Device** as above, and turn off
**Noise Suppression**, **Echo Cancellation** and automatic input sensitivity. Otherwise Discord treats
sound effects as background noise and removes them.

### Choosing keys

A sound key is captured system-wide while KeySound is running, so a bare letter or number stops
typing in other apps. Numpad keys, F13–F24, or combinations with Ctrl / Shift / Alt work best.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| Status says **Setup needed** | Click **Install** in the banner and finish the setup. On Windows, restart after installing VB-CABLE. |
| You hear the sound but others do not | Make sure the other app's microphone is the virtual one, and that noise suppression is off. |
| Not sure where the sound gets lost | Watch the **Sending** meter under "Virtual mic". If it moves when you talk or play a sound, KeySound is doing its part and the other app's microphone setting is the problem. |
| Others hear the sounds but not your voice | Turn on **My microphone** in the sidebar and pick your real microphone. A note appears there if the microphone is blocked. |
| A key badge shows ⚠ | Another app or the system already uses that key. Pick a different one. |
| No sound anywhere after plugging in a device | KeySound reconnects by itself within a few seconds. If not, quit from the tray icon and reopen. |

## Build from source

Requires [Node.js](https://nodejs.org) 20 or newer.

```bash
git clone https://github.com/smitdudhat/Soundboard.git
cd Soundboard
npm install
npm start
```

Build the installers into `dist/`:

```bash
npm run dist:mac
npm run dist:win
```

Other tools:

| Command | What it does |
| --- | --- |
| `python3 tools/make-demo-sounds.py` | Regenerates the demo sounds (they are synthesized, not recorded). |
| `npx electron tools/make-icons.js` | Regenerates the app and tray icons. |
| `tools/build-mac-driver.sh` | Rebuilds the KeySound Mic driver. Needs Xcode. |

## Project layout

```
main.js            App window, tray, global hotkeys, file storage, driver install
preload.js         Safe bridge between the window and the main process
renderer/          Interface and audio engine (Web Audio)
demo-sounds/       Bundled demo sounds
assets/, build/    Tray icons, app icons, Windows installer script
drivers/mac/       KeySound Mic virtual audio driver and its installer script
tools/             Scripts that generate sounds, icons and the driver
```

## How it works

KeySound runs two audio outputs at once: one to the virtual microphone device and one to your
speakers or headphones. A virtual microphone is a loopback device: whatever is played into its
output appears on its input, which other apps can select as a microphone. KeySound also captures
your real microphone and plays it into the same device, so the other app receives one combined signal.

## Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).

Signing is being set up: releases up to 1.0.0 are unsigned. Signed Windows installers are built from this
repository by the [Windows release workflow](.github/workflows/windows-release.yml) on GitHub-hosted runners.

- **Committers and reviewers:** [contributors](https://github.com/smitdudhat/Soundboard/graphs/contributors)
- **Approvers:** [repository owner](https://github.com/smitdudhat)

### Privacy policy

This program will not transfer any information to other networked systems unless specifically requested by
the user or the person installing or operating it. KeySound makes only these network requests:

- **Update check.** KeySound asks GitHub (this repository's releases) whether a newer version exists, at start
  and every few hours. On Windows a newer version is downloaded from GitHub and installed the next time the
  app restarts; on macOS the app only shows a notice with a download link. No personal data is sent. Turn it
  off any time from the tray icon menu: **Check for updates automatically**.
- **VB-CABLE download.** On Windows, the VB-CABLE driver is downloaded from vb-audio.com, and only after you
  confirm it during setup or click **Install**.

### Uninstalling

- **Windows:** use **Settings → Apps → Installed apps → KeySound → Uninstall**. VB-CABLE is removed separately with its own setup program.
- **macOS:** delete KeySound from Applications. To remove the virtual microphone, delete
  `/Library/Audio/Plug-Ins/HAL/KeySoundMic.driver` and restart.

## License

KeySound is released under the [MIT License](LICENSE). Third-party components are listed in [NOTICE](NOTICE).

The macOS virtual microphone, `drivers/mac/KeySoundMic.driver`, is a renamed build of
[BlackHole](https://github.com/ExistentialAudio/BlackHole) by Existential Audio Inc. and is licensed
under [GPL-3.0](drivers/mac/LICENSE-driver.txt). Its source is unmodified; see
[drivers/mac/README.md](drivers/mac/README.md) for details and how to rebuild it.

On Windows, KeySound uses [VB-CABLE](https://vb-audio.com/Cable/) by VB-Audio, which is donationware
and is downloaded from its official site during setup. It is not included in this repository.
