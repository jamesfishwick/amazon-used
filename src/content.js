// Cheapest Read - Content Script

// Configuration
const DEBUG_MODE = false;
const BATCH_SIZE = 3;
const DELAY_BETWEEN_ITEMS = 1500; // 1.5 seconds between items to avoid rate limiting

// Global state
const processedASINs = new Set();
let isProcessing = false;
// Set when a scan is asked for while one runs. Rows that lazy-load mid-scan
// are not in its item list, so the running scan takes one more pass for them.
let scanRequestedWhileBusy = false;

// Function to extract price from text
function extractPrice(priceText) {
  if (!priceText) return null;
  const match = priceText.match(/\$?(\d+\.?\d*)/);
  return match ? parseFloat(match[1]) : null;
}

// Function to extract ASIN from item
function extractASIN(item) {
  // Method 1: From data-reposition-action-params (most reliable for wishlists)
  const reposParams = item.getAttribute("data-reposition-action-params");
  if (reposParams) {
    try {
      const params = JSON.parse(reposParams);
      if (params.itemExternalId) {
        const match = params.itemExternalId.match(/ASIN:([A-Z0-9]{10})/);
        if (match) return match[1];
      }
    } catch (_e) {
      // Ignore parse errors
    }
  }

  // Method 2: From product link
  const productLink = item.querySelector('a[href*="/dp/"], a[href*="/gp/product/"]');
  if (productLink) {
    const match = productLink.href.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/);
    if (match) return match[1];
  }

  // Method 3: data-asin attribute
  const dataAsin = item.getAttribute("data-asin");
  if (dataAsin?.match(/^[A-Z0-9]{10}$/)) {
    return dataAsin;
  }

  return null;
}

// Function to find wishlist items
function findWishlistItems() {
  // Primary selector for wishlist items
  const items = document.querySelectorAll("li[data-id][data-itemid]");

  if (DEBUG_MODE && items.length > 0) {
    console.log(`Found ${items.length} wishlist items`);
  }

  return Array.from(items);
}

// Function to check if extension context is valid
function isExtensionContextValid() {
  try {
    return chrome.runtime?.id;
  } catch (_error) {
    return false;
  }
}

// Ask the background script to fetch offers for an ASIN. Returns a structured
// result so the caller can render a retry affordance on exhaustion instead of
// silently dropping the item from the list.
async function fetchAllPrices(
  asin,
  _title,
  productType = "unknown",
  currentFormat = null,
  { fresh = false } = {},
) {
  try {
    if (!isExtensionContextValid()) {
      console.warn(`Extension context invalidated for ${asin} - skipping price check`);
      return { ok: false, reason: "extension-invalidated" };
    }

    const response = await chrome.runtime.sendMessage({
      action: "fetchPrices",
      asin: asin,
      productType: productType,
      currentFormat: currentFormat,
      fresh,
    });

    if (response?.success) {
      if (DEBUG_MODE) {
        console.log(
          `Background returned ${response.prices.length} prices for ${asin} in ${response.attempts} attempt(s)`,
        );
      }
      return {
        ok: true,
        prices: response.prices,
        attempts: response.attempts,
        cachedAt:
          response.cached === true && typeof response.fetchedAt === "number"
            ? response.fetchedAt
            : null,
      };
    }
    if (DEBUG_MODE) {
      console.warn(
        `Background reported failure for ${asin} after ${response?.attempts ?? "?"} attempt(s):`,
        response?.reason || response?.error,
      );
    }
    return {
      ok: false,
      reason: response?.reason || response?.error || "unknown",
      attempts: response?.attempts,
    };
  } catch (error) {
    if (error.message.includes("Extension context invalidated")) {
      console.warn(`Extension was reloaded - stopping price checks. Please refresh the page.`);
      showExtensionReloadedMessage();
      return { ok: false, reason: "extension-invalidated" };
    }
    console.error(`Error communicating with background script for ${asin}:`, error);
    return { ok: false, reason: `threw: ${error.message}` };
  }
}

// Function to show extension reloaded message
function showExtensionReloadedMessage() {
  // Remove any existing message
  const existingMessage = document.querySelector(".extension-reloaded-message");
  if (existingMessage) existingMessage.remove();

  const message = document.createElement("div");
  message.className = "extension-reloaded-message";
  message.style.cssText = `
    position: fixed;
    top: 20px;
    right: 20px;
    background: #ff6b6b;
    color: white;
    padding: 15px 20px;
    border-radius: 8px;
    font-size: 14px;
    z-index: 10000;
    box-shadow: 0 4px 12px rgba(0,0,0,0.3);
    max-width: 300px;
  `;
  message.innerHTML = `
    <div style="font-weight: bold; margin-bottom: 5px;">⚠️ Extension Reloaded</div>
    <div>The price checker extension was updated. Please refresh this page to continue using it.</div>
  `;

  document.body.appendChild(message);

  // Auto-remove after 10 seconds
  setTimeout(() => {
    if (message.parentNode) {
      message.remove();
    }
  }, 10000);
}

// How long ago a cached result was fetched, as "under a minute", "45m" or
// "3h". A time ahead of now counts as just fetched.
function formatCacheAge(fetchedAt, now = Date.now()) {
  const minutes = Math.floor((now - fetchedAt) / 60000);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h`;
}

// Mirrors OFFER_CACHE_TTL_MS in background.js. A result this old would be
// refetched on the next scan, so its label stops reading as current.
const CACHE_AGE_LIMIT_MS = 6 * 60 * 60 * 1000;

// The age label for a cached result. `empty` is the "no other sellers" case.
function cacheAgeText(fetchedAt, empty, now = Date.now()) {
  const age = formatCacheAge(fetchedAt, now);
  if (now - fetchedAt >= CACHE_AGE_LIMIT_MS) {
    return empty
      ? `No other sellers as of ${age} ago, which may be out of date. Rescan to refresh.`
      : `Prices from ${age} ago may be out of date. Rescan to refresh.`;
  }
  return empty
    ? `No other sellers as of ${age} ago`
    : `Prices as of ${age} ago. Rescan to refresh.`;
}

// A label is written when its row is drawn, so on a tab left open it would
// keep its draw-time age. This rewrites each one from its stored fetch time.
function refreshCacheAges(now = Date.now()) {
  for (const el of document.querySelectorAll(
    ".amz-price-checker-age[data-fetched-at], .amz-price-checker-display[data-fetched-at]",
  )) {
    el.textContent = cacheAgeText(
      Number(el.dataset.fetchedAt),
      el.dataset.ageEmpty === "true",
      now,
    );
  }
}

function formatMoney(amount) {
  return `$${amount.toFixed(2)}`;
}

// Matches byTotalPrice in offers-content.js, so the renderer never labels as
// known a shipping cost that the sort ranked as unknown.
function shippingKnown(offer) {
  return Number.isFinite(offer.shippingCost);
}

function offerTotal(offer) {
  if (Number.isFinite(offer.totalPrice)) return offer.totalPrice;
  return offer.price + (shippingKnown(offer) ? offer.shippingCost : 0);
}

// How shipping makes up an offer's total. Unknown shipping is said out loud,
// because that total is only the item price.
function shippingText(offer) {
  if (!shippingKnown(offer)) return "shipping not listed";
  if (offer.shippingCost === 0) return "free shipping";
  return `${formatMoney(offer.price)} + ${formatMoney(offer.shippingCost)} shipping`;
}

// The offer's type and condition come from Amazon's page, so every node that
// carries them is built with textContent, never parsed as markup.
function el(tag, style, text) {
  const node = document.createElement(tag);
  if (style) node.style.cssText = style;
  if (text !== undefined) node.textContent = text;
  return node;
}

function buildOffersSummary(display, item, prices, asin, productType, currentFormat) {
  const lowest = prices[0];
  const lowestTotal = offerTotal(lowest);
  const label = lowest.condition ? `${lowest.type} - ${lowest.condition}` : lowest.type;

  const headline = el("div", "font-weight: bold; margin-bottom: 2px;");
  headline.append(`💰 Lowest Price: ${formatMoney(lowestTotal)} `);
  headline.append(el("span", "font-size: 12px; color: #666;", `(${label})`));
  display.append(headline);
  display.append(
    el(
      "div",
      "font-size: 11px; color: #666; margin-bottom: 5px;",
      `Total with shipping: ${shippingText(lowest)}`,
    ),
  );

  const offersUrl = `https://www.amazon.com/dp/${asin}/ref=olp-opf-redir?aod=1&ie=UTF8&condition=ALL`;
  const linkRow = el("div", "font-size: 11px; color: #0066c0; margin-bottom: 5px;");
  linkRow.append("🔗 ");
  const link = el("a", "color: #0066c0;", `View all offers: ASIN ${asin}`);
  link.href = offersUrl;
  link.target = "_blank";
  linkRow.append(link);
  if (productType !== "unknown") {
    linkRow.append(
      el(
        "span",
        "margin-left: 10px; color: #666;",
        `(${productType}${currentFormat ? ` - ${currentFormat}` : ""})`,
      ),
    );
  }
  display.append(linkRow);
  display.append(
    el(
      "div",
      "font-size: 10px; color: #666; margin-bottom: 5px; font-family: monospace; word-break: break-all;",
      `📋 URL: ${offersUrl}`,
    ),
  );

  // Only a known total can claim a saving, since unknown shipping could
  // close the gap.
  const wishlistPrice = extractPrice(item.getAttribute("data-price"));
  if (shippingKnown(lowest) && wishlistPrice && wishlistPrice > lowestTotal) {
    display.append(
      el(
        "div",
        "color: #007600; font-size: 12px;",
        `Save ${formatMoney(wishlistPrice - lowestTotal)} vs current price (${formatMoney(wishlistPrice)})`,
      ),
    );
  }

  if (prices.length > 1) {
    const details = el("details", "margin-top: 5px;");
    details.append(
      el(
        "summary",
        "cursor: pointer; font-size: 12px; color: #0066c0;",
        `View all ${prices.length} prices`,
      ),
    );
    const table = el(
      "table",
      "margin-top: 5px; font-size: 12px; width: 100%; border-collapse: collapse;",
    );
    prices.forEach((p, idx) => {
      const row = el("tr", idx === 0 ? "background: #FFF3CD;" : "");
      row.append(el("td", "padding: 3px;", p.type));
      row.append(el("td", "padding: 3px; font-weight: bold;", formatMoney(offerTotal(p))));
      row.append(el("td", "padding: 3px; font-size: 11px;", p.condition || ""));
      row.append(el("td", "padding: 3px; font-size: 11px; color: #666;", shippingText(p)));
      table.append(row);
    });
    details.append(table);
    display.append(details);
  }
}

// `cachedAt` is the fetch time of a result served from the offer cache, or
// null when there is none to show (a live fetch, or a cached result with no
// fetch time). A null `cachedAt` gets no age label.
function displayPriceInfo(
  item,
  prices,
  isLoading = false,
  asin = null,
  productType = "unknown",
  currentFormat = null,
  { cachedAt = null } = {},
) {
  // Remove any existing display
  const existingDisplay = item.querySelector(".amz-price-checker-display");
  if (existingDisplay) existingDisplay.remove();

  const display = document.createElement("div");
  display.className = "amz-price-checker-display";
  display.style.cssText = `
    margin: 10px 0;
    padding: 10px;
    background: ${isLoading ? "#f0f0f0" : "#FFF3CD"};
    border: 1px solid ${isLoading ? "#ddd" : "#FFA724"};
    border-radius: 4px;
    font-size: 14px;
  `;

  if (isLoading) {
    display.textContent = "⏳ Checking all prices...";
  } else if (prices.length === 0) {
    // An empty success only comes from Amazon's "no other sellers" page.
    if (cachedAt === null) {
      display.textContent = "No other sellers right now";
    } else {
      display.dataset.fetchedAt = String(cachedAt);
      display.dataset.ageEmpty = "true";
      display.textContent = cacheAgeText(cachedAt, true);
    }
  } else {
    buildOffersSummary(display, item, prices, asin, productType, currentFormat);
    if (cachedAt !== null) {
      const age = document.createElement("div");
      age.className = "amz-price-checker-age";
      age.style.cssText = "font-size: 11px; color: #666; margin-top: 5px;";
      age.dataset.fetchedAt = String(cachedAt);
      age.textContent = cacheAgeText(cachedAt, false);
      display.appendChild(age);
    }
  }

  // Find best insertion point - after the price info
  const priceSection = item.querySelector(".a-row.a-size-small.itemPriceDrop, .a-row.a-size-small");
  if (priceSection) {
    priceSection.parentNode.insertBefore(display, priceSection.nextSibling);
  } else {
    // Fallback: add to end of item
    item.appendChild(display);
  }
}

// What the user can do about a failure. The raw reason stays visible below
// it, because that is what a bug report needs.
function failureHint(reason) {
  if (reason.includes("robot-check")) {
    return "Amazon is showing a CAPTCHA. Open amazon.com in a tab, solve it, then press Retry.";
  }
  if (reason.includes("offers-unparsed")) {
    return "Amazon's offer page has changed, and its prices could not be read.";
  }
  if (reason.includes("offers-all-digital")) {
    return "Amazon lists only digital editions here, which this extension skips.";
  }
  if (reason.includes("timeout")) return "Amazon's offer page took too long to load.";
  // These two mean the page answered, so the page script is likely stale.
  if (reason.includes("malformed response") || reason.includes("no response")) {
    return "Amazon's offer page sent back a reply the extension could not use. Reload this page, then press Retry.";
  }
  if (reason.includes("tab-create-failed") || reason.includes("message-error")) {
    return "The extension could not reach Amazon's offer page. Press Retry, or reload this page if it keeps failing.";
  }
  return "The offers page could not be read.";
}

// Render the "offer fetch failed — retry" affordance for an ASIN whose retries
// all exhausted. Clicking Retry removes the ASIN from the processed set and
// re-runs the item through the normal pipeline.
function displayPriceFailure(item, reason, asin, _productType, _currentFormat) {
  const existingDisplay = item.querySelector(".amz-price-checker-display");
  if (existingDisplay) existingDisplay.remove();

  const display = document.createElement("div");
  display.className = "amz-price-checker-display amz-price-checker-failure";
  display.style.cssText = `
    margin: 10px 0;
    padding: 10px;
    background: #FDECEA;
    border: 1px solid #D93025;
    border-radius: 4px;
    font-size: 14px;
  `;

  const reasonLabel = typeof reason === "string" && reason ? reason : "unknown";
  // Static markup only. The ASIN comes from Amazon's page and the reason
  // crosses the message channel, so both go in as text, never as markup.
  display.innerHTML = `
    <div style="font-weight: bold; color: #B71C1C; margin-bottom: 4px;">
      Offer fetch failed — retry
    </div>
    <div class="amz-price-checker-failure-hint" style="font-size: 13px; margin-bottom: 4px;"></div>
    <div class="amz-price-checker-failure-reason" style="font-size: 12px; color: #5F6368; margin-bottom: 6px;"></div>
    <button type="button" class="amz-price-checker-retry" style="
      padding: 4px 10px;
      font-size: 12px;
      border: 1px solid #D93025;
      background: #fff;
      color: #B71C1C;
      cursor: pointer;
      border-radius: 3px;
    ">Retry</button>
  `;

  display.querySelector(".amz-price-checker-failure-hint").textContent = failureHint(reasonLabel);
  display.querySelector(".amz-price-checker-failure-reason").textContent =
    `ASIN ${asin} — reason: ${reasonLabel}`;

  const retryButton = display.querySelector(".amz-price-checker-retry");
  retryButton.addEventListener("click", () => {
    retryButton.disabled = true;
    retryButton.textContent = "Retrying...";
    processedASINs.delete(asin);
    // A failed Rescan leaves the older cache entry in place, and Retry
    // must not answer with it.
    processWishlistItem(item, { fresh: true })
      .catch((error) => {
        console.error(`Retry failed for ${asin}:`, error);
      })
      .finally(() => {
        // processWishlistItem can return without re-rendering (extension
        // context gone), which would leave this button disabled for good.
        if (display.isConnected) {
          retryButton.disabled = false;
          retryButton.textContent = "Retry";
        }
      });
  });

  const priceSection = item.querySelector(".a-row.a-size-small.itemPriceDrop, .a-row.a-size-small");
  if (priceSection) {
    priceSection.parentNode.insertBefore(display, priceSection.nextSibling);
  } else {
    item.appendChild(display);
  }
}

// Detect book items on the wishlist. Non-book items return productType !== 'book'
// so the caller can skip them. Cheapest Read is books-only on amazon.com.
function analyzeWishlistItem(item) {
  const titleEl = item.querySelector('h2 a, h3 a, a[id*="itemName"], .a-link-normal');
  const title = titleEl ? titleEl.textContent.trim() : "";

  const formatText = item.textContent.toLowerCase();
  const lowerTitle = title.toLowerCase();

  // Digital book formats are excluded; those offer pages aren't physical-book offers.
  const isDigitalBook =
    formatText.includes("kindle") ||
    formatText.includes("audible") ||
    formatText.includes("audiobook") ||
    formatText.includes("ebook");

  const hasBookFormat =
    formatText.includes("hardcover") ||
    formatText.includes("hard cover") ||
    formatText.includes("hardback") ||
    formatText.includes("paperback") ||
    formatText.includes("paper back") ||
    formatText.includes("softcover") ||
    formatText.includes("mass market") ||
    lowerTitle.includes("book");

  if (isDigitalBook || !hasBookFormat) {
    return { productType: "other", currentFormat: null, title };
  }

  let currentFormat = null;
  if (
    formatText.includes("hardcover") ||
    formatText.includes("hard cover") ||
    formatText.includes("hardback")
  ) {
    currentFormat = "hardcover";
  } else if (
    formatText.includes("paperback") ||
    formatText.includes("paper back") ||
    formatText.includes("softcover")
  ) {
    currentFormat = "paperback";
  } else if (formatText.includes("mass market")) {
    currentFormat = "mass market";
  }

  return { productType: "book", currentFormat, title };
}

// Function to process a single wishlist item
// `fresh` skips the background's offer cache (Rescan, Retry). Resolves to
// "fetched", "failed" or "skipped" so a scan can report real counts.
async function processWishlistItem(item, { fresh = false } = {}) {
  // Check if extension context is still valid before processing
  if (!isExtensionContextValid()) {
    if (DEBUG_MODE) {
      console.warn("Extension context invalidated - stopping item processing");
    }
    return "skipped";
  }

  const asin = extractASIN(item);
  if (!asin) {
    if (DEBUG_MODE) {
      console.log("No ASIN found for item");
    }
    return "skipped";
  }

  // Skip if already processed
  if (processedASINs.has(asin)) {
    return "skipped";
  }

  processedASINs.add(asin);

  // Analyze the item to understand product type and format
  const analysis = analyzeWishlistItem(item);
  const { productType, currentFormat, title } = analysis;

  if (productType !== "book") {
    if (DEBUG_MODE) {
      console.log(`Skipping non-book item: "${title}" (ASIN: ${asin})`);
    }
    return "skipped";
  }

  if (DEBUG_MODE) {
    console.log(`Processing: "${title}" (ASIN: ${asin}) - Format: ${currentFormat}`);
  }

  // Show loading state
  displayPriceInfo(item, [], true, asin, productType, currentFormat);

  const result = await fetchAllPrices(asin, title, productType, currentFormat, { fresh });

  if (!isExtensionContextValid()) {
    // The loading box has already replaced any Retry button, so leaving it
    // would strand a spinner with nothing to click.
    item.querySelector(".amz-price-checker-display")?.remove();
    showExtensionReloadedMessage();
    return "failed";
  }

  if (result.ok) {
    displayPriceInfo(item, result.prices, false, asin, productType, currentFormat, {
      cachedAt: result.cachedAt,
    });
    if (DEBUG_MODE && result.prices.length > 0) {
      console.log(`Found ${result.prices.length} prices for "${title}":`, result.prices);
    }
    return "fetched";
  }
  displayPriceFailure(item, result.reason, asin, productType, currentFormat);
  return "failed";
}

// Function to process all visible wishlist items. Resolves to null when a
// scan was already running, otherwise to { fetched, failed } row counts.
async function processVisibleItems({ fresh = false } = {}) {
  if (isProcessing) {
    scanRequestedWhileBusy = true;
    return null;
  }

  isProcessing = true;
  const counts = { fetched: 0, failed: 0 };
  // One throw must not leave isProcessing set, or every later Rescan would
  // report a scan that is not running.
  try {
    // The pause spaces out requests to Amazon. It is owed after any batch
    // that sent requests and paid before the next batch, which may belong to
    // a later pass, so a batch of rows that were all skipped never waits.
    let owesDelay = false;
    let pass = 0;
    // A later pass skips rows already in processedASINs, so it only fetches
    // the ones that arrived during the pass before it.
    do {
      scanRequestedWhileBusy = false;
      // Only the first pass is the scan that was asked for. Later passes come
      // from lazy-loaded rows, which a plain scan would have read from cache.
      const passFresh = pass++ === 0 && fresh;
      const items = findWishlistItems();

      if (items.length === 0) {
        if (DEBUG_MODE) {
          console.log("No wishlist items found");
        }
        continue;
      }

      if (DEBUG_MODE) {
        console.log(`Processing ${items.length} wishlist items...`);
      }

      for (let i = 0; i < items.length; i += BATCH_SIZE) {
        if (owesDelay) {
          await new Promise((resolve) => setTimeout(resolve, DELAY_BETWEEN_ITEMS));
        }
        const batch = items.slice(i, i + BATCH_SIZE);
        const outcomes = await Promise.all(
          batch.map((item) => processWishlistItem(item, { fresh: passFresh })),
        );
        for (const outcome of outcomes) {
          if (outcome in counts) counts[outcome]++;
        }
        owesDelay = outcomes.some((outcome) => outcome !== "skipped");
      }
    } while (scanRequestedWhileBusy);

    if (DEBUG_MODE) {
      console.log("Finished processing visible items");
    }
    return counts;
  } finally {
    isProcessing = false;
  }
}

// Function to observe DOM changes for lazy loading
function observeWishlist() {
  const observer = new MutationObserver((mutations) => {
    // Check if new items were added
    const hasNewItems = mutations.some((mutation) => {
      return Array.from(mutation.addedNodes).some((node) => {
        return (
          node.nodeType === 1 &&
          (node.matches?.("[data-itemid]") || node.querySelector?.("[data-itemid]"))
        );
      });
    });

    if (hasNewItems) {
      if (DEBUG_MODE) {
        console.log("New items detected, processing...");
      }
      setTimeout(processVisibleItems, 500);
    }
  });

  // Start observing
  observer.observe(document.body, {
    childList: true,
    subtree: true,
  });

  return observer;
}

// Chrome throttles timers in a hidden tab, so a tab coming back into view
// refreshes at once instead of waiting for the next tick.
function startCacheAgeRefresh() {
  setInterval(() => refreshCacheAges(), 60 * 1000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refreshCacheAges();
  });
}

// Main initialization function
async function init() {
  console.log("Cheapest Read: Active");

  // Add visual indicator that extension is active
  const indicator = document.createElement("div");
  indicator.style.cssText = `
    position: fixed;
    bottom: 20px;
    right: 20px;
    background: #232F3E;
    color: #FFA724;
    padding: 10px 15px;
    border-radius: 20px;
    font-size: 12px;
    z-index: 9999;
    box-shadow: 0 2px 10px rgba(0,0,0,0.2);
  `;
  indicator.textContent = "🔍 Price Checker Active";
  document.body.appendChild(indicator);

  // Fade out indicator after 3 seconds
  setTimeout(() => {
    indicator.style.transition = "opacity 0.5s";
    indicator.style.opacity = "0";
    setTimeout(() => indicator.remove(), 500);
  }, 3000);

  // Before the first scan, which rethrows a row's error: a throw there
  // must not leave every cached label stuck at its draw-time age.
  startCacheAgeRefresh();

  // Process initial items
  await processVisibleItems();

  // Set up observer for lazy loaded items
  observeWishlist();

  // Also process on scroll (backup for lazy loading)
  let scrollTimeout;
  window.addEventListener("scroll", () => {
    clearTimeout(scrollTimeout);
    scrollTimeout = setTimeout(() => {
      processVisibleItems();
    }, 1000);
  });
}

// Listen for messages from popup
chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (request.action === "scanWishlist") {
    if (!isExtensionContextValid()) {
      sendResponse({ success: false, error: "Extension context invalidated" });
      return;
    }

    if (isProcessing) {
      sendResponse({
        success: false,
        error: "A scan is already running. Try again when it finishes.",
      });
      return;
    }
    // Rescan refetches every row, so forget which ones this page already did.
    processedASINs.clear();
    processVisibleItems({ fresh: true })
      .then(({ fetched, failed }) => {
        if (fetched === 0 && failed > 0) {
          sendResponse({
            success: false,
            error: `All ${failed} refetch(es) failed. Each book on the page shows why.`,
          });
          return;
        }
        sendResponse({ success: true, fetched, failed });
      })
      .catch((error) => {
        sendResponse({ success: false, error: error.message });
      });
    return true;
  }
});

// Auto-run on wishlist pages
if (window.location.href.includes("/hz/wishlist/")) {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    // Small delay to ensure page is fully rendered
    setTimeout(init, 1000);
  }
}
