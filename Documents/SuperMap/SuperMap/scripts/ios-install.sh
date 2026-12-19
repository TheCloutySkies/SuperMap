#!/usr/bin/env bash
# Rebuild and reinstall Good Palantir on a connected iPhone.
#
# A free Apple Account signs the app for seven days; after that it stops
# launching. Run this from anywhere to refresh it, without opening Xcode:
#
#   scripts/ios-install.sh                 # first connected iPhone
#   scripts/ios-install.sh <udid>          # a specific device
#   scripts/ios-install.sh --skip-build    # only re-sign and install (fastest)
#   scripts/ios-install.sh --allow-stale-web  # install even if the web bundle
#                                            # has no iOS Firebase config
#   DEVELOPMENT_TEAM=XXXXXXXXXX scripts/ios-install.sh
#
# --skip-build checks that ios/App/App/public holds the Firebase config from
# .env.ios first: a production web build has no iOS Google sign-in.
#
# It keeps the same bundle id (org.cloutyskies.goodpalantir), so saved points,
# preferences and accounts stay on the phone.
set -euo pipefail

cd "$(dirname "$0")/.."

SKIP_BUILD=0
ALLOW_STALE_WEB=0
UDID="${IOS_DEVICE_UDID:-}"
for arg in "$@"; do
  case "$arg" in
    --skip-build) SKIP_BUILD=1 ;;
    --allow-stale-web) ALLOW_STALE_WEB=1 ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    -*) echo "Unknown option: $arg" >&2; exit 2 ;;
    *) UDID="$arg" ;;
  esac
done

# The built web bundle has to carry the iOS Firebase config (from .env.ios),
# or the app starts with Google sign-in unavailable.
web_bundle_has_ios_firebase() {
  node -e '
    const fs = require("fs")
    const path = require("path")
    const root = process.cwd()
    const envFile = path.join(root, ".env.ios")
    const values = {}
    if (fs.existsSync(envFile)) {
      for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
        const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line)
        if (!match) continue
        let value = match[2].trim()
        if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("\x27") && value.endsWith("\x27"))) {
          value = value.slice(1, -1)
        }
        values[match[1]] = value
      }
    }
    const authDomain = values.VITE_FIREBASE_AUTH_DOMAIN || ""
    const projectId = values.VITE_FIREBASE_PROJECT_ID || ""
    const fallbackDomain = "good-palantir.firebaseapp.com"
    const fallbackProject = "good-palantir"
    const assets = path.join(root, "ios", "App", "App", "public", "assets")
    if (!fs.existsSync(assets)) process.exit(1)
    const files = fs.readdirSync(assets).filter((name) => name.endsWith(".js"))
    if (!files.length) process.exit(1)
    let bundle = ""
    for (const name of files) {
      try { bundle += fs.readFileSync(path.join(assets, name), "utf8") } catch {}
    }
    const domain = authDomain || fallbackDomain
    const project = projectId || fallbackProject
    const hasDomain = bundle.includes(domain) || bundle.includes(fallbackDomain)
    const hasProject = bundle.includes(project) || bundle.includes(fallbackProject)
    process.exit(hasDomain && hasProject ? 0 : 1)
  '
}

check_web_bundle() {
  if web_bundle_has_ios_firebase; then return 0; fi
  if [ "$ALLOW_STALE_WEB" -eq 1 ]; then
    echo "Warning: the web bundle has no iOS Firebase config; continuing because --allow-stale-web was given." >&2
    return 0
  fi
  cat >&2 <<'EOF'
The installed web bundle has no iOS Firebase config, so Google sign-in would be unavailable.
Run npm run build:ios (or drop --skip-build), then run this script again.
Pass --allow-stale-web to install anyway.
EOF
  return 1
}

if ! xcode-select -p 2>/dev/null | grep -q '/Xcode.*\.app/Contents/Developer'; then
  cat >&2 <<'EOF'
Xcode is not installed (or not selected).
  1. Install Xcode from the App Store.
  2. sudo xcode-select -s /Applications/Xcode.app
  3. sudo xcodebuild -license accept
EOF
  exit 1
fi

if [ ! -d ios/App/App.xcodeproj ]; then
  echo "ios/App is missing. Run: npx cap add ios" >&2
  exit 1
fi

if [ "$SKIP_BUILD" -eq 0 ]; then
  echo "Building the web bundle for iOS…"
  npm run build:ios
  npx cap sync ios
fi

if ! check_web_bundle; then
  exit 2
fi

if [ -z "$UDID" ]; then
  DEVICES_JSON="$(mktemp)"
  xcrun devicectl list devices --json-output "$DEVICES_JSON" --timeout 10 >/dev/null 2>&1 || true
  UDID="$(node -e '
    const fs = require("fs")
    let data = {}
    try { data = JSON.parse(fs.readFileSync(process.argv[1], "utf8")) } catch {}
    const list = data?.result?.devices || []
    const live = list.filter((d) => String(d?.connectionProperties?.tunnelState || "").toLowerCase() === "connected")
    const ios = live.filter((d) => String(d?.hardwareProperties?.platform || "").toLowerCase() === "ios")
    // Simulators also show as connected; prefer a real, wired iPhone.
    const physical = ios.filter((d) => String(d?.hardwareProperties?.reality || "").toLowerCase() === "physical")
    const pick = physical[0]
      || ios.find((d) => String(d?.connectionProperties?.transportType || "").toLowerCase() === "wired")
      || ios[0]
      || live[0]
    if (pick) process.stdout.write(pick.identifier || pick?.hardwareProperties?.udid || "")
  ' "$DEVICES_JSON" 2>/dev/null || true)"
  rm -f "$DEVICES_JSON"
fi

if [ -z "$UDID" ]; then
  echo "No iPhone found. Plug it in, unlock it once, and turn on Settings → Privacy & Security → Developer Mode (iOS 16+)." >&2
  exit 1
fi

TEAM="${DEVELOPMENT_TEAM:-}"
if [ -z "$TEAM" ]; then
  TEAM="$(sed -n 's/.*DEVELOPMENT_TEAM = \([A-Z0-9][A-Z0-9]*\);.*/\1/p' ios/App/App.xcodeproj/project.pbxproj 2>/dev/null | head -1 || true)"
fi
if [ -z "$TEAM" ]; then
  cat >&2 <<'EOF'
No Apple development team is set yet.
Open ios/App/App.xcodeproj in Xcode once, select the App target →
Signing & Capabilities → Team → your Personal Team (it appears after signing
in at Xcode → Settings → Accounts). Then run this script again; it reads the
team from the project from then on.
EOF
  exit 1
fi

DERIVED="ios/DerivedData/device"
if [ -d ios/App/App.xcworkspace ]; then
  XCODE_TARGET=(-workspace ios/App/App.xcworkspace)
else
  XCODE_TARGET=(-project ios/App/App.xcodeproj)
fi

echo "Signing with team $TEAM and building for the iPhone…"
xcodebuild "${XCODE_TARGET[@]}" \
  -scheme App \
  -configuration Debug \
  -destination 'generic/platform=iOS' \
  -derivedDataPath "$DERIVED" \
  -allowProvisioningUpdates \
  -allowProvisioningDeviceRegistration \
  "DEVELOPMENT_TEAM=$TEAM" \
  build

APP="$DERIVED/Build/Products/Debug-iphoneos/App.app"
if [ ! -d "$APP" ]; then
  echo "Build finished without $APP" >&2
  exit 1
fi

echo "Installing on ${UDID}..."
xcrun devicectl device install app --device "$UDID" "$APP"

# Open the app right away; a failure here is not fatal, the icon is installed.
xcrun devicectl device process launch --device "$UDID" org.cloutyskies.goodpalantir >/dev/null 2>&1 || true

echo "Done. The 7-day profile starts now: run this script again before it runs out."
