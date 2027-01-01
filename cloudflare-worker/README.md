# Pebble Push Worker (Cloudflare Workers Free Tier + Firebase Spark)

Sends two Web Push notifications via **Firebase Cloud Messaging (FCM)** — 100% free on Spark + Cloudflare Workers free tier (no Blaze billing, no secrets in the public repo or Android APK):

1. **Immediate payment alerts** (`POST /notify-payment`, authenticated with the caller's Firebase ID token).
2. **Daily 6:00 AM IST unpaid-yesterday reminder** (`crons = ["30 0 * * *"]`, `00:30 UTC`).

## One-Time Setup (5 minutes)

### 1. Generate a Firebase Web Push VAPID public key
1. Open **Firebase Console** → **Project Settings** → **Cloud Messaging** → **Web Push certificates**.
2. Click **Generate key pair**.
3. Copy the **Key pair (public key)** — you'll paste it into Pebble Lite → Settings → Notifications.

### 2. Generate a Firebase Service Account JSON (keep private!)
1. Open **Firebase Console** → **Project Settings** → **Service accounts**.
2. Click **Generate new private key** and save the JSON outside this repo (never commit it).

### 3. Deploy the Cloudflare Worker (no credit card needed)
```bash
cd cloudflare-worker
npm install
npx wrangler login
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_JSON   # paste full contents of the JSON file
npm run deploy
```
Copy the printed `https://pebble-push-worker.<your-subdomain>.workers.dev` URL.

### 4. Enable notifications in Pebble Lite
1. Open **Pebble Lite** (on Android Chrome, Desktop, or iPhone **Add to Home Screen** on iOS 16.4+).
2. Sign in → **Settings** → **Notifications**.
3. Paste your **Worker URL** and **VAPID Public Key** → tap **Enable Notifications**.
4. Tap **Test Payment** or **Test 6 AM Summary** to verify delivery.
   - If you also use the **Pebble Android app**, opening Settings once with the Worker URL saved automatically shares the URL so background SMS/slice auto-logs immediately push to all Pebble Lite devices.
