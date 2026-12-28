# Roadmap

This is the canonical roadmap for Cheapest Read. It replaces the `FIS-23` plan, which lived in a ticket tracker that is no longer in use. If another doc in this repo disagrees with this file, this file wins.

Last updated: 2026-12-27.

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
| D2        | Chrome Web Store listing   | Packaged (`v1.5.5`); submission not done |

### A: Stabilize and narrow scope (done)

- The popup opens a working UI. It used to point at the archived `window.html`. (FIS-33)
- Music and video format paths are gone from `background.js`. `manifest.json` covers `amazon.com` only. (FIS-34)
- Top-level docs were rewritten against the narrowed scope. (FIS-35)
- Root-level debug artifacts were removed; old scripts live in the gitignored `archive/`. (FIS-36)
- The product is named Cheapest Read. Both earlier names ("Used Book Scanner", "Amazon Wishlist Price Checker") were rejected. (FIS-37, FIS-50)

### B: Extraction parity (done)

Seller and condition extraction reach 100% on a 5-ASIN live sample (new, used, paperback, hardcover, mass market), and duplicate pinned offers collapse to one. A CI gate in `tests/happy-path.spec.js` guards it. Measurements are in [claudedocs/README.md](docs/claudedocs/README.md#extraction-parity-metrics). (FIS-38)

Open follow-up:

- **Benchmark ASIN fixture.** Done in [PR #45](https://github.com/jamesfishwick/amazon-used/pull/45). `tests/fixtures/benchmark-asins.json` lists 7 `amazon.com` books covering every tag, each checked live on 2026-12-27 with offers that day. `tests/README.md` records how. ([#26](https://github.com/jamesfishwick/amazon-used/issues/26))

### C: Harden for daily use (in progress)

- **`npm test` harness.** Done. It runs the headless Playwright happy path and the label render spec. (FIS-39)
- **Retry with backoff on offer-fetch failures.** Done in [PR #23](https://github.com/jamesfishwick/amazon-used/pull/23). Policy: 3 attempts, 500 ms base, 2x multiplier, 4000 ms cap. A CAPTCHA page fails at once with no retry, and a page with no offers panel is a failure, never "no offers". When a fetch fails, the book shows "Offer fetch failed" with a Retry button instead of quietly dropping out of the list. See the decision log for why it retries on tab-layer signals and not HTTP status codes. ([#28](https://github.com/jamesfishwick/amazon-used/issues/28))
- **Read the offers panel only once it holds an offer.** Done in [PR #34](https://github.com/jamesfishwick/amazon-used/pull/34). An empty offer list no longer counts as loaded, and Amazon's "no other sellers" message waits 2 seconds for a pinned offer before the book reports zero offers. ([#32](https://github.com/jamesfishwick/amazon-used/issues/32), [#33](https://github.com/jamesfishwick/amazon-used/issues/33))
- **Two possible early reads.** Closed as not reproduced after a live `amazon.com` check on 2026-12-27. The worry was a pinned offer ending the wait before the rest of the list loads ([#35](https://github.com/jamesfishwick/amazon-used/issues/35)), or an offer showing before its price and failing as a page change ([#36](https://github.com/jamesfishwick/amazon-used/issues/36)). On all five benchmark books the pinned offer and the full list arrived in the same 50 ms poll, every offer already priced. Books with one or two offers weren't checked.
- **Per-ASIN response caching.** Done in [PR #38](https://github.com/jamesfishwick/amazon-used/pull/38). Each book's successful offer result is cached for 6 hours, so repeat scans open fewer hidden tabs and are less likely to trip a CAPTCHA. Rescan and Retry skip the cache. ([#25](https://github.com/jamesfishwick/amazon-used/issues/25))
- **Show the age of a cached price.** Done in [PR #41](https://github.com/jamesfishwick/amazon-used/pull/41). A cached row now ends with "Prices as of 2h ago. Rescan to refresh.", and a cached no-sellers result reads "No other sellers as of 2h ago". A live result shows no age. ([#39](https://github.com/jamesfishwick/amazon-used/issues/39))
- **Keep that age current.** Done in [PR #44](https://github.com/jamesfishwick/amazon-used/pull/44). Each label is rewritten every minute and when the tab comes back into view. Past 6 hours it reads, for example, "Prices from 7h ago may be out of date. Rescan to refresh." ([#42](https://github.com/jamesfishwick/amazon-used/issues/42))
- **Playwright security advisory.** Done in [PR #31](https://github.com/jamesfishwick/amazon-used/pull/31). `playwright` 1.66.1 clears the advisory and installs Chromium on the Ubuntu 26.04 CI runner, which 1.53.1 could not. ([#27](https://github.com/jamesfishwick/amazon-used/issues/27))

### D1: Dev-mode release (done)

`npm run build:zip` produces `dist/cheapest-read-<version>.zip`, and [INSTALLATION.md](docs/INSTALLATION.md) walks a non-developer through loading it unpacked. Released as [`v1.4.0`](https://github.com/jamesfishwick/amazon-used/releases/tag/v1.4.0). (FIS-40)

On 2026-12-25 both published release zips (`v1.4.0`, `v1.4.1`) were checked against a fresh `npm run build:zip` at their tags, and every file was byte-identical. (FIS-79)

### D2: Chrome Web Store listing (packaged, not submitted)

Done:

- Placeholder icons (white `CR` on emerald) and the `v1.4.1` release. (FIS-41)
- The `v1.5.0` release, which adds the offer cache, retry with backoff and the cache-age label from Milestone C.
- The `v1.5.1` release, which shows each offer's total with shipping and fixes how unknown shipping ranks.
- The `v1.5.2` release, which replaces the placeholder icons with the open-book icon.
- The `v1.5.3` release, whose **Open Amazon wishlist** button opens a page that exists.
- The `v1.5.4` release, which drops the unused `scripting` permission.
- The `v1.5.5` release, which ships with debug logging off.
- Privacy policy live at <https://jamesfishwick.github.io/amazon-used/privacy.html>, served by GitHub Pages from `docs/` on `main`.
- Listing copy and privacy disclosures drafted and approved: [docs/chrome-web-store/](docs/chrome-web-store/).

Left to do, in order ([#24](https://github.com/jamesfishwick/amazon-used/issues/24)):

1. Register a Chrome Web Store developer account at <https://chrome.google.com/webstore/devconsole> and pay the one-time $5 fee. (FIS-91)
2. Capture 3 to 5 screenshots at 1280x800 on a real `amazon.com` wishlist: the popup after a scan, one book's new-vs-used offer breakdown, and the wishlist with the toolbar icon visible. Hide your address and profile photo. Put them in `docs/chrome-web-store/screenshots/`. (FIS-92)
3. Upload `cheapest-read-1.5.5.zip` (or a newer release), paste in the listing copy and disclosures, attach icons and screenshots, and submit. First-time review usually takes 1 to 3 business days and can take up to 7.

## Open pull requests

None. [PR #21](https://github.com/jamesfishwick/amazon-used/pull/21), the salvage inventory for the shelved server rewrite, was closed unmerged and its branch kept.

## Later, not scheduled

- **Other retailers.** If non-Amazon pricing is ever wanted, build a small backend that only looks up AbeBooks, ThriftBooks and Better World Books by ISBN, with rate limits and a TTL cache, and have the extension merge those offers into its Amazon list. Don't revive the full server engine. ([#29](https://github.com/jamesfishwick/amazon-used/issues/29))

## Decision log

- **2026-04-18: Scope.** Books only, `amazon.com` only. Distribution goes dev-mode first, then Chrome Web Store. Both earlier product names rejected.
- **2026-04-19: Store listing.** Category is Shopping (not Productivity). Tone stays utilitarian. "Books only" stays in the short description. The privacy policy lives on GitHub Pages from this repo. Placeholder icons are fine for the first submission.
- **2026-04-20: One product.** Ship the Chrome extension only. A server-side price engine with a web UI was considered and shelved. (FIS-103)
- **2026-04-21: Retry design.** Keep the tab-based offer fetch and retry on what the tab layer can see: tab-create errors, `sendMessage` rejections, a 30-second timeout, `extractOffers` failing, and a new CAPTCHA check in `offers-content.js`. Amazon usually answers rate-limiting with an HTTP 200 CAPTCHA page, not a 429, so status codes would miss the real failure. A service-worker `fetch()` would hit an anti-bot surface nobody has tested. `chrome.webRequest` would widen permissions during store review. (FIS-108)
- **2026-12-26: No retry on a CAPTCHA.** A CAPTCHA does not clear in the 500 ms and 1000 ms backoff window, and each retry opens another hidden tab while Amazon is already rate-limiting. The book fails at once with a Retry button for later. ([PR #23](https://github.com/jamesfishwick/amazon-used/pull/23))
- **2026-12-26: An empty offer list waits out the timeout.** An empty list used to fail on each attempt without waiting for it to fill in. It now waits the full 20 seconds on each of 3 attempts, at least 70 seconds per book, before "Offer fetch failed" and its Retry button show, because reading it early reported real offers as missing. A "no other sellers" message first seen in the last 2 seconds of the wait fails and retries, so it never reports zero unconfirmed. ([PR #34](https://github.com/jamesfishwick/amazon-used/pull/34))
- **2026-12-27: Offer results are cached for 6 hours.** Used-book offers move during the day, so a cached price can be a few hours stale. In exchange, reloading the wishlist within that time opens no hidden tabs for books already fetched, and every tab is a chance at a CAPTCHA. Only successful results are cached. The key is the ASIN alone, because the offers page returns the same list whatever format the wishlist shows. Rescan and Retry skip the cache. ([#25](https://github.com/jamesfishwick/amazon-used/issues/25))

## About the FIS-* ticket numbers

Commit messages, `CHANGELOG.md` and a few test comments cite tickets like `FIS-38`. They come from the retired tracker and can't be opened anymore. This file and the linked pull requests carry what they decided. New work goes in [GitHub issues](https://github.com/jamesfishwick/amazon-used/issues); this file links to the issue for each open item.
