# Second Brain — Mobile PWA & Native Wrapper (Capacitor)

## 1. Mobile Web & PWA Share Target (Android Chrome / Edge)
- `src/app/manifest.ts` configures the Web App Manifest with `share_target` pointing to `/share`.
- Installing the web app from mobile Chrome (**Add to Home Screen / Install app**) registers **Second Brain** in Android's Share Sheet.
- Sharing a post/link from Instagram, YouTube, X, Reddit, LinkedIn, or a browser routes to `/share`, extracts the URL, and saves it via `POST /api/ingest/url`.

---

## 2. Capacitor Native Wrapper (`android/` + iOS instructions)

### Configuration (`capacitor.config.ts`)
- **App ID:** `com.secondbrain.app`
- **Server URL:** Configured via `CAPACITOR_SERVER_URL` (defaults to `http://10.0.2.2:3000` for local Android Emulator testing against `npm run dev` on port `3000`).
- **For production mobile builds:** Point `CAPACITOR_SERVER_URL` to your deployed HTTPS URL (e.g., Vercel) before running sync:
  ```powershell
  $env:CAPACITOR_SERVER_URL="https://your-app.vercel.app"
  npm run cap:sync
  ```

### Native Android Features Included (`android/`)
1. **Android Share Sheet Intent (`MainActivity.java` + `AndroidManifest.xml`):**
   - Registers `ACTION_SEND` (`text/plain`) so users can tap **Share → Second Brain** directly inside Instagram, YouTube, X, Reddit, LinkedIn, or Chrome.
   - Navigates directly to `/share` with the shared text/URL.
2. **In-App Instagram Saved WebView Sync (`InstagramSyncActivity.java` + `SecondBrainNativePlugin.java`):**
   - Inside `/import` or `/sync` when running in the Capacitor native app, users see **Open Instagram WebView Sync**.
   - Opens an on-device WebView at `instagram.com/accounts/login/?next=/saved/all-posts/` where the user logs in on their own phone & IP.
   - Tapping **Sync** runs read-only collection against Instagram's Saved feed and sends captured items to `POST /api/ingest/mobile-sync` using the user's authenticated Second Brain session.

### Building Android APK (Requires JDK 17+ & Android Studio / SDK)
```powershell
npm run cap:sync
npm run cap:android
```
*(Or inside `android/`: `./gradlew assembleDebug` once `JAVA_HOME` points to JDK 17+ or Android Studio's bundled JBR.)*

### Adding iOS Wrapper (Requires macOS + Xcode)
On macOS:
```bash
npx cap add ios
CAPACITOR_SERVER_URL=https://your-app.vercel.app npx cap sync ios
npx cap open ios
```
Note: Apple App Store Review Guideline 5.2.2 restricts embedded third-party login scraping (`InstagramSyncActivity`). For public iOS App Store distribution, rely on a native iOS Share Extension + `/import` and keep the embedded WebView sync optional/local.
