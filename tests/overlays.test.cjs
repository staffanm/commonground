const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CB, renderer } = require('./helpers.cjs');

test('ten map views retain every former advisor link through aliases', () => {
  assert.equal(CB.OVERLAYS.length, 10);
  assert.equal(new Set(CB.OVERLAYS.map(o => o.id)).size, 10);
  for (const [alias, id] of Object.entries(CB.OVERLAY_ALIASES)) {
    assert.equal(CB.resolveOverlayId(alias), id);
    assert.equal(CB.OVERLAY_BY_ID[alias], CB.OVERLAY_BY_ID[id]);
  }
  assert.equal(CB.resolveOverlayId('__proto__'), 'none');
  assert.equal(CB.resolveOverlayId('missing'), 'none');
});

test('companion readings change marks without disguising the main color value', () => {
  for (const [mode, primary, secondary, max] of [
    ['climate', 'heat', 'pollution', 12], ['nature', 'greenery', 'biodiversity', 14],
    ['mobility', 'transitAccess', 'parkingShort', 25],
  ]) {
    const clear = { terrain: 'grass', [primary]: 3, [secondary]: 0 };
    const marked = { ...clear, [secondary]: max };
    assert.equal(CB.getOverlayColor(mode, clear), CB.getOverlayColor(mode, marked));
    assert.deepEqual(CB.getOverlayData(mode, clear), [0, 0, 0]);
    assert.deepEqual(CB.getOverlayData(mode, marked), [1, 0, 0]);
    assert.notEqual(CB.getOverlayColor(mode, clear), CB.getOverlayColor(mode, { ...clear, [primary]: 0 }));
  }
  const heat = CB.OVERLAY_BY_ID.climate.primary;
  assert.equal(CB.getOverlayColor('climate', { heat: -6 }), heat.from);
  assert.equal(CB.getOverlayColor('climate', { heat: 0 }), heat.middle);
  assert.equal(CB.getOverlayColor('climate', { heat: 8 }), heat.to);
});

test('water distinguishes liquid, groundwater, water quality and unmelted snow', () => {
  const base = { terrain: 'grass', ground: 1, surface: 0, snow: 0, waterQuality: 100 };
  assert.deepEqual(CB.getOverlayData('water', base), [0, 1, 0]);
  const liquid = { ...base, surface: 0.6 };
  const snow = { ...base, snow: 1 };
  assert.deepEqual(CB.getOverlayData('water', liquid), [0.5, 1, 0]);
  assert.deepEqual(CB.getOverlayData('water', snow), [0, 1, 0.5]);
  assert.deepEqual(CB.getOverlayData('water', { ...liquid, waterQuality: 25 }), [0.5, 0.25, 0]);
  assert.notEqual(CB.getOverlayColor('water', base), CB.getOverlayColor('water', { ...base, ground: 2 }));
  assert.equal(CB.getOverlayColor('water', liquid), CB.getOverlayColor('water', snow));
  assert.deepEqual(CB.getOverlayReadings('water', { ...liquid, snow: 0.2 }), [
    { label: 'Groundwater', value: '1.00' }, { label: 'Surface water', value: '0.60' },
    { label: 'Water quality', value: '100%' }, { label: 'Snow', value: '0.20' },
  ]);
});

test('extreme readings saturate the visual scale but remain exact in the readout', () => {
  assert.deepEqual(CB.getOverlayData('water', { surface: 6, waterQuality: 150, snow: -1 }), [1, 1, 0]);
  assert.deepEqual(CB.getOverlayData('water', {}), [0, 1, 0]);
  assert.deepEqual(CB.getOverlayData('mobility', { parkingShort: 120 }), [1, 0, 0]);
  assert.ok(CB.getOverlayReadings('mobility', { parkingShort: 120 }).some(r => r.value === '120'));
  for (const overlay of CB.OVERLAYS.filter(o => o.type === 'combined')) {
    for (const channel of overlay.secondary.filter(c => c.kind !== 'quality')) {
      const empty = CB.overlayPatternSVG(channel, 0), full = CB.overlayPatternSVG(channel, 1);
      assert.notEqual(empty, full);
      assert.ok(full.includes(CB.cssHex(channel.ink)));
      assert.doesNotMatch(full, /NaN|undefined|<script/);
    }
  }
});

test('combined marks follow the terrain and update readings without rebuilding geometry', () => {
  const city = new CB.CitySimulation({ size: 12, seed: 42, climate: 'polar' }), view = renderer();
  view.syncSimulation(city);
  view.setOverlay('surface');
  view.syncSimulation(city);
  assert.equal(view.overlayMode, 'water');
  assert.ok(view.overlayMarks.visible);
  const geometry = view.overlayMarks.geometry, terrain = view.terrainMesh.geometry;
  assert.equal(view.overlayMarks.material.toneMapped, false);
  const expectedFill = new THREE.Color(CB.getOverlayColor('water', city.grid[0][0])).convertSRGBToLinear();
  const fill = geometry.attributes.groundColor;
  assert.ok(Math.abs(fill.getX(0) - expectedFill.r) < 1e-6);
  assert.ok(Math.abs(fill.getY(0) - expectedFill.g) < 1e-6);
  assert.ok(Math.abs(fill.getZ(0) - expectedFill.b) < 1e-6);
  const position = geometry.attributes.position, readings = geometry.attributes.readings;
  for (let i = 0; i < position.count; i++) {
    assert.equal(position.getX(i), terrain.attributes.position.getX(i));
    assert.equal(position.getZ(i), terrain.attributes.position.getZ(i));
    assert.ok(Math.abs(position.getY(i) - terrain.attributes.position.getY(i) - 0.025) < 1e-6);
  }
  const version = readings.version;
  view.syncSimulation(city);
  assert.equal(readings.version, version, 'unchanged data does not upload again');
  Object.assign(city.grid[5][6], { surface: 0.6, waterQuality: 25, snow: 1 });
  const before = city.serialize();
  view.syncSimulation(city);
  const index = (5 * city.size + 6) * view.terrainVerticesPerTile;
  assert.equal(readings.getX(index), 0.5);
  assert.equal(readings.getY(index), 0.25);
  assert.equal(readings.getZ(index), 0.5);
  assert.equal(geometry, view.overlayMarks.geometry);
  assert.equal(terrain, view.terrainMesh.geometry);
  assert.equal(city.serialize(), before, 'map views are read-only');
  view.setOverlay('none');
  assert.equal(view.overlayMarks.visible, false);
  for (const mode of ['climate', 'nature', 'mobility']) {
    view.setOverlay(mode); view.syncSimulation(city);
    assert.ok(view.overlayMarks.visible);
    assert.equal(view.overlayMarks.geometry, geometry);
    assert.equal(view.overlayMarks.material.uniforms.kind.value, CB.OVERLAY_BY_ID[mode].shader);
  }
  view._clearGroup(view.baseGroup);
});

test('map replacement disposes old combined-map resources and creates the correct grid', () => {
  const city = new CB.CitySimulation({ size: 12, seed: 42 }), view = renderer();
  view.syncSimulation(city);
  const old = view.overlayMarks;
  let geometryDisposed = 0, materialDisposed = 0;
  old.geometry.addEventListener('dispose', () => geometryDisposed++);
  old.material.addEventListener('dispose', () => materialDisposed++);
  city.reset({ size: 24, seed: 1 });
  view.setOverlay('nature'); view.syncSimulation(city);
  assert.equal(geometryDisposed, 1);
  assert.equal(materialDisposed, 1);
  assert.notEqual(view.overlayMarks, old);
  assert.equal(view.overlayMarks.geometry.attributes.readings.count, 24 * 24 * view.terrainVerticesPerTile);
  assert.ok(view.overlayMarks.visible);
  view._clearGroup(view.baseGroup);
});

test('saved reports using old individual layer names still load', () => {
  const city = new CB.CitySimulation({ size: 12, seed: 42 });
  for (let x = 1; x <= 4; x++) Object.assign(city.grid[x][4], { building: 'residential', level: 1 });
  city.recomputeFields();
  city.month++;
  city.advisors.review(city);
  const saved = city.serialize(), copy = new CB.CitySimulation({ size: 12, seed: 1 });
  for (const alias of Object.keys(CB.OVERLAY_ALIASES)) {
    const data = JSON.parse(saved);
    data.advisors.history[0].overlay = alias;
    assert.equal(copy.deserialize(JSON.stringify(data)), true, alias);
    assert.equal(CB.resolveOverlayId(copy.advisors.history[0].overlay), CB.OVERLAY_ALIASES[alias]);
  }
});
