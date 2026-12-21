# Pebble — Daily Micro-Loan Tracker

Track fixed-interest micro-business loans repaid in daily installments, with flexible missed-day grace rules, exact principal/interest splits, downward-expanding loan cards, and smart bank/UPI SMS parsing — built to run **100% on the Firebase Spark (free) tier** with zero Cloud Functions or billing required.

## Features

- **Expandable Loan Cards**: Click any card to smoothly expand downwards and inspect:
  - Principal, Total Repayable, Total Interest, Flat / Monthly / Annualized Interest Rate
  - Original Tenure (`From → To`, total days) and **New Effective To Date** (automatically shifts for missed/excused days and pulls earlier for catch-up/double payments)
  - Missed installments vs monthly grace allowance (default 3/month, flexible `+1 grace` button per loan)
  - **Money Received** (Total, Principal component, Interest component)
  - **Yet to Receive** (Total, Principal component, Interest component)
  - Installments Paid & Left
- **Day-Wise Ledger (Latest First)**: Defaults to the last 3 days (including missed/unpaid days) with one-click `Show all days` expansion, filters (`All`, `Missed`, `Paid`, `Excused`), and inline `Paid` / custom / partial / `Excuse` / delete actions.
- **Smart SMS / Bank Alert Importer**: Paste single or multiple Indian/international bank credit alerts (HDFC, ICICI, SBI, Axis, UPI/VPA, generic `credited`/`received` messages). Automatically extracts amount, date, UTR/ref, ignores debits, flags duplicates, matches to loans by keyword/UPI/phone/name/daily amount, and updates all loans in one click.
- **Zero-Cost Android SMS Integration**: Includes PWA `share_target` (`/?sms=...`) so you can share any bank SMS directly to Pebble from Android (or automate with MacroDroid/Tasker opening the URL) without needing paid Cloud Functions webhooks.
- **Two-Way Loan Calculator**: Create loans by Daily Installment, Total Repayable, or Flat Interest Rate %.
- **Free Backup & Export**: Export CSV ledger and JSON backup/restore anytime.

## Run Locally (Local Demo Mode)

Works out of the box with sample loans stored in `localStorage`:

```bash
npm install
npm run dev
```

## Connect Firebase Free Tier (Spark Plan)

1. Go to [Firebase Console](https://console.firebase.google.com/) and create a project (stay on the **Spark / Free** plan).
2. Enable **Authentication** → Sign-in method: **Google** and/or **Email/Password**.
3. Create **Cloud Firestore Database** in **Standard edition** (Production mode).
4. Copy `.env.example` to `.env` and fill in your Web App config values from Project Settings → Your apps.
5. Build and deploy Hosting + Firestore Security Rules:

```bash
npm run build
npx -y firebase-tools@latest login
npx -y firebase-tools@latest use <YOUR_PROJECT_ID>
npx -y firebase-tools@latest deploy --only hosting,firestore:rules
```

> **Why it stays free:** Each loan stores its payment entries inside the loan document itself and enables Firestore offline persistent caching — so reading 20 loans with months of daily history costs only **20 reads** instead of thousands (Spark free tier gives 50,000 reads & 20,000 writes per day).
