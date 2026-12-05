import { seedPublishedReports, startAuthenticatedBrowserApp } from "./browser-auth-fixture.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";

// Run after npm run build against an isolated account.
test("members can claim from Discover when report wording prevents a suggestion", { timeout: 120_000 }, async (context) => {
  const executable = [process.env.BROWSER_EXECUTABLE,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].find((path) => path && existsSync(path));
  assert.ok(executable, "Set BROWSER_EXECUTABLE to an installed Chromium browser.");
  const fixture = await startAuthenticatedBrowserApp(context, 3120);
  const { baseURL, cookies } = fixture;
  const { found } = await seedPublishedReports(fixture);
  const profile = await mkdtemp(join(tmpdir(), "lostlink-dialog-test-"));
  const browser = spawn(executable, ["--headless=new", "--no-first-run", "--no-default-browser-check",
    "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { windowsHide: true, stdio: "ignore" });
  let socket;
  try {
    let port;
    for (let attempt = 0; attempt < 100; attempt++) {
      try { port = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]; break; }
      catch { await delay(100); }
    }
    assert.ok(port, "Browser debugging endpoint did not start.");
    const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, { once: true }); socket.addEventListener("error", reject, { once: true }); });
    let id = 0;
    const pending = new Map();
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      const entry = pending.get(message.id);
      if (entry) { pending.delete(message.id); if (message.error) entry.reject(new Error(message.error.message)); else entry.resolve(message.result); }
    });
    function send(method, params = {}) {
      return new Promise((resolve, reject) => { const requestId = ++id; pending.set(requestId, { resolve, reject }); socket.send(JSON.stringify({ id: requestId, method, params })); });
    }
    async function evaluate(expression) {
      const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
      return result.result.value;
    }
    async function until(expression, label) {
      for (let attempt = 0; attempt < 120; attempt++) {
        if (await evaluate(expression)) return;
        await delay(150);
      }
      assert.fail(label);
    }
    await send("Page.enable");
    await send("Page.bringToFront");
    await send("Network.setCookies", { cookies });
    await send("Page.navigate", { url: `${baseURL}/discover?q=headphones` });
    await until("document.readyState === 'complete' && !!document.querySelector('.discover-heading button')", "Discover did not load");
    const matchesLink = 'nav[aria-label="Discover views"] a[href="/discover?type=matches"]';
    await until(`!!document.querySelector(${JSON.stringify(matchesLink)})`, "My matches tab did not load");
    await evaluate(`document.querySelector(${JSON.stringify(matchesLink)}).click()`);
    await until("document.querySelector('.discover-empty h2')?.textContent === 'You have no open lost reports'", "Matches empty state did not appear");
    const browseFound = ".discover-match-note a[href='/discover?type=found']";
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(browseFound)})?.textContent`), "Browse found items");

    const member = await fixture.db.collection("user").findOne({ email: fixture.credentials.email });
    assert.ok(member);
    const similarLost = {
      ...found, _id: randomUUID(), type: "lost", ownerId: String(member._id), moderation: "pending",
      title: "My over-ear headphones",
    };
    const unrankedLost = { ...similarLost, _id: randomUUID(), title: "Water bottle", description: "Turquoise with a flip lid." };
    const unrankedFound = { ...found, _id: randomUUID(), title: "Insulated flask", description: "Cylindrical vacuum thermos." };
    await fixture.db.collection("reports").insertMany([similarLost, unrankedLost, unrankedFound]);
    await send("Page.navigate", { url: `${baseURL}/discover?type=matches` });
    await until("document.readyState === 'complete' && !!document.querySelector('.discover-match .discover-item-button')", "Found item match did not appear");
    assert.equal(await evaluate(`document.getElementById('lost-${similarLost._id}').textContent`), "My over-ear headphones");
    assert.equal(await evaluate(`document.getElementById('lost-${unrankedLost._id}').closest('section').querySelector('.discover-match-note').textContent`), "No possible matches yet.");
    assert.equal(await evaluate("document.querySelector('.discover-match-reasons').textContent.includes('Similar title')"), true);
    for (const width of [390, 320, 1280]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 850, deviceScaleFactor: 1, mobile: width < 500 });
      await until("document.documentElement.scrollWidth <= document.documentElement.clientWidth", 'My matches overflows at ' + width);
    }
    await evaluate("document.querySelector('.discover-item-button').click()");
    await until(`!!document.querySelector('dialog[open] a[href="/claims/${found._id}"]')`, 'Found item has no claim button');
    await evaluate("document.querySelector('dialog[open] button[aria-label=\"Close dialog\"]').click()");
    await until("!document.querySelector('dialog[open]')", "Matched item dialog did not close");
    await evaluate(`document.querySelector(${JSON.stringify(browseFound)}).click()`);
    const flaskButton = 'button[aria-label="View item: Insulated flask"]';
    await until(`location.search === '?type=found' && !!document.querySelector(${JSON.stringify(flaskButton)})`, 'Browse found items did not show the flask');
    for (const width of [1280, 320]) {
      await send("Emulation.setDeviceMetricsOverride", { width, height: 850, deviceScaleFactor: 1, mobile: width < 500 });
      await evaluate("document.querySelector('.discover-search input').focus()");
      assert.equal(await evaluate("getComputedStyle(document.querySelector('.discover-search')).outlineColor"), "rgb(23, 25, 22)");
      assert.equal(await evaluate("getComputedStyle(document.activeElement).outlineStyle"), "none");
    }
    await send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }] });
    assert.equal(await evaluate("matchMedia('(forced-colors: active)').matches && getComputedStyle(document.querySelector('.discover-search')).outlineStyle === 'solid'"), true);
    await send("Emulation.setEmulatedMedia", { features: [] });
    await evaluate(`document.querySelector(${JSON.stringify(flaskButton)}).click()`);
    const directClaim = `dialog[open] a[href="/claims/${unrankedFound._id}"]`;
    await until(`!!document.querySelector(${JSON.stringify(directClaim)})`, 'Unmatched item has no claim button');
    await evaluate(`document.querySelector(${JSON.stringify(directClaim)}).click()`);
    await until("!!document.querySelector('.claim-form')", 'Claim proof page did not open');
    assert.equal(await evaluate("document.querySelector('.claim-item-summary h2').textContent"), 'Insulated flask');
    assert.equal(await evaluate("document.querySelectorAll('.claim-form textarea[required]').length"), 2);
    assert.equal(await evaluate("!!document.querySelector('.claim-confirmation input[required]')"), true);
    assert.equal(await evaluate("!document.querySelector('.claim-preview-banner')"), true);
    assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.claim-form textarea'), field => [
      field.labels[0].innerText, document.getElementById(field.getAttribute('aria-describedby')).innerText, field.minLength, field.maxLength,
    ])`), [
      ["Describe a unique identifying detail (required)", "10–1,500 characters", 10, 1500],
      ["When and where did you last have this item? (required)", "10–1,500 characters", 10, 1500],
      ["Additional proof or context (optional)", "Up to 1,500 characters", -1, 1500],
    ]);
    for (const width of [1280, 390, 320]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 850, deviceScaleFactor: 1, mobile: width < 500 });
      await delay(150);
      assert.equal(await evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), true, 'Claim page overflows at ' + width);
    }
    await evaluate("document.querySelector('[name=identifyingDetail]').focus()");
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    assert.equal(await evaluate("document.activeElement.name"), "circumstances");
    assert.equal(await evaluate("getComputedStyle(document.activeElement).outlineColor"), "rgb(23, 25, 22)");
    await send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }] });
    assert.equal(await evaluate("matchMedia('(forced-colors: active)').matches && getComputedStyle(document.activeElement).outlineStyle === 'solid'"), true);
    await send("Emulation.setEmulatedMedia", { features: [] });

    async function fillAnswer(name, value) {
      await evaluate(`(() => {
        const field = document.querySelector('[name=${name}]');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, ${JSON.stringify(value)});
        field.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
    }
    const circumstances = "I last had it in the library yesterday afternoon.";
    await fillAnswer("identifyingDetail", "    short    ");
    await fillAnswer("circumstances", circumstances);
    await evaluate("document.querySelector('.claim-confirmation input').click()");
    await evaluate("document.querySelector('.claim-form').requestSubmit()");
    await until("document.querySelector('.claim-form [role=alert]')?.textContent.includes('Describe an identifying detail')", 'Trimmed short answer did not show its validation error');
    assert.equal(await evaluate("document.querySelector('[name=circumstances]').value"), circumstances);

    const identifyingDetail = "A small blue sticker is hidden under the base.";
    await fillAnswer("identifyingDetail", identifyingDetail);
    await evaluate("document.querySelector('.claim-form').requestSubmit()");
    await until("document.querySelector('.claim-privacy')?.textContent.includes('Your claim is pending')", 'Submitted claim did not show its pending status');
    const saved = await fixture.db.collection('claims').findOne({ reportId: unrankedFound._id });
    assert.equal(saved?.status, 'pending');
    assert.equal(saved.identifyingDetail, identifyingDetail);
    await send('Page.navigate', { url: `${baseURL}/discover?q=camera` });
    await until("document.readyState === 'complete' && !!document.querySelector('.discover-item-button')", 'Lost item did not load');
    await delay(1200);
    await evaluate("document.querySelector('.discover-item-button').click()");
    await until("!!document.querySelector('dialog[open]')", 'Lost item did not open');
    assert.equal(await evaluate("!!document.querySelector('dialog[open] a[href^=\"/claims/\"]')"), false, 'Lost items must not have claim buttons');
  } finally {
    socket?.close();
    browser.kill();
    await new Promise((resolve) => { if (browser.exitCode !== null) resolve(); else browser.once("exit", resolve); });
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
