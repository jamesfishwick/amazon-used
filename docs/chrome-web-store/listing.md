# Chrome Web Store listing copy

Paste these into the Chrome Web Store dashboard when submitting. Approved 2026-04-19. Submission steps are in [ROADMAP.md](../../ROADMAP.md#d2-chrome-web-store-listing-packaged-not-submitted).

## Name

Cheapest Read

## Summary

The dashboard shows this as "Summary from package". It is the `description` field in `src/manifest.json`, so change it there:

> Find the lowest total price (item + shipping) across new and used book offers on your wishlist.

## Category

Shopping

## Language

English (en)

## Detailed description

The dashboard's Description field takes plain text, so paste the block below as written. Rewritten 2026-12-27 to match what v1.5.3 does on the page.

```text
Cheapest Read finds the lowest total price, item plus shipping, across the new and used offers for every book on your Amazon wishlist. Open a wishlist and each book gets a small box under its price showing the cheapest copy, its condition, and, when it beats the price Amazon shows, how much you save.

What it does
- Starts on its own when you open an amazon.com wishlist, and picks up more books as you scroll.
- Checks the new, used and refurbished offers for each book.
- Ranks offers by total price, item plus shipping. Offers that don't list shipping rank after those that do.
- Shows the cheapest copy on the wishlist row, plus a table of every offer, cheapest first.
- Skips Kindle and Audible editions. Physical books only.
- Remembers prices for 6 hours, so reopening a wishlist doesn't re-check every book. The Rescan button in the popup fetches fresh prices.

While it checks, Cheapest Read briefly opens a background tab for each book's offer page and closes it once the prices are read.

Scope
- Physical books on amazon.com. Other Amazon stores aren't supported.
- Wishlist pages only.

What it doesn't do
- No account or server of its own. It uses the Amazon session you're already signed in to.
- Never changes your wishlist, adds to your cart or places orders.
- No analytics, telemetry or third-party services. Prices stay in Chrome's local storage on your computer.

How to use
1. Sign in to amazon.com and open one of your wishlists.
2. Wait a moment. A price box appears under each book.
3. To refresh prices, click the Cheapest Read icon and choose Rescan wishlist.
```

## Small promotional tile (440x280)

- **Headline:** Cheapest Read
- **Subhead:** The cheapest book on your wishlist, found.
- **Tagline:** New + used. Item + shipping. Sorted.

## Marquee promotional tile (1400x560, optional)

- **Headline:** Find the cheapest book on your Amazon wishlist.
- **Subhead:** New and used offers, ranked by total price.
- **Tagline:** Books only. amazon.com only. Nothing leaves your browser.

## Assets

- Store icon: `icons/icon-128-store.png`.
- Screenshots: 3 to 5 at 1280x800 in `screenshots/` next to this file. Not captured yet.
