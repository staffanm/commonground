const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { CB, renderer } = require('./helpers.cjs');

function appearance(group) {
  const hash = createHash('sha256');
  group.traverse(object => {
    if (!object.isMesh) return;
    hash.update(object.name);
    hash.update(JSON.stringify([object.position.toArray(), object.rotation.toArray(), object.scale.toArray(), object.material.color.getHex()]));
    hash.update(Buffer.from(object.geometry.attributes.position.array.buffer));
  });
  return hash.digest('hex');
}

test('all six regions have characteristic trees, architecture and finite model geometry', () => {
  const view = renderer(), identities = new Set();
  for (const climate of Object.keys(CB.CLIMATES)) {
    const city = new CB.CitySimulation({ size: 12, seed: 42, climate });
    view.syncSimulation(city);
    const cell = city.grid[5][5];
    Object.assign(cell, { terrain: 'grass', elevation: 1, building: 'residential', level: 1 });
    view._rebuildTileVisual(5, 5, cell, 0);
    identities.add(appearance(view.buildingGroups[5][5]));
    for (const style of ['pine', 'broad']) {
      const group = new THREE.Group();
      const tree = view._addTree(group, 0, 0, 1, style);
      assert.equal(tree.name, `${CB.REGION_ART[climate].trees[style === 'pine' ? 0 : 1]} tree`);
      view._clearGroup(group);
    }
    for (const building of Object.values(CB.BUILDINGS).filter(b => !b.isTool)) {
      cell.building = building.id;
      for (const level of building.isZone ? [0, 1, 2, 3] : [1]) {
        cell.level = level;
        view._rebuildTileVisual(5, 5, cell, 5);
        view.buildingGroups[5][5].traverse(object => {
          if (!object.geometry) return;
          for (const attribute of Object.values(object.geometry.attributes)) {
            assert.ok(attribute.array.every(Number.isFinite), `${climate}: ${building.id}, level ${level}`);
          }
        });
      }
    }
  }
  assert.equal(identities.size, 6);
  view._clearGroup(view.baseGroup);
});

test('city identity survives save/load, varies by seed and consumes no simulation randomness', () => {
  const view = renderer();
  const city = new CB.CitySimulation({ size: 12, seed: 42, climate: 'polar' });
  Object.assign(city.grid[5][5], { terrain: 'grass', elevation: 1, building: 'residential', level: 1 });
  const saved = city.serialize();
  view.syncSimulation(city);
  assert.equal(city.serialize(), saved);
  const original = appearance(view.buildingGroups[5][5]);
  const loaded = new CB.CitySimulation({ size: 12 });
  assert.ok(loaded.deserialize(saved));
  view.syncSimulation(loaded);
  assert.equal(appearance(view.buildingGroups[5][5]), original);
  // Keep the entire layout fixed to exercise same-size valley replacement.
  loaded.seed = 1001;
  view.syncSimulation(loaded);
  assert.notEqual(appearance(view.buildingGroups[5][5]), original);
  assert.deepEqual(CB.cityArt('polar', 42), CB.cityArt('polar', 42));
  view._clearGroup(view.baseGroup);
});

test('terrain atlas follows soil and snow changes without rebuilding geometry; overlays use exact legend colors', () => {
  const view = renderer(), city = new CB.CitySimulation({ size: 12, seed: 42 });
  const texture = view.tex.terrain_temperate = new THREE.Texture();
  const cell = city.grid[5][5];
  Object.assign(cell, { terrain: 'grass', elevation: 1, ground: 1, snow: 0, surface: 0, stream: false });
  view.syncSimulation(city);
  const geometry = view.terrainMesh.geometry;
  const vertexAt = (x, y, u, v) => (x * city.size + y) * view.terrainVerticesPerTile +
    view.terrainTileUV.findIndex(([a, b]) => a === u && b === v);
  const index = vertexAt(5, 5, 0, 0);
  const swatchAt = () => {
    const uv = geometry.attributes.uv;
    const x = Math.floor(uv.getX(index) * CB.TERRAIN_ATLAS.columns);
    const y = Math.floor((1 - uv.getY(index)) * CB.TERRAIN_ATLAS.rows);
    return x + y * CB.TERRAIN_ATLAS.columns;
  };
  assert.equal(view.terrainMesh.material.map, texture);
  assert.equal(swatchAt(), CB.TERRAIN_SWATCHES.grass);
  for (const [a, b] of [[vertexAt(5, 5, 1, 1), vertexAt(6, 5, 0, 1)], [vertexAt(5, 5, 1, 0), vertexAt(6, 5, 0, 0)]]) {
    for (const axis of ['getX', 'getY', 'getZ']) {
      assert.equal(geometry.attributes.color[axis](a), geometry.attributes.color[axis](b), 'shared corners have no color seams');
    }
  }
  cell.terrain = 'rock';
  view.syncSimulation(city);
  assert.equal(swatchAt(), CB.TERRAIN_SWATCHES.rock);
  cell.snow = 1;
  view.syncSimulation(city);
  assert.equal(swatchAt(), CB.TERRAIN_SWATCHES.snow);
  assert.equal(view.terrainMesh.geometry, geometry);
  for (const mode of CB.OVERLAYS.filter(o => o.id !== 'none')) {
    view.setOverlay(mode.id); view.syncSimulation(city);
    assert.equal(view.terrainMesh.material.map, null);
    const expected = new THREE.Color(CB.getOverlayColor(mode.id, cell) ?? CB.CLIMATES.temperate.grassHex);
    const color = geometry.attributes.color;
    assert.ok(Math.abs(color.getX(index) - expected.r) < 1e-6, mode.id);
    assert.ok(Math.abs(color.getY(index) - expected.g) < 1e-6, mode.id);
    assert.ok(Math.abs(color.getZ(index) - expected.b) < 1e-6, mode.id);
  }
  view.setOverlay('none'); view.syncSimulation(city);
  assert.equal(view.terrainMesh.material.map, texture);
  assert.ok(geometry.attributes.uv.array.every(v => v > 0 && v < 1));
  view._clearGroup(view.baseGroup);
});

test('curved terrain stays continuous, supports tile centers and keeps the grid out of water', () => {
  const view = renderer(), city = new CB.CitySimulation({ size: 12, seed: 42, climate: 'polar' });
  view.syncSimulation(city);
  const { position, normal } = view.terrainMesh.geometry.attributes;
  assert.ok(view.terrainVerticesPerTile > 6, 'banks have intermediate curve samples');
  for (let i = 0; i < normal.count; i++) {
    assert.ok(Math.abs(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) - 1) < 1e-5);
  }
  assert.ok(position.array.every(Number.isFinite));
  for (let x = 0; x < city.size; x++) for (let y = 0; y < city.size; y++) {
    if (city.grid[x][y].elevation !== 0) continue;
    assert.ok(view._terrainHeightAt(x + 0.5, y + 0.5) < view.waterPlane.position.y, 'water tile centers remain submerged');
    if (x + 1 < city.size && city.grid[x + 1][y].elevation === 0) {
      assert.ok(view._terrainHeightAt(x + 1, y + 0.5) < view.waterPlane.position.y, 'east-west channels remain connected');
    }
    if (y + 1 < city.size && city.grid[x][y + 1].elevation === 0) {
      assert.ok(view._terrainHeightAt(x + 0.5, y + 1) < view.waterPlane.position.y, 'north-south channels remain connected');
    }
  }
  const vertexAt = (x, y, u, v) => (x * city.size + y) * view.terrainVerticesPerTile +
    view.terrainTileUV.findIndex(([a, b]) => a === u && b === v);
  for (let x = 0; x < city.size - 1; x++) for (let y = 0; y < city.size; y++) {
    const a = vertexAt(x, y, 1, 1 / CB.TERRAIN_DETAIL), b = vertexAt(x + 1, y, 0, 1 / CB.TERRAIN_DETAIL);
    for (const attribute of [position, normal]) for (const axis of ['getX', 'getY', 'getZ']) {
      assert.equal(attribute[axis](a), attribute[axis](b), 'terrain joins have continuous positions and shading');
    }
    if (city.grid[x][y].elevation > 0) {
      const start = (x * city.size + y) * view.terrainVerticesPerTile;
      const center = view.terrainTileUV.findIndex(([u, v]) => u === 1 / 3 && v === 1 / 3);
      const opposite = view.terrainTileUV.findIndex(([u, v]) => u === 2 / 3 && v === 2 / 3);
      assert.ok(Math.abs(view.getSurfaceY(x, y) - (position.getY(start + center) + position.getY(start + opposite)) / 2) < 1e-6);
    }
  }
  const grid = view.gridLines.geometry.attributes.position;
  for (let i = 0; i < grid.count; i += 2) {
    if (grid.getX(i) === grid.getX(i + 1) && grid.getY(i) === grid.getY(i + 1) && grid.getZ(i) === grid.getZ(i + 1)) continue;
    assert.ok(grid.getY(i) > view.waterPlane.position.y && grid.getY(i + 1) > view.waterPlane.position.y, 'no river checkerboard');
  }
  view._clearGroup(view.baseGroup);
});

test('palm fronds face upward so they are visible from the gameplay camera', () => {
  const view = renderer();
  view._cityArt = CB.cityArt('equatorial', 42);
  const group = new THREE.Group();
  view._addTree(group, 0, 0, 1, 'pine');
  let fronds = 0;
  group.traverse(object => {
    if (object.geometry?.attributes.position.count !== 8) return;
    const normals = object.geometry.attributes.normal;
    for (let i = 0; i < normals.count; i++) assert.ok(normals.getY(i) > 0);
    fronds++;
  });
  assert.equal(fronds, 7);
  view._clearGroup(group);
  view._clearGroup(view.baseGroup);
});

test('seasonal foliage returns to its original color without replacing models', () => {
  const view = renderer(), city = new CB.CitySimulation({ size: 12, seed: 42, climate: 'oceanic' });
  city.month = 1;
  view.syncSimulation(city);
  const foliage = [];
  for (const group of view.buildingGroups.flat()) group.traverse(object => {
    if (object.material?.userData.foliage) foliage.push([object, object.geometry, object.material.color.clone()]);
  });
  assert.ok(foliage.length > 0);
  city.month = 7; view.syncSimulation(city);
  assert.ok(foliage.some(([object, , color]) => !object.material.color.equals(color)));
  city.month = 1; view.syncSimulation(city);
  for (const [object, geometry, color] of foliage) {
    assert.equal(object.geometry, geometry);
    assert.ok(object.material.color.equals(color));
  }
  view._clearGroup(view.baseGroup);
});
