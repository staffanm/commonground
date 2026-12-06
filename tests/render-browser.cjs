// Real WebGL gameplay captures. Chrome is required; no npm packages or server.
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'citybuilder-render-'));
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
    const output = process.env.RENDER_OUTPUT || '/tmp/citybuilder-renders';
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
      ['help-modal','setup-modal','advisor-modal','council-modal','budget-modal'].forEach(id => game.dialogs.close(id));
      window.renderFixture = (climate, seed = 42, developed = true) => {
        const CB = CityBuilder, game = CB.game;
        game.sim = new CB.CitySimulation({ size: 24, seed, climate });
        game.cityId = null;
        if (developed) {
          const put = (x, y, building, level = 1) => Object.assign(game.sim.grid[x][y], {
            terrain: 'grass', elevation: 1, building, level, constructionTimer: 0,
            abandoned: false, ground: 1.2, surface: 0, snow: 0,
          });
          for (let x = 7; x <= 16; x++) for (let y = 7; y <= 16; y++) put(x, y, null);
          for (const y of [9, 12, 15]) for (let x = 7; x <= 16; x++) put(x, y, y === 12 ? 'avenue' : 'road');
          for (let y = 9; y <= 15; y++) put(7, y, 'road');
          for (let x = 8; x <= 15; x++) {
            put(x, 8, x === 12 ? 'park' : 'residential');
            put(x, 10, x === 12 ? 'botanical' : x % 3 ? 'residential' : 'commercial', 1);
            put(x, 11, x === 12 ? 'civic_hub' : 'mixed', x % 2 + 1);
            put(x, 13, x === 12 ? 'park' : 'residential', x % 3 + 1);
            put(x, 14, x % 2 ? 'commercial' : 'residential', 2);
            put(x, 16, x < 11 ? 'farm' : x < 13 ? 'allotment' : 'forest');
          }
          put(16, 10, 'solar'); put(16, 11, 'water_pump');
          put(16, 13, 'eco_industry', 2); put(16, 14, 'lodge');
        }
        game.sim.recomputeFields();
        game._setOverlay('none');
        game._refreshCity();
        const view = game.renderer;
        view.zoom = view.targetZoom;
        view.panTarget.copy(view.targetPan);
        view.render(1 / 60, 0);
      };
      window.renderCloseup = () => {
        const view = game.renderer;
        view.zoom = view.targetZoom = 1.65;
        view.targetPan.set(0, 0, -3); view.panTarget.copy(view.targetPan);
        view.render(1 / 60, 0);
      };
      window.screenTile = (x, y) => {
        const view = game.renderer, pos = view.gridToWorld(x, y), rect = view.renderer.domElement.getBoundingClientRect();
        const point = new THREE.Vector3(pos.x, view.getSurfaceY(x, y), pos.z).project(view.camera);
        return { x: rect.left + (point.x + 1) * rect.width / 2, y: rect.top + (1 - point.y) * rect.height / 2 };
      };
    })()`);
    // Canvas generation and texture sampling run in the actual browser here.
    const atlasCheck = await evaluate(`(() => {
      const a = CityBuilder.createTextures(), b = CityBuilder.createTextures();
      const result = Object.keys(CityBuilder.CLIMATES).map(id => {
        const key = 'terrain_' + id, canvas = a[key].image;
        return { id, width: canvas.width, height: canvas.height,
          deterministic: canvas.toDataURL() === b[key].image.toDataURL(),
          colors: new Set(canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data).size };
      });
      Object.values(a).forEach(t => t.dispose()); Object.values(b).forEach(t => t.dispose());
      return result;
    })()`);
    assert.ok(atlasCheck.every(a => a.deterministic && a.width === 512 && a.height === 256 && a.colors > 30));
    const captures = [];
    const climates = (process.env.RENDER_CLIMATES || 'mediterranean,oceanic,temperate,arid,equatorial,polar').split(',');
    for (const climate of climates) {
      await evaluate(`renderFixture('${climate}', 42, false)`);
      await delay(150);
      await screenshot(path.join(output, `${climate}-landscape.png`));
      await evaluate(`renderFixture('${climate}')`);
      await delay(150);
      await screenshot(path.join(output, `${climate}-town.png`));
      await evaluate('renderCloseup()');
      await delay(150);
      await screenshot(path.join(output, `${climate}-detail.png`));
      const info = await evaluate(`(() => {
        const view = CityBuilder.game.renderer;
        return { calls: view.renderer.info.render.calls, triangles: view.renderer.info.render.triangles,
          textures: view.renderer.info.memory.textures, lost: view.renderer.getContext().isContextLost() };
      })()`);
      assert.ok(!info.lost && info.triangles > 1000, climate);
      captures.push({ climate, ...info });
      console.log(`Captured ${climate}: landscape, town and detail`);
    }
    if (!process.env.RENDER_QUICK) {
      await evaluate("renderFixture('mediterranean', 1051); renderCloseup()");
      await delay(150);
      await screenshot(path.join(output, 'mediterranean-alternate-city.png'));
      for (const [climate, month] of [['temperate', 7], ['polar', 10]]) {
        await evaluate(`renderFixture('${climate}'); CityBuilder.game.sim.month = ${month}; CityBuilder.game.renderer.syncSimulation(CityBuilder.game.sim); CityBuilder.game._updateHUD(); renderCloseup()`);
        await delay(150);
        await screenshot(path.join(output, `${climate}-season.png`));
      }
      await evaluate("CityBuilder.game._setOverlay('utilities')");
      await delay(150);
      await screenshot(path.join(output, 'utilities-overlay.png'));
      assert.equal(await evaluate('CityBuilder.game.renderer.terrainMesh.material.map === null'), true);
      await evaluate("CityBuilder.game._setOverlay('none')");
      assert.equal(await evaluate('Boolean(CityBuilder.game.renderer.terrainMesh.material.map)'), true);
      await evaluate("renderFixture('mediterranean'); renderCloseup(); CityBuilder.game.setActiveTool('inspect')");
      const clickTile = async (x, y) => {
        const point = await evaluate(`screenTile(${x}, ${y})`);
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...point });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1, ...point });
        await delay(100);
      };
      await clickTile(11, 10);
      assert.deepEqual(await evaluate('CityBuilder.game.inspectedTile'), { x: 11, y: 10 });
      await screenshot(path.join(output, 'inspect-in-game.png'));
      await evaluate("CityBuilder.game.setActiveTool('road')");
      await clickTile(10, 7);
      assert.equal(await evaluate('CityBuilder.game.sim.grid[10][7].building'), 'road');
      await evaluate(`(() => {
        const view = CityBuilder.game.renderer;
        CityBuilder.game._clearInspector(); view.setHover(null, false);
        view.setCameraMode('persp'); view.zoom = view.targetZoom = 0.95;
        view.targetPan.set(0, 0, 0); view.panTarget.copy(view.targetPan);
        view.render(1 / 60, 0);
      })()`);
      await screenshot(path.join(output, 'perspective-in-game.png'));
      await evaluate("CityBuilder.game.renderer.setCameraMode('iso')");
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
      await evaluate("renderFixture('equatorial')");
      await delay(150);
      await screenshot(path.join(output, 'equatorial-mobile.png'));
    }
    assert.equal(exceptions.length, 0, JSON.stringify(exceptions));
    assert.equal(errors.length, 0, errors.join('\n'));
    fs.writeFileSync(path.join(output, 'metrics.json'), JSON.stringify(captures, null, 2));
    console.log(`Gameplay captures and WebGL checks passed. Screenshots: ${output}`);
  } finally {
    chrome.kill('SIGTERM');
    // Chrome can still be releasing profile files immediately after SIGTERM.
    await Promise.race([new Promise(resolve => chrome.once('exit', resolve)), delay(1000)]);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
