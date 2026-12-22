# Miklens Agronomic Trial Manager

A mobile-first, offline-capable agricultural research platform for tracking, analyzing, and reporting efficacy trials across herbicides, fungicides, pesticides, nutrition, and biostimulants.

## Tech Stack

- **Frontend:** React 19 + Vite 8 + React Router 7
- **Styling:** Tailwind CSS v4
- **Data & Offline Sync:** Firebase Firestore & Auth + Dexie (IndexedDB), with optional Google Sheets mirror
- **Mobile / PWA:** Progressive Web App (Service Worker with offline asset caching) + Capacitor 8 (Android)
- **Reporting & Analytics:** `jstat`, Chart.js, Leaflet, and on-demand lazy-loaded exporters (`jspdf`, `exceljs`, `docx`, `pptxgenjs`)
- **AI & Field Tools:** Multi-provider AI assistant (Gemini / Groq / Mistral), RAG engine, camera capture, QR code generation/scanning, voice scouting

## Development

Requires **Node.js `>=20.19.0`**.

```bash
npm install
npm run dev
```

Copy `.env.example` to `.env` and fill in your `VITE_FIREBASE_*` values for Firebase Auth / Firestore and public Live QR pages.

## Quality Checks & Scripts

```bash
npm test         # Run Vitest unit & regression suite
npm run lint     # Full ESLint check
npm run lint:ci  # CI lint gate (global no-undef + strict zero-error modules)
npm run build    # Production build + service worker asset injection
npm run preview  # Preview built dist/ bundle locally
```

CI (`.github/workflows/ci.yml`) runs `npm test`, `npm run lint:ci`, and `npm run build` on pushes and pull requests to `main`.

## Deployment

### Web / PWA (Vercel)
- Routing uses `HashRouter` and relative asset paths (`base: './'`) for compatibility across static hosts and Capacitor.
- Security headers, CSP, and cache policies are configured in `vercel.json`.
- Set `VITE_FIREBASE_*` environment variables in your Vercel project settings.

### Android App (Capacitor)
```bash
npm run build
npx cap sync android
npx cap open android
```

## Documentation

Project guides, specifications, phase reports, and sample PDF dossiers live in [`docs/`](./docs/) and [`docs/samples/`](./docs/samples/).
