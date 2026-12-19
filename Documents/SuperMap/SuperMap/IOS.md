# Good Palantir on an iPhone (free Apple Account)

The same React build in a Capacitor wrapper: no rewrite, one native project in
`ios/App`. A free Apple Account signs it with a **Personal Team** — the app runs
on your own iPhone, rebuilds weekly, and never goes near the App Store.

What the free account means in practice: builds stop opening after **7 days**
(run `scripts/ios-install.sh` again to refresh), and there is no TestFlight,
App Store listing, push notifications or universal links. Saved points, prefs
and accounts stay on the phone across a reinstall (same bundle id
`org.cloutyskies.goodpalantir`).

## What is already wired

- `capacitor.config.json`: appId `org.cloutyskies.goodpalantir`, appName
  "Good Palantir", `webDir: "dist"`, `server.iosScheme: "https"` (the default
  `capacitor://` breaks `history.pushState` that `BrowserRouter` uses),
  background `#080c0a`, pinch zoom off, SPM with the Google trait.
- Plugins: geolocation, browser, share, filesystem, status-bar, app, haptics
  and `@capacitor-firebase/authentication`.
- `npm run build:ios` builds with Vite mode `ios`; `npm run ios:sync` builds
  and copies the bundle into `ios/App`.
- API base (`src/lib/apiBase.js`): the iOS build talks to
  `https://supermap-api.onrender.com` directly, never to `localhost:3001`.
- Location: `src/lib/nativeGeolocation.js` swaps in the Capacitor plugin at
  boot, so the app asks with the native permission prompt.
- Links, exports and shares: Safari view for links, iOS share sheet for links,
  PDF/image/report/case exports, and the print-map print button sends its PDF
  to the share sheet. The webview's fullscreen button is hidden on the phone.
- Layout: the phone shell is the default in the wrapper; the browser's
  "layout?" prompt is skipped.
- Info.plist: location description, `ITSAppUsesNonExemptEncryption = false`,
  and `NSAllowsArbitraryLoadsInWebContent` for http news stills.

## One-time setup on this Mac

1. Install **Xcode** from the App Store (Capacitor 9 needs Xcode 27+, iOS 16+;
   only Command Line Tools are installed today).
   ```
   sudo xcode-select -s /Applications/Xcode.app
   sudo xcodebuild -license accept
   ```
2. Try the simulator first — it needs no Apple Account or signing:
   ```
   npm run ios:sync
   npx cap run ios          # pick an iPhone 16 simulator
   ```
3. In Xcode → **Settings → Accounts**, sign in with the Apple Account you made
   (no program enrollment). With a free account it shows as **Personal Team**.
4. The Xcode project is the shortcut **`~/Good Palantir.xcodeproj`** in your home
   folder (it points at `ios/App/App.xcodeproj`). The App target already uses
   your Personal Team (`DEVELOPMENT_TEAM = JC4BLR29WM`) with automatic signing;
   change the team under **Signing & Capabilities** if Xcode ever asks. The bundle
   id is already `org.cloutyskies.goodpalantir`.
5. On the iPhone: plug it in and trust the Mac; turn on
   **Settings → Privacy & Security → Developer Mode** (iOS 16+), restart when
   asked. After the first install, if iOS asks, trust the developer under
   **Settings → General → VPN & Device Management**.
6. Install and refresh:
   ```
   scripts/ios-install.sh               # build web, sync, build, install, open
   scripts/ios-install.sh --skip-build  # fast weekly re-sign + install
   ```
   The script reads the Personal Team id from the Xcode project after step 4
   (or pass `DEVELOPMENT_TEAM=XXXXXXXXXX`).

## Accounts and Google sign-in

`.env.ios` is local and gitignored. It is seeded from
`GoogleService-Info.plist`, so accounts, profiles, saved items and messages work
on the phone. If accounts ask for a Web key, replace the six values with the
Web app's config (Vercel → Settings → Environment Variables, or Firebase
console → Project settings → Your apps → Web app).

Native Google sign-in is already wired: the Firebase iOS app's
`GoogleService-Info.plist` is at `ios/App/App/GoogleService-Info.plist`
(gitignored), added to the App target's resources, and its reversed client ID
is in `Info.plist`'s URL types. If the plist is ever replaced, drop the new
download in `~/Downloads` and run `node scripts/ios-google.mjs`, then
`npm run ios:sync` and reinstall. The Capacitor Firebase Authentication
plugin calls `FirebaseApp.configure()` itself, so `AppDelegate.swift` needs no
Firebase snippet.

Nothing in this needs the paid Apple Developer Program. The API stays on
Render (the first launch after idle waits on its cold start; the home screen
already paints from the snapshot/seed).
