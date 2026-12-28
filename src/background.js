// Background script for Cheapest Read
// Tab-based offer fetch wrapped in an exponential-backoff retry loop.
// Retry policy lives in offer-retry.js (see FIS-108).

importScripts("offer-retry.js");

const DEBUG_MODE = true;
const TAB_LOAD_TIMEOUT_MS = 30000;
const POST_LOAD_SETTLE_MS = 3000;
// Must exceed offers-content.js OFFERS_WAIT_MS (20s), so the page reports
// its own reason (robot-check, offers-root-missing, ...) before we give up.
const EXTRACT_TIMEOUT_MS = POST_LOAD_SETTLE_MS + 20000 + 5000;
// A CAPTCHA does not clear within the backoff window, and unreadable or
// digital-only offers are the same on every attempt, so retrying only adds load.
const NON_RETRYABLE_EXTRACT_REASONS = new Set([
  "robot-check",
  "offers-unparsed",
  "offers-all-digital",
]);
// Used-book offers move during the day, so a result older than this is
// refetched. Every fetch avoided is one less hidden tab Amazon can answer
// with a CAPTCHA. CACHE_AGE_LIMIT_MS in content.js copies this value for the
// row labels, so change both together.
const OFFER_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
// Bump the version when the offer shape or order changes. Startup prune drops
// every entry under an older prefix, so old entries are never served.
// v2: offers with unknown shipping sort after every known total.
const OFFER_CACHE_VERSION = 2;
const OFFER_CACHE_PREFIX = `offers:v${OFFER_CACHE_VERSION}:`;
const OFFER_CACHE_ANY_VERSION = "offers:";

function _extractPrice(priceText) {
  if (!priceText) return null;
  const match = priceText.match(/\$?(\d+\.?\d*)/);
  return match ? parseFloat(match[1]) : null;
}

// Single attempt at fetching offers for an ASIN. Returns
//   { ok: true, value: offers[] } on success, or
//   { ok: false, reason, retryable? } when the tab layer reports a failure.
// Never throws — all failure surfaces are normalized to { ok: false, reason }.
function fetchOffersOnce(asin, productType, currentFormat) {
  const offersUrl = `https://www.amazon.com/dp/${asin}/ref=olp-opf-redir?aod=1&ie=UTF8&condition=ALL`;

  return new Promise((resolve) => {
    let settled = false;
    let tabId = null;
    let timeoutId = null;
    let onUpdated = null;

    const cleanup = () => {
      if (timeoutId) clearTimeout(timeoutId);
      if (onUpdated) chrome.tabs.onUpdated.removeListener(onUpdated);
      if (tabId !== null) chrome.tabs.remove(tabId).catch(() => {});
    };

    const done = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    chrome.tabs
      .create({ url: offersUrl, active: false })
      .then((tab) => {
        tabId = tab.id;
        if (DEBUG_MODE) console.log(`TAB CREATED: ${tab.id} for ${asin}`);

        // Two budgets: one for the page to load, then a fresh one for the
        // content script's own wait, so a slow load cannot eat into it.
        timeoutId = setTimeout(() => {
          done({ ok: false, reason: "timeout: page load" });
        }, TAB_LOAD_TIMEOUT_MS);

        onUpdated = (updatedTabId, changeInfo) => {
          if (updatedTabId !== tab.id) return;
          if (changeInfo.status !== "complete") return;

          // Ask once per attempt, even if the page fires complete again.
          chrome.tabs.onUpdated.removeListener(onUpdated);
          onUpdated = null;
          clearTimeout(timeoutId);
          timeoutId = setTimeout(() => {
            done({ ok: false, reason: "timeout: extract" });
          }, EXTRACT_TIMEOUT_MS);

          // Give scripts a moment to run before we ask for offers.
          setTimeout(() => {
            chrome.tabs
              .sendMessage(tab.id, {
                action: "extractOffers",
                productType,
                currentFormat,
              })
              .then((response) => {
                if (!response) {
                  done({ ok: false, reason: "message-error: no response" });
                  return;
                }
                if (response.success === false) {
                  const reasonDetail = response.reason || response.error || "unknown";
                  done({
                    ok: false,
                    reason: `extract-failed: ${reasonDetail}`,
                    retryable: !NON_RETRYABLE_EXTRACT_REASONS.has(reasonDetail),
                  });
                  return;
                }
                if (!Array.isArray(response.offers)) {
                  done({ ok: false, reason: "message-error: malformed response" });
                  return;
                }
                done({ ok: true, value: response.offers });
              })
              .catch((error) => {
                const msg = error?.message ? error.message : String(error);
                done({ ok: false, reason: `message-error: ${msg}` });
              });
          }, POST_LOAD_SETTLE_MS);
        };

        chrome.tabs.onUpdated.addListener(onUpdated);
      })
      .catch((error) => {
        const msg = error?.message ? error.message : String(error);
        done({ ok: false, reason: `tab-create-failed: ${msg}` });
      });
  });
}

function offerCacheKey(asin) {
  return `${OFFER_CACHE_PREFIX}${asin}`;
}

function isFreshEntry(entry, now) {
  if (!entry || !Array.isArray(entry.offers) || typeof entry.fetchedAt !== "number") return false;
  const age = now - entry.fetchedAt;
  // A negative age means the clock moved back, so the entry can't be dated.
  return age >= 0 && age < OFFER_CACHE_TTL_MS;
}

// A storage error is a cache miss, never a failed fetch.
async function readCachedEntry(key) {
  try {
    const { [key]: entry } = await chrome.storage.local.get(key);
    if (entry === undefined) return null;
    if (isFreshEntry(entry, Date.now())) return entry;
    await chrome.storage.local.remove(key);
  } catch (error) {
    console.warn(`BACKGROUND: offer cache read failed for ${key}: ${error.message}`);
  }
  return null;
}

async function writeCachedOffers(key, offers) {
  try {
    await chrome.storage.local.set({ [key]: { offers, fetchedAt: Date.now() } });
  } catch (error) {
    console.warn(`BACKGROUND: offer cache write failed for ${key}: ${error.message}`);
  }
}

// Reads drop an expired entry only for the book being fetched, so books that
// left the wishlist are swept here, each time the service worker starts.
async function pruneOfferCache() {
  try {
    const all = await chrome.storage.local.get(null);
    const now = Date.now();
    const stale = Object.keys(all).filter(
      (key) =>
        key.startsWith(OFFER_CACHE_ANY_VERSION) &&
        (!key.startsWith(OFFER_CACHE_PREFIX) || !isFreshEntry(all[key], now)),
    );
    if (stale.length > 0) await chrome.storage.local.remove(stale);
  } catch (error) {
    console.warn(`BACKGROUND: offer cache prune failed: ${error.message}`);
  }
}

pruneOfferCache();

// Retry-wrapped offer fetch. Returns a structured result so callers can
// render a failure affordance instead of silently dropping the ASIN.
// A successful result is cached for OFFER_CACHE_TTL_MS. `fresh` skips the
// read so Rescan always reaches Amazon, and still writes the new result.
async function fetchAllPrices(
  asin,
  productType = "unknown",
  currentFormat = null,
  { fresh = false } = {},
) {
  const cacheKey = offerCacheKey(asin);
  if (!fresh) {
    const cached = await readCachedEntry(cacheKey);
    if (cached) {
      if (DEBUG_MODE) console.log(`CACHED OFFERS for ${asin}: ${cached.offers.length} offers`);
      return {
        ok: true,
        value: cached.offers,
        attempts: 0,
        cached: true,
        fetchedAt: cached.fetchedAt,
      };
    }
  }

  if (DEBUG_MODE) {
    console.log(
      `\nANALYZING: "${asin}" (${productType}${currentFormat ? ` - ${currentFormat}` : ""})`,
    );
  }

  const result = await self.OfferRetry.retryWithBackoff(
    () => fetchOffersOnce(asin, productType, currentFormat),
    { asin, debug: DEBUG_MODE },
  );
  if (result.ok) await writeCachedOffers(cacheKey, result.value);

  if (DEBUG_MODE) {
    if (result.ok) {
      console.log(
        `OFFERS for ${asin}: ${result.value.length} offers (attempts=${result.attempts})`,
      );
    } else {
      console.log(`FETCH FAILED for ${asin} after ${result.attempts} attempts: ${result.reason}`);
    }
  }

  return result;
}

chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (request.action === "fetchPrices") {
    fetchAllPrices(request.asin, request.productType, request.currentFormat, {
      fresh: request.fresh === true,
    })
      .then((result) => {
        try {
          if (result.ok) {
            sendResponse({
              success: true,
              prices: result.value,
              attempts: result.attempts,
              cached: result.cached === true,
              // The content script shows a cached row's age from this.
              ...(result.cached === true && { fetchedAt: result.fetchedAt }),
            });
          } else {
            sendResponse({ success: false, reason: result.reason, attempts: result.attempts });
          }
        } catch (e) {
          console.warn(`BACKGROUND: sendResponse failed: ${e.message}`);
        }
      })
      .catch((error) => {
        console.error(`BACKGROUND: unexpected error for ${request.asin}:`, error);
        try {
          sendResponse({ success: false, reason: `threw: ${error.message}`, attempts: 0 });
        } catch (e) {
          console.warn(`BACKGROUND: sendResponse failed: ${e.message}`);
        }
      });
    return true;
  }

  if (request.action === "updateProgress") {
    chrome.runtime.sendMessage(request);
    return true;
  }
});
