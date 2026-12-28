# Chrome Web Store privacy disclosures

Answers for the Privacy Practices tab of the Chrome Web Store dashboard. Approved 2026-04-19 and checked against `manifest.json` (`v1.4.1`) on 2026-12-25, again at `v1.5.0`, `v1.5.1`, `v1.5.2` and `v1.5.3` on 2026-12-27, whose manifests ask for the same permissions and host, at `v1.5.4` on 2026-12-27, which drops `scripting` and asks for nothing new, and at `v1.5.5` on 2026-12-27, which asks for the same as `v1.5.4`. If you add a permission or host, update this file and [privacy.html](../privacy.html) in the same PR.

## Single-purpose statement

> Cheapest Read scans your Amazon wishlist and surfaces the lowest total price (item + shipping) across new and used offers for each book on the list, so you can buy the most affordable copy without manually checking every listing.

## Permission justifications

The dashboard asks for a one-line justification per permission. Use these as written.

- **`activeTab`:** Required to read the contents of the Amazon wishlist tab the user is viewing, so the extension can extract ASINs without requesting broad tab access.
- **`tabs`:** Required to open and read offer-listing pages (`/gp/offer-listing/...`) for each book on the user's wishlist, so total prices can be calculated.
- **`storage`:** Required to keep scan results in the user's browser via `chrome.storage.local`, so the popup can show the most recent scan without re-fetching everything.
- **Host permission `https://www.amazon.com/*`:** Required to read the user's wishlist page and the offer-listing pages for the books they have saved. The extension does not access any non-Amazon domain.

## Data usage

- **User data collected:** none. The extension does not collect, transmit, log, or share personal data, browsing history, credentials, financial information, location, or web activity.
- **Storage:** scan results are stored only in the user's browser via `chrome.storage.local`. Nothing is sent to any server run by the author or a third party.
- **Third-party services:** none. No analytics, telemetry, error reporting, advertising, or remote config. The only network requests go to Amazon pages the user is already signed in to.

## Certifications

Answer **No** to all three:

- Selling or transferring user data to third parties.
- Using or transferring user data for purposes unrelated to the item's single purpose.
- Using or transferring user data to determine creditworthiness or for lending.

## Privacy policy URL

<https://jamesfishwick.github.io/amazon-used/privacy.html>

Source: [docs/privacy.html](../privacy.html), served by GitHub Pages from `docs/` on `main`.

## Open question

The extension reads Amazon's internal offer endpoint (`aodAjaxMain`) through the user's signed-in session. The store doesn't require disclosing internal endpoints. If Amazon ever objects, decide whether the listing or the privacy policy should say so outright.
