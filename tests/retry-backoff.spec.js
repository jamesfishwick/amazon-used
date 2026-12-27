#!/usr/bin/env node
// Headless coverage for FIS-108 — retry + exponential backoff on offer-page
// failures. Two tiers share this file:
//
//   1. Unit tier: src/offer-retry.js in Node. Pins the backoff schedule, the
//      retry-on-failure contract, and the log-on-failure-only rule.
//   2. Integration tier: offer-retry.js + offers-content.js in a Playwright
//      page. Stubs the first extract attempt to fail, runs the real fixture
//      on the second, and asserts the ASIN still reaches the sorted results.
//   3. Extract-failure tier: offers-content.js against pages with no offers
//      root (CAPTCHA, sign-in, late CAPTCHA), on a fake clock so the 20s
//      wait passes instantly. None of them may report success.
//   4. Background tier: the real src/background.js in a Node vm with a fake
//      chrome.tabs, one case per failure the tab layer can see.
//   5. Content tier: src/content.js on the wishlist fixture. An exhausted
//      fetch renders the failure box, and Retry re-runs the item.
//
// Exits 0 on pass, 1 on any assertion or runtime failure.

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { chromium } = require("playwright");

const OfferRetry = require("../src/offer-retry.js");

const ROOT = path.resolve(__dirname, "..");
const FIXTURES = path.join(__dirname, "fixtures");

function staticServer() {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url || "/").split("?")[0]);
    const filePath = path.join(FIXTURES, rel.replace(/^\/+/, ""));
    if (!filePath.startsWith(FIXTURES)) {
      res.writeHead(403).end();
      return;
    }
    fs.readFile(filePath, (err, buf) => {
      if (err) {
        res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(buf);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function makeReporter() {
  const failures = [];
  return {
    expect(label, cond, detail) {
      if (cond) {
        console.log(`  PASS  ${label}`);
      } else {
        console.log(`  FAIL  ${label}${detail ? ` (${detail})` : ""}`);
        failures.push(label);
      }
    },
    failures,
  };
}

async function runUnitTier(reporter) {
  console.log("Unit tier: offer-retry.js");

  reporter.expect("backoff(1) === 500ms", OfferRetry.computeBackoffMs(1) === 500);
  reporter.expect("backoff(2) === 1000ms", OfferRetry.computeBackoffMs(2) === 1000);
  reporter.expect("backoff(3) === 2000ms", OfferRetry.computeBackoffMs(3) === 2000);
  reporter.expect("backoff(4) === 4000ms (cap)", OfferRetry.computeBackoffMs(4) === 4000);
  reporter.expect("backoff(10) stays at 4000ms", OfferRetry.computeBackoffMs(10) === 4000);

  // Fail once, then succeed.
  {
    const sleeps = [];
    const logs = [];
    let attemptCount = 0;
    const attemptFn = async () => {
      attemptCount++;
      if (attemptCount === 1) return { ok: false, reason: "simulated-timeout" };
      return { ok: true, value: ["cheapest"] };
    };
    const result = await OfferRetry.retryWithBackoff(attemptFn, {
      asin: "B0TEST0001",
      debug: true,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      log: (line) => logs.push(line),
    });

    reporter.expect(
      "succeeds on 2nd attempt with attempts === 2",
      result.ok === true && result.attempts === 2 && result.value[0] === "cheapest",
      JSON.stringify(result),
    );
    reporter.expect(
      "one sleep of 500ms between attempts",
      sleeps.length === 1 && sleeps[0] === 500,
      JSON.stringify(sleeps),
    );
    reporter.expect(
      "log fires only for failed attempt (count === 1)",
      logs.length === 1,
      `got ${logs.length}: ${JSON.stringify(logs)}`,
    );
    reporter.expect(
      "log matches AC4 format: retry attempt 1/3 for <asin> — <reason>",
      logs.length === 1 &&
        /\[.+\] retry attempt 1\/3 for B0TEST0001 — simulated-timeout/.test(logs[0]),
      logs[0],
    );
  }

  // Always fails → exhaust.
  {
    const sleeps = [];
    const logs = [];
    const result = await OfferRetry.retryWithBackoff(
      async () => ({ ok: false, reason: "always-fails" }),
      {
        asin: "B0TEST0002",
        debug: true,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
        log: (line) => logs.push(line),
      },
    );

    reporter.expect(
      "exhausts to { ok:false, attempts:3, reason:'always-fails' }",
      result.ok === false && result.attempts === 3 && result.reason === "always-fails",
      JSON.stringify(result),
    );
    reporter.expect(
      "two sleeps total: 500ms then 1000ms",
      sleeps.length === 2 && sleeps[0] === 500 && sleeps[1] === 1000,
      JSON.stringify(sleeps),
    );
    reporter.expect("log fires once per failed attempt (3 total)", logs.length === 3);
  }

  // Debug off → no logs.
  {
    const logs = [];
    await OfferRetry.retryWithBackoff(async () => ({ ok: false, reason: "x" }), {
      asin: "B0TEST0003",
      debug: false,
      sleep: async () => {},
      log: (line) => logs.push(line),
    });
    reporter.expect("debug: false suppresses logs", logs.length === 0, `got ${logs.length}`);
  }

  // Thrown error → normalized to a retryable failure.
  {
    const result = await OfferRetry.retryWithBackoff(
      async () => {
        throw new Error("boom");
      },
      { asin: "B0TEST0004", debug: false, sleep: async () => {} },
    );
    reporter.expect(
      "thrown error surfaces as reason 'threw: boom'",
      result.ok === false && result.reason === "threw: boom" && result.attempts === 3,
      JSON.stringify(result),
    );
  }

  // retryable: false → stop after the first attempt, no backoff sleep.
  {
    const sleeps = [];
    let attemptCount = 0;
    const result = await OfferRetry.retryWithBackoff(
      async () => {
        attemptCount++;
        return { ok: false, reason: "extract-failed: robot-check", retryable: false };
      },
      {
        asin: "B0TEST0005",
        debug: false,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      },
    );
    reporter.expect(
      "retryable:false stops at attempt 1 with no sleep",
      result.ok === false &&
        result.attempts === 1 &&
        attemptCount === 1 &&
        sleeps.length === 0 &&
        result.reason === "extract-failed: robot-check",
      JSON.stringify({ result, attemptCount, sleeps }),
    );
  }
}

async function runIntegrationTier(reporter) {
  console.log("Integration tier: offer-retry + offers-content end-to-end");

  const { server, port } = await staticServer();
  const base = `http://127.0.0.1:${port}`;
  const targetAsin = "0374157359";

  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    await page.addInitScript(() => {
      window.__offersListener = null;
      window.chrome = {
        runtime: {
          id: "test-harness",
          onMessage: {
            addListener: (cb) => {
              window.__offersListener = cb;
            },
          },
        },
      };
    });
    await page.goto(`${base}/offers-${targetAsin}.html`, { waitUntil: "domcontentloaded" });
    await page.addScriptTag({ path: path.join(ROOT, "src", "offers-content.js") });
    await page.addScriptTag({ path: path.join(ROOT, "src", "offer-retry.js") });

    const retryFixtureLoaded = await page.evaluate(
      () => typeof window.OfferRetry?.retryWithBackoff === "function",
    );
    reporter.expect("OfferRetry global published by offer-retry.js", retryFixtureLoaded);

    const outcome = await page.evaluate(async (asin) => {
      const captured = [];
      let attemptCount = 0;
      const attemptFn = () =>
        new Promise((resolve) => {
          attemptCount++;
          if (attemptCount === 1) {
            // First attempt: simulate a transient tab-layer failure. The retry
            // loop should log and retry after a (stubbed) 500ms backoff.
            resolve({ ok: false, reason: "simulated" });
            return;
          }
          // Second attempt: real extractOffers flow against the fixture.
          window.__offersListener(
            { action: "extractOffers", productType: "book", currentFormat: null },
            null,
            (response) => {
              if (response?.success) {
                resolve({ ok: true, value: response.offers || [] });
              } else {
                resolve({ ok: false, reason: response?.reason || "unknown" });
              }
            },
          );
        });

      const result = await window.OfferRetry.retryWithBackoff(attemptFn, {
        asin,
        debug: true,
        sleep: async () => {},
        log: (line) => captured.push(line),
      });
      return { result, captured, attemptCount };
    }, targetAsin);

    reporter.expect(
      "integration retry result.ok === true",
      outcome.result.ok === true,
      JSON.stringify(outcome.result),
    );
    reporter.expect(
      "integration attempts === 2 (one retry)",
      outcome.result.attempts === 2 && outcome.attemptCount === 2,
      `result.attempts=${outcome.result.attempts} attemptCount=${outcome.attemptCount}`,
    );

    const offers = outcome.result.value || [];
    reporter.expect("integration offers count >= 1", offers.length >= 1, `got ${offers.length}`);
    reporter.expect(
      "integration offers sorted ascending by totalPrice",
      offers.every((o, i) => i === 0 || offers[i - 1].totalPrice <= o.totalPrice),
    );

    const cheapest = offers[0];
    reporter.expect(
      "integration cheapest price === $6.46 (matches happy-path)",
      !!cheapest && Math.abs(cheapest.price - 6.46) < 0.01,
      cheapest && `got $${cheapest.price}`,
    );
    reporter.expect(
      "captured log contains AC4-formatted retry line with simulated reason",
      outcome.captured.some((line) =>
        /\[.+\] retry attempt 1\/3 for 0374157359 — simulated/.test(line),
      ),
      JSON.stringify(outcome.captured),
    );
    reporter.expect(
      "only the failing attempt is logged (no log on success)",
      outcome.captured.length === 1,
      `got ${outcome.captured.length}`,
    );
  } finally {
    await browser.close();
    server.close();
  }
}

// Run offers-content.js's extractOffers on one fixture. The page clock is
// faked, so the 20s offers-root wait is crossed with runFor, not waited out.
// A small stepMs bounds how much page time the result was allowed to take.
async function extractOn(ctx, base, fixture, { stepMs = 21000, steps = 5 } = {}) {
  const page = await ctx.newPage();
  try {
    await page.clock.install();
    await page.addInitScript(() => {
      window.chrome = {
        runtime: {
          id: "test-harness",
          onMessage: {
            addListener: (cb) => {
              window.__offersListener = cb;
            },
          },
        },
      };
    });
    await page.goto(`${base}/${fixture}`, { waitUntil: "domcontentloaded" });
    await page.addScriptTag({ path: path.join(ROOT, "src", "offers-content.js") });
    await page.evaluate(() => {
      window.__extractResult = null;
      window.__offersListener({ action: "extractOffers" }, null, (response) => {
        window.__extractResult = response;
      });
    });
    for (let i = 0; i < steps; i++) {
      const result = await page.evaluate(() => window.__extractResult);
      if (result) return result;
      await page.clock.runFor(stepMs);
    }
    return null;
  } finally {
    await page.close();
  }
}

async function runExtractFailureTier(reporter) {
  console.log("Extract-failure tier: no offers root never reports success");

  const { server, port } = await staticServer();
  const base = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext();

    const captcha = await extractOn(ctx, base, "robot-check.html");
    reporter.expect(
      "CAPTCHA page -> { success:false, reason:'robot-check' }",
      captcha?.success === false && captcha.reason === "robot-check",
      JSON.stringify(captcha),
    );

    const noRoot = await extractOn(ctx, base, "offers-no-root.html");
    reporter.expect(
      "page with no offers root -> { success:false, reason:'offers-root-missing' }",
      noRoot?.success === false && noRoot.reason === "offers-root-missing",
      JSON.stringify(noRoot),
    );

    const empty = await extractOn(ctx, base, "offers-empty-root.html");
    reporter.expect(
      "offers root with no offers by the timeout -> reason 'offers-empty-after-timeout'",
      empty?.success === false && empty.reason === "offers-empty-after-timeout",
      JSON.stringify(empty),
    );

    // Injected at 5s. Eight 1s steps end well before the 20s wait would.
    const late = await extractOn(ctx, base, "offers-captcha-late.html", {
      stepMs: 1000,
      steps: 8,
    });
    reporter.expect(
      "CAPTCHA injected after load -> 'robot-check' without waiting out the 20s",
      late?.success === false && late.reason === "robot-check",
      JSON.stringify(late),
    );

    const unparsed = await extractOn(ctx, base, "offers-unparsed.html");
    reporter.expect(
      "offer containers whose prices don't parse -> reason 'offers-unparsed'",
      unparsed?.success === false && unparsed.reason === "offers-unparsed",
      JSON.stringify(unparsed),
    );

    const noSellers = await extractOn(ctx, base, "offers-no-sellers.html");
    reporter.expect(
      "Amazon's 'no other sellers' page -> { success:true, offers:[] }",
      noSellers?.success === true &&
        Array.isArray(noSellers.offers) &&
        noSellers.offers.length === 0,
      JSON.stringify(noSellers),
    );

    const pinned = await extractOn(ctx, base, "offers-no-sellers-pinned.html");
    reporter.expect(
      "'no other sellers' beside a pinned offer -> the pinned offer is returned",
      pinned?.success === true && pinned.offers.length === 1 && pinned.offers[0].price === 19.99,
      JSON.stringify(pinned),
    );

    const digital = await extractOn(ctx, base, "offers-all-digital.html");
    reporter.expect(
      "panel of only digital editions -> reason 'offers-all-digital', not a silent zero",
      digital?.success === false && digital.reason === "offers-all-digital",
      JSON.stringify(digital),
    );

    const digitalSmall = await extractOn(ctx, base, "offers-all-digital-small.html");
    reporter.expect(
      "small digital-only panel that times out -> still 'offers-all-digital'",
      digitalSmall?.success === false && digitalSmall.reason === "offers-all-digital",
      JSON.stringify(digitalSmall),
    );

    // The message alone waits out the grace period, so 500ms steps let the
    // pinned offer land at 1.6s, after a 1s grace would have ended.
    const latePinned = await extractOn(ctx, base, "offers-no-sellers-pinned-late.html", {
      stepMs: 500,
      steps: 10,
    });
    reporter.expect(
      "pinned offer rendering after the 'no other sellers' text -> still returned",
      latePinned?.success === true &&
        latePinned.offers.length === 1 &&
        latePinned.offers[0].price === 19.99,
      JSON.stringify(latePinned),
    );

    const noSellersFast = await extractOn(ctx, base, "offers-no-sellers.html", {
      stepMs: 500,
      steps: 7,
    });
    reporter.expect(
      "'no other sellers' alone -> empty success once the 2s grace ends, well before the timeout",
      noSellersFast?.success === true && noSellersFast.offers.length === 0,
      JSON.stringify(noSellersFast),
    );

    const noSellersLate = await extractOn(ctx, base, "offers-no-sellers-late.html", {
      stepMs: 1000,
      steps: 22,
    });
    reporter.expect(
      "'no other sellers' first seen inside the last 2s -> retryable failure, not an empty success",
      noSellersLate?.success === false && noSellersLate.reason === "offers-empty-after-timeout",
      JSON.stringify(noSellersLate),
    );

    const realFast = await extractOn(ctx, base, "offers-0374157359.html", {
      stepMs: 500,
      steps: 2,
    });
    reporter.expect(
      "large panel with offers -> resolves within 1s instead of waiting for the timeout",
      realFast?.success === true && realFast.offers.length > 0,
      JSON.stringify(realFast?.success),
    );

    const streaming = await extractOn(ctx, base, "offers-streaming.html", {
      stepMs: 500,
      steps: 10,
    });
    reporter.expect(
      "small first render -> waits for the streamed offers instead of reading one",
      streaming?.success === true && streaming.offers.length === 7,
      JSON.stringify(streaming?.offers?.length),
    );

    const unreadablePinned = await extractOn(ctx, base, "offers-no-sellers-unreadable-pinned.html");
    reporter.expect(
      "'no other sellers' beside an unreadable pinned offer -> reason 'offers-unparsed'",
      unreadablePinned?.success === false && unreadablePinned.reason === "offers-unparsed",
      JSON.stringify(unreadablePinned),
    );

    const panelEmpty = await extractOn(ctx, base, "offers-panel-empty.html");
    reporter.expect(
      "panel shell with an empty offer list waits, then 'offers-empty-after-timeout'",
      panelEmpty?.success === false && panelEmpty.reason === "offers-empty-after-timeout",
      JSON.stringify(panelEmpty),
    );

    const real = await extractOn(ctx, base, "offers-0374157359.html");
    reporter.expect(
      "real offers fixture still succeeds with offers",
      real?.success === true && real.offers.length >= 1,
      JSON.stringify(real && { success: real.success, n: real.offers?.length }),
    );
  } finally {
    await browser.close();
    server.close();
  }
}

// Load the real background.js into a Node vm. `scenario` drives the fake
// chrome.tabs. Timers are scaled 1000x down so the 30s tab timeout and the
// backoff sleeps take milliseconds, in the same order. Scenario delays
// (loadMs, and any wait inside reply) are in those scaled milliseconds.
// `scenario.store` backs chrome.storage.local; pass the same object to two
// loads to model a service worker that restarted with its storage intact.
function loadBackground(scenario) {
  const store = scenario.store || {};
  const created = [];
  const removed = [];
  const sent = [];
  const updatedListeners = new Set();
  let nextTabId = 1;
  let onMessage = null;

  const chrome = {
    tabs: {
      create: async (opts) => {
        created.push(opts);
        if (scenario.createFails) throw new Error("No current window");
        const tab = { id: nextTabId++ };
        // Chrome fires onUpdated for every tab, and fires loading first.
        const emit = (id, info) => {
          for (const listener of [...updatedListeners]) listener(id, info);
        };
        setTimeout(() => {
          emit(tab.id, { status: "loading" });
          emit(tab.id + 1000, { status: "complete" });
        }, 0);
        if (!scenario.neverLoads) {
          setTimeout(() => {
            emit(tab.id, { status: "complete" });
            // A redirect or late frame can complete the same tab twice.
            emit(tab.id, { status: "complete" });
          }, scenario.loadMs || 1);
        }
        return tab;
      },
      remove: async (id) => {
        removed.push(id);
      },
      onUpdated: {
        addListener: (l) => updatedListeners.add(l),
        removeListener: (l) => updatedListeners.delete(l),
      },
      sendMessage: async (tabId, msg) => {
        sent.push(tabId);
        return scenario.reply(tabId, msg);
      },
    },
    runtime: {
      onMessage: {
        addListener: (cb) => {
          onMessage = cb;
        },
      },
      sendMessage: () => {},
    },
    storage: {
      local: {
        get: async (keys) => {
          if (scenario.storageFails) throw new Error("storage unavailable");
          const wanted = keys === null ? Object.keys(store) : [].concat(keys);
          const out = {};
          for (const k of wanted) if (k in store) out[k] = structuredClone(store[k]);
          return out;
        },
        set: async (items) => {
          if (scenario.storageFails) throw new Error("storage unavailable");
          for (const [k, v] of Object.entries(items)) store[k] = structuredClone(v);
        },
        remove: async (keys) => {
          if (scenario.storageFails) throw new Error("storage unavailable");
          for (const k of [].concat(keys)) delete store[k];
        },
      },
    },
  };

  const sandbox = {
    chrome,
    console: { log() {}, warn() {}, error() {} },
    setTimeout: (fn, ms) => setTimeout(fn, Math.ceil((ms || 0) / 1000)),
    clearTimeout,
  };
  sandbox.self = sandbox;
  const context = vm.createContext(sandbox);
  sandbox.importScripts = (name) => {
    const file = path.join(ROOT, "src", name);
    vm.runInContext(fs.readFileSync(file, "utf8"), context, { filename: file });
  };
  const bgFile = path.join(ROOT, "src", "background.js");
  vm.runInContext(fs.readFileSync(bgFile, "utf8"), context, { filename: bgFile });

  const fetchPrices = (asin, extra = {}) =>
    new Promise((resolve) => {
      onMessage({ action: "fetchPrices", asin, productType: "book", ...extra }, null, resolve);
    });
  const read = (name) => vm.runInContext(name, context);
  return { fetchPrices, created, removed, sent, updatedListeners, read, store };
}

async function runBackgroundTier(reporter) {
  console.log("Background tier: real background.js, fake chrome.tabs");

  const cases = [
    {
      label: "tab-create rejection",
      scenario: { createFails: true },
      reasonPrefix: "tab-create-failed:",
      attempts: 3,
      tabs: 0,
    },
    {
      label: "sendMessage rejection",
      scenario: {
        reply: async () => {
          throw new Error("Could not establish connection");
        },
      },
      reasonPrefix: "message-error:",
      attempts: 3,
      tabs: 3,
    },
    {
      label: "tab never finishes loading (30s timeout)",
      scenario: { neverLoads: true },
      reasonPrefix: "timeout: page load",
      attempts: 3,
      tabs: 3,
    },
    {
      label: "extract reports success:false",
      scenario: { reply: async () => ({ success: false, reason: "offers-root-missing" }) },
      reasonPrefix: "extract-failed: offers-root-missing",
      attempts: 3,
      tabs: 3,
    },
    {
      label: "robot-check is not retried",
      scenario: { reply: async () => ({ success: false, reason: "robot-check" }) },
      reasonPrefix: "extract-failed: robot-check",
      attempts: 1,
      tabs: 1,
    },
    {
      label: "unreadable price markup is not retried",
      scenario: { reply: async () => ({ success: false, reason: "offers-unparsed" }) },
      reasonPrefix: "extract-failed: offers-unparsed",
      attempts: 1,
      tabs: 1,
    },
    {
      label: "digital-only panel is not retried",
      scenario: { reply: async () => ({ success: false, reason: "offers-all-digital" }) },
      reasonPrefix: "extract-failed: offers-all-digital",
      attempts: 1,
      tabs: 1,
    },
    {
      label: "reply with no offers array",
      scenario: { reply: async () => ({ success: true }) },
      reasonPrefix: "message-error: malformed response",
      attempts: 3,
      tabs: 3,
    },
    {
      label: "content script never answers after load",
      scenario: { reply: () => new Promise(() => {}) },
      reasonPrefix: "timeout: extract",
      attempts: 3,
      tabs: 3,
    },
    {
      // 12s load + 3s settle + 18s content wait = 33s, past the old single 30s budget.
      label: "slow load, then a late CAPTCHA verdict",
      scenario: {
        loadMs: 12,
        reply: () =>
          new Promise((r) => setTimeout(() => r({ success: false, reason: "robot-check" }), 18)),
      },
      reasonPrefix: "extract-failed: robot-check",
      attempts: 1,
      tabs: 1,
    },
  ];

  for (const c of cases) {
    const bg = loadBackground(c.scenario);
    const res = await bg.fetchPrices("B0BGTEST01");
    reporter.expect(
      `${c.label} -> success:false, reason '${c.reasonPrefix}...', attempts ${c.attempts}`,
      res?.success === false &&
        typeof res.reason === "string" &&
        res.reason.startsWith(c.reasonPrefix) &&
        res.attempts === c.attempts,
      JSON.stringify(res),
    );
    reporter.expect(
      `${c.label} -> ${c.attempts} tab(s) opened, ${c.tabs} closed`,
      bg.created.length === c.attempts && bg.removed.length === c.tabs,
      `created=${bg.created.length} removed=${bg.removed.length}`,
    );
    const loads = c.scenario.createFails || c.scenario.neverLoads ? 0 : c.attempts;
    reporter.expect(
      `${c.label} -> ${loads} extractOffers message(s), only to our own tabs, no listeners left`,
      bg.sent.length === loads &&
        bg.sent.every((id) => id < 1000) &&
        bg.updatedListeners.size === 0,
      `sent=${JSON.stringify(bg.sent)} listeners=${bg.updatedListeners.size}`,
    );
  }

  {
    // The two files can't share a constant, so pin the relation here.
    const bg = loadBackground({ reply: async () => ({ success: true, offers: [] }) });
    const src = fs.readFileSync(path.join(ROOT, "src", "offers-content.js"), "utf8");
    const waitMs = Number(src.match(/const OFFERS_WAIT_MS = (\d+);/)?.[1]);
    reporter.expect(
      "background extract budget outlasts the settle plus the content script's wait",
      waitMs > 0 && bg.read("EXTRACT_TIMEOUT_MS") > bg.read("POST_LOAD_SETTLE_MS") + waitMs + 1000,
      `extract=${bg.read("EXTRACT_TIMEOUT_MS")} settle=${bg.read("POST_LOAD_SETTLE_MS")} wait=${waitMs}`,
    );
  }

  {
    const bg = loadBackground({ reply: async () => ({ success: true, offers: [] }) });
    const res = await bg.fetchPrices("B0BGTEST02");
    reporter.expect(
      "real no-sellers page -> success with [] on attempt 1, no retry",
      res?.success === true &&
        Array.isArray(res.prices) &&
        res.prices.length === 0 &&
        res.attempts === 1 &&
        bg.created.length === 1,
      JSON.stringify(res),
    );
  }

  {
    let calls = 0;
    const offer = {
      type: "Used",
      condition: "Good",
      price: 4.5,
      shippingCost: 3.99,
      totalPrice: 8.49,
    };
    const bg = loadBackground({
      reply: async () => {
        calls++;
        return calls === 1
          ? { success: false, reason: "offers-empty-after-timeout" }
          : { success: true, offers: [offer] };
      },
    });
    const res = await bg.fetchPrices("B0BGTEST03");
    reporter.expect(
      "one failed extract then success -> offers returned on attempt 2",
      res?.success === true && res.attempts === 2 && res.prices[0]?.price === 4.5,
      JSON.stringify(res),
    );
    reporter.expect(
      "each attempt closes its own tab",
      bg.created.length === 2 && bg.removed.length === 2 && bg.removed[0] !== bg.removed[1],
      `created=${bg.created.length} removed=${JSON.stringify(bg.removed)}`,
    );
  }

  await runOfferCacheCases(reporter);
}

async function runOfferCacheCases(reporter) {
  const offer = {
    type: "Used",
    condition: "Good",
    price: 4.5,
    shippingCost: 3.99,
    totalPrice: 8.49,
  };
  const found = { reply: async () => ({ success: true, offers: [offer] }) };
  const HOUR_MS = 60 * 60 * 1000;
  const prefix = loadBackground(found).read("OFFER_CACHE_PREFIX");
  const key = (asin) => `${prefix}${asin}`;

  {
    const bg = loadBackground(found);
    const first = await bg.fetchPrices("B0CACHE001");
    const second = await bg.fetchPrices("B0CACHE001");
    reporter.expect(
      "a second fetch inside the TTL is served from the cache with no tab",
      first?.success === true &&
        first.cached === false &&
        second?.success === true &&
        second.cached === true &&
        second.attempts === 0 &&
        second.prices[0]?.totalPrice === 8.49 &&
        bg.created.length === 1,
      `first=${JSON.stringify(first)} second=${JSON.stringify(second)} tabs=${bg.created.length}`,
    );
    reporter.expect(
      "the cache lifetime is 6 hours",
      bg.read("OFFER_CACHE_TTL_MS") === 6 * HOUR_MS,
      `ttl=${bg.read("OFFER_CACHE_TTL_MS")}`,
    );

    // A restarted service worker keeps chrome.storage.local.
    const restarted = loadBackground({ ...found, store: bg.store });
    const third = await restarted.fetchPrices("B0CACHE001");
    reporter.expect(
      "a restarted service worker still serves the cached offers",
      third?.cached === true && restarted.created.length === 0,
      `res=${JSON.stringify(third)} tabs=${restarted.created.length}`,
    );

    const other = await restarted.fetchPrices("B0CACHE002");
    reporter.expect(
      "another book's cache entry does not answer for this one",
      other?.cached === false && restarted.created.length === 1,
      `res=${JSON.stringify(other)} tabs=${restarted.created.length}`,
    );
  }

  {
    const store = {};
    let calls = 0;
    const bg = loadBackground({
      store,
      reply: async () => ({ success: true, offers: [{ ...offer, totalPrice: ++calls }] }),
    });
    await bg.fetchPrices("B0CACHE003");
    const res = await bg.fetchPrices("B0CACHE003", { fresh: true });
    reporter.expect(
      "fresh (Rescan) skips the cache, opens a tab, and rewrites the entry",
      res?.success === true &&
        res.cached === false &&
        res.prices[0]?.totalPrice === 2 &&
        bg.created.length === 2 &&
        store[key("B0CACHE003")]?.offers[0]?.totalPrice === 2,
      `res=${JSON.stringify(res)} entry=${JSON.stringify(store[key("B0CACHE003")])}`,
    );
  }

  for (const [label, ageMs] of [
    ["an entry just past 6 hours", 6 * HOUR_MS + 1],
    ["an entry dated in the future (clock moved back)", -HOUR_MS],
  ]) {
    const store = {
      [key("B0CACHE004")]: { offers: [{ ...offer, totalPrice: 1 }], fetchedAt: Date.now() - ageMs },
    };
    const bg = loadBackground({ ...found, store });
    const res = await bg.fetchPrices("B0CACHE004");
    reporter.expect(
      `${label} is refetched and replaced`,
      res?.cached === false &&
        res.prices[0]?.totalPrice === 8.49 &&
        bg.created.length === 1 &&
        store[key("B0CACHE004")]?.offers[0]?.totalPrice === 8.49,
      `res=${JSON.stringify(res)} entry=${JSON.stringify(store[key("B0CACHE004")])}`,
    );
  }

  {
    const store = {
      [key("B0CACHE008")]: {
        offers: [{ ...offer, totalPrice: 1 }],
        fetchedAt: Date.now() - (6 * HOUR_MS - 60_000),
      },
    };
    const bg = loadBackground({ ...found, store });
    const res = await bg.fetchPrices("B0CACHE008");
    reporter.expect(
      "an entry a minute short of 6 hours is still served from the cache",
      res?.cached === true && res.prices[0]?.totalPrice === 1 && bg.created.length === 0,
      `res=${JSON.stringify(res)} tabs=${bg.created.length}`,
    );
  }

  {
    const fetchedAt = Date.now() - HOUR_MS;
    const store = { [key("B0CACHE009")]: { offers: [offer], fetchedAt } };
    const bg = loadBackground({ ...found, store });
    await bg.fetchPrices("B0CACHE009");
    reporter.expect(
      "a cache hit does not extend the entry's lifetime",
      store[key("B0CACHE009")]?.fetchedAt === fetchedAt,
      JSON.stringify(store[key("B0CACHE009")]),
    );
  }

  {
    const fetchedAt = Date.now() - HOUR_MS;
    const store = { [key("B0CACHE010")]: { offers: [offer], fetchedAt } };
    const bg = loadBackground({
      reply: async () => ({ success: false, reason: "robot-check" }),
      store,
    });
    const res = await bg.fetchPrices("B0CACHE010", { fresh: true });
    reporter.expect(
      "a failed Rescan keeps the last good cache entry",
      res?.success === false && store[key("B0CACHE010")]?.fetchedAt === fetchedAt,
      `res=${JSON.stringify(res)} entry=${JSON.stringify(store[key("B0CACHE010")])}`,
    );
  }

  {
    const fetchedAt = Date.now() - 2 * HOUR_MS;
    const store = { [key("B0CACHE012")]: { offers: [offer], fetchedAt } };
    const bg = loadBackground({ ...found, store });
    const hit = await bg.fetchPrices("B0CACHE012");
    const live = await bg.fetchPrices("B0CACHE012", { fresh: true });
    reporter.expect(
      "a cache hit reports when it was fetched, and a live fetch reports no time",
      hit?.cached === true &&
        hit.fetchedAt === fetchedAt &&
        live?.cached === false &&
        !("fetchedAt" in live),
      `hit=${JSON.stringify(hit)} live=${JSON.stringify(live)}`,
    );
  }

  {
    // An entry written under an older key version has an older offer shape.
    const store = { "offers:B0CACHE011": { offers: [{ total: 1 }], fetchedAt: Date.now() } };
    const bg = loadBackground({ ...found, store });
    const res = await bg.fetchPrices("B0CACHE011");
    reporter.expect(
      "an entry under an older cache version is never served",
      prefix !== "offers:" && res?.cached === false && bg.created.length === 1,
      `prefix=${prefix} res=${JSON.stringify(res)}`,
    );
  }

  {
    // 1.5.0 wrote v1 entries with an unknown-shipping offer sorted first, so
    // serving one would headline an item price as the lowest total.
    const unknownFirst = { ...offer, price: 2, shippingCost: null, totalPrice: 2 };
    const v1Key = "offers:v1:B0CACHE012";
    const store = { [v1Key]: { offers: [unknownFirst, offer], fetchedAt: Date.now() } };
    const bg = loadBackground({ ...found, store });
    const res = await bg.fetchPrices("B0CACHE012");
    for (let i = 0; i < 20 && v1Key in store; i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    reporter.expect(
      "a v1 entry sorted the 1.5.0 way is refetched, not served, and pruned at startup",
      prefix !== "offers:v1:" &&
        res?.cached === false &&
        res.prices[0]?.shippingCost === 3.99 &&
        bg.created.length === 1 &&
        !(v1Key in store),
      `prefix=${prefix} res=${JSON.stringify(res)} keys=${JSON.stringify(Object.keys(store))}`,
    );
  }

  {
    const store = {};
    const bg = loadBackground({ reply: async () => ({ success: true, offers: [] }), store });
    await bg.fetchPrices("B0CACHE005");
    const res = await bg.fetchPrices("B0CACHE005");
    reporter.expect(
      "a confirmed no-sellers result is cached too",
      res?.cached === true && res.prices.length === 0 && bg.created.length === 1,
      `res=${JSON.stringify(res)} tabs=${bg.created.length}`,
    );
  }

  {
    const store = {};
    const bg = loadBackground({
      reply: async () => ({ success: false, reason: "robot-check" }),
      store,
    });
    await bg.fetchPrices("B0CACHE006");
    reporter.expect(
      "a failed fetch writes nothing to the cache",
      Object.keys(store).length === 0,
      JSON.stringify(store),
    );
  }

  {
    const bg = loadBackground({ ...found, storageFails: true });
    const res = await bg.fetchPrices("B0CACHE007");
    reporter.expect(
      "a storage error falls through to a real fetch",
      res?.success === true && res.cached === false && bg.created.length === 1,
      `res=${JSON.stringify(res)} tabs=${bg.created.length}`,
    );
  }

  {
    const now = Date.now();
    const store = {
      [key("B0OLD00001")]: { offers: [offer], fetchedAt: now - 7 * HOUR_MS },
      [key("B0JUNK0001")]: { offers: "not an array", fetchedAt: now },
      [key("B0NEW00001")]: { offers: [offer], fetchedAt: now - HOUR_MS },
      "offers:B0OLDSHAPE": { offers: [{ total: 1 }], fetchedAt: now },
      unrelated: { fetchedAt: 0 },
    };
    loadBackground({ ...found, store });
    for (let i = 0; i < 20 && key("B0OLD00001") in store; i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    reporter.expect(
      "startup prunes expired, malformed and old-version entries, keeping fresh and unrelated keys",
      !(key("B0OLD00001") in store) &&
        !(key("B0JUNK0001") in store) &&
        !("offers:B0OLDSHAPE" in store) &&
        key("B0NEW00001") in store &&
        "unrelated" in store,
      JSON.stringify(Object.keys(store)),
    );
  }
}

async function runContentTier(reporter) {
  console.log("Content tier: failure box and Retry in content.js");

  const { server, port } = await staticServer();
  const base = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      window.__fetchCalls = 0;
      window.__nextResponses = [];
      window.chrome = {
        runtime: {
          id: "test-harness",
          onMessage: {
            addListener: (cb) => {
              window.__onMessage = cb;
            },
          },
          sendMessage: async () => {
            window.__fetchCalls++;
            return window.__nextResponses.shift();
          },
        },
      };
    });
    await page.goto(`${base}/wishlist.html`, { waitUntil: "domcontentloaded" });
    await page.addScriptTag({ path: path.join(ROOT, "src", "content.js") });

    const hostile = '<img src="x" id="injected">';
    const failed = await page.evaluate(async (reason) => {
      window.__nextResponses.push({ success: false, reason, attempts: 3 });
      const item = findWishlistItems()[0];
      await processWishlistItem(item);
      const box = item.querySelector(".amz-price-checker-failure");
      return {
        hasBox: !!box,
        reasonText: box?.querySelector(".amz-price-checker-failure-reason")?.textContent || "",
        injected: !!document.getElementById("injected"),
        hasRetry: !!box?.querySelector(".amz-price-checker-retry"),
      };
    }, hostile);
    reporter.expect(
      "exhausted fetch renders the failure box with a Retry button",
      failed.hasBox && failed.hasRetry,
      JSON.stringify(failed),
    );
    const captcha = await page.evaluate(async () => {
      window.__nextResponses.push({
        success: false,
        reason: "extract-failed: robot-check",
        attempts: 1,
      });
      const item = findWishlistItems()[1];
      await processWishlistItem(item);
      const hint = item.querySelector(".amz-price-checker-failure-hint")?.textContent || "";
      // Leave the item unprocessed for the cases below.
      item.querySelector(".amz-price-checker-display")?.remove();
      processedASINs.delete(extractASIN(item));
      return hint;
    });
    const hints = await page.evaluate(() => ({
      unreachable: failureHint("message-error: Could not establish connection"),
      digital: failureHint("extract-failed: offers-all-digital"),
      malformed: failureHint("message-error: malformed response"),
    }));
    reporter.expect(
      "a connection failure blames the extension link, not Amazon's page",
      hints.unreachable.includes("could not reach") &&
        hints.digital.includes("digital editions") &&
        hints.malformed.includes("Reload this page") &&
        !hints.malformed.includes("could not reach"),
      JSON.stringify(hints),
    );
    reporter.expect(
      "a CAPTCHA failure tells the user to solve it before pressing Retry",
      captcha.includes("CAPTCHA") && captcha.includes("then press Retry"),
      JSON.stringify(captcha),
    );
    reporter.expect(
      "failure reason is shown as text, not parsed as markup",
      failed.reasonText.includes(hostile) && !failed.injected,
      JSON.stringify(failed),
    );

    const retried = await page.evaluate(async () => {
      const callsBefore = window.__fetchCalls;
      window.__nextResponses.push({
        success: true,
        prices: [
          { type: "Used", condition: "Good", price: 4.5, shippingCost: 3.99, totalPrice: 8.49 },
        ],
        attempts: 1,
      });
      const item = findWishlistItems()[0];
      item.querySelector(".amz-price-checker-retry").click();
      // The failure box is replaced by the loading box first, then the price.
      const rendered = () =>
        item.querySelector(".amz-price-checker-display")?.textContent.includes("$4.50");
      for (let i = 0; i < 100 && !rendered(); i++) {
        await new Promise((r) => setTimeout(r, 20));
      }
      const display = item.querySelector(".amz-price-checker-display");
      return {
        failureGone: !item.querySelector(".amz-price-checker-failure"),
        text: display?.textContent || "",
        newCalls: window.__fetchCalls - callsBefore,
      };
    });
    reporter.expect(
      "Retry re-fetches and replaces the failure box with the price",
      retried.failureGone &&
        retried.text.includes("Lowest Price: $8.49") &&
        retried.text.includes("$4.50 + $3.99 shipping") &&
        retried.newCalls === 1,
      JSON.stringify(retried),
    );

    const stuck = await page.evaluate(async () => {
      window.__nextResponses.push({ success: false, reason: "timeout", attempts: 3 });
      const item = findWishlistItems()[1];
      await processWishlistItem(item);
      // The extension reloads while the failure box is up.
      window.chrome.runtime.id = undefined;
      const callsBefore = window.__fetchCalls;
      const button = item.querySelector(".amz-price-checker-retry");
      button.click();
      await new Promise((r) => setTimeout(r, 50));
      return {
        disabled: button.disabled,
        label: button.textContent,
        newCalls: window.__fetchCalls - callsBefore,
      };
    });
    reporter.expect(
      "Retry with a dead extension context re-enables the button without fetching",
      stuck.disabled === false && stuck.label === "Retry" && stuck.newCalls === 0,
      JSON.stringify(stuck),
    );

    const midFetch = await page.evaluate(async () => {
      window.chrome.runtime.id = "test-harness";
      // The extension dies while the background fetch is in flight.
      window.__nextResponses.push({ success: false, reason: "timeout", attempts: 3 });
      const original = window.chrome.runtime.sendMessage;
      window.chrome.runtime.sendMessage = async (msg) => {
        const res = await original(msg);
        window.chrome.runtime.id = undefined;
        return res;
      };
      const item = findWishlistItems()[1];
      processedASINs.delete(extractASIN(item));
      await processWishlistItem(item);
      window.chrome.runtime.sendMessage = original;
      return {
        spinner: !!item.querySelector(".amz-price-checker-display"),
        reloadNotice: !!document.querySelector(".extension-reloaded-message"),
      };
    });
    reporter.expect(
      "extension dying mid-fetch clears the spinner and shows the reload notice",
      !midFetch.spinner && midFetch.reloadNotice,
      JSON.stringify(midFetch),
    );

    const rescan = await page.evaluate(async () => {
      window.chrome.runtime.id = "test-harness";
      const items = findWishlistItems();
      // Every row has been through an earlier scan on this page.
      for (const item of items) processedASINs.add(extractASIN(item));
      const sent = [];
      const original = window.chrome.runtime.sendMessage;
      window.chrome.runtime.sendMessage = async (msg) => {
        sent.push(msg);
        return original(msg);
      };
      const scan = () =>
        new Promise((resolve) => window.__onMessage({ action: "scanWishlist" }, null, resolve));

      // An ordinary scan of one row may use the cache.
      processedASINs.delete(extractASIN(items[0]));
      window.__nextResponses.push({ success: true, prices: [], attempts: 1 });
      await processWishlistItem(items[0]);
      const plainFresh = sent.splice(0).map((m) => m.fresh);
      const noSellersText = items[0].querySelector(".amz-price-checker-display")?.textContent || "";

      // The automatic scan (init, scroll, lazy-load observer) calls this with no options.
      for (const item of items) processedASINs.delete(extractASIN(item));
      for (const _ of items)
        window.__nextResponses.push({ success: true, prices: [], attempts: 1 });
      const autoCounts = await processVisibleItems();
      const autoFresh = sent.splice(0).map((m) => m.fresh);

      isProcessing = true;
      const busy = await scan();
      const keptWhileBusy = items.every((item) => processedASINs.has(extractASIN(item)));
      isProcessing = false;

      for (const _ of items) {
        window.__nextResponses.push({
          success: true,
          prices: [{ type: "Used", condition: "Good", price: 3.25, totalPrice: 3.25 }],
          attempts: 1,
        });
      }
      const done = await scan();
      const doneFresh = sent.splice(0).map((m) => m.fresh);
      const shown = items.map(
        (item) =>
          item.querySelector(".amz-price-checker-display")?.textContent.includes("$3.25") === true,
      );

      for (const _ of items) {
        window.__nextResponses.push({ success: false, reason: "robot-check", attempts: 1 });
      }
      const allFailed = await scan();
      const retrySent = sent.length;
      items[0].querySelector(".amz-price-checker-retry").click();
      for (let i = 0; i < 100 && sent.length === retrySent; i++) {
        await new Promise((r) => setTimeout(r, 10));
      }
      const retryFresh = sent[retrySent]?.fresh;
      // Let the Retry finish so it can't leak into the next case.
      for (let i = 0; i < 100 && !items[0].querySelector(".amz-price-checker-failure"); i++) {
        await new Promise((r) => setTimeout(r, 10));
      }

      window.chrome.runtime.sendMessage = original;
      return {
        plainFresh,
        noSellersText,
        autoCounts,
        autoFresh,
        allFailed,
        retryFresh,
        busy,
        keptWhileBusy,
        done,
        rows: items.length,
        fresh: doneFresh,
        shown,
      };
    });
    reporter.expect(
      "an ordinary scan asks for fresh:false, so the cache can answer",
      JSON.stringify(rescan.plainFresh) === "[false]",
      JSON.stringify(rescan.plainFresh),
    );
    reporter.expect(
      "the automatic page scan asks for fresh:false on every row and counts them",
      rescan.autoFresh.length === rescan.rows &&
        rescan.autoFresh.every((f) => f === false) &&
        rescan.autoCounts?.fetched === rescan.rows &&
        rescan.autoCounts.failed === 0,
      JSON.stringify({ autoFresh: rescan.autoFresh, autoCounts: rescan.autoCounts }),
    );
    reporter.expect(
      "a confirmed no-sellers result reads as no sellers, not as a failed fetch",
      rescan.noSellersText.includes("No other sellers") && !/unable/i.test(rescan.noSellersText),
      JSON.stringify(rescan.noSellersText),
    );
    reporter.expect(
      "Rescan where every refetch fails reports failure, not a scan count",
      rescan.allFailed?.success === false && /All 2 refetch/.test(rescan.allFailed.error),
      JSON.stringify(rescan.allFailed),
    );
    reporter.expect(
      "Retry skips the offer cache, so a failed Rescan is never answered by the old entry",
      rescan.retryFresh === true,
      JSON.stringify(rescan.retryFresh),
    );
    reporter.expect(
      "Rescan during a running scan refuses and leaves the processed rows alone",
      rescan.busy?.success === false &&
        /already running/.test(rescan.busy.error) &&
        rescan.keptWhileBusy,
      JSON.stringify(rescan.busy),
    );
    reporter.expect(
      "Rescan refetches every already-scanned row with fresh:true and redraws it",
      rescan.done?.success === true &&
        rescan.done.fetched === rescan.rows &&
        rescan.done.failed === 0 &&
        rescan.rows === 2 &&
        rescan.fresh.length === rescan.rows &&
        rescan.fresh.every((f) => f === true) &&
        rescan.shown.every(Boolean),
      JSON.stringify(rescan),
    );

    const aged = await page.evaluate(async () => {
      const HOUR_MS = 60 * 60 * 1000;
      const now = Date.now();
      const offer = {
        type: "Used",
        condition: "Good",
        price: 4.5,
        shippingCost: 3.99,
        totalPrice: 8.49,
      };
      const read = () => {
        const display = findWishlistItems()[0].querySelector(".amz-price-checker-display");
        return {
          text: display?.textContent || "",
          label: display?.querySelector(".amz-price-checker-age")?.textContent ?? null,
        };
      };
      const render = async (response) => {
        const item = findWishlistItems()[0];
        processedASINs.delete(extractASIN(item));
        window.__nextResponses.push(response);
        await processWishlistItem(item);
        return read();
      };
      // Draws a response, then refreshes the labels as if `later` ms had passed.
      const renderThenRefresh = async (response, later) => {
        await render(response);
        refreshCacheAges(now + later);
        return read();
      };
      return {
        cached: await render({
          success: true,
          prices: [offer],
          attempts: 0,
          cached: true,
          fetchedAt: now - 2 * HOUR_MS - 60000,
        }),
        live: await render({ success: true, prices: [offer], attempts: 1, cached: false }),
        noTime: await render({ success: true, prices: [offer], attempts: 0, cached: true }),
        liveWithTime: await render({
          success: true,
          prices: [offer],
          attempts: 1,
          cached: false,
          fetchedAt: now - 2 * HOUR_MS,
        }),
        cachedEmpty: await render({
          success: true,
          prices: [],
          attempts: 0,
          cached: true,
          fetchedAt: now - 45 * 60000,
        }),
        expired: await render({
          success: true,
          prices: [offer],
          attempts: 0,
          cached: true,
          fetchedAt: now - 7 * HOUR_MS,
        }),
        expiredEmpty: await render({
          success: true,
          prices: [],
          attempts: 0,
          cached: true,
          fetchedAt: now - 7 * HOUR_MS,
        }),
        refreshed: await renderThenRefresh(
          {
            success: true,
            prices: [offer],
            attempts: 0,
            cached: true,
            fetchedAt: now - 2 * HOUR_MS,
          },
          5 * HOUR_MS,
        ),
        refreshedEmpty: await renderThenRefresh(
          { success: true, prices: [], attempts: 0, cached: true, fetchedAt: now - 45 * 60000 },
          2 * HOUR_MS,
        ),
        refreshedLive: await renderThenRefresh(
          { success: true, prices: [offer], attempts: 1, cached: false },
          5 * HOUR_MS,
        ),
        limit: [
          cacheAgeText(now - (6 * HOUR_MS - 1), false, now),
          cacheAgeText(now - 6 * HOUR_MS, false, now),
        ],
        ages: [
          formatCacheAge(now - 59000, now),
          formatCacheAge(now - 59 * 60000, now),
          formatCacheAge(now - 60 * 60000, now),
          formatCacheAge(now - (6 * HOUR_MS - 1), now),
          formatCacheAge(now + 60000, now),
        ],
      };
    });
    reporter.expect(
      "a cached price shows how long ago it was fetched",
      aged.cached.text.includes("$4.50") &&
        aged.cached.label === "Prices as of 2h ago. Rescan to refresh.",
      JSON.stringify(aged.cached),
    );
    reporter.expect(
      "a live price, or a cached one with no fetch time, shows no age",
      aged.live.label === null &&
        aged.noTime.label === null &&
        aged.liveWithTime.label === null &&
        aged.live.text.includes("$4.50"),
      JSON.stringify({ live: aged.live, noTime: aged.noTime, liveWithTime: aged.liveWithTime }),
    );
    reporter.expect(
      "a cached no-sellers result says how old it is, never 'right now'",
      aged.cachedEmpty.text === "No other sellers as of 45m ago",
      JSON.stringify(aged.cachedEmpty),
    );
    reporter.expect(
      "a cached price at or past the 6-hour cache limit says it may be out of date",
      aged.expired.label === "Prices from 7h ago may be out of date. Rescan to refresh." &&
        aged.expiredEmpty.text ===
          "No other sellers as of 7h ago, which may be out of date. Rescan to refresh." &&
        JSON.stringify(aged.limit) ===
          JSON.stringify([
            "Prices as of 5h ago. Rescan to refresh.",
            "Prices from 6h ago may be out of date. Rescan to refresh.",
          ]),
      JSON.stringify({ expired: aged.expired, expiredEmpty: aged.expiredEmpty, limit: aged.limit }),
    );
    reporter.expect(
      "a label drawn earlier is rewritten with its current age, crossing the limit if it must",
      aged.refreshed.label === "Prices from 7h ago may be out of date. Rescan to refresh." &&
        aged.refreshed.text.includes("$4.50") &&
        aged.refreshedEmpty.text === "No other sellers as of 2h ago",
      JSON.stringify({ refreshed: aged.refreshed, refreshedEmpty: aged.refreshedEmpty }),
    );
    reporter.expect(
      "refreshing leaves a live price without an age label",
      aged.refreshedLive.label === null && !aged.refreshedLive.text.includes("ago"),
      JSON.stringify(aged.refreshedLive),
    );
    reporter.expect(
      "the age reads in minutes under an hour, whole hours after, and never negative",
      JSON.stringify(aged.ages) ===
        JSON.stringify(["under a minute", "59m", "1h", "5h", "under a minute"]),
      JSON.stringify(aged.ages),
    );

    const ticking = await page.evaluate(async () => {
      const HOUR_MS = 60 * 60 * 1000;
      const realNow = Date.now;
      const realSetInterval = window.setInterval;
      const realProcessWishlistItem = processWishlistItem;
      const timers = [];
      window.setInterval = (fn, ms) => {
        timers.push({ fn, ms });
        return 0;
      };
      // The page's own startup, with a first scan that rejects. The refresh
      // must be running anyway, or a bad row would freeze every label.
      processWishlistItem = async () => {
        throw new Error("render blew up");
      };
      let initError = "";
      try {
        await init();
      } catch (e) {
        initError = e.message;
      } finally {
        processWishlistItem = realProcessWishlistItem;
        window.setInterval = realSetInterval;
      }

      const [first, second] = findWishlistItems();
      const offer = {
        type: "Used",
        condition: "Good",
        price: 4.5,
        shippingCost: 3.99,
        totalPrice: 8.49,
      };
      for (const [item, prices] of [
        [first, [offer]],
        [second, []],
      ]) {
        processedASINs.delete(extractASIN(item));
        window.__nextResponses.push({
          success: true,
          prices,
          attempts: 0,
          cached: true,
          fetchedAt: realNow() - 2 * HOUR_MS,
        });
        await processWishlistItem(item);
      }
      const labels = () => [
        first.querySelector(".amz-price-checker-age")?.textContent ?? null,
        second.querySelector(".amz-price-checker-display")?.textContent ?? null,
      ];

      const start = realNow();
      try {
        Date.now = () => start + HOUR_MS;
        timers[0]?.fn();
        const afterTick = labels();
        Date.now = () => start + 5 * HOUR_MS;
        document.dispatchEvent(new Event("visibilitychange"));
        const afterShown = labels();
        return { initError, intervals: timers.map((t) => t.ms), afterTick, afterShown };
      } finally {
        Date.now = realNow;
      }
    });
    reporter.expect(
      "page startup keeps cached ages current on every row, even when its first scan throws",
      ticking.initError === "render blew up" &&
        JSON.stringify(ticking.intervals) === "[60000]" &&
        JSON.stringify(ticking.afterTick) ===
          JSON.stringify([
            "Prices as of 3h ago. Rescan to refresh.",
            "No other sellers as of 3h ago",
          ]) &&
        JSON.stringify(ticking.afterShown) ===
          JSON.stringify([
            "Prices from 7h ago may be out of date. Rescan to refresh.",
            "No other sellers as of 7h ago, which may be out of date. Rescan to refresh.",
          ]),
      JSON.stringify(ticking),
    );

    const thrown = await page.evaluate(async () => {
      const original = processWishlistItem;
      processWishlistItem = async () => {
        throw new Error("render blew up");
      };
      let error = "";
      try {
        await processVisibleItems();
      } catch (e) {
        error = e.message;
      }
      processWishlistItem = original;
      return { error, stuck: isProcessing };
    });
    reporter.expect(
      "a row that throws still releases the scan lock, so Rescan isn't blocked for good",
      thrown.error === "render blew up" && thrown.stuck === false,
      JSON.stringify(thrown),
    );

    const lazy = await page.evaluate(async () => {
      const items = findWishlistItems();
      for (const item of items) processedASINs.add(extractASIN(item));
      // One row is left to do, so the scan is still running when the late row lands.
      processedASINs.delete(extractASIN(items[0]));
      const lateAsin = "0553573403";
      const sent = [];
      let during;
      const original = window.chrome.runtime.sendMessage;
      window.chrome.runtime.sendMessage = async (msg) => {
        sent.push(msg.asin);
        if (sent.length === 1) {
          // Amazon lazy-loads a row while the first fetch is in flight, and
          // the observer asks for a scan, as content.js's observer does.
          const late = items[0].cloneNode(true);
          late.querySelector(".amz-price-checker-display")?.remove();
          late.setAttribute("data-itemid", "LATEROW");
          late.setAttribute(
            "data-reposition-action-params",
            JSON.stringify({ itemExternalId: `ASIN:${lateAsin}|ATVPDKIKX0DER` }),
          );
          items[0].parentNode.append(late);
          during = await processVisibleItems();
        }
        return {
          success: true,
          prices: [{ type: "Used", condition: "Good", price: 3, shippingCost: 0, totalPrice: 3 }],
          attempts: 1,
        };
      };
      const counts = await processVisibleItems();
      window.chrome.runtime.sendMessage = original;
      return {
        during,
        counts,
        sent,
        lateAsin,
        lateShown: !!document.querySelector('[data-itemid="LATEROW"] .amz-price-checker-display'),
        stuck: isProcessing,
      };
    });
    reporter.expect(
      "a row that loads during a scan is picked up by that scan before it ends",
      lazy.during === null &&
        lazy.sent.includes(lazy.lateAsin) &&
        lazy.counts?.fetched === 2 &&
        lazy.lateShown &&
        lazy.stuck === false,
      JSON.stringify(lazy),
    );

    const spacing = await page.evaluate(async () => {
      const template = findWishlistItems()[0];
      const addRow = (asin) => {
        const row = template.cloneNode(true);
        row.querySelector(".amz-price-checker-display")?.remove();
        row.setAttribute("data-itemid", `ROW-${asin}`);
        row.setAttribute(
          "data-reposition-action-params",
          JSON.stringify({ itemExternalId: `ASIN:${asin}|ATVPDKIKX0DER` }),
        );
        template.parentNode.append(row);
        return row;
      };
      while (findWishlistItems().length < 2 * BATCH_SIZE) {
        addRow(`B0DELAY${String(findWishlistItems().length).padStart(3, "0")}`);
      }
      const markAllDone = () => {
        for (const item of findWishlistItems()) processedASINs.add(extractASIN(item));
      };
      let log = [];
      const originalTimeout = window.setTimeout;
      window.setTimeout = (fn, ms, ...rest) => {
        if (ms === DELAY_BETWEEN_ITEMS) {
          log.push("wait");
          return originalTimeout(fn, 0, ...rest);
        }
        return originalTimeout(fn, ms, ...rest);
      };
      const originalSend = window.chrome.runtime.sendMessage;
      let onSend = null;
      const freshness = {};
      window.chrome.runtime.sendMessage = async (msg) => {
        log.push(`send:${msg.asin}`);
        freshness[msg.asin] = msg.fresh;
        if (onSend) await onSend(msg);
        return { success: false, error: "Offer extraction failed", reason: "robot-check" };
      };
      const items = findWishlistItems();
      const last = items[items.length - 1];

      markAllDone();
      await processVisibleItems();
      const allSkipped = log;

      log = [];
      markAllDone();
      processedASINs.delete(extractASIN(items[0]));
      await processVisibleItems();
      const firstBatchFailed = log;

      // A row lands while the last batch's fetch is in flight, so the scan
      // takes a second pass whose fetch must still wait its turn.
      log = [];
      markAllDone();
      processedASINs.delete(extractASIN(last));
      const lateAsin = "B0DELAYLAT";
      onSend = async () => {
        onSend = null;
        addRow(lateAsin);
        await processVisibleItems();
      };
      // Run as a Rescan would, so the late row's pass shows whether it
      // inherited fresh.
      await processVisibleItems({ fresh: true });
      const acrossPasses = log;

      window.setTimeout = originalTimeout;
      window.chrome.runtime.sendMessage = originalSend;
      return {
        rows: items.length,
        allSkipped,
        firstBatchFailed,
        acrossPasses,
        freshness,
        firstAsin: extractASIN(items[0]),
        lastAsin: extractASIN(last),
        lateAsin,
      };
    });
    reporter.expect(
      "batches whose rows were all skipped never wait",
      spacing.rows >= 6 && spacing.allSkipped.length === 0,
      JSON.stringify(spacing),
    );
    reporter.expect(
      "a batch whose fetch failed still earns the pause before the next batch",
      JSON.stringify(spacing.firstBatchFailed) ===
        JSON.stringify([`send:${spacing.firstAsin}`, "wait"]),
      JSON.stringify(spacing),
    );
    reporter.expect(
      "a second pass waits after the last batch of the pass before it",
      JSON.stringify(spacing.acrossPasses) ===
        JSON.stringify([`send:${spacing.lastAsin}`, "wait", `send:${spacing.lateAsin}`]),
      JSON.stringify(spacing),
    );
    reporter.expect(
      "a second pass during a Rescan reads the cache, since only the first pass was asked to skip it",
      spacing.freshness[spacing.lastAsin] === true && spacing.freshness[spacing.lateAsin] === false,
      JSON.stringify(spacing.freshness),
    );
  } finally {
    await browser.close();
    server.close();
  }
}

async function run() {
  const reporter = makeReporter();
  await runUnitTier(reporter);
  await runIntegrationTier(reporter);
  await runExtractFailureTier(reporter);
  await runBackgroundTier(reporter);
  await runContentTier(reporter);
  if (reporter.failures.length) {
    console.log(`\nFAIL: ${reporter.failures.length} assertion(s) failed`);
    process.exit(1);
  }
  console.log("\nPASS: all assertions passed");
}

run().catch((err) => {
  console.error("ERROR:", err?.stack ? err.stack : err);
  process.exit(1);
});
