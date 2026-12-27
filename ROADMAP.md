# Roadmap

This is the canonical roadmap for Cheapest Read. It replaces the `FIS-23` plan, which lived in a ticket tracker that is no longer in use. If another doc in this repo disagrees with this file, this file wins.

Last updated: 2026-12-25.

## Product

Cheapest Read is a Chrome extension that scans your Amazon wishlist and shows the lowest total price (item + shipping) across new and used offers for every book on the list.

It is for people with long Amazon wishlists who want the cheapest delivered price for each book without clicking into every listing.

**In scope:**

- Physical books. Kindle and Audible offers are filtered out.
- `amazon.com` only.
- Wishlist pages (`amazon.com/hz/wishlist/*`) as the entry point.

**Out of scope:** music, video, other non-book categories, non-US Amazon sites, Prime-exclusive offers, add-on items, mobile, batch or multi-wishlist scanning, CSV/JSON export, and other retailers (AbeBooks and the like). Non-US sites can come back once there is test coverage for them.

## Status

| Milestone | Goal                       | Status                                   |
| --------- | -------------------------- | ---------------------------------------- |
| A         | Stabilize and narrow scope | Done                                     |
| B         | Extraction parity          | Done; one follow-up open                 |
| C         | Harden for daily use       | In progress                              |
| D1        | Dev-mode release           | Done (`v1.4.0`)                          |
| D2        | Chrome Web Store listing   | Packaged (`v1.4.1`); submission not done |

### A: Stabilize and narrow scope (done)

- The popup opens a working UI. It used to point at the archived `window.html`. (FIS-33)
- Music and video format paths are gone from `background.js`. `manifest.json` covers `amazon.com` only. (FIS-34)
- Top-level docs were rewritten against the narrowed scope. (FIS-35)
- Root-level debug artifacts were removed; old scripts live in the gitignored `archive/`. (FIS-36)
- The product is named Cheapest Read. Both earlier names ("Used Book Scanner", "Amazon Wishlist Price Checker") were rejected. (FIS-37, FIS-50)

### B: Extraction parity (done)

Seller and condition extraction reach 100% on a 5-ASIN live sample (new, used, paperback, hardcover, mass market), and duplicate pinned offers collapse to one. A CI gate in `tests/happy-path.spec.js` guards it. Measurements are in [claudedocs/README.md](docs/claudedocs/README.md#extraction-parity-metrics). (FIS-38)

Open follow-up:

- **Benchmark ASIN fixture.** Commit the sample as `tests/fixtures/benchmark-asins.json`: at least 5 `amazon.com` ASINs, each tagged `new_only`, `used`, `hardcover`, `paperback` or `mass_market` (every tag at least once), with the product URL and the date each page was checked live. It must parse with `jq`. Right now the sample exists only as the table in `claudedocs/`. ([#26](https://github.com/jamesfishwick/amazon-used/issues/26))

### C: Harden for daily use (in progress)

- **`npm test` harness.** Done. It runs the headless Playwright happy path and the label render spec. (FIS-39)
- **Retry with backoff on offer-fetch failures.** In review as [PR #23](https://github.com/jamesfishwick/amazon-used/pull/23), which is stacked on [PR #22](https://github.com/jamesfishwick/amazon-used/pull/22). Policy: 3 attempts, 500 ms base, 2x multiplier, 4000 ms cap. When retries run out, the book shows "Offer fetch failed" with a Retry button instead of quietly dropping out of the list. See the decision log for why it retries on tab-layer signals and not HTTP status codes. ([#28](https://github.com/jamesfishwick/amazon-used/issues/28))
- **Per-ASIN response caching.** Not started. Cache offer results per ASIN with a TTL so repeat scans hit Amazon less and are less likely to trip rate limits. No design yet; the TTL needs picking. ([#25](https://github.com/jamesfishwick/amazon-used/issues/25))
- **Playwright security advisory.** `npm audit` reports one high-severity advisory: the Playwright browser installer doesn't verify SSL certificates. It's a dev dependency and never ships in the extension. Bump `playwright` to a patched version and confirm `npm audit` and `npm test` stay clean. ([#27](https://github.com/jamesfishwick/amazon-used/issues/27))

### D1: Dev-mode release (done)

`npm run build:zip` produces `dist/cheapest-read-<version>.zip`, and [INSTALLATION.md](docs/INSTALLATION.md) walks a non-developer through loading it unpacked. Released as [`v1.4.0`](https://github.com/jamesfishwick/amazon-used/releases/tag/v1.4.0). (FIS-40)

On 2026-12-25 both published release zips (`v1.4.0`, `v1.4.1`) were checked against a fresh `npm run build:zip` at their tags, and every file was byte-identical. (FIS-79)

### D2: Chrome Web Store listing (packaged, not submitted)

Done:

- Placeholder icons (white `CR` on emerald) and the `v1.4.1` release. (FIS-41)
- Privacy policy live at <https://jamesfishwick.github.io/amazon-used/privacy.html>, served by GitHub Pages from `docs/` on `main`.
- Listing copy and privacy disclosures drafted and approved: [docs/chrome-web-store/](docs/chrome-web-store/).

Left to do, in order ([#24](https://github.com/jamesfishwick/amazon-used/issues/24)):

1. Register a Chrome Web Store developer account at <https://chrome.google.com/webstore/devconsole> and pay the one-time $5 fee. (FIS-91)
2. Capture 3 to 5 screenshots at 1280x800 on a real `amazon.com` wishlist: the popup after a scan, one book's new-vs-used offer breakdown, and the wishlist with the toolbar icon visible. Hide your address and profile photo. Put them in `docs/chrome-web-store/screenshots/`. (FIS-92)
3. Upload `cheapest-read-1.4.1.zip` (or a newer release), paste in the listing copy and disclosures, attach icons and screenshots, and submit. First-time review usually takes 1 to 3 business days and can take up to 7.

A designed icon replaces the placeholder in a later release.

## Open pull requests

| PR                                                          | What                                                                                              | Note                                                                               |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [#20](https://github.com/jamesfishwick/amazon-used/pull/20) | `HOWTO-CHEAPEST-COPY.md`: list every offer-type shape in the "View all N prices" table (FIS-75)   | Doc-only                                                                           |
| [#21](https://github.com/jamesfishwick/amazon-used/pull/21) | `docs/SALVAGE-INVENTORY.md`: keep/rework/drop inventory for a server-side engine rewrite (FIS-12) | That rewrite was shelved (see decision log), so this is reference material at most |
| [#22](https://github.com/jamesfishwick/amazon-used/pull/22) | Move the extension to `src/` and docs to `docs/` (FIS-11)                                         | Conflicts with any doc edits on `main`; #23 is stacked on it                       |
| [#23](https://github.com/jamesfishwick/amazon-used/pull/23) | Retry with backoff (FIS-108)                                                                      | Merge #22 first, or re-point #23 at `main`                                         |

## Later, not scheduled

- **Other retailers.** If non-Amazon pricing is ever wanted, build a small backend that only looks up AbeBooks, ThriftBooks and Better World Books by ISBN, with rate limits and a TTL cache, and have the extension merge those offers into its Amazon list. Don't revive the full server engine. ([#29](https://github.com/jamesfishwick/amazon-used/issues/29))

## Decision log

- **2026-04-18: Scope.** Books only, `amazon.com` only. Distribution goes dev-mode first, then Chrome Web Store. Both earlier product names rejected.
- **2026-04-19: Store listing.** Category is Shopping (not Productivity). Tone stays utilitarian. "Books only" stays in the short description. The privacy policy lives on GitHub Pages from this repo. Placeholder icons are fine for the first submission.
- **2026-04-20: One product.** Ship the Chrome extension only. A server-side price engine with a web UI was considered and shelved. (FIS-103)
- **2026-04-21: Retry design.** Keep the tab-based offer fetch and retry on what the tab layer can see: tab-create errors, `sendMessage` rejections, a 30-second timeout, `extractOffers` failing, and a new CAPTCHA check in `offers-content.js`. Amazon usually answers rate-limiting with an HTTP 200 CAPTCHA page, not a 429, so status codes would miss the real failure. A service-worker `fetch()` would hit an anti-bot surface nobody has tested. `chrome.webRequest` would widen permissions during store review. (FIS-108)

## About the FIS-* ticket numbers

Commit messages, `CHANGELOG.md` and a few test comments cite tickets like `FIS-38`. They come from the retired tracker and can't be opened anymore. This file and the linked pull requests carry what they decided. New work goes in [GitHub issues](https://github.com/jamesfishwick/amazon-used/issues); this file links to the issue for each open item.
