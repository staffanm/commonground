window.CityBuilder = window.CityBuilder || {};

(function (CB) {
  CB.ADVISORS = [
    { id: 'water', title: 'Water advisor', color: '#167885', voice: 'Let’s follow the water.' },
    { id: 'ecology', title: 'Ecology advisor', color: '#467635', voice: 'A healthy valley needs connections.' },
    { id: 'energy', title: 'Energy & climate advisor', color: '#99621c', voice: 'Let’s plan for the difficult season.' },
    { id: 'transport', title: 'Transport advisor', color: '#316c96', voice: 'Give people a useful way through.' },
    { id: 'finance', title: 'City treasurer', color: '#9b5135', voice: 'Let’s give the budget some breathing room.' },
    { id: 'community', title: 'Community advisor', color: '#a84e62', voice: 'Here’s what our neighbors are feeling.' },
    { id: 'business', title: 'Local economy advisor', color: '#765082', voice: 'A town needs livelihoods as well as buildings.' },
    { id: 'land', title: 'Land & food advisor', color: '#667529', voice: 'Good soil is working infrastructure.' },
    { id: 'safety', title: 'Emergency coordinator', color: '#a55326', voice: 'Let’s make room for the unexpected.' },
    { id: 'tourism', title: 'Reserve & tourism advisor', color: '#167668', voice: 'Let’s keep this a place worth visiting.' },
  ];
  CB.ADVISOR_BY_ID = Object.fromEntries(CB.ADVISORS.map(a => [a.id, a]));
  CB.ADVISOR_SETTINGS = { cooldown: 6, popupInterval: 3, historyLimit: 24,
    habitatDecline: 8, habitatRecovery: 4, corridorLoss: 6 };
  const species = ['pollinators', 'songbirds', 'aquatic', 'wildlife'];
  const habitatKeys = ['habitat', ...species, 'corridor'];
  const habitatReference = n => Object.fromEntries(habitatKeys.map(key => [key, n[key]]));
  const topics = ['power', 'water', 'flood', 'quality', 'aquifer', 'thaw', 'harvest', 'habitat',
    'neighbors', 'business', 'budget', 'traffic', 'temperature', 'fire', 'tourism', 'soil', 'abandonment'];
  const average = values => values.reduce((s, v) => s + v, 0) / Math.max(1, values.length);
  const monthOf = city => (city.year - 1) * 12 + city.month - 1;
  const disaster = key => key === 'fire' || key === 'flood';
  const point = c => c ? { x: c.x, y: c.y } : null;
  const worstTile = (cells, value) => cells.reduce((best, c) => !best || value(c) > value(best) ? c : best, null);
  const number = n => Number(n.toFixed(1));
  const count = n => Math.round(n).toLocaleString('en-US');
  const negativeReason = (city, score) => {
    const term = (city.breakdown[score] || []).filter(t => t.value < -0.5 && !/limit/.test(t.label))
      .sort((a, b) => a.value - b.value)[0];
    return term ? `The largest measured pressure is “${term.label}” (${number(term.value)} points).` :
      'Open the score breakdown to compare local services, taxes and environmental pressures.';
  };

  CB.getIncidentAdvice = (city, kind, site, context = {}) => {
    const cell = city.grid[site.x]?.[site.y];
    if (!cell) return null;
    const def = CB.BUILDINGS[cell.building], choices = [], roads = [];
    const title = `${def?.name || (cell.terrain === CB.TERRAIN.OLD_FOREST ? 'Old-growth forest' : 'Open ground')} · (${cell.x}, ${cell.y})`;
    const temperature = cell.heat + CB.THERMAL.background[city.climateId][city.getSeasonIndex()];
    const affected = context.affectedCount ?? Math.max(1, city.getRecentIncidentSites().filter(s => s.kind === kind).length);
    const district = kind === 'flood' && affected >= Math.max(8, Math.ceil(city.grid.flat().filter(c => c.building).length * 0.03));
    const searchDistance = kind === 'flood' ? 6 : 3;
    let diagnosis, recommendation;
    if (kind === 'fire') {
      diagnosis = `Current soil water ${cell.ground.toFixed(2)}; local temperature effect ${temperature.toFixed(1)}°; fire risk ${Math.round(cell.fireRisk * 100)}%. ` +
        (cell.building === 'avenue' ? 'A Green Avenue still has combustible street trees; corridor access does not make it fireproof.' :
          cell.fireRisk === 0 ? 'This is a past burn site; conditions have improved.' : 'Heat and dry soil increase the chance of burning here.');
      recommendation = 'Capture runoff nearby to recharge soil; shade can reduce heat. Damaged vegetation recovers over time.';
      if (cell.fireRisk === 0 && cell.ground >= 1) return { title, diagnosis,
        recommendation: 'There is no current fire risk here. Let the vegetation recover and recheck during hot, dry weather; no new building is needed now.', choices };
    } else {
      const receded = cell.surface < city.getFloodTolerance(cell);
      diagnosis = receded ? `The flood has receded at this tile: water ${cell.surface.toFixed(2)} is below its ${city.getFloodTolerance(cell).toFixed(2)} damage threshold. ` :
        `This tile is still flooded: water ${cell.surface.toFixed(2)} exceeds its ${city.getFloodTolerance(cell).toFixed(2)} damage threshold. `;
      diagnosis += cell.damage > 0.005 ? `Damage is ${Math.round(cell.damage * 100)}%. It recovers automatically over time if the tile avoids another incident.` : 'There is no remaining damage here.';
      recommendation = receded ? 'For this event, let the tile recover; there is no water-removal job to do now. ' :
        'Avoid adding more development in this flooded area while the water drains. ';
      if (district) recommendation += `This report covers ${affected} tiles: prevention needs a district plan, not one marsh. `;
      recommendation += 'If flooding keeps recurring, use more absorbent streets and reserve connected space for runoff storage before water reaches the buildings.';
    }
    // Follow cardinal, non-descending routes backwards from the affected tile. Offer only
    // empty grass/meadow plots, preserving buildings, existing forest and protected land.
    const queue = [{ cell, distance: 0 }], visited = new Set([`${cell.x},${cell.y}`]), candidates = [], unaffordable = [];
    const roadOption = (plot, distance) => {
      if (kind !== 'flood' || plot.building !== 'road' || plot.terrain === CB.TERRAIN.WATER) return;
      const check = city.canPlace('avenue', plot.x, plot.y);
      if (check.ok) roads.push({ cell: plot, distance, check });
      else if (city.money < CB.BUILDINGS.avenue.upgradeCost) unaffordable.push(CB.BUILDINGS.avenue.upgradeCost);
    };
    roadOption(cell, 0);
    for (let i = 0; i < queue.length; i++) {
      const current = queue[i];
      if (current.distance >= searchDistance) continue;
      for (const n of city._neighbours(current.cell)) {
        const key = `${n.x},${n.y}`;
        if (visited.has(key) || n.elevation < current.cell.elevation) continue;
        visited.add(key); queue.push({ cell: n, distance: current.distance + 1 });
        roadOption(n, current.distance + 1);
        if (n.building || ![CB.TERRAIN.GRASS, CB.TERRAIN.FERTILE].includes(n.terrain)) continue;
        const check = city.canPlace('wetland', n.x, n.y);
        if (check.ok) candidates.push({ cell: n, check, distance: current.distance + 1 });
        else if (/^Need \$/.test(check.reason || '')) unaffordable.push(city.getSiteCost(CB.BUILDINGS.wetland, n).cost);
      }
    }
    candidates.sort((a, b) => a.distance - b.distance || b.cell.flow - a.cell.flow || b.cell.elevation - a.cell.elevation);
    if (candidates.length) {
      const { cell: plot, check } = candidates[0];
      choices.push({ tool: 'wetland', x: plot.x, y: plot.y, cost: check.cost,
        label: `Plan wetland · $${check.cost}`, why: `Suggested open plot (${plot.x}, ${plot.y}) on a level or uphill route. Click the highlighted plot to build; nothing is built automatically.` });
      if (kind === 'flood') recommendation += ` The suggested marsh at (${plot.x}, ${plot.y}) is one storage plot; it helps only with runoff that reaches it.`;
    }
    if (roads.length) {
      roads.sort((a, b) => a.distance - b.distance || b.cell.flow - a.cell.flow);
      const { cell: plot, check } = roads[0];
      choices.push({ tool: 'avenue', x: plot.x, y: plot.y, cost: check.cost,
        label: `Plan absorbent road upgrade · $${check.cost}`,
        why: `Upgrade the existing road at (${plot.x}, ${plot.y}) to a Green Avenue. Its verges absorb more runoff while preserving the road connection.` });
      recommendation += ` Upgrade the road at (${plot.x}, ${plot.y}) to a Green Avenue to absorb more runoff without clearing another lot. This reduces runoff locally; it is not guaranteed flood protection.`;
    }
    if (kind === 'flood' && !choices.length) {
      if (unaffordable.length) recommendation += ` A local measure starts at $${Math.min(...unaffordable)}, above the current $${Math.floor(city.money)} budget. Let the damage recover while saving for prevention.`;
      else {
        recommendation += def?.isZone && (cell.level === 0 || cell.abandoned) ?
          ' This zone is vacant or abandoned: if it floods repeatedly, clear it and use the plot as a Wetland Marsh instead of rebuilding here. That gives up a development plot for water storage.' :
          ' There is no simple local retrofit. For repeated flooding, make storage space by clearing an upstream development plot, or relocate the exposed building.';
        if (cell.elevation < CB.MAX_ELEV) recommendation += ' Alternatively, clear this lot, raise its terrain, then rebuild. Raising occupied ground requires clearing first and can redirect flooding to neighbours.';
      }
    }
    if (kind === 'fire' && temperature > 0) {
      const shade = candidates.find(({ cell: plot, distance }) => distance === 1 && plot.ground >= 1 &&
        (plot.elevation > cell.elevation || (plot.x === cell.x - CB.THERMAL.wind.dx && plot.y === cell.y - CB.THERMAL.wind.dy)) && city.canPlace('forest', plot.x, plot.y).ok);
      if (shade) {
        const plot = shade.cell, check = city.canPlace('forest', plot.x, plot.y);
        choices.push({ tool: 'forest', x: plot.x, y: plot.y, cost: check.cost, label: `Plan shade trees · $${check.cost}`,
          why: `Suggested upwind or uphill shade at (${plot.x}, ${plot.y}). Trees also consume groundwater; this is prevention, not firefighting.` });
      }
      recommendation += ' Wetlands need rain or runoff to recharge the soil; they cannot create water during drought.';
    }
    return { title, diagnosis, recommendation, choices };
  };

  function snapshot(city) {
    const s = city.stats, cells = city.grid.flat();
    const built = cells.filter(c => c.building);
    const active = built.filter(c => CB.BUILDINGS[c.building].isZone && c.level > 0 && !c.abandoned);
    const farms = built.filter(c => CB.BUILDINGS[c.building].isFarm);
    const pumps = built.filter(c => CB.BUILDINGS[c.building].water > 0);
    const reserves = cells.filter(c => c.building === 'reserve' || (!c.building && c.terrain === CB.TERRAIN.OLD_FOREST));
    return {
      population: s.population, built: built.length, active: active.length, farms: farms.length,
      powerGap: s.powerSupply - s.powerDemand, waterGap: s.waterSupply - s.waterDemand,
      powerLow: s.seasonLow.power, waterLow: s.seasonLow.water,
      quality: s.waterQuality, aquifer: average([...farms, ...pumps].map(c => c.ground)),
      snow: average(built.filter(c => !CB.BUILDINGS[c.building].isNature).map(c => c.snow)),
      harvest: average(farms.map(c => city.getFarmYield(c))),
      habitat: city.metrics.organic, citizens: city.metrics.citizens, companies: city.metrics.companies,
      pollinators: city.ecology.pollinators, songbirds: city.ecology.songbirds,
      aquatic: city.ecology.aquatic, wildlife: city.ecology.wildlife,
      corridor: s.largestCorridor, abandoned: s.abandonedCount,
      net: s.netIncome, money: city.money, debt: city.loan,
      congestion: s.congestion, load: average(active.map(c => city.getHeatPowerFactor(c))),
      soil: average(cells.filter(c => !c.building || CB.BUILDINGS[c.building].isFarm).map(c => c.soilMaturity)),
      wear: average(reserves.filter(c => c.visitorPressure > 0).map(c => c.reserveWear)),
      visitors: s.lodgeGuests, flooded: s.floodedTiles, fires: s.fireTiles,
    };
  }

  function assess(city, n, p) {
    const s = city.stats, cells = city.grid.flat(), issues = [];
    const built = cells.filter(c => c.building);
    const zones = built.filter(c => CB.BUILDINGS[c.building].isZone && c.level > 0 && !c.abandoned);
    const farms = built.filter(c => CB.BUILDINGS[c.building].isFarm);
    const pumps = built.filter(c => CB.BUILDINGS[c.building].water > 0);
    const following = (key, triggered, stillLow) => triggered || (city.advisors?.memory[key]?.active && stillLow);
    const add = (key, advisor, grade, title, message, action, overlay, target, worsening, evidence, budget = false) => {
      const issue = { key, advisor, grade, title, message, action, overlay, target: point(target), worsening, evidence, budget };
      issues.push(issue);
      return issue;
    };
    if (zones.length || s.vacantZones) {
      if (n.powerGap < 0 || n.powerLow < 0) {
        const shortage = n.powerGap < 0;
        add('power', 'energy', shortage ? 3 : 1, shortage ? 'We are running short of power' : 'Our spare power will not last the year',
          shortage ? `The city needs ${count(s.powerDemand)} power, but produces ${count(s.powerSupply)}. Outlying buildings can lose service; damaged generators and local heating or cooling demand also affect this balance.` :
            'Power covers today’s demand, but the normal seasonal forecast has a shortfall. Further growth would make that difficult season harder.',
          'Check unpowered blocks and damaged generators. Add Solar & Wind capacity, and keep enough spare power for the weakest season.',
          'utilities', worstTile(zones, c => (!c.powered ? 100 : 0) + c.damage),
          n.powerGap < p.powerGap - 5 || n.powerLow < p.powerLow - 5,
          [`Power: ${count(s.powerSupply)} supplied / ${count(s.powerDemand)} needed`, `Weakest-season balance: ${count(n.powerLow)}`]);
      }
      if (n.waterGap < 0 || n.waterLow < 0) {
        const dry = pumps.some(c => c.ground < 1.2);
        add('water', 'water', n.waterGap < 0 ? 3 : 1, n.waterGap < 0 ? 'Water pressure is falling' : 'Water storage needs a margin',
          `The city supplies ${count(s.waterSupply)} water for ${count(s.waterDemand)} demand. ${dry ? 'Some intakes are drawing from depleted groundwater, which reduces their output.' : 'The weakest-season forecast also needs enough capacity to serve new buildings.'}`,
          dry ? 'Inspect groundwater at the intakes. Keep rain soaking into unpaved land and wetlands upstream; another pump in the same dry patch will draw on the same limited water.' :
            'Check the utility overlay and water connections. Add an intake where groundwater is healthy, and leave capacity for seasonal demand.',
          'ground', worstTile(pumps, c => -c.ground), n.waterGap < p.waterGap - 5 || n.waterLow < p.waterLow - 5,
          [`Water: ${count(s.waterSupply)} supplied / ${count(s.waterDemand)} needed`, `Weakest-season balance: ${count(n.waterLow)}`]);
      }
    }
    if (n.flooded > 0) {
      const flooded = city.getFloodedTiles().sort((a, b) =>
        (b._floodPeak - city.getFloodTolerance(b) + b.damage) - (a._floodPeak - city.getFloodTolerance(a) + a.damage));
      const major = n.flooded >= Math.max(8, Math.ceil(built.length * 0.03)) || flooded.some(c => c.damage >= 0.7);
      const issue = add('flood', 'safety', major ? 3 : 2, 'Runoff has reached our buildings',
        `${count(n.flooded)} buildings or roads flooded this month. Water follows elevation plus water depth, so runoff can collect inland as well as beside the river. Infrastructure damage reduces output and can interrupt access.`,
        'Show the flooded tiles to see every damaged site, even after the water recedes. Use Next and Previous to inspect their peak depths. Trace runoff uphill in Water cycle and leave a drainage route around buildings.',
        'water', flooded[0], n.flooded > p.flooded,
        [`Flooded tiles: ${count(n.flooded)}`, `Repair bill: $${count(s.floodRepairCost)}`]);
      issue.sites = flooded.map(c => ({ x: c.x, y: c.y, peakDepth: c._floodPeak }));
      const advice = flooded[0] && CB.getIncidentAdvice(city, 'flood', issue.sites[0], { affectedCount: n.flooded });
      if (advice) { issue.action = advice.recommendation; issue.evidence.push(`Start here: ${advice.title}`); }
    }
    if (following('quality', n.quality < 80 || n.quality < p.quality - 10, n.quality < 90) && built.length > 0) {
      add('quality', 'water', n.quality < 45 ? 3 : 2, 'The water is carrying more pollution',
        `River and stream water quality is ${count(n.quality)}%. Rain carries locally deposited farm and industrial waste downhill. Aquatic habitat loses value as that pollution becomes concentrated.`,
        'Follow the pools and their water-quality colors upstream in Water cycle. Wetlands filter water that reaches their tile; a distant wetland cannot treat this catchment. Water Works also filter at their intake.',
        'waterQuality', worstTile(cells.filter(c => c.surface > 0.05), c => c.waterPollution / c.surface), n.quality < p.quality - 5,
        [`Water quality: ${count(n.quality)}% (previously ${count(p.quality)}%)`]);
    }
    if ((farms.length || pumps.length) && n.aquifer < 1) {
      add('aquifer', 'water', n.aquifer < 0.4 ? 3 : 2, 'Our working aquifers are drying out',
        `Groundwater beneath farms and intakes averages ${n.aquifer.toFixed(2)}. ${city.getActiveEvent()?.id === 'drought' ? 'The drought brings no new rain recharge.' : 'Water use, evaporation and slow deep drainage are drawing down stored water.'} Groundwater spreads between neighboring tiles slowly.`,
        'Preserve recharge ground around working aquifers. Forests help absorb rain but also consume groundwater; wetlands store runoff. Spread heavy water use rather than clustering it around one depleted intake.',
        'ground', worstTile([...pumps, ...farms], c => -c.ground), n.aquifer < p.aquifer - 0.1,
        [`Working groundwater: ${n.aquifer.toFixed(2)} (previously ${p.aquifer.toFixed(2)})`]);
    }
    if (n.snow > 0.8 && built.length > 0) {
      add('thaw', 'safety', n.snow > 1.8 ? 2 : 1, 'That snow is water waiting for spring',
        `Developed land holds an average snow depth of ${n.snow.toFixed(2)}. It has not recharged the aquifer yet. When spring arrives, meltwater will use the same low routes as rain.`,
        'In Water cycle, white stripes show snow awaiting thaw and pools show liquid water now. Check elevation around developed depressions and leave a drainage path before the thaw.',
        'snow', worstTile(built, c => c.snow), n.snow > p.snow + 0.25,
        [`Snow on developed land: ${n.snow.toFixed(2)}`, `Season: ${city.getSeasonName()}`]);
    }
    if (farms.length && n.harvest < CB.BUILDINGS.farm.farmYield * 0.85) {
      const target = worstTile(farms, c => -city.getFarmYield(c));
      add('harvest', 'land', n.harvest < CB.BUILDINGS.farm.farmYield * 0.4 ? 3 : 2, 'Our fields are producing less',
        `The average field grows $${n.harvest.toFixed(1)} of produce each month, before local demand limits sales. Yield depends on groundwater, soil recovery, smog, damage, pollination and pest control. ${target.ground < 0.65 ? 'The field I have marked is short of groundwater.' : target.habitatService < 0.5 ? 'The field I have marked receives little service from connected habitat.' : 'Check the marked field’s soil and damage readings.'}`,
        'Inspect the marked field. Store rain in its catchment and connect nearby habitat for pollination and pest control. More fields will not repair depleted soil or increase what residents can buy.',
        target.ground < 0.65 ? 'ground' : 'habitatService', target, n.harvest < p.harvest - 0.2,
        [`Produce per field: $${n.harvest.toFixed(1)} (previously $${p.harvest.toFixed(1)})`, `Local produce demand: $${count(s.farmDemand)}`]);
    }
    const reference = city.advisors.habitatReference, settings = CB.ADVISOR_SETTINGS;
    const decline = key => reference[key] - n[key];
    const corridorLost = reference.corridor - n.corridor;
    const habitatLow = deficit => (n.habitat < 55 && decline('habitat') >= deficit) ||
      species.some(key => n[key] < 40 && decline(key) >= deficit);
    const corridorLow = share => n.corridor < reference.corridor * share && corridorLost >= settings.corridorLoss;
    if (built.length > 3 && following('habitat', habitatLow(settings.habitatDecline) ||
      n.habitat < p.habitat - settings.habitatDecline || corridorLow(0.75),
      habitatLow(settings.habitatRecovery) || corridorLow(0.85))) {
      // Describe the measure that actually declined, rather than blaming a
      // naturally low score for a different habitat's deterioration.
      const stressed = species.filter(key => n[key] < 40 && decline(key) >= settings.habitatRecovery);
      const key = (stressed.length ? stressed : [...species]).sort((a, b) => decline(b) - decline(a) || n[a] - n[b])[0];
      const name = { pollinators: 'Pollinator health', songbirds: 'Songbird health', aquatic: 'Aquatic life', wildlife: 'Wildlife' }[key];
      const pressure = city.breakdown[key]?.some(term => term.value < -0.5)
        ? negativeReason(city, key) : 'Check habitat cover and connections in the score breakdown.';
      const severe = (n.habitat < 30 && decline('habitat') >= settings.habitatDecline) ||
        stressed.some(key => n[key] < 25 && decline(key) >= settings.habitatDecline);
      add('habitat', 'ecology', severe ? 3 : 2, 'The living network is under strain',
        `${name} is ${count(n[key])}/100, compared with ${count(reference[key])} before the decline. ${pressure} Connected, diverse habitat also supports pollination, pest control and faster regrowth on nearby land.`,
        'Look for gaps in habitat corridors and stress around the weakest habitat. Green Avenues reconnect across roads. Protect water quality and allow damaged vegetation time to recover; isolated planting cannot replace a connected network.',
        key === 'aquatic' ? 'waterQuality' : 'biodiversity', worstTile(cells.filter(c => c.corridorId >= 0), c => c.reserveWear + c.damage + c.pollution * 0.1),
        n.habitat < p.habitat - 4 || n[key] < p[key] - 5 || n.corridor < p.corridor * 0.75,
        [`Nature: ${count(n.habitat)}/100 (reference ${count(reference.habitat)})`, `${name}: ${count(n[key])}/100 (reference ${count(reference[key])})`, `Largest corridor: ${count(n.corridor)} tiles (reference ${count(reference.corridor)})`]);
    }
    if (n.population > 0 && following('neighbors', n.citizens < 60 || n.citizens < p.citizens - 10, n.citizens < 75)) {
      add('neighbors', 'community', n.citizens < 35 ? 3 : 2, 'Our neighbors are losing confidence',
        `Neighbor wellbeing is ${count(n.citizens)}/100, compared with ${count(p.citizens)} last month. ${negativeReason(city, 'citizens')} Persistently low confidence eventually drives households away.`,
        'Start with the largest pressure in the Neighbors breakdown. Check services and smog around occupied homes, then consider taxes, transit or local greenery where they address that pressure.',
        'utilities', worstTile(zones.filter(c => CB.BUILDINGS[c.building].zoneClass === 'residential'), c => c.pollution + (!c.watered ? 10 : 0) + (!c.powered ? 10 : 0)),
        n.citizens < p.citizens - 4, [`Neighbors: ${count(n.citizens)}/100 (previously ${count(p.citizens)})`]);
    }
    if (s.commercialJobs + s.industrialJobs > 0 && following('business', n.companies < 55 || n.companies < p.companies - 10, n.companies < 70)) {
      add('business', 'business', n.companies < 35 ? 3 : 2, 'Local businesses are feeling the squeeze',
        `Business wellbeing is ${count(n.companies)}/100. ${negativeReason(city, 'companies')} Demand and occupied buildings matter more than the amount of land zoned.`,
        'Open the Businesses breakdown and address its largest pressure first. Keep jobs, customers and utility capacity in balance; check business taxes in the budget before zoning more workplaces.',
        'landValue', worstTile(zones.filter(c => CB.BUILDINGS[c.building].zoneClass !== 'residential'), c => -c.landValue),
        n.companies < p.companies - 4, [`Businesses: ${count(n.companies)}/100 (previously ${count(p.companies)})`]);
    }
    if (n.net < -10 || city.loan > s.loanLimit * 0.8) {
      const runway = n.money > 0 && n.net < 0 ? Math.floor(n.money / -n.net) : 0;
      add('budget', 'finance', (n.net < 0 && runway < 6) || city.loan > s.loanLimit * 0.9 ? 3 : 2, 'Our budget needs room to breathe',
        `The monthly balance is ${n.net < 0 ? '−' : '+'}$${count(Math.abs(n.net))}, with $${count(n.money)} in the treasury. ${n.net < 0 ? `At this balance, that cash covers about ${count(runway)} months before further changes.` : 'Debt is close to the borrowing limit.'} Emergency aid and loans can bridge a gap, but continuing upkeep still needs an income.`,
        'Review services, infrastructure upkeep, policy costs and loan interest in the budget. Prioritize useful occupied buildings and defer expansion that adds running costs before it adds revenue.',
        null, null, n.net < p.net - 15 || n.money < p.money - 150 || n.debt > p.debt + 100,
        [`Monthly balance: ${n.net < 0 ? '−' : '+'}$${count(Math.abs(n.net))}`, `Debt: $${count(city.loan)} / $${count(s.loanLimit)}`], true);
    }
    if (n.population > 0 && n.congestion > 0.25) {
      add('traffic', 'transport', n.congestion > 0.7 ? 3 : 2, 'Too many journeys have no good ending',
        `${count(Math.max(0, s.parkingDemand - s.parkingSupply))} drivers cannot find parking within reach. Citywide capacity can hide local shortages: spaces on the other side of town do not serve this block. Lodge guests also add car journeys.`,
        'Check the marked block in Parking. Put transit within walking distance of the people making these trips, or parking where drivers can reach it. Green Avenues keep those routes connected for wildlife too.',
        'parking', worstTile(zones, c => c.parkingShort || 0), n.congestion > p.congestion + 0.1,
        [`Congestion pressure: ${count(n.congestion * 100)}%`, `Transit share: ${count(s.transitShare)}%`]);
    }
    if (zones.length && n.load > 1.08) {
      const cold = city.climateId === 'polar' || (city.climateId === 'temperate' && city.getSeasonIndex() === 3);
      add('temperature', 'energy', n.load > 1.2 ? 2 : 1, cold ? 'Cold air is increasing our heating load' : 'Stored heat is increasing our cooling load',
        `Local temperature and wind exposure raise occupied buildings’ average power load by ${count((n.load - 1) * 100)}%. ${cold ? 'In this climate, urban warmth can help. Forest cooling that drains onto homes may add heating demand, while trees upwind can shelter them.' : 'Paving stores heat. Warm air drifts east, and forest cooling drains downhill. Heat also increases evaporation and dry-vegetation fire risk.'}`,
        cold ? 'Keep useful warmth around homes and place windbreaks upwind. Check Heat & air before planting dense shade above a cold neighborhood.' :
          'Reduce exposed paving near homes, use foliage for shade, and preserve soil water. Place cooling where wind and slopes can carry it toward developed blocks.',
        'heat', worstTile(zones, c => city.getHeatPowerFactor(c)), n.load > p.load + 0.03,
        [`Local power load: +${count((n.load - 1) * 100)}%`, `Climate: ${city.getClimate().name}`]);
    }
    if (n.fires > 0) {
      const burned = city.getBurnedTiles().sort((a, b) => b.damage + (1 - b.vegetation) - a.damage - (1 - a.vegetation));
      const major = n.fires >= Math.max(12, Math.ceil(cells.length * 0.03)) || burned.some(c => c.building && !CB.BUILDINGS[c.building].isNature && c.damage >= 0.7);
      const issue = add('fire', 'safety', major ? 3 : 2, 'Dry vegetation has burned',
        `${count(n.fires)} tiles burned this month. Heat and depleted groundwater raise fire risk. Burned vegetation loses cooling and habitat value until it regrows.`,
        'Show the burned tiles and use Next and Previous to inspect every site. Switch to Heat & air or Water cycle to investigate heat exposure and depleted groundwater. Connected habitat helps vegetation and soil recover; large areas of trees still need water.',
        'climate', burned[0], n.fires > p.fires,
        [`Burned tiles this month: ${count(n.fires)}`]);
      issue.sites = burned.map(c => ({ x: c.x, y: c.y }));
      const advice = burned[0] && CB.getIncidentAdvice(city, 'fire', issue.sites[0]);
      if (advice) { issue.action = advice.recommendation; issue.evidence.push(`Start here: ${advice.title}`); }
    }
    const crowded = built.filter(c => CB.BUILDINGS[c.building].isLodge && c.visitorPressure > 1);
    if (crowded.length) {
      const target = worstTile(crowded, c => c.visitorPressure);
      add('tourism', 'tourism', n.wear > 0.35 ? 3 : 2, 'Our reserve is receiving more than it can absorb',
        `The marked lodge’s reserve has visitor pressure ${target.visitorPressure.toFixed(2)}; wear begins above 1. Visitors share the reserve they actually touch, and wear gradually reduces its biodiversity and lodge income. Tourism jobs soften residents’ complaints, but do not prevent habitat damage.`,
        'Add Parks or Green Avenues along the reserve edge as trails, or planted habitat buffers. Give the reserve time to recover, and avoid adding lodges to the same small habitat group.',
        'visitorPressure', target, n.wear > p.wear + 0.025 || n.visitors > p.visitors + 2,
        [`Visitor pressure: ${target.visitorPressure.toFixed(2)} / 1`, `Wear in visited reserves: ${count(n.wear * 100)}%`]);
    }
    if (n.soil < 0.9) {
      add('soil', 'land', n.soil < 0.6 ? 2 : 1, 'Disturbed ground needs time to recover',
        `Average soil maturity on open land and farms has fallen to ${count(n.soil * 100)}%. Terraforming resets soil and vegetation, reducing infiltration and leaving the land exposed while it recovers.`,
        'Limit repeated earthworks in the same catchment. Preserve nearby connected habitat to help recovery, and allow soil to mature before relying on its drainage or farm yields.',
        'ground', worstTile(cells.filter(c => !c.building || CB.BUILDINGS[c.building].isFarm), c => -c.soilMaturity), n.soil < p.soil - 0.025,
        [`Soil recovery: ${count(n.soil * 100)}% (previously ${count(p.soil * 100)}%)`]);
    }
    if (n.abandoned > 0) {
      add('abandonment', 'community', n.abandoned > Math.max(3, zones.length * 0.1) ? 3 : 2, 'More buildings are standing empty',
        `${count(n.abandoned)} zoned buildings are abandoned. Empty buildings can spread blight; clearing one does not immediately restore its surroundings. Persistent service, tax and wellbeing pressures can drive occupants away.`,
        'Inspect an abandoned lot’s status and the Neighbors or Businesses breakdown before rebuilding. Address the reason occupants left; nearby habitat helps damaged or abandoned land regrow.',
        'landValue', worstTile(built.filter(c => c.abandoned), c => c.blight), n.abandoned > p.abandoned,
        [`Abandoned buildings: ${count(n.abandoned)} (previously ${count(p.abandoned)})`]);
    }
    return issues;
  }

  class AdvisorCouncil {
    constructor(city) {
      this.previous = snapshot(city);
      this.habitatReference = habitatReference(this.previous);
      this.lastReviewMonth = monthOf(city);
      this.lastPopupMonth = -100;
      this.lastDisasterBriefingMonth = -100;
      this.autoBriefings = true;
      this.history = [];
      this.memory = {};
    }
    review(city) {
      const month = monthOf(city);
      if (month <= this.lastReviewMonth) return [];
      const next = snapshot(city), issues = assess(city, next, this.previous);
      const active = new Set(issues.map(issue => issue.key));
      for (const report of this.history) {
        if (!report.resolved && !active.has(report.key)) report.resolved = true;
      }
      const fresh = [];
      for (const issue of issues) {
        const memory = this.memory[issue.key];
        const latest = disaster(issue.key) && this.history.find(report => report.key === issue.key);
        if (latest && memory && month - memory.lastIssued < CB.ADVISOR_SETTINGS.cooldown && issue.grade <= memory.grade) {
          const { worsening, ...update } = issue;
          Object.assign(latest, update, { id: `${month}-${issue.key}`, month, resolved: false });
          memory.active = true;
          continue;
        }
        const issueAgain = !memory?.active || issue.grade > memory.grade ||
          (issue.worsening && month - memory.lastIssued >= CB.ADVISOR_SETTINGS.cooldown);
        // Keep the highest reported severity until recovery, so threshold oscillation
        // cannot repeatedly bypass the cooldown as a supposed new escalation.
        this.memory[issue.key] = { active: true,
          grade: memory?.active ? Math.max(memory.grade, issue.grade) : issue.grade,
          lastIssued: memory?.lastIssued ?? -100 };
        if (!issueAgain) {
          if (latest) {
            const { worsening, ...update } = issue;
            Object.assign(latest, update, { id: `${month}-${issue.key}`, month, resolved: false });
          }
          continue;
        }
        const { worsening, ...report } = issue;
        fresh.push({ ...report, id: `${month}-${issue.key}`, month, read: false, presented: false, resolved: false });
        this.memory[issue.key].lastIssued = month;
      }
      for (const [key, memory] of Object.entries(this.memory)) if (!active.has(key)) memory.active = false;
      fresh.sort((a, b) => b.grade - a.grade);
      const combined = [...fresh, ...this.history], keep = new Set(), activeTopics = new Set();
      for (const report of combined) {
        if (report.resolved || activeTopics.has(report.key)) continue;
        keep.add(report); activeTopics.add(report.key);
      }
      for (const report of combined) {
        if (keep.size >= CB.ADVISOR_SETTINGS.historyLimit) break;
        keep.add(report);
      }
      this.history = combined.filter(report => keep.has(report));
      this.previous = next;
      for (const key of habitatKeys) this.habitatReference[key] = Math.max(this.habitatReference[key], next[key]);
      this.lastReviewMonth = month;
      return fresh;
    }
    get unreadCount() { return this.history.filter(r => !r.read && !r.resolved).length; }
    nextBriefing() {
      if (!this.autoBriefings) return null;
      const recent = this.history.filter(r => !r.read && !r.presented && !r.resolved &&
        this.lastReviewMonth - r.month <= 2 && (!disaster(r.key) ||
          (r.grade === 3 && this.lastReviewMonth - this.lastDisasterBriefingMonth >= CB.ADVISOR_SETTINGS.cooldown)))
        .sort((a, b) => b.grade - a.grade || b.month - a.month);
      return recent.find(r => this.lastReviewMonth - this.lastPopupMonth >=
        (r.grade === 3 ? 1 : CB.ADVISOR_SETTINGS.popupInterval)) || null;
    }
    readReport(id, automatic = false) {
      const report = this.history.find(r => r.id === id);
      if (!report) return null;
      report.read = true;
      if (disaster(report.key)) this.lastDisasterBriefingMonth = this.lastReviewMonth;
      if (automatic) { report.presented = true; this.lastPopupMonth = this.lastReviewMonth; }
      return report;
    }
    serialize() {
      return { version: 1, previous: this.previous, lastReviewMonth: this.lastReviewMonth,
        habitatReference: this.habitatReference,
        lastPopupMonth: this.lastPopupMonth, autoBriefings: this.autoBriefings,
        lastDisasterBriefingMonth: this.lastDisasterBriefingMonth,
        history: this.history, memory: this.memory };
    }
    static restore(data, city) {
      const council = new AdvisorCouncil(city);
      if (data === undefined) return council;
      const validMonth = v => Number.isInteger(v) && v >= -100 && v <= monthOf(city);
      if (!data || data.version !== 1 || typeof data.autoBriefings !== 'boolean' ||
        !validMonth(data.lastReviewMonth) || !validMonth(data.lastPopupMonth) ||
        !data.previous || Object.keys(council.previous).some(key => !Number.isFinite(data.previous[key])) ||
        !Array.isArray(data.history) || data.history.length > CB.ADVISOR_SETTINGS.historyLimit ||
        !data.memory || typeof data.memory !== 'object' || Array.isArray(data.memory)) return null;
      if (data.habitatReference !== undefined && (!data.habitatReference || Array.isArray(data.habitatReference) ||
        habitatKeys.some(key => !Number.isFinite(data.habitatReference[key]) || data.habitatReference[key] < 0 ||
          data.habitatReference[key] > (key === 'corridor' ? city.size * city.size : 100)))) return null;
      const shortText = (value, limit) => typeof value === 'string' && value.length <= limit;
      if (data.history.some(r => !r || !topics.includes(r.key) || !Object.hasOwn(CB.ADVISOR_BY_ID, r.advisor) ||
        ![1, 2, 3].includes(r.grade) || !validMonth(r.month) || r.id !== `${r.month}-${r.key}` ||
        !shortText(r.title, 160) || !shortText(r.message, 1800) || !shortText(r.action, 1000) ||
        !Array.isArray(r.evidence) || r.evidence.length > 5 || r.evidence.some(e => !shortText(e, 300)) ||
        (r.overlay !== null && !Object.hasOwn(CB.OVERLAY_BY_ID, r.overlay)) ||
        !['read', 'presented', 'resolved', 'budget'].every(key => typeof r[key] === 'boolean') ||
        (r.target !== null && (!r.target || !Number.isInteger(r.target.x) || !Number.isInteger(r.target.y) ||
          r.target.x < 0 || r.target.y < 0 || r.target.x >= city.size || r.target.y >= city.size)))) return null;
      if (new Set(data.history.map(r => r.id)).size !== data.history.length ||
        Object.entries(data.memory).some(([key, m]) => !topics.includes(key) || !m ||
          typeof m.active !== 'boolean' || ![1, 2, 3].includes(m.grade) || !validMonth(m.lastIssued))) return null;
      if (data.lastDisasterBriefingMonth !== undefined && !validMonth(data.lastDisasterBriefingMonth)) return null;
      if (data.history.some(r => r.sites !== undefined && !CB.validIncidentSites(r.sites, city.size))) return null;
      council.previous = Object.fromEntries(Object.keys(council.previous).map(key => [key, data.previous[key]]));
      if (data.habitatReference !== undefined) council.habitatReference = habitatReference(data.habitatReference);
      else for (const key of habitatKeys) {
        council.habitatReference[key] = Math.max(council.habitatReference[key], council.previous[key]);
      }
      council.lastReviewMonth = data.lastReviewMonth;
      council.lastPopupMonth = data.lastPopupMonth;
      council.lastDisasterBriefingMonth = data.lastDisasterBriefingMonth ?? Math.max(-100,
        ...data.history.filter(r => disaster(r.key) && (r.read || r.presented)).map(r => r.month));
      council.autoBriefings = data.autoBriefings;
      council.history = data.history.map(r => ({ ...r, evidence: [...r.evidence], target: r.target ? { ...r.target } : null,
        ...(r.sites !== undefined ? { sites: r.sites.map(site => ({ x: site.x, y: site.y,
          ...(site.peakDepth !== undefined ? { peakDepth: site.peakDepth } : {}) })) } : {}) }));
      council.memory = Object.fromEntries(Object.entries(data.memory).map(([key, m]) => [key, { ...m }]));
      return council;
    }
  }
  CB.AdvisorCouncil = AdvisorCouncil;
})(window.CityBuilder);
