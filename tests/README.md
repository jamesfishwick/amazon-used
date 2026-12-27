# Tests

Single `npm test` entry point. Runs a headless Playwright happy-path against local HTML fixtures.

## Layout

- `happy-path.spec.js` — the runner (Playwright, headless chromium, no external test framework).
- `fixtures/` — minimal HTML snapshots that exercise the extension's parsers:
  - `wishlist.html` — two book wishlist items with `data-reposition-action-params` ASINs.
  - `offers-0374157359.html` — an `#all-offers-display` page with three book offers (Used $6.46, Used $9.99, New $18.50).
- `fixtures/benchmark-asins.json` — seven amazon.com books for checking offer extraction against live pages, tagged `new_only`, `used`, `hardcover`, `paperback` or `mass_market`. No test reads it. See "Benchmark ASINs" below.
- `archive/` — standalone node scripts from earlier development. Not wired into `npm test`; kept for historical reference only.

## What the happy path covers

1. Load `wishlist.html`, inject `content.js`, assert `findWishlistItems` + `extractASIN` return the two expected book ASINs.
2. Load `offers-0374157359.html`, inject `offers-content.js`, invoke its `extractOffers` message handler end-to-end, assert the response surfaces $6.46 as the lowest total price and the list is sorted ascending.

The extension source is loaded verbatim into the page — the URL guard in `content.js` (`/hz/wishlist/*`) and the IIFE in `offers-content.js` mean pure helpers become global while side effects stay quiet. A stubbed `chrome.runtime` captures the offer-content listener so the real `waitForOffersToLoad` → `parseOffersFromDiv` pipeline runs.

## Running

```bash
npm install
npm test
```

Exits 0 on pass, 1 on any assertion or runtime failure.

## Benchmark ASINs

Every book in `fixtures/benchmark-asins.json` was opened live on amazon.com on 2026-12-27, at the same all-offers URL the extension uses, and every one had offers that day. Its `checked` field holds that date, and `offersSeen` holds the new and used counts from the pinned offer and the panel's first page.

The `new_only` book, 1808502086, had one new offer and "no other sellers", so there was nothing used to find. For 0063587246 the first page looked new-only too, but ticking the panel's Used filter turned up 3 used copies further down, so it was left out. Check the Used filter before trusting a new-only page.

Offers change daily. Recheck a book live before reading a parity failure on it as an extractor bug, and update its `checked` date when you do.
