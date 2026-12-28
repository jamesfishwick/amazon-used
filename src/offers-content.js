// Offers page content script - runs on offer listing pages to extract real offers
// Anchors on the AOD offer containers so seller/condition/shipping come from
// stable sub-components (#aod-offer-heading, #aod-offer-soldBy) rather than
// regexing noisy container text.

(() => {
  "use strict";

  const DEBUG_MODE = false;
  // background.js sizes its post-load timer from this. Change both together.
  const OFFERS_WAIT_MS = 20000;
  // Amazon can print "no other sellers" beside a pinned offer that renders a
  // moment later, so the message alone waits this long for an offer to show.
  const NO_SELLERS_GRACE_MS = 2000;

  // Books-only filter: exclude digital formats detectable from container text.
  function isDigitalContext(text) {
    const lower = (text || "").toLowerCase();
    return (
      lower.includes("kindle") ||
      lower.includes("ebook") ||
      lower.includes("audiobook") ||
      lower.includes("audible")
    );
  }

  async function waitForOffersToLoad() {
    if (DEBUG_MODE) {
      console.log("OFFERS CONTENT SCRIPT: waiting for offers to render");
    }

    return new Promise((resolve) => {
      const start = Date.now();
      let noSellersSince = null;

      const checkDiv = () => {
        // Real Amazon product page wraps the list in #all-offers-display.
        // The raw aodAjaxMain endpoint exposes #aod-offer-list directly.
        const div =
          document.getElementById("all-offers-display") ||
          document.getElementById("aod-container") ||
          document.getElementById("aod-offer-list")?.parentElement ||
          null;

        if (!div) {
          // A CAPTCHA can replace the page after load. Stop at once instead of
          // spending the whole wait, so it never loses the background timer.
          if (detectRobotCheck()) {
            resolve({ noSellers: false, div: null, robotCheck: true });
            return;
          }
          if (Date.now() - start > OFFERS_WAIT_MS) {
            if (DEBUG_MODE) console.log("timeout waiting for offers root");
            resolve({ noSellers: false, div: null, timeout: true });
            return;
          }
          setTimeout(checkDiv, 500);
          return;
        }

        const contentLength = div.innerHTML.length;
        const noSellers = div.textContent
          .toLowerCase()
          .includes("currently, there are no other sellers");

        // Ready once a real offer root is present. `#aod-offer-list` and the
        // per-offer sub-parts share the id prefix, so an empty list in a large
        // panel shell would otherwise count as ready and be read too early.
        if (countOfferCandidates(div) > 0 && contentLength > 2000) {
          resolve({ noSellers, div });
          return;
        }

        if (noSellers) {
          if (noSellersSince === null) noSellersSince = Date.now();
          if (Date.now() - noSellersSince >= NO_SELLERS_GRACE_MS) {
            resolve({ noSellers: true, div });
            return;
          }
        }

        // A message still inside its grace period at the deadline is
        // unconfirmed, so it fails (and retries) instead of reporting zero.
        if (Date.now() - start > OFFERS_WAIT_MS) {
          resolve({ noSellers: false, div, timeout: true });
          return;
        }
        setTimeout(checkDiv, 500);
      };

      checkDiv();
    });
  }

  // Sub-component IDs that share the "aod-offer-" prefix but are NOT offer roots.
  const SUBCOMPONENT_ID =
    /^aod-(pinned-)?offer-(heading|soldBy|shipsFrom|price|seller-rating|added-to-cart|updated-cart|not-added-to-cart|view-cart|promotion|qty-|upsell|list|main-content-show-more|main-content-show-less|additional-content|show-more-link|show-less-link)/;

  // Outermost offer roots, before any price filter. Comparing this count with
  // the parsed containers tells "an offer we can't read" from "no offer".
  function countOfferCandidates(root) {
    const els = [
      ...root.querySelectorAll('[id="aod-offer"], [id="aod-pinned-offer"], [id^="aod-offer-"]'),
    ].filter((el) => !SUBCOMPONENT_ID.test(el.id));
    return els.filter((el) => !els.some((other) => other !== el && other.contains(el))).length;
  }

  function getOfferContainers(root) {
    const candidates = root.querySelectorAll(
      '[id="aod-offer"], [id="aod-pinned-offer"], [id^="aod-offer-"]',
    );
    const containers = [];
    for (const el of candidates) {
      if (SUBCOMPONENT_ID.test(el.id)) continue;
      if (!el.querySelector(".a-price")) continue;
      // Don't accept a container that already has one of its ancestors/descendants in the list.
      let overlaps = false;
      for (const existing of containers) {
        if (existing.contains(el) || el.contains(existing)) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) containers.push(el);
    }
    return containers;
  }

  function parsePrice(container) {
    const priceEl = container.querySelector('span.a-price span[aria-hidden="true"]');
    const raw = priceEl ? priceEl.textContent : "";
    let match = raw.match(/\$\s*([\d,]+\.?\d*)/);
    if (!match) {
      const off = container.querySelector("span.a-price .a-offscreen");
      if (off) match = (off.textContent || "").match(/\$\s*([\d,]+\.?\d*)/);
    }
    if (!match) return null;
    const price = parseFloat(match[1].replace(/,/g, ""));
    return Number.isFinite(price) ? price : null;
  }

  function parseShipping(container) {
    const text = container.innerText || "";
    if (/free\s+(shipping|delivery)/i.test(text)) return 0;
    // "$3.99 shipping" or "$3.99 delivery"
    const m = text.match(/\$\s*([\d,]+\.?\d{1,2})\s+(?:shipping|delivery)/i);
    if (m) return parseFloat(m[1].replace(/,/g, ""));
    // "+ $3.99 delivery" (AOD left column)
    const m2 = text.match(/\+\s*\$\s*([\d,]+\.?\d{1,2})\s+(?:shipping|delivery)/i);
    if (m2) return parseFloat(m2[1].replace(/,/g, ""));
    return null; // unknown
  }

  function normalizeCondition(raw) {
    const cleaned = (raw || "").replace(/\s+/g, " ").trim();
    if (!cleaned) return null;
    const lower = cleaned.toLowerCase();
    if (lower === "new" || lower.startsWith("new ")) return "New";
    if (lower.includes("used")) {
      if (lower.includes("like new")) return "Used - Like New";
      if (lower.includes("very good")) return "Used - Very Good";
      if (lower.includes("good")) return "Used - Good";
      if (lower.includes("acceptable")) return "Used - Acceptable";
      return "Used";
    }
    if (lower.includes("refurbished")) return "Refurbished";
    if (lower.includes("collectible")) return "Collectible";
    return cleaned;
  }

  function parseCondition(container) {
    const heading = container.querySelector('[id="aod-offer-heading"], [id^="aod-offer-heading-"]');
    if (!heading) return null;
    // innerText strips inline <style>/<script>. Fall back to textContent for
    // headless contexts (jsdom-style) where innerText returns empty.
    const raw = heading.innerText?.trim() ? heading.innerText : heading.textContent;
    return normalizeCondition(raw);
  }

  function parseSeller(container) {
    const sold = container.querySelector('[id="aod-offer-soldBy"], [id^="aod-offer-soldBy-"]');
    if (sold) {
      // Real Amazon renders the seller name as
      //   <span aria-label="SellerName. Opens a new page">SellerName</span>
      // The aria-label strips away rating/disclosure text that creeps into innerText.
      const labeled = sold.querySelector("[aria-label]");
      if (labeled) {
        const al = (labeled.getAttribute("aria-label") || "").trim();
        const m = al.match(/^(.+?)\.\s*Opens a new page/i);
        const name = m ? m[1].trim() : al;
        if (name) return name;
      }
      // Fixture/legacy: anchor text or full seller block.
      const link = sold.querySelector("a");
      if (link?.textContent?.trim()) {
        return link.textContent.trim();
      }
      const text = (sold.innerText || sold.textContent || "").replace(/\s+/g, " ").trim();
      if (text) {
        return (
          text
            .replace(/^Sold by\s*/i, "")
            .replace(/^Ships from and sold by\s*/i, "")
            .replace(/\s*Seller rating.*$/i, "")
            .trim() || null
        );
      }
    }

    // Fallback: parse "Ships from and sold by X" from container innerText.
    const full = container.innerText || "";
    const m = full.match(/Ships from and sold by\s+([^\n]+)/i);
    if (m) return m[1].replace(/\s*Seller rating.*$/i, "").trim();
    const m2 = full.match(/(?:^|\n)\s*Sold by\s*\n\s*([^\n]+)/i);
    if (m2) return m2[1].replace(/\s*Seller rating.*$/i, "").trim();
    return null;
  }

  function extractOfferFrom(container) {
    const text = container.innerText || container.textContent || "";
    if (isDigitalContext(text)) return null;

    const price = parsePrice(container);
    if (price === null || price <= 0) return null;

    const normalized = parseCondition(container) || "Unknown";
    const seller = parseSeller(container) || "Unknown";
    const shippingCost = parseShipping(container);
    // With shipping unknown this is only the item price, a lower bound.
    // byTotalPrice ranks such offers after every offer whose total is known.
    const totalPrice = price + (shippingCost === null ? 0 : shippingCost);
    // normalizeCondition returns fused labels like "Used - Very Good" for
    // sub-graded used offers, and bare category names ("New", "Refurbished",
    // "Collectible", "Used", "Unknown") otherwise. Split into a category
    // `type` and optional sub-grade `condition` so the renderer (content.js)
    // can format as `(Used - Very Good)` / `(New)` without doubling prefixes.
    const dashIdx = normalized.indexOf(" - ");
    const type = dashIdx > 0 ? normalized.slice(0, dashIdx) : normalized;
    const condition = dashIdx > 0 ? normalized.slice(dashIdx + 3) : "";

    return {
      price,
      shippingCost,
      totalPrice,
      condition,
      seller,
      type,
    };
  }

  // An offer with unreadable shipping could cost anything once shipping is
  // added, so it never outranks an offer whose total is known.
  function byTotalPrice(a, b) {
    const aUnknown = !Number.isFinite(a.shippingCost);
    const bUnknown = !Number.isFinite(b.shippingCost);
    if (aUnknown !== bUnknown) return aUnknown ? 1 : -1;
    return a.totalPrice - b.totalPrice;
  }

  function dedupeOffers(offers) {
    const seen = new Map();
    for (const offer of offers) {
      const key = [
        offer.price.toFixed(2),
        offer.shippingCost === null ? "null" : offer.shippingCost.toFixed(2),
        offer.seller,
        offer.type,
        offer.condition,
      ].join("|");
      if (!seen.has(key)) seen.set(key, offer);
    }
    return Array.from(seen.values());
  }

  // `stats`, when given, records why containers yielded no offer, so the
  // caller can tell a panel of only digital editions from unreadable markup.
  function parseOffersFromDiv(root, stats = {}) {
    stats.candidates = 0;
    stats.containers = 0;
    stats.digital = 0;
    if (!root) return [];

    stats.candidates = countOfferCandidates(root);
    const containers = getOfferContainers(root);
    stats.containers = containers.length;
    if (DEBUG_MODE) {
      console.log(`Parsing ${containers.length} offer containers`);
    }

    const raw = [];
    for (const container of containers) {
      const offer = extractOfferFrom(container);
      if (offer) raw.push(offer);
      else if (isDigitalContext(container.innerText || container.textContent)) stats.digital++;
    }

    const unique = dedupeOffers(raw);
    unique.sort(byTotalPrice);

    if (DEBUG_MODE) {
      console.log(`Dedup: ${raw.length} raw -> ${unique.length} unique offers`);
      if (unique.length > 0) {
        const best = unique[0];
        console.log(
          `Lowest total: $${best.totalPrice.toFixed(2)} (${best.condition}, ${best.seller})`,
        );
      }
    }

    return unique;
  }

  // Amazon serves a CAPTCHA page (HTTP 200, not 429) when it rate-limits a
  // scrape-like fetch. This matches two known CAPTCHA signatures. Any other
  // page that hides the offers root still fails, as offers-root-missing.
  function detectRobotCheck() {
    const bodyText = document.body?.innerText || "";
    if (bodyText.includes("Enter the characters you see below")) return true;
    if (document.querySelector('form[action*="validateCaptcha"]')) return true;
    return false;
  }

  // Zero offers is a success only on Amazon's own "no other sellers" page with
  // no offer element beside it. Every other empty outcome fails with a reason,
  // because an empty success renders as "no offers" with no error.
  async function extractOffers() {
    try {
      if (detectRobotCheck()) {
        if (DEBUG_MODE) console.log("ROBOT CHECK page detected");
        return { success: false, reason: "robot-check" };
      }
      const result = await waitForOffersToLoad();
      if (!result.div) {
        const reason =
          result.robotCheck || detectRobotCheck() ? "robot-check" : "offers-root-missing";
        if (DEBUG_MODE) console.log(`NO OFFERS ROOT: ${reason}`);
        return { success: false, reason };
      }
      // "No *other* sellers" can sit beside a pinned offer, so parse either way.
      const stats = {};
      const offers = parseOffersFromDiv(result.div, stats);
      if (offers.length === 0) {
        if (result.noSellers && stats.candidates === 0) return { success: true, offers: [] };
        // The digital test reads the whole offer, seller notes included, so
        // an all-digital panel is reported rather than shown as a real zero.
        // It goes first because a small panel also times out, and a timeout
        // is retried while a digital-only panel never changes.
        let reason = "offers-unparsed";
        if (
          stats.candidates > 0 &&
          stats.containers === stats.candidates &&
          stats.digital === stats.containers
        ) {
          reason = "offers-all-digital";
        } else if (result.timeout) reason = "offers-empty-after-timeout";
        if (DEBUG_MODE) console.log(`EMPTY PARSE: ${reason}`);
        return { success: false, reason };
      }
      return { success: true, offers };
    } catch (error) {
      return { success: false, reason: `threw: ${error.message}` };
    }
  }

  chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
    if (request.action === "extractOffers") {
      extractOffers()
        .then((result) => {
          try {
            sendResponse(result);
          } catch (e) {
            console.warn(`Could not send response: ${e.message}`);
          }
        })
        .catch((error) => {
          try {
            sendResponse({ success: false, reason: `threw: ${error.message}` });
          } catch (e) {
            console.warn(`Could not send error response: ${e.message}`);
          }
        });
      return true;
    }
  });

  if (DEBUG_MODE) {
    console.log("OFFERS CONTENT SCRIPT: ready");
  }
})();
