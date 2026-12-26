# Cheapest Read

Chrome extension that scans your Amazon wishlist and surfaces the **lowest total price** (item + shipping) across new and used offers for every book on the list.

## Scope

- **Books only.** Physical books on `amazon.com`. Kindle and Audible offers are filtered out. Music and video are out of scope.
- **amazon.com only.** Other Amazon sites are out of scope until there is test coverage for them.
- **Wishlist page only.** The scan entry point is the extension icon on `amazon.com/hz/wishlist/*`.

## What it does today

- Reads ASINs from the wishlist page.
- Fetches offers per book against the `aodAjaxMain` AJAX endpoint.
- Parses item price, shipping cost, and total price; sorts by total.
- Filters out digital (Kindle/Audible) offers.
- Extracts seller and condition for each offer and collapses duplicate pinned offers.
- Persists scan results via `chrome.storage`; supports a debug mode toggle.

## Known issues

- A transient Amazon failure (timeout, CAPTCHA page) can drop a book from the results without a visible error. Retry with backoff is in review; see [ROADMAP.md](ROADMAP.md).

## Install

See [INSTALLATION.md](INSTALLATION.md).

## Use

See [HOWTO-CHEAPEST-COPY.md](HOWTO-CHEAPEST-COPY.md) for the end-user walkthrough: opening your wishlist, reading the inline result boxes, and troubleshooting common failure modes.

## Develop

See [DEVELOPMENT.md](DEVELOPMENT.md) for the dev workflow and project layout. Deep technical notes on the offers endpoint, DOM selectors, and extraction recipe live in [claudedocs/](claudedocs/README.md).

## Contributing / Release

See [RELEASE-WORKFLOW.md](RELEASE-WORKFLOW.md) for the canonical chain from PR to verified release (owners, prereqs, and skip-paths for hotfixes / non-release / doc-only PRs).

## Roadmap

See [ROADMAP.md](ROADMAP.md) for status, open work, and the decision log. If it and this README disagree, the roadmap wins.
