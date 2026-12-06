window.CityBuilder = window.CityBuilder || {};

(function (CB) {
  CB.lerpHex = function (from, to, amount) {
    const t = Math.max(0, Math.min(1, amount));
    const channel = (shift) =>
      Math.round(((from >> shift) & 255) * (1 - t) + ((to >> shift) & 255) * t);
    return (channel(16) << 16) | (channel(8) << 8) | channel(0);
  };
  CB.cssHex = (hex) => `#${hex.toString(16).padStart(6, '0')}`;
  CB.OVERLAY_HATCH_WIDTH = 0.04;

  // Each swatch is used by both the terrain renderer and its legend.
  const zones = [
    {
      ids: ['residential'],
      color: 0x2e9e44,
      vacant: 0x81c784,
      abandoned: 0x738575,
      label: 'Homes (light = vacant)',
    },
    {
      ids: ['commercial'],
      color: 0x1565c0,
      vacant: 0x64b5f6,
      abandoned: 0x677a8a,
      label: 'Shops & offices (light = vacant)',
    },
    {
      ids: ['industrial'],
      color: 0xef6c00,
      vacant: 0xffb74d,
      abandoned: 0x8a7b67,
      label: 'Industry (light = vacant)',
    },
    {
      ids: ['mixed'],
      color: 0x5c6bc0,
      vacant: 0x9fa8da,
      abandoned: 0x6f7386,
      label: 'Mixed-use (light = vacant)',
    },
    {
      ids: ['eco_industry'],
      color: 0x00897b,
      vacant: 0x80cbc4,
      abandoned: 0x6b7f7c,
      label: 'Eco-industry (light = vacant)',
    },
    { ids: ['lodge'], color: 0xad1457, label: 'Tourism Lodge' },
    { ids: ['farm'], color: 0xc9b458, label: 'Farmland' },
    { ids: ['reserve'], color: 0x1b5e20, label: 'Wildlife Reserve' },
    { ids: ['road'], color: 0x37474f, label: 'Road / Bridge' },
    { ids: ['avenue'], color: 0x00796b, label: 'Green Avenue / Eco-Bridge' },
    { ids: ['bus_stop', 'subway'], color: 0x00e5ff, label: 'Bus Stop / Subway' },
    { ids: ['parking', 'parking_garage'], color: 0x7e57c2, label: 'Parking Lot / Garage' },
    {
      ids: ['solar', 'coal', 'water_pump', 'geothermal', 'hydro', 'water_works', 'civic_hub'],
      color: 0xfdd835,
      label: 'Utilities / Town Hall',
    },
    { nature: true, color: 0x2e7d32, label: 'Parks, Forests & Nature' },
  ];
  const utilities = [
    { color: 0x26c6da, label: 'Power + Water', matches: (c) => c.powered && c.watered },
    { color: 0xffd54f, label: 'Power Only', matches: (c) => c.powered },
    { color: 0x42a5f5, label: 'Water Only', matches: (c) => c.watered },
    { color: 0x546e7a, label: 'Unconnected', matches: () => true },
  ];
  CB.OVERLAYS = [
    { id: 'none', label: 'Your valley', icon: '🌍' },
    { id: 'water', label: 'Water cycle', icon: '💧', type: 'combined', shader: 1,
      primary: { label: 'Groundwater · ground color', field: 'ground', max: 2,
        from: 0xb37145, to: 0x28b8bd, low: 'Depleted', high: 'Stored water' },
      secondary: [
        { label: 'Surface water · pool size', field: 'surface', max: 1.2, kind: 'pool', ink: 0x1265b8,
          low: 'Dry', high: 'Deep water' },
        { label: 'Water quality · pool color', field: 'waterQuality', max: 100, fallback: 100, kind: 'quality',
          from: 0x916238, to: 0x238dd1, low: 'Polluted', high: 'Clean' },
        { label: 'Snow · white stripes', field: 'snow', max: 2, kind: 'hatch', ink: 0xffffff,
          low: 'None', high: 'More snow' },
      ],
      note: `Pools show liquid water now; white stripes show snow awaiting thaw. Groundwater is stored below ground. Built tiles flood above ${CB.WATER.floodDepth}; bridges tolerate more.` },
    { id: 'climate', label: 'Heat & air', icon: '🌡️', type: 'combined', shader: 2,
      primary: { label: 'Local heat · ground color', field: 'heat', min: -6, max: 8,
        from: 0x4099d5, middle: 0xe9e6cf, to: 0xe94b32, low: 'Cooler −6°', high: 'Warmer +8°' },
      secondary: [{ label: 'Air pollution · dark stripes', field: 'pollution', max: 12, kind: 'hatch', ink: 0x30313e,
        low: 'Clean air', high: 'Heavy smog' }],
      note: 'Color shows heat; denser stripes show more pollution. Forests provide shade and absorb pollution. Warmth can save heating in cold climates.' },
    { id: 'nature', label: 'Greenery & wildlife', icon: '🌿', type: 'combined', shader: 3,
      water: 0x2c6e91,
      primary: { label: 'Greenery · ground color', field: 'greenery', max: 10,
        from: 0xd7d1ad, to: 0x3f964f, low: 'Bare', high: 'Lush' },
      secondary: [{ label: 'Biodiversity · gold dots', field: 'biodiversity', max: 14, kind: 'dots', ink: 0x9b6507,
        low: 'Few species', high: 'Thriving habitat' }],
      note: 'More dots mean richer habitat. A green tile can still be isolated; link different habitats with Green Avenues to support wildlife.' },
    { id: 'habitatService', label: 'Habitat services', icon: '🐝', type: 'gradient',
      from: 0x74624c, to: 0xf1d34b, field: 'habitatService', max: 1,
      low: 'Few services', high: 'Pollination & recovery',
      note: `Connected habitat serves tiles within ${CB.BIOSPHERE.radius} tiles: pollination, pest control and regrowth.` },
    { id: 'visitorPressure', label: 'Visitor pressure', icon: '🥾', type: 'gradient',
      from: 0x74af77, to: 0xdd473c, field: 'visitorPressure', max: 2,
      low: 'Within capacity', high: 'Reserve degrading',
      note: 'Pressure above 1 wears down the adjacent reserve. Parks and Green Avenues supply trails; habitat buffers add capacity.' },
    { id: 'zones', label: 'Town plan', icon: '🗺️', type: 'swatches', items: zones },
    { id: 'landValue', label: 'Land value', icon: '💎', type: 'gradient',
      from: 0x4a5568, to: 0xffca28, field: 'landValue', max: 100, water: 0x2a7ca3,
      low: 'Low value', high: 'Prime views',
      note: 'Hills, riverbanks, parks & Town Hall raise land value.' },
    { id: 'utilities', label: 'Power & water', icon: '⚡', type: 'swatches', items: utilities, water: 0x1e88e5 },
    { id: 'mobility', label: 'Transit & parking', icon: '🚇', type: 'combined', shader: 4,
      water: 0x246b94,
      primary: { label: 'Transit access · ground color', field: 'transitAccess', max: 8,
        from: 0xd4c9ad, to: 0x179ba6, low: 'Car dependent', high: 'Well connected' },
      secondary: [{ label: 'Unmet parking · red corner', field: 'parkingShort', max: 25, kind: 'corner', ink: 0xc13e3e,
        low: 'Spaces available', high: 'More drivers without a space' }],
      note: `Larger red corners mean more drivers cannot find parking. Lots serve ${CB.BUILDINGS.parking.parkingRadius} tiles, garages ${CB.BUILDINGS.parking_garage.parkingRadius}. Nearby transit reduces demand.` },
  ];
  CB.OVERLAY_BY_ID = Object.fromEntries(CB.OVERLAYS.map(o => [o.id, o]));
  // Saved advisor links and callers using the former individual views still work.
  CB.OVERLAY_ALIASES = { surface: 'water', ground: 'water', waterQuality: 'water', snow: 'water',
    heat: 'climate', pollution: 'climate', greenery: 'nature', biodiversity: 'nature', transit: 'mobility', parking: 'mobility' };
  for (const [alias, id] of Object.entries(CB.OVERLAY_ALIASES)) CB.OVERLAY_BY_ID[alias] = CB.OVERLAY_BY_ID[id];
  CB.resolveOverlayId = id => Object.hasOwn(CB.OVERLAY_BY_ID, id) ? CB.OVERLAY_BY_ID[id].id : 'none';
  CB.overlayAmount = (channel, cell) => {
    const value = Number.isFinite(cell[channel.field]) ? cell[channel.field] : (channel.fallback || 0);
    const min = channel.min || 0;
    return Math.max(0, Math.min(1, (value - min) / (channel.max - min)));
  };
  CB.overlayGradient = (channel, cell) => {
    const value = Number.isFinite(cell[channel.field]) ? cell[channel.field] : 0;
    if (channel.middle !== undefined) return value < 0
      ? CB.lerpHex(channel.from, channel.middle, (value - channel.min) / -channel.min)
      : CB.lerpHex(channel.middle, channel.to, value / channel.max);
    return CB.lerpHex(channel.from, channel.to, CB.overlayAmount(channel, cell));
  };
  CB.getOverlayData = (mode, cell) => {
    const channels = CB.OVERLAY_BY_ID[mode]?.secondary || [];
    return Array.from({ length: 3 }, (_, i) => channels[i] ? CB.overlayAmount(channels[i], cell) : 0);
  };
  CB.getOverlayReadings = (mode, cell) => {
    const overlay = CB.OVERLAY_BY_ID[mode];
    const channels = overlay?.type === 'combined' ? [overlay.primary, ...overlay.secondary] : overlay?.field ? [overlay] : [];
    return channels.map(channel => {
      const field = channel.field;
      const value = Number.isFinite(cell[field]) ? cell[field] : (channel.fallback || 0);
      const label = channel.label?.split(' · ')[0] || overlay.label;
      const shown = field === 'waterQuality' ? `${Math.round(value)}%` : field === 'heat'
        ? `${value >= 0 ? '+' : ''}${value.toFixed(1)}°` : ['surface', 'ground', 'snow'].includes(field)
        ? value.toFixed(2) : field === 'parkingShort' ? String(Math.round(value)) : value.toFixed(1);
      return { label, value: shown };
    });
  };

  // Small legend samples use the same normalized ranges and ink colors as the map.
  CB.overlayPatternSVG = (channel, amount, paper = 0xc4d8c8) => {
    const n = Math.max(0, Math.min(1, amount)), ink = CB.cssHex(channel.ink || channel.to || 0x1265b8);
    let marks = '';
    if (n > 0) {
      if (channel.kind === 'hatch') {
        const spacing = 24 / (2 + 6 * n), half = spacing / 2;
        marks = `<defs><pattern id="h-${channel.field}-${Math.round(n * 100)}" width="${spacing}" height="${spacing}" patternUnits="userSpaceOnUse"><path d="M0 ${half}L${half} 0M${half} ${spacing}L${spacing} ${half}" stroke="${ink}" stroke-width="${24 * CB.OVERLAY_HATCH_WIDTH / Math.SQRT2}"/></pattern></defs><rect width="24" height="24" fill="url(#h-${channel.field}-${Math.round(n * 100)})"/>`;
      } else if (channel.kind === 'dots') {
        for (let i = 0; i < Math.ceil(n * 9); i++) marks += `<circle cx="${(i % 3 + 0.5) * 8}" cy="${(Math.floor(i / 3) + 0.5) * 8}" r="1.5" fill="${ink}" stroke="#fff4d8" stroke-width="0.5"/>`;
      } else if (channel.kind === 'pool') {
        const side = (0.12 + Math.sqrt(n) * 0.72) * 24, inset = (24 - side) / 2;
        marks = `<rect x="${inset}" y="${inset}" width="${side}" height="${side}" rx="1" fill="${ink}"/>`;
      } else if (channel.kind === 'corner') {
        const side = (0.12 + Math.sqrt(n) * 0.7) * 24;
        marks = `<path d="M24 0H${24 - side}L24 ${side}Z" fill="${ink}"/>`;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><rect width="24" height="24" rx="2" fill="${CB.cssHex(paper)}"/>${marks}</svg>`;
  };

  CB.getOverlayColor = function (mode, cell) {
    const overlay = Object.hasOwn(CB.OVERLAY_BY_ID, mode) ? CB.OVERLAY_BY_ID[mode] : null;
    if (!overlay || overlay.id === 'none') return null;
    if (cell.terrain === CB.TERRAIN.WATER && overlay.water !== undefined) return overlay.water;
    if (overlay.type === 'combined') return CB.overlayGradient(overlay.primary, cell);
    if (overlay.type === 'gradient') return CB.overlayGradient(overlay, cell);
    if (mode === 'utilities') return utilities.find((item) => item.matches(cell)).color;
    const item = zones.find(
      (item) =>
        item.ids?.includes(cell.building) || (item.nature && CB.BUILDINGS[cell.building]?.isNature),
    );
    if (item) {
      if (cell.abandoned && item.abandoned !== undefined) return item.abandoned;
      if (cell.level === 0 && item.vacant !== undefined) return item.vacant;
      return item.color;
    }
    if (cell.terrain === CB.TERRAIN.WATER) return 0x1e88c8;
    if (cell.terrain === CB.TERRAIN.OLD_FOREST) return zones.find((item) => item.nature).color;
    if (cell.terrain === CB.TERRAIN.ROCK) return 0x9d9b90;
    return 0xc2cfc0;
  };
})(window.CityBuilder);
