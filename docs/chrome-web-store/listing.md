# Chrome Web Store listing copy

Paste these into the Chrome Web Store dashboard when submitting. Approved 2026-04-19. Submission steps are in [ROADMAP.md](../../ROADMAP.md#d2-chrome-web-store-listing-packaged-not-submitted).

## Name

Cheapest Read

## Short description (max 132 characters)

> Find the lowest total price (item + shipping) across new and used book offers on your Amazon wishlist. Books only. Saves you money.

130 characters.

## Category

Shopping

## Language

English (en)

## Detailed description

Cheapest Read scans your Amazon wishlist and surfaces the **lowest total price** (item price plus shipping) across new and used offers for every book on the list. Built for readers who want the best deal without clicking into every listing.

**What it does**

- Reads ASINs from your Amazon wishlist page.
- Fetches every available offer per book (new and used).
- Calculates total price = item + shipping.
- Sorts your list by lowest total, top to bottom.
- Filters out Kindle and Audible listings. Physical books only.
- Keeps results locally so you can reopen the popup without re-scanning.

**Scope**

- **Books only.** Physical books on `amazon.com`. Music, video, and other formats are excluded.
- **`amazon.com` only.** Other Amazon locales are not supported in this release.
- **Wishlist page only.** Start the scan from the extension icon while you are on a wishlist URL.

**What it does NOT do**

- Does not collect, transmit, or share any personal data.
- Does not need a sign-in or account beyond your existing Amazon session.
- Does not modify your wishlist, place orders, or touch checkout.
- Does not track your browsing outside Amazon wishlist and offer-listing pages.

**Privacy first**

All scan results stay in your browser, in Chrome's local storage. No analytics, no telemetry, no third-party services. The extension only reads pages on the Amazon domain listed in its permissions.

**How to use**

1. Sign in to `amazon.com` and open your wishlist.
2. Click the Cheapest Read icon in your Chrome toolbar.
3. Start a scan from the popup.
4. Review your wishlist sorted by total price (item + shipping).

## Small promotional tile (440x280)

- **Headline:** Cheapest Read
- **Subhead:** The cheapest book on your wishlist, found.
- **Tagline:** New + used. Item + shipping. Sorted.

## Marquee promotional tile (1400x560, optional)

- **Headline:** Find the cheapest book on your Amazon wishlist.
- **Subhead:** New and used offers, ranked by total price.
- **Tagline:** Books only. amazon.com only. Nothing leaves your browser.

## Assets

- Store icon: `icons/icon-128-store.png` (placeholder; a designed icon comes later).
- Screenshots: 3 to 5 at 1280x800 in `screenshots/` next to this file. Not captured yet.
