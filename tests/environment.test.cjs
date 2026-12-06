const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CB, renderer } = require('./helpers.cjs');

// Closed, dry rock basin: water and pollutant budgets are easy to inspect.
function basin(climate = 'temperate') {
  const city = new CB.CitySimulation({ size: 12, seed: 1, climate });
  for (const c of city.grid.flat()) Object.assign(c, {
    terrain: 'rock', elevation: 4, building: null, level: 1, surface: 0,
    ground: 1.4, waterPollution: 0, flow: 0, flowMonths: 0, snow: 0,
    heat: 0, vegetation: 1, soilMaturity: 1, damage: 0, reserveWear: 0,
  });
  city._flowOrder = null;
  city.recomputeFields();
  return city;
}
const near = (a, b, message) => assert.ok(Math.abs(a - b) < 1e-9, `${message || ''}: ${a} vs ${b}`);
const sum = (city, key) => city.grid.flat().reduce((s, c) => s + c[key], 0);

test('water follows height plus depth, pools behind a ridge and conserves water and pollutant mass', () => {
  const city = basin();
  const a = city.grid[5][5], b = city.grid[6][5];
  Object.assign(a, { elevation: 2, surface: 1, waterPollution: 2 });
  Object.assign(b, { elevation: 1, surface: 0 });
  // Use impermeable pavement to make exact transport independent of infiltration.
  a.building = b.building = 'road';
  const water = sum(city, 'surface') + sum(city, 'ground'), pollution = sum(city, 'waterPollution');
  city._flowWater();
  near(sum(city, 'surface') + sum(city, 'ground'), water, 'water is conserved');
  near(sum(city, 'waterPollution'), pollution, 'pollutant is conserved');
  assert.ok(b.surface > 0.9 && b.waterPollution > 1.9);
  assert.equal(city.grid[7][5].surface, 0, 'the ridge holds the pool');
  const order = city._flowOrder;
  city._flowWater();
  assert.equal(city._flowOrder, order, 'unchanged terrain reuses its order');
  // A lower bed whose pool is higher than its neighbor must send water uphill by bed height.
  Object.assign(a, { elevation: 2, surface: 0 });
  Object.assign(b, { elevation: 1, surface: 2 });
  city._flowWater();
  assert.ok(a.surface > 0, 'backwater follows water level, not bed height alone');
});

test('infiltration handles a nearly dry tile without creating water; treatment is local', () => {
  const city = basin(), c = city.grid[5][5];
  Object.assign(c, { building: 'wetland', surface: 0.001, waterPollution: 1 });
  const ground = c.ground;
  city._flowWater();
  near(c.ground - ground, 0.001);
  near(c.surface, 0);
  near(c.waterPollution, 1 - CB.WATER.surfaces.wetland.filter);
  const dryWetland = city.grid[1][1]; dryWetland.building = 'wetland';
  const before = c.waterPollution;
  city._flowWater();
  near(c.waterPollution, before * (1 - CB.WATER.surfaces.wetland.filter));
  const paved = city.getWaterProperties({ ...c, building: 'road' });
  assert.ok(city.getWaterProperties(c).absorb > paved.absorb * 50);
});

test('fully draining a tile cannot transport more pollution than the tile contains', () => {
  const city = basin(), source = city.grid[5][5], destination = city.grid[6][5];
  Object.assign(source, { elevation: 2, surface: 0.1, waterPollution: 0.05 });
  destination.elevation = 1;
  // Isolate transport from absorption and filtering. The old multiply-first calculation
  // transfers 0.05000000000000001, leaving a negative residue that invalidates a save.
  city.getWaterProperties = () => ({ absorb: 0, filter: 0 });
  city._flowWater();
  assert.equal(source.surface, 0);
  assert.equal(source.waterPollution, 0);
  assert.equal(destination.waterPollution, 0.05);
  assert.ok(city.grid.flat().every(c => c.waterPollution >= 0));
});

test('groundwater diffusion conserves groundwater and spreads slowly', () => {
  const city = basin(), c = city.grid[5][5];
  c.ground = 5;
  const total = sum(city, 'ground'), neighbour = city.grid[6][5];
  city._diffuseGround();
  near(sum(city, 'ground'), total);
  assert.ok(neighbour.ground > 1.4 && neighbour.ground < 1.6);
  assert.ok(c.ground > 4);
});

test('storms flood an inland paved depression; an upstream wetland reduces damage', () => {
  function storm(wetland) {
    const city = basin();
    for (const c of city.grid.flat()) c.elevation = 0;
    for (const [x, y] of [[4, 5], [5, 4], [5, 6]]) city.grid[x][y].elevation = 4;
    const lot = city.grid[6][5], uphill = city.grid[5][5];
    Object.assign(lot, { building: 'solar', elevation: 1 });
    Object.assign(uphill, { building: wetland ? 'wetland' : 'road', elevation: 2 });
    city.year = 2; city.month = 7; city.event = { id: 'storm', year: 2 };
    city._stepWater();
    return { city, lot };
  }
  const paved = storm(false), protectedTown = storm(true);
  assert.ok(paved.lot.damage > 0, 'inland runoff damages infrastructure');
  assert.ok(protectedTown.lot.damage < paved.lot.damage, `${protectedTown.lot.damage} < ${paved.lot.damage}`);
  assert.ok(paved.city.environmentStats.repairs > 0);
  assert.ok(paved.city.getPowerOutput(paved.lot) > 0);
});

test('drought depletes farms and wells; a dry month stops runoff after the settling window', () => {
  const city = basin('arid'), farm = city.grid[5][5], well = city.grid[6][5];
  Object.assign(farm, { building: 'farm', terrain: 'grass', ground: 0.6 });
  Object.assign(well, { building: 'water_pump', ground: 0.6 });
  city.year = 2; city.month = 4; city.event = { id: 'drought', year: 2 };
  city.stats.waterDemand = city.stats.waterSupply = 70;
  const crop = city.getFarmYield(farm), supply = city.getWaterOutput(well);
  let passes = 0;
  const flow = city._flowWater.bind(city);
  city._flowWater = () => { passes++; flow(); };
  // Prevent a neighboring aquifer from hiding the well's depletion.
  for (const c of city.grid.flat()) c.ground = 0.6;
  city._runoffTicks = 1;
  city._stepWater();
  assert.equal(passes, CB.WATER.passes);
  city._stepWater();
  assert.equal(passes, CB.WATER.passes, 'no more flow passes while dry');
  assert.ok(city.getFarmYield(farm) < crop);
  assert.ok(city.getWaterOutput(well) < supply);
  assert.equal(sum(city, 'surface'), 0);
});

test('blizzards store snow without recharge, and spring melt enters the water system', () => {
  const city = basin(), c = city.grid[5][5];
  city.year = 2; city.month = 10; city.event = { id: 'cold', year: 2 };
  const ground = c.ground;
  city._stepWater();
  assert.ok(c.snow > 0 && c.ground < ground);
  assert.equal(sum(city, 'surface'), 0);
  const snow = c.snow;
  city.month = 1; city.year++;
  city._stepWater();
  assert.ok(c.snow < snow);
  assert.ok(c.surface > 0);
});

test('streams require sustained flow and join habitat, while a road still fragments it', () => {
  const city = basin(), c = city.grid[5][5];
  c.flowMonths = CB.WATER.streamTicks - 1;
  city.recomputeFields();
  assert.equal(c.corridorId, -1);
  c.flowMonths++;
  city.recomputeFields();
  assert.ok(c.stream && c.corridorId >= 0 && c.biodiversity > 0);
  city._stepHeat();
  assert.ok(c.heat < city.grid[8][5].heat);
  c.building = 'road';
  city.recomputeFields();
  assert.equal(c.corridorId, -1);
});

test('terraforming invalidates flow sorting and resets soil and vegetation', () => {
  const city = basin(), c = city.grid[5][5];
  Object.assign(c, { elevation: 2, terrain: 'old_forest' });
  city.money = 100000;
  city._flowWater();
  assert.ok(city.applyTool('raise', 5, 5).ok);
  assert.equal(city._flowOrder, null);
  assert.equal(c.soilMaturity, 0);
  assert.equal(c.vegetation, 0);
  assert.equal(c.terrain, 'grass');
  city._flowWater();
  assert.equal(city._flowOrder[0].elevation, 4);
});

test('habitat services are local, improve crops and speed recovery, independent of global scores', () => {
  const city = basin(), nearFarm = city.grid[4][5], farFarm = city.grid[10][10];
  for (const c of [nearFarm, farFarm]) Object.assign(c, { building: 'farm', terrain: 'grass' });
  for (let x = 1; x <= 3; x++) for (let y = 4; y <= 6; y++) {
    Object.assign(city.grid[x][y], { terrain: 'old_forest', building: 'reserve' });
  }
  city.recomputeFields();
  assert.ok(nearFarm.pollination > farFarm.pollination);
  assert.ok(nearFarm.pestControl > farFarm.pestControl);
  assert.ok(city.getFarmYield(nearFarm) > city.getFarmYield(farFarm));
  const before = city.getFarmYield(farFarm);
  city.ecology.pollinators = 100;
  near(city.getFarmYield(farFarm), before, 'a distant score does not pollinate the farm');
  for (const c of [nearFarm, farFarm]) Object.assign(c, { building: 'residential', abandoned: true, vegetation: 0, soilMaturity: 0, damage: 0.5 });
  city._stepRecovery();
  assert.ok(nearFarm.vegetation > farFarm.vegetation);
  assert.ok(nearFarm.soilMaturity > farFarm.soilMaturity);
  assert.ok(nearFarm.damage < farFarm.damage);
});

test('heat advects east and cool air drains downhill; latitude reverses energy effects', () => {
  const city = basin(), hot = city.grid[4][5], east = city.grid[5][5], west = city.grid[3][5];
  Object.assign(hot, { building: 'industrial', heat: 5 });
  city._stepHeat();
  assert.ok(east.heat > west.heat);
  const forest = city.grid[8][8], downhill = city.grid[8][9];
  Object.assign(forest, { building: 'forest', elevation: 3 });
  downhill.elevation = 1;
  city._stepHeat();
  assert.ok(downhill.heat < city.grid[7][9].heat);
  city.climateId = 'arid';
  assert.ok(city.getHeatPowerFactor(hot) > 1);
  city.climateId = 'polar';
  assert.ok(city.getHeatPowerFactor(hot) < 1);
  const sheltered = city.grid[9][8];
  city.recomputeFields();
  assert.ok(sheltered.windbreak > 0);
  assert.ok(city.getHeatPowerFactor(sheltered) < city.getHeatPowerFactor({ ...sheltered, windbreak: 0 }));
});

test('hot exposed tiles evaporate faster and dry forests face fire risk', () => {
  const city = basin('arid'), hot = city.grid[5][5], cool = city.grid[7][5];
  city.month = 4;
  Object.assign(hot, { surface: 0.2, heat: 4 });
  Object.assign(cool, { surface: 0.2, heat: -2 });
  city._stepWater();
  assert.ok(hot.surface < cool.surface);
  Object.assign(hot, { building: 'forest', ground: 0, heat: 1 });
  city.recomputeFields();
  assert.ok(hot.fireRisk > 0);
  hot.ground = 2;
  city.recomputeFields();
  assert.equal(hot.fireRisk, 0);
});

function tourismCity(withTrails = false) {
  const city = basin();
  for (let x = 3; x <= 6; x++) for (let y = 4; y <= 6; y++) {
    Object.assign(city.grid[x][y], { building: 'reserve', terrain: 'old_forest', elevation: 1 });
  }
  Object.assign(city.grid[4][3], { building: 'lodge', terrain: 'grass', elevation: 1 });
  Object.assign(city.grid[4][2], { building: 'road', terrain: 'grass', elevation: 1 });
  if (withTrails) Object.assign(city.grid[5][3], { building: 'avenue', terrain: 'grass', elevation: 1 });
  city.recomputeFields();
  return city;
}

test('lodges use adjacent biodiversity and share local carrying capacity; trails prevent wear', () => {
  const crowded = tourismCity(), protectedCity = tourismCity(true);
  const lodge = crowded.grid[4][3], reserve = crowded.grid[4][4];
  assert.equal(lodge.visitors, CB.ECONOMY.lodge.guests);
  assert.ok(reserve.visitorPressure > 1);
  assert.ok(protectedCity.grid[4][4].visitorPressure <= 1);
  const income = crowded.stats.lodgeIncome;
  for (let month = 0; month < 60; month++) {
    crowded._stepRecovery(); protectedCity._stepRecovery();
    crowded.recomputeFields(); protectedCity.recomputeFields();
  }
  assert.ok(reserve.reserveWear > 0);
  assert.equal(protectedCity.grid[4][4].reserveWear, 0);
  crowded.recomputeFields();
  assert.ok(crowded.stats.lodgeIncome < income);
  const newIncome = crowded.stats.lodgeIncome;
  for (let x = 8; x <= 10; x++) for (let y = 8; y <= 10; y++) {
    Object.assign(crowded.grid[x][y], { building: 'reserve', terrain: 'old_forest' });
  }
  crowded.recomputeFields();
  assert.equal(crowded.stats.lodgeIncome, newIncome, 'remote reserves cannot fill these beds');
  Object.assign(crowded.grid[5][3], { building: 'lodge', elevation: 1 });
  Object.assign(crowded.grid[5][2], { building: 'road', elevation: 1 });
  crowded.recomputeFields();
  assert.equal(crowded.stats.lodgesFilled, 1, 'two lodges share twelve local wild tiles');
});

test('environment saves round-trip all layers, migrate legacy cells and reject corrupt state atomically', () => {
  const city = tourismCity();
  city.month = 7; city.year = 2; city.event = { id: 'storm', year: 2 };
  city.stepMonth();
  const saved = city.serialize(), copy = basin();
  assert.ok(copy.deserialize(saved));
  assert.equal(copy.serialize(), saved);
  for (const key of ['waterSupply', 'powerDemand', 'lodgeIncome', 'lodgeGuests']) near(copy.stats[key], city.stats[key], key);
  const bad = JSON.parse(saved);
  bad.cells[0][9] = -1;
  assert.equal(copy.deserialize(JSON.stringify(bad)), false);
  assert.equal(copy.serialize(), saved);
  const legacy = JSON.parse(saved);
  delete legacy.environmentVersion;
  legacy.cells = legacy.cells.map(c => c.slice(0, 9));
  assert.ok(copy.deserialize(JSON.stringify(legacy)));
  assert.equal(copy.grid[0][0].surface, 0);
  assert.ok(copy.grid[0][0].ground > 0);
});

test('old saves normalize only negligible negative pollution residues without discarding valley state', () => {
  const city = tourismCity(), copy = basin();
  city.year = 15; city.month = 11; city.money = 32548;
  const original = JSON.parse(city.serialize());
  const pollutionIndex = 9 + CB.ENVIRONMENT_FIELDS.indexOf('waterPollution');
  for (const residue of [-3.469446951953614e-18, -1e-14, -1e-12]) {
    const data = structuredClone(original);
    data.cells[32][pollutionIndex] = residue;
    assert.equal(copy.deserialize(JSON.stringify(data)), true);
    data.cells[32][pollutionIndex] = 0;
    assert.equal(copy.serialize(), JSON.stringify(data), 'all other cells, finances, dates and advisor records survive');
  }
  const before = copy.serialize();
  for (const residue of [-1.001e-12, -0.05, -Infinity, NaN]) {
    const invalid = structuredClone(original);
    invalid.cells[32][pollutionIndex] = residue;
    assert.equal(copy.deserialize(JSON.stringify(invalid)), false);
    assert.equal(copy.serialize(), before, 'a genuinely invalid save never replaces a live valley');
  }
  const invalid = structuredClone(original);
  invalid.cells[32][9 + CB.ENVIRONMENT_FIELDS.indexOf('surface')] = -1e-18;
  assert.equal(copy.deserialize(JSON.stringify(invalid)), false, 'the compatibility fix is specific to pollution rounding');
});

test('inspection, overlays and recomputation never advance persistent environment state', () => {
  const city = tourismCity();
  const before = city.serialize();
  city.recomputeFields(); city.recomputeFields();
  city.explainTile(city.grid[4][4]);
  for (const overlay of CB.OVERLAYS) CB.getOverlayColor(overlay.id, city.grid[4][4]);
  assert.equal(city.serialize(), before);
  const view = renderer();
  view.syncSimulation(city);
  view.overlayMode = 'surface'; view.syncSimulation(city);
  assert.equal(city.serialize(), before);
  const cold = CB.getOverlayColor('heat', { heat: -6 });
  const neutral = CB.getOverlayColor('heat', { heat: 0 });
  assert.notEqual(cold, neutral);
});

test('paused placement undo restores vegetation and all saved environmental fields', () => {
  const city = basin(), c = city.grid[5][5];
  c.terrain = 'grass'; c.elevation = 1; city.money = 100000;
  const values = CB.ENVIRONMENT_FIELDS.map(key => c[key]);
  assert.ok(city.applyTool('road', 5, 5, { isPaused: true }).ok);
  assert.ok(city.applyTool('bulldoze', 5, 5, { isPaused: true }).undone);
  assert.deepEqual(CB.ENVIRONMENT_FIELDS.map(key => c[key]), values);
});

test('cold-climate wind shelter and flood disruption produce the same bills and biodiversity after loading', () => {
  const city = basin('polar');
  Object.assign(city.grid[5][5], { terrain: 'grass', building: 'forest', elevation: 1 });
  Object.assign(city.grid[6][5], { terrain: 'grass', building: 'residential', level: 3,
    elevation: 1, heat: 2, constructionTimer: 3, damage: 0.3 });
  city.recomputeFields();
  const once = city.stats.powerDemand;
  city.recomputeFields();
  assert.equal(city.stats.powerDemand, once, 'derived fields must settle in one recomputation');
  const copy = basin();
  assert.ok(copy.deserialize(city.serialize()));
  assert.equal(copy.stats.powerDemand, once);
  assert.deepEqual(copy.ecology, city.ecology);
  near(copy.grid[5][5].biodiversity, city.grid[5][5].biodiversity);
  assert.equal(copy.grid[6][5].constructionTimer, 3);
});

test('tourism employment reduces crowd complaints without adding more visitors', () => {
  const city = tourismCity(), lodge = city.grid[4][3], home = city.grid[1][1];
  Object.assign(home, { building: 'residential', level: 1, terrain: 'grass' });
  city.recomputeFields();
  const crowd = () => city.breakdown.citizens.find(row => row.label.startsWith('Tourist crowds')).value;
  const initialComplaint = crowd(), guests = city.stats.lodgeGuests;
  const jobs = CB.ECONOMY.lodge.jobs;
  try {
    CB.ECONOMY.lodge.jobs = jobs / 2;
    city.recomputeFields();
    assert.equal(city.stats.lodgeGuests, guests);
    assert.ok(crowd() < initialComplaint, 'fewer tourism employees means more visitor annoyance');
    assert.ok(lodge.visitors > 0);
  } finally {
    CB.ECONOMY.lodge.jobs = jobs;
  }
});
