# Native Apps (iOS & Android)

Sonata is built as an offline-first PWA and is ready to be packaged as a native iOS or Android app using Capacitor or Trusted Web Activity (TWA).

## Capacitor Setup

1. Build the production bundle:
   ```sh
   npm run build
   ```
2. Add the native platforms (not committed to git):
   ```sh
   npx @capacitor/cli add ios
   npx @capacitor/cli add android
   ```
3. Sync web assets after any change:
   ```sh
   npm run cap:sync
   ```

## iOS (Xcode)

- Open the generated `ios/App/App.xcworkspace` in Xcode.
- App icons are in `public/icons/` (`icon-512.png`, `apple-touch-icon.png`).
- Configure signing & provisioning profile for `xyz.jethrofrane.sonata`.
- Safe-area insets (`env(safe-area-inset-*)`) and `viewport-fit=cover` are already configured.

## Android (Capacitor or TWA)

- **Capacitor:** Open `android/` in Android Studio, build AAB/APK.
- **TWA (Bubblewrap):**
  1. `npx @bubblewrap/cli init --manifest https://sonata.jethrofrane.xyz/manifest.webmanifest`
  2. Host `/.well-known/assetlinks.json` on `sonata.jethrofrane.xyz` with your signing key SHA-256 fingerprint.
  3. `npx @bubblewrap/cli build`

## Store Checklist

- [ ] App icons (1024×1024 iOS, 512×512 adaptive Android)
- [ ] Privacy policy URL: `https://sonata.jethrofrane.xyz/privacy`
- [ ] Offline mode verified (Service Worker + local storage)
- [ ] Microphone permission string for Chromatic Tuner (`NSMicrophoneUsageDescription` on iOS)
