# Development Guide

Guide for working on Cheapest Read locally. Scope is **books on amazon.com**. Music, video, and non-US marketplaces were removed and should not be re-introduced in new code.

## Key files

All extension source lives under [`src/`](../src/). Chrome's extension root is `src/` — when loading unpacked, select that directory.

- `src/manifest.json` — MV3 extension configuration (name, permissions, content scripts, popup).
- `src/popup.html` / `src/popup.js` — Extension popup. Confirms you are on a wishlist and offers a rescan.
- `src/content.js` — Wishlist page scanner. Reads ASINs, triggers per-item offer fetches, renders results.
- `src/background.js` — Service worker. Coordinates the tab-based offer-fetch flow.
- `src/offers-content.js` — Runs in the offer-listing tabs, extracts offers from the `aodAjaxMain` response.
- `src/icons/` — Extension icons referenced by `manifest.json`.

`window.html` and `window.js` are archived in `archive/` and must not be referenced from shipping code.

For the detailed file inventory see [PROJECT-STRUCTURE.md](PROJECT-STRUCTURE.md). For the extraction recipe (selectors, DOM notes, API quirks) see [claudedocs/](claudedocs/README.md).

## Core flows

1. **Wishlist scan.** User clicks the extension icon on an `amazon.com/hz/wishlist/*` page. `content.js` extracts ASINs from `data-reposition-action-params` (with a product-link fallback) and hands them to `background.js`.
2. **Per-item offer fetch.** `background.js` opens a hidden tab per ASIN against `/gp/offer-listing/*`; `offers-content.js` pulls offers from the `aodAjaxMain` AJAX endpoint.
3. **Parse + filter.** Offers are parsed into `{ itemPrice, shippingCost, totalPrice, seller?, condition? }`. Digital offers (Kindle, Audible) are filtered out. Results are sorted by total price.
4. **Persistence.** Results and debug state are kept in `chrome.storage`.

## Dev workflow

1. Edit files under `src/`.
2. Reload the extension at `chrome://extensions/`.
3. Reload the target `amazon.com/hz/wishlist/*` tab.
4. Click the extension icon to trigger a scan.
5. Use the debug-mode toggle to surface per-ASIN fetch/parse output.

## Linting and pre-commit

[Biome](https://biomejs.dev) lints and formats JS + JSON. [shellcheck](https://www.shellcheck.net) lints shell scripts. Both run on staged files via a husky pre-commit hook managed by `lint-staged`.

- `npm install` registers the hook (`prepare` script runs `husky`).
- On commit: Biome auto-fixes staged JS/JSON; shellcheck runs against staged `*.sh`. The commit is blocked if any file still fails after Biome's fixes.
- Manual runs: `npm run lint` (check only), `npm run lint:fix` (auto-fix), `shellcheck scripts/*.sh`.
- CI runs the same Biome and shellcheck steps before tests, so `git commit --no-verify` still gets caught at merge time.

shellcheck is required in CI and recommended locally (`brew install shellcheck`).

## Testing

`npm test` runs the headless Playwright happy path and the label render spec against local fixtures. CI runs it on every PR. See [../tests/README.md](../tests/README.md) for what each spec covers; `tests/archive/` holds older standalone scripts that are not wired in.

Headless Playwright is preferred when driving the browser from scripts.

Manual test areas:

- Wishlist pages of varying length.
- Books with and without used offers.
- Out-of-stock and add-on books.
- Debug mode on and off.

## Roadmap and future work

[ROADMAP.md](../ROADMAP.md) is the one roadmap for this extension: milestone status, open work, and the decisions behind them. When you are deciding what to build next, read it, not this file.
