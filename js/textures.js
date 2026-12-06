window.CityBuilder = window.CityBuilder || {};

(function (CB) {
  function makeCanvas(w, h, drawFn) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    drawFn(ctx, w, h);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  // Low-contrast, tintable surfaces keep the diorama readable at town scale.
  // All noise is seeded and generated locally; there are no asset requests.
  function random(seed) {
    let n = seed >>> 0;
    return () => { n = (Math.imul(n, 1664525) + 1013904223) >>> 0; return n / 4294967296; };
  }

  function grain(ctx, w, h, seed, count, contrast = 0.1) {
    const rand = random(seed);
    for (let i = 0; i < count; i++) {
      ctx.fillStyle = i % 3 ? `rgba(40,34,25,${rand() * contrast})` : `rgba(255,255,255,${rand() * contrast})`;
      ctx.fillRect(rand() * w, rand() * h, 1 + rand() * 2, 1 + rand() * 2);
    }
  }

  // Eight surface swatches in a 4 × 2 atlas, with eight-pixel wrapped gutters.
  // Gutters keep mip filtering from pulling rock into grass along tile edges.
  function terrainAtlas(region, seed) {
    const A = CB.TERRAIN_ATLAS;
    return makeCanvas(A.cell * A.columns, A.cell * A.rows, (ctx) => {
      for (let type = 0; type < 8; type++) {
        const patch = document.createElement('canvas');
        patch.width = patch.height = A.size;
        const p = patch.getContext('2d'), rand = random(seed + type * 197);
        const rocky = type === 3, sand = region.soil === 'sand', forest = type === 2;
        const chalk = region.soil === 'chalk', tundra = region.soil === 'tundra';
        p.fillStyle = type === 5 ? '#f5f7f6' : sand ? '#ece3cd' : chalk ? '#ede9d6' : tundra ? '#dfe7df' : '#e5e5d9';
        p.fillRect(0, 0, A.size, A.size);
        // Rounded patches of moss, leaf litter and sand, rather than pixel confetti.
        for (let i = 0; i < 36; i++) {
          const x = rand() * A.size, y = rand() * A.size;
          const r = 2 + rand() * (forest ? 10 : 7);
          p.fillStyle = i % 3 ? 'rgba(77,83,48,0.025)' : 'rgba(255,255,238,0.06)';
          for (const ox of [-A.size, 0, A.size]) for (const oy of [-A.size, 0, A.size]) {
            p.beginPath(); p.ellipse(x + ox, y + oy, r, r * 0.65, rand(), 0, Math.PI * 2); p.fill();
          }
        }
        grain(p, A.size, A.size, seed + type, 700, rocky || sand ? 0.1 : 0.055);
        p.lineWidth = 0.65;
        const strokes = type === 5 ? 35 : rocky ? 38 : sand || chalk ? 65 : 95;
        for (let i = 0; i < strokes; i++) {
          const x = rand() * A.size, y = rand() * A.size;
          p.strokeStyle = type === 5 ? 'rgba(126,154,166,0.08)' : rocky ? 'rgba(66,63,51,0.16)' : 'rgba(69,85,41,0.065)';
          p.beginPath(); p.moveTo(x, y);
          if (rocky) {
            p.lineTo(x + 4, y - 2); p.lineTo(x + 11, y + 1); p.lineTo(x + 14, y - 4);
          } else if (sand || type === 6 || type === 4 || type === 5) {
            p.quadraticCurveTo(x + 4, y - 2, x + 9, y);
          } else {
            p.lineTo(x + (rand() - 0.5) * 3, y - 2 - rand() * 4);
          }
          p.stroke();
          if (forest && i % 3 === 0) {
            p.fillStyle = region.soil === 'laterite' ? 'rgba(122,76,45,0.2)' : 'rgba(110,86,52,0.14)';
            p.fillRect(x, y, 3, 1.5);
          }
        }
        // Limestone chips, tundra lichen and alluvial pebbles read differently
        // even where the larger landscape colors are similar.
        if (chalk || tundra || type === 4) for (let i = 0; i < 80; i++) {
          const x = rand() * A.size, y = rand() * A.size, r = 0.6 + rand() * 1.8;
          p.fillStyle = tundra ? 'rgba(232,230,191,0.3)' : chalk ? 'rgba(255,251,222,0.4)' : 'rgba(101,108,95,0.16)';
          p.beginPath(); p.ellipse(x, y, r * 1.6, r, 0, 0, Math.PI * 2); p.fill();
        }
        // Wrap the patch into its gutter on all sides, including corners.
        const dx = (type % 4) * A.cell + A.inset, dy = Math.floor(type / 4) * A.cell + A.inset;
        ctx.save(); ctx.beginPath(); ctx.rect(dx - A.inset, dy - A.inset, A.cell, A.cell); ctx.clip();
        for (const ox of [-A.size, 0, A.size]) for (const oy of [-A.size, 0, A.size]) ctx.drawImage(patch, dx + ox, dy + oy);
        ctx.restore();
      }
    });
  }

  CB.createTextures = function () {
    const t = {};

    for (const [id, region] of Object.entries(CB.REGION_ART)) {
      t[`terrain_${id}`] = terrainAtlas(region, CB.visualHash(id.length, id.charCodeAt(0), id.charCodeAt(2)));
    }

    t.plaster = makeCanvas(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#f3efe2'; ctx.fillRect(0, 0, w, h);
      grain(ctx, w, h, 18, 3800, 0.12);
      for (let i = 0; i < 18; i++) {
        ctx.fillStyle = 'rgba(138,116,82,0.035)';
        ctx.fillRect((i * 43) % w, (i * 31) % h, 25, 10);
      }
    });
    t.stone = makeCanvas(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#e0ded1'; ctx.fillRect(0, 0, w, h);
      grain(ctx, w, h, 77, 1400, 0.12);
      for (let y = 0; y < h; y += 14) {
        ctx.strokeStyle = 'rgba(81,75,60,0.17)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(48, y + 3); ctx.lineTo(88, y - 1); ctx.lineTo(w, y); ctx.stroke();
      }
    });
    t.bark = makeCanvas(64, 128, (ctx, w, h) => {
      ctx.fillStyle = '#dfd4b8'; ctx.fillRect(0, 0, w, h);
      grain(ctx, w, h, 88, 1000, 0.18);
      for (let x = 0; x < w; x += 7) {
        ctx.fillStyle = 'rgba(65,49,32,0.18)'; ctx.fillRect(x, 0, 2, h);
      }
    });
    t.timber = makeCanvas(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#e6d9bb'; ctx.fillRect(0, 0, w, h);
      grain(ctx, w, h, 12, 1800, 0.18);
      for (let x = 0; x < w; x += 16) {
        ctx.fillStyle = 'rgba(63,47,25,0.2)'; ctx.fillRect(x, 0, 1, h);
        ctx.fillStyle = 'rgba(255,255,255,0.24)'; ctx.fillRect(x + 2, 0, 1, h);
      }
    });
    for (const kind of ['terracotta', 'slate', 'metal', 'thatch']) {
      t[kind] = makeCanvas(128, 128, (ctx, w, h) => {
        ctx.fillStyle = '#e8e4d7'; ctx.fillRect(0, 0, w, h);
        grain(ctx, w, h, 92, 1700, 0.16);
        if (kind === 'thatch') {
          const rand = random(49);
          for (let i = 0; i < 1200; i++) {
            ctx.fillStyle = i % 2 ? 'rgba(89,66,33,0.08)' : 'rgba(255,246,211,0.12)';
            ctx.fillRect(rand() * w, rand() * h, 1, 4 + rand() * 18);
          }
          return;
        }
        if (kind === 'slate') {
          for (let row = 0; row < 8; row++) for (let col = -1; col < 8; col++) {
            const x = col * 16 + (row % 2) * 8, y = row * 16;
            ctx.fillStyle = (row * 7 + col + 8) % 3 ? '#e1e4df' : '#cdd5d1';
            ctx.fillRect(x + 0.5, y + 0.5, 15, 14);
            ctx.fillStyle = 'rgba(48,63,66,0.22)'; ctx.fillRect(x, y + 14, 16, 1);
          }
          return;
        }
        for (let x = 0; x < w; x += kind === 'metal' ? 16 : 12) {
          const g = ctx.createLinearGradient(x, 0, x + 12, 0);
          g.addColorStop(0, 'rgba(40,35,25,0.22)'); g.addColorStop(0.35, 'rgba(255,255,240,0.28)'); g.addColorStop(1, 'rgba(90,65,35,0.06)');
          ctx.fillStyle = g; ctx.fillRect(x, 0, kind === 'metal' ? 2 : 12, h);
        }
        if (kind !== 'metal') for (let y = 0; y < h; y += kind === 'slate' ? 12 : 24) {
          ctx.fillStyle = 'rgba(53,42,29,0.16)'; ctx.fillRect(0, y, w, 1);
        }
      });
    }

    // 1. Warm Brick & Mortar
    t.brick = makeCanvas(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#c8c0b4'; // mortar
      ctx.fillRect(0, 0, w, h);
      const rows = 8, cols = 4;
      const rh = h / rows, cw = w / cols;
      const shades = ['#d2aa91', '#dabb9f', '#c8a188', '#d5b39a'];
      for (let r = 0; r < rows; r++) {
        const off = (r % 2) * (cw / 2);
        for (let c = -1; c <= cols; c++) {
          ctx.fillStyle = shades[(r * 3 + c + 8) % shades.length];
          ctx.fillRect(c * cw + off + 2, r * rh + 2, cw - 4, rh - 3);
        }
      }
    });

    // 2. Painted Clapboard Timber Siding (tintable via material color!)
    t.siding = makeCanvas(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#f2f0ec';
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 16) {
        const g = ctx.createLinearGradient(0, y, 0, y + 16);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.85, '#e8e4dc');
        g.addColorStop(1, '#c8c2b8');
        ctx.fillStyle = g;
        ctx.fillRect(0, y, w, 16);
      }
    });

    // 3. Stucco with Cozy Framed Windows (for Lv2 apartments & plazas)
    t.windowsWarm = makeCanvas(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#f4eee4';
      ctx.fillRect(0, 0, w, h);
      // Subtle plaster speckle
      for (let i = 0; i < 180; i++) {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(0,0,0,0.03)' : 'rgba(255,255,255,0.08)';
        ctx.fillRect((i * 37) % w, (i * 53) % h, 3, 3);
      }
      // 2x3 grid of framed windows
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 3; col++) {
          const x = 10 + col * 38;
          const y = 14 + row * 58;
          // Frame
          ctx.fillStyle = '#d7ccc8';
          ctx.fillRect(x - 2, y - 2, 26, 36);
          // Glass pane
          const g = ctx.createLinearGradient(x, y, x, y + 32);
          g.addColorStop(0, '#e8d9ae');
          g.addColorStop(1, '#a7c4c0');
          ctx.fillStyle = g;
          ctx.fillRect(x, y, 22, 32);
          // Mullion cross
          ctx.fillStyle = '#f5f5f5';
          ctx.fillRect(x + 10, y, 2, 32);
          ctx.fillRect(x, y + 14, 22, 2);
          // Sill
          ctx.fillStyle = '#8d6e63';
          ctx.fillRect(x - 3, y + 32, 28, 4);
        }
      }
    });

    // 4. Modern Glass Curtain Wall (for Lv2/3 offices & eco-towers)
    t.glassFacade = makeCanvas(128, 128, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#d9f1f2');
      g.addColorStop(0.5, '#b4dfe6');
      g.addColorStop(1, '#93c9d6');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      // Aluminum mullions
      ctx.fillStyle = 'rgba(255, 250, 235, 0.9)';
      for (let x = 0; x < w; x += 32) ctx.fillRect(x, 0, 3, h);
      for (let y = 0; y < h; y += 32) ctx.fillRect(0, y, w, 4);
      // Subtle diagonal sky reflection highlight
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.beginPath();
      ctx.moveTo(0, 40); ctx.lineTo(40, 0); ctx.lineTo(75, 0); ctx.lineTo(0, 75);
      ctx.closePath(); ctx.fill();
    });

    // 5. Roof Shingles / Terracotta Tiles (tintable!)
    t.shingles = makeCanvas(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#e5e0d8';
      ctx.fillRect(0, 0, w, h);
      for (let r = 0; r < 8; r++) {
        const y = r * 16;
        for (let c = 0; c < 8; c++) {
          const x = c * 16 + (r % 2) * 8 - 8;
          ctx.fillStyle = (r + c) % 2 === 0 ? '#ffffff' : '#e6e2dc';
          ctx.fillRect(x + 1, y + 1, 14, 14);
          ctx.fillStyle = 'rgba(0,0,0,0.06)';
          ctx.fillRect(x, y + 14, 16, 2);
        }
      }
    });

    // 6. Asphalt Grain (for roads, bridges, parking)
    t.asphalt = makeCanvas(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#d8dde2'; // neutral light so material color tints accurately
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 650; i++) {
        const x = (i * 47 + (i % 7) * 13) % w;
        const y = (i * 83 + (i % 5) * 19) % h;
        ctx.fillStyle = i % 3 === 0 ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.05)';
        ctx.fillRect(x, y, 2, 2);
      }
    });

    // 7. Cobblestone / Plaza Pavers
    t.pavers = makeCanvas(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#b9b0a2';
      ctx.fillRect(0, 0, w, h);
      for (let r = 0; r < 6; r++) {
        for (let c = 0; c < 6; c++) {
          const x = c * 22 + (r % 2) * 11 - 6;
          const y = r * 22;
          ctx.fillStyle = (r * 3 + c) % 2 === 0 ? '#ebe4d8' : '#dfd7ca';
          ctx.fillRect(x + 2, y + 2, 18, 18);
        }
      }
    });

    // 8. Water Ripple Texture
    t.water = makeCanvas(256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#e3f2ef';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 28; i++) {
        const x = (i * 59) % w;
        const y = (i * 37) % h;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + 14, y - 5, x + 28, y);
        ctx.stroke();
      }
    });
    t.water.repeat.set(8, 8);

    // 9. Foliage Leafy Texture (tintable!)
    t.foliage = makeCanvas(64, 64, (ctx, w, h) => {
      ctx.fillStyle = '#ececec';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 140; i++) {
        const x = (i * 29) % w;
        const y = (i * 41) % h;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.06)';
        ctx.beginPath();
        ctx.arc(x, y, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    return t;
  };
})(window.CityBuilder);
