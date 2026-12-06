// Optional offline browser checks. Chrome is required; no npm packages or server.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '..');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const url = pathToFileURL(root + path.sep).href.replace(/\/$/, '');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'citybuilder-advisors-'));
  const chrome = spawn(process.env.CHROME_PATH || '/usr/bin/google-chrome', [
    '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking',
    '--disable-sync', '--no-first-run', '--no-default-browser-check', '--remote-debugging-pipe',
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--window-size=1440,1100', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  let launchError;
  chrome.on('error', error => { launchError = error; });
  try {
    let nextId = 0;
    const pending = new Map(), exceptions = [];
    let diagnostics = '';
    chrome.stderr.on('data', chunk => { diagnostics = (diagnostics + chunk.toString()).slice(-4000); });
    const fail = error => {
      launchError = error;
      for (const request of pending.values()) { clearTimeout(request.timer); request.reject(error); }
      pending.clear();
    };
    chrome.stdio[3].on('error', fail);
    chrome.stdio[4].on('error', fail);
    chrome.on('exit', code => fail(new Error(`Chrome exited (${code}). ${diagnostics}`)));

    let buffer = '', sessionId;
    chrome.stdio[4].on('data', chunk => {
      buffer += chunk.toString();
      let boundary;
      while ((boundary = buffer.indexOf('\0')) >= 0) {
        const raw = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 1);
        if (!raw) continue;
        const message = JSON.parse(raw);
        if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails);
        if (!message.id) continue;
        const request = pending.get(message.id);
        if (!request) continue;
        pending.delete(message.id);
        clearTimeout(request.timer);
        if (message.error) request.reject(new Error(JSON.stringify(message.error))); else request.resolve(message.result);
      }
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      if (launchError) { reject(launchError); return; }
      const id = ++nextId;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}. Chrome may be unavailable in this sandbox.`)); }, 15000);
      pending.set(id, { resolve, reject, timer });
      chrome.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    });
    const target = await send('Target.createTarget', {url: 'about:blank'});
    sessionId = (await send('Target.attachToTarget', {targetId: target.targetId, flatten: true})).sessionId;
    const evaluate = async expression => {
      const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    };
    const waitFor = async expression => {
      for (let attempt = 0; attempt < 200; attempt++) {
        if (await evaluate(expression)) return;
        await delay(50);
      }
      throw new Error(`Timed out waiting for ${expression}`);
    };
    const screenshot = async file => {
      const layout = await send('Page.getLayoutMetrics');
      const size = layout.cssContentSize;
      const shot = await send('Page.captureScreenshot', { captureBeyondViewport: true, clip: {x: 0, y: 0, width: size.width, height: size.height, scale: 1} });
      fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
    };
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: `${url}/index.html?nohelp` });
    await waitFor('Boolean(window.CityBuilder?.game)');
    await evaluate(`(() => {
      const CB = window.CityBuilder, game = CB.game;
      game.setSpeed(0);
      game.sim = new CB.CitySimulation({size: 12, seed: 42, climate: 'arid'});
      game.cityId = null;
      for (const c of game.sim.grid.flat()) Object.assign(c, {terrain: 'grass', elevation: 1,
        building: null, surface: 0, ground: 1.4});
      for (let x = 4; x < 7; x++) Object.assign(game.sim.grid[x][4], {building: 'residential', level: 2});
      game.sim.grid[5][5].building = 'road';
      game.sim.grid[4][5].building = 'solar';
      game.sim.grid[6][5].building = 'water_pump';
      game.sim.recomputeFields();
      game.sim.advisors = new CB.AdvisorCouncil(game.sim);
      game.sim.grid[4][5].damage = 1;
      game.sim.month++;
      game.sim.recomputeFields(); game.sim.advisors.review(game.sim);
      game._refreshCity(); game.setSpeed(1); game.advisorPanel.maybeBrief();
    })()`);
    assert.equal(await evaluate('document.querySelector("#advisor-modal").classList.contains("hidden")'), false);
    assert.match(await evaluate('document.querySelector("#advisor-modal-title").textContent'), /power/);
    assert.equal(await evaluate('document.querySelectorAll("#advisor-portrait svg").length'), 1);
    assert.equal(await evaluate('document.activeElement.getAttribute("role")'), 'dialog');
    const month = await evaluate('CityBuilder.game.sim.month');
    await delay(3100);
    assert.equal(await evaluate('CityBuilder.game.sim.month'), month, 'briefings pause the real game loop');
    await screenshot('/tmp/citybuilder-advisor-desktop.png');
    await evaluate('document.querySelector("#btn-advisor-map").click()');
    assert.equal(await evaluate('CityBuilder.game.renderer.overlayMode'), 'utilities');
    assert.equal(await evaluate('Boolean(CityBuilder.game.inspectedTile)'), true);
    assert.equal(await evaluate('CityBuilder.game.activeTool'), 'inspect');
    await evaluate('CityBuilder.game.setSpeed(0); document.querySelector("#btn-council").click()');
    assert.equal(await evaluate('document.querySelectorAll(".council-member").length'), 10);
    await evaluate('document.querySelector("button[data-advisor=energy] svg path").dispatchEvent(new MouseEvent("click",{bubbles:true}))');
    assert.equal(await evaluate('CityBuilder.game.advisorPanel.filter'), 'energy', 'clicking a portrait selects its advisor');
    assert.equal(await evaluate('[...document.querySelectorAll(".council-report")].every(b => CityBuilder.game.sim.advisors.history.find(r=>r.id===b.dataset.report).advisor === "energy")'), true);
    await evaluate('document.querySelector("#council-auto").click()');
    assert.equal(await evaluate('CityBuilder.game.sim.advisors.autoBriefings'), false);
    assert.equal(await evaluate('(() => {const c=new CityBuilder.CitySimulation();return c.deserialize(CityBuilder.game.sim.serialize()) && !c.advisors.autoBriefings})()'), true);
    await evaluate('document.querySelector(".council-report").click()');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    assert.equal(await evaluate('document.querySelector("#advisor-modal").contains(document.activeElement)'), true);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    assert.equal(await evaluate('document.querySelector("#advisor-modal").classList.contains("hidden")'), true);
    assert.equal(await evaluate('document.querySelector("#council-modal").contains(document.activeElement)'), true, 'closing a briefing returns focus to the council');
    await evaluate(`(() => {
      const game = CityBuilder.game;
      document.querySelector('#btn-close-council').click();
      game.sim.money = 20; game.sim.stats.netIncome = -100;
      game.sim.month++; game.sim.advisors.review(game.sim);
      game.advisorPanel.openReport(game.sim.advisors.history.find(r=>r.key==='budget').id);
      document.querySelector('#btn-advisor-map').click();
    })()`);
    assert.equal(await evaluate('document.querySelector("#budget-modal").classList.contains("hidden")'), false);
    await evaluate(`document.querySelector('#btn-close-budget').click(); CityBuilder.game.advisorPanel.openReport(CityBuilder.game.sim.advisors.history[0].id)`);
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await delay(100);
    assert.equal(await evaluate('document.querySelector("#advisor-modal .modal-box").scrollWidth <= document.querySelector("#advisor-modal .modal-box").clientWidth'), true, 'mobile briefing fits the screen');
    await screenshot('/tmp/citybuilder-advisor-mobile.png');
    await evaluate('document.querySelector("#btn-close-advisor").click(); document.querySelector("#btn-council").click()');
    assert.equal(await evaluate('document.querySelector("#council-modal .modal-box").scrollWidth <= document.querySelector("#council-modal .modal-box").clientWidth'), true, 'mobile council fits the screen');
    await screenshot('/tmp/citybuilder-council-mobile.png');
    await send('Emulation.setDeviceMetricsOverride', { width: 1080, height: 1100, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `${url}/assets/advisors-gallery.html` });
    await waitFor('Boolean(window.CityBuilder?.ADVISORS) && document.querySelectorAll("#gallery svg").length === CityBuilder.ADVISORS.length * Object.keys(CityBuilder.CLIMATES).length');
    await screenshot('/tmp/citybuilder-advisors-gallery.png');
    assert.equal(exceptions.length, 0, JSON.stringify(exceptions));
    console.log('Advisor browser checks passed: automatic briefing, pause, map and budget links, roster filters, saved preferences, keyboard focus, 390px layouts, 60 climate portraits.');
    console.log('Screenshots: /tmp/citybuilder-advisor-desktop.png, /tmp/citybuilder-advisor-mobile.png, /tmp/citybuilder-council-mobile.png, /tmp/citybuilder-advisors-gallery.png');
  } finally {
    chrome.kill('SIGTERM');
    // Chrome can still be releasing profile files immediately after SIGTERM.
    await Promise.race([new Promise(resolve => chrome.once('exit', resolve)), delay(1000)]);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
