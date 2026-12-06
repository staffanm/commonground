window.CityBuilder = window.CityBuilder || {};

(function (CB) {
  const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
  // Persistent fields are deliberately separate from derived air pollution and greenery.
  CB.ENVIRONMENT_FIELDS = ['surface', 'ground', 'waterPollution', 'snow', 'flow', 'flowMonths',
    'soilMaturity', 'vegetation', 'damage', 'reserveWear', 'heat', 'constructionTimer', 'age'];
  CB.INCIDENT_MONTHS = 3;
  CB.validIncidentSites = (sites, size) => Array.isArray(sites) && sites.length <= size * size &&
    sites.every(site => site && Number.isInteger(site.x) && Number.isInteger(site.y) &&
      site.x >= 0 && site.y >= 0 && site.x < size && site.y < size &&
      (site.peakDepth === undefined || (Number.isFinite(site.peakDepth) && site.peakDepth >= 0))) &&
    new Set(sites.map(site => `${site.x},${site.y}`)).size === sites.length;
  CB.Environment = {
    _initEnvironment() {
      this._flowOrder = null;
      this._runoffTicks = 0;
      this.environmentStats = { runoff: 0, treated: 0, flooded: 0, fires: 0, repairs: 0 };
      this.recentIncidents = [];
      for (const c of this.grid.flat()) {
        c.surface = c.terrain === CB.TERRAIN.WATER ? 0.6 : 0;
        c.ground = this.climateId === 'arid' ? 0.9 : 1.4;
        c.waterPollution = c.snow = c.flow = c.flowMonths = c.damage = c.reserveWear = c.heat = 0;
        c.age = 0; // months since the building on the tile was built
        c.soilMaturity = c.vegetation = 1;
      }
    },

    _neighbours(c) {
      return [this.grid[c.x - 1]?.[c.y], this.grid[c.x + 1]?.[c.y],
        this.grid[c.x]?.[c.y - 1], this.grid[c.x]?.[c.y + 1]].filter(Boolean);
    },

    _isForest(c) {
      return c.building === 'forest' || (c.terrain === CB.TERRAIN.OLD_FOREST &&
        (!c.building || c.building === 'reserve'));
    },

    getWaterProperties(c) {
      const surfaces = CB.WATER.surfaces;
      const def = CB.BUILDINGS[c.building];
      let kind = c.terrain;
      if (c.building === 'wetland') kind = 'wetland';
      else if (this._isForest(c)) kind = 'forest';
      else if (c.building === 'avenue') kind = 'avenue';
      else if (def?.isFarm) kind = 'farm';
      else if (def && !def.isNature) kind = 'paved';
      else if (c.terrain === CB.TERRAIN.OLD_FOREST) kind = 'grass';
      const props = surfaces[kind] || surfaces.grass;
      return { absorb: props.absorb * (0.25 + 0.75 * c.soilMaturity),
        filter: c.building === 'water_works' ? 0.65 : props.filter };
    },

    getLocalWaterQuality(c) {
      return clamp(100 - CB.WATER.qualityPerConcentration * c.waterPollution /
        Math.max(0.1, c.surface), 0, 100);
    },

    getFloodTolerance(c) {
      return CB.WATER.floodDepth + (c.terrain === CB.TERRAIN.WATER || CB.BUILDINGS[c.building]?.needsWaterAdjacent ? 0.6 : 0);
    },

    getFloodedTiles() {
      return this.grid.flat().filter(c => c.building && !CB.BUILDINGS[c.building].isNature &&
        c._floodPeak > this.getFloodTolerance(c));
    },

    getBurnedTiles() {
      return this.grid.flat().filter(c => c._burnedThisMonth);
    },

    _recordIncident(kind, sites) {
      const month = (this.year - 1) * 12 + this.month - 1;
      this.recentIncidents = this.recentIncidents.filter(record =>
        month - record.month < CB.INCIDENT_MONTHS && !(record.kind === kind && record.month === month));
      if (sites.length) this.recentIncidents.push({ kind, month, sites });
    },

    getRecentIncidentSites() {
      const month = (this.year - 1) * 12 + this.month - 1, sites = new Map();
      for (const record of this.recentIncidents) {
        if (month - record.month >= CB.INCIDENT_MONTHS) continue;
        for (const site of record.sites) {
          const key = `${record.kind}:${site.x},${site.y}`;
          if (!sites.has(key) || sites.get(key).month < record.month)
            sites.set(key, { ...site, kind: record.kind, month: record.month });
        }
      }
      return [...sites.values()];
    },

    getWaterOutput(c) {
      const def = CB.BUILDINGS[c.building];
      if (!(def?.water > 0)) return 0;
      return def.water * clamp(c.ground / 1.2) * (1 - c.damage) *
        (0.5 + 0.5 * this.getLocalWaterQuality(c) / 100);
    },

    getHeatPowerFactor(c, season = this.getSeasonIndex()) {
      const cold = this.climateId === 'polar' || (this.climateId === 'temperate' && season === 3);
      const thermalLoad = (cold ? -c.heat : c.heat) * CB.THERMAL.powerPerDegree;
      return clamp(1 + thermalLoad - (cold ? (c.windbreak || 0) * 0.12 : 0), 0.7, 1.4);
    },

    // One conservative water pass, sorted only when terrain is edited. Filters remove mass;
    // infiltration recharges groundwater; transported pollution stays with surface runoff.
    _flowWater() {
      if (!this._flowOrder) this._flowOrder = this.grid.flat().sort((a, b) => b.elevation - a.elevation);
      for (const c of this._flowOrder) {
        const { absorb, filter } = this.getWaterProperties(c);
        const infiltrated = Math.min(c.surface, absorb);
        c.surface -= infiltrated;
        c.ground += infiltrated;
        const removed = c.waterPollution * filter;
        c.waterPollution -= removed;
        this.environmentStats.treated += removed;
        let lowest = c, level = c.elevation + c.surface;
        for (const n of this._neighbours(c)) {
          const next = n.elevation + n.surface;
          if (next < level) { lowest = n; level = next; }
        }
        if (lowest !== c && c.surface > 0) {
          const moved = Math.min(c.surface, (c.elevation + c.surface - level) / 2);
          // Divide first so draining a whole tile transfers exactly its available mass.
          // Multiplying first can round the transfer above that mass and leave a negative residue.
          const pollution = c.waterPollution * (moved / c.surface);
          c.surface -= moved;
          lowest.surface += moved;
          c.waterPollution -= pollution;
          lowest.waterPollution += pollution;
          c._monthlyFlow = (c._monthlyFlow || 0) + moved;
          lowest._monthlyFlow = (lowest._monthlyFlow || 0) + moved;
        }
        c._floodPeak = Math.max(c._floodPeak || 0, c.surface);
        if (lowest !== c) lowest._floodPeak = Math.max(lowest._floodPeak || 0, lowest.surface);
        // The river and its creeks carry water out of the valley; pollution leaves with the outflow.
        if (c.terrain === CB.TERRAIN.WATER && c.surface > CB.WATER.riverBase) {
          const outflow = (c.surface - CB.WATER.riverBase) * CB.WATER.riverDrain;
          c.waterPollution *= 1 - outflow / c.surface;
          c.surface -= outflow;
        }
      }
    },

    // Pairwise fluxes use one snapshot. Each tile sends at most 10% of its groundwater.
    _diffuseGround() {
      const delta = new Float64Array(this.size * this.size);
      for (const c of this.grid.flat()) {
        for (const n of [this.grid[c.x + 1]?.[c.y], this.grid[c.x]?.[c.y + 1]]) {
          if (!n) continue;
          const flux = (c.ground - n.ground) * CB.WATER.diffusion;
          delta[c.x * this.size + c.y] -= flux;
          delta[n.x * this.size + n.y] += flux;
        }
      }
      for (const c of this.grid.flat()) c.ground += delta[c.x * this.size + c.y];
    },

    _stepWater() {
      const H = CB.WATER, cells = this.grid.flat(), season = this.getSeasonIndex();
      const event = this.getActiveEvent();
      const drought = event?.id === 'drought';
      let rain = drought ? 0 : H.rain[this.climateId][season];
      if (event?.id === 'storm' && (this.month - 1) % 3 === 0) rain += H.stormRain;
      const freezing = event?.id === 'cold' || (this.climateId === 'polar' && season === 3);
      let recharge = false;
      this.environmentStats = { runoff: 0, treated: 0, flooded: 0, fires: this.environmentStats.fires, repairs: 0 };
      for (const c of cells) {
        c._monthlyFlow = 0;
        c._floodPeak = c.surface;
        const def = CB.BUILDINGS[c.building];
        if (freezing) c.snow += rain + (event?.id === 'cold' ? H.blizzardSnow : 0);
        else {
          const melt = season === 0 || this.climateId === 'equatorial' ? Math.min(c.snow, H.melt) : 0;
          c.snow -= melt;
          c.surface += rain + melt;
          if (rain + melt > 0) recharge = true;
        }
        // Dry fertilizer remains on the tile until the next rain carries it away.
        const waste = def?.isFarm ? H.farmPollution : def?.jobsAs === 'industrial' ? H.industryPollution : 0;
        c.waterPollution += waste;
        this.environmentStats.runoff += waste;
      }
      if (recharge) this._runoffTicks = H.settleTicks;
      if (recharge || this._runoffTicks > 0) {
        for (let i = 0; i < H.passes; i++) this._flowWater();
        if (!recharge) this._runoffTicks--;
      }
      const demandShare = clamp(this.stats.waterDemand / Math.max(1, this.stats.waterSupply));
      let repairBill = 0;
      for (const c of cells) {
        const def = CB.BUILDINGS[c.building];
        c.flow = c.flow * 0.55 + c._monthlyFlow * 0.45;
        c.flowMonths = c.flow >= H.streamFlow ? Math.min(12, c.flowMonths + 1) : Math.max(0, c.flowMonths - 1);
        const evaporation = (this.climateId === 'arid' ? 0.07 : 0.035) *
          (drought ? 2.5 : 1) * (1 + Math.max(0, c.heat + CB.THERMAL.background[this.climateId][season]) * CB.THERMAL.evaporationPerDegree);
        c.surface = Math.max(0, c.surface - evaporation);
        if (c.terrain === CB.TERRAIN.WATER) {
          const flow = drought || freezing ? H.lowFlow : 1;
          c.surface = Math.max(c.surface, H.baseFlow[this.climateId] * flow);
          c.waterPollution *= 1 - H.riverFlush * flow;
        }
        const vegetationUse = this._isForest(c) ? 0.065 * c.vegetation : def?.isNature ? 0.025 : 0.01;
        const draw = def?.isFarm ? H.farmDraw : def?.water > 0 ?
          H.wellDraw * this.getWaterOutput(c) / def.water * demandShare : 0;
        c.ground = Math.max(0, c.ground - evaporation * 0.45 - vegetationUse - draw - c.ground * H.deepDrainage);
        // The river feeds the ground beside it while it has water above its base depth.
        if (c.terrain !== CB.TERRAIN.WATER) {
          let river = 0;
          for (const n of this._neighbours(c)) if (n.terrain === CB.TERRAIN.WATER) river = Math.max(river, n.surface);
          const bank = H.bankGround * clamp(river / H.riverBase);
          if (bank > c.ground) c.ground += (bank - c.ground) * H.bankRecharge;
        }
        // Bridges stand above water; riverside utilities are designed for a normal river depth.
        const tolerance = this.getFloodTolerance(c);
        if (def && !def.isNature && c._floodPeak > tolerance) {
          const severity = clamp((c._floodPeak - tolerance) * 0.45, 0.1, 0.6);
          c.damage = clamp(c.damage + severity);
          c.constructionTimer = Math.max(c.constructionTimer, 3);
          if (def.isZone && c.level > 0) c.distress += severity * 3;
          // A flooded farm loses its crop (damage) but has nothing to repair.
          if (!def.isFarm) repairBill += Math.ceil(H.repairCost * severity);
          this.environmentStats.flooded++;
        }
      }
      this._diffuseGround();
      this.money -= repairBill;
      this.environmentStats.repairs = repairBill;
      this._recordIncident('flood', this.getFloodedTiles().map(c => ({ x: c.x, y: c.y, peakDepth: c._floodPeak })));
      if (repairBill) this._notify('🌧️ Runoff flooding', `${this.environmentStats.flooded} buildings or roads flooded where water collected. Repairs cost $${repairBill}. Pools and damp ground show recent flood sites; open the flood report to inspect every site.`, 'flood');
    },

    _stepHeat() {
      const T = CB.THERMAL, cells = this.grid.flat();
      const next = new Float64Array(this.size * this.size);
      for (const c of cells) {
        const def = CB.BUILDINGS[c.building];
        const forest = this._isForest(c);
        const foliage = forest ? c.vegetation * 1.7 : def?.isEcoCorridor ? c.vegetation * 0.9 : 0;
        const waterCooling = Math.min(1, c.surface + c.ground * 0.12) *
          (c.stream || c.terrain === CB.TERRAIN.WATER || c.building === 'wetland' ? 1.4 : 0.2);
        const paving = def && !def.isNature ? (def.jobsAs === 'industrial' ? 2.5 : c.building === 'avenue' ? 0.4 : 1.6) : 0;
        const upwind = this.grid[c.x - T.wind.dx]?.[c.y - T.wind.dy];
        const advected = upwind?.heat ?? 0;
        c.windbreak = upwind && this._isForest(upwind) ? upwind.vegetation : 0;
        let drainage = 0;
        for (const n of this._neighbours(c)) {
          if (n.elevation > c.elevation && this._isForest(n)) drainage -= n.vegetation * 0.55;
        }
        next[c.x * this.size + c.y] = clamp(c.heat * T.persistence + advected * T.windDrift +
          paving - foliage - waterCooling + drainage, -6, 8);
      }
      for (const c of cells) c.heat = next[c.x * this.size + c.y];
    },

    // Habitat exports a service field; farms and recovering soil read that same field.
    _deriveEnvironment() {
      const B = CB.BIOSPHERE;
      for (const c of this.grid.flat()) {
        c.stream = c.flowMonths >= CB.WATER.streamTicks;
        const props = this.getWaterProperties(c);
        c.absorb = props.absorb; c.filter = props.filter;
        c.waterQuality = this.getLocalWaterQuality(c);
        c.fireRisk = clamp(Math.max(0, c.heat + CB.THERMAL.background[this.climateId][this.getSeasonIndex()]) * CB.THERMAL.firePerDegree *
          (1 - clamp(c.ground)) * (this._isForest(c) ? c.vegetation : 0.3));
        let service = 0;
        for (let x = Math.max(0, c.x - B.radius); x <= Math.min(this.size - 1, c.x + B.radius); x++) {
          for (let y = Math.max(0, c.y - B.radius); y <= Math.min(this.size - 1, c.y + B.radius); y++) {
            const n = this.grid[x][y], d = Math.hypot(c.x - x, c.y - y);
            if (n.corridorId < 0 || d > B.radius) continue;
            service += n.biodiversity * (1 - d / (B.radius + 1)) / B.fullServiceBio;
          }
        }
        c.habitatService = clamp(service);
        c.pollination = c.habitatService;
        c.pestControl = c.habitatService * B.pestProtection;
      }
      this._deriveVisitors();
    },

    _deriveVisitors() {
      const B = CB.BIOSPHERE, L = CB.ECONOMY.lodge, cells = this.grid.flat();
      const wild = c => c.building === 'reserve' || (!c.building && c.terrain === CB.TERRAIN.OLD_FOREST);
      const seen = new Set(), groups = [];
      for (const c of cells) {
        c.visitorPressure = c.visitors = c.visitorCapacity = c.lodgeOccupancy = c.lodgeAppeal = 0;
        c.reserveGroup = -1;
      }
      for (const c of cells) {
        if (!wild(c) || seen.has(c)) continue;
        const tiles = [c], buffers = new Set(); seen.add(c);
        for (let i = 0; i < tiles.length; i++) {
          const tile = tiles[i]; tile.reserveGroup = groups.length;
          for (const n of this._neighbours(tile)) {
            if (wild(n) && !seen.has(n)) { seen.add(n); tiles.push(n); }
            else if (!wild(n) && CB.BUILDINGS[n.building]?.isEcoCorridor) buffers.add(n);
          }
        }
        const bio = tiles.reduce((s, t) => s + t.biodiversity, 0) / tiles.length;
        const capacity = tiles.length * B.visitorsPerTile + [...buffers].reduce((s, t) =>
          s + (t.building === 'park' || t.building === 'avenue' ? B.trailCapacity : B.bufferCapacity), 0);
        groups.push({ tiles, lodges: [], bio, capacity });
      }
      for (const c of cells) {
        if (!CB.BUILDINGS[c.building]?.isLodge || !c.roadAccess || c.damage >= 0.7) continue;
        const adjacent = [];
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
          const n = this.grid[c.x + dx]?.[c.y + dy];
          if (n && n !== c) adjacent.push(n);
        }
        const ids = [...new Set(adjacent.map(n => n.reserveGroup).filter(id => id >= 0))];
        const group = ids.map(id => groups[id]).sort((a, b) => b.tiles.length - a.tiles.length)[0];
        if (group) group.lodges.push(c);
      }
      for (const g of groups) {
        const occupancy = Math.min(1, g.tiles.length / (L.wildTilesPerLodge * Math.max(1, g.lodges.length)));
        const guests = g.lodges.length * occupancy * L.guests;
        for (const c of g.tiles) {
          c.visitors = guests / g.tiles.length;
          c.visitorCapacity = g.capacity / g.tiles.length;
          c.visitorPressure = guests / g.capacity;
        }
        for (const c of g.lodges) {
          c.lodgeOccupancy = occupancy;
          c.lodgeAppeal = clamp(g.bio / B.fullServiceBio);
          c.visitors = occupancy * L.guests;
          c.visitorCapacity = g.capacity;
          c.visitorPressure = guests / g.capacity;
        }
      }
      this.reserveGroups = groups;
    },

    _stepRecovery() {
      const B = CB.BIOSPHERE;
      this.environmentStats.fires = 0;
      for (const c of this.grid.flat()) {
        const service = c.habitatService || 0, recovery = 1 + service;
        c._burnedThisMonth = false;
        c.soilMaturity = clamp(c.soilMaturity + B.soilRecovery * recovery);
        if (!c.building || CB.BUILDINGS[c.building]?.isNature || c.abandoned) {
          c.vegetation = clamp(c.vegetation + B.vegetationRecovery * recovery * clamp(c.ground));
        }
        c.damage = Math.max(0, c.damage - B.damageRecovery * recovery);
        c.reserveWear = clamp(c.reserveWear + Math.max(0, c.visitorPressure - 1) * B.wearRate -
          (c.visitorPressure <= 1 ? B.wearRecovery * recovery : 0));
        if (c.abandoned) c.blight = Math.max(0, (c.blight || 0) - service * 0.15);
        if (c.fireRisk > 0 && this._rand() < c.fireRisk) {
          c._burnedThisMonth = true;
          c.vegetation *= 0.35;
          c.soilMaturity *= 0.7;
          c.damage = clamp(c.damage + 0.15);
          if (c.building === 'forest') c.maturity = 1;
          this.environmentStats.fires++;
        }
      }
      this._recordIncident('fire', this.getBurnedTiles().map(c => ({ x: c.x, y: c.y })));
      if (this.environmentStats.fires) this._notify('🔥 Dry vegetation fires', `${this.environmentStats.fires} tiles burned. Burn scars and damaged trees show the affected ground. Groundwater and shade reduce fire risk; connected habitat helps regrowth.`, 'fire');
    },
  };
})(window.CityBuilder);
