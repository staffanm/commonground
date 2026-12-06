window.CityBuilder = window.CityBuilder || {};

(function (CB) {
  const firstNames = ['Ari', 'Samira', 'Robin', 'Imani', 'Theo', 'Mina', 'Alex', 'Noor', 'Ellis', 'Jules',
    'Ren', 'Nadia', 'Morgan', 'Tessa', 'Amal', 'Luca', 'Sage', 'Jo', 'Dara', 'Ines', 'Kit', 'Rowan', 'Niko', 'Maya'];
  const surnames = ['Solis', 'Chen', 'Mercado', 'Reed', 'Okafor', 'Park', 'Silva', 'Vale', 'Lind', 'Aziz',
    'Moreau', 'Patel', 'Brooks', 'Kim', 'Rivera', 'Costa', 'Shah', 'Moss', 'Tan', 'Novak'];
  const skins = ['#f1ccb1', '#e7b08c', '#d29772', '#b77c59', '#8e5b42', '#654333'];
  const hairs = ['#293734', '#49372f', '#71513a', '#a16b46', '#b7905b', '#a05236', '#75807b', '#c4c6b6'];
  const climates = {
    mediterranean: { sky: '#dfeac7', hill: '#568752', far: '#aac379', sun: '#edc16b', coat: '#527a42', shirt: '#fff0c8' },
    oceanic: { sky: '#c9e2e4', hill: '#33765c', far: '#7fa99a', sun: '#edd192', coat: '#347b85', shirt: '#f1e8c9' },
    temperate: { sky: '#d3e2b6', hill: '#4e8245', far: '#91b369', sun: '#e6b955', coat: '#37694b', shirt: '#f2e7c4' },
    arid: { sky: '#f0d7a2', hill: '#c28345', far: '#dcb071', sun: '#e4a344', coat: '#a36e38', shirt: '#fae8be' },
    equatorial: { sky: '#b9dfcd', hill: '#247a55', far: '#6eae7c', sun: '#edc660', coat: '#257b6c', shirt: '#f6e1aa' },
    polar: { sky: '#c6dce7', hill: '#4e8391', far: '#8bb0b9', sun: '#ebcd86', coat: '#3b5f82', shirt: '#e9dfc6' },
  };
  const escape = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function hash(text) {
    let h = 2166136261;
    for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return h >>> 0;
  }
  function random(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function blend(a, b, t) {
    const channels = [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t));
    return `#${channels.map(c => c.toString(16).padStart(2, '0')).join('')}`;
  }

  // Identity does not depend on latitude. Climate changes practical clothing and landscape,
  // never a person's skin tone, facial features, name or age. No simulation RNG is consumed.
  CB.createAdvisorRoster = function (seed) {
    const offset = hash(seed) % skins.length;
    const names = new Set();
    return CB.ADVISORS.map((role, index) => {
      const rand = random(hash(`${seed}:council:${role.id}`));
      const pick = values => values[Math.floor(rand() * values.length)];
      const age = Math.floor(rand() * 4);
      let first = pick(firstNames);
      const last = pick(surnames);
      while (names.has(`${first} ${last}`)) first = firstNames[(firstNames.indexOf(first) + 1) % firstNames.length];
      const name = `${first} ${last}`;
      names.add(name);
      return { id: role.id, name, seed: hash(`${seed}:${role.id}`),
        skin: (offset + index) % skins.length, hair: Math.floor(rand() * 12),
        hairColor: age === 3 ? pick([6, 7]) : Math.floor(rand() * 6),
        age, face: Math.floor(rand() * 4), eyes: Math.floor(rand() * 3),
        glasses: rand() < 0.42 ? pick(['round', 'square', 'browline']) : null,
        beard: rand() < 0.26 ? pick(['full', 'moustache', 'goatee']) : null,
        earrings: rand() < 0.38, freckles: rand() < 0.3,
        hearingAid: rand() < 0.13, headwear: Math.floor(rand() * 4),
        scarf: rand() < 0.35, accent: pick(['#e6b645', '#e7c980', '#d87554', '#57a58c']) };
    });
  };

  function badge(role) {
    const marks = {
      water: '<path d="M0-6C-2-2-5 0-5 3a5 5 0 0 0 10 0C5 0 2-2 0-6Z"/>',
      ecology: '<path d="M-5 6Q-8-5 6-7Q9 7-5 6Z"/><path d="M-5 6 3-3" fill="none" stroke="#fff0cb"/>',
      energy: '<path d="m1-8-7 10h5l-1 7 8-11H1Z"/>',
      transport: '<rect x="-6" y="-6" width="12" height="12" rx="3"/><path d="M-4-1h8M-3 7v2M3 7v2" fill="none" stroke="#fff0cb"/>',
      finance: '<circle r="7"/><path d="M0-5V5M3-3H-1a2 2 0 0 0 0 4h2a2 2 0 0 1 0 4H-3" fill="none" stroke="#fff0cb"/>',
      community: '<circle cx="-3" cy="-4" r="3"/><circle cx="4" cy="-2" r="2.5"/><path d="M-8 7Q-8-1-3-1T2 7ZM2 7Q0 1 4 1T8 7Z"/>',
      business: '<rect x="-7" y="-3" width="14" height="11" rx="2"/><path d="M-3-3V-6H3V-3M-7 1H7" fill="none" stroke="#fff0cb"/>',
      land: '<path d="M0 9V-7M0 1Q-9 0-6-5Q1-5 0 1ZM0 5Q8 4 7-1Q0-1 0 5Z"/>',
      safety: '<path d="m0-8 7 3v5Q6 6 0 9Q-6 6-7 0v-5Z"/><path d="M0-3V4M-3 0H3" fill="none" stroke="#fff0cb" stroke-width="2"/>',
      tourism: '<path d="m-8 6 6-12 4 7 3-4 5 9Z"/>',
    };
    return marks[role] || marks.community;
  }

  CB.advisorPortraitSVG = function (person, climateId = 'temperate', mood = 'calm', decorative = false) {
    const role = Object.hasOwn(CB.ADVISOR_BY_ID, person.id) ? CB.ADVISOR_BY_ID[person.id] : CB.ADVISORS[0];
    const climate = Object.hasOwn(climates, climateId) ? climates[climateId] : climates.temperate;
    const rand = random(person.seed);
    const skin = skins[person.skin % skins.length], hair = hairs[person.hairColor % hairs.length];
    const shadow = blend(skin, '#54392e', 0.23), light = blend(skin, '#fff0d6', 0.22);
    const ink = blend(skin, '#282f2b', 0.73), lip = blend(skin, '#9b514b', 0.42);
    const w = [30, 33, 28, 35][person.face % 4], top = person.face === 2 ? 52 : 56;
    const field = ['water', 'ecology', 'land', 'safety', 'tourism'].includes(person.id);
    const hat = field && person.headwear < 2;
    const cap = climateId === 'polar' && (hat || person.scarf);
    const headscarf = person.headwear === 3 && person.hair === 5;
    const longHair = [1, 4, 5, 9, 10].includes(person.hair);
    const coat = blend(climate.coat, role.color, 0.4);
    const collar = climateId === 'polar' ? '#e2d4b8' : climate.shirt;
    const hairBack = longHair ? `<path d="M${90 - w - 5} 96Q${86 - w} 43 90 44Q${95 + w} 43 ${94 + w} 99L${101 + w} 161Q90 181 ${79 - w} 160Z" fill="${hair}"/>` : '';
    const bun = person.hair === 3 ? `<circle cx="110" cy="48" r="20" fill="${hair}"/><path d="M98 37q21-8 28 13M97 44q20-9 29 10" fill="none" stroke="${blend(hair, '#ffffff', 0.15)}"/>` : '';
    let landscape = `<path d="M0 121Q39 73 88 111T180 96V208H0Z" fill="${climate.far}"/><path d="M0 151Q40 108 93 141T180 125V208H0Z" fill="${climate.hill}"/>`;
    if (climateId === 'arid') landscape = `<path d="M0 132 22 107H52L62 128 95 132 119 95H149L169 126H180V208H0Z" fill="${climate.far}"/><path d="M0 153Q49 123 104 151T180 142V208H0Z" fill="${climate.hill}"/><path d="M18 146h31m81-24h25" stroke="#a47857" opacity=".5"/>`;
    if (climateId === 'polar') landscape = `<path d="m0 142 47-68 46 64 34-82 53 89v63H0Z" fill="${climate.far}"/><path d="m27 102 20-28 17 24-13-5-7 9-5-5Zm83-7 17-39 17 39-12-9-6 7-6-8Z" fill="#eff2e9"/><path d="M0 160Q40 127 89 154T180 143V208H0Z" fill="${climate.hill}"/>`;
    if (climateId === 'mediterranean') landscape += '<path d="M0 174Q49 156 96 177T180 162V208H0Z" fill="#4f9d94"/><g fill="#386e49"><path d="M18 146Q7 121 18 98Q29 121 18 146Zm141 4q-12-30 0-58q12 28 0 58Z"/></g>';
    if (climateId === 'oceanic') landscape += '<path d="M0 176Q49 161 97 178T180 169V208H0Z" fill="#3b8c96"/><path d="M4 183q18-4 36 0m93-1q18-4 36 0" fill="none" stroke="#b6d6c6" stroke-width="2"/>';
    const leaves = climateId === 'equatorial' ? `<g fill="${climate.hill}" opacity=".65"><path d="M-8 26Q40 18 39 71Q7 67-8 26ZM190 17Q140 24 146 74Q174 60 190 17ZM-6 97Q17 65 34 106Q11 120-6 97Z"/></g>` : '';
    const pines = climateId === 'polar' || climateId === 'temperate' ? `<g fill="${blend(climate.hill, '#33594f', 0.3)}"><path d="m13 156 12-29 12 29h-8v13h-7v-13Zm136-11 13-34 13 34h-9v15h-7v-15Z"/></g>` : '';
    const afro = person.hair === 2 ? `<g fill="${hair}">${Array.from({ length: 11 }, (_, i) => {
      const theta = Math.PI + i * Math.PI / 10;
      return `<circle cx="${(90 + Math.cos(theta) * 33).toFixed(1)}" cy="${(88 + Math.sin(theta) * 32).toFixed(1)}" r="${12 + rand() * 4}"/>`;
    }).join('')}</g>` : '';
    const hairFronts = [
      `M${90-w} 90Q${50} 46 88 47Q${129} 43 ${90+w} 90L${112} 72Q88 83 65 71Z`,
      `M${90-w} 109Q46 54 84 47Q133 40 ${90+w+4} 108L${114} 81Q99 81 87 68Q78 85 61 85Z`,
      'M57 83Q70 58 89 65Q109 58 124 86L118 66Q90 47 61 65Z',
      `M${90-w} 90Q54 51 84 49Q125 44 ${90+w} 88L113 72Q92 82 66 72Z`,
      `M${90-w} 92Q46 50 86 48Q137 39 ${90+w} 103L118 82Q96 88 81 67Q75 84 60 91Z`,
      `M${90-w} 97Q51 56 85 48Q130 40 ${90+w} 97L115 74Q96 85 66 73Z`,
      `M${90-w} 91L${90-w} 64Q74 37 110 52Q124 56 122 73Q102 85 70 72Z`,
      `M${90-w} 85Q54 56 88 53Q124 51 ${90+w} 87L118 75Q91 62 63 77Z`,
      `M${90-w} 95L${87-w} 78Q${87-w} 65 ${97-w} 62L${98-w} 75L${96-w} 95ZM${90+w} 96L${95+w} 79L${85+w} 67L${82+w} 91Z`,
      `M${90-w} 99Q45 57 84 46Q137 39 ${90+w+2} 108L114 79Q91 75 84 63Q81 85 61 92Z`,
      `M${90-w} 107Q46 62 78 47Q117 30 ${90+w+3} 93L114 77Q97 65 78 71L63 109Z`,
      `M${90-w} 91Q49 58 81 49Q132 38 ${90+w} 92L119 72Q98 88 70 70Z`,
    ];
    const concerned = mood === 'concerned';
    const hopeful = mood === 'hopeful';
    const eyeY = person.eyes === 2 ? 100 : 98;
    const eye = x => `<path d="M${x-6} ${eyeY}q6 ${person.eyes === 1 ? -5 : -4} 12 0q-6 5-12 0Z" fill="#fff2df"/>
      <ellipse cx="${x+0.6}" cy="${eyeY}" rx="2.1" ry="2.8" fill="${ink}"/><circle cx="${x+1.3}" cy="${eyeY-.8}" r=".65" fill="#fff9e9"/>
      <path d="M${x-6} ${eyeY}q6-5 12 0" fill="none" stroke="${ink}" stroke-width="1.3"/>`;
    const browLeft = concerned ? 'M70 90q6 0 12-4' : 'M70 88q6-3 12-1';
    const browRight = concerned ? 'M98 86q6 4 12 4' : 'M98 87q6-2 12 1';
    const mouth = concerned ? 'M80 128q10-5 20 0' : hopeful ? 'M79 124q11 13 22-1q-11 4-22 1Z' : 'M81 125q9 6 18-1';
    const glasses = person.glasses ? `<g fill="#f4f4df" fill-opacity=".12" stroke="${blend(hair, '#253b3c', 0.5)}" stroke-width="2.2">
      ${person.glasses === 'round' ? '<circle cx="76" cy="99" r="11"/><circle cx="104" cy="99" r="11"/>' : '<rect x="64" y="90" width="24" height="18" rx="5"/><rect x="93" y="90" width="24" height="18" rx="5"/>'}
      <path d="M87 97q4-3 7 0M64 96l-7-2M117 96l6-3" fill="none"/>
      ${person.glasses === 'browline' ? '<path d="M64 91H87M94 91H117" stroke-width="4"/>' : ''}</g>` : '';
    let headwear = '';
    if (headscarf) headwear = `<path d="M51 111Q41 44 87 40Q142 37 134 117L146 170L109 180L112 137Q143 77 94 60Q50 73 66 132L78 178L40 169Z" fill="${role.color}"/><path d="M57 66Q93 40 127 72M119 137l15 30M59 139l-7 23" fill="none" stroke="${person.accent}" stroke-width="3"/>`;
    else if (person.id === 'safety') headwear = `<path d="M52 76Q50 40 87 38Q126 35 129 75Z" fill="#e2b664"/><path d="M47 75Q87 68 134 76L132 82H48Z" fill="#cf9b46"/><path d="M85 42v27M61 59v11M115 57v12" stroke="#f7d892" stroke-width="4"/><rect x="79" y="51" width="19" height="14" rx="3" fill="#f7e7bf"/>`;
    else if (cap) headwear = `<path d="M52 77Q49 40 87 38Q129 38 129 77Z" fill="${person.accent}"/><path d="M51 71Q89 62 130 72V84Q90 76 51 84Z" fill="${blend(person.accent, '#6d7765', 0.25)}"/><path d="M64 51v15M78 44v20M93 43v20M107 48v18M120 59v9" stroke="#f3dfb9" opacity=".6" stroke-width="2"/>`;
    else if (hat) headwear = `<path d="M60 71 65 43Q88 35 112 44L119 72Z" fill="${climateId === 'arid' ? '#e1c593' : '#82937a'}"/><path d="M42 75Q88 60 138 75Q138 87 90 83Q49 88 42 75Z" fill="${climateId === 'arid' ? '#d2b17a' : '#71846b'}"/><path d="M61 65q27-8 57 0" fill="none" stroke="${role.color}" stroke-width="6"/>`;
    const braids = person.hair === 5 && !headscarf ? `<g stroke="${hair}" stroke-width="11" stroke-linecap="round"><path d="M59 101q-5 26 6 53M122 101q7 25-4 53"/></g><g stroke="${blend(hair, '#eee0bd', .22)}" stroke-width="1.5"><path d="m57 117 8 4-8 5 8 5-7 4 8 5m53-23-8 4 8 5-8 5 7 4-8 5"/></g>` : '';
    const beard = person.beard === 'full' ? `<path d="M${92-w} 114Q64 134 90 128Q117 132 ${88+w} 113L${87+w} 132Q90 158 ${93-w} 133Z" fill="${hair}" opacity=".92"/><path d="M80 127q10 6 20-1" fill="none" stroke="${skin}" stroke-width="3"/>` : person.beard === 'moustache' ? `<path d="M89 119q-10-4-14 7q9 2 15-3q7 5 15 1q-4-9-15-5" fill="${hair}"/>` : person.beard === 'goatee' ? `<path d="M82 132q8 6 16-1l-3 12h-9Z" fill="${hair}"/><path d="M79 121q12-6 23 0" fill="none" stroke="${hair}" stroke-width="3"/>` : '';
    const wrinkles = person.age > 1 ? `<g fill="none" stroke="${shadow}" stroke-width="1" opacity=".7"><path d="M65 107q4 5 9 3M108 110q5-1 8-5M81 78q10-2 20 0M81 82h16M70 119l-2 8M111 118l2 9"/></g>` : '';
    const freckles = person.freckles ? `<g fill="${shadow}" opacity=".75">${[[-20, 109], [-15, 112], [-11, 108], [13, 109], [17, 112], [21, 108]].map(([x,y]) => `<circle cx="${90+x}" cy="${y}" r="1"/>`).join('')}</g>` : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 208" ${decorative ? 'aria-hidden="true"' : `role="img" aria-label="${escape(person.name)}, ${escape(role.title)}, ${escape(climateId)} clothing"`} data-climate="${escape(climateId)}" data-advisor="${role.id}">
      <rect width="180" height="208" rx="12" fill="${climate.sky}"/>
      <circle cx="137" cy="40" r="22" fill="${climate.sun}" opacity=".8"/>
      <path d="M10 43h34m-25 8h43m76 40h29" stroke="#fff8e9" stroke-width="3" opacity=".6" stroke-linecap="round"/>
      ${landscape}${pines}${leaves}${bun}${hairBack}${afro}
      <ellipse cx="91" cy="205" rx="76" ry="14" fill="#344a3e" opacity=".12"/>
      <path d="M18 208 23 176Q28 157 64 151L116 151Q151 157 157 176L163 208Z" fill="${coat}"/>
      <path d="M77 134v22Q89 171 104 156l-2-23" fill="${shadow}"/>
      <path d="m69 151 21 15 20-15 9 57H62Z" fill="${collar}"/>
      <path d="m64 151 21 16-16 15-10-12-6 38H24l8-36Z" fill="${blend(coat, '#f8eaca', .15)}"/>
      <path d="m114 151-19 16 15 16 12-14 7 39h30l-11-36Z" fill="${blend(coat, '#324b43', .10)}"/>
      <path d="m42 180-4 28m105-28 5 28M90 178v30" fill="none" stroke="${blend(coat, '#233e38', .22)}" stroke-width="1.5"/>
      ${(climateId === 'equatorial' || climateId === 'arid') && field ? `<path d="M22 186 41 188 38 208H18ZM140 188 158 186 163 208H144Z" fill="${skin}"/><path d="m22 183 20 3-1 6-20-3Zm117 3 19-3 2 6-19 3Z" fill="${blend(coat, '#f8ead2', .4)}"/>` : ''}
      ${climateId === 'polar' ? `<path d="M63 150q27 21 52-1l8 13q-27 21-65 0Z" fill="${person.accent}"/><path d="m106 168 12 32-16 4-6-34" fill="${blend(person.accent, '#fff1d2', .2)}"/><path d="m105 192 11-2m-13-4 11-2" stroke="#e9d9b8" stroke-width="2"/>` : person.scarf ? `<path d="m66 151 24 13 20-14 4 9-18 17-24-11Z" fill="${person.accent}"/>` : '<circle cx="91" cy="185" r="2" fill="#61766a"/><circle cx="91" cy="200" r="2" fill="#61766a"/>'}
      <g transform="translate(131 184)"><rect x="-12" y="-14" width="24" height="28" rx="5" fill="${blend(coat, '#fff4d5', .4)}"/><g fill="#fff0cb">${badge(person.id)}</g></g>
      <ellipse cx="${90-w}" cy="103" rx="7" ry="12" fill="${shadow}"/><ellipse cx="${90+w}" cy="103" rx="7" ry="12" fill="${skin}"/>
      <path d="M${90-w} 80Q${90-w+1} ${top} 90 ${top}Q${90+w-1} ${top} ${90+w} 80L${88+w} 117Q${87+w} 139 90 ${person.face === 2 ? 149 : 145}Q${93-w} 140 ${92-w} 117Z" fill="${skin}"/>
      <path d="M${93-w} 90Q${95-w} 125 82 139Q68 133 ${92-w} 115Z" fill="${shadow}" opacity=".3"/>
      <ellipse cx="102" cy="85" rx="15" ry="18" fill="${light}" opacity=".18"/>
      <path d="${hairFronts[person.hair % hairFronts.length]}" fill="${hair}"/>
      ${person.hair === 10 ? `<g stroke="${blend(hair, '#f0dcc1', .25)}" fill="none" stroke-width="2"><path d="M64 87q-5-31 18-35M72 82q-6-24 13-31M80 72q-1-19 12-22M89 68q0-15 12-16M100 68q3-12 9-12"/></g>` : ''}
      ${wrinkles}<g fill="none" stroke="${hair}" stroke-width="2.7" stroke-linecap="round"><path d="${browLeft}"/><path d="${browRight}"/></g>
      ${eye(76)}${eye(104)}
      <path d="M90 100 86 115q4 4 9 0" fill="none" stroke="${shadow}" stroke-width="1.8" stroke-linecap="round"/>
      <ellipse cx="72" cy="115" rx="9" ry="4" fill="#c27362" opacity=".15"/><ellipse cx="110" cy="115" rx="8" ry="4" fill="#c27362" opacity=".15"/>
      ${freckles}<path d="${mouth}" fill="${hopeful ? '#fff1d9' : 'none'}" stroke="${lip}" stroke-width="1.8" stroke-linecap="round"/>
      ${beard}${glasses}${braids}
      ${person.earrings ? `<g fill="none" stroke="${person.accent}" stroke-width="2.3"><ellipse cx="${90-w-2}" cy="115" rx="3" ry="5"/><ellipse cx="${90+w+2}" cy="115" rx="3" ry="5"/></g>` : ''}
      ${person.hearingAid ? `<path d="M${90+w+3} 95q7 1 5 12" stroke="#9b7972" stroke-width="4" fill="none" stroke-linecap="round"/>` : ''}
      ${headwear}
      <path d="M10 192v6h6M164 198h6v-6" fill="none" stroke="#fff3d4" opacity=".6" stroke-width="1.5"/>
    </svg>`;
  };
  // Standalone vector export for art review or a different UI using the same cast.
  CB.advisorContactSheetSVG = function (seed) {
    const roster = CB.createAdvisorRoster(seed);
    const regions = Object.values(CB.CLIMATES), height = 140 + regions.length * 600;
    const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="1060" height="${height}" viewBox="0 0 1060 ${height}" role="img" aria-label="${roster.length * regions.length} advisor portraits across ${regions.length} climates">`,
      `<rect width="1060" height="${height}" fill="#f8f3e2"/><text x="38" y="50" fill="#234b36" font-family="Georgia" font-size="36">Faces of the valley.</text>`,
      `<text x="40" y="78" fill="#566c46" font-family="sans-serif" font-size="12">Common Ground · Seed ${escape(seed)} · ${roster.length} advisors, ${regions.length} latitude wardrobes</text>`];
    regions.forEach((climate, ci) => {
      const base = 125 + ci * 600;
      parts.push(`<text x="40" y="${base}" fill="#354c3e" font-family="Georgia" font-size="25">${escape(climate.name)}</text><text x="40" y="${base + 23}" fill="#697961" font-family="sans-serif" font-size="11">${escape(climate.lat)} · Identity stays the same; clothing and landscapes change</text>`);
      roster.forEach((person, i) => {
        const x = 40 + i % 5 * 202, y = base + 40 + Math.floor(i / 5) * 260;
        parts.push(CB.advisorPortraitSVG(person, climate.id, ['calm', 'concerned', 'hopeful'][i % 3])
          .replace('<svg ', `<svg x="${x}" y="${y}" width="180" height="208" `),
          `<text x="${x + 4}" y="${y + 227}" fill="#354c3e" font-family="sans-serif" font-size="12" font-weight="bold">${escape(person.name)}</text><text x="${x + 4}" y="${y + 243}" fill="${CB.ADVISOR_BY_ID[person.id].color}" font-family="sans-serif" font-size="10">${escape(CB.ADVISOR_BY_ID[person.id].title)}</text>`);
      });
    });
    return parts.join('') + '</svg>';
  };
})(window.CityBuilder);
