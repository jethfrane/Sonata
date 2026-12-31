# Native Apps (macOS, Windows, iOS & Android)

Sonata is built as an offline-first PWA wrapping `dist/`. The same production bundle packages natively for all 4 platforms: **macOS** & **Windows** via Tauri v2 (`src-tauri/tauri.conf.json`), and **iOS** & **Android** via Capacitor (`capacitor.config.json`) or Trusted Web Activity (TWA).

## Prerequisite: Build Web Bundle

```sh
npm run build
```

All native targets serve the static bundle from `dist/` with full offline storage and Web Audio support.

---

## macOS (`.dmg` / `.app`) — Tauri v2

1. Install Rust (`rustup`), Xcode Command Line Tools (`xcode-select --install`), and Tauri CLI:
   ```sh
   npm install -D @tauri-apps/cli
   ```
2. Build `.app` and `.dmg`:
   ```sh
   npx tauri build
   ```
3. Outputs appear under `src-tauri/target/release/bundle/macos/` and `src-tauri/target/release/bundle/dmg/`.
4. **Checklist:**
   - [ ] Identifier: `xyz.jethrofrane.sonata`
   - [ ] Window defaults: `1280×820`, min `380×600`
   - [ ] Microphone entitlement for Chromatic Tuner (`com.apple.security.device.audio-input`)
   - [ ] Code signing & notarization (Apple Developer ID) for Gatekeeper distribution

## Windows (`.msi` / `.exe`) — Tauri v2

1. Install Rust (`rustup`), Visual Studio Build Tools (C++ workload), and WebView2 Runtime (pre-installed on Windows 11).
2. Build `.msi` and NSIS `.exe`:
   ```sh
   npx tauri build
   ```
3. Outputs appear under `src-tauri/target/release/bundle/msi/` and `src-tauri/target/release/bundle/nsis/`.
4. **Checklist:**
   - [ ] Identifier: `xyz.jethrofrane.sonata`
   - [ ] Window defaults: `1280×820`, min `380×600`
   - [ ] Optional EV/OV Authenticode code signing for SmartScreen reputation
   - [ ] Test offline launch, print/PDF export, and keyboard shortcuts (`Cmd/Ctrl+K`, `Cmd/Ctrl+\`)

## iOS (Xcode / Capacitor)

1. Add the native platform (not committed to git) and sync `dist/`:
   ```sh
   npx @capacitor/cli add ios
   npm run cap:sync
   ```
2. Open `ios/App/App.xcworkspace` in Xcode.
3. **Checklist:**
   - [ ] Signing & provisioning profile for `xyz.jethrofrane.sonata`
   - [ ] `contentInset: "always"` enabled in `capacitor.config.json` + `viewport-fit=cover`
   - [ ] 1024×1024 App Store icon (`public/icons/icon-512.png` source)
   - [ ] `NSMicrophoneUsageDescription` in `Info.plist` for Chromatic Tuner
   - [ ] Privacy policy URL: `https://sonata.jethrofrane.xyz/privacy`

## Android (Android Studio / Capacitor or TWA)

- **Capacitor:**
  ```sh
  npx @capacitor/cli add android
  npm run cap:sync
  ```
  Open `android/` in Android Studio and build a signed AAB/APK (`backgroundColor: "#121316"` pre-configured).
- **TWA (Bubblewrap):**
  1. `npx @bubblewrap/cli init --manifest https://sonata.jethrofrane.xyz/manifest.webmanifest`
  2. Host `/.well-known/assetlinks.json` on `sonata.jethrofrane.xyz` with your signing key SHA-256 fingerprint.
  3. `npx @bubblewrap/cli build`
- **Checklist:**
  - [ ] 512×512 adaptive & maskable icons (`public/icons/icon-maskable-512.png`)
  - [ ] `RECORD_AUDIO` permission for Chromatic Tuner
  - [ ] Offline mode verified (Service Worker + localStorage)
  - [ ] Privacy policy URL: `https://sonata.jethrofrane.xyz/privacy`
