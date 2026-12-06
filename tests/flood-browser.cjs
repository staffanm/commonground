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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'citybuilder-flood-'));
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
        if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error')
          exceptions.push(message.params.args.map(arg => arg.value || arg.description).join(' '));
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
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}: ${params.expression?.slice(0, 100) || ''}. ${diagnostics}`)); }, 45000);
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
      // Draw a settled frame on demand; continuous software rendering needlessly stalls CDP.
      await evaluate(`(() => {
        const game = CityBuilder.game, view = game.renderer;
        game._measureViewInsets();
        view.panTarget.copy(view.targetPan); view.zoom = view.targetZoom; view.yaw = view.targetYaw;
        view.render(0, 0);
      })()`);
      const layout = await send('Page.getLayoutMetrics');
      const size = layout.cssContentSize;
      const shot = await send('Page.captureScreenshot', { captureBeyondViewport: true, clip: {x: 0, y: 0, width: size.width, height: size.height, scale: 1} });
      fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
    };
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `
      window.requestAnimationFrame = () => 0;
      window.addEventListener('DOMContentLoaded', () => { CityBuilder.GRID_SIZE = 12; });
    ` });
    await send('Page.navigate', { url: `${url}/index.html?nohelp` });
    await waitFor('Boolean(window.CityBuilder?.game)');
    const initialViewport = await evaluate('({width:innerWidth,height:innerHeight})');
    console.log('Game ready; creating and reloading flood and fire damage.');
    await evaluate(`(() => {
      const CB = CityBuilder, game = CB.game;
      game.setSpeed(0);
      game.sim = new CB.CitySimulation({size:12,seed:42});
      for(const c of game.sim.grid.flat()) Object.assign(c, {
        terrain:'grass',elevation:1,building:null,surface:0,ground:1.4,snow:0,damage:0
      });
      for(const [x,y] of [[4,4],[5,4],[8,7],[9,7]]) Object.assign(game.sim.grid[x][y],{
        building:'residential',level:2,surface:1.1
      });
      Object.assign(game.sim.grid[3][4],{building:'road'});
      game.sim.month=5;game.sim._runoffTicks=CB.WATER.settleTicks;
      game.sim.recomputeFields();game.sim.advisors=new CB.AdvisorCouncil(game.sim);
      game.sim.stepMonth();
      for (const c of game.sim.grid.flat()) c.fireRisk = 0;
      for (const [x,y] of [[7,5],[8,5]]) Object.assign(game.sim.grid[x][y], {
        terrain:'old_forest',building:'forest',maturity:3,fireRisk:1,ground:0.1
      });
      game.sim._stepRecovery();game.sim.recomputeFields();
      game.sim.advisors.lastReviewMonth--;game.sim.advisors.review(game.sim);
      const save=game.sim.serialize(); game.sim.deserialize(save);
      game._refreshCity();
      game._setOverlay('none');
      game.renderer.focusTiles(game.sim.getRecentIncidentSites());
    })()`);
    assert.equal(await evaluate('CityBuilder.game.renderer.recentIncidentRoot.visible'), true);
    assert.equal(await evaluate('CityBuilder.game.renderer.recentIncidentSites.length'), 6);
    assert.equal(await evaluate('CityBuilder.game.renderer.recentIncidentRoot.children[0].material.depthTest'), true);
    assert.equal(await evaluate('CityBuilder.game.renderer.recentIncidentRoot.userData.flames.sites.length'), 6);
    assert.match(await evaluate('document.querySelector("#recent-incident-key").textContent'), /Flooded · 4 tiles.*Burned · 2 tiles/);
    const clickRecent = async kind => {
      const point = await evaluate(`(() => {
        const button=document.querySelector('#recent-incident-key [data-incident-kind="${kind}"]');
        button.scrollIntoView({block:'center'});
        const r=button.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};
      })()`);
      await send('Input.dispatchMouseEvent', {...point,type:'mousePressed',button:'left',clickCount:1});
      await send('Input.dispatchMouseEvent', {...point,type:'mouseReleased',button:'left',clickCount:1});
    };
    const beforeJump = await evaluate('CityBuilder.game.sim.serialize()');
    await evaluate('CityBuilder.game.setActiveTool("road")');
    await clickRecent('flood');
    assert.deepEqual(await evaluate('CityBuilder.game.renderer.targetPan.toArray()'), [-3,0,-3]);
    assert.equal(await evaluate('CityBuilder.game.activeTool'), 'inspect');
    const floodZoom = await evaluate('CityBuilder.game.renderer.targetZoom');
    await clickRecent('fire');
    assert.deepEqual(await evaluate('CityBuilder.game.renderer.targetPan.toArray()'), [3,0,-1]);
    assert.ok(await evaluate('CityBuilder.game.renderer.targetZoom') > 0);
    await evaluate('document.querySelector("#recent-incident-key [data-incident-kind=all]").focus()');
    assert.equal(await evaluate('document.activeElement.dataset.incidentKind'), 'all');
    await send('Input.dispatchKeyEvent', {type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'});
    await send('Input.dispatchKeyEvent', {type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    assert.deepEqual(await evaluate('CityBuilder.game.renderer.targetPan.toArray()'), [2,0,0]);
    assert.equal(await evaluate('CityBuilder.game.sim.serialize()'), beforeJump, 'centering is read-only');
    await delay(1200);
    await screenshot('/tmp/citybuilder-incidents-regular.png');
    fs.copyFileSync('/tmp/citybuilder-incidents-regular.png', '/tmp/citybuilder-incidents-natural-receded.png');
    // Capture a storm peak as well as the mostly drained state saved by the monthly flow pass.
    await evaluate(`(() => {
      const game = CityBuilder.game;
      for (const site of game.sim.getRecentIncidentSites().filter(site=>site.kind==='flood'))
        game.sim.grid[site.x][site.y].surface = 0.9;
      game.renderer.syncSimulation(game.sim);
    })()`);
    await screenshot('/tmp/citybuilder-incidents-natural.png');
    await evaluate(`(() => {
      const game = CityBuilder.game;
      game._inspectTile({x:7,y:5});
    })()`);
    assert.match(await evaluate('document.querySelector("#inspector-body").textContent'), /Burned · Y1 M6/);
    await evaluate(`CityBuilder.game.advisorPanel.openReport(CityBuilder.game.sim.advisors.history.find(r=>r.key==='flood').id)`);
    console.log('Opening the recorded flood locations.');
    assert.equal(await evaluate('document.querySelector("#btn-advisor-map").textContent.trim()'), 'Show 4 flooded tiles');
    await evaluate('document.querySelector("#btn-advisor-map").click()');
    assert.equal(await evaluate('CityBuilder.game.renderer.overlayMode'), 'none');
    assert.equal(await evaluate('CityBuilder.game.renderer.incidentSites.length'), 4);
    assert.equal(await evaluate('CityBuilder.game.renderer.incidentCutaway'), true);
    assert.match(await evaluate('document.querySelector("#incident-diagnosis").textContent'), /still flooded|flood has receded/);
    assert.doesNotMatch(await evaluate('document.querySelector("#incident-recommendation").textContent'), /pumps/);
    assert.equal(await evaluate('CityBuilder.game.renderer.incidentRoot.visible'), true);
    assert.match(await evaluate('document.querySelector("#incident-title").textContent'), /1 of 4/);
    assert.match(await evaluate('document.querySelector("#incident-detail").textContent'), /Year 1, month 6.*Peak depth 1.10/);
    assert.match(await evaluate('document.querySelector("#inspector-body").textContent'), /Reported flood damage.*1.10/);
    assert.equal(await evaluate('CityBuilder.game.sim.grid[4][4]._floodPeak === undefined'), true, 'markers work after reload');
    const showFloodToast = async () => evaluate(`(() => {
      const game = CityBuilder.game;
      game.showToast('🌧️ Runoff flooding — 9 buildings or roads flooded where water collected. Repairs cost $46. Pools and damp ground show recent flood sites; open the flood report to inspect every site.');
      clearTimeout(game.toastTimer);
    })()`);
    const checkNotices = async (sidebars = true) => {
      const bounds = await evaluate(`(() => {
        const rect = id => {const r=document.getElementById(id).getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom}};
        const next=document.getElementById('btn-incident-next').getBoundingClientRect();
        const hit=document.elementFromPoint(next.x+next.width/2,next.y+next.height/2);
        return {banner:rect('map-incident'),toast:rect('toast'),header:rect('top-bar'),
          left:rect('left-panel'),right:rect('right-panel'),width:innerWidth,
          clickable:hit?.closest('button')?.id==='btn-incident-next'};
      })()`);
      assert.ok(bounds.toast.top >= bounds.banner.bottom + 7, JSON.stringify(bounds));
      assert.ok(bounds.banner.top >= bounds.header.bottom, JSON.stringify(bounds));
      for (const box of [bounds.banner, bounds.toast]) {
        assert.ok(box.left >= 0 && box.right <= bounds.width, JSON.stringify(bounds));
        if (sidebars) assert.ok(box.left >= bounds.left.right && box.right <= bounds.right.left, JSON.stringify(bounds));
      }
      assert.equal(bounds.clickable, true, 'notifications do not intercept report controls');
    };
    await showFloodToast(); await checkNotices();
    const nextPoint = await evaluate(`(() => {const r=document.getElementById('btn-incident-next').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await send('Input.dispatchMouseEvent', {...nextPoint,type:'mousePressed',button:'left',clickCount:1});
    await send('Input.dispatchMouseEvent', {...nextPoint,type:'mouseReleased',button:'left',clickCount:1});
    assert.deepEqual(await evaluate('CityBuilder.game.inspectedTile'), {x:5,y:4}, 'actual pointer clicks work while the toast is visible');
    await evaluate('document.querySelector("#btn-incident-prev").click()');
    await screenshot('/tmp/citybuilder-notices-desktop.png');
    await send('Emulation.setDeviceMetricsOverride', {width:1024,height:768,deviceScaleFactor:1,mobile:false});
    await delay(100); await checkNotices();
    await send('Emulation.setDeviceMetricsOverride', {...initialViewport,deviceScaleFactor:1,mobile:false});
    await evaluate('document.getElementById("toast").classList.add("hidden")');
    await delay(1200);
    await screenshot('/tmp/citybuilder-flood-desktop.png');
    await evaluate('document.querySelector("#btn-incident-next").click()');
    assert.deepEqual(await evaluate('CityBuilder.game.inspectedTile'), {x:5,y:4});
    assert.match(await evaluate('document.querySelector("#incident-title").textContent'), /2 of 4/);
    await evaluate('document.querySelector("#btn-incident-prev").click();document.querySelector("#btn-incident-prev").click()');
    assert.deepEqual(await evaluate('CityBuilder.game.inspectedTile'), {x:9,y:7});
    await evaluate('document.querySelector("#btn-incident-all").click()');
    await evaluate('CityBuilder.game._inspectTile({x:4,y:4})');
    assert.equal(await evaluate('CityBuilder.game.activeIncident.index'), 0);
    await evaluate('document.querySelector("#btn-incident-close").click()');
    assert.equal(await evaluate('CityBuilder.game.renderer.incidentRoot.visible'), false);
    assert.equal(await evaluate('CityBuilder.game.renderer.recentIncidentRoot.visible'), true, 'dismissing a report keeps recent map markers');
    assert.equal(await evaluate('document.querySelector("#map-incident").classList.contains("hidden")'), true);
    await evaluate(`CityBuilder.game.advisorPanel.openReport(CityBuilder.game.sim.advisors.history.find(r=>r.key==='fire').id)`);
    assert.equal(await evaluate('document.querySelector("#btn-advisor-map").textContent.trim()'), 'Show 2 burned tiles');
    await evaluate('document.querySelector("#btn-advisor-map").click()');
    assert.equal(await evaluate('CityBuilder.game.renderer.overlayMode'), 'none');
    assert.equal(await evaluate('CityBuilder.game.renderer.incidentKind'), 'fire');
    assert.equal(await evaluate('CityBuilder.game.renderer.incidentSites.length'), 2);
    assert.match(await evaluate('document.querySelector("#incident-title").textContent'), /Fire damage · 1 of 2/);
    assert.match(await evaluate('document.querySelector("#inspector-body").textContent'), /Reported fire damage/);
    assert.doesNotMatch(await evaluate('document.querySelector("#incident-detail").textContent'), /Older report/);
    await delay(1200);
    await screenshot('/tmp/citybuilder-fire-desktop.png');
    await evaluate('document.querySelector("#btn-incident-next").click()');
    assert.deepEqual(await evaluate('CityBuilder.game.inspectedTile'), {x:8,y:5});
    await evaluate('CityBuilder.game._setOverlay("water")');
    assert.equal(await evaluate('CityBuilder.game.renderer.incidentRoot.visible'), true);
    assert.equal(await evaluate('CityBuilder.game.renderer.recentIncidentRoot.visible'), false);
    await evaluate('CityBuilder.game._setOverlay("none")');
    await send('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:false});
    await evaluate(`(() => {
      const game = CityBuilder.game;
      document.body.classList.add('panels-open');
      document.getElementById('inspector-card').classList.add('hidden');
      game.advisorPanel.openReport(game.sim.advisors.history.find(r=>r.key==='flood').id);
      document.querySelector('#btn-advisor-map').click();
    })()`);
    await delay(1200);
    assert.equal(await evaluate('document.body.classList.contains("panels-open")'), false);
    const layout = await evaluate(`(() => {
      const rect = id => {const r=document.getElementById(id).getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom}};
      return {banner:rect('map-incident'),header:rect('top-bar'),width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth};
    })()`);
    assert.equal(layout.overflow, false);
    assert.ok(layout.banner.left>=0 && layout.banner.right<=layout.width, JSON.stringify(layout));
    assert.ok(layout.banner.top >= layout.header.bottom, JSON.stringify(layout));
    await showFloodToast(); await checkNotices(false);
    await screenshot('/tmp/citybuilder-notices-mobile.png');
    await evaluate('document.getElementById("toast").classList.add("hidden")');
    await screenshot('/tmp/citybuilder-flood-mobile.png');
    await evaluate('document.querySelector("#btn-incident-next").click()');
    assert.deepEqual(await evaluate('CityBuilder.game.inspectedTile'), {x:5,y:4});
    await delay(1000);
    await screenshot('/tmp/citybuilder-flood-mobile-site.png');
    await evaluate(`(() => {
      const game = CityBuilder.game;
      game.advisorPanel.openReport(game.sim.advisors.history.find(r=>r.key==='fire').id);
      document.querySelector('#btn-advisor-map').click();
      document.querySelector('#btn-incident-next').click();
    })()`);
    assert.deepEqual(await evaluate('CityBuilder.game.inspectedTile'), {x:8,y:5});
    assert.match(await evaluate('document.querySelector("#incident-title").textContent'), /Fire damage · 2 of 2/);
    assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
    await delay(1200);
    await screenshot('/tmp/citybuilder-fire-mobile.png');
    await evaluate('document.querySelector("#btn-panels").click()');
    assert.equal(await evaluate('document.body.classList.contains("panels-open")'), true);
    await clickRecent('fire');
    assert.equal(await evaluate('document.body.classList.contains("panels-open")'), false);
    assert.equal(await evaluate('document.querySelector("#btn-panels").getAttribute("aria-expanded")'), 'false');
    assert.deepEqual(await evaluate('CityBuilder.game.renderer.targetPan.toArray()'), [3,0,-1]);
    assert.equal(await evaluate('CityBuilder.game.activeIncident.kind'), 'fire');
    assert.equal(await evaluate('document.querySelector("#map-incident").classList.contains("hidden")'), false);
    await evaluate(`(() => {
      const game = CityBuilder.game;
      Object.assign(game.sim.grid[7][5], {building:'avenue', ground:0.03, heat:4});
      Object.assign(game.sim.grid[7][6], {building:'residential',level:3});
      game.sim.recomputeFields(); game.renderer.syncSimulation(game.sim); game._showIncidentSite(0);
    })()`);
    assert.match(await evaluate('document.getElementById("incident-site-name").textContent'), /Green Avenue/);
    assert.match(await evaluate('document.getElementById("incident-diagnosis").textContent'), /combustible street trees/);
    assert.equal(await evaluate('CityBuilder.game.renderer.buildingGroups[7][6].visible'), false);
    await evaluate('document.querySelector("[data-incident-action=cutaway]").click()');
    assert.equal(await evaluate('CityBuilder.game.renderer.buildingGroups[7][6].visible'), true);
    await evaluate('document.querySelector("[data-incident-action=cutaway]").click()');
    await screenshot('/tmp/citybuilder-hands-on-avenue.png');
    const plan = await evaluate('CityBuilder.game.incidentChoices[0]');
    assert.equal(plan.tool, 'wetland');
    const beforePlan = await evaluate('CityBuilder.game.sim.serialize()');
    await evaluate('document.querySelector("[data-incident-action="+JSON.stringify("0")+"]").click()');
    assert.equal(await evaluate('CityBuilder.game.activeTool'), 'wetland');
    assert.equal(await evaluate('CityBuilder.game.sim.serialize()'), beforePlan, 'preparing a plan does not spend money or build');
    assert.equal(await evaluate('CityBuilder.game.renderer.roadPreview.children.length'), 1);
    await screenshot('/tmp/citybuilder-hands-on-plan.png');
    const plotPoint = await evaluate(`(() => {
      const view=CityBuilder.game.renderer, p=view.gridToWorld(${plan.x},${plan.y});
      const screen=new THREE.Vector3(p.x,view.getSurfaceY(${plan.x},${plan.y})+0.01,p.z).project(view.camera);
      return {x:(screen.x+1)*innerWidth/2,y:(1-screen.y)*innerHeight/2};
    })()`);
    const moneyBeforeBuild = await evaluate('CityBuilder.game.sim.money');
    await send('Input.dispatchMouseEvent', {...plotPoint,type:'mousePressed',button:'left',clickCount:1});
    await send('Input.dispatchMouseEvent', {...plotPoint,type:'mouseReleased',button:'left',clickCount:1});
    assert.equal(await evaluate(`CityBuilder.game.sim.grid[${plan.x}][${plan.y}].building`), 'wetland');
    assert.equal(await evaluate('CityBuilder.game.sim.money'), moneyBeforeBuild-plan.cost);
    await evaluate(`(() => {
      const game = CityBuilder.game;
      game.sim.grid[3][5].building='road'; game.sim.recomputeFields(); game.renderer.syncSimulation(game.sim);
      game._focusAdvisorReport({key:'flood',month:5,sites:[{x:3,y:4,peakDepth:1.1}]});
    })()`);
    const roadPlan = await evaluate(`(() => {
      const index=CityBuilder.game.incidentChoices.findIndex(c=>c.tool==='avenue');
      return {...CityBuilder.game.incidentChoices[index],index};
    })()`);
    assert.equal(roadPlan.cost, 50); assert.equal(roadPlan.x, 3); assert.equal(roadPlan.y, 4);
    const beforeRoadPlan = await evaluate('CityBuilder.game.sim.serialize()');
    await evaluate(`document.querySelector('[data-incident-action="${roadPlan.index}"]').click()`);
    assert.equal(await evaluate('CityBuilder.game.sim.serialize()'), beforeRoadPlan);
    await screenshot('/tmp/citybuilder-flood-road-retrofit.png');
    const roadPoint = await evaluate(`(() => {
      const view=CityBuilder.game.renderer,p=view.gridToWorld(3,4);
      const screen=new THREE.Vector3(p.x,view.getSurfaceY(3,4)+0.01,p.z).project(view.camera);
      return {x:(screen.x+1)*innerWidth/2,y:(1-screen.y)*innerHeight/2};
    })()`);
    const beforeUpgrade = await evaluate('CityBuilder.game.sim.money');
    await send('Input.dispatchMouseEvent', {...roadPoint,type:'mousePressed',button:'left',clickCount:1});
    await send('Input.dispatchMouseEvent', {...roadPoint,type:'mouseReleased',button:'left',clickCount:1});
    assert.equal(await evaluate('CityBuilder.game.sim.grid[3][4].building'), 'avenue');
    assert.equal(await evaluate('CityBuilder.game.sim.money'), beforeUpgrade-50);
    assert.equal(await evaluate('CityBuilder.roadsConnect(CityBuilder.game.sim.grid,3,4,3,5)'), true);
    // Legacy reports retain their sole saved location without inventing other sites.
    await evaluate(`CityBuilder.game._focusAdvisorReport({key:'flood',month:5,overlay:'surface',target:{x:4,y:4}})`);
    assert.equal(await evaluate('CityBuilder.game.renderer.incidentSites.length'), 1);
    assert.equal(await evaluate('document.querySelector("#btn-incident-next").disabled'), true);
    assert.match(await evaluate('document.querySelector("#incident-detail").textContent'), /Older report/);
    await evaluate('CityBuilder.game._refreshCity()');
    assert.equal(await evaluate('CityBuilder.game.renderer.incidentRoot.visible'), false);
    assert.equal(await evaluate('CityBuilder.game.renderer.recentIncidentRoot.visible'), true);
    await evaluate(`(() => {
      const game = CityBuilder.game;
      game.sim.month++;
      for (const cell of game.sim.grid.flat()) cell.surface = 0;
      game.sim.recomputeFields(); game.renderer.syncSimulation(game.sim); game._updateHUD();
      game._clearInspector(); game.renderer.focusTiles(game.sim.getRecentIncidentSites());
    })()`);
    assert.equal(await evaluate('CityBuilder.game.renderer.recentIncidentRoot.userData.flames'), null);
    assert.equal(await evaluate('Array.from(CityBuilder.game.renderer.recentIncidentRoot.children[0].geometry.attributes.liquid.array).some(v=>v>0)'), false);
    await send('Emulation.setDeviceMetricsOverride', {...initialViewport,deviceScaleFactor:1,mobile:false});
    await delay(100);
    await evaluate('CityBuilder.game.renderer.focusTiles(CityBuilder.game.sim.getRecentIncidentSites())');
    await screenshot('/tmp/citybuilder-incidents-aftermath.png');
    await evaluate(`CityBuilder.game.sim = new CityBuilder.CitySimulation({size:12,seed:77});CityBuilder.game._refreshCity()`);
    assert.equal(await evaluate('CityBuilder.game.renderer.recentIncidentRoot.visible'), false);
    assert.equal(exceptions.length, 0, JSON.stringify(exceptions));
    console.log('Incident browser checks passed: natural flood/fire effects after reload, shader compilation, fire and flood reports, dated inspector tags, navigation, dismiss, overlay switching, legacy fallback, city replacement, desktop and phone layouts, dry ground and older burn scars.');
    console.log('Screenshots: /tmp/citybuilder-incidents-{natural,aftermath}.png, /tmp/citybuilder-{flood,fire}-{desktop,mobile}.png');
  } finally {
    chrome.kill('SIGTERM');
    // Chrome can still be releasing profile files immediately after SIGTERM.
    await Promise.race([new Promise(resolve => chrome.once('exit', resolve)), delay(1000)]);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
