# How-to: find the cheapest copy of a book on your Amazon wishlist

Cheapest Read is a Chrome extension that reads your Amazon wishlist and, for every book on it, pulls the lowest available price across new and used offers so you do not have to click into each book's offer listing yourself. It runs only on `amazon.com` wishlist pages and only on physical books — Kindle and Audible editions are ignored.

This guide covers everyday usage **after** the extension is installed. If you have not installed it yet, start with [INSTALLATION.md](INSTALLATION.md).

## Before you start

You will need:

- Google Chrome, with Cheapest Read loaded (see [INSTALLATION.md](INSTALLATION.md)).
- An Amazon account on `amazon.com`, signed in in that same Chrome profile.
- At least one Amazon wishlist with physical books on it.

Non-book items (Kindle, Audible, music, video) and non-US Amazon storefronts (`amazon.ca`, `amazon.co.uk`) are out of scope. The extension will simply skip them.

## Walkthrough

1. **Open your wishlist.** In Chrome, go to `https://www.amazon.com/hz/wishlist/ls` and pick the wishlist you want to price-check. The URL should look like `https://www.amazon.com/hz/wishlist/ls/XXXXXXXXXX`.
2. **Wait for the page to finish loading.** Amazon loads wishlist rows lazily as you scroll — that is normal.
3. **Let the extension work.** As soon as the wishlist page is ready, Cheapest Read starts scanning in the background. You will briefly see a dark pill in the lower-right corner of the page that reads *"Price Checker Active"*; it fades out after a few seconds.
4. **Watch results appear inline, book by book.** For each book, a small result box is inserted directly underneath that book's existing price line, right on the wishlist row. While the book is being checked, a grey placeholder box shows *"Checking all prices..."*. Once the lookup finishes, that box turns yellow and displays the lowest-price summary described below.
5. **Scroll to load more.** As you scroll further down the wishlist, Amazon reveals more books and Cheapest Read picks those up automatically — you do not need to re-trigger it.
6. **Rescan if you want fresh numbers.** Click the Cheapest Read icon in the Chrome toolbar. When you are on a wishlist page, the popup shows *"On your Amazon wishlist. Prices auto-load as items appear."* and a **Rescan wishlist** button. Click it to re-check every visible book. Rescan goes back to Amazon for each one, skipping prices saved from an earlier scan. When it is done, the popup says *"Refreshed N book(s)."*, and adds how many failed if any did.

If you click the extension icon while you are **not** on a wishlist page, the popup instead shows *"Open your Amazon wishlist to see the lowest total prices."* and an **Open Amazon wishlist** button that takes you to `https://www.amazon.com/hz/wishlist/ls`.

While a scan is in progress, Cheapest Read briefly opens a background tab for each book to read that book's offer page. Those tabs appear in your tab strip and close themselves automatically once prices are captured — this is expected, not a bug. Do not close them manually, and do not interact with them; just let them finish.

## How to read the output

Each result box, shown inline under a wishlist item, contains:

- **Lowest price headline** — for example, *"Lowest Price: $7.42 (Used - Very Good)"*. The first value is the lowest total Cheapest Read found, item price plus shipping. The value in parentheses is the offer type (**New**, **Used**, or **Refurbished**) followed by, for used copies, the condition Amazon reports (*Like New*, *Very Good*, *Good*, or *Acceptable*). New and refurbished offers render without a trailing condition, e.g. *(New)* or *(Refurbished)*.
- **How that total adds up**, on the line below: *"Total with shipping: $3.43 + $3.99 shipping"*, *"free shipping"*, or *"shipping not listed"* when Amazon's offer didn't say. With shipping not listed, the figure is the item price alone. Cheapest Read ranks those offers after every offer whose total it knows, so one appears in the headline only when no offer lists its shipping.
- **A link to Amazon's full offer listing** — labeled *"View all offers: ASIN XXXXXXXXXX"*. Click it to open Amazon's own "All offers" page for that book in a new tab, where you can pick which offer to buy.
- **The raw offer-listing URL**, shown in small grey text. This is the same destination as the link above; it is there so you can copy or share it.
- **Savings vs. the price Amazon currently shows on the wishlist** — for example, *"Save $3.56 vs current price ($10.98)"*. This line only appears when the lowest total, shipping included, is below the price already listed on the wishlist row. It never appears when that offer's shipping is not listed.
- **A `View all N prices` disclosure** — click it to expand a small table of every qualifying offer Cheapest Read found for that book, sorted cheapest first. Each row shows the offer type, the total with shipping, the condition when Amazon reported one, and how the total adds up. The offer-type cell shows the bare category only. A used copy's subgrade appears in the condition cell of the same row. The cell takes one of these shapes:
    - *New* — a new copy.
    - *Used* — a used copy. If Amazon reports a subgrade (*Like New*, *Very Good*, *Good*, or *Acceptable*), it appears in the condition cell, not in this one.
    - *Refurbished* — a refurbished copy.
    - *Collectible* — a collectible copy (rare; appears when Amazon files the offer under its Collectible category).
    - *Unknown* — rare fallback when Amazon's offer heading did not name a recognized condition.

Two things to note about the table:

- **No seller name.** Cheapest Read does not surface the seller (for example, "Amazon Warehouse" or a specific third-party bookseller) next to each offer. To see who is actually selling a given offer, click **View all offers** and read it on Amazon's own page.
- **An age line on saved prices.** Cheapest Read keeps each book's prices for 6 hours. A price box filled from those saved prices ends with a line such as *"Prices as of 2h ago. Rescan to refresh."* Past 6 hours it reads *"Prices from 7h ago may be out of date. Rescan to refresh."* A box with no age line was fetched from Amazon just now. To be sure a price is fresh, open the popup and click **Rescan wishlist** before buying.

If Cheapest Read could not pull any offers for a given book, that book's box will read *"Unable to fetch additional prices"*. That is usually a retryable failure — see the troubleshooting section.

## Troubleshooting

### I do not see any yellow result boxes on my wishlist

Check, in order:

1. **Is the URL correct?** The page has to be on `https://www.amazon.com/hz/wishlist/...`. Other Amazon sections (cart, home, search results) are out of scope, and `amazon.ca` / `amazon.co.uk` are out of scope entirely.
2. **Is the wishlist empty?** Cheapest Read only processes items that are actually on the page. An empty wishlist has nothing to price-check.
3. **Are you signed in to Amazon?** The extension reads offer pages by opening them in your own browser session. If you are signed out, Amazon may redirect those background tabs to a sign-in page and no prices will come back. Sign in, then reload the wishlist tab.
4. **Is Cheapest Read enabled?** Open `chrome://extensions/` and confirm the toggle for Cheapest Read is on. If you just enabled it, reload the wishlist tab.
5. **Reload the wishlist tab** and give the page a few seconds to finish loading before scrolling.

### The popup says *"Could not reach the page. Refresh the wishlist tab and try again."*

This usually means the wishlist tab was not fully loaded, or was reloaded after the extension was updated, so the extension's page-side script is no longer live on it. Refresh the wishlist tab in Chrome and click **Rescan wishlist** again.

### A small red banner appeared on the wishlist page that says "Extension Reloaded"

That means Chrome updated or reloaded Cheapest Read while you were on the wishlist tab. Refresh the wishlist tab to get a clean page-side script; the banner clears itself after about ten seconds.

### A book's result box says *"No other sellers right now"*

Amazon's offer page for that book says *"Currently, there are no other sellers"*. That is a real answer, not a failed fetch, so there is nothing to retry.

### A book's result box says *"Offer fetch failed"*

Cheapest Read could not read that book's offer page. A slow or empty page gets 3 tries before this shows, and a CAPTCHA or an unreadable page shows it at once. The box says what went wrong in plain words, shows the raw reason under that, and has a **Retry** button for that book alone. Other books in the list are unaffected.

- **Amazon is showing a CAPTCHA.** Amazon occasionally serves a "type the characters you see" challenge. Open amazon.com in a tab, solve it, then press **Retry**.
- **Amazon's offer page took too long to load.** Press **Retry**.
- **Amazon's offer page has changed, and its prices could not be read.** Retrying won't help. Report it with the raw reason shown in the box.
- **Amazon lists only digital editions here.** Cheapest Read skips Kindle and other digital editions, so there is nothing to price.

### I see wishlist items without a result box at all

Cheapest Read is books-only. Non-book items (for example, Kindle editions, Audible titles, DVDs, vinyl) are skipped on purpose. If a physical book is being skipped, it may be because the wishlist row does not advertise a book format (*Hardcover*, *Paperback*, *Mass Market*) in its visible text; open the item on Amazon directly to check what format Amazon has it filed under.

### The scan is slower than I expected

Cheapest Read opens one background tab per book and waits for that book's offer page to finish loading. Long wishlists take longer. It also paces itself between books (roughly one and a half seconds between batches) to avoid being rate-limited by Amazon. This is expected; there is no way to speed it up from the UI.

## Related docs

- [INSTALLATION.md](INSTALLATION.md) — installing and updating the extension in dev mode.
- [README.md](../README.md) — product scope and current limitations.
