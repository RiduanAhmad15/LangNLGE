# 🌷🚂🥨 LangNLGE — Tulip & Pretzel: The Golden Route

Learn the **Dutch** and **German** you actually need when travelling — by riding a vintage train from Amsterdam through Cologne and Berlin to Munich, collecting Golden Stamps and landmark cards along the way.

Live: **https://duolingo-nl.listedin.org**

## What's inside

| | Dutch 🦆 | German 🐕 |
|---|---|---|
| Study cards (10 travel packs × 20) | 200 | 200 |
| Quiz sets (3 questions each) | 50 | 50 |
| Collectible landmark cards | 30 | 30 |

**Travel packs:** Greetings · Transport · Food & Ordering · Directions · Shopping · Accommodation · Emergencies · Numbers & Time · Social Phrases · Sightseeing

Every study card has: phrase + 🔊 audio (browser speech), English meaning, pronunciation guide, an example sentence with translation, a "when to use it" note, and often a cultural tip from **Pieter the Cycling Duck** or **Lotte the Dachshund Conductor**.

### Stamp & collection loop
- A perfect 3/3 quiz set earns one **Golden Stamp** and moves the train forward.
- Every **5 stamps** unlocks a pack of **3 landmark cards** → 10 packs × 3 = 30 per language.
- Tiers: Bronze Explorer (1–2) · Silver Traveller (3–4) · Gold Pathfinder (5–6) · Platinum Heritage (7–8) · Iconic Legend (9–10).
- Finishing a study pack stamps its matching landmark cards as **VISITED**.
- Memorial sites (e.g. Anne Frank House, Memorial to the Murdered Jews of Europe) get a respectful **Heritage** treatment — "Remembered", muted styling, no trophy language.

### Screens
Passport Home · Study Carriage · Quiz Platform · Collection Album · Admin Lounge

## Access & admin approval
- Anyone can **request a travel pass** (name, email, language track, optional reason, own 6-digit PIN).
- Admins approve/reject in the **Admin Lounge**, see learner progress, reset PINs (one-time temp PIN), revoke access, and get a ready-made email link to notify the learner.
- Admin roles live **only in the D1 database** (`users.role = 'admin'`) — no admin emails in the front-end or this repo.
- PINs are hashed with PBKDF2-SHA256 (100k iterations, per-user salt). Sessions are random tokens stored hashed, in `HttpOnly; Secure; SameSite=Strict` cookies. 5 failed sign-ins → 15-minute lockout. Origin check on all writes, strict CSP and security headers via `public/_headers`.

## Stack
- Cloudflare Worker (`src/worker.js`) + static assets (`public/`)
- Cloudflare D1 database `langnlge-db` (schema in `schema.sql`)
- Vanilla JS, no build step. Content lives in `public/data/nl.js` and `public/data/de.js`.

## Develop
```bash
npm install
npx wrangler d1 execute langnlge-db --local --file=./schema.sql
npm run dev
```

## Deploy
Connected to Cloudflare Workers Builds — every push to `main` redeploys. Custom domain `duolingo-nl.listedin.org` is set in `wrangler.jsonc`.

---
Made by MohdRiduan · Goede reis & gute Reise! 🚆
