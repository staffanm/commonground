window.CityBuilder = window.CityBuilder || {};

(function (CB) {
  class CitySimulation {
    constructor(opts = {}) {
      if (typeof opts === 'number') opts = { seed: opts };
      this.size = opts.size || CB.GRID_SIZE;
      this.climateId = opts.climate && CB.CLIMATES[opts.climate] ? opts.climate : 'temperate';
      this.seed = opts.seed ?? Math.floor(Math.random() * 100000);
      this.reset({ size: this.size, climate: this.climateId, seed: this.seed });
    }

    getClimate() {
      return CB.CLIMATES[this.climateId] || CB.CLIMATES.temperate;
    }

    getSeasonIndex() {
      // Months 1-3: Spring/0, 4-6: Summer/1, 7-9: Autumn/2, 10-12: Winter/3
      return Math.floor(((this.month - 1) % 12) / 3);
    }

    getSeasonName() {
      const c = this.getClimate();
      return c.seasons[this.getSeasonIndex()];
    }

    getPowerOutput(cell) {
      const def = CB.BUILDINGS[cell.building];
      if (!def || !(def.power > 0)) return 0;
      if (def.isHydro) {
        const { head, reservoir } = this.getHydroSite(cell);
        return Math.round(def.power * def.headPower[head] * reservoir * (1 - cell.damage));
      }
      if (cell.building !== 'solar') return Math.round(def.power * (1 - cell.damage));
      const climate = this.getClimate();
      const winter = this.getSeasonIndex() === 3;
      const seasonal = winter ? (this.climateId === 'polar' ? 0.72 : this.climateId === 'temperate' ? 0.9 : 1) : 1;
      const wind = Math.max(0, cell.elevation - 1) * climate.windBonusPerElev;
      return Math.round((Math.round(def.power * climate.solarMult * seasonal) + wind) * (1 - cell.damage));
    }

    // What a hydro station would get on this tile. `head` is the highest ground within
    // `headRadius` tiles (0 to 4). `reservoir` (0 to 1) follows the depth of the water beside it.
    getHydroSite(cell) {
      const def = CB.BUILDINGS.hydro;
      let head = 0, depth = 0, waters = 0;
      for (let dx = -def.headRadius; dx <= def.headRadius; dx++) {
        for (let dy = -def.headRadius; dy <= def.headRadius; dy++) {
          const n = this.grid[cell.x + dx]?.[cell.y + dy];
          if (!n) continue;
          head = Math.max(head, n.elevation);
          // The same 8 tiles that the placement rule accepts as "beside water".
          if (n.terrain === CB.TERRAIN.WATER && Math.max(Math.abs(dx), Math.abs(dy)) === 1) { depth += n.surface; waters++; }
        }
      }
      depth = waters ? depth / waters : 0;
      const reservoir = Math.max(0, Math.min(1, (depth - def.reservoirEmpty) / (def.reservoirFull - def.reservoirEmpty)));
      return { head: Math.min(def.headPower.length - 1, head), depth, reservoir };
    }

    _rand() {
      // Mulberry32 deterministic PRNG
      let t = (this._rngState = (this._rngState + 0x6d2b79f5) >>> 0);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    reset(opts = {}) {
      if (typeof opts === 'number') opts = { seed: opts };
      if (opts.size) this.size = opts.size;
      if (opts.climate && CB.CLIMATES[opts.climate]) this.climateId = opts.climate;
      this.seed = opts.seed ?? Math.floor(Math.random() * 100000);
      this._rngState = this.seed;

      const clim = this.getClimate();
      this.money = clim.startMoney;
      this.month = 1;
      this.year = 1;
      this.tickCount = 0;

      this.taxes = CB.defaultTaxes();
      this.policies = CB.defaultPolicies();

      this.achievedMilestones = [];
      this.milestoneProgress = {};
      this.recentNotification = null;
      this.pausedSnapshots = new Map();
      this.loan = 0;
      // Municipal maintenance spending, 0 to 100 (see CB.AGING).
      this.maintenance = 0;
      // Months in a row that each score has been under CB.SCORE_EFFECTS.lowScore.
      this.scoreStrain = { citizens: 0, companies: 0 };
      // The weather event drawn for this year: { id, year } or null.
      this.event = null;
      this.landmarks = [];

      this.demand ={ r: 65, c: 40, i: 50 };
      this.stats = {
        population: 0,
        jobs: 0,
        commercialJobs: 0,
        industrialJobs: 0,
        powerSupply: 0,
        powerDemand: 0,
        waterSupply: 0,
        waterDemand: 0,
        taxIncome: 0,
        upkeepCost: 0,
        policyCost: 0,
        serviceCost: 0,
        netIncome: 0,
        avgPollution: 0,
        canopyPercent: 0,
        corridorScore: 0,
        largestCorridor: 0,
        civicCount: 0,
        vacantZones: 0,
        abandonedCount: 0,
        busStopCount: 0,
        subwayCount: 0,
        transitShare: 0,
        parkingSupply: 0,
        parkingDemand: 0,
      };

      this.ecology = {
        pollinators: 55,
        songbirds: 60,
        aquatic: 75,
        wildlife: 50,
      };

      this.metrics = {
        citizens: 60,
        companies: 50,
        organic: 62,
      };

      this.breakdown = {};
      this.trend = {};

      this.advisorTip = 'Welcome! Place a Water Pump by the river, a Solar & Wind farm, roads, and zones — while weaving parks and forests into your city.';

      this._generateTerrain();
      this._initEnvironment();
      this.recomputeFields();
      this.advisors = new CB.AdvisorCouncil(this);
    }

    _generateTerrain() {
      this.grid = [];
      for (let x = 0; x < this.size; x++) {
        this.grid[x] = [];
        for (let y = 0; y < this.size; y++) {
          this.grid[x][y] = {
            x,
            y,
            terrain: CB.TERRAIN.GRASS,
            elevation: 1,
            building: null,
            level: 1,
            maturity: 1,
            growthProgress: 0,
            abandoned: false,
            abandonedMonths: 0,
            blight: 0,
            blightPenalty: 0,
            distress: 0,
            constructionTimer: 0,
            disruption: 0,
            statusNote: '',
            powered: false,
            watered: false,
            roadAccess: false,
            pollution: 0,
            greenery: 0,
            landValue: 35,
            amenity: 0,
            biodiversity: 0,
            transitAccess: 0,
            corridorId: -1,
          };
        }
      }

      // Generate a winding river from north to south
      let rx = Math.floor(this.size * (0.28 + this._rand() * 0.44));
      const riverX = [];
      for (let y = 0; y < this.size; y++) {
        riverX[y] = rx;
        if (y > 0 && this._rand() < 0.48) {
          rx += this._rand() < 0.5 ? -1 : 1;
          rx = Math.max(3, Math.min(this.size - 4, rx));
        }
        const width = this._rand() < 0.25 ? 2 : 1;
        for (let w = 0; w < width; w++) {
          const cx = Math.min(this.size - 2, rx + w);
          this.grid[cx][y].terrain = CB.TERRAIN.WATER;
          this.grid[cx][y].elevation = 0;
        }
      }

      // Hills by the climate's relief: flat desert, rolling hills or mountains. Scaled to map size.
      const relief = this.getClimate().relief;
      const areaScale = (this.size * this.size) / (34 * 34);
      const hillCount = Math.max(2, Math.round(relief.hills * areaScale));
      const peaks = [];
      for (let h = 0; h < hillCount; h++) {
        const hx = Math.floor(this._rand() * this.size);
        const hy = Math.floor(this._rand() * this.size);
        const peak = relief.peak[0] + Math.floor(this._rand() * (relief.peak[1] - relief.peak[0] + 1));
        const rad = relief.radius[0] + this._rand() * (relief.radius[1] - relief.radius[0]);
        peaks.push({ hx, hy, peak, rad });
        for (let x = 0; x < this.size; x++) {
          for (let y = 0; y < this.size; y++) {
            const c = this.grid[x][y];
            if (c.terrain === CB.TERRAIN.WATER) continue;
            // Keep immediate riverbanks at elevation 1 for natural valley floor
            if (this._hasAdjacentTerrain(x, y, CB.TERRAIN.WATER, 1)) continue;
            const d = Math.hypot(x - hx, y - hy);
            if (d < rad) {
              const targetElev = Math.round(1 + (peak - 1) * (1 - d / rad));
              if (targetElev > c.elevation) {
                c.elevation = Math.min(CB.MAX_ELEV, targetElev);
              }
            }
          }
        }
      }

      // Meltwater creeks: from beside the highest peaks down to the river. A creek is a gorge of
      // water tiles, so the ground beside it stands high above the water.
      const creekPeaks = peaks
        .filter(p => Math.abs(p.hx - riverX[p.hy]) >= 5)
        .sort((a, b) => b.peak - a.peak || b.rad - a.rad)
        .slice(0, relief.creeks);
      for (const p of creekPeaks) {
        const dir = Math.sign(riverX[p.hy] - p.hx);
        let x = p.hx + dir, y = p.hy;
        while (this.grid[x]?.[y] && this.grid[x][y].terrain !== CB.TERRAIN.WATER) {
          this.grid[x][y].terrain = CB.TERRAIN.WATER;
          this.grid[x][y].elevation = 0;
          // Wander one row now and then, but never along the map edge.
          if (this._rand() < 0.3) {
            const ny = Math.max(1, Math.min(this.size - 2, y + (this._rand() < 0.5 ? -1 : 1)));
            if (ny !== y && this.grid[x][ny].terrain !== CB.TERRAIN.WATER) {
              y = ny;
              this.grid[x][y].terrain = CB.TERRAIN.WATER;
              this.grid[x][y].elevation = 0;
            }
          }
          x += dir;
        }
      }

      // Fertile soil along riverbanks
      for (let x = 0; x < this.size; x++) {
        for (let y = 0; y < this.size; y++) {
          if (this.grid[x][y].terrain !== CB.TERRAIN.WATER) {
            if (this._hasAdjacentTerrain(x, y, CB.TERRAIN.WATER, 2) && this.grid[x][y].elevation === 1) {
              if (this._rand() < 0.65) {
                this.grid[x][y].terrain = CB.TERRAIN.FERTILE;
              }
            }
          }
        }
      }

      // Scatter Old-Growth Forest groves scaled to map size & climate
      const groveBase = this.climateId === 'arid' ? 5 : this.climateId === 'equatorial' ? 12 : 9;
      const groveCount = Math.max(3, Math.round(groveBase * areaScale));
      for (let g = 0; g < groveCount; g++) {
        const gx = 2 + Math.floor(this._rand() * (this.size - 4));
        const gy = 2 + Math.floor(this._rand() * (this.size - 4));
        const rad = 1.6 + this._rand() * 1.4;
        for (let x = Math.max(0, Math.floor(gx - rad)); x <= Math.min(this.size - 1, Math.ceil(gx + rad)); x++) {
          for (let y = Math.max(0, Math.floor(gy - rad)); y <= Math.min(this.size - 1, Math.ceil(gy + rad)); y++) {
            const dist = Math.hypot(x - gx, y - gy);
            if (dist <= rad && this.grid[x][y].terrain !== CB.TERRAIN.WATER && this._rand() < 0.78) {
              this.grid[x][y].terrain = CB.TERRAIN.OLD_FOREST;
            }
          }
        }
      }

      // Rocky outcrops, mostly on the hills. They must be cleared before anything is built there.
      const outcropCount = Math.max(5, Math.round(26 * areaScale * this.getClimate().rockMult));
      for (let o = 0; o < outcropCount; o++) {
        const ox = Math.floor(this._rand() * this.size);
        const oy = Math.floor(this._rand() * this.size);
        const rad = 1.0 + this._rand() * 1.6;
        for (let x = Math.max(0, Math.floor(ox - rad)); x <= Math.min(this.size - 1, Math.ceil(ox + rad)); x++) {
          for (let y = Math.max(0, Math.floor(oy - rad)); y <= Math.min(this.size - 1, Math.ceil(oy + rad)); y++) {
            const c = this.grid[x][y];
            const chance = c.elevation >= 2 ? 0.8 : 0.45;
            if (Math.hypot(x - ox, y - oy) <= rad && c.terrain === CB.TERRAIN.GRASS && this._rand() < chance) {
              c.terrain = CB.TERRAIN.ROCK;
            }
          }
        }
      }
    }

    isUnlocked(def) {
      return !def.unlock || this.achievedMilestones.includes(def.unlock);
    }

    // Price of a new building on this tile: catalog price plus what the ground adds.
    getSiteCost(def, cell) {
      const R = CB.SITE_COSTS;
      if (def.isNature) return { cost: def.cost, notes: [] };
      const notes = [];
      let cost = def.cost;
      const steps = Math.max(0, cell.elevation - 1);
      if (steps > 0) {
        cost *= 1 + steps * R.hillsidePerLevel;
        notes.push(`hillside +${Math.round(steps * R.hillsidePerLevel * 100)}%`);
      }
      if (cell.terrain === CB.TERRAIN.OLD_FOREST) {
        cost += R.oldForestClearing;
        notes.push(`forest clearing +$${R.oldForestClearing}`);
      }
      return { cost: Math.round(cost), notes };
    }

    _hasBuildingNear(x, y, radius, matches) {
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dy = -radius; dy <= radius; dy++) {
          const building = this.grid[x + dx]?.[y + dy]?.building;
          if ((dx || dy) && building && matches(building)) return true;
        }
      }
      return false;
    }

    // Marks each reserve tile that is in a block of `coreSize` or more joined reserve tiles.
    // Returns the number of such core tiles.
    _markReserveBlocks() {
      const seen = new Set();
      let coreTiles = 0;
      const cells = this.grid.flat();
      for (const cell of cells) cell.reserveCore = false;
      for (const start of cells) {
        if (start.building !== 'reserve' || seen.has(start)) continue;
        const block = [start];
        seen.add(start);
        for (let i = 0; i < block.length; i++) {
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const next = this.grid[block[i].x + dx]?.[block[i].y + dy];
            if (next && next.building === 'reserve' && !seen.has(next)) {
              seen.add(next);
              block.push(next);
            }
          }
        }
        if (block.length >= CB.RESERVE.coreSize) {
          coreTiles += block.length;
          for (const cell of block) cell.reserveCore = true;
        }
      }
      return coreTiles;
    }

    // Marks each grove of untouched old forest (unbuilt or in a reserve) of
    // CB.LANDMARK.minTiles or more joined tiles as a named landmark, once the valley is old enough.
    _markLandmarks() {
      const M = CB.LANDMARK;
      const cells = this.grid.flat();
      for (const cell of cells) cell.landmark = null;
      this.landmarks = [];
      if (this.year <= M.ageYears) return;
      const isGrove = (c) => c && c.terrain === CB.TERRAIN.OLD_FOREST && (!c.building || c.building === 'reserve');
      const seen = new Set();
      const used = new Set();
      for (const start of cells) {
        if (!isGrove(start) || seen.has(start)) continue;
        const block = [start];
        seen.add(start);
        for (let i = 0; i < block.length; i++) {
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const next = this.grid[block[i].x + dx]?.[block[i].y + dy];
            if (isGrove(next) && !seen.has(next)) {
              seen.add(next);
              block.push(next);
            }
          }
        }
        if (block.length < M.minTiles) continue;
        let index = (start.x * 7 + start.y * 13 + this.seed) % M.names.length;
        while (used.has(index) && used.size < M.names.length) index = (index + 1) % M.names.length;
        used.add(index);
        const name = `${M.names[index]} Grove`;
        for (const cell of block) cell.landmark = name;
        this.landmarks.push({ name, size: block.length });
      }
    }

    // The weather event that is active this month, or null.
    getActiveEvent() {
      const def = this.event && this.event.year === this.year ? CB.EVENTS[this.event.id] : null;
      return def && def.season === this.getSeasonIndex() ? { id: this.event.id, ...def } : null;
    }

    // The event announced for this year that is active or still to come: { id, name, icon, advice, active }.
    getForecast() {
      const def = this.event && this.event.year === this.year ? CB.EVENTS[this.event.id] : null;
      if (!def || this.getSeasonIndex() > def.season) return null;
      return { id: this.event.id, name: def.name, icon: def.icon, advice: def.advice, active: def.season === this.getSeasonIndex() };
    }

    // Spare power and water in the weakest season of a normal year (no weather event).
    // Newcomers and upgrades use this figure, so a lot that fills in summer keeps its supply in winter.
    getSeasonLow() {
      const clim = this.getClimate();
      const savedMonth = this.month;
      const low = { power: Infinity, water: Infinity, powerSeason: 0, waterSeason: 0 };
      for (let season = 0; season < 4; season++) {
        this.month = season * 3 + 1;
        const powerMult = clim.powerDemandMult * (this.climateId === 'polar' && season === 3 ? 1.2 : 1);
        const waterMult = clim.waterDemandMult * ((this.climateId === 'arid' || this.climateId === 'temperate') && season === 1 ? 1.1 : 1);
        let power = 0, water = 0;
        for (const cell of this.grid.flat()) {
          const def = cell.building ? CB.BUILDINGS[cell.building] : null;
          if (!def) continue;
          if (def.isZone) {
            if (cell.abandoned || cell.level === 0) continue;
            const zs = CB.ZONE_STATS[cell.building][cell.level];
            power -= zs.power * powerMult * this.getHeatPowerFactor(cell, season);
            water -= zs.water * waterMult;
          } else {
            power += def.power > 0 ? this.getPowerOutput(cell) : (def.power || 0);
            water += def.water > 0 ? this.getWaterOutput(cell) : (def.water || 0);
          }
        }
        if (power < low.power) { low.power = Math.round(power); low.powerSeason = season; }
        if (water < low.water) { low.water = Math.round(water); low.waterSeason = season; }
      }
      this.month = savedMonth;
      return low;
    }

    getLoanLimit() {
      return CB.LOAN.baseLimit + Math.round(this.stats.population * CB.LOAN.limitPerResident);
    }

    takeLoan(amount = CB.LOAN.step) {
      if (this.loan + amount > this.getLoanLimit()) return { ok: false, reason: `Loan limit is $${this.getLoanLimit()}` };
      this.loan += amount;
      this.money += amount;
      this.recomputeFields();
      return { ok: true };
    }

    repayLoan(amount = CB.LOAN.step) {
      const pay = Math.min(amount, this.loan);
      if (pay <= 0) return { ok: false, reason: 'No debt to repay' };
      if (this.money < pay) return { ok: false, reason: `Need $${pay}` };
      this.loan -= pay;
      this.money -= pay;
      this.recomputeFields();
      return { ok: true };
    }

    // Adds to the notification of this month, so two events in one month are both shown.
    _notify(title, body, topic) {
      // Disasters have a persistent site list and council briefings with their own cadence.
      // Keep them out of the combined monthly toast so they cannot bury other events.
      if (topic === 'fire' || topic === 'flood') return;
      this.recentNotification = this.recentNotification
        ? { title: this.recentNotification.title, body: `${this.recentNotification.body} · ${title}: ${body}` }
        : { title, body };
    }

    _hasAdjacentTerrain(x, y, terrainType, radius = 1) {
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dy = -radius; dy <= radius; dy++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < this.size && ny < this.size) {
            if (this.grid[nx][ny].terrain === terrainType) return true;
          }
        }
      }
      return false;
    }

    _hasAdjacentRoad(x, y) {
      const myElev = this.grid[x][y].elevation;
      for (const { dx, dy } of CB.ROAD_DIRECTIONS) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < this.size && ny < this.size) {
          const nc = this.grid[nx][ny];
          const b = nc.building;
          if (b && CB.BUILDINGS[b].isRoad && nc.damage < 0.7) {
            const roadElev = nc.terrain === CB.TERRAIN.WATER ? 1 : nc.elevation;
            if (Math.abs(myElev - roadElev) <= 1) return true;
          }
        }
      }
      return false;
    }

    clearPausedSnapshots() {
      this.pausedSnapshots.clear();
    }

    getBulldozeCost(cell) {
      const base = CB.BUILDINGS.bulldoze.cost;
      if (cell.building && CB.BUILDINGS[cell.building].isZone && cell.level >= 1 && !cell.abandoned) {
        const compByLevel = { 1: 120, 2: 320, 3: 680 };
        const compensation = compByLevel[cell.level] || 120;
        return { total: base + compensation, compensation, refund: 0 };
      }
      if (!cell.building && cell.terrain === CB.TERRAIN.ROCK) {
        return { total: CB.SITE_COSTS.rockClearing, compensation: 0, refund: 0 };
      }
      // Protection is a commitment: removing it costs money and returns nothing.
      if (cell.building === 'reserve') {
        return { total: CB.RESERVE.delistCost, compensation: 0, refund: 0 };
      }
      // Empty lots, abandoned lots and all other buildings return part of their price,
      // so a placement mistake is cheap to correct. A negative total pays the player.
      // A building that ages returns less each year and nothing after `salvageYears`.
      const def = CB.BUILDINGS[cell.building];
      const salvage = CB.buildingAges(def) ? Math.max(0, 1 - cell.age / (CB.AGING.salvageYears * 12)) : 1;
      const refund = cell.building
        ? Math.round(def.cost * CB.ECONOMY.bulldozeRefundShare * salvage)
        : 0;
      // A worn building costs disposal: nothing when new, the full amount at `salvageYears`.
      const disposal = CB.buildingAges(def)
        ? Math.round(def.upkeep * CB.AGING.disposalMonths * (1 - salvage))
        : 0;
      return { total: base - refund + disposal, compensation: 0, refund, disposal };
    }

    // Upkeep multiplier of a building by its age (1 for zones, roads and nature).
    getAgeUpkeepMult(cell) {
      if (!CB.buildingAges(CB.BUILDINGS[cell.building])) return 1;
      const A = CB.AGING;
      return Math.min(A.maxMult, 1 + A.upkeepPerYear * Math.max(0, cell.age / 12 - A.graceYears));
    }

    // Months of wear that one month adds: less in a small town and with maintenance.
    getAgingSpeed() {
      const A = CB.AGING;
      const use = Math.max(A.minUse, Math.min(1, this.stats.population / A.fullUsePopulation));
      return use * (1 - A.maintenanceAgingCut * this.maintenance / 100);
    }

    getUpkeep(cell) {
      const def = CB.BUILDINGS[cell.building];
      return def ? Math.round((def.upkeep || 0) * this.getAgeUpkeepMult(cell)) : 0;
    }

    canPlace(toolId, x, y, options = {}) {
      if (x < 0 || y < 0 || x >= this.size || y >= this.size) {
        return { ok: false, reason: 'Out of bounds' };
      }
      const cell = this.grid[x][y];
      const def = CB.BUILDINGS[toolId];
      if (!def) return { ok: false, reason: 'Unknown tool' };

      if (toolId === 'inspect') return { ok: true };

      // Terraforming tools (Raise, Lower, Level)
      if (def.isTerraform) {
        if (cell.building) return { ok: false, reason: 'Bulldoze building before terraforming' };
        if (toolId === 'raise') {
          if (cell.elevation >= CB.MAX_ELEV) return { ok: false, reason: 'Already at max elevation' };
        } else if (toolId === 'lower') {
          if (cell.elevation <= 0) return { ok: false, reason: 'Already at water level' };
        } else if (toolId === 'level') {
          const target = options.targetElevation !== undefined ? options.targetElevation : cell.elevation;
          if (cell.elevation === target) return { ok: false, reason: 'Already at target elevation' };
        }
        if (this.money < def.cost) return { ok: false, reason: `Need $${def.cost}` };
        return { ok: true, cost: def.cost };
      }

      if (toolId === 'bulldoze') {
        const key = `${x},${y}`;
        if (options.isPaused && this.pausedSnapshots.has(key)) {
          return { ok: true, cost: 0, compensation: 0, isUndo: true };
        }
        if (cell.terrain === CB.TERRAIN.WATER && !cell.building) {
          return { ok: false, reason: 'Cannot bulldoze river' };
        }
        if (!cell.building && cell.terrain !== CB.TERRAIN.OLD_FOREST && cell.terrain !== CB.TERRAIN.ROCK) {
          return { ok: false, reason: 'Nothing to clear' };
        }
        const { total, compensation, refund, disposal } = this.getBulldozeCost(cell);
        if (this.money < total) {
          return {
            ok: false,
            reason: compensation > 0
              ? `Need $${total} (incl. $${compensation} eminent domain compensation)`
              : `Need $${total}`,
          };
        }
        return { ok: true, cost: total, compensation, refund, disposal };
      }

      if (!this.isUnlocked(def)) {
        return { ok: false, reason: `Unlocks at the ${CB.MILESTONES.find((m) => m.id === def.unlock).name} milestone` };
      }
      const isBridge = cell.terrain === CB.TERRAIN.WATER;
      if (isBridge && !def.canBridge) {
        return { ok: false, reason: 'Only Roads & Green Avenues can bridge rivers' };
      }
      if (cell.building) {
        if (def.upgradeFrom !== cell.building) {
          return { ok: false, reason: isBridge ? 'Bridge already exists' : 'Tile occupied' };
        }
        const cost = isBridge ? def.bridgeUpgradeCost : def.upgradeCost;
        if (this.money < cost) return { ok: false, reason: `Need $${cost}` };
        return { ok: true, cost, ...(isBridge ? { isBridge: true } : {}) };
      }
      if (isBridge) {
        if (this.money < def.bridgeCost) return { ok: false, reason: `Bridge costs $${def.bridgeCost}` };
        return { ok: true, cost: def.bridgeCost, isBridge: true };
      }
      if (cell.terrain === CB.TERRAIN.ROCK && !def.allowRock) {
        return { ok: false, reason: `Rocky ground — clear it with Bulldoze ($${CB.SITE_COSTS.rockClearing}) first` };
      }
      // Reserves and town buildings keep a buffer between them, in both directions.
      const R = CB.RESERVE;
      if (R.barred.includes(toolId) && this._hasBuildingNear(x, y, R.buffer, (id) => id === 'reserve')) {
        return { ok: false, reason: `Too close to a wildlife reserve (keep ${R.buffer} tile free)` };
      }
      if (def.isReserve && this._hasBuildingNear(x, y, R.buffer, (id) => R.barred.includes(id))) {
        return { ok: false, reason: `Too close to homes, shops, industry, parking or coal (keep ${R.buffer} tile free)` };
      }
      if (def.needsWaterAdjacent && !this._hasAdjacentTerrain(x, y, CB.TERRAIN.WATER, 1)) {
        return { ok: false, reason: 'Must be placed next to water' };
      }
      if (def.needsHomesWithin && !this._hasBuildingNear(x, y, def.needsHomesWithin, (id) => CB.BUILDINGS[id].zoneClass === 'residential')) {
        return { ok: false, reason: `Must be within ${def.needsHomesWithin} tiles of homes` };
      }
      if (def.needsWildWithin) {
        const r = def.needsWildWithin;
        const wild = this._hasBuildingNear(x, y, r, (id) => id === 'reserve') ||
          this.grid.slice(Math.max(0, x - r), x + r + 1).some((column) =>
            column.slice(Math.max(0, y - r), y + r + 1).some((c) => !c.building && c.terrain === CB.TERRAIN.OLD_FOREST && c !== cell));
        if (!wild) return { ok: false, reason: 'Must touch a Wildlife Reserve or old forest' };
      }
      if (def.needsRoadAdjacent && !this._hasAdjacentRoad(x, y)) {
        return { ok: false, reason: 'Must be placed next to a road or avenue' };
      }
      const { cost, notes } = this.getSiteCost(def, cell);
      if (this.money < cost) {
        return { ok: false, reason: `Need $${cost}${notes.length ? ` (${notes.join(', ')})` : ''}` };
      }
      // A zone stays empty without power and water. Say so before the money is spent.
      const missing = def.isZone && !def.isFarm ? this.getMissingUtilities() : [];
      return { ok: true, cost, notes, ...(missing.length ? { warning: `no ${missing.join(' or ')} yet: stays empty` } : {}) };
    }

    // The utilities that the valley has no source of at all.
    getMissingUtilities() {
      return [
        ...(this.stats.powerSupply === 0 ? ['power'] : []),
        ...(this.stats.waterSupply === 0 ? ['water'] : []),
      ];
    }

    applyTool(toolId, x, y, options = {}) {
      const check = this.canPlace(toolId, x, y, options);
      if (!check.ok) return check;
      if (toolId === 'inspect') return { ok: true };

      const cell = this.grid[x][y];
      const def = CB.BUILDINGS[toolId];

      // Terraforming: Raise, Lower, Level
      if (def.isTerraform) {
        this.money -= def.cost;
        if (toolId === 'raise') {
          cell.elevation = Math.min(CB.MAX_ELEV, cell.elevation + 1);
        } else if (toolId === 'lower') {
          cell.elevation = Math.max(0, cell.elevation - 1);
        } else if (toolId === 'level') {
          const target = options.targetElevation !== undefined ? options.targetElevation : cell.elevation;
          cell.elevation = Math.max(0, Math.min(CB.MAX_ELEV, target));
        }

        // Sync water <-> land terrain when crossing sea level (0)
        if (cell.elevation === 0) {
          cell.terrain = CB.TERRAIN.WATER;
        } else if (cell.terrain === CB.TERRAIN.WATER) {
          cell.terrain = CB.TERRAIN.GRASS;
        }
        cell.constructionTimer = 3; // Terraforming causes noticeable dust & noise
        cell.soilMaturity = 0;
        cell.vegetation = 0;
        cell.maturity = 1;
        cell.flow = cell.flowMonths = 0;
        if (cell.terrain === CB.TERRAIN.OLD_FOREST || cell.terrain === CB.TERRAIN.FERTILE) cell.terrain = CB.TERRAIN.GRASS;
        this._flowOrder = null;
        this._runoffTicks = CB.WATER.settleTicks;
        this.recomputeFields();
        return { ok: true };
      }

      if (toolId === 'bulldoze') {
        const key = `${x},${y}`;
        if (options.isPaused && this.pausedSnapshots.has(key)) {
          const snap = this.pausedSnapshots.get(key);
          this.pausedSnapshots.delete(key);
          this.money += snap.spentCost;
          cell.terrain = snap.terrain;
          cell.elevation = snap.elevation;
          cell.building = snap.building;
          cell.level = snap.level;
          cell.maturity = snap.maturity;
          cell.growthProgress = snap.growthProgress;
          cell.abandoned = snap.abandoned;
          cell.abandonedMonths = snap.abandonedMonths;
          cell.blight = snap.blight;
          cell.distress = snap.distress;
          cell.constructionTimer = snap.constructionTimer;
          cell.statusNote = snap.statusNote;
          Object.assign(cell, snap.environment);
          this.recomputeFields();
          return { ok: true, undone: true, refunded: snap.spentCost };
        }
        const { total, compensation, refund, disposal } = this.getBulldozeCost(cell);
        const demolishedLevel = cell.level;
        const demolishedBuilding = cell.building;
        this.money -= total;
        if (cell.building) {
          cell.building = null;
          cell.age = 0;
          cell.level = 1;
          cell.maturity = 1;
          cell.growthProgress = 0;
          cell.abandoned = false;
          cell.abandonedMonths = 0;
          cell.distress = 0;
          cell.statusNote = '';
        } else if (cell.terrain === CB.TERRAIN.OLD_FOREST || cell.terrain === CB.TERRAIN.ROCK) {
          cell.terrain = CB.TERRAIN.GRASS;
        }
        cell.constructionTimer = 3; // Demolition is disruptive to nearby homes/shops & wildlife
        this.recomputeFields();
        return { ok: true, cost: total, compensation, refund, disposal, demolishedLevel, demolishedBuilding };
      }

      const cost = check.cost !== undefined ? check.cost : def.cost;

      // Record pre-placement state while paused so bulldozing before unpausing acts as a free, zero-disruption undo!
      if (options.isPaused) {
        const key = `${x},${y}`;
        if (!this.pausedSnapshots.has(key)) {
          this.pausedSnapshots.set(key, {
            terrain: cell.terrain,
            elevation: cell.elevation,
            building: cell.building,
            level: cell.level,
            maturity: cell.maturity,
            growthProgress: cell.growthProgress,
            abandoned: cell.abandoned,
            abandonedMonths: cell.abandonedMonths || 0,
            blight: cell.blight || 0,
            distress: cell.distress,
            constructionTimer: cell.constructionTimer,
            statusNote: cell.statusNote,
            environment: Object.fromEntries(CB.ENVIRONMENT_FIELDS.map(key => [key, cell[key]])),
            spentCost: cost,
          });
        } else {
          this.pausedSnapshots.get(key).spentCost += cost;
        }
      }

      this.money -= cost;

      // Building on old-growth forest clears it unless it's a nature preservation (forest/meadow/wetland)
      if (cell.terrain === CB.TERRAIN.OLD_FOREST && !def.isNature) {
        cell.terrain = CB.TERRAIN.GRASS;
      }

      cell.building = toolId;
      cell.age = 0;
      if (!def.isNature && !def.isFarm) cell.vegetation = 0;
      // Zones start as Level 0 (empty zoned lots) until citizens/companies decide to move in!
      cell.level = def.isZone ? 0 : 1;
      cell.maturity = toolId === 'forest' ? 1 : 2;
      cell.growthProgress = 0;
      cell.abandoned = false;
      cell.abandonedMonths = 0;
      cell.distress = 0;
      // Planting nature is gentle; subways are deeply disruptive to dig (5 mo); normal builds cause 1-2 mo disruption
      cell.constructionTimer = def.isNature
        ? 0
        : def.constructionMonths !== undefined
        ? def.constructionMonths
        : (def.isZone ? 1 : 2);
      cell.statusNote = def.isZone ? 'Waiting for newcomers' : '';

      this.recomputeFields();
      return { ok: true };
    }

    recomputeFields() {
      const N = this.size;
      // Shelter is derived before utilities so a loaded valley has the same heating bill.
      for (const cell of this.grid.flat()) {
        const upwind = this.grid[cell.x - CB.THERMAL.wind.dx]?.[cell.y - CB.THERMAL.wind.dy];
        cell.windbreak = upwind && this._isForest(upwind) ? upwind.vegetation : 0;
      }

      // 1. Totals for Power, Water, Population, Jobs, Civic (with Climate & Seasonal Modifiers!)
      const clim = this.getClimate();
      const seasonIdx = this.getSeasonIndex(); // 0=Spring, 1=Summer, 2=Autumn, 3=Winter
      const winterPolarBoost = this.climateId === 'polar' && seasonIdx === 3 ? 1.2 : 1.0;
      const summerCooling = (this.climateId === 'arid' || this.climateId === 'temperate') && seasonIdx === 1 ? 1.1 : 1.0;

      let powerSupply = 0, powerDemand = 0;
      let waterSupply = 0, waterDemand = 0;
      let population = 0, commercialJobs = 0, industrialJobs = 0, farmJobs = 0, farmCount = 0;
      let walkers = 0, lodgeCount = 0, wildTiles = 0;
      let waterVolume = 0, waterMass = 0;
      const runoff = this.environmentStats.runoff, runoffTreated = this.environmentStats.treated;
      let civicCount = 0;
      let vacantZones = 0, abandonedCount = 0;
      let busStopCount = 0, subwayCount = 0, parkingCapacity = 0;
      const transitHubs = [];
      const parkingLots = [];

      for (let x = 0; x < N; x++) {
        for (let y = 0; y < N; y++) {
          const cell = this.grid[x][y];
          cell.roadAccess = this._hasAdjacentRoad(x, y) && cell.damage < 0.7;
          const b = cell.building;
          if (cell.terrain === CB.TERRAIN.WATER || cell.flowMonths >= CB.WATER.streamTicks) {
            waterVolume += cell.surface;
            waterMass += cell.waterPollution;
          }
          if (!b) {
            if (cell.terrain === CB.TERRAIN.OLD_FOREST) wildTiles++;
            continue;
          }
          const def = CB.BUILDINGS[b];
          if (def.isZone) {
            if (cell.abandoned) {
              abandonedCount++;
              continue; // Abandoned buildings draw no utilities & provide no pop/jobs
            }
            if (cell.level === 0) {
              vacantZones++;
              continue; // Empty zoned lot
            }
            const zs = CB.ZONE_STATS[b][cell.level];
            powerDemand += zs.power * clim.powerDemandMult * winterPolarBoost * this.getHeatPowerFactor(cell);
            waterDemand += zs.water * clim.waterDemandMult * summerCooling;
            population += zs.pop;
            if (def.jobsAs === 'commercial') commercialJobs += zs.jobs;
            if (def.jobsAs === 'industrial') industrialJobs += zs.jobs;
            // Residents of a mixed-use block mostly walk to work.
            if (def.walkShare) walkers += zs.pop * 0.55 * def.walkShare;
          } else {
            if (def.power > 0) powerSupply += this.getPowerOutput(cell);
            else if (def.power < 0) powerDemand += -def.power * this.getHeatPowerFactor(cell);
            if (def.water > 0) waterSupply += this.getWaterOutput(cell);
            else if (def.water < 0) waterDemand += -def.water;
          }
          if (def.isCivic) civicCount++;
          if (def.isFarm) {
            farmCount++;
            farmJobs += def.farmJobs;
          }
          if (def.isLodge) {
            lodgeCount++;
            commercialJobs += CB.ECONOMY.lodge.jobs;
          }
          if (def.isReserve) wildTiles++;
          if (b === 'bus_stop' && cell.roadAccess) {
            busStopCount++;
            transitHubs.push({ x, y, type: 'bus', radius: def.transitRadius });
          }
          if (b === 'subway') {
            subwayCount++;
            transitHubs.push({ x, y, type: 'subway', radius: def.transitRadius });
          }
          if (def.parkingCap && cell.roadAccess) {
            parkingCapacity += def.parkingCap;
            parkingLots.push({ x, y, radius: def.parkingRadius, cap: def.parkingCap });
          }
        }
      }

      this.waterQuality = Math.round(Math.max(0, 100 - CB.WATER.qualityPerConcentration * waterMass / Math.max(0.1, waterVolume)));
      const runoffPenalty = (100 - this.waterQuality) * 0.35;

      // Cold weather raises heating demand; water supply follows the aquifer.
      const weather = this.getActiveEvent();
      if (weather?.powerDemandMult) powerDemand *= weather.powerDemandMult;
      waterSupply = Math.round(waterSupply);
      this._markLandmarks();

      powerDemand = Math.round(powerDemand);
      waterDemand = Math.round(waterDemand);
      const hasAnyPower = powerSupply > 0;
      const hasAnyWater = waterSupply > 0;
      const powerRatio = powerDemand > 0 ? Math.min(1, powerSupply / powerDemand) : (hasAnyPower ? 1 : 0);
      const waterRatio = waterDemand > 0 ? Math.min(1, waterSupply / waterDemand) : (hasAnyWater ? 1 : 0);

      // 1b. Propagate Power & Water connectivity across roads, utilities, and contiguous buildings
      // Roads carry buried power lines & water mains automatically; adjacent buildings share up to 2 tiles.
      const hasPowerLink = Array.from({ length: N }, () => new Uint8Array(N));
      const hasWaterLink = Array.from({ length: N }, () => new Uint8Array(N));
      const powerSources = [];
      const waterSources = [];

      for (let x = 0; x < N; x++) {
        for (let y = 0; y < N; y++) {
          const b = this.grid[x][y].building;
          const def = b ? CB.BUILDINGS[b] : null;
          if (def && def.power > 0) powerSources.push([x, y]);
          if (def && def.water > 0) waterSources.push([x, y]);
        }
      }

      if (hasAnyPower || hasAnyWater) {
        const pQueue = [];
        const wQueue = [];
        for (let x = 0; x < N; x++) {
          for (let y = 0; y < N; y++) {
            const c = this.grid[x][y];
            if (c.damage >= 0.7) continue;
            const b = c.building;
            const def = b ? CB.BUILDINGS[b] : null;
            const isConductiveSeed = c.roadAccess || (def && (def.isRoad || def.isUtility));
            if (hasAnyPower && (isConductiveSeed || (def && def.power > 0))) {
              hasPowerLink[x][y] = 1;
              pQueue.push([x, y, 0]);
            }
            if (hasAnyWater && (isConductiveSeed || (def && def.water > 0))) {
              hasWaterLink[x][y] = 1;
              wQueue.push([x, y, 0]);
            }
          }
        }
        const spreadUtil = (queue, gridFlag) => {
          const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
          while (queue.length > 0) {
            const [cx, cy, depth] = queue.shift();
            if (depth >= 2) continue;
            for (const [dx, dy] of dirs) {
              const nx = cx + dx, ny = cy + dy;
              if (nx < 0 || ny < 0 || nx >= N || ny >= N || gridFlag[nx][ny]) continue;
              if (this.grid[nx][ny].building && this.grid[nx][ny].damage < 0.7) {
                gridFlag[nx][ny] = 1;
                queue.push([nx, ny, depth + 1]);
              }
            }
          }
        };
        if (hasAnyPower) spreadUtil(pQueue, hasPowerLink);
        if (hasAnyWater) spreadUtil(wQueue, hasWaterLink);
      }

      // Apply realistic partial brownouts / water pressure drops when supply < demand
      // (buildings closest to power plants / water pumps stay served; farthest neighborhoods lose pressure first!)
      const applyCapacityLimit = (linkGrid, sources, ratio) => {
        if (ratio >= 1 || sources.length === 0) return;
        const linkedBuildings = [];
        const linkedEmpty = [];
        for (let x = 0; x < N; x++) {
          for (let y = 0; y < N; y++) {
            if (!linkGrid[x][y]) continue;
            let bestD = Infinity;
            for (const [sx, sy] of sources) {
              const d = Math.hypot(x - sx, y - sy);
              if (d < bestD) bestD = d;
            }
            const c = this.grid[x][y];
            if (c.building && CB.BUILDINGS[c.building].isZone && c.level > 0 && !c.abandoned) {
              linkedBuildings.push({ x, y, d: bestD });
            } else {
              linkedEmpty.push({ x, y, d: bestD });
            }
          }
        }
        for (const list of [linkedBuildings, linkedEmpty]) {
          list.sort((a, b) => a.d - b.d);
          const keepCount = Math.floor(list.length * ratio);
          for (let i = keepCount; i < list.length; i++) {
            linkGrid[list[i].x][list[i].y] = 0;
          }
        }
      };
      applyCapacityLimit(hasPowerLink, powerSources, powerRatio);
      applyCapacityLimit(hasWaterLink, waterSources, waterRatio);

      // 2. Base Pollution & Greenery emitters (one shared catalog: _tileSources)
      const rawPol = Array.from({ length: N }, () => new Float32Array(N));
      const rawGreen = Array.from({ length: N }, () => new Float32Array(N));
      const rawLV = Array.from({ length: N }, () => new Float32Array(N));

      for (let x = 0; x < N; x++) {
        for (let y = 0; y < N; y++) {
          const cell = this.grid[x][y];
          cell.powered = Boolean(hasPowerLink[x][y]);
          cell.watered = Boolean(hasWaterLink[x][y]);
          for (const source of this._tileSources(cell)) {
            rawPol[x][y] += source.pol;
            rawGreen[x][y] += source.green;
            rawLV[x][y] += source.lv;
          }
        }
      }

      // 3. Spatial Diffusion (3-tile kernel for greenery, pollution, land value & construction disruption)
      const F = CB.FIELDS;
      const polScale = this._pollutionScale();
      for (let x = 0; x < N; x++) {
        for (let y = 0; y < N; y++) {
          let polSum = 0;
          let greenSum = 0;
          let lvBonus = 0;
          let nearbyBlight = 0;
          let disruptSum = 0;
          const r = F.radius;
          for (let dx = -r; dx <= r; dx++) {
            for (let dy = -r; dy <= r; dy++) {
              const nx = x + dx, ny = y + dy;
              if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
              const dist = Math.hypot(dx, dy);
              if (dist > r) continue;
              const w = F.weight(dist);
              polSum += rawPol[nx][ny] * w;
              greenSum += rawGreen[nx][ny] * w;
              lvBonus += rawLV[nx][ny] * w * F.amenitySpread;
              if (dist > 0 && this.grid[nx][ny].blight > 0) {
                nearbyBlight += this.grid[nx][ny].blight * w * F.amenitySpread;
              }
              if (dist <= 2 && this.grid[nx][ny].constructionTimer > 0) {
                disruptSum += this.grid[nx][ny].constructionTimer * (1 / (1 + dist * 0.8));
              }
            }
          }

          const cell = this.grid[x][y];
          // Transit coverage from nearby Bus Stops & Subway Stations
          let tScore = 0;
          for (let h = 0; h < transitHubs.length; h++) {
            const hub = transitHubs[h];
            const d = Math.hypot(x - hub.x, y - hub.y);
            if (d <= hub.radius) {
              const strength = hub.type === 'subway' ? (subwayCount >= 2 ? 9.0 : 2.2) : 4.2;
              tScore += strength * (1 - d / (hub.radius + 1));
            }
          }
          cell.transitAccess = Math.min(10, Number(tScore.toFixed(1)));

          cell.pollution = Math.max(0, polSum * F.scale * polScale);
          cell.greenery = Math.max(0, greenSum * F.scale);
          cell.disruption = Math.min(10, Number(disruptSum.toFixed(1)));
          cell.amenity = lvBonus;
          cell.blightPenalty = Math.min(CB.ABANDONMENT.maxPenalty, (cell.blight || 0) + nearbyBlight);
          cell.landValue = this._landValueTerms(cell, civicCount).value;
        }
      }

      // 4. Habitat Connectivity & Biodiversity Calculation (BFS Connected Components)
      const reserveCoreTiles = this._markReserveBlocks();
      const isHabitat = (c) => {
        if (c.building === 'road' || (c.building && !CB.BUILDINGS[c.building].isEcoCorridor && c.terrain !== CB.TERRAIN.WATER)) return false;
        if (c.flowMonths >= CB.WATER.streamTicks) return true;
        if (c.terrain === CB.TERRAIN.WATER) return true;
        if (!c.building && c.terrain === CB.TERRAIN.OLD_FOREST) return true;
        if (c.building && CB.BUILDINGS[c.building].isEcoCorridor) return true;
        return false;
      };
      const getHabitatKind = (c) => {
        if (c.flowMonths >= CB.WATER.streamTicks) return 'stream';
        if (c.terrain === CB.TERRAIN.WATER) return 'water';
        if (!c.building && c.terrain === CB.TERRAIN.OLD_FOREST) return 'old_forest';
        if (c.building) return CB.BUILDINGS[c.building].habitatType || 'corridor';
        return null;
      };

      const visited = Array.from({ length: N }, () => new Uint8Array(N));
      const corridors = [];

      for (let x = 0; x < N; x++) {
        for (let y = 0; y < N; y++) {
          // A visited tile already has its corridor id from the search below; keep it.
          if (visited[x][y]) continue;
          this.grid[x][y].corridorId = -1;
          if (!isHabitat(this.grid[x][y])) continue;

          const cid = corridors.length;
          const queue = [[x, y]];
          visited[x][y] = 1;
          const tiles = [];
          const kinds = new Set();

          while (queue.length > 0) {
            const [cx, cy] = queue.shift();
            const c = this.grid[cx][cy];
            c.corridorId = cid;
            tiles.push(c);
            const k = getHabitatKind(c);
            if (k) kinds.add(k);

            const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
            for (const [dx, dy] of dirs) {
              const nx = cx + dx, ny = cy + dy;
              if (nx >= 0 && ny >= 0 && nx < N && ny < N && !visited[nx][ny] && isHabitat(this.grid[nx][ny])) {
                visited[nx][ny] = 1;
                queue.push([nx, ny]);
              }
            }
          }
          corridors.push({ id: cid, size: tiles.length, diversity: kinds.size, kinds: Array.from(kinds), tiles });
        }
      }
      this.corridorMeta = corridors.map((c) => {
        const sizeFactor = Math.min(0.65, Math.log2(1 + c.size) * 0.14);
        const divFactor = Math.max(0, (c.diversity - 1) * 0.16);
        const mult = (1.0 + sizeFactor + divFactor) * (this.policies.wildlifeProtection ? 1.2 : 1.0);
        return {
          id: c.id,
          size: c.size,
          diversity: c.diversity,
          kinds: c.kinds,
          multiplier: mult,
          bonusPct: Math.round((mult - 1) * 100),
        };
      });

      // Assign per-tile biodiversity using base habitat + corridor size + biome synergy - pollution
      let totalBio = 0;
      let totalPollution = 0;
      let greenTileCount = 0;
      let meadowScore = 0, forestScore = 0, waterHealthSum = 0, waterCount = 0;
      let largestCorridor = 0;

      for (const cor of corridors) {
        if (cor.size > largestCorridor) largestCorridor = cor.size;
      }

      for (let x = 0; x < N; x++) {
        for (let y = 0; y < N; y++) {
          const cell = this.grid[x][y];
          totalPollution += cell.pollution;

          if (!cell.building && cell.terrain === CB.TERRAIN.OLD_FOREST) {
            greenTileCount++;
            forestScore += 1.3;
          } else if (cell.terrain === CB.TERRAIN.WATER) {
            waterCount++;
            waterHealthSum += this.getLocalWaterQuality(cell);
          } else if (cell.building) {
            const def = CB.BUILDINGS[cell.building];
            if (def.isReserve) {
              // Protected old forest counts a little more than unprotected; other ground
              // grows wild as rough grass and scrub.
              if (cell.terrain === CB.TERRAIN.OLD_FOREST) {
                greenTileCount++;
                forestScore += 1.5;
              } else {
                greenTileCount += 0.5;
                meadowScore += 0.05;
                forestScore += 0.2;
              }
            } else if (cell.building === 'forest') {
              forestScore += 1.0 * (cell.maturity / 2);
              greenTileCount++;
            } else if (cell.building === 'meadow') {
              meadowScore += 1.4;
              greenTileCount++;
            } else if (cell.building === 'allotment') {
              meadowScore += 1.8;
              greenTileCount += 0.6;
            } else if (cell.building === 'botanical') {
              meadowScore += 2.2;
              forestScore += 0.8;
              greenTileCount++;
            } else if (cell.building === 'park') {
              meadowScore += 0.7;
              forestScore += 0.5;
              greenTileCount++;
            } else if (cell.building === 'wetland') {
              waterHealthSum += 110;
              waterCount++;
              greenTileCount++;
            } else if (cell.building === 'avenue') {
              greenTileCount += 0.45;
              forestScore += 0.25;
            } else if (def.isZone && cell.level === 3) {
              greenTileCount += 0.4;
            }
          }

          cell.biodiversity = this._biodiversityTerms(cell).value;
          totalBio += cell.biodiversity;
        }
      }

      this._deriveEnvironment();
      const tourismJobs = this.grid.flat().reduce((sum, c) => sum +
        (CB.BUILDINGS[c.building]?.isLodge ? c.lodgeOccupancy * CB.ECONOMY.lodge.jobs : 0), 0);
      commercialJobs = Math.round(commercialJobs - lodgeCount * CB.ECONOMY.lodge.jobs + tourismJobs);

      // 5. Compute Ecology Sub-Indices (0-100). Every term is a share or an average, so a large
      // well-kept city scores like a small well-kept town. The same terms feed the "why" lists.
      const totalTiles = N * N;
      let urbanPolSum = 0, urbanTileCount = 0, developedTileCount = 0, openLand = 0, landTiles = 0;
      let plantedNatureCount = 0, coalCount = 0, parkingCount = 0;
      for (let x = 0; x < N; x++) {
        for (let y = 0; y < N; y++) {
          const c = this.grid[x][y];
          if (c.terrain !== CB.TERRAIN.WATER) landTiles++;
          // A reserve is open land, not part of the town.
          if (c.building && !CB.BUILDINGS[c.building].isReserve) {
            urbanPolSum += c.pollution;
            urbanTileCount++;
            if (!CB.BUILDINGS[c.building].isNature) developedTileCount++;
            if (CB.BUILDINGS[c.building].isNature || c.building === 'avenue') plantedNatureCount++;
            if (c.building === 'coal') coalCount++;
            if (c.building === 'parking') parkingCount++;
          } else if (c.terrain !== CB.TERRAIN.WATER) {
            openLand++;
          }
        }
      }
      const avgPollution = urbanTileCount > 0 ? urbanPolSum / urbanTileCount : totalPollution / totalTiles;
      const canopyPercent = Math.min(100, Math.round((greenTileCount / (totalTiles * 0.42)) * 100));

      // 6. Compute Mobility (Public Transit vs Car Dependency & Parking) BEFORE final ecology so car smog counts!
      const jobs = commercialJobs + industrialJobs + farmJobs;
      // Lodge guests drive like commuters; residents of mixed-use blocks walk.
      const L = CB.ECONOMY.lodge;
      const lodgeGuests = Math.round(this.grid.flat().reduce((s, c) => s + (CB.BUILDINGS[c.building]?.isLodge ? c.visitors : 0), 0));
      const commuters = Math.max(0, Math.round(population * 0.55 + jobs * 0.45 + lodgeGuests - walkers));
      const metroPerStation = subwayCount >= 2 ? CB.BUILDINGS.subway.transitCap : 30;

      // Where the travelers are: each occupied tile sends its share of the commuters.
      let occupiedTransitSum = 0, occupiedCount = 0, travelSum = 0;
      const travelTiles = [];
      for (let x = 0; x < N; x++) {
        for (let y = 0; y < N; y++) {
          const c = this.grid[x][y];
          c.parkingShort = 0;
          const def = c.building ? CB.BUILDINGS[c.building] : null;
          let people = 0;
          if (def && def.isZone && c.level > 0 && !c.abandoned) {
            occupiedCount++;
            occupiedTransitSum += Math.min(1, c.transitAccess / 5.5);
            const zs = CB.ZONE_STATS[c.building][c.level];
            people = zs.pop * 0.55 * (1 - (def.walkShare || 0)) + zs.jobs * 0.45;
          } else if (def && def.isLodge) {
            people = L.guests;
          }
          if (people > 0) {
            travelTiles.push({ cell: c, x, y, people });
            travelSum += people;
          }
        }
      }
      // Transit and parking serve only the travelers within their reach, nearest first.
      const serve = (sources, needOf) => {
        const need = new Map(travelTiles.map((t) => [t, needOf(t)]));
        let served = 0;
        for (const source of [...sources].sort((a, b) => a.radius - b.radius)) {
          let left = source.cap;
          const inReach = travelTiles
            .map((t) => ({ t, d: Math.hypot(t.x - source.x, t.y - source.y) }))
            .filter((entry) => entry.d <= source.radius && need.get(entry.t) > 0)
            .sort((a, b) => a.d - b.d);
          for (const { t } of inReach) {
            if (left <= 0) break;
            const take = Math.min(left, need.get(t));
            need.set(t, need.get(t) - take);
            left -= take;
            served += take;
          }
        }
        return { served, need };
      };
      const perTraveler = travelSum > 0 ? commuters / travelSum : 0;
      const transitServed = serve(
        transitHubs.map((hub) => ({ ...hub, cap: hub.type === 'subway' ? metroPerStation : CB.BUILDINGS.bus_stop.transitCap })),
        (t) => t.people * perTraveler,
      ).served;
      const coverageFrac = occupiedCount > 0 ? occupiedTransitSum / occupiedCount : 0;
      const capFrac = commuters > 0 ? Math.min(1, transitServed / commuters) : 0;
      const transitShare = commuters > 0
        ? Math.min(92, Math.round((capFrac * 0.65 + coverageFrac * 0.35) * 92))
        : 0;

      const carCommuters = Math.round(commuters * (1 - transitShare / 100));
      const parkingDemand = Math.max(0, Math.round(carCommuters * 0.65) - 45);
      // Congestion follows the share of all commuters who drive and find no space, so one missing
      // space costs almost nothing and transit riders never count as stuck in traffic.
      // Each tile's drivers look for a space within reach of a lot or garage. `parkingSupply`
      // counts the spaces that drivers can use; `parkingCapacity` counts all spaces built.
      const parking = serve(parkingLots, (t) => (travelSum > 0 ? (t.people / travelSum) * parkingDemand : 0));
      const parkingSupply = Math.round(parking.served);
      for (const [t, unmet] of parking.need) t.cell.parkingShort = Math.round(unmet);
      const parkingShortage = Math.max(0, parkingDemand - parkingSupply);
      const congestionPenalty = commuters > 0 ? Math.min(1, parkingShortage / (commuters * 0.65)) * 36 : 0;

      // Urban smog: the share of commuters who drive, the share of power that burns coal, and the
      // share of the town paved as surface parking (worse in hot climates).
      const carSmog = commuters > 0 ? 14 * (carCommuters / commuters) * Math.min(1, commuters / 150) : 0;
      const coalSmog = powerSupply > 0 ? 12 * Math.min(1, (coalCount * CB.BUILDINGS.coal.power) / powerSupply) : 0;
      const asphaltSmog = urbanTileCount > 0
        ? Math.min(10, parkingCount * 1.6, (parkingCount / urbanTileCount) * 100) * clim.heatIslandPenalty
        : 0;
      const smog = carSmog + coalSmog + asphaltSmog;
      // Wellbeing uses pollution where people live. Valley-wide ecology uses
      // the pollution field over the whole map and the developed land share,
      // so one starter power plant does not pollute every untouched habitat.
      const valleyPollution = totalPollution / totalTiles;
      const developedShare = Math.min(1, developedTileCount / Math.max(1, landTiles));
      const valleySmog = smog * developedShare;
      // Planted nature as a share of everything built. It starts at one half on an empty map and
      // moves smoothly from the first tile onward.
      const urbanGreenRatio = Math.min(1, (plantedNatureCount + 4) / (urbanTileCount * 0.25 + 8));
      const openShare = landTiles > 0 ? openLand / landTiles : 0;
      const flowerShare = Math.min(1, meadowScore / (urbanTileCount * 0.12 + 6));
      const forestShare = Math.min(1, forestScore / (totalTiles * 0.15));
      const pct = (v) => `${Math.round(v * 100)}%`;

      const score = (parts) => {
        const kept = parts.filter(([, value]) => Math.abs(value) >= 0.05);
        const value = Math.max(0, Math.min(100, Math.round(kept.reduce((sum, [, v]) => sum + v, 0))));
        return { value, parts: kept.map(([label, v]) => ({ label, value: v })) };
      };

      const pollinatorScore = score([
        ['Base', 18],
        [`Open land left unbuilt (${pct(openShare)})`, 25 * openShare],
        ['Meadows, parks & gardens vs. town size', 50 * flowerShare],
        [`Canopy cover (${canopyPercent}%)`, canopyPercent * 0.25],
        [`Air pollution across the valley (avg ${valleyPollution.toFixed(2)})`, -valleyPollution * 4.5],
        [`Cars, coal & asphalt (${pct(developedShare)} developed)`, -valleySmog * 0.8],
      ]);
      const songbirdScore = score([
        ['Base', 12],
        ['Forest cover on the map', 40 * forestShare],
        [`Planted nature vs. everything built (${pct(urbanGreenRatio)} of goal)`, urbanGreenRatio * 30],
        [`Canopy cover (${canopyPercent}%)`, canopyPercent * 0.22],
        [`Air pollution across the valley (avg ${valleyPollution.toFixed(2)})`, -valleyPollution * 4.5],
        [`Cars, coal & asphalt (${pct(developedShare)} developed)`, -valleySmog * 0.8],
      ]);
      const aquaticScore = score([
        ['Clean river & wetland water', waterCount > 0 ? waterHealthSum / waterCount : 60],
        [`Carried water pollution (water quality ${this.waterQuality}%)`, -runoffPenalty],
        ['Coal emissions across the valley', -coalSmog * developedShare * 0.8],
        ['Parking runoff across the valley', -asphaltSmog * developedShare],
        [`Air pollution across the valley (avg ${valleyPollution.toFixed(2)})`, -valleyPollution * 2],
      ]);
      const pollinators = pollinatorScore.value, songbirds = songbirdScore.value, aquatic = aquaticScore.value;
      const corridorScore = Math.max(
        0,
        Math.min(100, Math.round(Math.min(100, largestCorridor * 1.4 + (totalBio / totalTiles) * 12 + urbanGreenRatio * 22)))
      );
      const reserveShare = landTiles > 0 ? Math.min(1, reserveCoreTiles / (landTiles * CB.RESERVE.fullShare)) : 0;
      const wildlifeScore = score([
        [`Habitat network (largest corridor ${largestCorridor} tiles)`, corridorScore * 0.52],
        [`Wildlife reserves (${reserveCoreTiles} tiles in blocks of ${CB.RESERVE.coreSize}+)`, reserveShare * CB.RESERVE.wildlifeBonusMax],
        ['Songbirds', songbirds * 0.26],
        ['Aquatic life', aquatic * 0.22],
        [`Air pollution across the valley (avg ${valleyPollution.toFixed(2)})`, -valleyPollution * 2.5],
        [`Cars, coal & asphalt (${pct(developedShare)} developed)`, -valleySmog * 0.5],
      ]);
      const wildlife = wildlifeScore.value;

      this.ecology = { pollinators, songbirds, aquatic, wildlife };

      const organicScore = score([
        ['Pollinators (25%)', pollinators * 0.25],
        ['Songbirds (26%)', songbirds * 0.26],
        ['Aquatic (22%)', aquatic * 0.22],
        ['Wildlife (27%)', wildlife * 0.27],
      ]);
      const organic = organicScore.value;

      // Citizens thriving (only active occupied buildings count!)
      const taxOver = (id) => Math.max(0, this.taxes[id] - CB.TAX_RULES.find((t) => t.id === id).defaultRate);
      let resTiles = 0, resHappySum = 0;
      let bizTiles = 0, bizVitalitySum = 0;
      const res = { utilities: 0, greenery: 0, pollution: 0, disruption: 0 };
      const biz = { utilities: 0, landValue: 0, civic: 0, disruption: 0, taxes: 0 };
      for (let x = 0; x < N; x++) {
        for (let y = 0; y < N; y++) {
          const cell = this.grid[x][y];
          const zoneClass = CB.BUILDINGS[cell.building]?.zoneClass;
          if (zoneClass === 'residential' && cell.level > 0 && !cell.abandoned) {
            resTiles++;
            const utilities = (cell.powered ? 12 : -20) + (cell.watered ? 12 : -20) + (cell.roadAccess ? 6 : -15);
            const greenery = Math.min(20, cell.greenery * 3.5);
            const pollution = -cell.pollution * 5.5;
            const disruption = -cell.disruption * 3.2; // Construction noise & dust bothers residents
            res.utilities += utilities;
            res.greenery += greenery;
            res.pollution += pollution;
            res.disruption += disruption;
            const thermalComfort = (1 - this.getHeatPowerFactor(cell)) * 20;
            res.thermal = (res.thermal || 0) + thermalComfort;
            const h = 45 + utilities + greenery + pollution + disruption + thermalComfort +
              Math.min(10, civicCount * 4) - taxOver('residential') * 3.2;
            resHappySum += Math.max(0, Math.min(100, h));
          } else if (zoneClass && cell.level > 0 && !cell.abandoned) {
            bizTiles++;
            const utilities = (cell.powered ? 14 : -22) + (cell.watered ? 12 : -18) + (cell.roadAccess ? 10 : -22);
            let v = 30 + utilities;
            biz.utilities += utilities;
            if (zoneClass === 'commercial') {
              // Commercial loves greenery, land value, and customers — hates blocked streets/disruption!
              const landValue = Math.min(24, cell.landValue * 0.3);
              const disruption = -cell.disruption * 3.8;
              const taxes = -taxOver('commercial') * 3.5;
              biz.landValue += landValue;
              biz.disruption += disruption;
              biz.taxes += taxes;
              v += landValue + disruption + taxes;
            } else {
              const civic = Math.min(10, civicCount * 3);
              const disruption = -cell.disruption * 1.5;
              const taxes = -taxOver('industrial') * 3.5;
              biz.civic += civic;
              biz.disruption += disruption;
              biz.taxes += taxes;
              v += civic + disruption + taxes;
            }
            bizVitalitySum += Math.max(0, Math.min(100, v));
          }
        }
      }

      const employmentRatio = population > 0 ? Math.min(1.2, jobs / Math.max(1, population * 0.72)) : 0.8;
      const empScore = employmentRatio >= 0.85 ? 10 : (employmentRatio - 0.85) * 35;
      const ecoHalo = (organic - 50) * 0.28; // Symbiotic feedback: thriving nature boosts citizens & companies!
      const customerRatio = jobs > 0 ? Math.min(1.2, (population * 0.85) / Math.max(1, jobs)) : 0.75;
      const custScore = customerRatio >= 0.75 ? 10 : (customerRatio - 0.75) * 35;
      const natureLabel = `Nature at ${organic}% (50% is neutral)`;
      // Over-tourism: guests beyond a small share of the residents crowd the town.
      const guestShare = lodgeGuests / Math.max(100, population);
      const tourismEmployed = Math.min(population * 0.55, tourismJobs);
      const crowdingPenalty = Math.min(L.crowdingMaxPenalty, Math.max(0, guestShare - L.crowdingFreeShare) * L.crowdingPerShare) *
        (1 - tourismEmployed / Math.max(1, population));

      let citizenScore, companyScore;
      if (resTiles > 0) {
        const avg = (v) => v / resTiles;
        const local = [
          ['Base', 45],
          ['Power, water & road at home', avg(res.utilities)],
          ['Greenery near homes', avg(res.greenery)],
          ['Smog near homes', avg(res.pollution)],
          ['Construction noise', avg(res.disruption)],
          ['Local temperature & wind shelter', avg(res.thermal || 0)],
          ['Town Hall & Library', Math.min(10, civicCount * 4)],
          [`Home tax ${this.taxes.residential}%`, -taxOver('residential') * 3.2],
        ];
        citizenScore = score([
          ...local,
          // Each home is scored between 0 and 100 before the average; this line is what that cut off.
          ['Homes at the 0 or 100 limit', avg(resHappySum) - local.reduce((sum, [, v]) => sum + v, 0)],
          [empScore >= 0 ? 'Enough jobs for residents' : 'Too few jobs for residents', empScore],
          [natureLabel, ecoHalo * 0.7],
          ['Traffic jams (too little parking)', -congestionPenalty * 0.65],
          [`Tourist crowds (${lodgeGuests} guests, ${population} residents)`, -crowdingPenalty],
          [`Public transit (${transitShare}% ride)`, transitShare * 0.08],
        ]);
      } else {
        citizenScore = score([['Base (no homes yet)', 52], [natureLabel, ecoHalo]]);
      }
      if (bizTiles > 0) {
        const avg = (v) => v / bizTiles;
        const local = [
          ['Base', 30],
          ['Power, water & road at work', avg(biz.utilities)],
          ['Land value around shops', avg(biz.landValue)],
          ['Town Hall & Library (industry)', avg(biz.civic)],
          ['Construction nearby', avg(biz.disruption)],
          ['Business taxes', avg(biz.taxes)],
        ];
        companyScore = score([
          ...local,
          ['Businesses at the 0 or 100 limit', avg(bizVitalitySum) - local.reduce((sum, [, v]) => sum + v, 0)],
          [custScore >= 0 ? 'Enough customers & workers' : 'Too few residents per job', custScore],
          [natureLabel, ecoHalo * 0.55],
          ['Traffic jams (too little parking)', -congestionPenalty],
          [`Public transit (${transitShare}% ride)`, transitShare * 0.1],
        ]);
      } else {
        companyScore = score([['Base (no businesses yet)', 50], [natureLabel, ecoHalo * 0.4]]);
      }
      const citizens = citizenScore.value, companies = companyScore.value;

      this.metrics = { citizens, companies, organic };
      // The "why" lists shown beside each score. They are the terms the scores were summed from.
      this.breakdown = {
        citizens: citizenScore.parts,
        companies: companyScore.parts,
        organic: organicScore.parts,
        pollinators: pollinatorScore.parts,
        songbirds: songbirdScore.parts,
        aquatic: aquaticScore.parts,
        wildlife: wildlifeScore.parts,
      };

      // 7. Budget Estimate
      const roundedAvgPollution = Number(avgPollution.toFixed(2));
      const budget = this._calculateBudget({
        parkingDemand,
        parkingSupply,
        avgPollution: roundedAvgPollution,
      });

      this.stats = {
        population,
        jobs,
        commercialJobs,
        industrialJobs,
        powerSupply,
        powerDemand,
        waterSupply,
        waterDemand,
        ...budget,
        avgPollution: roundedAvgPollution,
        canopyPercent,
        corridorScore,
        largestCorridor,
        civicCount,
        farmCount,
        waterQuality: this.waterQuality,
        farmRunoff: runoff,
        runoffTreated,
        seasonLow: this.getSeasonLow(),
        loan: this.loan,
        loanLimit: CB.LOAN.baseLimit + Math.round(population * CB.LOAN.limitPerResident),
        landmarkCount: this.landmarks.length,
        lodgeCount,
        lodgeGuests,
        tourismEmployed,
        floodedTiles: this.environmentStats.flooded,
        fireTiles: this.environmentStats.fires,
        floodRepairCost: this.environmentStats.repairs,
        wildTiles,
        vacantZones,
        abandonedCount,
        busStopCount,
        subwayCount,
        transitShare,
        parkingSupply,
        parkingCapacity,
        parkingDemand,
        carCommuters,
        // 0..1: share of the full traffic-jam penalty. The renderer slows the cars with it.
        congestion: congestionPenalty / 36,
      };

      // 8. RCI Demand (ratio-normalized so large cities never oscillate wildly!)
      const empTarget = Math.max(40, population * 0.72);
      const empDiff = Math.max(-1.2, Math.min(1.2, (jobs - population * 0.72) / empTarget));
      const cTarget = Math.max(30, population * 0.45);
      const cDiff = Math.max(-1.2, Math.min(1.2, (population * 0.45 - commercialJobs) / cTarget));
      const iTarget = Math.max(30, population * 0.40);
      const iDiff = Math.max(-1.2, Math.min(1.2, (population * 0.40 - industrialJobs) / iTarget));

      const rDemand = Math.max(
        -100,
        Math.min(100, Math.round(42 + empDiff * 48 + (citizens - 50) * 0.7 - (this.taxes.residential - 8) * 9))
      );
      const cDemand = Math.max(
        -100,
        Math.min(100, Math.round(32 + cDiff * 48 + (organic - 45) * 0.45 - (this.taxes.commercial - 8) * 9))
      );
      const iDemand = Math.max(
        -100,
        Math.min(100, Math.round(36 + iDiff * 48 - (this.taxes.industrial - 9) * 8))
      );
      this.demand = { r: rDemand, c: cDemand, i: iDemand };

      this._refreshZoneStatusNotes();
      this._updateAdvisorTip();
    }

    // Raw greenery, pollution and land-value amenity that one tile emits, by source.
    // recomputeFields sums these and explainTile lists them, so the map and the "why" lists agree.
    _tileSources(cell) {
      const sources = [];
      const T = CB.TERRAIN;
      if (cell.terrain === T.OLD_FOREST && (!cell.building || cell.building === 'reserve')) {
        sources.push(cell.landmark
          ? { label: 'Landmark grove', green: 7.5, pol: -4.0, lv: 10 + CB.LANDMARK.landValue }
          : { label: 'Old-growth forest', green: 7.5, pol: -4.0, lv: 10 });
      } else if (cell.terrain === T.FERTILE) {
        sources.push({ label: 'Fertile riverbank', green: 1.4, pol: 0, lv: 0 });
      } else if (cell.terrain === T.WATER) {
        sources.push({ label: 'River', green: 1.0, pol: 0, lv: 14 });
      }
      const resilience = (0.2 + 0.8 * cell.vegetation) * (1 - cell.reserveWear * 0.8) * (1 - cell.damage);
      const recoverSources = () => sources.map(source => ({ ...source,
        green: source.green * resilience,
        pol: source.pol < 0 ? source.pol * resilience : source.pol,
        lv: source.lv * resilience }));
      if (!cell.building) return recoverSources();
      const def = CB.BUILDINGS[cell.building];
      if (def.isZone) {
        const label = CB.TAX_RULES.find((t) => t.id === cell.building)?.label || def.name;
        if (!cell.abandoned && cell.level > 0) {
          const zs = CB.ZONE_STATS[cell.building][cell.level];
          const clean = cell.building === 'industrial' && this.policies.cleanIndustryGrant ? 0.65 : 1.0;
          const roofs = cell.level >= 2 && this.policies.greenRoofs ? 0.9 : 0;
          sources.push({ label, green: zs.greenery + roofs, pol: zs.pollution * clean, lv: 0 });
        } else if (cell.abandoned && cell.vegetation > 0) {
          sources.push({ label: 'Regrowing abandoned lot', green: cell.vegetation * 2.5, pol: -cell.vegetation * 0.4, lv: 0 });
        }
      } else {
        let green = def.greenery || 0;
        if (cell.building === 'forest') green *= this._forestMaturityFactor(cell);
        sources.push({ label: def.name, green, pol: def.pollution || 0, lv: def.landValueBoost || 0 });
      }
      return def.isNature ? recoverSources() : sources;
    }

    _forestMaturityFactor(cell) {
      return cell.maturity === 3 ? 1.25 : cell.maturity === 2 ? 1.0 : 0.7;
    }

    _pollutionScale() {
      return this.policies.wildlifeProtection ? 0.85 : 1.0;
    }

    // Land value of one tile as a list of terms. The tile's value is their sum, kept within limits.
    _landValueTerms(cell, civicCount = this.stats.civicCount) {
      const R = CB.LAND_VALUE;
      const terms = [
        { id: 'base', value: R.base },
        { id: 'view', value: Math.max(0, cell.elevation - 1) * R.viewPerElevation },
        { id: 'amenity', value: cell.amenity },
        { id: 'blight', value: -(cell.blightPenalty || 0) },
        { id: 'greenery', value: cell.greenery * R.greenery },
        { id: 'transit', value: cell.transitAccess * R.transit },
        { id: 'pollution', value: -cell.pollution * R.pollution },
        { id: 'disruption', value: -cell.disruption * R.disruption },
        { id: 'civic', value: Math.min(R.civicMax, civicCount * R.civicEach) },
      ];
      const sum = terms.reduce((total, term) => total + term.value, 0);
      return { terms, value: Math.max(R.min, Math.min(R.max, sum)) };
    }

    // Biodiversity of one tile: a habitat base value times three multipliers.
    _biodiversityTerms(cell) {
      let habitat = 'No habitat', base = 0;
      if (!cell.building && cell.terrain === CB.TERRAIN.OLD_FOREST) {
        habitat = 'Old-growth forest'; base = 8.5;
      } else if (cell.terrain === CB.TERRAIN.WATER ||
        (cell.flowMonths >= CB.WATER.streamTicks && (!cell.building || CB.BUILDINGS[cell.building]?.isEcoCorridor))) {
        const quality = Math.round(this.getLocalWaterQuality(cell));
        habitat = `${cell.terrain === CB.TERRAIN.WATER ? 'River' : 'Stream'} (water quality ${quality}%)`; base = 3.5 * (quality / 100);
      } else if (cell.building === 'reserve') {
        const ground = { old_forest: 'old-growth forest', fertile: 'riverbank', grass: 'grassland', rock: 'rocky ground' };
        base = CB.RESERVE.base[cell.terrain] * (cell.reserveCore ? CB.RESERVE.coreMult : 1);
        habitat = `Reserve on ${ground[cell.terrain]}` +
          (cell.reserveCore ? ` (core block ×${CB.RESERVE.coreMult})` : ` (block under ${CB.RESERVE.coreSize} tiles)`);
      } else if (cell.building) {
        const def = CB.BUILDINGS[cell.building];
        base = def.biodiversity || 0;
        if (base > 0) habitat = def.name;
        if (cell.building === 'forest') {
          base *= this._forestMaturityFactor(cell);
          habitat = `${def.name} (stage ${cell.maturity}/3)`;
        } else if (cell.building === 'wetland' && this._hasAdjacentTerrain(cell.x, cell.y, CB.TERRAIN.WATER, 2)) {
          base += 3.0;
          habitat = `${def.name} near water (+3)`;
        } else if (def.isZone && cell.level === 3) {
          base = 2.0;
          habitat = 'Level 3 green roofs';
        }
      } else if (cell.terrain === CB.TERRAIN.FERTILE) {
        habitat = 'Fertile riverbank'; base = 1.2;
      }
      const corridor = cell.corridorId >= 0 && this.corridorMeta ? this.corridorMeta[cell.corridorId] : null;
      const corridorMult = corridor ? corridor.multiplier : 1;
      const pollutionMult = Math.max(0.15, 1.0 - cell.pollution * 0.09);
      const disruptionMult = Math.max(0.55, 1.0 - cell.disruption * 0.05);
      const recoveryMult = (1 - cell.reserveWear * 0.85) * (1 - cell.damage) *
        (0.2 + 0.8 * cell.vegetation);
      return {
        habitat, base, corridor, corridorMult, pollutionMult, disruptionMult, recoveryMult,
        value: Math.max(0, base * corridorMult * pollutionMult * disruptionMult * recoveryMult),
      };
    }

    // Why a tile has its greenery, pollution, land value and biodiversity.
    // Each list is { label, value } rows that add up to the tile's value (biodiversity multiplies).
    explainTile(cell) {
      const F = CB.FIELDS, N = this.size;
      const bySource = new Map();
      let nearbyBlight = 0;
      let nearbyBlightCount = 0;
      for (let dx = -F.radius; dx <= F.radius; dx++) {
        for (let dy = -F.radius; dy <= F.radius; dy++) {
          const nx = cell.x + dx, ny = cell.y + dy;
          if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
          const dist = Math.hypot(dx, dy);
          if (dist > F.radius) continue;
          const w = F.weight(dist);
          const other = this.grid[nx][ny];
          if (dist > 0 && other.blight > 0) {
            nearbyBlight += other.blight * w * F.amenitySpread;
            nearbyBlightCount++;
          }
          for (const source of this._tileSources(other)) {
            const entry = bySource.get(source.label) || { label: source.label, count: 0, green: 0, pol: 0, lv: 0 };
            entry.count++;
            entry.green += source.green * w * F.scale;
            entry.pol += source.pol * w * F.scale * this._pollutionScale();
            entry.lv += source.lv * w * F.amenitySpread;
            bySource.set(source.label, entry);
          }
        }
      }
      const rows = (field, total) => {
        const list = [...bySource.values()]
          .filter((entry) => Math.abs(entry[field]) >= 0.05)
          .map((entry) => ({ label: `${entry.label} × ${entry.count}`, value: entry[field] }))
          .sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
        const sum = list.reduce((acc, row) => acc + row.value, 0);
        // Absorbers can outweigh emitters; the tile value itself never goes below zero.
        if (total !== undefined && total - sum >= 0.05) list.push({ label: 'Cannot go below zero', value: total - sum });
        return list;
      };

      const R = CB.LAND_VALUE;
      const lv = this._landValueTerms(cell);
      const term = (id) => lv.terms.find((t) => t.id === id).value;
      const ownBlight = cell.blight || 0;
      const rawBlight = ownBlight + nearbyBlight;
      const cappedBlight = Math.min(CB.ABANDONMENT.maxPenalty, rawBlight);
      const blightRows = [];
      if (ownBlight >= 0.05) {
        blightRows.push({
          label: cell.abandoned ? `Abandoned lot (${cell.abandonedMonths} mo)` : 'Recovering from abandonment',
          value: -ownBlight,
        });
      }
      if (nearbyBlight >= 0.05) {
        blightRows.push({ label: `Near abandoned lots × ${nearbyBlightCount}`, value: -nearbyBlight });
      }
      if (rawBlight - cappedBlight >= 0.05) {
        blightRows.push({ label: `Abandonment cap (−${CB.ABANDONMENT.maxPenalty} max)`, value: rawBlight - cappedBlight });
      }
      const landValue = [
        { label: 'Base value of any land', value: term('base') },
        { label: `Hill view (elevation ${cell.elevation})`, value: term('view') },
        ...rows('lv').map((row) => ({ label: `Near ${row.label}`, value: row.value })),
        ...blightRows,
        { label: `Greenery ${cell.greenery.toFixed(1)} × ${R.greenery}`, value: term('greenery') },
        { label: `Transit access ${cell.transitAccess.toFixed(1)} × ${R.transit}`, value: term('transit') },
        { label: `Pollution ${cell.pollution.toFixed(1)} × ${R.pollution}`, value: term('pollution') },
        { label: `Construction disruption ${cell.disruption.toFixed(1)} × ${R.disruption}`, value: term('disruption') },
        { label: `Town Halls in the city (${this.stats.civicCount}, max ${R.civicMax / R.civicEach} count)`, value: term('civic') },
      ];
      const lvSum = lv.terms.reduce((total, t) => total + t.value, 0);
      if (Math.abs(lv.value - lvSum) >= 0.05) {
        landValue.push({ label: `Limit (${R.min}–${R.max})`, value: lv.value - lvSum });
      }

      const bio = this._biodiversityTerms(cell);
      const biodiversity = [{ label: `Habitat: ${bio.habitat}`, value: bio.base }];
      if (bio.base > 0) {
        biodiversity.push(
          bio.corridor
            ? { label: `Corridor of ${bio.corridor.size} tiles, ${bio.corridor.diversity} habitat type${bio.corridor.diversity > 1 ? 's' : ''}`, factor: bio.corridorMult }
            : { label: 'Not part of a wildlife corridor', factor: 1 },
          { label: `Pollution ${cell.pollution.toFixed(1)}`, factor: bio.pollutionMult },
          { label: `Construction disruption ${cell.disruption.toFixed(1)}`, factor: bio.disruptionMult },
          { label: 'Vegetation recovery, damage & visitor wear', factor: bio.recoveryMult },
        );
      }
      const keep = (list) => list.filter((row) => row.factor !== undefined || Math.abs(row.value) >= 0.05);
      return {
        landValue: keep(landValue),
        greenery: rows('green', cell.greenery),
        pollution: rows('pol', cell.pollution),
        biodiversity,
      };
    }

    getZoneUpgradeChecks(cell) {
      const base = CB.ZONE_GROWTH[cell.level + 1];
      if (!base || !CB.BUILDINGS[cell.building]?.isZone) return [];
      const rules = { ...base, ...(cell.building === 'industrial' ? base.industrial : {}) };
      const checks = [{ id: 'utilities', ok: cell.roadAccess && cell.powered && cell.watered }];
      if (rules.civic) checks.push({ id: 'civic', ok: this.stats.civicCount > 0 });
      for (const id of ['landValue', 'greenery']) {
        if (rules[id] !== undefined) checks.push({ id, required: rules[id], current: cell[id], ok: cell[id] >= rules[id] });
      }
      if (Number.isFinite(rules.maxPollution)) checks.push({
        id: 'pollution', required: rules.maxPollution, current: cell.pollution, ok: cell.pollution < rules.maxPollution,
      });
      return checks;
    }

    _evaluateZoneIssues(cell) {
      const issues = [];
      if (!cell.roadAccess) issues.push('no road');
      if (!cell.powered) {
        issues.push(this.stats.powerSupply < this.stats.powerDemand ? 'power shortage (add Power)' : 'no power');
      }
      if (!cell.watered) {
        issues.push(this.stats.waterSupply < this.stats.waterDemand ? 'water shortage (add Water Pump)' : 'no water');
      }

      if (cell.level === 0 && !cell.abandoned) {
        const lv1Stats = CB.ZONE_STATS[cell.building][1];
        const seasons = this.getClimate().seasons, low = this.stats.seasonLow;
        if (cell.powered && this.stats.powerSupply > 0 && this.stats.powerSupply - this.stats.powerDemand < lv1Stats.power) {
          issues.push(`needs ${lv1Stats.power} spare power`);
        } else if (cell.powered && this.stats.powerSupply > 0 && low && low.power < lv1Stats.power) {
          issues.push(`needs ${lv1Stats.power} spare power in ${seasons[low.powerSeason]}`);
        }
        if (cell.watered && this.stats.waterSupply > 0 && this.stats.waterSupply - this.stats.waterDemand < lv1Stats.water) {
          issues.push(`needs ${lv1Stats.water} spare water`);
        } else if (cell.watered && this.stats.waterSupply > 0 && low && low.water < lv1Stats.water) {
          issues.push(`needs ${lv1Stats.water} spare water in ${seasons[low.waterSeason]}`);
        }
      }

      const def = CB.BUILDINGS[cell.building];
      const tax = this.taxes[def.zoneClass];
      if (tax >= CB.ECONOMY.highTaxRate) issues.push('high taxes');

      if (def.smogLimit !== undefined && cell.pollution > def.smogLimit) issues.push('heavy smog');
      if (def.hatesConstruction && cell.disruption >= 4.5) issues.push('heavy construction');

      // Extra conditions that newcomers to the advanced zones set. Occupants already there stay.
      if (def.moveIn && cell.level === 0) {
        const M = def.moveIn;
        if (M.civic && this.stats.civicCount === 0) issues.push('needs a Town Hall');
        if (M.transit && cell.transitAccess < M.transit) issues.push('needs transit nearby');
        if (M.landValue && cell.landValue < M.landValue) issues.push(`needs land value ${M.landValue}`);
      }

      // A score that stays low drives occupants out and keeps newcomers away (CB.SCORE_EFFECTS).
      const S = CB.SCORE_EFFECTS;
      const strained = def.zoneClass === 'residential' ? 'citizens' : 'companies';
      if (this.scoreStrain[strained] >= S.strainMonths) {
        issues.push(strained === 'citizens' ? `unhappy town (Neighbors under ${S.lowScore})` : `weak business climate (Businesses under ${S.lowScore})`);
      }

      const dem = this.demand[def.demandKey];
      // Low demand stops *new* move-ins on vacant lots, but does not force existing settled buildings to abandon!
      if (cell.level === 0 && dem <= 0) issues.push('low demand');

      return { issues, dem, tax };
    }

    _refreshZoneStatusNotes() {
      const N = this.size;
      for (let x = 0; x < N; x++) {
        for (let y = 0; y < N; y++) {
          const cell = this.grid[x][y];
          if (!cell.building || !CB.BUILDINGS[cell.building].isZone) continue;
          const { issues } = this._evaluateZoneIssues(cell);
          if (cell.abandoned) {
            cell.statusNote = issues.length > 0
              ? `Abandoned (${issues.join(', ')})`
              : 'Abandoned — improving, newcomers may return';
          } else if (cell.level === 0) {
            cell.statusNote = issues.length > 0
              ? `Vacant (${issues.join(', ')})`
              : 'Attractive lot — newcomers moving in soon';
          } else if (cell.distress >= 1.5 || issues.length > 0) {
            cell.statusNote = issues.length > 0
              ? `At risk of leaving (${issues.join(', ')})`
              : 'Recovering stability';
          } else {
            cell.statusNote = 'Occupied & thriving';
          }
        }
      }
    }

    // Produce one farm can grow each month: more on fertile soil, less in smog.
    getFarmYield(cell) {
      const def = CB.BUILDINGS[cell.building];
      if (!def || !def.isFarm) return 0;
      const soil = cell.terrain === CB.TERRAIN.FERTILE ? CB.ECONOMY.farmFertileBonus : 1;
      const bees = 1 + CB.ECONOMY.farmPollinatorBonus * (cell.pollination || 0);
      const pests = 1 - CB.BIOSPHERE.pestLoss * (1 - (cell.pestControl || 0));
      const moisture = Math.min(1, cell.ground / 0.65);
      return def.farmYield * soil * bees * pests * moisture * (0.35 + 0.65 * cell.soilMaturity) *
        (1 - cell.damage) * Math.max(0.3, 1 - cell.pollution * 0.12);
    }

    _calculateBudget(liveStats = this.stats) {
      let farmCapacity = 0;
      let lodgesFilled = 0, lodgeValue = 0;
      let taxIncome = 0;
      let upkeepCost = 0, agingCost = 0, agingBase = 0;
      let population = 0, jobs = 0, serviceCost = 0, denseNoTransit = 0;
      const ecoPrestigeMult = 0.85 + (this.metrics.organic / 100) * 0.35; // High biodiversity boosts land & business tax yield!
      const parkingShortageShare = liveStats.parkingDemand > 0
        ? Math.max(0, Math.min(1, (liveStats.parkingDemand - liveStats.parkingSupply) / liveStats.parkingDemand))
        : 0;
      const businessCongestionMult = 1 - parkingShortageShare * CB.ECONOMY.congestionTaxMaxPenalty;

      for (let x = 0; x < this.size; x++) {
        for (let y = 0; y < this.size; y++) {
          const cell = this.grid[x][y];
          if (!cell.building) {
            continue;
          }
          const def = CB.BUILDINGS[cell.building];
          if (def.isLodge && cell.roadAccess) {
            lodgesFilled += cell.lodgeOccupancy;
            lodgeValue += cell.lodgeOccupancy * cell.lodgeAppeal * (1 - cell.damage);
          }
          if (def.isZone) {
            if (cell.abandoned) {
              if ((cell.abandonedMonths || 0) > CB.ABANDONMENT.graceMonths) {
                upkeepCost += CB.ECONOMY.abandonedUpkeep;
              }
              continue;
            }
            if (cell.level === 0) continue;
            const zs = CB.ZONE_STATS[cell.building][cell.level];
            population += zs.pop;
            jobs += zs.jobs;
            const carDense = cell.level >= 2 && cell.transitAccess < CB.ECONOMY.denseTransitNeed;
            const tileServices = (zs.pop * CB.ECONOMY.servicesPerCitizen[cell.level - 1] +
              zs.jobs * CB.ECONOMY.servicesPerJob[cell.level - 1]) *
              (carDense ? CB.ECONOMY.denseNoTransitServiceMult : 1);
            serviceCost += tileServices;
            if (carDense) denseNoTransit++;
            const rate = this.taxes[def.zoneClass] / CB.ECONOMY.taxReferenceRate;
            const utilMult = (cell.powered && cell.watered && cell.roadAccess) ? 1.0 : 0.35;
            const lvMult = 0.75 + (cell.landValue / 100) * 0.55;
            const congestionMult = def.zoneClass === 'residential' ? 1.0 : businessCongestionMult;
            taxIncome += zs.taxBase * rate * utilMult * lvMult * ecoPrestigeMult * congestionMult * (1 - cell.damage);
          } else {
            const upkeep = this.getUpkeep(cell);
            upkeepCost += upkeep;
            agingCost += upkeep - (def.upkeep || 0);
            if (CB.buildingAges(def)) agingBase += def.upkeep;
            farmCapacity += this.getFarmYield(cell);
          }
        }
      }

      const policyCost = CB.POLICIES.reduce(
        (sum, policy) => sum + (this.policies[policy.id] ? CB.policyMonthlyCost(policy, population, jobs) : 0), 0
      );

      const smogServiceMult = 1 + Math.min(
        CB.ECONOMY.smogServiceMax,
        (liveStats.avgPollution || 0) * CB.ECONOMY.smogServicePerPoint
      );
      serviceCost = Math.round(serviceCost * smogServiceMult);
      taxIncome = Math.round(taxIncome);
      upkeepCost = Math.round(upkeepCost);
      farmCapacity = Math.round(farmCapacity);
      const farmDemand = Math.round(population * CB.ECONOMY.produceDemandPerCitizen);
      const farmIncome = Math.min(farmCapacity, farmDemand);
      // Local reserve groups share beds; their biodiversity determines visitor income.
      const L = CB.ECONOMY.lodge;

      // Each landmark grove draws more guests.
      const landmarkBonus = 1 + CB.LANDMARK.lodgeBonus * Math.min(CB.LANDMARK.maxCounted, this.landmarks.length);
      const lodgeIncome = Math.round(lodgeValue * L.fullIncome * landmarkBonus);
      const loanInterest = Math.round(this.loan * CB.LOAN.monthlyInterest);
      const baseNet = taxIncome + farmIncome + lodgeIncome - upkeepCost - serviceCost;
      const maintenanceCost = Math.round(agingBase * CB.AGING.maintenanceCostShare * this.maintenance / 100);
      const ownNet = baseNet - policyCost - loanInterest - maintenanceCost;
      const A = CB.ECONOMY.aid;
      const aidIncome = (this.money < A.treasuryBelow && baseNet < 0 && policyCost === 0)
        ? Math.max(0, Math.min(A.maxMonthly, A.minimumNet - baseNet))
        : 0;
      return { taxIncome, farmIncome, farmCapacity, farmDemand, lodgeIncome, lodgesFilled, aidIncome, upkeepCost, agingCost, maintenanceCost, policyCost, serviceCost, loanInterest, denseNoTransit,
        netIncome: ownNet + aidIncome };

    }

    _updateAdvisorTip() {
      const s = this.stats;
      // Zones without any power or water source are the most common dead end: warn in red,
      // and say how to get the money when the treasury cannot pay for the missing building.
      const missing = this.getMissingUtilities();
      this.advisorUrgent = missing.length > 0 && s.vacantZones > 0;
      if (this.advisorUrgent) {
        const fixes = { power: CB.BUILDINGS.coal, water: CB.BUILDINGS.water_pump };
        const need = missing.map((m) => `${fixes[m].name} ($${fixes[m].cost})`).join(' and a ');
        const price = missing.reduce((sum, m) => sum + fixes[m].cost, 0);
        this.advisorTip = `No ${missing.join(' or ')} supply: your ${s.vacantZones} zoned lots stay empty. Build a ${need}.` +
          (this.money < price ? ` Short of money? Bulldoze spare lots or roads for a ${Math.round(CB.ECONOMY.bulldozeRefundShare * 100)}% refund.` : '');
      } else if (s.powerSupply === 0) {
        this.advisorTip = 'Build a Solar & Wind Farm (clean) or Thermal Plant (cheap but polluting) to power your city.';
      } else if (s.waterSupply === 0) {
        this.advisorTip = 'Place a Water Pump directly next to the river to supply clean water.';
      } else if (s.powerSupply < s.powerDemand && s.waterSupply < s.waterDemand) {
        this.advisorTip = `Power (${s.powerSupply}/${s.powerDemand}) & Water (${s.waterSupply}/${s.waterDemand}) shortage! Build more Solar/Wind and riverside Water Pumps.`;
      } else if (s.powerSupply < s.powerDemand) {
        this.advisorTip = `Power shortage (${s.powerSupply}/${s.powerDemand})! Outlying blocks are browning out — add Solar & Wind capacity.`;
      } else if (s.waterSupply < s.waterDemand) {
        this.advisorTip = `Water shortage (${s.waterSupply}/${s.waterDemand})! Outlying blocks lost pressure — add another Water Pump by the river.`;
      } else if (s.seasonLow.power < 0 || s.seasonLow.water < 0) {
        const seasons = this.getClimate().seasons;
        const short = [
          ...(s.seasonLow.power < 0 ? [`power by ${-s.seasonLow.power} in ${seasons[s.seasonLow.powerSeason]}`] : []),
          ...(s.seasonLow.water < 0 ? [`water by ${-s.seasonLow.water} in ${seasons[s.seasonLow.waterSeason]}`] : []),
        ];
        this.advisorTip = `Supply is enough today, but it will be short of ${short.join(' and ')}. Add capacity before then, or the outer blocks empty.`;
      } else if (s.abandonedCount > 0) {
        // Summarize the top concrete reason buildings are abandoned so the player can fix it immediately
        const reasonCounts = {};
        for (let x = 0; x < this.size; x++) {
          for (let y = 0; y < this.size; y++) {
            const c = this.grid[x][y];
            if (c.abandoned && c.building && CB.BUILDINGS[c.building].isZone) {
              const { issues } = this._evaluateZoneIssues(c);
              for (const iss of issues) reasonCounts[iss] = (reasonCounts[iss] || 0) + 1;
            }
          }
        }
        const topReason = Object.entries(reasonCounts).sort((a, b) => b[1] - a[1])[0];
        this.advisorTip = topReason
          ? `${s.abandonedCount} building(s) abandoned — main issue: ${topReason[0]}. Fix it and newcomers will gradually return!`
          : `${s.abandonedCount} building(s) are abandoned, but conditions look good — newcomers are gradually moving back in!`;
      } else if (s.population === 0 && s.vacantZones > 0) {
        this.advisorTip = 'Zones are marked! Citizens & businesses will move in once lots have road access, power, water, and clean air.';
      } else if (s.population === 0) {
        this.advisorTip = 'Lay Roads or Green Avenues (drag over rivers for bridges!) and zone Residential, Commercial & Industrial tiles beside them.';
      } else if (s.subwayCount === 1) {
        this.advisorTip = 'You have 1 Subway Station — build a 2nd Subway Station in another district to connect the Metro Line!';
      } else if (s.parkingDemand > s.parkingSupply + 15) {
        const unused = s.parkingCapacity - s.parkingSupply;
        this.advisorTip = `${s.parkingDemand - s.parkingSupply} drivers find no parking near their block` +
          (unused > 15 ? ` (${unused} spaces stand empty, too far away)` : '') +
          '. Add Bus Stops, a Subway Line or parking beside the busy blocks. Red corners in Transit & parking show where.';
      } else if (this.metrics.organic < 48) {
        this.advisorTip = 'Organic life is struggling! Plant Native Forests, Wildflower Meadows & Wetlands, and connect them with Green Avenues.';
      } else if (s.avgPollution > 1.8) {
        this.advisorTip = 'Smog is spreading! Surround Industry with Native Forests & Wetlands, or enable the Clean Industry Grant.';
      } else if (s.civicCount === 0 && s.population >= 80) {
        this.advisorTip = 'Build a Town Hall & Library to boost neighborhood charm and unlock Level 3 buildings!';
      } else if (this.metrics.companies < 58) {
        this.advisorTip = 'Companies need balance: check RCI demand, keep taxes reasonable, and boost Land Value with Urban Parks.';
      } else if (this.metrics.citizens < 62) {
        this.advisorTip = 'Citizens want greener neighborhoods! Add Urban Parks or Wildflower Meadows near Residential zones.';
      } else if (this.metrics.organic >= 75 && this.metrics.citizens >= 75 && this.metrics.companies >= 75) {
        this.advisorTip = 'Remarkable harmony! Citizens, companies, and wild ecosystems are all flourishing together.';
      } else {
        this.advisorTip = 'Tip: Drag Green Avenues across the river to build Eco-Bridges that connect neighborhoods AND wildlife corridors!';
      }
    }

    stepMonth() {
      this.clearPausedSnapshots();
      this.tickCount++;
      // Maintained buildings age slower.
      const agingSpeed = this.getAgingSpeed();
      for (const cell of this.grid.flat()) {
        if (cell.building) cell.age += CB.buildingAges(CB.BUILDINGS[cell.building]) ? agingSpeed : 1;
      }
      this.month++;
      if (this.month > 12) {
        this.month = 1;
        this.year++;
      }

      // 1. Collect monthly budget
      this.money += this._calculateBudget().netIncome;

      // 1b. Weather: draw and announce this year's event in January; a storm floods when it starts.
      const EV = CB.EVENTS;
      if (this.month === 1) {
        this.event = null;
        if (this.year >= EV.firstYear) {
          const weights = Object.entries(EV.weights[this.climateId] || EV.weights.temperate);
          const total = weights.reduce((sum, [, w]) => sum + w, 0);
          // One draw per valley and year, the same after a reload.
          let t = (this.seed * 2654435761 + this.year * 40503) >>> 0;
          t = Math.imul(t ^ (t >>> 15), t | 1);
          t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
          let roll = (((t ^ (t >>> 14)) >>> 0) / 4294967296) * total;
          const id = weights.find(([, w]) => (roll -= w) < 0)?.[0] || 'none';
          if (id !== 'none') {
            this.event = { id, year: this.year };
            const def = EV[id];
            this._notify(`${def.icon} Forecast: ${def.name}`, `Expected in ${this.getClimate().seasons[def.season]}. ${def.advice}`);
          }
        }
      }
      // Advance the shared layers once per month; inspection/recompute never advances time.
      this._stepHeat();
      this._stepRecovery();
      this._stepWater();
      this.recomputeFields();

      // 1c. A score that stays low drives occupants out, lowest land value first.
      const S = CB.SCORE_EFFECTS;
      for (const [id, isClass] of [['citizens', (c) => c === 'residential'], ['companies', (c) => c && c !== 'residential']]) {
        const occupied = this.grid.flat().filter((c) => c.building && CB.BUILDINGS[c.building].isZone && !CB.BUILDINGS[c.building].isFarm &&
          c.level > 0 && !c.abandoned && isClass(CB.BUILDINGS[c.building].zoneClass));
        this.scoreStrain[id] = occupied.length > 0 && this.metrics[id] < S.lowScore ? this.scoreStrain[id] + 1 : 0;
        if (this.scoreStrain[id] < S.strainMonths) continue;
        const leavers = occupied.sort((a, b) => a.landValue - b.landValue).slice(0, Math.max(1, Math.round(occupied.length * S.leaveShare)));
        for (const cell of leavers) {
          cell.abandoned = true;
          cell.abandonedMonths = 0;
          cell.distress = 0;
          cell.growthProgress = 0;
        }
      }

      // 2. Decay construction disruption, grow forests & run SimCity move-in / stay / abandonment / upgrade logic
      // Track live utility headroom & monthly move-in cap so dozens of buildings never flip in lockstep!
      const seasonLow = this.getSeasonLow();
      let remainingPower = Math.min(this.stats.powerSupply - this.stats.powerDemand, seasonLow.power);
      let remainingWater = Math.min(this.stats.waterSupply - this.stats.waterDemand, seasonLow.water);
      let monthlyMoveIns = 0;
      const MAX_MOVEINS_PER_MONTH = 7;

      const N = this.size;
      for (let x = 0; x < N; x++) {
        for (let y = 0; y < N; y++) {
          const cell = this.grid[x][y];
          if (cell.constructionTimer > 0) {
            cell.constructionTimer = Math.max(0, cell.constructionTimer - 1);
          }
          if (cell.abandoned) {
            cell.abandonedMonths = (cell.abandonedMonths || 0) + 1;
            cell.blight = Math.max(cell.blight || 0, CB.abandonmentBlight(cell.abandonedMonths));
          } else {
            cell.abandonedMonths = 0;
            if (cell.blight > 0) {
              cell.blight = Math.max(0, Number((cell.blight - CB.ABANDONMENT.decayPerMonth).toFixed(4)));
            }
          }
          if (!cell.building) continue;

          // Native forests mature from 1 -> 2 -> 3 over time (faster in tropics, slower in subarctic!)
          if (cell.building === 'forest' && cell.maturity < 3) {
            if (cell.pollution < 5 && this._rand() < 0.25 * this.getClimate().forestGrowMult * (1 + cell.habitatService) * Math.min(1, cell.ground)) {
              cell.maturity++;
            }
          }

          const def = CB.BUILDINGS[cell.building];
          if (!def.isZone) continue;

          const { issues, dem, tax } = this._evaluateZoneIssues(cell);
          const ready = cell.powered && cell.watered && cell.roadAccess;

          // Case A: Vacant Zoned Lot (Level 0) -> Decide if newcomers move in!
          if (cell.level === 0 && !cell.abandoned) {
            const lv1Stats = CB.ZONE_STATS[cell.building][1];
            const hasHeadroom = remainingPower >= lv1Stats.power && remainingWater >= lv1Stats.water;
            if (issues.length === 0 && dem > 0 && hasHeadroom && monthlyMoveIns < MAX_MOVEINS_PER_MONTH) {
              const appeal =
                0.35 +
                (dem / 160) +
                (cell.landValue / 220) +
                (def.zoneClass === 'residential' ? Math.min(0.25, cell.greenery * 0.04) : 0);
              cell.growthProgress += appeal * (0.65 + Math.random() * 0.7);
              if (cell.growthProgress >= 1.0) {
                cell.level = 1;
                cell.growthProgress = 0;
                cell.distress = 0;
                cell.constructionTimer = 2;
                remainingPower -= lv1Stats.power;
                remainingWater -= lv1Stats.water;
                monthlyMoveIns++;
              }
            } else {
              cell.growthProgress = Math.max(0, cell.growthProgress - 0.12);
            }
            continue;
          }

          // Case B: Abandoned Building -> Gradually re-occupy if conditions & utility headroom allow
          if (cell.abandoned) {
            const targetLv = Math.max(1, cell.level - 1);
            const tStats = CB.ZONE_STATS[cell.building][targetLv];
            const hasHeadroom = remainingPower >= tStats.power && remainingWater >= tStats.water;
            if (issues.length === 0 && dem > 0 && hasHeadroom && monthlyMoveIns < MAX_MOVEINS_PER_MONTH) {
              cell.growthProgress += (0.28 + dem / 240) * (0.65 + Math.random() * 0.7);
              if (cell.growthProgress >= 1.0) {
                cell.abandoned = false;
                cell.abandonedMonths = 0;
                cell.level = targetLv;
                cell.growthProgress = 0;
                cell.distress = 0;
                remainingPower -= tStats.power;
                remainingWater -= tStats.water;
                monthlyMoveIns++;
              }
            } else if (issues.length > 0) {
              cell.distress += 0.45;
              if (cell.distress >= 7.0) {
                cell.level = 0;
                cell.abandoned = false;
                cell.abandonedMonths = 0;
                cell.distress = 0;
                cell.growthProgress = 0;
              }
            }
            continue;
          }

          // Case C: Occupied Building (Level 1..3) -> Will they stay, leave, or upgrade?
          // Only concrete local problems (missing utilities/road, smog, high taxes, heavy construction) cause abandonment!
          let distressDelta = 0;
          if (!cell.powered) distressDelta += 1.1;
          if (!cell.watered) distressDelta += 1.1;
          if (!cell.roadAccess) distressDelta += 1.2;
          if (def.smogLimit !== undefined && cell.pollution > def.smogLimit) {
            distressDelta += def.zoneClass === 'residential' ? 1.0 : 0.9;
          }
          if (def.hatesConstruction && cell.disruption >= 4.5) distressDelta += 0.8;
          if (tax >= CB.ECONOMY.highTaxRate) distressDelta += tax > CB.ECONOMY.highTaxRate ? 1.5 : 0.8;

          if (distressDelta > 0) {
            // Slight stagger so buildings don't all abandon on the exact same tick
            cell.distress += distressDelta * (0.85 + Math.random() * 0.3);
            cell.growthProgress = Math.max(0, cell.growthProgress - 0.25);
            if (cell.distress >= 3.2) {
              cell.abandoned = true;
              cell.abandonedMonths = 0;
              cell.distress = 0;
              cell.growthProgress = 0;
            }
          } else {
            // Healthy conditions: recover any past distress & consider upgrading!
            cell.distress = Math.max(0, cell.distress - 1.0);
            if (ready && dem > 5 && cell.level < 3) {
              const nextStats = CB.ZONE_STATS[cell.building][cell.level + 1];
              const curStats = CB.ZONE_STATS[cell.building][cell.level];
              const extraP = nextStats.power - curStats.power;
              const extraW = nextStats.water - curStats.water;
              const hasUpgradeHeadroom = remainingPower >= extraP && remainingWater >= extraW;

              const conditionsMet = this.getZoneUpgradeChecks(cell).every(check => check.ok);
              if (conditionsMet && hasUpgradeHeadroom) {
                const speed = 0.22 + (dem / 250) + (this.policies.greenRoofs ? 0.08 : 0) +
                  (this.metrics.citizens >= S.highScore ? S.upgradeSpeedBonus : 0);
                cell.growthProgress += speed;
                if (cell.growthProgress >= 1.0) {
                  cell.level++;
                  cell.growthProgress = 0;
                  cell.constructionTimer = 2;
                  remainingPower -= extraP;
                  remainingWater -= extraW;
                }
              }
            }
          }
        }
      }

      // 3. Recompute spatial fields & metrics, and record how each score moved this month
      const before = { ...this.metrics, ...this.ecology };
      this.recomputeFields();
      const after = { ...this.metrics, ...this.ecology };
      this.trend = Object.fromEntries(Object.keys(after).map((id) => [id, after[id] - before[id]]));

      // 4. Check Milestones (later tiers require sustaining all targets across consecutive months)
      for (const m of CB.MILESTONES) {
        if (this.achievedMilestones.includes(m.id)) continue;
        const needPop = CB.milestonePop(m, this.size);
        const met =
          this.stats.population >= needPop &&
          this.metrics.citizens >= m.citizens &&
          this.metrics.companies >= m.companies &&
          this.metrics.organic >= m.organic;
        if (!met) {
          delete this.milestoneProgress[m.id];
          continue;
        }
        const need = m.holdMonths || 1;
        const held = (this.milestoneProgress[m.id] || 0) + 1;
        if (held >= need) {
          delete this.milestoneProgress[m.id];
          this.achievedMilestones.push(m.id);
          this.money += m.reward;
          const unlocked = Object.values(CB.BUILDINGS).filter((b) => b.unlock === m.id).map((b) => b.name);
          this.recentNotification = {
            title: `🏆 Milestone: ${m.name}!`,
            body: `${m.desc} (+$${m.reward.toLocaleString()} Eco-Grant)` +
              (unlocked.length ? ` Now available: ${unlocked.join(' & ')}.` : ''),
          };
        } else {
          this.milestoneProgress[m.id] = held;
        }
      }

      // 5. Each January, each score at the high mark pays a grant per resident.
      if (this.month === 1 && this.stats.population > 0) {
        const names = { citizens: 'Neighbors', companies: 'Businesses', organic: 'Nature' };
        const high = Object.keys(names).filter((id) => this.metrics[id] >= S.highScore);
        if (high.length > 0) {
          const grant = Math.round(high.length * S.grantPerResident * this.stats.population);
          this.money += grant;
          this._notify('🎉 Harmony grant', `${high.map((id) => names[id]).join(', ')} at ${S.highScore} or more: +$${grant.toLocaleString()}.`);
        }
      }
      // 6. Old groves become landmarks.
      if (this.month === 1 && this.year === CB.LANDMARK.ageYears + 1 && this.landmarks.length > 0) {
        this._notify('🌳 Landmark groves', `${this.landmarks.map((l) => l.name).join(', ')}: the old forest is now a landmark. Each one raises lodge income by ${Math.round(CB.LANDMARK.lodgeBonus * 100)}% and nearby land value. A grove cut under ${CB.LANDMARK.minTiles} tiles loses the name.`);
      }
      // 7. Debt covers a treasury below zero. At the loan limit the ordinances are closed.
      if (this.money < 0) {
        const borrowed = Math.min(Math.max(0, this.getLoanLimit() - this.loan), Math.ceil(-this.money));
        this.loan += borrowed;
        this.money += borrowed;
        if (borrowed > 0) this._notify('🏦 Emergency loan', `The treasury was empty. The bank lent $${borrowed}. Debt is now $${this.loan} of $${this.getLoanLimit()}.`);
        if (this.money < 0 && CB.POLICIES.some((p) => this.policies[p.id])) {
          for (const p of CB.POLICIES) this.policies[p.id] = false;
          this._notify('🏦 Loan limit reached', 'The bank closed all ordinances until the budget recovers.');
        }
        this.recomputeFields();
      }
      this.advisors.review(this);
    }

    serialize() {
      const cells = [];
      for (let x = 0; x < this.size; x++) {
        for (let y = 0; y < this.size; y++) {
          const c = this.grid[x][y];
          cells.push([
            c.terrain, c.building, c.level, c.maturity, c.abandoned ? 1 : 0,
            Number((c.distress || 0).toFixed(2)), c.elevation,
            c.abandonedMonths || 0, Number((c.blight || 0).toFixed(2)),
            ...CB.ENVIRONMENT_FIELDS.map(key => c[key]),
          ]);
        }
      }
      return JSON.stringify({
        size: this.size,
        climate: this.climateId,
        seed: this.seed,
        money: this.money,
        month: this.month,
        year: this.year,
        taxes: this.taxes,
        maintenance: this.maintenance,
        policies: this.policies,
        achievedMilestones: this.achievedMilestones,
        milestoneProgress: this.milestoneProgress,
        loan: this.loan,
        scoreStrain: this.scoreStrain,
        event: this.event,
        environmentVersion: 1,
        runoffTicks: this._runoffTicks,
        rngState: this._rngState,
        environmentStats: this.environmentStats,
        recentIncidents: this.recentIncidents,
        advisors: this.advisors.serialize(),
        cells,
      });
    }

    deserialize(jsonStr) {
      try {
        const data = JSON.parse(jsonStr);
        if (!data || !Array.isArray(data.cells) || !data.policies || typeof data.policies !== 'object') return false;
        const savedSize = data.size;
        if (!Number.isInteger(savedSize) || savedSize * savedSize !== data.cells.length || savedSize < 12 || savedSize > 64) {
          return false;
        }
        const terrains = Object.values(CB.TERRAIN);
        if (!Number.isFinite(data.money)) return false;
        const envLength = 9 + CB.ENVIRONMENT_FIELDS.length;
        if (data.environmentVersion !== undefined && data.environmentVersion !== 1) return false;
        if (data.environmentVersion === 1 && (!Number.isInteger(data.runoffTicks) || data.runoffTicks < 0 || data.runoffTicks > CB.WATER.settleTicks ||
          !Number.isSafeInteger(data.rngState) || data.rngState < 0 || data.rngState > 0xffffffff || !data.environmentStats ||
          ['runoff', 'treated', 'flooded', 'fires', 'repairs'].some(key => !Number.isFinite(data.environmentStats[key]) || data.environmentStats[key] < 0))) return false;
        // Legacy cells migrate to a clean, recharged watershed; current layers round-trip exactly.
        if (data.cells.some(cell => !Array.isArray(cell) ||
          // A save from before building age has one field less; its buildings start at age 0.
          (data.environmentVersion === 1 ? cell.length !== envLength && cell.length !== envLength - 1 : cell.length !== 7 && cell.length !== 9) || !terrains.includes(cell[0]) ||
          (cell[1] !== null && (!Object.hasOwn(CB.BUILDINGS, cell[1]) || CB.BUILDINGS[cell[1]].isTool)) ||
          !Number.isInteger(cell[2]) || cell[2] < 0 || cell[2] > 3 ||
          !Number.isInteger(cell[3]) || cell[3] < 1 || cell[3] > 3 ||
          !Number.isFinite(cell[5]) || cell[5] < 0 ||
          !Number.isInteger(cell[6]) || cell[6] < 0 || cell[6] > CB.MAX_ELEV ||
          (cell.length >= 9 && (!Number.isInteger(cell[7]) || cell[7] < 0 || !Number.isFinite(cell[8]) || cell[8] < 0 || cell[8] > CB.ABANDONMENT.maxPenalty)) ||
          (cell.length >= envLength - 1 && CB.ENVIRONMENT_FIELDS.some((key, i) => {
            const value = cell[9 + i];
            if (key === 'age') return value !== undefined && (!Number.isFinite(value) || value < 0);
            if (!Number.isFinite(value)) return true;
            // Older flow calculations could save a minute negative pollutant residue after draining.
            if (key === 'waterPollution') return value < -1e-12;
            if (key === 'heat') return value < -6 || value > 8;
            if (['soilMaturity', 'vegetation', 'damage', 'reserveWear'].includes(key)) return value < 0 || value > 1;
            if (key === 'flowMonths') return !Number.isInteger(value) || value < 0 || value > 12;
            return value < 0;
          })))) return false;
        // Decode into a separate simulation: an invalid save must never replace a live valley.
        const restored = new CB.CitySimulation({
          size: savedSize,
          climate: Object.hasOwn(CB.CLIMATES, data.climate) ? data.climate : 'temperate',
          seed: data.seed ?? 1,
        });
        restored.money = data.money;
        restored.month = Number.isInteger(data.month) && data.month >= 1 && data.month <= 12 ? data.month : 1;
        restored.year = Number.isInteger(data.year) && data.year >= 1 ? data.year : 1;
        if (data.recentIncidents !== undefined) {
          const month = (restored.year - 1) * 12 + restored.month - 1;
          if (!Array.isArray(data.recentIncidents) || data.recentIncidents.length > CB.INCIDENT_MONTHS * 2 ||
            data.recentIncidents.some(record => !record || !['flood', 'fire'].includes(record.kind) ||
              !Number.isInteger(record.month) || record.month < 0 || record.month > month ||
              !CB.validIncidentSites(record.sites, savedSize)) ||
            new Set(data.recentIncidents.map(record => `${record.kind}:${record.month}`)).size !== data.recentIncidents.length) return false;
          restored.recentIncidents = data.recentIncidents.filter(record => month - record.month < CB.INCIDENT_MONTHS)
            .map(record => ({ kind: record.kind, month: record.month,
              sites: record.sites.map(site => ({ x: site.x, y: site.y,
                ...(site.peakDepth !== undefined ? { peakDepth: site.peakDepth } : {}) })) }));
        }
        for (const tax of CB.TAX_RULES) {
          const rate = data.taxes?.[tax.id];
          if (Number.isFinite(rate) && rate >= 4 && rate <= 15) restored.taxes[tax.id] = rate;
        }
        if (Number.isFinite(data.maintenance) && data.maintenance >= 0 && data.maintenance <= 100) restored.maintenance = data.maintenance;
        for (const policy of CB.POLICIES) {
          restored.policies[policy.id] = data.policies[policy.id] === true;
        }
        restored.achievedMilestones = Array.isArray(data.achievedMilestones) ? data.achievedMilestones.filter(id => CB.MILESTONES.some(m => m.id === id)) : [];
        restored.milestoneProgress = {};
        if (data.milestoneProgress && typeof data.milestoneProgress === 'object') {
          for (const m of CB.MILESTONES) {
            const held = data.milestoneProgress[m.id];
            if (!restored.achievedMilestones.includes(m.id) && Number.isInteger(held) && held > 0 && held < (m.holdMonths || 1)) {
              restored.milestoneProgress[m.id] = held;
            }
          }
        }
        restored.loan = Number.isFinite(data.loan) && data.loan > 0 ? data.loan : 0;
        for (const id of ['citizens', 'companies']) {
          const months = data.scoreStrain?.[id];
          if (Number.isInteger(months) && months > 0) restored.scoreStrain[id] = months;
        }
        if (data.event && Object.hasOwn(CB.EVENTS, data.event.id) && CB.EVENTS[data.event.id].season !== undefined &&
          Number.isInteger(data.event.year)) {
          restored.event = { id: data.event.id, year: data.event.year };
        }
        let idx = 0;
        for (let x = 0; x < restored.size; x++) {
          for (let y = 0; y < restored.size; y++) {
            const saved = data.cells[idx++];
            const [terrain, building, level, maturity, abandoned, distress, elevation, abandonedMonths = 0, blight = 0] = saved;
            const c = restored.grid[x][y];
            c.terrain = terrain;
            c.elevation = elevation;
            c.building = building;
            c.level = level;
            c.maturity = maturity;
            c.abandoned = Boolean(abandoned);
            c.abandonedMonths = abandonedMonths;
            c.blight = blight;
            c.distress = distress;
            c.growthProgress = 0;
            c.surface = terrain === CB.TERRAIN.WATER ? 0.6 : 0;
            if (data.environmentVersion === 1) CB.ENVIRONMENT_FIELDS.forEach((key, i) => {
              const value = saved[9 + i] ?? 0;
              c[key] = key === 'waterPollution' ? Math.max(0, value) : value;
            });
          }
        }
        if (data.environmentVersion === 1) {
          restored._runoffTicks = data.runoffTicks;
          restored._rngState = data.rngState;
          restored.environmentStats = { ...data.environmentStats };
        }
        restored.recomputeFields();
        restored.advisors = CB.AdvisorCouncil.restore(data.advisors, restored);
        if (!restored.advisors) return false;
        Object.assign(this, restored);
        return true;
      } catch (e) {
        return false;
      }
    }
  }

  Object.assign(CitySimulation.prototype, CB.Environment);
  CB.CitySimulation = CitySimulation;
})(window.CityBuilder);
