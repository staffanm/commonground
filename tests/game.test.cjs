const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CB, renderer, makePopulatedCity } = require('./helpers.cjs');
const sim = (options) => new CB.CitySimulation({ size: 24, seed: 42, ...options });
const land = (simulation) =>
  simulation.grid.flat().find((cell) => cell.terrain === CB.TERRAIN.GRASS && !cell.building);
const resources = (group) => {
  const geometries = new Set(),
    materials = new Set();
  group.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    if (object.material)
      (Array.isArray(object.material) ? object.material : [object.material]).forEach((m) =>
        materials.add(m),
      );
  });
  return [...geometries, ...materials];
};

test('seed zero produces reproducible terrain', () => {
  assert.equal(sim({ seed: 0 }).serialize(), sim({ seed: 0 }).serialize());
});

test('policy costs and defaults come from the shared catalog', () => {
  const city = sim();
  assert.deepEqual(city.taxes, CB.defaultTaxes());
  const policy = CB.POLICIES[0],
    previous = policy.cost;
  try {
    policy.cost = 123;
    city.policies[policy.id] = true;
    city.recomputeFields();
    assert.equal(city.stats.policyCost, 123);
    assert.equal(sim().policies[policy.id], false);
  } finally {
    policy.cost = previous;
  }
});

test('map sizes and climates survive the existing save format', () => {
  const city = sim({ climate: 'polar', size: 44 });
  const cell = land(city);
  city.applyTool('forest', cell.x, cell.y);
  city.policies.wildlifeProtection = true;
  const saved = city.serialize(),
    restored = sim();
  assert.equal(restored.deserialize(saved), true);
  assert.equal(restored.serialize(), saved);
});

test('malformed saves leave the current valley intact', () => {
  const city = sim(),
    before = city.serialize();
  const corruptions = [
    (data) => {
      data.cells[17] = null;
    },
    (data) => {
      data.cells[17][1] = 'not-a-building';
    },
    (data) => {
      data.cells[17][6] = 900;
    },
    (data) => {
      data.money = 'oops';
    },
    (data) => {
      data.size = 12.5;
    },
  ];
  for (const corrupt of corruptions) {
    const data = JSON.parse(before);
    corrupt(data);
    assert.equal(city.deserialize(JSON.stringify(data)), false);
    assert.equal(city.serialize(), before);
  }
  assert.equal(city.deserialize('{broken'), false);
  assert.equal(city.serialize(), before);
});

test('placement upgrades and paused undo preserve money and the original tile', () => {
  const city = sim(),
    cell = land(city),
    initial = city.money;
  const { x, y } = cell;
  assert.equal(city.applyTool('road', x, y, { isPaused: true }).ok, true);
  assert.equal(city.canPlace('avenue', x, y).cost, CB.BUILDINGS.avenue.upgradeCost);
  city.applyTool('avenue', x, y, { isPaused: true });
  assert.equal(city.applyTool('bulldoze', x, y, { isPaused: true }).undone, true);
  assert.equal(city.money, initial);
  assert.equal(cell.building, null);
  const water = city.grid.flat().find((c) => c.terrain === CB.TERRAIN.WATER);
  city.applyTool('road', water.x, water.y);
  assert.equal(
    city.canPlace('avenue', water.x, water.y).cost,
    CB.BUILDINGS.avenue.bridgeUpgradeCost,
  );
});

test('the solar inspector reports the actual climate and seasonal power output', () => {
  for (const climate of Object.keys(CB.CLIMATES)) {
    const city = sim({ climate }),
      cell = land(city);
    cell.building = 'solar';
    cell.elevation = 3;
    for (const month of [1, 10]) {
      city.month = month;
      city.recomputeFields();
      assert.equal(city.stats.powerSupply, city.getPowerOutput(cell));
      assert.ok(
        CB.getTileStory(city, cell).inhabitants.includes(`${city.stats.powerSupply} clean power`),
      );
    }
  }
});

test('overlay endpoints and swatches agree with the legend catalog', () => {
  for (const overlay of CB.OVERLAYS.filter((o) => o.type === 'gradient')) {
    const cell = { terrain: 'grass', [overlay.field]: overlay.min || 0 };
    assert.equal(CB.getOverlayColor(overlay.id, cell), overlay.from);
    cell[overlay.field] = overlay.max;
    assert.equal(CB.getOverlayColor(overlay.id, cell), overlay.to);
    cell[overlay.field] = overlay.max * 3;
    assert.equal(CB.getOverlayColor(overlay.id, cell), overlay.to);
  }
  for (const item of CB.OVERLAY_BY_ID.zones.items) {
    for (const id of item.ids || ['forest']) {
      assert.equal(
        CB.getOverlayColor('zones', { terrain: 'grass', building: id, level: 1 }),
        item.color,
      );
    }
  }
  for (const [powered, watered] of [
    [true, true],
    [true, false],
    [false, true],
    [false, false],
  ]) {
    const cell = { terrain: 'grass', powered, watered };
    const expected = CB.OVERLAY_BY_ID.utilities.items.find((item) => item.matches(cell));
    assert.equal(CB.getOverlayColor('utilities', cell), expected.color);
  }
});

test('every building and zone level produces finite scene geometry', () => {
  const view = renderer(),
    city = sim();
  view.syncSimulation(city);
  const cell = city.grid[8][8];
  cell.terrain = 'grass';
  cell.elevation = 1;
  for (const building of Object.values(CB.BUILDINGS).filter((b) => !b.isTool)) {
    cell.building = building.id;
    for (const level of building.isZone ? [0, 1, 2, 3] : [1]) {
      cell.level = level;
      view._rebuildTileVisual(8, 8, cell, 5);
      assert.ok(view.buildingGroups[8][8].children.length > 0, `${building.id} level ${level}`);
      view.buildingGroups[8][8].traverse((object) => {
        if (object.geometry)
          assert.ok(object.geometry.attributes.position.array.every(Number.isFinite), building.id);
      });
    }
  }
  view._clearGroup(view.baseGroup);
});

test('replacing tiles disposes their resources once while preserving shared textures', () => {
  const view = renderer(),
    city = sim(),
    cell = city.grid[8][8];
  view.syncSimulation(city);
  Object.assign(cell, { terrain: 'grass', building: 'residential', level: 1 });
  view._rebuildTileVisual(8, 8, cell, 0);
  const owned = resources(view.buildingGroups[8][8]);
  const counts = new Map(owned.map((resource) => [resource, 0]));
  owned.forEach((resource) =>
    resource.addEventListener('dispose', () => counts.set(resource, counts.get(resource) + 1)),
  );
  const texture = new THREE.Texture();
  let textureDisposals = 0;
  texture.addEventListener('dispose', () => textureDisposals++);
  owned.find((resource) => resource.isMaterial).map = texture;
  cell.building = 'park';
  view._rebuildTileVisual(8, 8, cell, 0);
  assert.ok([...counts.values()].every((count) => count === 1));
  assert.equal(textureDisposals, 0);
  view._clearGroup(view.baseGroup);
});

test('map changes dispose the previous board while seasons retain geometry', () => {
  const view = renderer(),
    city = sim();
  view.syncSimulation(city);
  const old = view.terrainMesh.geometry;
  let disposed = false;
  old.addEventListener('dispose', () => {
    disposed = true;
  });
  city.reset({ size: 34, climate: 'polar', seed: 17 });
  view.syncSimulation(city);
  assert.equal(disposed, true);
  assert.equal(view.buildingGroups.length, 34);
  assert.equal(view._currentClimate.id, 'polar');
  const spring = view.buildingSigs[0][0];
  city.month = 10;
  view.syncSimulation(city);
  assert.equal(view.buildingSigs[0][0], spring);
  for (const overlay of CB.OVERLAYS) {
    view.setOverlay(overlay.id);
    view.syncSimulation(city);
    assert.equal(view.waterPlane.visible, overlay.id === 'none');
    assert.equal(view.buildingsRoot.visible, true);
    assert.equal(view.wildlifeGroup.visible, overlay.id === 'none');
  }
  view._clearGroup(view.baseGroup);
});

test('unavailable browser storage does not crash the game', () => {
  Object.defineProperty(global, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('Blocked');
    },
  });
  assert.equal(CB.CityStorage.read('a'), null);
  assert.equal(CB.CityStorage.write('a', 'A', sim()), false);
  assert.deepEqual(CB.CityStorage.list(), []);
  assert.equal(CB.CityStorage.remove('a'), false);
  delete global.localStorage;
});

test('valley names are varied, fit in the name field and follow the climate', () => {
  for (const climate of Object.keys(CB.CLIMATES)) {
    const names = new Set();
    for (let i = 0; i < 400; i++) {
      const name = CB.generateValleyName(climate);
      assert.match(name, /^[A-Z][A-Za-z' ]+$/);
      assert.ok(name.length <= 40, name);
      names.add(name);
    }
    assert.ok(names.size > 200, `${climate}: ${names.size} different names`);
  }
  const all = (climate) => Array.from({ length: 400 }, () => CB.generateValleyName(climate)).join(' ');
  assert.match(all('polar'), /Reindeer|Fjord|Spruce/);
  assert.doesNotMatch(all('polar'), /Mango|Oasis|Camel/);
  // The same random numbers give the same name.
  const fixed = () => 0.5;
  assert.equal(CB.generateValleyName('arid', fixed), CB.generateValleyName('arid', fixed));
});

test('several valleys are saved side by side and can be removed', () => {
  const store = new Map();
  global.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  const a = sim(), b = sim();
  a.money = 111;
  b.money = 222;
  assert.ok(CB.CityStorage.write('a', 'First', a));
  assert.ok(CB.CityStorage.write('b', 'Second', b));
  a.year = 3;
  assert.ok(CB.CityStorage.write('a', 'First', a)); // saving again replaces, not duplicates
  const list = CB.CityStorage.list();
  assert.deepEqual(list.map((e) => e.name).sort(), ['First', 'Second']);
  assert.equal(list.find((e) => e.id === 'a').year, 3);
  const restored = sim();
  assert.ok(restored.deserialize(CB.CityStorage.read('b')));
  assert.equal(restored.money, 222);
  CB.CityStorage.remove('b');
  assert.equal(CB.CityStorage.read('b'), null);
  assert.deepEqual(CB.CityStorage.list().map((e) => e.id), ['a']);
  delete global.localStorage;
});

// Rendering is a consumer of simulation state.
test('rendering and switching overlays do not alter city economics or terrain', () => {
  const city = sim(),
    view = renderer(),
    before = city.serialize();
  for (const overlay of CB.OVERLAYS) {
    view.setOverlay(overlay.id);
    view.syncSimulation(city);
  }
  assert.equal(city.serialize(), before);
  view._clearGroup(view.baseGroup);
});

test('growth thresholds and inspector checklists use the same conditions', () => {
  const city = sim(),
    cell = city.grid[8][8];
  Object.assign(cell, {
    building: 'residential',
    level: 1,
    roadAccess: true,
    powered: true,
    watered: true,
    pollution: 1,
    landValue: 41,
  });
  let checks = city.getZoneUpgradeChecks(cell);
  assert.equal(
    checks.every((check) => check.ok),
    false,
  );
  cell.landValue = CB.ZONE_GROWTH[2].landValue;
  assert.equal(
    city.getZoneUpgradeChecks(cell).every((check) => check.ok),
    true,
  );
  const previous = CB.ZONE_GROWTH[2].landValue;
  try {
    CB.ZONE_GROWTH[2].landValue = 55;
    checks = city.getZoneUpgradeChecks(cell);
    assert.equal(checks.find((check) => check.id === 'landValue').ok, false);
    assert.ok(
      CB.getTileStory(city, cell).upgradeInfo.checks.some(
        (check) => check.text.includes('55') && !check.ok,
      ),
    );
  } finally {
    CB.ZONE_GROWTH[2].landValue = previous;
  }
  cell.building = 'industrial';
  cell.pollution = 8;
  cell.landValue = 28;
  assert.equal(
    city.getZoneUpgradeChecks(cell).every((check) => check.ok),
    true,
  );
  cell.level = 2;
  assert.equal(
    city.getZoneUpgradeChecks(cell).every((check) => check.ok),
    false,
  );
});

test('capacity changes appear in descriptions and inspector stories', () => {
  const previous = CB.BUILDINGS.subway.transitCap;
  try {
    CB.BUILDINGS.subway.transitCap = 444;
    const city = sim(),
      cell = city.grid[8][8];
    cell.building = 'subway';
    city.stats.subwayCount = 2;
    assert.ok(CB.describeBuilding('subway').includes('444'));
    assert.ok(CB.getTileStory(city, cell).inhabitants.includes('444'));
  } finally {
    CB.BUILDINGS.subway.transitCap = previous;
  }
});

test('reset camera fits every map width on desktop and narrow screens', () => {
  const view = renderer();
  for (const width of [390, 1440]) {
    view.container.clientWidth = width;
    view.container.clientHeight = 844;
    for (const { size } of CB.MAP_SIZES) {
      view.gridSize = size;
      view.resetCamera();
      const projectedWidth = ((size * CB.TILE_SIZE * Math.SQRT2 * view.targetZoom) / 30) * 844;
      assert.ok(projectedWidth < width, `${width}px, ${size} tiles`);
      const zoom = view.targetZoom;
      view.zoomBy(0.8);
      assert.ok(view.targetZoom < zoom, 'The map can be zoomed out further');
    }
  }
  view._clearGroup(view.baseGroup);
});

test('static batching preserves all model triangles while reducing visible meshes', () => {
  const city = makePopulatedCity(),
    view = renderer();
  assert.equal(city.stats.population, 4352);
  view.syncSimulation(city);
  let originalMeshes = 0,
    originalTriangles = 0,
    visibleMeshes = 0,
    visibleTriangles = 0;
  for (const column of view.buildingGroups)
    for (const group of column)
      group.traverse((object) => {
        if (!object.isMesh) return;
        originalMeshes++;
        originalTriangles +=
          (object.geometry.index?.count ?? object.geometry.attributes.position.count) / 3;
      });
  view.buildingsRoot.traverseVisible((object) => {
    if (!object.isMesh) return;
    visibleMeshes++;
    visibleTriangles +=
      (object.geometry.index?.count ?? object.geometry.attributes.position.count) / 3;
  });
  assert.equal(visibleTriangles, originalTriangles);
  assert.ok(
    visibleMeshes < originalMeshes / 5,
    `${visibleMeshes} draws for ${originalMeshes} parts`,
  );
  view._clearGroup(view.baseGroup);
});

test('seasons recolor batches without replacing models or terrain geometry', () => {
  const view = renderer(),
    city = makePopulatedCity();
  view.syncSimulation(city);
  const sourceGeometries = view.buildingGroups
    .flat()
    .flatMap((group) => resources(group).filter((r) => r.isBufferGeometry));
  const batches = view.buildingBatches.root.children.map((mesh) => mesh.geometry);
  const oldColors = batches.map((geometry) => geometry.attributes.color.array.slice());
  let rebuilds = 0;
  const rebuild = view._rebuildTileVisual.bind(view);
  view._rebuildTileVisual = (...args) => {
    rebuilds++;
    return rebuild(...args);
  };
  city.month = 7;
  view.syncSimulation(city);
  assert.equal(rebuilds, 0);
  assert.deepEqual(
    view.buildingGroups
      .flat()
      .flatMap((group) => resources(group).filter((r) => r.isBufferGeometry)),
    sourceGeometries,
  );
  assert.deepEqual(
    view.buildingBatches.root.children.map((mesh) => mesh.geometry),
    batches,
  );
  assert.ok(
    batches.some((geometry, i) =>
      geometry.attributes.color.array.some((value, j) => value !== oldColors[i][j]),
    ),
  );
  view._clearGroup(view.baseGroup);
});

test('utility flags and unchanged months do not rebuild models, topology or terrain', () => {
  const view = renderer(),
    city = makePopulatedCity();
  view.syncSimulation(city);
  const called = [];
  for (const method of ['_rebuildTileVisual', '_rebuildTerrainMesh', '_rebuildRoadGraph']) {
    const fn = view[method].bind(view);
    view[method] = (...args) => {
      called.push(method);
      return fn(...args);
    };
  }
  view.renderer.shadowMap.needsUpdate = false;
  for (const cell of city.grid.flat()) {
    cell.powered = !cell.powered;
    cell.watered = !cell.watered;
  }
  view.syncSimulation(city);
  assert.deepEqual(called, []);
  assert.equal(view.renderer.shadowMap.needsUpdate, false);
  view.setOverlay('zones');
  assert.equal(view.renderer.shadowMap.needsUpdate, true);
  view._clearGroup(view.baseGroup);
});

test('batch transforms, normals and colors match the original nested meshes', () => {
  const parent = new THREE.Group(),
    group = new THREE.Group();
  parent.position.set(3, 2, -4);
  group.position.set(1, 3, 2);
  parent.add(group);
  const material = new THREE.MeshLambertMaterial({ color: 0x7fa898 });
  const box = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 3), material);
  box.position.set(0.5, 1, -0.2);
  box.rotation.y = 0.8;
  box.scale.set(2, 1, 0.6);
  group.add(box);
  const batches = new CB.SceneBatches(parent);
  batches.setTile(0, 0, group);
  batches.flush();
  const merged = batches.root.children[0];
  const matrix = new THREE.Matrix4().copy(parent.matrixWorld).invert().multiply(box.matrixWorld);
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
  for (let i = 0; i < box.geometry.index.count; i++) {
    const index = box.geometry.index.getX(i);
    const position = new THREE.Vector3()
      .fromBufferAttribute(box.geometry.attributes.position, index)
      .applyMatrix4(matrix);
    const normal = new THREE.Vector3()
      .fromBufferAttribute(box.geometry.attributes.normal, index)
      .applyNormalMatrix(normalMatrix);
    assert.ok(
      position.distanceTo(
        new THREE.Vector3().fromBufferAttribute(merged.geometry.attributes.position, i),
      ) < 0.00001,
    );
    assert.ok(
      normal.distanceTo(
        new THREE.Vector3().fromBufferAttribute(merged.geometry.attributes.normal, i),
      ) < 0.00001,
    );
    assert.ok(Math.abs(merged.geometry.attributes.color.getX(i) - material.color.r) < 0.00001);
  }
  assert.equal(box.visible, false);
  let disposed = 0;
  merged.geometry.addEventListener('dispose', () => disposed++);
  batches.dispose();
  assert.equal(disposed, 1);
  assert.equal(parent.children.includes(batches.root), false);
  box.geometry.dispose();
  material.dispose();
});

test('animated turbine blades and transparent glass stay separate from static batches', () => {
  const city = sim(),
    view = renderer();
  Object.assign(city.grid[8][8], { terrain: 'grass', building: 'solar', level: 1 });
  Object.assign(city.grid[9][8], { terrain: 'grass', building: 'botanical', level: 1 });
  view.syncSimulation(city);
  const rotor = view.animatedItems.find((item) => item.type === 'spin').mesh;
  rotor.traverse((object) => {
    if (object.isMesh) assert.equal(object.visible, true);
  });
  const before = rotor.matrixWorld.clone();
  view.render(1 / 60);
  assert.equal(rotor.matrixWorld.equals(before), false);
  let glass = 0;
  view.buildingGroups[9][8].traverse((object) => {
    if (object.material?.transparent) {
      glass++;
      assert.equal(object.visible, true);
    }
  });
  assert.ok(glass > 0);
  view._clearGroup(view.baseGroup);
});

test('static batches and terrain update after demolition and terraforming', () => {
  const city = sim(),
    view = renderer(),
    cell = city.grid[8][8];
  Object.assign(cell, { terrain: 'grass', building: 'residential', level: 3 });
  view.syncSimulation(city);
  const oldBatch = view.buildingBatches.chunks.get('1,1').meshes[0].geometry;
  let disposed = 0;
  oldBatch.addEventListener('dispose', () => disposed++);
  cell.building = null;
  cell.elevation++;
  view.syncSimulation(city);
  assert.equal(disposed, 1);
  assert.equal(view.buildingGroups[8][8].position.y, view.getSurfaceY(8, 8));
  assert.equal(view.renderer.shadowMap.needsUpdate, true);
  view._clearGroup(view.baseGroup);
});

function budgetTown(homes, shops, factories, level, infrastructure) {
  const city = sim();
  city.grid.flat().forEach((cell) => {
    cell.building = null;
  });
  let index = 0;
  for (const [building, count] of [
    ['residential', homes],
    ['commercial', shops],
    ['industrial', factories],
  ]) {
    for (let i = 0; i < count; i++)
      Object.assign(city.grid.flat()[index++], {
        building,
        level,
        abandoned: false,
        powered: true,
        watered: true,
        roadAccess: true,
        landValue: 65,
      });
  }
  city.metrics.organic = 70;
  // Use real catalog upkeep; a fixed infrastructure mix gives comparable scenarios.
  for (let i = 0; i < infrastructure; i++)
    Object.assign(city.grid.flat()[index++], { building: 'solar' });
  return city;
}

test('a modest starter town can balance normal taxes, but cannot afford every policy', () => {
  const city = budgetTown(10, 4, 3, 1, 4);
  const base = city._calculateBudget();
  assert.ok(base.netIncome > 0);
  assert.ok(base.serviceCost > 0);
  for (const policy of CB.POLICIES) city.policies[policy.id] = true;
  assert.ok(city._calculateBudget().netIncome < 0);
});

test('minimum taxes plus every ordinance require tradeoffs as the city grows', () => {
  const city = budgetTown(64, 24, 8, 3, 53);
  for (const tax of CB.TAX_RULES) city.taxes[tax.id] = 4;
  for (const policy of CB.POLICIES) city.policies[policy.id] = true;
  const low = city._calculateBudget();
  assert.ok(low.netIncome < 0, JSON.stringify(low));
  city.taxes = CB.defaultTaxes();
  const normal = city._calculateBudget();
  assert.ok(normal.netIncome > 0);
  assert.ok(normal.policyCost > CB.POLICIES.reduce((sum, policy) => sum + policy.cost, 0));
  assert.equal(low.taxIncome - low.upkeepCost - low.serviceCost - low.policyCost, low.netIncome);
});

test('vacant and abandoned zones do not accrue resident service costs', () => {
  const city = budgetTown(3, 1, 0, 1, 0);
  for (const cell of city.grid.flat()) if (cell.building) cell.abandoned = true;
  assert.equal(city._calculateBudget().serviceCost, 0);
  for (const cell of city.grid.flat())
    if (cell.building) {
      cell.abandoned = false;
      cell.level = 0;
    }
  assert.equal(city._calculateBudget().serviceCost, 0);
});

test('monthly cash collection uses the same service and policy costs shown in the budget', () => {
  const city = makePopulatedCity();
  city.achievedMilestones = CB.MILESTONES.map((m) => m.id);
  for (const policy of CB.POLICIES) city.policies[policy.id] = true;
  city.recomputeFields();
  const before = city.money,
    expected = city._calculateBudget().netIncome;
  assert.equal(city.stats.netIncome, expected);
  city.stepMonth();
  assert.equal(city.money - before, expected - city.stats.floodRepairCost);
});

// The "why" lists must be the numbers the simulation used, not a second set of rules.
test('tile explanations add up to the tile values', () => {
  const city = makePopulatedCity();
  for (const cell of city.grid.flat()) {
    const why = city.explainTile(cell);
    // Rows under 0.05 are hidden, so each list may differ from the value by a few hidden rows.
    for (const field of ['landValue', 'greenery', 'pollution']) {
      const sum = why[field].reduce((total, row) => total + row.value, 0);
      assert.ok(Math.abs(sum - cell[field]) < 0.2, `${field} at ${cell.x},${cell.y}: ${sum} vs ${cell[field]}`);
    }
    const bio = why.biodiversity.reduce(
      (total, row) => (row.factor !== undefined ? total * row.factor : total + row.value),
      0,
    );
    assert.ok(Math.abs(bio - cell.biodiversity) < 1e-9);
  }
});

test('score explanations add up to the scores', () => {
  const city = makePopulatedCity();
  const scores = { ...city.metrics, ...city.ecology };
  for (const [id, value] of Object.entries(scores)) {
    const sum = Math.round(city.breakdown[id].reduce((total, row) => total + row.value, 0));
    assert.equal(Math.max(0, Math.min(100, sum)), value, id);
  }
  city.stepMonth();
  assert.deepEqual(Object.keys(city.trend).sort(), Object.keys(scores).sort());
});

test('one missing parking space costs almost nothing; no parking at all costs a lot', () => {
  const city = makePopulatedCity();
  const traffic = () =>
    city.breakdown.companies.find((row) => row.label.startsWith('Traffic'))?.value ?? 0;
  assert.ok(traffic() < -20, 'A car town without parking is congested');
  // Add lots until one space or less is missing.
  const spots = city.grid.flat().filter((c) => !c.building && c.terrain === 'grass' && city._hasAdjacentRoad(c.x, c.y));
  for (const spot of spots) {
    if (city.stats.parkingDemand - city.stats.parkingSupply <= CB.BUILDINGS.parking_garage.parkingCap) break;
    spot.building = 'parking_garage';
    city.recomputeFields();
  }
  const shortage = city.stats.parkingDemand - city.stats.parkingSupply;
  assert.ok(shortage > 0 && shortage <= CB.BUILDINGS.parking_garage.parkingCap, `shortage ${shortage}`);
  assert.ok(traffic() > -4, `A small shortage is a small penalty (${traffic()})`);
});

test('parking and transit only serve the blocks within their reach', () => {
  const build = (place) => {
    const city = sim();
    // A row of busy level-3 blocks along one road, on flat ground rewritten for the test.
    for (let x = 4; x < 16; x++) {
      for (const y of [9, 10, 11]) Object.assign(city.grid[x][y], { terrain: CB.TERRAIN.GRASS, elevation: 1, building: null });
      city.grid[x][10].building = 'road';
      Object.assign(city.grid[x][9], { building: 'residential', level: 3 });
      Object.assign(city.grid[x][11], { building: 'commercial', level: 3 });
    }
    place(city);
    city.recomputeFields();
    return city;
  };
  const stub = (city, x, y, id) => {
    Object.assign(city.grid[x][y], { terrain: CB.TERRAIN.GRASS, elevation: 1, building: 'road' });
    Object.assign(city.grid[x][y + 1], { terrain: CB.TERRAIN.GRASS, elevation: 1, building: id });
  };
  const none = build(() => {});
  assert.ok(none.stats.parkingDemand > 300);
  assert.equal(none.stats.parkingSupply, 0);
  assert.ok(none.grid[8][9].parkingShort > 0);

  // The same garage beside the blocks, and far from them.
  const near = build((city) => stub(city, 16, 10, 'parking_garage'));
  const far = build((city) => stub(city, 4, city.size - 3, 'parking_garage'));
  assert.equal(near.stats.parkingCapacity, far.stats.parkingCapacity);
  assert.ok(near.stats.parkingSupply > 100, `near serves ${near.stats.parkingSupply}`);
  assert.equal(far.stats.parkingSupply, 0, 'A garage across the map serves no one');
  assert.ok(near.stats.congestion < far.stats.congestion);
  assert.ok(near.grid[15][9].parkingShort < none.grid[15][9].parkingShort);
  assert.equal(near.grid[4][9].parkingShort, none.grid[4][9].parkingShort, 'The far end of the row is out of reach');
  assert.equal(far.stats.parkingCapacity - far.stats.parkingSupply, CB.BUILDINGS.parking_garage.parkingCap);

  // The same holds for a bus stop.
  const busNear = build((city) => stub(city, 16, 10, 'bus_stop'));
  const busFar = build((city) => stub(city, 4, city.size - 3, 'bus_stop'));
  assert.ok(busNear.stats.transitShare > busFar.stats.transitShare);
  assert.equal(busFar.stats.transitShare, 0);
  assert.ok(CB.OVERLAY_BY_ID.parking && CB.getOverlayData('parking', none.grid[8][9])[0] > CB.getOverlayData('parking', none.grid[4][none.size - 2])[0]);
});

test('the first building does not make the nature scores jump', () => {
  const city = sim();
  const before = { ...city.ecology };
  const cell = land(city);
  city.applyTool('road', cell.x, cell.y);
  for (const id of Object.keys(before))
    assert.ok(Math.abs(city.ecology[id] - before[id]) <= 3, `${id}: ${before[id]} -> ${city.ecology[id]}`);
});

test('hillsides and old forest cost more, and rocky ground must be cleared first', () => {
  const city = sim();
  city.money = 100000;
  const cell = land(city);
  const price = () => city.canPlace('residential', cell.x, cell.y);
  cell.elevation = 1;
  assert.equal(price().cost, CB.BUILDINGS.residential.cost);
  cell.elevation = 3;
  assert.equal(price().cost, Math.round(CB.BUILDINGS.residential.cost * (1 + 2 * CB.SITE_COSTS.hillsidePerLevel)));
  assert.equal(city.canPlace('forest', cell.x, cell.y).cost, CB.BUILDINGS.forest.cost, 'Nature pays no site cost');
  cell.elevation = 1;
  cell.terrain = CB.TERRAIN.OLD_FOREST;
  assert.equal(price().cost, CB.BUILDINGS.residential.cost + CB.SITE_COSTS.oldForestClearing);
  cell.terrain = CB.TERRAIN.ROCK;
  assert.equal(price().ok, false);
  const before = city.money;
  assert.ok(city.applyTool('bulldoze', cell.x, cell.y).ok);
  assert.equal(before - city.money, CB.SITE_COSTS.rockClearing);
  assert.equal(cell.terrain, CB.TERRAIN.GRASS);
  assert.ok(price().ok);
  // The charged amount is the quoted amount.
  cell.elevation = 2;
  const quoted = price().cost, wallet = city.money;
  city.applyTool('residential', cell.x, cell.y);
  assert.equal(wallet - city.money, quoted);
});

test('compact utilities stay locked until their milestone', () => {
  const city = sim();
  city.money = 100000;
  const cell = land(city);
  for (const building of Object.values(CB.BUILDINGS).filter((b) => b.unlock)) {
    assert.ok(CB.MILESTONES.some((m) => m.id === building.unlock), building.id);
    assert.ok(CB.describeBuilding(building.id).includes('Unlocks at'));
  }
  assert.equal(city.canPlace('geothermal', cell.x, cell.y).ok, false);
  city.achievedMilestones.push(CB.BUILDINGS.geothermal.unlock);
  assert.equal(city.canPlace('geothermal', cell.x, cell.y).ok, true);
  // More output per tile, at a higher price per unit of output.
  const { solar, geothermal, water_pump: pump, water_works: works } = CB.BUILDINGS;
  assert.ok(geothermal.power > solar.power * 3 && geothermal.cost / geothermal.power > solar.cost / solar.power);
  assert.ok(works.water > pump.water * 3 && works.cost / works.water > pump.cost / pump.water);
});

test('a wildlife reserve protects land, keeps the town at a distance and rewards large blocks', () => {
  const city = sim();
  city.money = 100000;
  const R = CB.RESERVE;
  const origin = city.grid.flat().find((c) =>
    c.x > 1 && c.y > 1 && c.x < city.size - 6 && c.y < city.size - 6 &&
    [0, 1, 2, 3, 4].every((dx) => [0, 1, 2, 3, 4].every((dy) => {
      const t = city.grid[c.x + dx][c.y + dy];
      return t.terrain !== CB.TERRAIN.WATER && !t.building;
    })));
  const at = (dx, dy) => city.grid[origin.x + dx][origin.y + dy];
  assert.equal(city.canPlace('reserve', origin.x, origin.y).ok, false, 'Locked before Garden Town');
  city.achievedMilestones.push(CB.BUILDINGS.reserve.unlock);

  // Rocky ground and old forest are protected as they are, at the list price.
  at(0, 0).terrain = CB.TERRAIN.ROCK;
  at(1, 0).terrain = CB.TERRAIN.OLD_FOREST;
  at(1, 0).elevation = 3;
  for (const [dx, dy] of [[0, 0], [1, 0]]) {
    assert.equal(city.canPlace('reserve', origin.x + dx, origin.y + dy).cost, CB.BUILDINGS.reserve.cost);
    assert.ok(city.applyTool('reserve', origin.x + dx, origin.y + dy).ok);
  }
  assert.equal(at(0, 0).terrain, CB.TERRAIN.ROCK);
  assert.equal(at(1, 0).terrain, CB.TERRAIN.OLD_FOREST);
  assert.ok(at(1, 0).biodiversity > at(0, 0).biodiversity);

  // The buffer works in both directions; roads and farms may touch a reserve.
  assert.match(city.canPlace('residential', origin.x + 2, origin.y + 1).reason, /wildlife reserve/);
  assert.match(city.canPlace('parking', origin.x + 2, origin.y).reason, /wildlife reserve/);
  assert.ok(city.canPlace('road', origin.x + 2, origin.y).ok);
  assert.ok(city.canPlace('farm', origin.x + 2, origin.y).ok);
  assert.ok(city.applyTool('residential', origin.x + 4, origin.y + 4).ok);
  assert.match(city.canPlace('reserve', origin.x + 3, origin.y + 3).reason, /Too close/);

  // A block of coreSize tiles becomes core habitat and adds a Wildlife term.
  const wildlifeTerm = () => city.breakdown.wildlife.find((row) => row.label.startsWith('Wildlife reserves'))?.value ?? 0;
  assert.equal(wildlifeTerm(), 0);
  const small = at(0, 0).biodiversity;
  for (let dx = 0; dx < 3; dx++) for (let dy = 0; dy < 3; dy++) city.applyTool('reserve', origin.x + dx, origin.y + dy);
  assert.equal(city.grid.flat().filter((c) => c.reserveCore).length, R.coreSize);
  assert.ok(wildlifeTerm() > 0 && wildlifeTerm() <= R.wildlifeBonusMax);
  assert.ok(at(0, 0).biodiversity > small);
  const why = city.explainTile(at(0, 0)).biodiversity;
  assert.match(why[0].label, /Reserve on rocky ground \(core block/);

  // A reserve is open land in the town statistics, and it costs upkeep.
  assert.equal(city._calculateBudget().upkeepCost, Math.round(9 * CB.BUILDINGS.reserve.upkeep));

  // Removing protection costs money, returns nothing and leaves the ground as it was.
  const before = city.money;
  assert.ok(city.applyTool('bulldoze', origin.x, origin.y).ok);
  assert.equal(before - city.money, R.delistCost);
  assert.equal(at(0, 0).terrain, CB.TERRAIN.ROCK);
  assert.equal(city.grid.flat().filter((c) => c.reserveCore).length, 0, 'Eight tiles are no longer a core block');

  const view = renderer();
  view.syncSimulation(city);
  view._clearGroup(view.baseGroup);
});

test('every zone type has complete rules, a model for each level and a story', () => {
  const view = renderer();
  for (const def of Object.values(CB.BUILDINGS).filter((b) => b.isZone)) {
    assert.ok(CB.TAX_RULES.some((t) => t.id === def.zoneClass), def.id);
    assert.ok(['r', 'c', 'i'].includes(def.demandKey), def.id);
    assert.deepEqual(Object.keys(CB.ZONE_STATS[def.id]), ['0', '1', '2', '3'], def.id);
    if (def.unlock) assert.ok(CB.MILESTONES.some((m) => m.id === def.unlock));
    const city = sim();
    const cell = land(city);
    for (const level of [0, 1, 2, 3]) {
      Object.assign(cell, { building: def.id, level, abandoned: false, statusNote: 'Waiting' });
      city.recomputeFields();
      assert.ok(CB.getTileStory(city, cell), `${def.id} level ${level}`);
      assert.ok(city.explainTile(cell));
      view.syncSimulation(city);
      if (level > 0) assert.ok(view.buildingGroups[cell.x][cell.y].children.length > 0, `${def.id} level ${level}`);
    }
    assert.notEqual(CB.getOverlayColor('zones', cell), 0xc2cfc0, def.id);
    city.stepMonth();
  }
  view._clearGroup(view.baseGroup);
});

test('mixed-use blocks house people and jobs, cut car traffic and wait for transit', () => {
  const town = (id) => {
    const city = sim();
    const row = city.grid.flat().filter((c) => !c.building && c.terrain === CB.TERRAIN.GRASS).slice(0, 40);
    row.forEach((c) => Object.assign(c, { building: id, level: 2 }));
    city.recomputeFields();
    return city;
  };
  const homes = town('residential'), mixed = town('mixed');
  assert.equal(mixed.stats.population, 40 * CB.ZONE_STATS.mixed[2].pop);
  assert.equal(mixed.stats.commercialJobs, 40 * CB.ZONE_STATS.mixed[2].jobs);
  // Per resident and job, a mixed-use town sends far fewer people onto the roads.
  const perHead = (city) => city.stats.carCommuters / (city.stats.population + city.stats.jobs);
  assert.ok(perHead(mixed) < perHead(homes) * 0.6, `${perHead(mixed)} vs ${perHead(homes)}`);
  assert.equal(mixed._calculateBudget().taxIncome > 0, true);

  const city = sim();
  const lot = land(city);
  Object.assign(lot, { building: 'mixed', level: 0, roadAccess: true, powered: true, watered: true, landValue: 60, transitAccess: 0 });
  assert.ok(city._evaluateZoneIssues(lot).issues.includes('needs transit nearby'));
  lot.transitAccess = 3;
  lot.landValue = 30;
  assert.ok(city._evaluateZoneIssues(lot).issues.includes('needs land value 45'));
  lot.landValue = 60;
  assert.ok(!city._evaluateZoneIssues(lot).issues.some((issue) => issue.startsWith('needs')));
  lot.level = 1;
  lot.transitAccess = 0;
  assert.ok(!city._evaluateZoneIssues(lot).issues.some((issue) => issue.startsWith('needs')), 'Occupants stay');
});

test('eco-industry is cleaner and richer than industry, and asks for more', () => {
  for (const level of [1, 2, 3]) {
    const eco = CB.ZONE_STATS.eco_industry[level], plain = CB.ZONE_STATS.industrial[level];
    assert.ok(eco.pollution < plain.pollution && eco.jobs > plain.jobs && eco.taxBase > plain.taxBase);
  }
  assert.ok(CB.BUILDINGS.eco_industry.cost > CB.BUILDINGS.industrial.cost * 2);
  const city = sim();
  const lot = land(city);
  Object.assign(lot, { building: 'eco_industry', level: 0, roadAccess: true, powered: true, watered: true, landValue: 60, transitAccess: 3 });
  assert.ok(city._evaluateZoneIssues(lot).issues.includes('needs a Town Hall'));
  city.stats.civicCount = 1;
  assert.ok(!city._evaluateZoneIssues(lot).issues.some((issue) => issue.startsWith('needs')));
  lot.level = 1;
  lot.pollution = CB.BUILDINGS.eco_industry.smogLimit + 1;
  assert.ok(city._evaluateZoneIssues(lot).issues.includes('heavy smog'));
});

test('tourism lodges earn by adjacent habitat, bring cars and annoy a small town', () => {
  const city = sim();
  city.money = 100000;
  city.achievedMilestones.push('garden_town', 'biophilic_city');
  const L = CB.ECONOMY.lodge;
  const forest = city.grid.flat().find((c) => c.terrain === CB.TERRAIN.OLD_FOREST);
  const far = city.grid.flat().find((c) => c.terrain === CB.TERRAIN.GRASS &&
    !city.grid.flat().some((o) => o.terrain === CB.TERRAIN.OLD_FOREST && Math.abs(o.x - c.x) <= 2 && Math.abs(o.y - c.y) <= 2));
  city.applyTool('road', far.x, far.y + 1);
  assert.match(city.canPlace('lodge', far.x, far.y).reason, /Wildlife Reserve or old forest/);

  // Find a free tile beside old forest and give it a road.
  const edge = city.grid.flat().find((c) => !c.building && c.terrain === CB.TERRAIN.GRASS &&
    [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => city.grid[c.x + dx]?.[c.y + dy]?.terrain === CB.TERRAIN.OLD_FOREST) &&
    [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => city.grid[c.x + dx]?.[c.y + dy]?.terrain === CB.TERRAIN.GRASS));
  assert.match(city.canPlace('lodge', edge.x, edge.y).reason, /road/);
  const roadSpot = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => city.grid[edge.x + dx]?.[edge.y + dy])
    .find((c) => c && c.terrain === CB.TERRAIN.GRASS);
  city.applyTool('road', roadSpot.x, roadSpot.y);
  assert.ok(city.applyTool('lodge', edge.x, edge.y).ok);
  assert.ok(forest);

  const income = city._calculateBudget().lodgeIncome;
  assert.ok(income > 0 && income <= L.fullIncome);
  city.metrics.organic = 0;
  assert.equal(city._calculateBudget().lodgeIncome, income, 'local habitat supplies lodge appeal');
  assert.ok(L.fullIncome > CB.BUILDINGS.lodge.upkeep);
  const localGroup = city.reserveGroups.find(g => g.lodges.includes(edge));
  assert.ok(localGroup);
  assert.equal(city.stats.lodgesFilled, Math.min(1, localGroup.tiles.length / L.wildTilesPerLodge));
  assert.equal(city.stats.lodgeGuests, Math.round(edge.lodgeOccupancy * L.guests));
  assert.ok(city.stats.carCommuters >= city.stats.lodgeGuests);
  const crowd = () => city.breakdown.citizens.find((row) => row.label.startsWith('Tourist crowds'))?.value ?? 0;
  // 20 homes: 240 residents at level 1 (guests over the free share), 1,360 at level 3 (under it).
  const homes = city.grid.flat().filter((c) => !c.building && c.terrain === CB.TERRAIN.GRASS).slice(0, 20);
  homes.forEach((c) => Object.assign(c, { building: 'residential', level: 1 }));
  city.recomputeFields();
  assert.ok(crowd() < 0, 'Guests crowd a small town');
  homes.forEach((c) => (c.level = 3));
  city.recomputeFields();
  assert.equal(crowd(), 0, 'More residents spread visitor pressure');
});

test('water quality follows carried pollution and local treatment over time', () => {
  const city = sim();
  for (const c of city.grid.flat()) Object.assign(c, {
    terrain: 'rock', elevation: 4, building: null, surface: 0, waterPollution: 0,
  });
  const field = city.grid[5][5], river = city.grid[6][5];
  Object.assign(field, { terrain: 'grass', elevation: 2, building: 'farm' });
  Object.assign(river, { terrain: 'water', elevation: 0, surface: 0.6 });
  city.recomputeFields();
  const aquatic = city.ecology.aquatic, riverLife = river.biodiversity;
  assert.equal(city.stats.waterQuality, 100, 'placement alone does not pollute downstream');
  Object.assign(field, { surface: 1, waterPollution: 2 });
  for (let i = 0; i < 4; i++) city._flowWater();
  city.recomputeFields();
  const dirty = city.stats.waterQuality;
  assert.ok(dirty < 100);
  assert.ok(city.ecology.aquatic < aquatic);
  assert.ok(river.biodiversity < riverLife);
  assert.match(city.explainTile(river).biodiversity[0].label, /water quality \d+%/);
  city.grid[1][1].building = 'wetland';
  city.recomputeFields();
  assert.equal(city.stats.waterQuality, dirty, 'remote wetlands cannot filter this water');
  river.building = 'water_works';
  for (let i = 0; i < 4; i++) city._flowWater();
  city.recomputeFields();
  assert.ok(city.stats.waterQuality > dirty);
});

test('farm produce earns money only up to what residents buy', () => {
  const city = budgetTown(10, 0, 0, 1, 0);
  const fields = city.grid.flat().filter((c) => !c.building && c.terrain === 'grass').slice(0, 40);
  for (const field of fields) Object.assign(field, { building: 'farm', pollution: 0 });
  city.ecology.pollinators = 0;
  const budget = city._calculateBudget();
  assert.equal(budget.farmCapacity, Math.round(fields.reduce((total, c) => total + city.getFarmYield(c), 0)));
  assert.equal(budget.farmDemand, Math.round(10 * CB.ZONE_STATS.residential[1].pop * CB.ECONOMY.produceDemandPerCitizen));
  assert.equal(budget.farmIncome, Math.min(budget.farmCapacity, budget.farmDemand));
  assert.ok(budget.farmIncome < budget.farmCapacity, 'Forty farms outgrow ten homes');
  fields[0].terrain = CB.TERRAIN.FERTILE;
  assert.equal(city.getFarmYield(fields[0]), CB.BUILDINGS.farm.farmYield * CB.ECONOMY.farmFertileBonus * (1 - CB.BIOSPHERE.pestLoss));
  const unpollinated = city.getFarmYield(fields[1]);
  fields[1].pollination = 1;
  fields[1].pestControl = CB.BIOSPHERE.pestProtection;
  assert.ok(city.getFarmYield(fields[1]) > unpollinated);
});

test('allotment gardens need homes nearby, lift pollinators and raise land value a little', () => {
  const city = makePopulatedCity();
  city.money = 100000;
  const homes = city.grid.flat().filter((c) => c.building === 'residential');
  const free = city.grid.flat().filter((c) => !c.building && c.terrain === CB.TERRAIN.GRASS);
  const near = (c, r) => homes.some((h) => Math.abs(h.x - c.x) <= r && Math.abs(h.y - c.y) <= r);
  const far = free.find((c) => !near(c, 3));
  assert.match(city.canPlace('allotment', far.x, far.y).reason, /within 2 tiles of homes/);
  const spots = free.filter((c) => near(c, 2)).slice(0, 6);
  assert.ok(spots.length >= 3);
  const before = city.ecology.pollinators;
  const neighbor = homes.find((h) => Math.abs(h.x - spots[0].x) <= 2 && Math.abs(h.y - spots[0].y) <= 2);
  const landValue = neighbor.landValue;
  for (const spot of spots) assert.ok(city.applyTool('allotment', spot.x, spot.y).ok);
  assert.ok(city.ecology.pollinators > before, `${before} -> ${city.ecology.pollinators}`);
  assert.ok(neighbor.landValue > landValue);
  assert.ok(city.explainTile(neighbor).landValue.some((row) => row.label.includes('Allotment Gardens')));
  assert.ok(CB.BUILDINGS.allotment.landValueBoost < CB.BUILDINGS.park.landValueBoost);
  const view = renderer();
  view.syncSimulation(city);
  view._clearGroup(view.baseGroup);
});

test('regional aid lifts a nearly broke valley to a small surplus, and stops when it has money', () => {
  const city = budgetTown(1, 0, 0, 1, 6);
  const A = CB.ECONOMY.aid;
  assert.ok(city._calculateBudget().netIncome < 0);
  assert.equal(city._calculateBudget().aidIncome, 0);
  city.money = A.treasuryBelow - 1;
  const poor = city._calculateBudget();
  assert.ok(poor.aidIncome > 0 && poor.aidIncome <= A.maxMonthly);
  assert.equal(poor.netIncome, A.minimumNet);
  // Active ordinances disqualify the city from emergency regional aid.
  city.policies.greenRoofs = true;
  const withOrdinance = city._calculateBudget();
  assert.equal(withOrdinance.aidIncome, 0);
  assert.ok(withOrdinance.netIncome < 0);
});

test('regional aid does not prop up a city with a working budget or subsidize ordinances', () => {
  const city = budgetTown(10, 4, 3, 1, 4);
  const A = CB.ECONOMY.aid;
  city.money = A.treasuryBelow - 50;
  // Working base budget gets no aid even when cash is low after spending on infrastructure.
  const healthy = city._calculateBudget();
  assert.ok(healthy.netIncome > 0);
  assert.equal(healthy.aidIncome, 0);
  // Turning on all ordinances puts the city in deficit, and regional aid does not cover them.
  for (const policy of CB.POLICIES) city.policies[policy.id] = true;
  const overspent = city._calculateBudget();
  assert.equal(overspent.aidIncome, 0);
  assert.ok(overspent.netIncome < 0);
});

test('abandonment blight follows a gliding scale, avoids self-reference, caps stacking, and decays on clearing or reoccupation', () => {
  const A = CB.ABANDONMENT;
  assert.equal(CB.abandonmentBlight(0), 0);
  assert.equal(CB.abandonmentBlight(1), 0);
  assert.equal(CB.abandonmentBlight(12), A.yearPenalty);
  assert.equal(CB.abandonmentBlight(36), A.maxPenalty);
  assert.equal(CB.abandonmentBlight(60), A.maxPenalty);

  // Use a flat, uniform board so land value differences come only from abandonment blight.
  const city = sim();
  // Hold ecological recovery fixed so this test isolates blight accounting.
  city._stepRecovery = () => {};
  for (const c of city.grid.flat()) {
    c.terrain = CB.TERRAIN.GRASS;
    c.elevation = 1;
    c.building = null;
    c.vegetation = 0;
  }
  const lot = city.grid[10][10];
  lot.building = 'residential';
  lot.level = 1;
  lot.abandoned = true;
  lot.abandonedMonths = 0;
  lot.blight = 0;
  city.recomputeFields();
  const baselineLV = lot.landValue;

  // Month 1 (grace period): no land-value drop and no self-referential "Near abandoned" label.
  city.stepMonth();
  assert.equal(lot.abandonedMonths, 1);
  assert.equal(lot.blight, 0);
  assert.equal(lot.landValue, baselineLV);
  assert.ok(!city.explainTile(lot).landValue.some((row) => row.label.includes('Near abandoned')));

  // After 12 months: -4 on the lot itself (labeled Abandoned lot, not Near abandoned).
  lot.abandonedMonths = 11;
  lot.distress = 0;
  city.stepMonth();
  assert.equal(lot.abandonedMonths, 12);
  assert.equal(lot.blight, A.yearPenalty);
  assert.ok(Math.abs(lot.landValue - (baselineLV - A.yearPenalty)) < 1e-6);
  const why12 = city.explainTile(lot).landValue;
  assert.ok(why12.some((row) => row.label.includes('Abandoned lot')));
  assert.ok(!why12.some((row) => row.label.includes('Near abandoned')));

  // Save/load preserves abandonment age and blight.
  const restored = sim();
  assert.equal(restored.deserialize(city.serialize()), true);
  assert.equal(restored.grid[10][10].abandonedMonths, 12);
  assert.equal(restored.grid[10][10].blight, A.yearPenalty);

  // Surrounding a tile with many 3-year abandoned lots caps the total penalty at -maxPenalty.
  const center = city.grid[14][14];
  center.building = 'residential';
  center.level = 1;
  center.abandoned = true;
  center.abandonedMonths = 36;
  center.blight = A.maxPenalty;
  for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1]]) {
    const n = city.grid[14 + dx][14 + dy];
    n.building = 'residential';
    n.level = 1;
    n.abandoned = true;
    n.abandonedMonths = 36;
    n.blight = A.maxPenalty;
  }
  city.recomputeFields();
  assert.equal(center.blightPenalty, A.maxPenalty);
  assert.equal(center.landValue, baselineLV - A.maxPenalty);
  const whyCenter = city.explainTile(center).landValue;
  const sumCenter = whyCenter.reduce((total, row) => total + row.value, 0);
  assert.ok(Math.abs(sumCenter - center.landValue) < 0.2);

  // Clearing (bulldozing) decays blight back to 0 over a few months instead of instantly.
  city.applyTool('bulldoze', 10, 10);
  assert.equal(lot.building, null);
  assert.equal(lot.abandoned, false);
  assert.equal(lot.blight, A.yearPenalty);
  city.stepMonth();
  assert.ok(lot.blight > 0 && lot.blight < A.yearPenalty);
  for (let i = 0; i < 4; i++) city.stepMonth();
  assert.equal(lot.blight, 0);

  // Reoccupation also decays blight back to 0 over a few months when the lot stays healthy.
  city.grid[5][6].building = 'road';
  city.grid[5][5].building = 'solar';
  city.grid[4][5].terrain = CB.TERRAIN.WATER;
  city.grid[5][4].building = 'water_pump';
  city.grid[5][4].terrain = CB.TERRAIN.GRASS;
  city.grid[4][4].terrain = CB.TERRAIN.WATER;
  const reocc = city.grid[6][6];
  reocc.building = 'residential';
  reocc.level = 1;
  reocc.abandoned = false;
  reocc.abandonedMonths = 0;
  reocc.blight = A.maxPenalty;
  city.recomputeFields();
  assert.ok(city.explainTile(reocc).landValue.some((row) => row.label.includes('Recovering')));
  city.stepMonth();
  assert.equal(reocc.blight, A.maxPenalty - A.decayPerMonth);
  for (let i = 0; i < 4; i++) city.stepMonth();
  assert.equal(reocc.blight, 0);
});

test('all overlays hide zones and vegetation while keeping shared infrastructure visible', () => {
  const city = makePopulatedCity();
  const view = renderer();
  // Ensure distinct non-zoned infrastructure exists alongside zoned lots.
  const free = city.grid.flat().filter((c) => !c.building && c.terrain === CB.TERRAIN.GRASS);
  free[0].building = 'parking_garage';
  free[1].building = 'civic_hub';
  free[2].building = 'solar';
  view.syncSimulation(city);

  for (const mode of ['zones', 'parking', 'transit', 'landValue', 'utilities']) {
    view.setOverlay(mode);
    for (const column of city.grid) {
      for (const cell of column) {
        const group = view.buildingGroups[cell.x][cell.y];
        const hidden = !cell.building || Boolean(CB.BUILDINGS[cell.building]?.isZone || CB.BUILDINGS[cell.building]?.isNature);
        assert.equal(group.visible, !hidden, `${mode}: ${cell.building || cell.terrain} at ${cell.x},${cell.y}`);
      }
    }
    const hiddenBatches = view.buildingBatches.root.children.filter((m) => m.userData.planHidden);
    const infraBatches = view.buildingBatches.root.children.filter((m) => !m.userData.planHidden);
    assert.ok(hiddenBatches.length > 0 && hiddenBatches.every((m) => !m.visible), mode);
    assert.ok(infraBatches.length > 0 && infraBatches.every((m) => m.visible), mode);
  }

  view.setOverlay('none');
  assert.ok(view.buildingBatches.root.children.every((m) => m.visible));
  view._clearGroup(view.baseGroup);
});

test('later milestones require sustaining targets for consecutive months and survive save/load', () => {
  const city = sim();
  const metro = CB.MILESTONES.find((m) => m.id === 'symbiotic_metropolis');
  assert.equal(metro.holdMonths, 12);
  assert.ok(CB.MILESTONES.length >= 7);

  // Stub recomputeFields so we can hold or dip scores cleanly across months.
  const needPop = CB.milestonePop(metro, city.size);
  let scores = { pop: needPop, citizens: metro.citizens, companies: metro.companies, organic: metro.organic };
  city.recomputeFields = () => {
    city.stats.population = scores.pop;
    city.metrics.citizens = scores.citizens;
    city.metrics.companies = scores.companies;
    city.metrics.organic = scores.organic;
  };
  assert.ok(CB.milestonePop(metro, 24) < CB.milestonePop(metro, 34));
  assert.ok(CB.milestonePop(metro, 34) < CB.milestonePop(metro, 44));

  // Hold for 5 months: not achieved yet, progress tracked and preserved across save/load.
  for (let i = 0; i < 5; i++) city.stepMonth();
  assert.equal(city.achievedMilestones.includes('symbiotic_metropolis'), false);
  assert.equal(city.milestoneProgress.symbiotic_metropolis, 5);
  const restored = sim();
  assert.equal(restored.deserialize(city.serialize()), true);
  assert.equal(restored.milestoneProgress.symbiotic_metropolis, 5);

  // A single month dip resets the sustained streak.
  scores.organic = metro.organic - 1;
  city.stepMonth();
  assert.equal(city.milestoneProgress.symbiotic_metropolis, undefined);

  // Holding all 12 consecutive months awards the milestone and clears progress.
  scores.organic = metro.organic;
  for (let i = 0; i < 11; i++) city.stepMonth();
  assert.equal(city.achievedMilestones.includes('symbiotic_metropolis'), false);
  assert.equal(city.milestoneProgress.symbiotic_metropolis, 11);
  city.stepMonth();
  assert.equal(city.achievedMilestones.includes('symbiotic_metropolis'), true);
  assert.equal(city.milestoneProgress.symbiotic_metropolis, undefined);
});

test('congestion, smog, and chronic abandonment reduce city finances', () => {
  const city = budgetTown(10, 6, 4, 2, 4);
  const clean = city._calculateBudget();

  // Severe parking shortage cuts business tax income.
  city.stats.parkingDemand = 200;
  city.stats.parkingSupply = 0;
  const congested = city._calculateBudget();
  assert.ok(congested.taxIncome < clean.taxIncome);
  city.stats.parkingDemand = 0;

  // High average pollution raises municipal service costs.
  city.stats.avgPollution = 4;
  const smoggy = city._calculateBudget();
  assert.ok(smoggy.serviceCost > clean.serviceCost);
  city.stats.avgPollution = 0;

  // Chronic abandoned buildings (past grace period) add municipal upkeep.
  const target = city.grid.flat().find((c) => c.building === 'industrial');
  target.abandoned = true;
  target.abandonedMonths = CB.ABANDONMENT.graceMonths;
  const freshAbandoned = city._calculateBudget();
  target.abandonedMonths = CB.ABANDONMENT.graceMonths + 1;
  const chronicAbandoned = city._calculateBudget();
  assert.equal(chronicAbandoned.upkeepCost - freshAbandoned.upkeepCost, CB.ECONOMY.abandonedUpkeep);
});

test('vacant zones report when utility headroom is too low for a new building', () => {
  const city = sim();
  for (const c of city.grid.flat()) {
    c.terrain = CB.TERRAIN.GRASS;
    c.elevation = 1;
    c.building = null;
  }
  city.grid[4][5].terrain = CB.TERRAIN.WATER;
  city.grid[5][5].building = 'water_pump';
  city.grid[5][6].building = 'road';
  city.grid[6][5].building = 'solar';
  const lot = city.grid[6][6];
  lot.building = 'industrial';
  lot.level = 0;
  city.recomputeFields();

  // Force tight utility headroom (enough to avoid a shortage, but below industrial Lv1's 5 power / 4 water).
  city.stats.powerSupply = city.stats.powerDemand + 3;
  city.stats.waterSupply = city.stats.waterDemand + 2;
  city._refreshZoneStatusNotes();
  assert.match(lot.statusNote, /needs 5 spare power/);
  assert.match(lot.statusNote, /needs 4 spare water/);

  // With sufficient headroom, the lot is ready for newcomers.
  city.stats.powerSupply = city.stats.powerDemand + 10;
  city.stats.waterSupply = city.stats.waterDemand + 10;
  city._refreshZoneStatusNotes();
  assert.match(lot.statusNote, /^Attractive lot/);
});

test('a broke valley without water can pay for a pump by selling empty lots', () => {
  const city = sim();
  const row = city.grid.flat().filter((c) => !c.building && c.terrain === 'grass').slice(0, 16); // each lot nets $25
  for (const cell of row) city.applyTool('residential', cell.x, cell.y);
  city.money = 0;
  for (const cell of row) city.applyTool('bulldoze', cell.x, cell.y);
  assert.ok(city.money >= CB.BUILDINGS.water_pump.cost, `only $${city.money}`);
});

test('bulldozing an empty lot or a building returns half its price; an occupied lot still costs', () => {
  const city = sim();
  const cell = land(city);
  cell.elevation = 1;
  const clearing = CB.BUILDINGS.bulldoze.cost;
  for (const id of ['residential', 'solar', 'road']) {
    city.applyTool(id, cell.x, cell.y);
    const before = city.money;
    const refund = Math.round(CB.BUILDINGS[id].cost * CB.ECONOMY.bulldozeRefundShare);
    assert.equal(city.canPlace('bulldoze', cell.x, cell.y).cost, clearing - refund);
    assert.equal(city.applyTool('bulldoze', cell.x, cell.y).refund, refund);
    assert.equal(city.money - before, refund - clearing, id);
  }
  // A player with no money can still sell.
  city.applyTool('residential', cell.x, cell.y);
  city.money = 0;
  assert.ok(city.applyTool('bulldoze', cell.x, cell.y).ok);
  assert.ok(city.money > 0);
  city.money = 5000;
  city.applyTool('residential', cell.x, cell.y);
  Object.assign(cell, { level: 1, abandoned: false });
  assert.ok(city.canPlace('bulldoze', cell.x, cell.y).cost > clearing);
});

test('zoning without a power or water source gives a warning before and after', () => {
  const city = sim();
  const cell = land(city);
  assert.match(city.canPlace('residential', cell.x, cell.y).warning, /no power or water yet/);
  assert.equal(city.canPlace('farm', cell.x, cell.y).warning, undefined);
  city.applyTool('residential', cell.x, cell.y);
  assert.equal(city.advisorUrgent, true);
  assert.match(city.advisorTip, /No power or water supply/);
  city.money = 0;
  city.recomputeFields();
  assert.match(city.advisorTip, /50% refund/);
  city.stats.powerSupply = city.stats.waterSupply = 10;
  assert.equal(city.canPlace('commercial', cell.x + 1, cell.y).warning, undefined);
});

test('a tax rate at the high-tax limit keeps newcomers away', () => {
  const city = sim();
  const cell = land(city);
  Object.assign(cell, { building: 'residential', level: 0, roadAccess: true, powered: true, watered: true });
  city.taxes.residential = CB.ECONOMY.highTaxRate - 1;
  assert.ok(!city._evaluateZoneIssues(cell).issues.includes('high taxes'));
  city.taxes.residential = CB.ECONOMY.highTaxRate;
  assert.ok(city._evaluateZoneIssues(cell).issues.includes('high taxes'));
});

test('traffic follows the people: no cars in an empty town, none moving while paused, queues keep a gap', () => {
  const view = renderer();
  const empty = sim();
  const start = land(empty);
  for (let i = 0; i < 4; i++) empty.grid[start.x][start.y + i].building = 'road';
  empty.recomputeFields();
  view.syncSimulation(empty);
  assert.equal(view.vehicles.filter((v) => v.active).length, 0, 'Roads without residents stay empty');

  const city = makePopulatedCity();
  view.syncSimulation(city);
  const active = view.vehicles.filter((v) => v.active);
  const cars = active.filter((v) => !v.isBus);
  assert.ok(city.stats.carCommuters > 0);
  assert.equal(cars.length, Math.min(Math.ceil(city.stats.carCommuters / 10), view.vehicles.filter((v) => !v.isBus).length));
  assert.ok(cars.length > 0 && active.length <= view._validRoadKeys.length);
  assert.equal(active.filter((v) => v.isBus).length, Math.min(city.stats.busStopCount, 7));

  const spots = () => active.map((v) => v.group.position.toArray().join());
  view.render(1 / 60, 1 / 60);
  const before = spots();
  view.render(1 / 60, 0);
  assert.deepEqual(spots(), before, 'Paused traffic stands still');
  view.render(1 / 60, 1 / 60);
  assert.notDeepEqual(spots(), before);

  // After a long run, two vehicles in one lane are never on top of each other.
  for (let i = 0; i < 1200; i++) view.render(1 / 30, 1 / 30);
  for (const a of active)
    for (const b of active)
      if (a !== b && a.fromKey === b.fromKey && a.toKey === b.toKey)
        assert.ok(Math.abs(a.t - b.t) > 0.3, `gap ${Math.abs(a.t - b.t)}`);
  assert.notDeepEqual(spots(), before, 'Traffic keeps moving');
  view._clearGroup(view.baseGroup);
});

test('panning follows the screen: W moves the view up, D moves it right, at every rotation', () => {
  const view = renderer();
  for (const yaw of [0, Math.PI / 4, Math.PI / 2, Math.PI, -Math.PI / 3]) {
    view.yaw = view.targetYaw = yaw;
    view.viewInsets = null;
    const screenOf = (point) => {
      view.panTarget.set(0, 0, 0);
      view._updateCameraTransform();
      view.camera.updateMatrixWorld(true);
      return point.clone().project(view.camera);
    };
    view.targetPan.set(0, 0, 0);
    view.panBy(0, -1); // W
    const up = screenOf(view.targetPan);
    assert.ok(up.y > 0.001 && Math.abs(up.x) < 1e-6, `W at yaw ${yaw}: ${up.x}, ${up.y}`);
    view.targetPan.set(0, 0, 0);
    view.panBy(1, 0); // D
    const right = screenOf(view.targetPan);
    assert.ok(right.x > 0.001 && Math.abs(right.y) < 1e-6, `D at yaw ${yaw}: ${right.x}, ${right.y}`);
  }
  view._clearGroup(view.baseGroup);
});

test('a denser block nets more, and a dense block without transit costs more services', () => {
  const E = CB.ECONOMY;
  for (const zone of ['residential', 'commercial', 'industrial', 'mixed', 'eco_industry']) {
    const net = (level) => {
      const s = CB.ZONE_STATS[zone][level];
      return s.taxBase - s.pop * E.servicesPerCitizen[level - 1] - s.jobs * E.servicesPerJob[level - 1];
    };
    assert.ok(net(3) > net(2) * 1.6 && net(2) > net(1), `${zone}: ${net(1)}, ${net(2)}, ${net(3)}`);
  }
  const city = makePopulatedCity();
  const dense = city.grid.flat().filter((c) => c.level >= 2 && CB.BUILDINGS[c.building]?.isZone).length;
  assert.equal(city.stats.denseNoTransit, dense);
  const before = city.stats.serviceCost;
  for (let x = 4; x < 31; x += 4) for (let y = 4; y < 28; y += 3) city.grid[x][y].building = 'bus_stop';
  city.recomputeFields();
  assert.ok(city.stats.denseNoTransit < dense / 4);
  assert.ok(city.stats.serviceCost < before * 0.85, `${city.stats.serviceCost} < ${before}`);
});

test('a score that stays low empties lots, and high scores pay a January grant', () => {
  const S = CB.SCORE_EFFECTS;
  const city = makePopulatedCity();
  const homes = () => city.grid.flat().filter((c) => c.building === 'residential' && c.level > 0 && !c.abandoned).length;
  const start = homes();
  const real = city.recomputeFields.bind(city);
  // Hold the Neighbors score low; all other rules run as they are.
  city.recomputeFields = () => { real(); city.metrics.citizens = 20; };
  city.recomputeFields();
  // The month before the limit empties nothing; the month at the limit does.
  const early = makePopulatedCity();
  early.metrics.citizens = 20;
  early.stepMonth();
  assert.equal(early.scoreStrain.citizens, 1);
  assert.equal(early.grid.flat().filter((c) => c.building === 'residential' && c.abandoned).length, 0);
  city.scoreStrain.citizens = S.strainMonths - 1;
  city.stepMonth();
  assert.equal(homes(), start - Math.round(start * S.leaveShare));
  assert.match(city.grid.flat().find((c) => c.building === 'residential' && c.level > 0 && !c.abandoned).statusNote, /unhappy town/);

  const happy = makePopulatedCity();
  const realHappy = happy.recomputeFields.bind(happy);
  happy.recomputeFields = () => { realHappy(); happy.metrics.citizens = 90; happy.metrics.companies = 90; happy.metrics.organic = 50; };
  happy.recomputeFields();
  happy.achievedMilestones = CB.MILESTONES.map((m) => m.id);
  happy.month = 12;
  const money = happy.money, net = happy._calculateBudget().netIncome;
  happy.stepMonth();
  const grant = Math.round(2 * S.grantPerResident * happy.stats.population);
  assert.ok(grant > 0);
  assert.equal(Math.round(happy.money - money - net + happy.stats.floodRepairCost), grant);
  assert.match(happy.recentNotification.body + happy.recentNotification.title, /Harmony grant/);
});

test('weather is forecast in January and acts in its season', () => {
  const E = CB.EVENTS;
  const city = makePopulatedCity();
  city.grid.flat().filter((c) => c.terrain === CB.TERRAIN.WATER).slice(0, 3).forEach((c) => {
    const spot = city.grid[c.x - 1]?.[c.y];
    if (spot && spot.terrain !== CB.TERRAIN.WATER) Object.assign(spot, { building: 'water_pump', level: 1, terrain: 'grass' });
  });
  city.grid[2][2].building = 'solar';
  city.recomputeFields();
  assert.equal(city.getForecast(), null, 'No weather in year 1');
  city.year = 1; city.month = 12;
  city.stepMonth();
  // The draw depends on the seed; force each event in turn after the January step.
  assert.ok(city.event === null || Object.hasOwn(E, city.event.id));
  const supply = () => { city.recomputeFields(); return [city.stats.waterSupply, city.stats.powerDemand]; };
  city.event = null;
  const [water, power] = supply();
  city.event = { id: 'drought', year: city.year };
  assert.equal(city.getForecast().active, false);
  city.month = 4;
  assert.equal(supply()[0], water, 'the forecast does not instantly drain stored groundwater');
  for (let i = 0; i < 3; i++) city._stepWater();
  assert.ok(supply()[0] < water, 'drought depletes the actual aquifer');
  city.month = 7;
  assert.equal(city.getForecast(), null, 'Over after its season');
  city.event = { id: 'cold', year: city.year };
  city.month = 10;
  city.event = null; const winterPower = supply()[1];
  city.event = { id: 'cold', year: city.year };
  assert.ok(Math.abs(supply()[1] - winterPower * E.cold.powerDemandMult) <= 1);


});

test('the town can borrow; debt covers an empty treasury and the limit closes ordinances', () => {
  const L = CB.LOAN;
  const city = sim();
  const money = city.money;
  assert.equal(city.getLoanLimit(), L.baseLimit);
  assert.ok(city.takeLoan().ok);
  assert.equal(city.money, money + L.step);
  assert.equal(city.stats.loanInterest, Math.round(L.step * L.monthlyInterest));
  assert.equal(city.stats.netIncome, -city.stats.loanInterest);
  const copy = sim();
  assert.ok(copy.deserialize(city.serialize()));
  assert.equal(copy.loan, L.step);
  assert.ok(city.repayLoan().ok);
  assert.equal(city.loan, 0);
  assert.equal(city.repayLoan().ok, false);
  city.loan = L.baseLimit;
  assert.equal(city.takeLoan().ok, false);

  // An empty treasury becomes debt; at the limit the ordinances close.
  city.loan = 0;
  city.money = -400;
  city.policies.greenRoofs = true;
  city.stepMonth();
  assert.ok(city.money >= 0 && city.loan >= 400);
  assert.equal(city.policies.greenRoofs, true);
  city.loan = city.getLoanLimit();
  city.money = -400;
  city.stepMonth();
  assert.equal(city.policies.greenRoofs, false);
});

test('an untouched old grove becomes a named landmark that lifts land value and lodge income', () => {
  const M = CB.LANDMARK;
  const city = sim();
  for (let x = 2; x < 5; x++) for (let y = 2; y < 5; y++) Object.assign(city.grid[x][y], { terrain: CB.TERRAIN.OLD_FOREST, elevation: 1, building: null });
  city.recomputeFields();
  assert.equal(city.grid[3][3].landmark, null);
  const beside = city.grid[5][3];
  // Compare the grove's own term: the total land value can sit at its 100 limit near a river.
  const groveTerm = (label) => city.explainTile(beside).landValue.find((row) => row.label.includes(label))?.value ?? 0;
  const young = groveTerm('Old-growth forest');
  city.year = M.ageYears + 1;
  city.recomputeFields();
  const name = city.grid[3][3].landmark;
  assert.match(name, / Grove$/);
  assert.ok(city.landmarks.some((l) => l.name === name && l.size >= 9));
  assert.ok(groveTerm('Landmark grove') > young);
  assert.ok(city.explainTile(beside).landValue.some((row) => row.label.includes('Landmark grove')));
  // A reserve keeps the landmark; cutting the grove under the minimum loses it.
  city.grid[2][2].building = 'reserve';
  city.recomputeFields();
  assert.equal(city.grid[2][2].landmark, name);
  const count = city.landmarks.length;
  for (const [x, y] of [[2, 3], [2, 4], [3, 2], [3, 3]]) city.grid[x][y].terrain = CB.TERRAIN.GRASS;
  city.recomputeFields();
  assert.equal(city.landmarks.length, count - 1);
  assert.equal(city.grid[4][4].landmark, null);
});

test('shared buildings wear out; rebuilding, maintenance and salvage follow their age', () => {
  const A = CB.AGING;
  const city = sim();
  city.money = 100000;
  const spot = land(city);
  assert.ok(city.applyTool('solar', spot.x, spot.y).ok);
  const base = CB.BUILDINGS.solar.upkeep, price = CB.BUILDINGS.solar.cost, fee = CB.BUILDINGS.bulldoze.cost;
  const half = Math.round(price * CB.ECONOMY.bulldozeRefundShare);
  assert.equal(city.getUpkeep(spot), base);
  assert.equal(city.getBulldozeCost(spot).refund, half, 'a new building returns the full refund share');

  // Within the grace years the upkeep stays; after them each year adds upkeepPerYear, up to maxMult.
  spot.age = A.graceYears * 12;
  assert.equal(city.getUpkeep(spot), base);
  spot.age = (A.graceYears + 2) * 12;
  assert.equal(city.getUpkeep(spot), Math.round(base * (1 + 2 * A.upkeepPerYear)));
  assert.equal(city._calculateBudget().agingCost, city.getUpkeep(spot) - base);
  spot.age = 100 * 12;
  assert.equal(city.getUpkeep(spot), base * A.maxMult);
  assert.equal(city.getBulldozeCost(spot).refund, 0, 'an old building has no salvage value');
  assert.equal(city.getBulldozeCost(spot).disposal, base * A.disposalMonths, 'an old building costs the full disposal');
  assert.equal(city.getBulldozeCost(spot).total, fee + base * A.disposalMonths);
  spot.age = A.salvageYears * 6;
  assert.equal(city.getBulldozeCost(spot).refund, Math.round(half / 2));
  assert.equal(city.getBulldozeCost(spot).disposal, Math.round(base * A.disposalMonths / 2));
  spot.age = 0;
  assert.equal(city.getBulldozeCost(spot).disposal, 0, 'a new building has no disposal cost');

  // Rebuilding starts the age again.
  spot.age = 100 * 12;
  assert.ok(city.applyTool('bulldoze', spot.x, spot.y).ok);
  assert.ok(city.applyTool('solar', spot.x, spot.y).ok);
  assert.equal(spot.age, 0);

  // Maintenance costs a share of the catalog upkeep and slows aging.
  assert.equal(city._calculateBudget().maintenanceCost, 0);
  city.maintenance = 100;
  assert.equal(city._calculateBudget().maintenanceCost, Math.round(base * A.maintenanceCostShare));
  // An empty town wears its buildings at the lowest speed; a full town at full speed.
  assert.ok(Math.abs(city.getAgingSpeed() - A.minUse * (1 - A.maintenanceAgingCut)) < 1e-9);
  city.stepMonth();
  assert.ok(Math.abs(spot.age - A.minUse * (1 - A.maintenanceAgingCut)) < 1e-9);
  city.maintenance = 0;
  assert.ok(Math.abs(city.getAgingSpeed() - A.minUse) < 1e-9);
  city.stats.population = A.fullUsePopulation * 2;
  assert.equal(city.getAgingSpeed(), 1);
  city.stats.population = 0;

  // Roads, plantings and empty lots do not wear and keep the 50% refund.
  const lot = land(city);
  city.applyTool('road', lot.x, lot.y);
  lot.age = 100 * 12;
  assert.equal(city.getUpkeep(lot), CB.BUILDINGS.road.upkeep);
  assert.equal(city.getBulldozeCost(lot).refund, Math.round(CB.BUILDINGS.road.cost * CB.ECONOMY.bulldozeRefundShare));

  // Age and the maintenance setting survive a save; a save without age loads with age 0.
  spot.age = 30;
  city.maintenance = 40;
  const data = JSON.parse(city.serialize());
  const loaded = sim();
  assert.ok(loaded.deserialize(JSON.stringify(data)));
  assert.equal(loaded.grid[spot.x][spot.y].age, 30);
  assert.equal(loaded.maintenance, 40);
  data.cells.forEach((cell) => cell.pop());
  const older = sim();
  assert.ok(older.deserialize(JSON.stringify(data)));
  assert.equal(older.grid[spot.x][spot.y].age, 0);
});

test('six climates run from really easy to almost impossible and each has every climate table', () => {
  const climates = Object.values(CB.CLIMATES);
  assert.deepEqual(climates.map((c) => c.difficulty),
    ['Really easy', 'Somewhat easy', 'Medium', 'Challenging', 'Hard', 'Almost impossible']);
  for (const c of climates) {
    assert.equal(CB.WATER.rain[c.id].length, 4, c.id);
    assert.ok(CB.WATER.baseFlow[c.id] > 0, c.id);
    assert.equal(CB.THERMAL.background[c.id].length, 4, c.id);
    assert.ok(CB.EVENTS.weights[c.id].none > 0, c.id);
    assert.ok(c.relief.hills > 0 && c.seasons.length === 4, c.id);
    const city = new CB.CitySimulation({ size: 24, climate: c.id, seed: 3 });
    for (let m = 0; m < 14; m++) city.stepMonth();
    assert.equal(city.climateId, c.id);
    assert.ok(Number.isFinite(city.money) && Number.isFinite(city.stats.waterQuality), c.id);
  }
  // Start money falls from the easiest climate to the hardest.
  const money = climates.map((c) => c.startMoney);
  assert.deepEqual(money, [...money].sort((a, b) => b - a));
  assert.deepEqual(CB.MILESTONES.map((m) => m.reward), [600, 1250, 1750, 2500, 3750, 4500, 6000]);
});

test('each climate has its own relief, and creeks run from the peaks to the river', () => {
  const high = (climate, seed) => new CB.CitySimulation({ size: 34, climate, seed }).grid.flat()
    .filter((c) => c.elevation >= 3).length;
  for (const seed of [7, 21, 99]) {
    assert.equal(high('arid', seed), 0, 'the desert is flat');
    assert.ok(high('polar', seed) > 2 * high('temperate', seed), 'the fjord is mountainous');
    assert.ok(high('polar', seed) >= 60);
    // A creek is water with high ground beside it, away from the flat riverbanks.
    const city = new CB.CitySimulation({ size: 34, climate: 'polar', seed });
    const gorge = city.grid.flat().filter((c) => c.terrain === CB.TERRAIN.WATER && c.elevation === 0 &&
      city._neighbours(c).some((n) => n.elevation >= 2));
    assert.ok(gorge.length >= 3, 'creek tiles cut through the hills');
  }
});

test('a hydro station gives more power under a peak and none with an empty reservoir', () => {
  const city = sim();
  const def = CB.BUILDINGS.hydro;
  // A flat site beside one water tile.
  const site = city.grid[10][10], water = city.grid[11][10];
  for (let x = 7; x <= 13; x++) for (let y = 7; y <= 13; y++) Object.assign(city.grid[x][y], { terrain: CB.TERRAIN.GRASS, elevation: 1, building: null });
  Object.assign(water, { terrain: CB.TERRAIN.WATER, elevation: 0, surface: 0.6 });
  Object.assign(site, { building: 'hydro', damage: 0 });
  assert.equal(city.getHydroSite(site).head, 1);
  assert.equal(city.getPowerOutput(site), Math.round(def.power * def.headPower[1]));
  city.grid[9][10].elevation = 4;
  assert.equal(city.getPowerOutput(site), Math.round(def.power * def.headPower[4]));
  assert.ok(def.headPower[4] > 2 * def.headPower[1]);
  water.surface = (def.reservoirEmpty + def.reservoirFull) / 2;
  assert.equal(city.getPowerOutput(site), Math.round(def.power * def.headPower[4] * 0.5));
  water.surface = def.reservoirEmpty;
  assert.equal(city.getPowerOutput(site), 0);
});

test('storm rain falls in one month, the river drains, and its banks keep groundwater', () => {
  const W = CB.WATER;
  // The same road tile in a storm autumn and in a normal autumn.
  const autumn = (event) => {
    const town = sim();
    town.year = 5;
    town.month = 7;
    town.event = event;
    const dry = town.grid.flat().find((c) => c.terrain === CB.TERRAIN.GRASS && c.elevation === 1 && !c.building &&
      !town._hasAdjacentTerrain(c.x, c.y, CB.TERRAIN.WATER, 3));
    Object.assign(dry, { building: 'road', constructionTimer: 0 });
    const depth = [];
    for (let m = 0; m < 3; m++) { town._stepWater(); town.month++; depth.push(dry._floodPeak); }
    return { town, depth };
  };
  const { town: city, depth: storm } = autumn({ id: 'storm', year: 5 });
  const { depth: calm } = autumn(null);
  assert.ok(storm[0] - calm[0] > W.stormRain * 0.6, 'the first storm month has storm rain');
  assert.ok(storm[2] - calm[2] < storm[0] - calm[0], 'the storm water drains in the later months');
  const river = city.grid.flat().filter((c) => c.terrain === CB.TERRAIN.WATER);
  assert.ok(Math.max(...river.map((c) => c.surface)) < W.floodDepth + 0.6, 'the river carries the storm away');
  // A drained riverside tile recovers; a dry summer lowers the river and the recharge.
  const bank = city.grid.flat().find((c) => c.terrain !== CB.TERRAIN.WATER && !c.building && city._hasAdjacentTerrain(c.x, c.y, CB.TERRAIN.WATER, 1) &&
    city._neighbours(c).some((n) => n.terrain === CB.TERRAIN.WATER));
  city.event = null;
  bank.ground = 0;
  city._stepWater();
  const normal = bank.ground;
  assert.ok(normal > 0.4);
  city.month = 4;
  city.event = { id: 'drought', year: 5 };
  bank.ground = 0;
  city._stepWater();
  assert.ok(bank.ground < normal);
  assert.ok(CB.EVENTS.firstYear >= 3);
  for (const weights of Object.values(CB.EVENTS.weights)) {
    const total = Object.values(weights).reduce((s, w) => s + w, 0);
    assert.ok(weights.none / total >= 1 / 3, 'at least a third of the years have no event');
  }
});
