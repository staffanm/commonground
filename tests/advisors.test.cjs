const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { CB } = require('./helpers.cjs');

function town(climate = 'temperate') {
  const city = new CB.CitySimulation({ size: 12, seed: 42, climate });
  for (const c of city.grid.flat()) Object.assign(c, {
    terrain: 'grass', elevation: 1, building: null, surface: 0, ground: 1.4,
    heat: 0, vegetation: 1, soilMaturity: 1, damage: 0, reserveWear: 0,
  });
  for (let x = 4; x < 7; x++) Object.assign(city.grid[x][4], { building: 'residential', level: 1 });
  city.grid[5][5].building = 'road';
  city.grid[4][5].building = 'solar';
  city.grid[6][5].building = 'water_pump';
  city.recomputeFields();
  city.advisors = new CB.AdvisorCouncil(city);
  return city;
}
function advance(city, recompute = true) {
  city.month++;
  if (city.month > 12) { city.month = 1; city.year++; }
  if (recompute) city.recomputeFields();
  return city.advisors.review(city);
}
const report = (fresh, key) => fresh.find(r => r.key === key);

test('a quiet empty valley does not interrupt the player', () => {
  const city = new CB.CitySimulation({ size: 12, seed: 42 });
  for (let i = 0; i < 12; i++) assert.deepEqual(advance(city), []);
  assert.equal(city.advisors.nextBriefing(), null);
});

test('a naturally low ecological score is not treated as a new habitat crisis', () => {
  const city = town();
  Object.assign(city.ecology, { pollinators: 35, songbirds: 38, aquatic: 90, wildlife: 45 });
  city.metrics.organic = 43;
  city.advisors = new CB.AdvisorCouncil(city);
  for (let month = 0; month < 12; month++) assert.equal(report(advance(city, false), 'habitat'), undefined);
  assert.ok(!city.advisors.history.some(r => r.key === 'habitat'));
});

test('habitat reports follow cumulative decline, persist while damaged and clear after recovery', () => {
  const city = town();
  city.ecology.pollinators = 45;
  city.advisors = new CB.AdvisorCouncil(city);
  for (const value of [43, 41, 39]) {
    city.ecology.pollinators = value;
    assert.equal(report(advance(city, false), 'habitat'), undefined);
  }
  city.ecology.pollinators = 37;
  const habitat = report(advance(city, false), 'habitat');
  assert.ok(habitat);
  assert.match(habitat.message, /Pollinator health is 37\/100, compared with 45/);
  advance(city, false);
  assert.equal(habitat.resolved, false, 'stable damaged habitat has not recovered');
  city.ecology.pollinators = 40;
  advance(city, false);
  assert.equal(habitat.resolved, true);
  city.ecology.pollinators = 36;
  assert.ok(report(advance(city, false), 'habitat'), 'a genuine relapse is reported');
});

test('habitat warnings identify the declining species rather than an unchanged weaker species', () => {
  const city = town();
  Object.assign(city.ecology, { pollinators: 24, songbirds: 48, aquatic: 90, wildlife: 60 });
  city.metrics.organic = 20;
  city.advisors = new CB.AdvisorCouncil(city);
  city.ecology.songbirds = 38;
  const habitat = report(advance(city, false), 'habitat');
  assert.match(habitat.message, /Songbird health is 38\/100, compared with 48/);
  assert.doesNotMatch(habitat.message, /Pollinator/);
  assert.equal(habitat.grade, 2, 'a naturally low, unchanged score does not escalate the report');
});

test('small starter towns do not imply valley-wide habitat damage across climates and map sizes', () => {
  for (const climate of Object.keys(CB.CLIMATES)) for (const size of [24, 34, 44]) {
    const city = new CB.CitySimulation({ size, seed: 42, climate });
    const before = { ...city.ecology };
    const plots = city.grid.flat().filter(c => c.terrain === 'grass' && c.elevation === 1);
    ['road', 'avenue', 'coal', 'water_pump', 'residential', 'residential', 'industrial', 'commercial']
      .forEach((building, i) => Object.assign(plots[i], { building, level: 1 }));
    city.recomputeFields();
    city.stepMonth();
    assert.ok(!city.advisors.history.some(r => r.key === 'habitat'), `${climate}, ${size}`);
    assert.ok(city.ecology.pollinators >= before.pollinators - 3, `${climate}, ${size}: small pollution footprint`);
    assert.ok(city.stats.avgPollution > 1, 'pollution still affects the town locally');
  }
});

test('major pollution still produces an immediate habitat warning and scaling severity', () => {
  const city = new CB.CitySimulation({ size: 34, seed: 42, climate: 'oceanic' });
  const plots = city.grid.flat().filter(c => c.terrain === 'grass');
  const pollute = count => {
    plots.slice(0, count).forEach((c, i) => Object.assign(c, { building: i % 4 ? 'industrial' : 'coal', level: 3 }));
  };
  pollute(120);
  const habitat = report(advance(city), 'habitat');
  assert.ok(habitat, 'no grace period hides actual large losses');
  assert.match(habitat.message, /Air pollution across the valley/);
  assert.equal(habitat.grade, 2);
  pollute(240);
  assert.equal(report(advance(city), 'habitat').grade, 3, 'severe deterioration bypasses cooldown');
});

test('corridor warnings compare against observed habitat and ignore tiny connections', () => {
  const city = town();
  city.stats.largestCorridor = 100;
  city.advisors = new CB.AdvisorCouncil(city);
  city.stats.largestCorridor = 70;
  const habitat = report(advance(city, false), 'habitat');
  assert.ok(habitat);
  assert.ok(habitat.evidence.some(line => line.includes('70 tiles (reference 100)')));
  advance(city, false);
  assert.equal(habitat.resolved, false);
  city.stats.largestCorridor = 90;
  advance(city, false);
  assert.equal(habitat.resolved, true);
  const small = town();
  small.stats.largestCorridor = 4;
  small.advisors = new CB.AdvisorCouncil(small);
  small.stats.largestCorridor = 2;
  assert.equal(report(advance(small, false), 'habitat'), undefined);
});

test('habitat references preserve cumulative losses across saving and migrate older saves', () => {
  const city = town();
  city.ecology.pollinators = 50;
  city.advisors = new CB.AdvisorCouncil(city);
  city.ecology.pollinators = 45;
  advance(city, false);
  const state = city.advisors.serialize();
  const restored = CB.AdvisorCouncil.restore(state, city);
  assert.deepEqual(restored.serialize(), state);
  city.advisors = restored;
  city.ecology.pollinators = 39;
  assert.ok(report(advance(city, false), 'habitat'));
  const legacy = city.advisors.serialize();
  delete legacy.habitatReference;
  const migrated = CB.AdvisorCouncil.restore(legacy, city);
  assert.ok(migrated);
  assert.deepEqual(CB.AdvisorCouncil.restore(migrated.serialize(), city).serialize(), migrated.serialize());
  const intact = city.serialize();
  for (const reference of [null, [], {}, { ...state.habitatReference, pollinators: -1 },
    { ...state.habitatReference, habitat: 101 }, { ...state.habitatReference, corridor: 10000 }]) {
    const data = JSON.parse(intact);
    data.advisors.habitatReference = reference;
    assert.equal(city.deserialize(JSON.stringify(data)), false);
    assert.equal(city.serialize(), intact);
  }
});

test('worsening utilities produce a factual, spatial briefing without consuming randomness', () => {
  const city = town();
  city.grid[4][5].damage = 1;
  const rng = city._rngState;
  const fresh = advance(city), power = report(fresh, 'power');
  assert.ok(power);
  assert.equal(power.advisor, 'energy');
  assert.equal(power.grade, 3);
  assert.equal(power.overlay, 'utilities');
  assert.ok(city.grid[power.target.x][power.target.y].building);
  assert.match(power.message, new RegExp(String(city.stats.powerDemand)));
  assert.match(power.action, /Solar & Wind/);
  assert.equal(city._rngState, rng);
  assert.equal(city.advisors.nextBriefing().id, power.id);
});

test('inspection, recomputation and same-month reviews cannot generate duplicate briefings', () => {
  const city = town();
  city.grid[4][5].damage = 1;
  advance(city);
  const before = JSON.stringify(city.advisors.serialize());
  city.recomputeFields();
  city.explainTile(city.grid[4][4]);
  assert.deepEqual(city.advisors.review(city), []);
  assert.equal(JSON.stringify(city.advisors.serialize()), before);
});

test('stable problems stay quiet, genuine recovery clears the record, and a relapse is reported', () => {
  const city = town();
  city.grid[4][5].damage = 1;
  const power = report(advance(city), 'power');
  for (let month = 0; month < 8; month++) assert.equal(report(advance(city), 'power'), undefined);
  assert.equal(city.advisors.history.filter(r => r.key === 'power').length, 1);
  city.grid[4][5].damage = 0;
  advance(city);
  assert.equal(power.resolved, true);
  city.grid[4][5].damage = 1;
  assert.ok(report(advance(city), 'power'));
});

test('urgent escalation bypasses a topic cooldown; continuing decline obeys the cooldown', () => {
  const city = town();
  city.stats.waterQuality = 70;
  const first = report(advance(city, false), 'quality');
  assert.equal(first.grade, 2);
  city.stats.waterQuality = 30;
  const escalation = report(advance(city, false), 'quality');
  assert.equal(escalation.grade, 3);
  for (const quality of [24, 18, 12]) {
    city.stats.waterQuality = quality;
    assert.equal(report(advance(city, false), 'quality'), undefined);
  }
  for (let month = 0; month < 2; month++) advance(city, false);
  city.stats.waterQuality = 0;
  assert.ok(report(advance(city, false), 'quality'));
});

test('popup preferences, prioritization and read state prevent a queue of repeated interruptions', () => {
  const city = town();
  city.grid[4][5].damage = 1;
  advance(city);
  const council = city.advisors;
  council.autoBriefings = false;
  assert.equal(council.nextBriefing(), null);
  council.autoBriefings = true;
  const popup = council.nextBriefing(), before = council.unreadCount;
  council.readReport(popup.id, true);
  assert.equal(council.unreadCount, before - 1);
  assert.equal(council.nextBriefing(), null, 'at most one popup in a month');
  assert.ok(council.history.some(r => r.presented));
});

test('water-quality hysteresis and peak-severity memory prevent threshold oscillation from causing repeated interruptions', () => {
  const city = town();
  city.stats.waterQuality = 85;
  assert.ok(report(advance(city, false), 'quality'), 'a sharp decline is reported before the low threshold');
  city.stats.waterQuality = 82;
  assert.equal(report(advance(city, false), 'quality'), undefined);
  city.stats.waterQuality = 30;
  assert.ok(report(advance(city, false), 'quality'));
  for (const quality of [46, 44, 46, 44]) {
    city.stats.waterQuality = quality;
    assert.equal(report(advance(city, false), 'quality'), undefined);
  }
  city.stats.waterQuality = 92;
  advance(city, false);
  assert.ok(city.advisors.history.filter(r => r.key === 'quality').every(r => r.resolved));
});

test('cold-climate and hot-climate advice respect the opposite value of urban warmth', () => {
  const hot = town('arid');
  const cold = town('polar');
  for (const c of hot.grid.flat()) if (c.building === 'residential') c.heat = 5;
  for (const c of cold.grid.flat()) if (c.building === 'residential') c.heat = -5;
  const hotReport = report(advance(hot), 'temperature');
  const coldReport = report(advance(cold), 'temperature');
  assert.match(hotReport.action, /shade/);
  assert.match(hotReport.message, /cooling/);
  assert.match(coldReport.action, /useful warmth/);
  assert.match(coldReport.message, /heating/);
  assert.equal(coldReport.overlay, 'heat');
});

test('low aquifers lead to recharge advice rather than an unconditional instruction to build pumps', () => {
  const city = town('arid');
  city.grid[6][5].ground = 0.1;
  const fresh = advance(city);
  const aquifer = report(fresh, 'aquifer'), water = report(fresh, 'water');
  assert.equal(aquifer.target.x, 6);
  assert.match(aquifer.action, /consume groundwater/);
  assert.equal(aquifer.overlay, 'ground');
  assert.match(water.action, /another pump in the same dry patch/);
});

test('flood, fire and spring snow briefings use the actual event evidence', () => {
  const city = town('polar');
  city.environmentStats.flooded = 2;
  city.environmentStats.repairs = 37;
  city.environmentStats.fires = 1;
  city.grid[4][4].damage = 0.5;
  for (const c of city.grid.flat()) if (c.building) c.snow = 1.4;
  const fresh = advance(city);
  assert.match(report(fresh, 'flood').message, /2 buildings or roads/);
  assert.ok(report(fresh, 'flood').evidence.includes('Repair bill: $37'));
  assert.match(report(fresh, 'fire').message, /1 tiles burned/);
  assert.equal(report(fresh, 'thaw').overlay, 'snow');
});

test('disaster map links identify the event site rather than unrelated damaged infrastructure', () => {
  const city = town();
  city.environmentStats.flooded = 1;
  city.environmentStats.fires = 1;
  Object.assign(city.grid[4][4], {damage: 0.1, _floodPeak: 1.1});
  Object.assign(city.grid[6][4], {damage: 0.9, _floodPeak: 0});
  Object.assign(city.grid[1][1], {terrain: 'old_forest', damage: 0.15, vegetation: 0.35, _burnedThisMonth: true});
  const fresh = advance(city);
  assert.deepEqual(report(fresh, 'flood').target, {x: 4, y: 4});
  assert.deepEqual(report(fresh, 'fire').target, {x: 1, y: 1});
});

test('score explanations name the actual largest pressure and report an affected home', () => {
  const city = town();
  city.metrics.citizens = 30;
  city.breakdown.citizens = [{ label: 'Home tax 15%', value: -20 }, { label: 'Smog near homes', value: -3 }];
  const neighbors = report(advance(city, false), 'neighbors');
  assert.match(neighbors.message, /Home tax 15%/);
  assert.match(neighbors.message, /−20|-20/);
  assert.equal(city.grid[neighbors.target.x][neighbors.target.y].building, 'residential');
});

test('budget briefings explain cash runway and lead to the budget, not an arbitrary tile', () => {
  const city = town();
  city.money = 200;
  city.stats.netIncome = -100;
  const budget = report(advance(city, false), 'budget');
  assert.equal(budget.grade, 3);
  assert.match(budget.message, /2 months/);
  assert.equal(budget.budget, true);
  assert.equal(budget.target, null);
});

test('reserve visitor overload and farm losses produce local, practical recommendations', () => {
  const city = town();
  for (let x = 7; x < 10; x++) for (let y = 6; y < 10; y++) {
    Object.assign(city.grid[x][y], { building: 'reserve', terrain: 'old_forest' });
  }
  city.grid[7][5].building = 'lodge';
  city.grid[7][4].building = 'road';
  Object.assign(city.grid[1][1], { building: 'farm', ground: 0.1 });
  const fresh = advance(city);
  const visitors = report(fresh, 'tourism'), harvest = report(fresh, 'harvest');
  assert.equal(visitors.overlay, 'visitorPressure');
  assert.match(visitors.action, /Parks or Green Avenues/);
  assert.equal(visitors.target.x, 7);
  assert.equal(harvest.target.x, 1);
  assert.match(harvest.message, /short of groundwater/);
});

test('soil reports remain active during slow recovery rather than declaring a stable damaged field fixed', () => {
  const city = town();
  for (const c of city.grid.flat()) c.soilMaturity = 0.5;
  const soil = report(advance(city), 'soil');
  assert.ok(soil);
  advance(city);
  assert.equal(soil.resolved, false);
  for (const c of city.grid.flat()) c.soilMaturity = 1;
  advance(city);
  assert.equal(soil.resolved, true);
});

test('the monthly simulation reviews advisors automatically and bounded history keeps newest reports', () => {
  const city = town();
  city.grid[4][5].damage = 1;
  city.stepMonth();
  assert.ok(city.advisors.history.some(r => r.key === 'power'));
  for (let i = 0; i < 35; i++) {
    city.grid[4][5].damage = i % 2 ? 0 : 1;
    advance(city);
  }
  assert.ok(city.advisors.history.length <= CB.ADVISOR_SETTINGS.historyLimit);
  assert.equal(city.advisors.history[0].month, (city.year - 1) * 12 + city.month - 1);
});

test('saved advisors preserve thresholds, cooldowns, identities and read preferences without replay', () => {
  const city = town('polar');
  city.grid[4][5].damage = 1;
  advance(city);
  const popup = city.advisors.nextBriefing();
  city.advisors.readReport(popup.id, true);
  city.advisors.autoBriefings = false;
  const save = city.serialize(), copy = town();
  assert.ok(copy.deserialize(save));
  assert.equal(copy.serialize(), save);
  assert.equal(copy.advisors.nextBriefing(), null);
  assert.deepEqual(CB.createAdvisorRoster(copy.seed), CB.createAdvisorRoster(city.seed));
  assert.equal(report(advance(copy), 'power'), undefined);
  const legacy = JSON.parse(save); delete legacy.advisors;
  assert.ok(copy.deserialize(JSON.stringify(legacy)));
  assert.equal(copy.advisors.history.length, 0);
});

test('new reports cannot evict the last report about an unresolved chronic problem', () => {
  const city = town();
  city.grid[4][5].damage = 1;
  const power = report(advance(city), 'power');
  for (let month = 0; month < 60; month++) {
    city.stats.waterQuality = month % 2 ? 92 : 30;
    advance(city, false);
  }
  assert.ok(city.advisors.history.length <= CB.ADVISOR_SETTINGS.historyLimit);
  assert.ok(city.advisors.history.some(r => r.id === power.id && !r.resolved));
  assert.ok(city.advisors.history.some(r => r.key === 'quality'));
});

test('malformed report metadata is rejected before replacing the current valley', () => {
  const city = town();
  city.grid[4][5].damage = 1; advance(city);
  const save = city.serialize();
  for (const corrupt of [
    data => { data.advisors.history[0].advisor = '__proto__'; },
    data => { data.advisors.history[0].overlay = '__proto__'; },
    data => { data.advisors.history[0].target = {x: 10000, y: 1}; },
    data => { data.advisors.history[0].grade = 99; },
    data => { data.advisors.previous.quality = null; },
    data => { data.advisors.lastReviewMonth = 99999; },
  ]) {
    const data = JSON.parse(save); corrupt(data);
    assert.equal(city.deserialize(JSON.stringify(data)), false);
    assert.equal(city.serialize(), save);
  }
});

test('portraits are deterministic, use no simulation RNG and keep a broad range of looks', () => {
  const city = town(), state = city._rngState;
  const roster = CB.createAdvisorRoster(city.seed);
  assert.deepEqual(CB.createAdvisorRoster(city.seed), roster);
  assert.notDeepEqual(CB.createAdvisorRoster(43), roster);
  assert.equal(new Set(roster.map(p => p.skin)).size, 6);
  assert.equal(new Set(roster.map(p => p.name)).size, roster.length);
  assert.ok(new Set(roster.map(p => p.hair)).size >= 5);
  assert.ok(new Set(roster.map(p => p.age)).size >= 3);
  assert.equal(city._rngState, state);
  const svg = CB.advisorPortraitSVG(roster[0], 'temperate');
  assert.match(svg, /role="img"/);
  assert.match(svg, /aria-label=/);
  assert.doesNotMatch(svg, /NaN|undefined|<image|<script/);
});

test('latitude changes wardrobe and setting while the underlying identity stays fixed', () => {
  const roster = CB.createAdvisorRoster(42), before = JSON.stringify(roster);
  for (const person of roster) {
    const portraits = Object.keys(CB.CLIMATES).map(climate => CB.advisorPortraitSVG(person, climate));
    assert.equal(new Set(portraits).size, Object.keys(CB.CLIMATES).length);
    const skies = portraits.map(svg => svg.match(/<rect width="180" height="208" rx="12" fill="([^"]+)"/)[1]);
    assert.equal(new Set(skies).size, Object.keys(CB.CLIMATES).length);
    for (const svg of portraits) {
      assert.ok(svg.includes(person.name));
      assert.doesNotMatch(svg, /NaN|undefined|<script|<image|\bhref=/);
    }
    assert.notEqual(CB.advisorPortraitSVG(person, 'polar', 'calm'), CB.advisorPortraitSVG(person, 'polar', 'concerned'));
  }
  assert.equal(JSON.stringify(roster), before);
});

test('portrait labels are escaped, and every gallery and dialog script is available offline', () => {
  const person = CB.createAdvisorRoster(42)[0];
  const svg = CB.advisorPortraitSVG({...person, name: '<script>alert(1)</script>'});
  assert.doesNotMatch(svg, /<script>/);
  assert.match(svg, /&lt;script&gt;/);
  const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
  for (const id of ['advisor-modal', 'council-modal', 'advisor-modal-title', 'advisor-evidence', 'btn-council']) {
    assert.ok(html.includes(`id="${id}"`));
  }
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
  for (const file of scripts) assert.ok(fs.existsSync(require('node:path').resolve(__dirname, '..', file)));
  assert.ok(scripts.indexOf('js/advisors.js') < scripts.indexOf('js/simulation.js'));
  assert.ok(scripts.indexOf('js/advisor-panel.js') < scripts.indexOf('js/main.js'));
});

test('a contact sheet fits every climate portrait as self-contained vector art', () => {
  const svg = CB.advisorContactSheetSVG(42);
  assert.equal((svg.match(/data-advisor=/g) || []).length, CB.ADVISORS.length * Object.keys(CB.CLIMATES).length);
  const height = Number(svg.match(/viewBox="0 0 1060 (\d+)"/)[1]);
  for (const match of svg.matchAll(/<svg x="\d+" y="(\d+)" width="180" height="208"/g)) {
    assert.ok(Number(match[1]) + 243 < height, 'portraits and captions fit in the exported sheet');
  }
  for (const climate of Object.keys(CB.CLIMATES)) {
    assert.equal((svg.match(new RegExp(`data-climate="${climate}"`, 'g')) || []).length, 10);
  }
  assert.doesNotMatch(svg, /<image|<script|\bhref=|NaN|undefined/);
  assert.equal(CB.advisorContactSheetSVG(42), svg);
});
