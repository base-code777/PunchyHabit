# Punchy Habit

A virtual punch-card habit and reward tracker with a tactile, ADHD-friendly feel.
Punch a hole, hear the *click-chunk*, watch paper confetti burst, earn the reward.
No streaks, no guilt: missing a day never wipes anything.

Everything runs offline from `www/` using `localStorage`. Sounds are synthesized with the Web Audio API (no audio files).

## Project layout

```
www/                       The whole app (index.html, style.css, app.js, manifest.json, sw.js, icons/)
capacitor.config.json      appId com.punchyhabit.app, webDir www
package.json               Capacitor 6.2.1 (core, android, cli all pinned to the same version)
.github/workflows/
  build-apk.yml            Builds app-debug.apk on every push to main
  deploy-pages.yml         Publishes www/ to GitHub Pages (for the iPhone PWA)
index.html                 Tiny redirect to www/ (only used if you publish Pages from the branch root)
```

The `android/` project is deliberately **not** committed. The workflow generates it with `npx cap add android` on every build.

## 1) Get the Android APK (GitHub Actions)

1. Create a GitHub repo and push this folder to the `main` branch.
2. Open the **Actions** tab, then the **Build Android APK** run.
3. When it finishes, download the **PunchyHabit-APK** artifact (a zip containing `app-debug.apk`).
4. Send the APK to an Android phone and install it (allow "install unknown apps" when asked).

You can also run the workflow manually: Actions, Build Android APK, Run workflow.

## 2) Run it on iPhone (PWA via GitHub Pages)

1. In the repo go to **Settings, Pages, Build and deployment, Source: GitHub Actions**.
2. Push to `main` (or run **Deploy PWA to GitHub Pages** manually). The URL appears in the run summary, usually `https://<user>.github.io/<repo>/`.
3. On the iPhone, open that URL in **Safari**, tap **Share, Add to Home Screen**.
4. Launch it from the home screen: full-screen and fully offline after the first load.

Alternative without Actions: Settings, Pages, Source: *Deploy from a branch*, branch `main`, folder `/ (root)`. The root `index.html` redirects to `www/`.

Note: iPhone Safari does not support `navigator.vibrate`, so haptics only work on Android.

## 3) Local preview

```
npm run serve        # then open http://localhost:8080
```

(Any static server pointed at `www/` works. Service workers need `http://localhost` or HTTPS.)

## Pro unlock and tester access

* Free tier: 3 active cards, 3 starter themes. Pro: unlimited cards, Puppy Pack theme, Custom Theme Generator.
* **Tester bypass** (permanently unlocks everything on that device): tap the logo / version 5 times quickly, or enter promo code `TESTER` in the Pro modal.
* The "Unlock Pro" button calls `startPurchase()` in `www/app.js`. It is the integration point for a real one-time purchase (Google Play Billing / StoreKit / RevenueCat) and currently returns `false`, so no real payment happens in this build. When your store code confirms a purchase, call `unlockPro(false)`.
* To change or remove promo codes, edit `PROMO_CODES` at the top of `www/app.js`.

## Updating the app

When you change anything in `www/`, bump `CACHE_VERSION` in `www/sw.js` so installed copies pick up the new files.

## Data

All data lives in the browser/WebView `localStorage` under the key `punchyhabit.v1`. Clearing site data or uninstalling the app removes it.
