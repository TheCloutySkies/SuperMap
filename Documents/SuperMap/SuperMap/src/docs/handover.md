# Handover

Last touched 2026-12-01. Read this before changing anything in
`Documents/SuperMap`.

This note ships with the app: it is `SuperMap/src/docs/handover.md` and is
rendered at `/handover`, so the build always carries the note that describes it.

## What is live right now

**Commit `9224e8f` — "Every stylesheet ends where it should, so the landing page
is styled again" — is pushed to `origin/main` and deployed by Vercel.**

Verified against the real site, not just locally:

- `https://goodpalantir.cloutyskies.org/` now serves `/assets/index-D5r0hEBK.css`,
  byte-identical to the local `dist/assets/index-D5r0hEBK.css` build.
- In that stylesheet `.land-page`, `.sm-auth-card`, `.sm-workspace`, `.msn-layer`,
  `.operations-home` and `.maplibregl-map` all sit at top level (brace depth 0).
  In the build it replaced (`index-D1GWLsI6.css`) 2638 of 3203 top-level rule
  sets were trapped inside `@media (max-width: 900px)` and did nothing above
  900px wide.
- The landing page and `/dashboard` were both opened at 1280x800 in a browser:
  the landing renders as the XP window on the blue backdrop with the ten-tile
  grid, and the desk renders as the full XP shell (title bar, File/View/Help,
  search box, live clock, taskbar, three columns of panelled windows). No
  console errors on either page.

The cause of the breakage was one missing `}` in
`SuperMap/src/features/accounts/msn.css` at the end of its
`@media (max-width: 900px)` block. esbuild does not fail on unbalanced CSS, it
merges the next sheet into the open block, so every rule after that point in the
bundle was nested and dead.

The guard that would have caught it is in the same commit:
`scripts/check-css-balance.mjs`, run by `npm run test:css` and by
`prebuild`, so `npm run build` and every Vercel build now fails loudly instead
of shipping a styled-wrong page. `[css] 65 stylesheets balanced.` today.

If a page ever looks unstyled again, check the deployed asset hash against
`dist/assets/` before reading any CSS: a stale deployment looks exactly like a
broken stylesheet.

## What is uncommitted in the working tree

A full security hardening pass, written but **not committed and not deployed**.
It is in `git status` (13 modified files, 5 new paths under
`Documents/SuperMap`). Nothing in it is live. Do not deploy the client half of
it before the Firestore rules: the client now reads
`users/{uid}/private/profile` (vault lock, email) and refuses anonymous writes,
both of which the deployed rules do not allow.

## Deploy order for the security pass

1. **Before the rules deploy**, while the current email-based admin check still
   passes, grant the owner the claim:
   `admin: true` for the owner account, then confirm it in a freshly minted ID
   token (`getIdTokenResult()`), not a cached one.
2. With the Admin SDK credentials, run the two data scripts:
   - `FIREBASE_SERVICE_ACCOUNT=... node Documents/SuperMap/situational-awareness-api/scripts/seed-starter-boards.mjs`
   - `FIREBASE_SERVICE_ACCOUNT=... node Documents/SuperMap/situational-awareness-api/scripts/migrate-users-private.mjs`
3. `bash Documents/SuperMap/scripts/deploy-firebase.sh` (rules + indexes +
   hosting, and it wires `storage.rules`).
4. Deploy the client, then the API on Render.
5. Only once `admin: true` is proven live, delete the email branch from
   `isAdmin()` in `firestore.rules` and redeploy the rules.

If the site is not served from `*.vercel.app`, `ALLOWED_ORIGINS` must be set in
the API environment or its CORS allowlist will reject the browser.

## What was verified, and how

- Rules: `npm run test:rules` in `SuperMap` — 16/16 pass. Needs
  `npm_config_cache="$PWD/tests/rules/.npm-cache"` (the user's `~/.npm` is
  root-owned) and `firebase-tools@13` plus Java 17; newer firebase-tools wants
  Java 21 and this Mac has 17.
- The client's board/thread counter writes (`increment(1)`) are accepted by the
  rules under test.
- `src/lib/escapeHtml.js`: `esc('<img src=x onerror=alert(1)>')` escapes,
  `attrSafeUrl('javascript:alert(1)')` returns `""`.
- `services/rateLimit.js` against the real server: the 11th `/api/ask` call in a
  window returns 429 with `Retry-After: 60`.
- `npm run test:css`, `npm run build`, and ESLint on the files this pass touched.

Not verified, in order of risk:

1. **`storage.rules`** — changed (chat media now needs both members' uids in
   metadata) but the rules test suite does not cover Storage.
2. **The API as deployed** — the limiter and CORS were exercised locally only.
3. **The client UI after the guest gating** — the guest refusals are code paths
   no browser was driven through: post a board thread, a bulletin post, a
   community pin, a saved draft, a report.
4. **The dashboard's design complaint** — see below; it was read, not fixed.

## Open issues, oldest first

- **The desk's panels overflow.** On `/dashboard` at 1280x800, panel bodies
  render with `overflow: visible`, so long lists (Headlines' 60 items, the
  Markets ticker, the NASA EONET rows) draw outside their window and over the
  desk and neighbouring panels. Row heights are very unequal (475 / 95 / cut off),
  and the third row sits under the taskbar with no way to scroll to it. This is
  pre-existing desk CSS, not caused by the brace fix — it is only visible again
  now that the rules apply. Not started.
- **The "looks terrible, hurts my eyes" complaint** about `/dashboard` was the
  same report. The user then asked for work to stop, so no design change was
  made.
- **Two welcome modals stack on first load** of the desk (a grey "Quick setup"
  card over an XP "Welcome to Good Palantir" dialog), and the top card's Start
  button is easy to miss. Not investigated.

## Housekeeping

- `dist/` is gitignored; the build in it now matches the deployment.
- `public/home-seed.json` is regenerated by `prebuild` on every build. If it
  shows up modified after a build, restore it rather than committing it.
- The user's own uncommitted work in `src/components/MapView.css`,
  `src/components/CommunityMapView.css`, `src/mobile/*` and
  `src/features/accounts/accounts.css` predates this pass and must not be
  reverted or folded into these commits.
