window.CityBuilder = window.CityBuilder || {};

(function (CB) {
  CB.GRID_SIZE = 34;
  CB.TILE_SIZE = 2.0;
  CB.ELEV_STEP = 0.55;
  CB.MAX_ELEV = 4;

  // Keep the original cardinal mask bits so existing junctions retain their shape.
  CB.ROAD_DIRECTIONS = [
    { dx: 0, dy: -1, bit: 1 }, { dx: 1, dy: 0, bit: 2 },
    { dx: 0, dy: 1, bit: 4 }, { dx: -1, dy: 0, bit: 8 },
    { dx: 1, dy: -1, bit: 16 }, { dx: 1, dy: 1, bit: 32 },
    { dx: -1, dy: 1, bit: 64 }, { dx: -1, dy: -1, bit: 128 },
  ];
  CB.roadElevation = cell => cell.terrain === CB.TERRAIN.WATER ? 1 : cell.elevation;
  CB.roadsConnect = (grid, x, y, nx, ny) => {
    const a = grid[x]?.[y], b = grid[nx]?.[ny];
    const joins = (a, b) => a && b && CB.BUILDINGS[a.building]?.isRoad &&
      CB.BUILDINGS[b.building]?.isRoad && Math.abs(CB.roadElevation(a) - CB.roadElevation(b)) <= 1;
    if (!joins(a, b) || Math.max(Math.abs(nx - x), Math.abs(ny - y)) !== 1) return false;
    // A filled corner already has an edge connection. Avoid diagonal shortcuts
    // across existing bends, junctions and parallel streets.
    if (nx !== x && ny !== y) {
      for (const c of [grid[x]?.[ny], grid[nx]?.[y]]) {
        if (joins(a, c) && joins(c, b)) return false;
      }
    }
    return true;
  };

  // An eight-connected line visits every road tile once, even on a fast drag.
  CB.roadLine = (start, end) => {
    let { x, y } = start;
    const dx = Math.abs(end.x - x), dy = Math.abs(end.y - y);
    const sx = Math.sign(end.x - x), sy = Math.sign(end.y - y);
    let error = dx - dy;
    const tiles = [];
    while (true) {
      tiles.push({ x, y });
      if (x === end.x && y === end.y) return tiles;
      const twice = 2 * error;
      if (twice > -dy) { error -= dy; x += sx; }
      if (twice < dx) { error += dx; y += sy; }
    }
  };

  CB.MAP_SIZES = [
    { id: 'small',  size: 24, popScale: 0.55, label: 'Small',  desc: '24×24 · 576 tiles' },
    { id: 'medium', size: 34, popScale: 1.0,  label: 'Medium', desc: '34×34 · 1,156 tiles' },
    { id: 'large',  size: 44, popScale: 1.4,  label: 'Large',  desc: '44×44 · 1,936 tiles' },
  ];

  // Listed from the easiest to the hardest. `difficulty` is one of: Really easy, Somewhat easy,
  // Medium, Challenging, Hard, Almost impossible.
  CB.CLIMATES = {
    mediterranean: {
      id: 'mediterranean',
      name: 'Mediterranean Shore',
      lat: '~38° Latitude',
      difficulty: 'Really easy',
      icon: '🫒',
      desc: 'Low hills, mild weather and +15% solar power. Lower heating demand makes this the easiest starting climate.',
      startMoney: 5200,
      powerDemandMult: 0.92,
      rockMult: 0.6,
      relief: { hills: 6, peak: [2, 2], radius: [3, 5], creeks: 1 },
      waterDemandMult: 0.95,
      solarMult: 1.15,
      windBonusPerElev: 10,
      forestGrowMult: 1.1,
      heatIslandPenalty: 1.1,
      skyHex: 0xeef0df,
      waterHex: 0x5fb9cf,
      grassHex: 0xb5c47a,
      fertileHex: 0x94b060,
      highlandHex: 0xc8c58e,
      oldForestHex: 0x7a9a5c,
      cliffHex: 0xc2a27c,
      pineBias: 0.3,
      seasons: ['Spring', 'Dry Summer', 'Mild Autumn', 'Wet Winter'],
    },
    oceanic: {
      id: 'oceanic',
      name: 'Maritime Lowland',
      lat: '~52° Latitude',
      difficulty: 'Somewhat easy',
      icon: '🌦️',
      desc: 'Rainy lowlands with mild winters and less sun. Hills provide strong wind power (+14 per elevation level).',
      startMoney: 4800,
      powerDemandMult: 0.97,
      rockMult: 0.8,
      relief: { hills: 8, peak: [2, 3], radius: [3, 5], creeks: 2 },
      waterDemandMult: 0.95,
      solarMult: 0.95,
      windBonusPerElev: 14,
      forestGrowMult: 1.2,
      heatIslandPenalty: 0.9,
      skyHex: 0xe4ebe6,
      waterHex: 0x6fb3c4,
      grassHex: 0x93c47f,
      fertileHex: 0x78ad68,
      highlandHex: 0xa9c796,
      oldForestHex: 0x6a9a6c,
      cliffHex: 0xa8957f,
      pineBias: 0.5,
      seasons: ['Spring', 'Summer', 'Autumn', 'Mild Winter'],
    },
    temperate: {
      id: 'temperate',
      name: 'Temperate Valley',
      lat: '~45° Latitude',
      difficulty: 'Medium',
      icon: '🌿',
      desc: 'Four seasons, rolling hills and fertile riverbanks. Moderate power and water demand.',
      startMoney: 4150,
      powerDemandMult: 1.08,
      rockMult: 1.0,
      // Rolling hills with two creeks.
      relief: { hills: 11, peak: [2, 3], radius: [3, 6], creeks: 2 },
      waterDemandMult: 1.0,
      solarMult: 1.0,
      windBonusPerElev: 10,
      forestGrowMult: 1.0,
      heatIslandPenalty: 1.0,
      skyHex: 0xe9efe3,
      waterHex: 0x79c6cc,
      grassHex: 0xa8c987,
      fertileHex: 0x8db674,
      highlandHex: 0xb8cc98,
      oldForestHex: 0x7fa775,
      cliffHex: 0xb79b7e,
      pineBias: 0.4,
      seasons: ['Spring', 'Summer', 'Autumn', 'Winter'],
    },
    arid: {
      id: 'arid',
      name: 'Dry Steppe',
      lat: '~30° Latitude',
      difficulty: 'Challenging',
      icon: '🏜️',
      desc: 'Mostly flat, dry and rocky. +20% solar power and +30% water demand. Wetlands help conserve water.',
      startMoney: 4100,
      powerDemandMult: 1.05,
      rockMult: 1.5,
      // Flat desert plain with a few low rises and one wadi.
      relief: { hills: 3, peak: [2, 2], radius: [2.5, 4], creeks: 1 },
      waterDemandMult: 1.3,
      solarMult: 1.2,
      windBonusPerElev: 10,
      forestGrowMult: 0.75,
      heatIslandPenalty: 1.35,
      skyHex: 0xf3e7d3,
      waterHex: 0x1e96b8,
      grassHex: 0xb7b36b,
      fertileHex: 0x7fa349,
      highlandHex: 0xc9b583,
      oldForestHex: 0x6d8c42,
      cliffHex: 0x9c7b56,
      pineBias: 0.35,
      seasons: ['Mild Spring', 'Dry Summer', 'Warm Autumn', 'Cool Winter'],
    },
    equatorial: {
      id: 'equatorial',
      name: 'Equatorial Tropics',
      lat: '~5° Latitude',
      difficulty: 'Hard',
      icon: '☀️',
      desc: 'Hot and rainy, with frequent storms. +30% water and +25% power demand. Trees and Green Avenues reduce heat.',
      startMoney: 3800,
      powerDemandMult: 1.25,
      rockMult: 0.6,
      // Wide basin with low hills and two creeks.
      relief: { hills: 6, peak: [2, 3], radius: [3, 5], creeks: 2 },
      waterDemandMult: 1.3,
      solarMult: 1.05,
      windBonusPerElev: 8,
      forestGrowMult: 1.45,
      heatIslandPenalty: 1.65,
      skyHex: 0xe0eee1,
      waterHex: 0x15a3b8,
      grassHex: 0x4ca340,
      fertileHex: 0x348c32,
      highlandHex: 0x5ca848,
      oldForestHex: 0x26732b,
      cliffHex: 0x755942,
      pineBias: 0.1,
      seasons: ['Wet Season', 'Monsoon', 'Humid Dry', 'Warm Trade'],
    },
    polar: {
      id: 'polar',
      name: 'Subarctic Fjord',
      lat: '~68° Latitude',
      difficulty: 'Almost impossible',
      icon: '❄️',
      desc: 'Rocky mountains, cold winters and +40% power demand. Weak sun and slow forest growth; strong wind power (+15 per elevation level).',
      startMoney: 3600,
      powerDemandMult: 1.4,
      rockMult: 1.9,
      // Mountains: high, wide peaks with three meltwater creeks.
      relief: { hills: 8, peak: [3, 4], radius: [4.5, 7.5], creeks: 3 },
      waterDemandMult: 0.95,
      solarMult: 0.7,
      windBonusPerElev: 15,
      forestGrowMult: 0.45,
      heatIslandPenalty: 0.8,
      skyHex: 0xe6edf0,
      waterHex: 0x236f9c,
      grassHex: 0x8ea885,
      fertileHex: 0x6f9468,
      highlandHex: 0xdce6eb,
      oldForestHex: 0x587a59,
      cliffHex: 0x6e7680,
      pineBias: 0.85,
      seasons: ['Thaw', 'Midnight Sun', 'Early Frost', 'Polar Winter'],
    },
  };

  CB.TERRAIN = {
    GRASS: 'grass',
    FERTILE: 'fertile',
    WATER: 'water',
    OLD_FOREST: 'old_forest',
    ROCK: 'rock',
  };

  // What the ground adds to the price of anything built on it (nature plantings excepted).
  // Wildlife reserves protect land as it is. `base` is the habitat value by terrain. A block of
  // `coreSize` or more joined reserve tiles is core habitat: its tiles get `coreMult`, and core
  // tiles add up to `wildlifeBonusMax` to the Wildlife score when they cover `fullShare` of the land.
  // Homes, shops, industry, parking and coal plants must stay `buffer` tiles away.
  CB.RESERVE = {
    buffer: 1,
    coreSize: 9,
    coreMult: 1.3,
    delistCost: 60,
    wildlifeBonusMax: 10,
    fullShare: 0.08,
    base: { old_forest: 11, fertile: 5.5, grass: 4.5, rock: 3.5 },
    barred: ['residential', 'commercial', 'industrial', 'mixed', 'eco_industry', 'parking', 'parking_garage', 'coal'],
  };

  // Depths use the same units as elevation. Pollution is carried mass, not air smog.
  CB.WATER = {
    rain: { mediterranean: [0.24, 0.04, 0.22, 0.2], oceanic: [0.24, 0.14, 0.26, 0.2],
      temperate: [0.28, 0, 0.3, 0.12], arid: [0.16, 0, 0.12, 0.1],
      equatorial: [0.36, 0.45, 0.12, 0.22], polar: [0.2, 0.12, 0.18, 0.16] },
    // A storm adds `stormRain` in the first month of its season only. A hard winter adds
    // `blizzardSnow` each winter month; snow melts at most `melt` a month in spring.
    stormRain: 0.4, blizzardSnow: 0.15, melt: 0.3,
    passes: 4, settleTicks: 2, diffusion: 0.025,
    // River and creek tiles carry away `riverDrain` of their depth above `riverBase` in each pass.
    // Land beside water is recharged toward the river level by `bankRecharge` each month.
    riverBase: 0.35, riverDrain: 0.35, bankRecharge: 0.5, bankGround: 1.3,
    // Water from upstream keeps river and creek tiles at this depth or more. A dry summer and
    // freezing months (ice) multiply it by `lowFlow`.
    // The same flow removes `riverFlush` of the pollution in river and creek tiles each month.
    riverFlush: 0.5,
    baseFlow: { mediterranean: 0.4, oceanic: 0.4, temperate: 0.35, arid: 0.35, equatorial: 0.4, polar: 0.35 }, lowFlow: 0.5,
    floodDepth: 0.65, repairCost: 45, farmDraw: 0.1, wellDraw: 0.22, deepDrainage: 0.045,
    farmPollution: 0.12, industryPollution: 0.08, qualityPerConcentration: 65,
    streamFlow: 0.12, streamTicks: 3,
    surfaces: {
      water: { absorb: 0.04, filter: 0.01 }, grass: { absorb: 0.11, filter: 0.03 },
      fertile: { absorb: 0.16, filter: 0.05 }, rock: { absorb: 0.01, filter: 0 },
      forest: { absorb: 0.28, filter: 0.08 }, wetland: { absorb: 0.38, filter: 0.45 },
      paved: { absorb: 0.003, filter: 0 }, avenue: { absorb: 0.065, filter: 0.025 },
      farm: { absorb: 0.13, filter: 0.01 },
    },
  };
  CB.BIOSPHERE = {
    radius: 4, fullServiceBio: 18, pestLoss: 0.18, pestProtection: 0.85,
    soilRecovery: 0.06, vegetationRecovery: 0.045, damageRecovery: 0.06,
    visitorsPerTile: 1.4, trailCapacity: 10, bufferCapacity: 3,
    wearRate: 0.045, wearRecovery: 0.018,
  };
  CB.THERMAL = {
    background: { mediterranean: [1, 3, 1, 0], oceanic: [0, 1, 0, -1], temperate: [0, 2, 0, -1], arid: [1, 4, 1, 0],
      equatorial: [2, 3, 2, 2], polar: [-1, 1, -1, -3] },
    wind: { dx: 1, dy: 0 }, windDrift: 0.32, persistence: 0.28,
    powerPerDegree: 0.035, evaporationPerDegree: 0.12, firePerDegree: 0.007,
  };

  CB.SITE_COSTS = {
    hillsidePerLevel: 0.3, // +30% for each elevation step above the valley floor
    oldForestClearing: 60, // felling old-growth forest before building
    rockClearing: 140, // Bulldoze price for rocky ground, which cannot be built on
  };

  // Shared buildings wear out. Power, water, services, transit and parking (everything with
  // upkeep except zones, roads and nature) keep their catalog upkeep for `graceYears`. After
  // that each year of age adds `upkeepPerYear`, up to `maxMult` times. Rebuilding starts the
  // age again. The bulldoze refund of such a building falls from the full refund share to
  // nothing over `salvageYears`.
  // Municipal maintenance (0 to 100%) is the other remedy: at 100% it costs
  // `maintenanceCostShare` of the catalog upkeep of these buildings each month, and they age
  // `maintenanceAgingCut` slower.
  // Wear comes from use: a town below `fullUsePopulation` residents wears its buildings
  // slower, down to `minUse` of the full speed. `age` on a tile counts months of full use.
  // Removing a worn building also costs disposal: `disposalMonths` of its catalog upkeep
  // at `salvageYears`, and proportionally less before that.
  CB.AGING = {
    graceYears: 2,
    upkeepPerYear: 0.5,
    maxMult: 8,
    salvageYears: 8,
    disposalMonths: 120,
    fullUsePopulation: 2000,
    minUse: 0.25,
    maintenanceCostShare: 2.2,
    maintenanceAgingCut: 0.85,
  };
  CB.buildingAges = def => !!def && def.upkeep > 0 && !def.isZone && !def.isRoad && !def.isNature;

  CB.CATEGORIES = [
    { id: 'zones', label: 'Neighborhoods', icon: '🏘️' },
    { id: 'infra', label: 'Roads & services', icon: '🛣️' },
    { id: 'utilities', label: 'Power & water', icon: '⚡' },
    { id: 'nature', label: 'Nature', icon: '🌿' },
    { id: 'tools', label: 'Tools', icon: '🛠️' },
  ];

  CB.BUILDINGS = {
    // Tools
    inspect: {
      id: 'inspect',
      name: 'Inspect',
      category: 'tools',
      icon: '🔍',
      cost: 0,
      upkeep: 0,
      desc: 'Click any tile to inspect its economics, land value, and biodiversity.',
      isTool: true,
    },
    bulldoze: {
      id: 'bulldoze',
      name: 'Bulldoze',
      category: 'tools',
      icon: '🚜',
      cost: 15,
      upkeep: 0,
      desc: `Clear tiles ($15) or blast rocky ground ($${CB.SITE_COSTS.rockClearing}). Empty lots, roads and plantings return 50% of their price; power, water, service and parking buildings return less with wear, and a worn one costs disposal. Occupied R/C/I costs compensation (+$120 / +$320 / +$680 by level). Free undo while paused.`,
      isTool: true,
      drag: true,
    },
    raise: {
      id: 'raise',
      name: 'Raise Terrain',
      category: 'tools',
      icon: '⛰️',
      cost: 35,
      upkeep: 0,
      desc: 'Raise ground elevation (+1). Raises water into land, or sculpts scenic hills & wind ridges.',
      isTool: true,
      isTerraform: true,
      drag: true,
    },
    lower: {
      id: 'lower',
      name: 'Lower Terrain',
      category: 'tools',
      icon: '🕳️',
      cost: 35,
      upkeep: 0,
      desc: 'Lower ground elevation (-1). Lowering to sea level (0) floods the tile into freshwater!',
      isTool: true,
      isTerraform: true,
      drag: true,
    },
    level: {
      id: 'level',
      name: 'Level Terrain',
      category: 'tools',
      icon: '📏',
      cost: 25,
      upkeep: 0,
      desc: 'Click & drag to flatten tiles to match the starting tile\'s elevation (SC2K flatten brush).',
      isTool: true,
      isTerraform: true,
      drag: true,
    },

    // Zones
    residential: {
      id: 'residential',
      name: 'Residential',
      category: 'zones',
      icon: '🏡',
      cost: 80,
      upkeep: 0,
      power: -2,
      water: -2,
      pollution: 0.4,
      greenery: 0.2,
      color: 0x66bb6a,
      drag: true,
      isZone: true,
      // Zone behavior: whose tax rate and demand bar apply, what the jobs count as,
      // the smog level that drives occupants away, and if construction noise does too.
      zoneClass: 'residential',
      demandKey: 'r',
      smogLimit: 5.0,
      hatesConstruction: true,
      desc: 'Zone land for homes. Citizens only move in & stay with roads, power, water, clean air & greenery.',
    },
    commercial: {
      id: 'commercial',
      name: 'Commercial',
      category: 'zones',
      icon: '🏪',
      cost: 100,
      upkeep: 0,
      power: -3,
      water: -2,
      pollution: 0.8,
      greenery: 0.0,
      color: 0x42a5f5,
      drag: true,
      isZone: true,
      zoneClass: 'commercial',
      demandKey: 'c',
      jobsAs: 'commercial',
      smogLimit: 6.8,
      hatesConstruction: true,
      desc: 'Zone land for shops & offices. Businesses move in when shoppers, utilities & land value are strong.',
    },
    industrial: {
      id: 'industrial',
      name: 'Industrial',
      category: 'zones',
      icon: '🏭',
      cost: 110,
      upkeep: 0,
      power: -5,
      water: -4,
      pollution: 6.0,
      greenery: -0.5,
      color: 0xffa726,
      drag: true,
      isZone: true,
      zoneClass: 'industrial',
      demandKey: 'i',
      jobsAs: 'industrial',
      desc: 'Zone land for industry. Creates jobs & taxes, but pollutes unless buffered by forests/wetlands or upgraded to Lv3 Eco-Tech.',
    },
    // Mid game: homes above shops. Residents walk to work, so the town needs fewer cars.
    mixed: {
      id: 'mixed',
      name: 'Mixed-Use Block',
      category: 'zones',
      icon: '🏬',
      cost: 190,
      upkeep: 0,
      power: -4,
      water: -3,
      pollution: 0.5,
      greenery: 0.1,
      color: 0x7e8fd6,
      drag: true,
      isZone: true,
      zoneClass: 'residential',
      demandKey: 'r',
      jobsAs: 'commercial',
      smogLimit: 5.0,
      hatesConstruction: true,
      walkShare: 0.8,
      moveIn: { transit: 2, landValue: 45 },
      unlock: 'garden_town',
      desc: 'Homes above shops on one tile. Its residents walk to work, which cuts car traffic. Newcomers need transit nearby and land value of 45.',
    },
    // Late game: clean jobs at a high price.
    eco_industry: {
      id: 'eco_industry',
      name: 'Eco-Industry Park',
      category: 'zones',
      icon: '🔬',
      cost: 320,
      upkeep: 0,
      power: -7,
      water: -3,
      pollution: 1.0,
      greenery: 0.3,
      color: 0x4db6ac,
      drag: true,
      isZone: true,
      zoneClass: 'industrial',
      demandKey: 'i',
      jobsAs: 'industrial',
      smogLimit: 5.5,
      moveIn: { transit: 2, landValue: 40, civic: true },
      unlock: 'biophilic_city',
      desc: 'Clean workshops and labs: more jobs and tax than industry with a fraction of the smog. Newcomers need a Town Hall, transit nearby and land value of 40. Leaves if the air gets dirty.',
    },

    // Farmland: cheap, needs no road, power or water. It sells produce to the town's residents,
    // so it pays early and is later worth less than a dense block on the same tile.
    farm: {
      id: 'farm',
      name: 'Farmland',
      category: 'zones',
      icon: '🌾',
      cost: 35,
      upkeep: 0,
      power: 0,
      water: 0,
      pollution: 0.3,
      greenery: 0.8,
      biodiversity: 0.4,
      farmYield: 3,
      farmJobs: 2,
      isFarm: true,
      drag: true,
      desc: 'Fields draw groundwater and sell produce to residents. Connected habitat nearby supplies pollination and pest control. Rain carries fertilizer downhill; wetlands filter the runoff.',
    },

    reserve: {
      id: 'reserve',
      name: 'Wildlife Reserve',
      category: 'zones',
      icon: '🦌',
      cost: 40,
      upkeep: 1,
      power: 0,
      water: 0,
      pollution: -0.5,
      greenery: 1.5,
      biodiversity: CB.RESERVE.base.grass,
      habitatType: 'reserve',
      isEcoCorridor: true,
      isNature: true,
      isReserve: true,
      allowRock: true,
      drag: true,
      unlock: 'garden_town',
      desc: `Protects land as it is: old forest, riverbank, grass or rocky ground. Blocks of ${CB.RESERVE.coreSize}+ tiles become core habitat and lift Wildlife. Homes, shops, industry, parking and coal must stay ${CB.RESERVE.buffer} tile away. Removing protection costs $${CB.RESERVE.delistCost} a tile.`,
    },

    // Infrastructure & Utilities
    road: {
      id: 'road',
      name: 'Road / Bridge',
      category: 'infra',
      icon: '🛣️',
      cost: 25,
      bridgeCost: 75,
      upkeep: 1,
      power: 0,
      water: 0,
      pollution: 0.5,
      greenery: 0,
      isRoad: true,
      canBridge: true,
      drag: true,
      desc: 'Drag to preview a straight or 45° road; release to build. Connects nearby lots & carries utilities. Cross rivers for bridges.',
    },
    avenue: {
      id: 'avenue',
      upgradeFrom: 'road',
      upgradeCost: 50,
      bridgeUpgradeCost: 80,
      name: 'Green Avenue',
      category: 'infra',
      icon: '🌳',
      cost: 65,
      bridgeCost: 140,
      upkeep: 3,
      power: 0,
      water: 0,
      pollution: -0.3,
      greenery: 2.2,
      biodiversity: 1.5,
      isRoad: true,
      canBridge: true,
      isEcoCorridor: true,
      drag: true,
      desc: 'Tree-lined road that preserves wildlife corridors. Drag to preview a straight or 45° avenue; release to build. Cross rivers for Green Eco-Bridges.',
    },
    solar: {
      id: 'solar',
      name: 'Solar & Wind',
      category: 'utilities',
      icon: '☀️',
      cost: 550,
      upkeep: 18,
      power: 45,
      water: 0,
      pollution: 0,
      greenery: 0.6,
      biodiversity: 0.5,
      isUtility: true,
      desc: 'Clean renewable energy. Higher ground improves wind output; climate & season affect solar output.',
    },
    coal: {
      id: 'coal',
      name: 'Thermal Plant',
      category: 'utilities',
      icon: '⚡',
      cost: 350,
      upkeep: 15,
      power: 95,
      water: -5,
      pollution: 14.0,
      greenery: -2.0,
      isUtility: true,
      desc: 'Affordable high-output power, with heavy smog that damages ecosystems & health.',
    },
    water_pump: {
      id: 'water_pump',
      name: 'Water Pump',
      category: 'utilities',
      icon: '💧',
      cost: 400,
      upkeep: 14,
      power: -5,
      water: 70,
      pollution: 0.3,
      greenery: 0,
      needsWaterAdjacent: true,
      isUtility: true,
      desc: 'Supplies clean water. Must be built next to a river or lake.',
    },
    // Compact utilities: more output per tile at a higher price per unit. Each unlocks at a milestone.
    geothermal: {
      id: 'geothermal',
      name: 'Geothermal Plant',
      category: 'utilities',
      icon: '♨️',
      cost: 2800,
      upkeep: 56,
      power: 160,
      water: -4,
      pollution: 0.4,
      greenery: 0,
      isUtility: true,
      unlock: 'garden_town',
      desc: 'Steady clean power from deep heat. As much as 3–4 Solar & Wind farms on one tile, at a higher price per unit.',
    },
    hydro: {
      id: 'hydro',
      name: 'River Hydro Station',
      category: 'utilities',
      icon: '🌊',
      cost: 6200,
      upkeep: 105,
      power: 340,
      water: 0,
      pollution: 0.2,
      greenery: 0,
      needsWaterAdjacent: true,
      isUtility: true,
      isHydro: true,
      // Output multiplier by head: the highest ground within `headRadius` tiles above the water.
      // The water beside the station is its reservoir: below `reservoirFull` depth output falls,
      // and at `reservoirEmpty` it stops.
      headPower: [0.35, 0.5, 1, 1.6, 2.2],
      headRadius: 2,
      reservoirEmpty: 0.1,
      reservoirFull: 0.35,
      unlock: 'biophilic_city',
      desc: 'Turbines with a fish ladder. On the valley floor the head is low and it gives half power. In a creek gorge under a peak it gives up to 2.2 times, while the water beside it is deep enough.',
    },
    water_works: {
      id: 'water_works',
      name: 'Water Works',
      category: 'utilities',
      icon: '🚰',
      cost: 2200,
      upkeep: 48,
      power: -12,
      water: 280,
      pollution: 0.3,
      greenery: 0,
      needsWaterAdjacent: true,
      isUtility: true,
      unlock: 'garden_town',
      desc: 'Filtration plant & water tower. Draws groundwater with four times a pump’s capacity and filters polluted water on its tile. Storage upstream keeps it supplied through drought.',
    },
    civic_hub: {
      id: 'civic_hub',
      name: 'Town Hall & Library',
      category: 'infra',
      icon: '🏛️',
      cost: 850,
      upkeep: 32,
      power: -6,
      water: -4,
      pollution: 0,
      greenery: 1.4,
      biodiversity: 0.8,
      landValueBoost: 15,
      isCivic: true,
      desc: 'Public library, town hall & neighborhood plaza. Raises land value, happiness, and enables Level 3 neighborhoods.',
    },
    bus_stop: {
      id: 'bus_stop',
      name: 'Bus Stop',
      category: 'infra',
      icon: '🚌',
      cost: 180,
      upkeep: 8,
      power: -1,
      water: 0,
      pollution: 0.2,
      greenery: 0.2,
      transitCap: 45,
      transitRadius: 5,
      needsRoadAdjacent: true,
      isTransit: true,
      desc: 'Shares roads. An affordable, gentle way to reduce cars & parking needs.',
    },
    subway: {
      id: 'subway',
      name: 'Subway Station',
      category: 'infra',
      icon: '🚇',
      cost: 1100,
      upkeep: 48,
      power: -8,
      water: -1,
      pollution: 0,
      greenery: 0.5,
      landValueBoost: 14,
      transitCap: 260,
      transitRadius: 8,
      constructionMonths: 5,
      isTransit: true,
      desc: 'High-capacity metro; needs at least two stations. Noisy to dig, but greatly reduces cars & parking.',
    },
    parking: {
      id: 'parking',
      name: 'Parking Lot',
      category: 'infra',
      icon: '🅿️',
      cost: 90,
      upkeep: 4,
      power: -1,
      water: 0,
      pollution: 1.2,
      greenery: -1.4,
      parkingCap: 65,
      parkingRadius: 5,
      needsRoadAdjacent: true,
      desc: 'Affordable surface parking for the blocks around it. Asphalt adds heat, runoff & hurts nearby greenery.',
    },
    parking_garage: {
      id: 'parking_garage',
      upgradeFrom: 'parking',
      upgradeCost: 310,
      name: 'Parking Garage',
      category: 'infra',
      icon: '🏗️',
      cost: 380,
      upkeep: 14,
      power: -3,
      water: 0,
      pollution: 1.6,
      greenery: -0.6,
      parkingCap: 210,
      parkingRadius: 8,
      needsRoadAdjacent: true,
      desc: 'Multi-deck parking that saves land. Can upgrade an existing Parking Lot.',
    },

    // Nature, Parks & Biodiversity
    meadow: {
      id: 'meadow',
      name: 'Wildflower Meadow',
      category: 'nature',
      icon: '🌼',
      cost: 50,
      upkeep: 2,
      power: 0,
      water: 0,
      pollution: -1.5,
      greenery: 4.0,
      biodiversity: 5.5,
      habitatType: 'meadow',
      isEcoCorridor: true,
      isNature: true,
      drag: true,
      desc: 'Affordable pollinator haven. Links habitats into thriving wildlife corridors.',
    },
    forest: {
      id: 'forest',
      name: 'Native Forest',
      category: 'nature',
      icon: '🌲',
      cost: 90,
      upkeep: 3,
      power: 0,
      water: 0,
      pollution: -4.5,
      greenery: 7.0,
      biodiversity: 7.5,
      habitatType: 'forest',
      isEcoCorridor: true,
      isNature: true,
      drag: true,
      desc: 'Dense native canopy. Absorbs heavy pollution and shelters songbirds & wildlife.',
    },
    park: {
      id: 'park',
      name: 'Urban Park',
      category: 'nature',
      icon: '⛲',
      cost: 160,
      upkeep: 8,
      power: -1,
      water: -1,
      pollution: -2.0,
      greenery: 5.0,
      biodiversity: 4.0,
      landValueBoost: 12,
      habitatType: 'park',
      isEcoCorridor: true,
      isNature: true,
      desc: 'Fountains, trails & shade trees. Big boost to citizen happiness & nearby commerce.',
    },
    allotment: {
      id: 'allotment',
      name: 'Allotment Gardens',
      category: 'nature',
      icon: '🥕',
      cost: 70,
      upkeep: 1,
      power: 0,
      water: 0,
      pollution: -0.5,
      greenery: 2.5,
      biodiversity: 3.0,
      landValueBoost: 4,
      habitatType: 'garden',
      isNature: true,
      needsHomesWithin: 2,
      drag: true,
      desc: 'Vegetable plots and flower beds tended by neighbors. Strong for Pollinators, which also lifts farm yields. A small land value boost. Needs homes within 2 tiles.',
    },
    // Late-game tourism draws on local biodiversity and reserve carrying capacity.
    lodge: {
      id: 'lodge',
      name: 'Tourism Lodge',
      category: 'nature',
      icon: '🛖',
      cost: 900,
      upkeep: 25,
      power: -3,
      water: -3,
      pollution: 0.6,
      greenery: 0.4,
      isLodge: true,
      needsRoadAdjacent: true,
      needsWildWithin: 1,
      unlock: 'biophilic_city',
      desc: 'Guest cabins at the edge of the wild. Must touch a Wildlife Reserve or old forest, and a road.',
    },
    wetland: {
      id: 'wetland',
      name: 'Wetland Marsh',
      category: 'nature',
      icon: '🪷',
      cost: 140,
      upkeep: 4,
      power: 0,
      water: 0,
      pollution: -5.5,
      greenery: 5.5,
      biodiversity: 8.5,
      habitatType: 'wetland',
      isEcoCorridor: true,
      isNature: true,
      desc: 'Absorbs runoff into groundwater and filters carried pollution on this tile. Place downstream of paving or farms. Costs land and upkeep; amphibians thrive near water.',
    },
    botanical: {
      id: 'botanical',
      name: 'Botanical Garden',
      category: 'nature',
      icon: '🌺',
      cost: 600,
      upkeep: 24,
      power: -3,
      water: -3,
      pollution: -3.5,
      greenery: 8.5,
      biodiversity: 11.0,
      landValueBoost: 22,
      habitatType: 'botanical',
      isEcoCorridor: true,
      isNature: true,
      desc: 'Glass conservatory & rare flora. Massive land value, tourism & biodiversity beacon.',
    },
  };

  CB.describeBuilding = function (id) {
    const def = CB.BUILDINGS[id], details = [];
    if (!def) return '';
    if (!def.isZone) {
      if (def.power > 0) details.push(`Base power +${def.power}`);
      if (def.water > 0) details.push(`Water +${def.water}`);
    }
    if (def.farmYield) {
      const E = CB.ECONOMY;
      details.push(`Grows $${def.farmYield}/mo (×${E.farmFertileBonus} on fertile soil, up to +${Math.round(E.farmPollinatorBonus * 100)}% with nearby connected habitat) · residents buy up to $${E.produceDemandPerCitizen} each per month · ${def.farmJobs} jobs`);
    }
    if (def.isLodge) {
      const L = CB.ECONOMY.lodge;
      details.push(`Earns up to $${L.fullIncome}/mo with thriving adjacent habitat · needs ${L.wildTilesPerLodge} connected reserve or old-forest tiles per lodge · ${L.guests} guests who drive · too many guests annoy residents`);
    }
    if (def.transitCap) details.push(`Carries ${def.transitCap} riders from within ${def.transitRadius} tiles`);
    if (def.parkingCap) details.push(`${def.parkingCap} parking spaces for drivers within ${def.parkingRadius} tiles`);
    if (def.bridgeCost) details.push(`Bridge $${def.bridgeCost}`);
    if (def.upgradeCost) details.push(`Upgrade $${def.upgradeCost}`);
    if (def.bridgeUpgradeCost) details.push(`Bridge upgrade $${def.bridgeUpgradeCost}`);
    if (def.constructionMonths) details.push(`${def.constructionMonths} months of construction`);
    if (def.unlock) details.push(`Unlocks at the ${CB.MILESTONES.find((m) => m.id === def.unlock).name} milestone`);
    return [def.desc, ...details].join(' · ');
  };

  CB.ZONE_STATS = {
    residential: {
      0: { pop: 0, jobs: 0, power: 0, water: 0, taxBase: 0, pollution: 0, greenery: 0.1 },
      1: { pop: 12, jobs: 0, power: 2, water: 2, taxBase: 9, pollution: 0.4, greenery: 0.4 },
      2: { pop: 32, jobs: 0, power: 4, water: 4, taxBase: 22, pollution: 0.7, greenery: 0.8 },
      3: { pop: 68, jobs: 0, power: 6, water: 5, taxBase: 44, pollution: 0.2, greenery: 2.8 }, // Eco-tower w/ green roof
    },
    commercial: {
      0: { pop: 0, jobs: 0, power: 0, water: 0, taxBase: 0, pollution: 0, greenery: 0 },
      1: { pop: 0, jobs: 10, power: 3, water: 2, taxBase: 12, pollution: 0.6, greenery: 0.1 },
      2: { pop: 0, jobs: 26, power: 5, water: 3, taxBase: 30, pollution: 0.9, greenery: 0.6 },
      3: { pop: 0, jobs: 55, power: 7, water: 4, taxBase: 64, pollution: 0.3, greenery: 2.2 }, // Biophilic hub
    },
    industrial: {
      0: { pop: 0, jobs: 0, power: 0, water: 0, taxBase: 0, pollution: 0, greenery: 0 },
      1: { pop: 0, jobs: 14, power: 5, water: 4, taxBase: 15, pollution: 7.2, greenery: -0.6 },
      2: { pop: 0, jobs: 32, power: 8, water: 6, taxBase: 34, pollution: 5.0, greenery: 0.0 },
      3: { pop: 0, jobs: 62, power: 9, water: 5, taxBase: 70, pollution: 1.0, greenery: 1.8 }, // Clean Eco-Tech Lab
    },
    // Half of a home tile's residents plus half of a shop tile's jobs and tax.
    mixed: {
      0: { pop: 0, jobs: 0, power: 0, water: 0, taxBase: 0, pollution: 0, greenery: 0 },
      1: { pop: 6, jobs: 5, power: 3, water: 2, taxBase: 10, pollution: 0.5, greenery: 0.2 },
      2: { pop: 16, jobs: 13, power: 5, water: 4, taxBase: 26, pollution: 0.8, greenery: 0.7 },
      3: { pop: 34, jobs: 28, power: 7, water: 5, taxBase: 54, pollution: 0.3, greenery: 2.4 },
    },
    eco_industry: {
      0: { pop: 0, jobs: 0, power: 0, water: 0, taxBase: 0, pollution: 0, greenery: 0 },
      1: { pop: 0, jobs: 16, power: 7, water: 3, taxBase: 20, pollution: 1.2, greenery: 0.3 },
      2: { pop: 0, jobs: 36, power: 10, water: 4, taxBase: 44, pollution: 0.9, greenery: 0.8 },
      3: { pop: 0, jobs: 66, power: 12, water: 5, taxBase: 82, pollution: 0.4, greenery: 2.0 },
    },
  };

  // Growth gates are consumed by the simulation and the inspector checklist.
  CB.ZONE_GROWTH = {
    2: { landValue: 42, maxPollution: 3.5, industrial: { landValue: 28, maxPollution: Infinity } },
    3: { landValue: 62, greenery: 3, maxPollution: 2.2, civic: true,
      industrial: { landValue: 46, greenery: 1.5 } },
  };

  // Greenery, pollution and land-value amenity spread from each tile to its neighbors.
  CB.FIELDS = {
    radius: 3,
    weight: (distance) => 1 / (1 + distance * 0.9),
    scale: 0.55,
    amenitySpread: 0.65,
  };
  // Land value = base + each term below, kept between min and max.
  CB.LAND_VALUE = {
    base: 30,
    viewPerElevation: 5,
    greenery: 3.8,
    transit: 1.1,
    pollution: 4.5,
    disruption: 1.4,
    civicEach: 3,
    civicMax: 9,
    min: 5,
    max: 100,
  };

  // Abandonment blight ramps up on a gliding scale so brief vacancy does not drag down land value:
  // 0 during the grace period, `yearPenalty` after a year, and `maxPenalty` after three years.
  // Clearing or reoccupying decays blight by `decayPerMonth` back to 0.
  // Total land-value penalty from abandonment on any tile is capped at `maxPenalty`.
  CB.ABANDONMENT = {
    graceMonths: 1,
    yearMonths: 12,
    yearPenalty: 4,
    maxMonths: 36,
    maxPenalty: 10,
    decayPerMonth: 2.5,
  };
  CB.abandonmentBlight = (months) => {
    const A = CB.ABANDONMENT;
    if (months <= A.graceMonths) return 0;
    if (months <= A.yearMonths) {
      return (A.yearPenalty * (months - A.graceMonths)) / (A.yearMonths - A.graceMonths);
    }
    if (months < A.maxMonths) {
      return A.yearPenalty +
        ((A.maxPenalty - A.yearPenalty) * (months - A.yearMonths)) / (A.maxMonths - A.yearMonths);
    }
    return A.maxPenalty;
  };

  CB.MILESTONES = [
    {
      id: 'hamlet',
      name: 'Sprouting Hamlet',
      pop: 150,
      citizens: 50,
      companies: 45,
      organic: 45,
      holdMonths: 1,
      reward: 600,
      desc: 'A balanced foundation of homes, jobs, and living nature.',
    },
    {
      id: 'garden_town',
      name: 'Garden Town',
      pop: 500,
      citizens: 62,
      companies: 58,
      organic: 58,
      holdMonths: 3,
      reward: 1250,
      desc: 'Parks and wildlife corridors weave through a bustling town.',
    },
    {
      id: 'green_borough',
      name: 'Green Borough',
      pop: 1000,
      citizens: 68,
      companies: 65,
      organic: 66,
      holdMonths: 6,
      reward: 1750,
      desc: 'Connected transit, shaded streets, and resilient neighborhoods take root.',
    },
    {
      id: 'biophilic_city',
      name: 'Biophilic City',
      pop: 1800,
      citizens: 72,
      companies: 70,
      organic: 72,
      holdMonths: 6,
      reward: 2500,
      desc: 'Clean industry, happy citizens, and thriving urban ecosystems.',
    },
    {
      id: 'symbiotic_metropolis',
      name: 'Symbiotic Metropolis',
      pop: 3000,
      citizens: 78,
      companies: 76,
      organic: 78,
      holdMonths: 12,
      reward: 3750,
      desc: 'A full year of harmony across every season: citizens, businesses, and nature thrive together.',
    },
    {
      id: 'regenerative_valley',
      name: 'Regenerative Valley',
      pop: 4200,
      citizens: 82,
      companies: 80,
      organic: 84,
      holdMonths: 12,
      reward: 4500,
      desc: 'A dense, clean valley that gives back more habitat and water health than it takes.',
    },
    {
      id: 'living_biosphere',
      name: 'Living Biosphere',
      pop: 5500,
      citizens: 86,
      companies: 84,
      organic: 88,
      holdMonths: 12,
      reward: 6000,
      desc: 'The enduring pinnacle: a great metropolis sustained in balance with wild ecosystems year-round.',
    },
  ];
  CB.milestonePop = (milestone, size = CB.GRID_SIZE) => {
    const scale = CB.MAP_SIZES.find((m) => m.size === size)?.popScale ?? (size / CB.GRID_SIZE) ** 2;
    return Math.max(50, Math.round((milestone.pop * scale) / 50) * 50);
  };

  // Shared by simulation defaults, budget controls and saved-city restoration.
  CB.TAX_RULES = [
    { id: 'residential', label: 'Homes', defaultRate: 8 },
    { id: 'commercial', label: 'Shops & offices', defaultRate: 8 },
    { id: 'industrial', label: 'Industry', defaultRate: 9 },
  ];
  CB.ECONOMY = {
    taxReferenceRate: 8,
    // At this rate occupants start to leave; above it they leave about twice as fast.
    highTaxRate: 12,
    // Farm produce only earns money when residents buy it.
    farmFertileBonus: 1.5,
    produceDemandPerCitizen: 0.15,
    // Lodges share beds and visitor pressure within the adjacent connected reserve.
    lodge: {
      fullIncome: 130,
      wildTilesPerLodge: 12,
      guests: 20,
      jobs: 6,
      crowdingFreeShare: 0.02,
      crowdingPerShare: 250,
      crowdingMaxPenalty: 18,
    },
    // Connected habitat raises the harvest through the farm's local pollination field.
    farmPollinatorBonus: 0.25,
    // Bulldozing an empty or abandoned lot, or any other building, returns this share of its price.
    bulldozeRefundShare: 0.5,
    // Emergency regional aid rescues a valley in a real hole: when the treasury is below
    // `treasuryBelow`, the base budget (before ordinances) is in deficit, and no ordinances are
    // active, aid lifts the monthly balance to `minimumNet` (at most `maxMonthly`).
    // Money for a missing pump or power source comes from the bulldoze refund above.
    aid: { treasuryBelow: 200, minimumNet: 25, maxMonthly: 150 },
    // Monthly health, education & sanitation cost per head, by building level 1, 2, 3.
    // Dense blocks need more services per head.
    // A level-3 tile nets about twice a level-2 tile, so density is the reward.
    servicesPerCitizen: [0.25, 0.32, 0.36],
    servicesPerJob: [0.1, 0.2, 0.3],
    // Density needs transit: a level 2 or 3 block with transit access under
    // `denseTransitNeed` costs `denseNoTransitServiceMult` times the services.
    denseTransitNeed: 2,
    denseNoTransitServiceMult: 1.5,
    // Misplanning & environmental drag on city finances:
    // - Unmet parking slows commerce: business tax drops up to `congestionTaxMaxPenalty`.
    // - Average smog raises municipal healthcare/cleanup service costs.
    // - Chronic abandoned buildings (past the grace period) incur municipal upkeep each month.
    congestionTaxMaxPenalty: 0.35,
    smogServicePerPoint: 0.08,
    smogServiceMax: 0.4,
    abandonedUpkeep: 10,
  };
  // What the three scores do to the town.
  // - A Neighbors score under `lowScore` for `strainMonths` months in a row makes one home in
  //   `leaveShare` of the occupied homes leave each month (at least one). The Businesses score
  //   does the same to shops and industry. The lot with the lowest land value goes first.
  // - Each January, each of the three scores at `highScore` or more pays `grantPerResident`
  //   per resident. A Neighbors score at `highScore` also speeds up upgrades.
  CB.SCORE_EFFECTS = {
    lowScore: 40,
    strainMonths: 3,
    leaveShare: 0.04,
    highScore: 80,
    grantPerResident: 0.6,
    upgradeSpeedBonus: 0.08,
  };

  // The town can borrow. Interest is charged each month. A treasury below zero at the end of
  // a month is covered by new debt; at the limit the ordinances are closed.
  CB.LOAN = {
    step: 500,
    baseLimit: 3000,
    limitPerResident: 2,
    monthlyInterest: 0.01,
  };

  // Weather events. From year `firstYear`, each January draws one event for the year (or none) by the
  // climate's weights, and announces it. The event is active in its season.
  // Seasons: 0 months 1-3, 1 months 4-6, 2 months 7-9, 3 months 10-12.
  CB.EVENTS = {
    firstYear: 3,
    weights: {
      mediterranean: { none: 9, drought: 1, storm: 1, cold: 0 },
      oceanic: { none: 8, drought: 1, storm: 2, cold: 1 },
      temperate: { none: 5, drought: 2, storm: 2, cold: 2 },
      arid: { none: 6, drought: 3, storm: 1, cold: 0 },
      equatorial: { none: 5, drought: 1, storm: 4, cold: 0 },
      polar: { none: 4, drought: 1, storm: 1, cold: 5 },
    },
    drought: { name: 'Dry summer', icon: '☀️', season: 1,
      advice: 'No recharge: farms and pumps draw down groundwater. Protect storage and shade upstream.' },
    storm: { name: 'Autumn storm', icon: '🌧️', season: 2,
      advice: 'Heavy rain runs downhill. Leave drainage paths and place wetlands where runoff collects.' },
    cold: { name: 'Hard winter', icon: '❄️', season: 3, powerDemandMult: 1.2,
      advice: 'Snow accumulates until the spring thaw; power demand is 20% higher. Keep drainage paths open.' },
  };

  // An untouched grove of old forest becomes a landmark when the valley is `ageYears` old.
  // Each landmark raises lodge income by `lodgeBonus`, up to `maxCounted` landmarks, and its
  // tiles add `landValue` to the land value they spread.
  CB.LANDMARK = {
    minTiles: 6,
    ageYears: 4,
    lodgeBonus: 0.1,
    maxCounted: 5,
    landValue: 6,
    names: ['Elderholt', 'Greywood', 'Mossgate', 'Ravenshaw', 'Fernhollow', 'Oldbeech', 'Stillwood', 'Hartsgrove',
      'Thornmere', 'Ashenlea', 'Wolfsden', 'Lindenhurst', 'Owlcombe', 'Birchwater', 'Deepmoss', 'Kestrelwood'],
  };

  CB.POLICIES = [
    { id: 'greenRoofs', name: 'Rooftop Gardens', cost: 35, perCitizen: 0.04,
      desc: 'Encourages terrace planters & helps neighborhoods grow to Lv3.' },
    { id: 'wildlifeProtection', name: 'Protected Greenbelts', cost: 40, perCitizen: 0.03,
      desc: '+20% connected habitat biodiversity & −15% smog drift.' },
    { id: 'cleanIndustryGrant', name: 'Clean Tech Rebates', cost: 60, perJob: 0.08,
      desc: 'Cuts industrial emissions by 35% to keep air & rivers clean.' },
  ];
  CB.policyMonthlyCost = (policy, population, jobs) => Math.round(
    policy.cost + population * (policy.perCitizen || 0) + jobs * (policy.perJob || 0)
  );
  CB.policyCostDescription = policy => `$${policy.cost}/mo base` +
    (policy.perCitizen ? ` + $${policy.perCitizen}/citizen` : '') +
    (policy.perJob ? ` + $${policy.perJob}/job` : '');
  CB.defaultTaxes = () => Object.fromEntries(CB.TAX_RULES.map(t => [t.id, t.defaultRate]));
  CB.defaultPolicies = () => Object.fromEntries(CB.POLICIES.map(p => [p.id, false]));
})(window.CityBuilder);
