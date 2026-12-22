# MIKLENS Trial Manager — Production Security Rollout Checklist

Follow these steps immediately before or after deploying so Firebase, Vercel, and Google Apps Script enforce zero-trust security at every layer:

1. **Lock Down Firebase Authentication**
   - In Firebase Console → **Authentication → Sign-in method**, enable **Email/Password**.
   - In Firebase Console → **Authentication → Settings → User actions**, **disable** *Enable create (sign-up)* so attackers cannot self-register.
   - Ensure all staff accounts exist in Firebase Authentication and have matching `users/<uid>` documents in Firestore with `IsActive: true` and their `Role` (`Admin`, `Developer`, `User`, or `Viewer`).

2. **Deploy Zero-Trust Firestore Security Rules**
   - Deploy `firestore.rules` using `firebase deploy --only firestore:rules` (or paste `firestore.rules` into Firebase Console → **Firestore Database → Rules** and click **Publish**).
   - Unauthenticated reads to `projects`, `formulations`, `blocks`, and `settings` are now **blocked**. Only explicitly published live QR trials (`IsLive == true`) and `settings/globalQR` are readable by the public field QR view.
   - Storing plaintext `Password` / `password` fields in `users` is now **forbidden** at the database rules layer.

3. **Deploy Vercel Security Headers**
   - `vercel.json` enforces `X-Frame-Options: DENY`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`, `Cache-Control: no-store`, and a strict `Content-Security-Policy` (no `unsafe-eval`, no inline scripts).

4. **Enable 2FA + Email OTP + Trusted Devices**
   - Sign in, open **Settings → Account Security (2FA & Trusted Devices)**, enable **Authenticator App 2FA (TOTP)**, and store your 8 single-use backup recovery codes offline.
   - *(Optional)*: Deploy `Google sheet webapp script.txt` as a Google Apps Script Web App, configure a strong custom `appSecretToken` (never leave the default token), and enable **Email OTP & New Device Alerts** in **Settings → Account Security**.

5. **Automatic Session & Cache Protection**
   - The app automatically locks and purges sensitive browser caches (`localStorage`, `sessionStorage`, `CacheStorage`, and offline `IndexedDB`) after **15 minutes of inactivity** or on manual **Log Out**.

6. **Android Capacitor APK Hardening (if building a native Android wrapper)**
   - `AndroidManifest.xml`: set `android:allowBackup="false"`, `android:fullBackupContent="false"`, `android:usesCleartextTraffic="false"`, and configure `network_security_config.xml` (`cleartextTrafficPermitted="false"`).
   - `MainActivity.java`: add `getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)` to block screenshots and Recents thumbnail caching.
   - `android/app/build.gradle`: enable `minifyEnabled true` and `shrinkResources true` for release builds.
