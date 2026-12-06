// Combined map layer WebGL checks. Chrome is required; no npm packages or server.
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'citybuilder-overlays-'));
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
    const output = process.env.RENDER_OUTPUT || '/tmp/citybuilder-overlays';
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
    await evaluate(`(() => {
      const game = CityBuilder.game;
      window.layerFixture = mode => {
        renderFixture('oceanic', 42, false);
        for (const cell of game.sim.grid.flat()) Object.assign(cell, {terrain: 'grass', elevation: 1, building: null});
        game.sim.recomputeFields();
        for (const cell of game.sim.grid.flat()) {
          const u = Math.max(0, Math.min(1, (cell.x - 6) / 11));
          const v = Math.max(0, Math.min(1, (cell.y - 6) / 11));
          Object.assign(cell, {
            ground: u * 2, surface: cell.y < 10 ? 0 : (cell.y - 9) / 10,
            waterQuality: cell.y < 14 ? 100 : 15, snow: cell.x < 10 && cell.y < 10 ? 1.4 : 0,
            heat: u * 14 - 6, pollution: v * 12, greenery: u * 10, biodiversity: v * 14,
            transitAccess: u * 8, parkingShort: Math.round(v * 25),
          });
        }
        game._setOverlay(mode);
        const view = game.renderer;
        view.zoom = view.targetZoom = 0.95;
        view.targetPan.set(0, 0, -2); view.panTarget.copy(view.targetPan);
        view.render(1 / 60, 0);
      };
    })()`);
    for (const mode of ['water', 'climate', 'nature', 'mobility']) {
      await evaluate(`layerFixture('${mode}')`);
      await evaluate(`document.querySelector('.ov-btn[data-ov="${mode}"]').click()`);
      await delay(150);
      const state = await evaluate(`(() => {
        const game = CityBuilder.game, view = game.renderer;
        return {
          active: document.querySelectorAll('.ov-btn.active').length,
          selected: document.querySelector('.ov-btn.active').dataset.ov,
          marks: view.overlayMarks.visible, kind: view.overlayMarks.material.uniforms.kind.value,
          programs: view.renderer.info.programs.map(p => p.diagnostics?.runnable !== false),
          contextLost: view.renderer.getContext().isContextLost(),
          buttons: document.querySelectorAll('.ov-btn').length,
          legend: document.getElementById('overlay-legend').textContent,
        };
      })()`);
      assert.equal(state.buttons, 10);
      assert.equal(state.active, 1);
      assert.equal(state.selected, mode);
      assert.ok(state.marks && state.kind > 0 && !state.contextLost && state.programs.every(Boolean));
      await screenshot(path.join(output, mode + '-overview.png'));
      const point = await evaluate('screenTile(11, 11)');
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      await delay(50);
      assert.ok((await evaluate('document.getElementById("overlay-readout").textContent')).includes('Tile (11, 11)'));
      await evaluate(`(() => {const view = CityBuilder.game.renderer;view.zoom = view.targetZoom = 1.65;view.render(1 / 60, 0);})()`);
      await screenshot(path.join(output, mode + '-detail.png'));
    }
    const pollutionInk = await evaluate(`(() => {
      const game = CityBuilder.game, view = game.renderer;
      game._setOverlay('climate');
      const sample = pollution => {
        for (const cell of game.sim.grid.flat()) { cell.heat = 0; cell.pollution = pollution; }
        view.syncSimulation(game.sim); view.render(1 / 60, 0);
        const gl = view.renderer.getContext(), point = screenTile(11, 11);
        const pixels = new Uint8Array(80 * 80 * 4);
        gl.readPixels(Math.round(point.x) - 40, gl.drawingBufferHeight - Math.round(point.y) - 40,
          80, 80, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        let total = 0;
        for (let i = 0; i < pixels.length; i += 4) total += (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
        return total / (80 * 80);
      };
      return { clear: sample(0), light: sample(3), heavy: sample(12) };
    })()`);
    assert.ok(pollutionInk.clear > pollutionInk.light && pollutionInk.light > pollutionInk.heavy + 10,
      'More pollution must create more visible ink, not just equally dark stripes at a different frequency: ' + JSON.stringify(pollutionInk));
    await evaluate("renderFixture('oceanic')");
    for (const mode of ['water', 'climate', 'nature', 'mobility']) {
      await evaluate(`(() => {
        const game = CityBuilder.game, view = game.renderer;
        game._setOverlay('${mode}');
        view.zoom = view.targetZoom = 0.95;
        view.targetPan.set(0, 0, -2); view.panTarget.copy(view.targetPan);
        view.render(1 / 60, 0);
      })()`);
      await screenshot(path.join(output, mode + '-town.png'));
    }
    for (const [alias, id] of Object.entries(await evaluate('CityBuilder.OVERLAY_ALIASES'))) {
      await evaluate(`CityBuilder.game._setOverlay(${JSON.stringify(alias)})`);
      assert.equal(await evaluate('CityBuilder.game.renderer.overlayMode'), id);
      assert.equal(await evaluate('document.querySelector(".ov-btn.active").dataset.ov'), id);
    }
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await evaluate(`layerFixture('water'); document.body.classList.add('panels-open')`);
    await screenshot(path.join(output, 'water-mobile.png'));
    assert.equal(await evaluate('document.getElementById("left-panel").scrollWidth <= document.getElementById("left-panel").clientWidth'), true);
    await evaluate("CityBuilder.game._setOverlay('none')");
    assert.equal(await evaluate('CityBuilder.game.renderer.overlayMarks.visible'), false);
    assert.equal(exceptions.length, 0, JSON.stringify(exceptions));
    assert.equal(errors.length, 0, errors.join('\n'));
    console.log(`Combined layer checks passed: WebGL shaders, four grouped views, ten buttons, hover readings, legacy links and mobile legend. Screenshots: ${output}`);
  } finally {
    chrome.kill('SIGTERM');
    await Promise.race([new Promise(resolve => chrome.once('exit', resolve)), delay(1000)]);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
