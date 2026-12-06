const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CB, renderer } = require('./helpers.cjs');

function town() {
  const city = new CB.CitySimulation({ size: 12, seed: 42 });
  for (const cell of city.grid.flat()) Object.assign(cell, {
    terrain: 'grass', elevation: 1, building: null, surface: 0, ground: 1.4, damage: 0,
  });
  city.money = 5000; city.month = 5;
  Object.assign(city.grid[5][5], { building: 'avenue', ground: 0.05, heat: 4 });
  city.recomputeFields(); city.advisors = new CB.AdvisorCouncil(city);
  return city;
}
function review(city, fires, floods) {
  city.month++; if (city.month > 12) { city.month = 1; city.year++; }
  city.environmentStats.fires = fires; city.environmentStats.flooded = floods;
  city.recomputeFields(); city.advisors.review(city);
  for (const report of city.advisors.history) if (!['fire', 'flood'].includes(report.key)) report.read = true;
}

test('routine disasters update current locations through quiet months without repeated interruptions', () => {
  const city = town();
  for (let month = 0; month < 24; month++) {
    city.grid[5][5]._burnedThisMonth = month % 2 === 0;
    city.grid[5][5]._floodPeak = month % 3 === 0 ? 1.1 : 0;
    review(city, month % 2 === 0 ? 1 : 0, month % 3 === 0 ? 1 : 0);
    assert.equal(city.advisors.nextBriefing(), null);
  }
  assert.ok(city.advisors.history.filter(r => ['fire', 'flood'].includes(r.key)).length <= 8);
});

test('major disaster briefings share a six-month interval that survives saving and quiet months', () => {
  const city = town(), briefings = [];
  for (const cell of city.grid.flat().slice(0, 12)) cell.building = 'road';
  for (let month = 0; month < 20; month++) {
    const fire = month % 3 === 0, flood = month % 3 === 1;
    for (const cell of city.grid.flat().slice(0, 12)) { cell._burnedThisMonth = fire; cell._floodPeak = flood ? 1.1 : 0; }
    review(city, fire ? 12 : 0, flood ? 12 : 0);
    const report = city.advisors.nextBriefing();
    if (report) { briefings.push(city.advisors.lastReviewMonth); city.advisors.readReport(report.id, true); }
    const saved = city.serialize(); assert.ok(city.deserialize(saved));
  }
  assert.ok(briefings.length > 1);
  assert.ok(briefings.every((m, i) => !i || m - briefings[i - 1] >= 6), JSON.stringify(briefings));
  const old = JSON.parse(city.serialize()); delete old.advisors.lastDisasterBriefingMonth;
  assert.ok(city.deserialize(JSON.stringify(old)), 'older council saves migrate');
});

test('a stable ongoing disaster stays current after the cooldown without becoming unread again', () => {
  const city = town(); city.grid[5][5]._burnedThisMonth = true;
  review(city, 1, 0);
  city.advisors.readReport(city.advisors.history.find(r => r.key === 'fire').id);
  for (let month = 0; month < 14; month++) {
    review(city, 1, 0);
    const report = city.advisors.history.find(r => r.key === 'fire');
    assert.equal(report.month, city.advisors.lastReviewMonth);
    assert.equal(report.read, true);
  }
});

test('avenue advice explains dry street trees and offers only safe, affordable local plans', () => {
  const city = town(), before = city.serialize();
  const advice = CB.getIncidentAdvice(city, 'fire', { x: 5, y: 5 });
  assert.match(advice.title, /Green Avenue/);
  assert.match(advice.diagnosis, /combustible street trees/);
  assert.match(advice.recommendation, /Capture runoff/);
  assert.ok(advice.choices.some(c => c.tool === 'wetland'));
  assert.ok(advice.choices.some(c => c.tool === 'forest'));
  for (const choice of advice.choices) {
    assert.equal(city.grid[choice.x][choice.y].building, null);
    assert.equal(city.canPlace(choice.tool, choice.x, choice.y).cost, choice.cost);
  }
  assert.equal(city.serialize(), before, 'advice and planning do not spend money or change the valley');
  for (const cell of city.grid.flat()) cell.building = 'road';
  assert.equal(CB.getIncidentAdvice(city, 'fire', { x: 5, y: 5 }).choices.length, 0, 'occupied sites are not proposed');
});

test('recovered burns do not recommend needless construction; flood advice distinguishes peak from current depth', () => {
  const city = town(); city.grid[5][5].ground = 1.4; city.recomputeFields();
  const fire = CB.getIncidentAdvice(city, 'fire', { x: 5, y: 5 });
  assert.equal(fire.choices.length, 0); assert.match(fire.recommendation, /no new building/);
  const flood = CB.getIncidentAdvice(city, 'flood', { x: 5, y: 5, peakDepth: 1.1 });
  assert.match(flood.diagnosis, /flood has receded/);
  assert.match(flood.diagnosis, /no remaining damage/);
});

test('receded flood advice separates automatic recovery from optional prevention and omits unrelated pumps', () => {
  const city = town(); Object.assign(city.grid[5][5], { surface: 0.24, damage: 0.1 });
  const advice = CB.getIncidentAdvice(city, 'flood', { x: 5, y: 5, peakDepth: 0.82 });
  assert.match(advice.diagnosis, /below its 0.65 damage threshold/);
  assert.match(advice.diagnosis, /recovers automatically/);
  assert.match(advice.recommendation, /no water-removal job to do now/);
  assert.doesNotMatch(advice.diagnosis + advice.recommendation, /pump|keep buildings and roads in place/i);
});

test('built-up catchments offer road retrofits and explain district-scale limits', () => {
  const city = town();
  for (const cell of city.grid.flat()) cell.building = 'road';
  Object.assign(city.grid[5][5], { building: 'residential', level: 2, surface: 0.33, damage: 0.3 });
  city.recomputeFields();
  const before = city.serialize();
  const advice = CB.getIncidentAdvice(city, 'flood', { x: 5, y: 5, peakDepth: 1.32 }, { affectedCount: 30 });
  const upgrade = advice.choices.find(c => c.tool === 'avenue');
  assert.ok(upgrade);
  assert.equal(upgrade.cost, 50);
  assert.equal(city.grid[upgrade.x][upgrade.y].building, 'road');
  assert.match(advice.recommendation, /district plan, not one marsh/);
  assert.match(advice.recommendation, /without clearing another lot/);
  assert.equal(city.serialize(), before);
});

test('fully retrofitted districts explain redevelopment and unaffordable work separately', () => {
  const city = town();
  for (const cell of city.grid.flat()) cell.building = 'avenue';
  Object.assign(city.grid[5][5], { building: 'eco_industry', level: 0 });
  let advice = CB.getIncidentAdvice(city, 'flood', { x: 5, y: 5, peakDepth: 0.82 });
  assert.equal(advice.choices.length, 0);
  assert.match(advice.recommendation, /zone is vacant or abandoned/);
  assert.match(advice.recommendation, /raise its terrain, then rebuild/);
  assert.match(advice.recommendation, /redirect flooding to neighbours/);
  city.grid[4][5].building = 'road'; city.money = 10;
  advice = CB.getIncidentAdvice(city, 'flood', { x: 5, y: 5, peakDepth: 0.82 });
  assert.match(advice.recommendation, /starts at \$50, above the current \$10 budget/);
  assert.doesNotMatch(advice.recommendation, /clear this lot/);
});

test('guided cutaway reveals a road without removing data and restores nearby buildings and batches', () => {
  const city = town(), view = renderer();
  Object.assign(city.grid[5][6], { building: 'residential', level: 3 }); city.grid[5][4].building = 'road';
  city.recomputeFields(); view.syncSimulation(city);
  const before = city.serialize();
  view.setIncidentSites([{ x: 5, y: 5 }], 0, 'fire'); view.setIncidentCutaway(true);
  assert.equal(view.buildingGroups[5][6].visible, false);
  view.syncSimulation(city);
  assert.equal(view.buildingGroups[5][6].visible, false, 'monthly and overlay refreshes preserve the cutaway');
  assert.equal(view.buildingBatches.ranges.get('5,6').length, 0);
  assert.equal(view.buildingGroups[5][5].visible, true);
  assert.equal(view.buildingGroups[5][4].visible, true);
  view.setIncidentSites([]);
  assert.equal(view.buildingGroups[5][6].visible, true);
  assert.ok(view.buildingBatches.ranges.get('5,6').length > 0);
  assert.equal(city.serialize(), before);
  view._clearGroup(view.baseGroup);
});
