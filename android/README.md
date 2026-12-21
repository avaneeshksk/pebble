# Pebble Android App (Automatic Background SMS Reader)

Native Kotlin Android app connected directly to your **Firebase Spark (free tier)** project `pebble-loans-ak-9421` (`android/app/google-services.json` is already downloaded and configured!).

## What It Does
- **Reads bank credit SMS automatically in the background** the instant a new message arrives (`SMS_RECEIVED`), even when the app is closed.
- **Matches & learns sender keys**: Uses the same UPI/VPA/sender/phone/name/amount matcher as the web app. Unmatched credits trigger a notification — tap once to assign to a loan and Pebble **learns the sender key** in Firestore so every future installment from that borrower logs automatically.
- **Scans the last 3 days on first start**: Reads `content://sms/inbox` for today, yesterday, and 2 days ago after you grant SMS permission.
- **Embedded Loans Ledger tab**: Full live web app (`https://pebble-loans-ak-9421.web.app`) synced in real time via Firestore.
- **Zero Cloud Functions / Zero billing**: Uses Firebase Android SDK directly on the free Spark plan.

## How to Build the `.apk` (No Android Studio Required!)
Since Java / Android Studio aren't installed locally on this PC, push this repo to a **private GitHub repository** — GitHub Actions builds the APK for free in ~3 minutes:

1. Create a private repo on GitHub (e.g. `pebble`).
2. Run in `d:\projects\pebble`:
   ```powershell
   git init
   git add .
   git commit -m "Add Pebble web app and Android auto-SMS APK"
   git branch -M main
   git remote add origin https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git
   git push -u origin main
   ```
3. Open your repo on GitHub → **Actions** tab → click **`Build Pebble Android APK`** → wait ~3 min → download **`pebble-android-apk`** (`app-debug.apk`).

*(Alternatively, open `d:\projects\pebble\android` directly in Android Studio and click **Build → Build APK(s)**.)*

## Installing on Your Android Phone (Android 13 / 14 / 15)
1. Install `app-debug.apk` on your phone.
2. On Android 13+, sideloaded apps require one extra toggle before SMS permissions appear:
   - **Settings → Apps → Pebble → ⋮ (top right) → Allow restricted settings**
3. Open Pebble → Sign in with your **Email & Password** → allow **SMS** & **Notifications**.
4. Tap **`Scan Last 3 Days SMS`** to pull in the last 3 days right away!
5. *(Recommended)* Set Pebble's battery usage to **Unrestricted** so your phone manufacturer doesn't pause background SMS detection.
