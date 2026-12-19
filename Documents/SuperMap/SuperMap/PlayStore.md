# Good Palantir on Android: an APK or the Play Store

Good Palantir on iPhone is a Capacitor 9 wrapper around the same React build
(`ios/App`). Android is the same web app in a second Capacitor project, so no page
has to be rewritten to get an APK. A few iPhone-only bridges need an Android
answer, or to be switched off on Android, before a release.

## What is already in place

- `capacitor.config.json`: app id `org.cloutyskies.goodpalantir`, name "Good
  Palantir", `webDir: "dist"`, `androidScheme: "https"`, and the
  `@capacitor-firebase/authentication` Google provider trait.
- Every web plugin is a Capacitor plugin with an Android side: geolocation,
  browser, share, filesystem, status bar, app and haptics.
- `src/lib/apiBase.js` sends a native app to `https://supermap-api.onrender.com`
  and the API answers CORS for the app, so Android talks to the same API with no
  change.
- Firebase config for the web build is in `.env` (the browser's own); the iOS
  build reads `.env.ios`. An Android build is a normal `npm run build`, so the
  same `.env` values (project `good-palantir`) are in the bundle.

## What is iPhone-only today

- The native screens in `src/mobile/Mobile*Native.jsx` (Home, Maps, Batman,
  Crime, News, Tools, Forensics, Messages, Settings, ThielBot, Handover,
  Bulletin, Search) are SwiftUI and talk to two iOS plugins, `GoodPhone` (17
  registrations) and `BatmanNative`. Android has neither, so those calls would
  fail.
- The same `GoodPhone` plugin is used from shared code (`nativeActions.js` links,
  share sheet and exports, `nativeRouteBridge.jsx`, `backupBridge.js`) for
  browser, share, files and route readiness. On Android those branches need the
  web behaviour or an Android plugin.
- `isNativeApp()` is true on any Capacitor platform (29 files use it). On Android
  `MobileApp.jsx` would choose the SwiftUI-backed screens and the `GoodPhone`
  calls.
- Everything in `ios/App/App/*.swift` lives only in the iPhone project: Flock and
  aircraft map layers, Print, Siri shortcuts, Spotlight, quick actions,
  background refresh, iCloud Drive backup, native Google sign-in screens.

The shortest path to an APK is therefore to let Android use the web phone shell
and web actions, which were already built for the browser and work in the Android
WebView:

1. Export a helper from `src/lib/nativePlatform.js` that means "the iPhone
   wrapper", e.g. `isIosNativeApp()` = `isNativeApp() && isIosNative()`.
2. In `src/mobile/MobileApp.jsx` and `src/App.jsx`, use `isIosNativeApp()` where
   they choose a SwiftUI screen or hide the browser-only page. Leave
   `apiBase.js` on `isNativeApp()`, so Android still calls Render directly and
   never `localhost`.
3. In `src/lib/nativeActions.js`, `backupBridge.js` and
   `src/lib/nativeRouteBridge.jsx`, use `isIosNativeApp()` for the `GoodPhone`
   calls, so Android falls back to `window.open`, `navigator.share`, an anchor
   download and its WebView. The maps mode and open-case requests then work
   through the web phone pages.
4. `@capacitor-firebase/authentication` has an Android side, so
   `signInGoogleNative()` in `SuperMapAccounts.jsx` can stay as it is: its
   `signInWithGoogle()` opens the Android Google account picker and returns the
   same ID token. `MobileAccountNative.jsx` should still handle the account page
   with a web shell on Android.

Later, the SwiftUI screens can be ported one by one (a native Map with MapKit is
iOS only; Google Maps / MapLibre would replace it).

## 1. A debug APK in an afternoon

1. Install Android Studio (the current release), open it once and let it install
   the Android SDK (Platform 36 and Build Tools). It brings its own JDK 21;
   Capacitor 9 needs JDK 21 (this Mac has Java 17 today, and no Android Studio
   or SDK yet).
2. Add the Android platform package and project from the web folder:

   ```
   npm install @capacitor/android@^9.2.0
   npx cap add android
   ```

   This makes `android/` (commit it; it is the Android project). Set
   `applicationId "org.cloutyskies.goodpalantir"`, `compileSdk 36`,
   `targetSdk 36` and `minSdk 23` in `android/app/build.gradle` if Capacitor's
   defaults are older than the Play Store's current minimum.
3. Build the web bundle and copy it in:

   ```
   npm run build
   npx cap sync android
   ```

   The native app already tells `apiBase.js` to use the Render API; no
   `VITE_API_URL` is needed. If RSS news images use `http://` URLs, set
   `android:usesCleartextTraffic="true"` in
   `android/app/src/main/AndroidManifest.xml` (Android blocks plain HTTP
   otherwise).
4. Make the debug build:

   ```
   cd android
   ./gradlew assembleDebug
   ```

   The APK is `android/app/build/outputs/apk/debug/app-debug.apk`. With USB
   debugging on the phone: `adb install -r app-debug.apk`; or copy the file to
   the phone and open it, allowing "install unknown apps".

Without the Android platform package, `npx cap add android` cannot run: this Mac
does not have `@capacitor/android` or the Android SDK yet.

## 2. A signed APK to share (no Play Store)

A debug APK is signed with the debug key, so it installs but cannot update a
Play Store build later. Make an upload key once and sign with it:

1. Create the key (keep it safe; losing it means a new package on Play):

   ```
   keytool -genkey -v -keystore ~/goodpalantir-upload.jks \
     -keyalg RSA -keysize 2048 -validity 10000 -alias upload
   ```

2. Put its passwords in `android/key.properties` (gitignored):

   ```
   storePassword=...
   keyPassword=...
   keyAlias=upload
   storeFile=/Users/cloutyskies/goodpalantir-upload.jks
   ```

3. In `android/app/build.gradle`, read `key.properties`, add a `release`
   signing config and use it in `buildTypes.release`.
4. Make the signed APK:

   ```
   cd android
   ./gradlew assembleRelease
   ```

   The APK is `android/app/build/outputs/apk/release/app-release.apk`; anyone can
   sideload it, and the same key can sign the Play Store build.

That is the "at least an APK" route: whoever you send the APK to installs it by
opening it and allowing "install unknown apps".

## 3. Google sign-in on Android

Firebase needs an Android app entry and the SHA fingerprints of the signing key:

1. In Firebase console → project `good-palantir` → Add app → Android, package
   name `org.cloutyskies.goodpalantir`. Download `google-services.json` into
   `android/app/google-services.json` (keep it out of git, as
   `GoogleService-Info.plist` is on iOS).
2. Run `cd android && ./gradlew signingReport` and copy the SHA-1 and SHA-256 of
   the debug key (and of the upload key for release) into Firebase → Project
   settings → Your Android app.
3. Add the Google Services Gradle plugin to the project and app `build.gradle`:
   `classpath 'com.google.gms:google-services:4.4.x'` at the top and
   `apply plugin: 'com.google.gms.google-services'` in the app; Capacitor's
   Android docs show the exact lines.
4. `npx cap sync android` and make the APK again. The Google provider trait is
   already in `capacitor.config.json`.

## 4. Google Play

1. Open a Google Play Console account: $25 once, not a subscription.
2. Create the app: "Good Palantir", default language, free, app category (e.g.
   Tools or Maps), package `org.cloutyskies.goodpalantir`.
3. Make the Play bundle and upload it to internal testing first:

   ```
   cd android
   ./gradlew bundleRelease
   ```

   `android/app/build/outputs/bundle/release/app-release.aab` goes to Testing →
   Internal testing; add the email addresses of your testers; install from the
   Play link on the phone.

4. Fill in what the console asks for before production:
   - Store listing: name, short description (80 characters), full description
     (4000), the 512×512 icon, a 1024×500 feature graphic and at least two
     phone screenshots (the app's screens in dark mode).
   - Privacy policy URL (a public page, e.g. on the web app) and the Data safety
     form: account email and name, location, photos and files, and whether they
     can be deleted.
   - Content rating questionnaire (no ads; no age-restricted content) and the
     target audience.
   - Data deletion: the Settings screen already has Delete account; say where in
     the Data safety form.
   - Play App Signing, which keeps the signing key Google's; upload your upload
     key or let Play generate it.
5. Google's policies want: sign-in that works without an account where the app
   is readable without one (the app already opens read-only; the account page has
   "Continue without an email"), no unexpected redirects, and an accurate Data
   safety form.
6. For a personal (non-business) account, Play requires a closed test with at
   least 12 testers for 14 days before production. For an organization account
   this is not needed.

## Order that gets there soonest

1. Add `@capacitor/android` and `npx cap add android`, gate the iPhone-only
   bridges with `isIosNativeApp()`, build a debug APK, install it on a phone and
   test the web phone shell.
2. Add Firebase's `google-services.json` and SHA fingerprints, test Google
   sign-in.
3. Make the upload key and signed APK for sharing.
4. Open Play Console, upload the AAB to internal testing, then fill in the
   listing and data safety for production.
