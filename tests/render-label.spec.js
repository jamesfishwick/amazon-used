#!/usr/bin/env node
// FIS-71 render assertion: the lowest-price headline must read
// (Used - Very Good), (New), (Refurbished), etc. -- never with a doubled
// type prefix. Runs content.js in a headless page, stubs in a synthetic
// wishlist item + background responses, and inspects the injected DOM.

const path = require("node:path");
const { chromium } = require("playwright");

async function renderLabel(page, type, condition) {
  return page.evaluate(
    ([type, condition]) => {
      const item = document.querySelector('[data-itemid="TEST"]');
      const existing = item.querySelector(".amz-price-checker-display");
      if (existing) existing.remove();
      const prices = [
        {
          type,
          condition,
          price: 9.99,
          totalPrice: 9.99,
          source: "TEST",
          seller: "TestSeller",
          shippingCost: 0,
        },
      ];
      displayPriceInfo(item, prices, false, "TEST", "book", null);
      const display = item.querySelector(".amz-price-checker-display");
      return display ? display.innerText.replace(/\s+/g, " ").trim() : "";
    },
    [type, condition],
  );
}

async function run() {
  const browser = await chromium.launch({ headless: true });
  const failures = [];
  const pass = (label) => console.log(`  PASS  ${label}`);
  const fail = (label, detail) => {
    failures.push(label);
    console.log(`  FAIL  ${label}${detail ? ` (${detail})` : ""}`);
  };

  try {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    // Minimal wishlist-like DOM. content.js queries for `[id^="itemImage_"]`
    // or similar patterns; we just need a container for the price display.
    await page.setContent(`
      <!doctype html><html><body>
        <div id="wishlist">
          <div data-itemid="TEST" data-price="$20.00" class="a-row">
            <div class="a-row a-size-small">current price</div>
          </div>
        </div>
      </body></html>
    `);

    await page.addInitScript(() => {
      window.chrome = {
        runtime: {
          id: "test-harness",
          onMessage: { addListener: () => {} },
          sendMessage: () => Promise.resolve({ success: true, prices: [] }),
        },
      };
    });

    await page.addScriptTag({ path: path.join(__dirname, "..", "src", "content.js") });

    const cases = [
      { type: "Used", condition: "Very Good", wants: "(Used - Very Good)" },
      { type: "Used", condition: "Like New", wants: "(Used - Like New)" },
      { type: "Used", condition: "Good", wants: "(Used - Good)" },
      { type: "Used", condition: "Acceptable", wants: "(Used - Acceptable)" },
      { type: "Used", condition: "", wants: "(Used)" },
      { type: "New", condition: "", wants: "(New)" },
      { type: "Refurbished", condition: "", wants: "(Refurbished)" },
      { type: "Collectible", condition: "", wants: "(Collectible)" },
    ];

    for (const tc of cases) {
      const text = await renderLabel(page, tc.type, tc.condition);
      const contains = text.includes(tc.wants);
      // Guard against doubled-prefix regressions.
      const doubled =
        /\(Used\s*-\s*Used\b/.test(text) ||
        /\(New\s*-\s*New\b/.test(text) ||
        /\(Refurbished\s*-\s*Refurbished\b/.test(text) ||
        /\(Collectible\s*-\s*Collectible\b/.test(text);
      if (contains && !doubled) {
        pass(`renders ${tc.wants} for type=${tc.type || '""'}, condition=${tc.condition || '""'}`);
      } else {
        fail(
          `renders ${tc.wants} for type=${tc.type}, condition=${tc.condition}`,
          `got headline text: ${text}`,
        );
      }
    }

    // The item carries data-price="$20.00", so a lowest total under $20 earns
    // a savings line.
    const shown = await page.evaluate(() => {
      const item = document.querySelector('[data-itemid="TEST"]');
      const render = (prices) => {
        item.querySelector(".amz-price-checker-display")?.remove();
        displayPriceInfo(item, prices, false, "TEST", "book", null);
        const display = item.querySelector(".amz-price-checker-display");
        return {
          text: display.innerText.replace(/\s+/g, " ").trim(),
          cells: [...display.querySelectorAll("td")].map((td) => td.textContent),
        };
      };
      const shipped = {
        type: "Used",
        condition: "Good",
        price: 3.99,
        shippingCost: 3.99,
        totalPrice: 7.98,
      };
      const free = { type: "New", condition: "", price: 9.5, shippingCost: 0, totalPrice: 9.5 };
      const unknown = { type: "Used", condition: "", price: 4, shippingCost: null, totalPrice: 4 };
      return {
        shipped: render([shipped, free]),
        free: render([free]),
        unknownOnly: render([unknown]),
        // An offer missing totalPrice still shows item plus shipping.
        mixed: render([
          shipped,
          unknown,
          { type: "Used", condition: "", price: 6, shippingCost: 2 },
        ]),
      };
    });
    const expectRender = (label, ok, detail) => (ok ? pass(label) : fail(label, detail));
    expectRender(
      "headline shows the total with shipping, and the line under it shows the split",
      shown.shipped.text.includes("Lowest Price: $7.98") &&
        shown.shipped.text.includes("$3.99 + $3.99 shipping") &&
        !shown.shipped.text.includes("Lowest Price: $3.99"),
      shown.shipped.text,
    );
    expectRender(
      "the savings line compares the wishlist price with the total",
      shown.shipped.text.includes("Save $12.02 vs current price ($20.00)"),
      shown.shipped.text,
    );
    expectRender(
      "the price table lists each offer's total and how its shipping adds up",
      JSON.stringify(shown.shipped.cells) ===
        JSON.stringify([
          "Used",
          "$7.98",
          "Good",
          "$3.99 + $3.99 shipping",
          "New",
          "$9.50",
          "",
          "free shipping",
        ]),
      JSON.stringify(shown.shipped.cells),
    );
    expectRender(
      "free shipping is named, and a known total still earns its saving",
      shown.free.text.includes("Lowest Price: $9.50") &&
        shown.free.text.includes("free shipping") &&
        shown.free.text.includes("Save $10.50"),
      shown.free.text,
    );
    expectRender(
      "a table mixing known and unknown shipping labels each row, and derives a missing total",
      JSON.stringify(shown.mixed.cells.slice(4)) ===
        JSON.stringify([
          "Used",
          "$4.00",
          "",
          "shipping not listed",
          "Used",
          "$8.00",
          "",
          "$6.00 + $2.00 shipping",
        ]) && shown.mixed.text.includes("Lowest Price: $7.98"),
      JSON.stringify(shown.mixed.cells),
    );
    expectRender(
      "unknown shipping is named, and claims no saving",
      shown.unknownOnly.text.includes("shipping not listed") &&
        !shown.unknownOnly.text.includes("Save"),
      shown.unknownOnly.text,
    );

    // Type and condition come from Amazon's page text and are cached, so a
    // heading that looks like markup must land as text.
    const hostile = await page.evaluate(() => {
      const item = document.querySelector('[data-itemid="TEST"]');
      item.querySelector(".amz-price-checker-display")?.remove();
      const markup = '<img src="x" id="injected-type">';
      const offer = {
        type: markup,
        condition: "<b id='injected-cond'>x</b>",
        price: 5,
        shippingCost: 0,
        totalPrice: 5,
      };
      displayPriceInfo(
        item,
        [offer, { ...offer, price: 6, totalPrice: 6 }],
        false,
        "TEST",
        "book",
        null,
      );
      const display = item.querySelector(".amz-price-checker-display");
      return {
        injected:
          !!document.getElementById("injected-type") || !!document.getElementById("injected-cond"),
        shownAsText: display.textContent.includes(markup),
      };
    });
    expectRender(
      "offer type and condition from the page are shown as text, never parsed as markup",
      !hostile.injected && hostile.shownAsText,
      JSON.stringify(hostile),
    );
  } finally {
    await browser.close();
  }

  if (failures.length) {
    console.log(`\nFAIL: ${failures.length} assertion(s) failed`);
    process.exit(1);
  }
  console.log("\nPASS: all render assertions passed");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
