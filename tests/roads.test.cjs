const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CB, renderer } = require('./helpers.cjs');

const previousListener = global.addEventListener;
global.addEventListener = () => {};
require('../js/main.js');
global.addEventListener = previousListener;

function flatCity() {
  const city = new CB.CitySimulation({ size: 24, seed: 42 });
  for (const cell of city.grid.flat()) Object.assign(cell, {
    terrain: CB.TERRAIN.GRASS, elevation: 1, building: null, damage: 0,
  });
  city.money = 10000;
  city.recomputeFields();
  return city;
}

test('road lines cover all octants without gaps, duplicates or staircase tiles at 45 degrees', () => {
  const start = { x: 10, y: 10 };
  for (const [dx, dy] of [[6, 0], [6, 2], [6, 6], [2, 6], [0, 6], [-2, 6],
    [-6, 6], [-6, 2], [-6, 0], [-6, -2], [-6, -6], [-2, -6], [0, -6], [2, -6], [6, -6], [6, -2], [0, 0]]) {
    const end = { x: start.x + dx, y: start.y + dy };
    const path = CB.roadLine(start, end);
    assert.deepEqual(path[0], start);
    assert.deepEqual(path.at(-1), end);
    assert.equal(path.length, Math.max(Math.abs(dx), Math.abs(dy)) + 1);
    assert.equal(new Set(path.map(t => `${t.x},${t.y}`)).size, path.length);
    path.slice(1).forEach((tile, i) => {
      assert.equal(Math.max(Math.abs(tile.x - path[i].x), Math.abs(tile.y - path[i].y)), 1);
    });
  }
});

test('diagonal roads, avenues and bridges share reciprocal visual and traffic connections', () => {
  const city = flatCity(), view = renderer();
  city.grid[8][8].building = 'road';
  Object.assign(city.grid[9][9], { building: 'avenue', terrain: CB.TERRAIN.WATER, elevation: 0 });
  city.grid[10][10].building = 'avenue';
  city.recomputeFields();
  view.syncSimulation(city);
  assert.equal(view._getRoadMask(city, 8, 8), 32);
  assert.equal(view._getRoadMask(city, 9, 9), 160);
  assert.equal(view._getRoadMask(city, 10, 10), 128);
  assert.deepEqual(view.roadNodes.get('9,9').neighbors.sort(), ['10,10', '8,8']);
  assert.deepEqual(view.roadNodes.get('8,8').neighbors, ['9,9']);
  assert.deepEqual(view.roadNodes.get('10,10').neighbors, ['9,9']);
  const saved = city.serialize(), restored = flatCity();
  assert.ok(restored.deserialize(saved));
  view.syncSimulation(restored);
  assert.equal(view._getRoadMask(restored, 9, 9), 160);
  Object.assign(restored.grid[10][10], { elevation: 3 });
  view.syncSimulation(restored);
  assert.equal(view._getRoadMask(restored, 9, 9), 128);
  assert.deepEqual(view.roadNodes.get('10,10').neighbors, []);
  view._clearGroup(view.baseGroup);
});

test('filled corners preserve cardinal curves and do not give traffic diagonal shortcuts', () => {
  const city = flatCity(), view = renderer();
  for (const [x, y] of [[8, 8], [9, 8], [9, 9]]) city.grid[x][y].building = 'road';
  view.syncSimulation(city);
  assert.equal(view._getRoadMask(city, 8, 8), 2);
  assert.equal(view._getRoadMask(city, 9, 8), 12);
  assert.equal(view._getRoadMask(city, 9, 9), 1);
  assert.deepEqual(view.roadNodes.get('8,8').neighbors, ['9,8']);
  city.grid[9][8].building = null;
  view.syncSimulation(city);
  assert.equal(view._getRoadMask(city, 8, 8), 32);
  assert.deepEqual(view.roadNodes.get('8,8').neighbors, ['9,9']);
  view._clearGroup(view.baseGroup);
});

test('corner lots get road access and utilities, with the same damage and elevation limits', () => {
  const city = flatCity();
  Object.assign(city.grid[9][9], { building: 'residential', level: 0 });
  city.grid[8][8].building = 'road';
  city.grid[3][3].building = 'solar';
  city.grid[3][4].building = 'water_pump';
  city.recomputeFields();
  assert.equal(city.grid[9][9].roadAccess, true);
  assert.equal(city.grid[9][9].powered, true);
  assert.equal(city.grid[9][9].watered, true);
  city.grid[8][8].damage = 0.7;
  city.recomputeFields();
  assert.equal(city.grid[9][9].roadAccess, false);
  city.grid[8][8].damage = 0;
  city.grid[8][8].elevation = 3;
  city.recomputeFields();
  assert.equal(city.grid[9][9].roadAccess, false);
  city.grid[9][9].elevation = 2;
  city.recomputeFields();
  assert.equal(city.grid[9][9].roadAccess, true);
  assert.equal(city._hasAdjacentRoad(0, 0), false);
});

test('diagonal and mixed junction geometry stays finite for both road and bridge types', () => {
  const view = renderer();
  for (const mask of [16, 32, 64, 128, 80, 160, 17, 34, 68, 136, 240, 255]) {
    for (const avenue of [false, true]) {
      for (const method of ['_buildRoad', '_buildBridge']) {
        const group = new THREE.Group();
        view[method](group, mask, avenue, []);
        group.updateMatrixWorld(true);
        const bounds = new THREE.Box3().setFromObject(group);
        assert.ok([...bounds.min.toArray(), ...bounds.max.toArray()].every(Number.isFinite));
        group.traverse(object => {
          if (object.geometry?.attributes.position) {
            assert.ok(object.geometry.attributes.position.array.every(Number.isFinite));
          }
        });
        view._clearGroup(group);
      }
    }
  }
  view.setRoadPreview([{ x: 5, y: 5, valid: true }]);
  const geometry = view.roadPreview.children[0].geometry;
  let disposed = false;
  geometry.addEventListener('dispose', () => { disposed = true; });
  view.setRoadPreview();
  assert.ok(disposed);
  assert.equal(view.roadPreview.children.length, 0);
  view._clearGroup(view.baseGroup);
});

// Exercise the real pointer handlers without constructing browser UI or WebGL.
function controls(action) {
  const savedDocument = global.document, savedListener = global.addEventListener;
  const events = {}, canvasEvents = {}, label = {};
  const canvas = { style: {}, addEventListener: (type, fn) => { canvasEvents[type] = fn; } };
  const game = Object.assign(Object.create(CB.GameController.prototype), {
    sim: flatCity(), activeTool: 'road', simSpeed: 0, paintedThisStroke: new Set(), keys: new Set(),
    lastMouse: { x: 0, y: 0 }, roadStroke: null, dialogs: { isOpen: false },
    renderer: { renderer: { domElement: canvas },
      pickTile: (x, y) => x < 0 ? null : ({ x, y }), setHover() {},
      setRoadPreview: tiles => { game.preview = tiles || []; }, syncSimulation() {},
    },
    _updateHUD() {}, _updateToolDesc() {}, _inspectTile() {},
    showToast: message => { game.toast = message; },
  });
  global.document = { getElementById: () => label, querySelectorAll: () => [] };
  global.addEventListener = (type, fn) => { events[type] = fn; };
  game._initEvents();
  const pointer = (type, x, y, target = canvas) => {
    const event = { clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1, target };
    (type === 'pointerdown' ? canvasEvents : events)[type](event);
  };
  try { action(game, pointer, events); }
  finally { global.document = savedDocument; global.addEventListener = savedListener; }
}

test('slow and fast pointer drags preview a clean diagonal, then charge only the built tiles', () => {
  for (const slow of [false, true]) controls((game, pointer) => {
    pointer('pointerdown', 5, 5);
    if (slow) {
      pointer('pointermove', 6, 5);
      pointer('pointermove', 6, 6);
      pointer('pointermove', 7, 6);
    }
    pointer('pointermove', 9, 9);
    assert.equal(game.sim.grid.flat().filter(c => c.building).length, 0);
    assert.equal(game.preview.length, 5);
    pointer('pointerup', 9, 9);
    assert.equal(game.sim.money, 10000 - 5 * CB.BUILDINGS.road.cost);
    assert.equal(game.sim.grid.flat().filter(c => c.building).length, 5);
    for (let i = 5; i <= 9; i++) assert.equal(game.sim.grid[i][i].building, 'road');
    assert.equal(game.preview.length, 0);
    for (let i = 5; i <= 9; i++) game.sim.applyTool('bulldoze', i, i, { isPaused: true });
    assert.equal(game.sim.money, 10000);
  });
});

test('blocked, unaffordable, cancelled and off-canvas road drags leave the city unchanged', () => {
  for (const scenario of ['blocked', 'money', 'escape', 'cancel', 'blur', 'off-canvas']) controls((game, pointer, events) => {
    if (scenario === 'blocked') game.sim.grid[7][7].building = 'residential';
    if (scenario === 'money') game.sim.money = 50;
    const before = game.sim.serialize();
    pointer('pointerdown', 5, 5);
    pointer('pointermove', 9, 9);
    if (scenario === 'escape') events.keydown({ key: 'Escape', target: { tagName: 'BODY' } });
    if (scenario === 'cancel') events.pointercancel();
    if (scenario === 'blur') events.blur();
    pointer('pointerup', 9, 9, scenario === 'off-canvas' ? {} : undefined);
    assert.equal(game.sim.serialize(), before, scenario);
    assert.equal(game.preview.length, 0);
  });
});

test('road drags reuse streets, price bridge tiles and upgrade to avenues without extra charges', () => {
  controls((game, pointer) => {
    game.sim.grid[5][5].building = 'avenue';
    game.sim.grid[6][6].building = 'road';
    Object.assign(game.sim.grid[7][7], { terrain: CB.TERRAIN.WATER, elevation: 0 });
    pointer('pointerdown', 5, 5);
    pointer('pointerup', 9, 9);
    assert.equal(game.sim.money, 10000 - CB.BUILDINGS.road.bridgeCost - 2 * CB.BUILDINGS.road.cost);
    const before = game.sim.money;
    game.activeTool = 'avenue';
    pointer('pointerdown', 5, 5);
    pointer('pointerup', 9, 9);
    assert.equal(game.sim.money, before - 3 * CB.BUILDINGS.avenue.upgradeCost - CB.BUILDINGS.avenue.bridgeUpgradeCost);
    for (let i = 5; i <= 9; i++) assert.equal(game.sim.grid[i][i].building, 'avenue');
  });
});
