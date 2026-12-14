# Self-hosted web fonts

Latin subsets of the house typefaces, served from the app so the production
build never fetches Google Fonts (the `next/font/google` download failed
intermittently in CI).

| Family | Weights | Licence |
|---|---|---|
| Barlow | 400, 500, 600, 700 | SIL OFL 1.1 — `LICENSE-Barlow.txt` |
| Barlow Condensed | 600, 700, 800 | SIL OFL 1.1 — `LICENSE-BarlowCondensed.txt` |
| JetBrains Mono | 400, 500, 600 | SIL OFL 1.1 — `LICENSE-JetBrainsMono.txt` |

Files come from the `@fontsource/*` 5.3.1 npm packages (`files/*-latin-<weight>-normal.woff2`).
Loaded in `src/app/layout.tsx` via `next/font/local`.
