const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CB, renderer } = require('./helpers.cjs');

function floodedTown() {
  const city = new CB.CitySimulation({ size: 12, seed: 42 });
  for (const c of city.grid.flat()) Object.assign(c, {
    terrain: 'grass', elevation: 1, building: null, surface: 0, ground: 1.4, snow: 0, damage: 0,
  });
  for (const [x, y] of [[4, 4], [5, 4], [8, 7], [9, 7]])
    Object.assign(city.grid[x][y], { building: 'residential', surface: 1.1 });
  Object.assign(city.grid[2][2], { building: 'solar', damage: 1 });
  Object.assign(city.grid[6][5], { building: 'water_pump', surface: 1.1 });
  Object.assign(city.grid[6][6], { building: 'wetland', surface: 1.1 });
  city.month = 5;
  city._runoffTicks = CB.WATER.settleTicks;
  city.recomputeFields();
  city.advisors = new CB.AdvisorCouncil(city);
  city.stepMonth();
  return city;
}

test('flood reports capture all damaged sites at peak depth, excluding old damage and tolerant infrastructure', () => {
  const city = floodedTown(), report = city.advisors.history.find(r => r.key === 'flood');
  assert.equal(city.environmentStats.flooded, 4);
  assert.deepEqual(report.sites, [[4, 4], [5, 4], [8, 7], [9, 7]].map(([x, y]) => ({ x, y, peakDepth: 1.1 })));
  assert.deepEqual(report.target, { x: 4, y: 4 });
  for (const { x, y, peakDepth } of report.sites) {
    const c = city.grid[x][y];
    assert.ok(c.damage > 0);
    assert.ok(c.surface < city.getFloodTolerance(c), 'the flood has already receded');
    assert.ok(peakDepth > city.getFloodTolerance(c));
  }
});

test('saved flood locations outlive transient water peaks; legacy reports and invalid site lists are handled safely', () => {
  const city = floodedTown(), save = city.serialize(), copy = new CB.CitySimulation({ size: 12 });
  assert.equal(copy.deserialize(save), true);
  const report = copy.advisors.history.find(r => r.key === 'flood');
  assert.deepEqual(report.sites, city.advisors.history.find(r => r.key === 'flood').sites);
  assert.equal(copy.grid[4][4]._floodPeak, undefined);
  assert.equal(copy.getFloodedTiles().length, 0);
  const state = JSON.parse(JSON.stringify(copy.advisors.serialize()));
  for (const sites of [null, [{ x: 12, y: 0 }], [{ x: 0, y: 0, peakDepth: -1 }],
    [{ x: 0, y: 0, peakDepth: Infinity }], [{ x: 0, y: 0 }, { x: 0, y: 0 }]]) {
    const invalid = structuredClone(state);
    invalid.history.find(r => r.key === 'flood').sites = sites;
    assert.equal(CB.AdvisorCouncil.restore(invalid, copy), null);
  }
  delete state.history.find(r => r.key === 'flood').sites;
  assert.ok(CB.AdvisorCouncil.restore(state, copy), 'older saves still load');
});

test('report corner highlights stay legible and clear without leaking resources', () => {
  const city = floodedTown(), view = renderer();
  view.syncSimulation(city);
  const sites = city.advisors.history.find(r => r.key === 'flood').sites;
  view.setIncidentSites(sites);
  assert.equal(view.incidentRoot.visible, true);
  assert.equal(view.incidentRoot.children.length, 1);
  let disposed = 0;
  for (const mesh of view.incidentRoot.children) {
    assert.equal(mesh.material.depthTest, false);
    assert.ok([...mesh.geometry.attributes.position.array].every(Number.isFinite));
    mesh.geometry.addEventListener('dispose', () => disposed++);
    mesh.material.addEventListener('dispose', () => disposed++);
  }
  const colors = view.incidentRoot.children[0].geometry.attributes.color;
  assert.notEqual(colors.getY(0), colors.getY(16), 'selected site uses a different color');
  view.focusTiles(sites);
  const allZoom = view.targetZoom;
  view.focusTiles([sites[0]]);
  assert.ok(view.targetZoom > allZoom, 'individual sites get a closer view');
  const position = view.gridToWorld(sites[0].x, sites[0].y);
  assert.equal(view.targetPan.x, position.x);
  view.setIncidentSites([]);
  assert.equal(disposed, 2);
  assert.equal(view.incidentRoot.visible, false);
  assert.equal(view.incidentRoot.children.length, 0);
  view._clearGroup(view.recentIncidentRoot);
  view._clearGroup(view.baseGroup);
});

function burnedTown() {
  const city = floodedTown();
  for (const c of city.grid.flat()) c.fireRisk = 0;
  for (const [x, y] of [[3, 5], [4, 5], [9, 8]]) Object.assign(city.grid[x][y], {
    terrain: 'old_forest', fireRisk: 1, ground: 0.1,
  });
  city._stepRecovery();
  city.recomputeFields();
  // The earlier flood review happened in this same month; explicitly review the fire fixture.
  city.advisors.lastReviewMonth--;
  city.advisors.review(city);
  return city;
}

test('fire reports capture every burned site rather than unrelated damaged vegetation', () => {
  const city = burnedTown(), report = city.advisors.history.find(r => r.key === 'fire');
  assert.equal(city.environmentStats.fires, 3);
  assert.deepEqual(report.sites, [[3, 5], [4, 5], [9, 8]].map(([x, y]) => ({ x, y })));
  assert.deepEqual(report.target, report.sites[0]);
  assert.equal(report.overlay, 'climate');
  const copy = new CB.CitySimulation({ size: 12 });
  assert.ok(copy.deserialize(city.serialize()));
  assert.deepEqual(copy.advisors.history.find(r => r.key === 'fire').sites, report.sites);
  assert.deepEqual(copy.recentIncidents, city.recentIncidents);
  assert.equal(copy.getBurnedTiles().length, 0, 'transient fire flags are not needed to display recorded sites');
});

test('recent incidents survive reload, merge repeated sites, span year boundaries and expire after three months', () => {
  const city = burnedTown();
  assert.equal(city.getRecentIncidentSites().length, 7);
  city.month++;
  city._recordIncident('fire', [{ x: 3, y: 5 }]);
  assert.equal(city.getRecentIncidentSites().filter(s => s.kind === 'fire').length, 3);
  assert.equal(city.getRecentIncidentSites().find(s => s.kind === 'fire' && s.x === 3).month, 6);
  city.month += 2;
  assert.deepEqual(city.getRecentIncidentSites(), [{ x: 3, y: 5, kind: 'fire', month: 6 }]);
  city.month++;
  city._recordIncident('flood', []);
  assert.deepEqual(city.recentIncidents, []);
  city.month = 12;
  city._recordIncident('fire', [{ x: 3, y: 5 }]);
  city.year++; city.month = 1;
  assert.equal(city.getRecentIncidentSites().length, 1);
  city.month = 3;
  assert.equal(city.getRecentIncidentSites().length, 0);
});

test('invalid recent incident data cannot replace a live valley; older saves remain compatible', () => {
  const city = burnedTown(), save = city.serialize();
  for (const record of [null, { kind: 'bogus', month: 5, sites: [] },
    { kind: 'fire', month: 9999, sites: [] }, { kind: 'fire', month: 5, sites: [{ x: 12, y: 0 }] },
    { kind: 'fire', month: 5, sites: [{ x: 0, y: 0 }, { x: 0, y: 0 }] }]) {
    const invalid = JSON.parse(save); invalid.recentIncidents = [record];
    assert.equal(city.deserialize(JSON.stringify(invalid)), false);
    assert.equal(city.serialize(), save);
  }
  const legacy = JSON.parse(save); delete legacy.recentIncidents;
  assert.equal(city.deserialize(JSON.stringify(legacy)), true);
  assert.deepEqual(city.getRecentIncidentSites(), []);
});

test('regular map marks flood and fire damage automatically, remains read-only, and respects overlays and city changes', () => {
  const city = burnedTown(), view = renderer(), save = city.serialize();
  view.syncSimulation(city);
  assert.equal(city.serialize(), save);
  assert.equal(view.recentIncidentRoot.visible, true);
  assert.equal(view.recentIncidentSites.length, 7);
  const geometry = view.recentIncidentRoot.children[0].geometry;
  view.syncSimulation(city);
  assert.equal(view.recentIncidentRoot.children[0].geometry, geometry, 'unchanged markers reuse buffers');
  view.setOverlay('water'); view.syncSimulation(city);
  assert.equal(view.recentIncidentRoot.visible, false);
  const report = city.advisors.history.find(r => r.key === 'fire');
  view.setIncidentSites(report.sites, 0, 'fire');
  assert.equal(view.incidentRoot.visible, true, 'explicit report markers remain visible in overlays');
  view.setOverlay('none'); view.syncSimulation(city);
  assert.equal(view.recentIncidentRoot.visible, true, 'flood markers remain while inspecting a fire report');
  view.setIncidentSites([]);
  assert.equal(view.recentIncidentSites.length, 7);
  let disposed = 0;
  const resources = new Set();
  for (const mesh of view.recentIncidentRoot.children) {
    assert.equal(mesh.material.depthTest, true, 'landscape effects respect buildings and slopes');
    assert.ok([...mesh.geometry.attributes.position.array].every(Number.isFinite));
    resources.add(mesh.geometry); resources.add(mesh.material);
  }
  for (const resource of resources) resource.addEventListener('dispose', () => disposed++);
  city.month += CB.INCIDENT_MONTHS;
  view.syncSimulation(city);
  assert.equal(disposed, resources.size);
  assert.equal(view.recentIncidentRoot.visible, false);
  view.syncSimulation(new CB.CitySimulation({ size: 12, seed: 33 }));
  assert.equal(view.recentIncidentSites.length, 0, 'no markers leak into a replacement city of the same size');
  view._clearGroup(view.baseGroup);
});

test('natural incident effects follow current water and fire age without resurrecting historical disasters', () => {
  const city = burnedTown(), view = renderer();
  view.syncSimulation(city);
  const group = view.recentIncidentRoot, ground = group.children[0];
  assert.ok(group.children.every(mesh => !mesh.isLineSegments), 'regular map has no tile outlines or tall symbol pins');
  assert.ok(ground.geometry.attributes.liquid.array.some(value => value === 1), 'residual water has puddles');
  assert.ok(ground.geometry.attributes.alpha.array.some(value => value === 0), 'patch edges blend into terrain');
  assert.equal(group.userData.flames.sites.length, 9);
  const fire = group.userData.flames;
  const before = [...fire.outer.instanceMatrix.array];
  const save = city.serialize();
  view._animateIncidentLandscape(0.5);
  assert.notDeepEqual([...fire.outer.instanceMatrix.array], before, 'small flame silhouettes flicker');
  assert.equal(city.serialize(), save, 'animation does not change the simulation');
  let charredLeaves = 0;
  view.buildingGroups[3][5].traverse(object => {
    if (object.material?.userData.foliage?.burn > 0) charredLeaves++;
  });
  assert.ok(charredLeaves > 0, 'burned trees have sparse, charred foliage');
  for (const cell of city.grid.flat()) cell.surface = 0;
  city.month++;
  view.syncSimulation(city);
  assert.equal(group.userData.flames, null, 'older sites show scars, without continuously burning');
  assert.ok([...group.children[0].geometry.attributes.liquid.array].every(value => value === 0), 'dry ground has no invented flood water');
  const report = city.advisors.history.find(r => r.key === 'fire');
  city.month += 2;
  view.syncSimulation(city); view.setIncidentSites(report.sites, 0, 'fire');
  assert.equal(group.visible, false);
  assert.equal(view.incidentRoot.children.length, 1);
  assert.ok(view.incidentRoot.children.every(mesh => mesh.isLineSegments), 'historical reports only identify locations');
  view.setIncidentSites([]); view._clearGroup(view.baseGroup);
});
