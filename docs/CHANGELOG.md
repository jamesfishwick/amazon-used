# Changelog

All notable changes to **Cheapest Read** will be documented in this file.

The format is based on [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and the project follows [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html). See [`VERSIONING.md`](VERSIONING.md) for the bump rules, source-of-truth version field, and how to decide what the next version number should be.

Entries are only added from the git record — nothing is back-filled from memory. Versions below match the `version` field in [`src/manifest.json`](../src/manifest.json), which is what Chrome actually installs.

## [Unreleased]

## [1.5.5] - 2026-12-27

### Changed

- Debug logging is off. Every release before this one shipped with `DEBUG_MODE` set to `true`, so each scan printed its progress to the console of the Amazon page it ran on.

## [1.5.4] - 2026-12-27

### Removed

- The `scripting` permission. No code calls `chrome.scripting`, because both content scripts load from `content_scripts` entries in the manifest.

## [1.5.3] - 2026-12-27

### Fixed

- The popup's **Open Amazon wishlist** button opens `amazon.com/hz/wishlist/ls`. The bare `/hz/wishlist/` path it used before returns Amazon's "Page Not Found".

## [1.5.2] - 2026-12-27

### Changed

- New extension and store icons: an orange open book with a cent sign on its right-hand page, drawn in `icons/icon.svg`. They replace the white `CR` on emerald that shipped as a placeholder in 1.4.1.

## [1.5.1] - 2026-12-27

### Changed

- `HOWTO-CHEAPEST-COPY.md` describes the age line on saved prices, Rescan's "Refreshed N book(s)" message, and the "No other sellers right now" and "Offer fetch failed" boxes with their Retry button, in place of the "Unable to fetch additional prices" message and 20-second timeout that 1.5.0 replaced.

### Fixed

- The price box shows each offer's total with shipping. Before, it sorted offers by total but displayed the item price alone, so a $3.99 copy with $3.99 shipping read "Lowest Price: $3.99". The headline, the "View all prices" table and the savings line now use the total, and a line under the headline shows how it adds up ("$3.99 + $3.99 shipping", "free shipping", or "shipping not listed").
- An offer whose shipping Amazon doesn't list no longer counts as free. It ranks after every offer with a known total, and it never claims a saving. Offers cached by 1.5.0 were sorted the old way, so the cache version moves to 2 and the service worker drops them when it starts.
- Offer type and condition, which come from Amazon's page, are inserted into the price box as text. Before, they went in as markup, so a heading that looked like HTML became a live element on the wishlist page.
- A wishlist row that lazy-loads while a scan is running now gets its price in that scan. Before, the scan worked from the rows present when it started, and the request for a new scan was dropped because one was running, so a late row waited for the next scroll.

## [1.5.0] - 2026-12-27

### Added

- `ROADMAP.md`: the canonical roadmap, decision log, and open work, replacing the `FIS-23` plan from the retired ticket tracker.
- `docs/chrome-web-store/`: approved store listing copy and privacy disclosures for the Chrome Web Store submission.
- Retry with exponential backoff on offer-page failures (FIS-108, Milestone C). `background.js` wraps the per-ASIN tab-based offer fetch in a retry loop: up to 3 attempts, 500ms base delay, 2x multiplier, 4000ms cap. It retries on what the tab layer can see: tab-create errors, `sendMessage` rejection, a 30s page-load timeout, a separate 28s budget for the content script once the page has loaded, and `extractOffers` returning `{success: false}`. `extractOffers` now fails instead of reporting zero offers when no offers panel appears (`offers-root-missing`), the panel is still empty at the timeout (`offers-empty-after-timeout`), or offers render but none of their prices parse (`offers-unparsed`). Zero offers counts as a real result only on Amazon's "no other sellers" page with no offer element beside it. A pinned offer next to that message is still returned, or reported as `offers-unparsed` when its price can't be read. The offers panel counts as loaded only once it holds a real offer, and the "no other sellers" message waits 2s for a pinned offer to appear (a message still in that window at the timeout fails and retries), so an offer list that never fills in times out (`offers-empty-after-timeout`) and is retried. A CAPTCHA page (`robot-check`, also polled during the wait), unreadable price markup (`offers-unparsed`) and a panel of only digital editions (`offers-all-digital`) fail at once without retrying, since another attempt would get the same page. When a fetch fails, the wishlist item shows "Offer fetch failed" with a Retry button, a plain-language hint (for a CAPTCHA, solve it on amazon.com first) and the raw reason, instead of dropping out silently. New `src/offer-retry.js`. New `tests/retry-backoff.spec.js` runs the real `background.js` against a fake `chrome.tabs` for each failure mode, `offers-content.js` against CAPTCHA, sign-in, empty-panel, unparsed-price, no-sellers, pinned-offer, late-pinned-offer, late-message, streaming-offers, unreadable-pinned-offer, empty-list and digital-only fixtures, and the failure box and Retry button in `content.js`.
- Per-ASIN offer cache (#25, Milestone C). `background.js` keeps each book's successful offer result in `chrome.storage.local` for 6 hours, so a second scan inside that window opens no hidden tab for it. A confirmed "no other sellers" result is cached too. A failed fetch is never cached, and Retry skips the cache, so Retry always reaches Amazon. An entry past 6 hours, or dated in the future, is refetched. The cache key carries a version, and the service worker drops stale and older-version entries each time it starts. A storage error counts as a cache miss. No new permission: the manifest already asked for `storage`.
- A price served from the offer cache now shows how old it is, as "Prices as of 2h ago. Rescan to refresh." at the bottom of the price box, and a cached no-sellers result reads "No other sellers as of 45m ago". A live fetch shows no age. (#39)
- The cache age on each row stays current while the wishlist tab is open. It is rewritten every minute and whenever the tab comes back into view. Past the 6-hour cache limit, a price reads, for example, "Prices from 7h ago may be out of date. Rescan to refresh." (#42)
- `tests/fixtures/benchmark-asins.json`: seven amazon.com books for checking offer extraction against live pages, one or more for each of `new_only`, `used`, `hardcover`, `paperback` and `mass_market`, each checked live on 2026-12-27. (#26)

### Changed

- The popup's Rescan button now refetches every row on the page, skipping the offer cache. Before, it skipped any book this page had already scanned, so it never reached Amazon again. Pressing it while a scan is running reports that one is already running. The popup now says how many books refreshed and how many failed, and reports a failure when every refetch failed, instead of counting every row it touched.
- A book with no other sellers now reads "No other sellers right now" instead of "Unable to fetch additional prices", which looked like a failed fetch.
- Repository layout reorganized (FIS-11): extension source moved under `src/`, project docs (except `README.md` and `CLAUDE.md`) consolidated under `docs/`. No change to the shipped zip contents — `manifest.json`, `background.js`, `content.js`, `offers-content.js`, `popup.html`, `popup.js`, and `icons/` remain at the zip root. Contributors loading unpacked from a clone now select `src/` as the extension root instead of the repository root.
- `RELEASE-WORKFLOW.md` describes a single maintainer instead of agent roles, with the same steps and skip-paths.
- README, INSTALLATION, DEVELOPMENT, claudedocs, VERSIONING, and the PR template point at `ROADMAP.md` and GitHub releases instead of the retired tracker, and no longer describe the popup as broken or `npm test` as planned.
- Bump the `playwright` test dependency from 1.53.1 to 1.66.1. That clears the npm advisory on versions before 1.55.1, and Chromium installs again on the `ubuntu-latest` CI runner (Ubuntu 26.04, supported since 1.61). This is a test-only dependency, so the extension zip does not change.

## [1.4.1] - 2026-04-19

### Added

- Extension icons at 16/32/48/128 px, plus a 128x128 Chrome Web Store listing icon, generated from `icons/icon.svg` (solid emerald background, white `CR` mark). Unblocks Chrome Web Store submission (FIS-41). Board-approved as a placeholder; a designed asset is planned for a future release once a designer is on board.
- `CHANGELOG.md` and `docs/VERSIONING.md` — single source for release notes plus a written SemVer bump convention (FIS-66).
- `RELEASE-WORKFLOW.md` — canonical feature-PR to release chain, ratified on FIS-61, drafted in FIS-62 (#5).

### Changed

- `scripts/build-zip.sh` now includes the `icons/` directory (PNG assets only) in the packaged zip; the SVG source and the CWS store-only 128 icon are excluded from the runtime package.

## [1.4.0] - 2026-04-18

First tagged release. Released as git tag `v1.4.0`. Everything listed here accumulated on `main` between the initial import and the `1.4.0` bump — PRs #6, #7, #9, and #14 merged while `manifest.json` was still `1.3`, and were first shipped under the `v1.4.0` tag when PR #4 bumped the manifest. No intermediate tag was cut.

### Added

- Dev-mode build script (`scripts/build-dev.sh`) and non-dev install guide. Produces a reproducible unpacked build for reviewers without requiring a Chrome Web Store listing (FIS-40, #4).
- User how-to `HOWTO-CHEAPEST-COPY.md` documenting the five render shapes for the cheapest-copy flow (FIS-65, #7).
- Extraction parity for seller, condition, and offer dedup, plus a CI gate to keep parity from regressing (FIS-38, #6).
- `.github/PULL_REQUEST_TEMPLATE.md` — v0 PR review template (FIS-28).

### Fixed

- Offer label now splits offer type from condition so the rendered string reads e.g. `Used - Very Good` instead of a combined blob (FIS-71, #9).
- Dropped the `All Offers Display` debug column from the all-prices table; it was a leftover from development and confused reviewers (FIS-72, #14).

## [1.3] - 2026-04-18

Initial repo import. Not a public release. `1.3` is the version the working copy was carrying when it was first committed (`4b32dbf chore: initialize repo`), not a considered release cut. No git tag was ever pushed for `1.3`.

### Added

- Initial working copy of the Cheapest Read Chrome extension (MV3, `manifest_version: 3`, `version: "1.3"`).

<!--
Compare/release links. Only tags that actually exist go here. Add new lines
as new tags are pushed; do not reference tags that have not been cut.

    [Unreleased]: https://github.com/jamesfishwick/amazon-used/compare/v1.5.4...HEAD
    [1.5.4]:      https://github.com/jamesfishwick/amazon-used/releases/tag/v1.5.4
    [1.5.3]:      https://github.com/jamesfishwick/amazon-used/releases/tag/v1.5.3
    [1.5.2]:      https://github.com/jamesfishwick/amazon-used/releases/tag/v1.5.2
    [1.5.1]:      https://github.com/jamesfishwick/amazon-used/releases/tag/v1.5.1
    [1.5.0]:      https://github.com/jamesfishwick/amazon-used/releases/tag/v1.5.0
    [1.4.1]:      https://github.com/jamesfishwick/amazon-used/releases/tag/v1.4.1
    [1.4.0]:      https://github.com/jamesfishwick/amazon-used/releases/tag/v1.4.0
-->

[Unreleased]: https://github.com/jamesfishwick/amazon-used/compare/v1.5.4...HEAD
[1.5.4]: https://github.com/jamesfishwick/amazon-used/releases/tag/v1.5.4
[1.5.3]: https://github.com/jamesfishwick/amazon-used/releases/tag/v1.5.3
[1.5.2]: https://github.com/jamesfishwick/amazon-used/releases/tag/v1.5.2
[1.5.1]: https://github.com/jamesfishwick/amazon-used/releases/tag/v1.5.1
[1.5.0]: https://github.com/jamesfishwick/amazon-used/releases/tag/v1.5.0
[1.4.1]: https://github.com/jamesfishwick/amazon-used/releases/tag/v1.4.1
[1.4.0]: https://github.com/jamesfishwick/amazon-used/releases/tag/v1.4.0
