# Sonata — Repo Guide

- **Stack:** Vite + vanilla JS/ESM (`sonata.jethrofrane.xyz`).
- **Verify:** `npm run check` (runs `npm test && npm run typecheck && npm run build && node tests/size.mjs`).
- **Dev & Smoke:** `npm run dev` (local), `npm run test:live` (production smoke test).
- **Rules:** Follow `/Users/jethrofrane/Jeth Agent/AGENTS.md`; keep bundle within `tests/size.mjs` budget; confirm before git push/deploy.
