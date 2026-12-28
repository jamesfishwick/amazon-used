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

- When Amazon rate-limits with a CAPTCHA page, the books it hits show "Offer fetch failed" right away instead of retrying, because a CAPTCHA doesn't clear in seconds. Open amazon.com in a tab and solve it, then press Retry on each one.

## Install

See [docs/INSTALLATION.md](docs/INSTALLATION.md).

## Use

See [docs/HOWTO-CHEAPEST-COPY.md](docs/HOWTO-CHEAPEST-COPY.md) for the end-user walkthrough: opening your wishlist, reading the inline result boxes, and troubleshooting common failure modes.

## Develop

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for the dev workflow. The extension source lives in [`src/`](src/); see [docs/PROJECT-STRUCTURE.md](docs/PROJECT-STRUCTURE.md) for the full repo layout. Deep technical notes on the offers endpoint, DOM selectors, and extraction recipe live in [docs/claudedocs/](docs/claudedocs/README.md).

## Contributing / Release

See [docs/RELEASE-WORKFLOW.md](docs/RELEASE-WORKFLOW.md) for the canonical chain from PR to verified release (owners, prereqs, and skip-paths for hotfixes / non-release / doc-only PRs).

## Roadmap

See [ROADMAP.md](ROADMAP.md) for status, open work, and the decision log. If it and this README disagree, the roadmap wins.

## License

ISC. See [LICENSE](LICENSE).
