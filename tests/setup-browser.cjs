// Responsive setup dialog checks. Chrome is required; no npm packages or server.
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'citybuilder-setup-'));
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
    const pending = new Map(), exceptions = [], errors = [];
    const output = process.env.RENDER_OUTPUT || '/tmp/citybuilder-setup';
    fs.mkdirSync(output, { recursive: true });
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
        if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') errors.push(message.params.args.map(a => a.value || a.description).join(' '));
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
      const game = CityBuilder.game;
      game.setSpeed(0);
      window.setupEntries = [];
      CityBuilder.CityStorage.list = () => window.setupEntries;
      game._saveCity = () => true;
      window.setupFixture = (count, climate, view) => {
        window.setupEntries = Array.from({ length: count }, (_, i) => ({
          id: 'fixture-' + i, name: 'Saved valley ' + i + ' with a long name', climate,
          size: 44, year: 123, month: 12, population: 99999, savedAt: '2026-12-05T12:00:00Z',
        }));
        game._openSetupModal();
        document.getElementById('climate-select').value = climate;
        document.getElementById('climate-select').dispatchEvent(new Event('change'));
        game._setSetupView(view);
      };
      window.setupBounds = () => {
        const box = document.querySelector('.setup-box'), b = box.getBoundingClientRect();
        const outside = [...box.querySelectorAll('h2, p, img, button, input, select, label')]
          .filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
          .filter(el => {
            const r = el.getBoundingClientRect();
            return r.top < b.top || r.left < b.left || r.bottom > b.bottom + 1 || r.right > b.right + 1;
          }).map(el => el.id || el.textContent);
        return {
          boxFits: b.top >= 0 && b.left >= 0 && b.bottom <= innerHeight && b.right <= innerWidth,
          noOverflow: box.scrollHeight <= box.clientHeight + 1 && box.scrollWidth <= box.clientWidth + 1,
          outside,
          launchVisible: document.getElementById('btn-launch-valley').getClientRects().length > 0,
        };
      };
    })()`);
    for (const [width, height] of [[1920,1080], [1440,900], [1280,800], [1024,768], [800,600],
      [760,840], [601,821], [600,800], [390,844], [375,667], [320,568], [320,480],
      [844,390], [568,320], [320,320]]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      const climates = await evaluate('Object.keys(CityBuilder.CLIMATES)');
      for (const climate of climates) {
        for (const count of [0, 100]) {
          await evaluate(`setupFixture(${count}, ${JSON.stringify(climate)}, 'new')`);
          const layout = await evaluate('setupBounds()');
          assert.ok(layout.boxFits && layout.noOverflow && !layout.outside.length && layout.launchVisible,
            JSON.stringify({ width, height, climate, count, layout }));
        }
      }
      await evaluate("setupFixture(100, 'temperate', 'saved')");
      const saved = await evaluate('setupBounds()');
      assert.ok(saved.boxFits && saved.noOverflow && !saved.outside.length,
        JSON.stringify({ width, height, saved }));
      if ([[1440,900], [375,667], [568,320]].some(([w,h]) => w === width && h === height)) {
        await screenshot(path.join(output, `setup-saved-${width}x${height}.png`));
        await evaluate("CityBuilder.game._setSetupView('new')");
        await screenshot(path.join(output, `setup-new-${width}x${height}.png`));
      }
    }
    assert.equal(exceptions.length, 0, JSON.stringify(exceptions));
    assert.equal(errors.length, 0, errors.join('\n'));
    console.log(`Setup checks passed at 15 viewport sizes with all climates and 0/100 saves. Screenshots: ${output}`);
  } finally {
    chrome.kill('SIGTERM');
    await Promise.race([new Promise(resolve => chrome.once('exit', resolve)), delay(1000)]);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
