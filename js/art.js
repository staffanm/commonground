window.CityBuilder = window.CityBuilder || {};

(function (CB) {
  // Shared scene colors. Climate-specific ground and water live in config.js.
  CB.ART = {
    board: 0xcbb394,
    rim: 0xf3e7cb,
    trunk: 0x9b785c,
    pine: [0x648e78, 0x789c7e, 0x527b69],
    broad: [0x96b879, 0x7ea77e, 0xadbf83, 0x87ad82],
    autumn: [0xd5a36d, 0xc38d6a, 0xe0bb7c, 0xa2ac7a],
    blossom: [0xe3b5b4, 0xe9c8bf, 0xd7b4bd],
    walls: [0xf8e8c9, 0xf2d9bf, 0xdce9d3, 0xf0d6d5, 0xfaf0d2],
    roofs: [0xcb8875, 0xa88770, 0x7c9a83, 0x87a5a9, 0xc99c7e],
    awnings: [0xd49286, 0x86afb9, 0xd9b478, 0x7fa898, 0xae9bb7],
    flowers: [0xf1d88c, 0xe8a6ac, 0xc8afd4, 0xfff5dc, 0xe5b38b],
    road: 0x858b85,
    avenue: 0x8c9788,
    window: 0xf3d79a,
  };

  // Visual rules only. Climate mechanics and terrain colors remain in config.js.
  CB.REGION_ART = {
    mediterranean: {
      trees: ['cypress', 'olive'], walls: [0xf3e7cb, 0xe7ceb0, 0xf8efda, 0xe4c6a6],
      roofs: [0xb96845, 0xca8051, 0xa95d44], leaves: [0x788b51, 0x8d9c67, 0x59744c],
      needles: [0x426b4b, 0x527653, 0x355d49], trim: 0x5b8583, stone: 0xcbb693,
      wall: 'plaster', roof: 'terracotta', roofRise: 0.34, soil: 'chalk', flowers: [0xbca3cc, 0xf2e5ad, 0xd88787],
    },
    oceanic: {
      trees: ['pine', 'oak'], walls: [0xbc7d62, 0xd6ac8a, 0xe5dfcf, 0xb48c72],
      roofs: [0x586675, 0x687a80, 0x4c6168], leaves: [0x63905c, 0x7eaa68, 0x4c7857],
      needles: [0x426e5d, 0x4e806d, 0x5d8a70], trim: 0xe5dfcb, stone: 0x9ca89c,
      wall: 'brick', roof: 'slate', roofRise: 0.61, soil: 'meadow', flowers: [0xe3c7db, 0xf5ebca, 0xcba5d6],
    },
    temperate: {
      trees: ['pine', 'oak'], walls: [0xe6cfaa, 0xe1bda5, 0xd2dbbf, 0xe9dcc6],
      roofs: [0x997355, 0x9b6150, 0x617c75], leaves: [0x799e58, 0x8caf69, 0x5e8756],
      needles: [0x457359, 0x59866a, 0x3f6656], trim: 0xf0dfbb, stone: 0xa6a292,
      wall: 'siding', roof: 'shingles', roofRise: 0.55, soil: 'meadow', flowers: [0xf0cd73, 0xd6a0ad, 0xbea6cf],
    },
    arid: {
      trees: ['palm', 'acacia'], walls: [0xd4ad79, 0xe3c598, 0xc78e62, 0xecd6ad],
      roofs: [0xc59c71, 0xb3875e, 0xd1ad7f], leaves: [0x7f8e48, 0x929e58, 0x687c43],
      needles: [0x788d50, 0x8a9b5b, 0x5f7947], trim: 0x4e8d91, stone: 0xc39765,
      wall: 'plaster', roof: 'plaster', roofRise: 0.12, soil: 'sand', flowers: [0xdec186, 0xd5a2bd, 0xead8af],
    },
    equatorial: {
      trees: ['palm', 'jungle'], walls: [0xe9d5a5, 0x8bbab0, 0xddbb8c, 0xb6cda6],
      roofs: [0x86724b, 0x9d8150, 0x5e8375], leaves: [0x347d50, 0x4c9357, 0x6da454],
      needles: [0x448958, 0x5b9b60, 0x32734e], trim: 0xe7d3a6, stone: 0x958573,
      wall: 'timber', roof: 'thatch', roofRise: 0.64, soil: 'laterite', flowers: [0xec957d, 0xe9c663, 0xc894bf],
    },
    polar: {
      trees: ['spruce', 'birch'], walls: [0xa65448, 0xd6ad64, 0x77989a, 0xd7d9ca],
      roofs: [0x4b6269, 0x687779, 0x566976], leaves: [0x91aa77, 0xa6bc86, 0x718f6b],
      needles: [0x3c695d, 0x517c6d, 0x32564e], trim: 0xf2e8d4, stone: 0x8a9b9f,
      wall: 'siding', roof: 'metal', roofRise: 0.85, soil: 'tundra', flowers: [0xc5accc, 0xe5ddbe, 0xddaab4],
    },
  };

  CB.TERRAIN_SWATCHES = { grass: 0, fertile: 1, old_forest: 2, rock: 3, water: 4, snow: 5, dry: 6, stream: 7 };
  CB.TERRAIN_ATLAS = { cell: 128, inset: 8, size: 112, columns: 4, rows: 2 };
  CB.TERRAIN_DETAIL = 3;

  // A separate stateless hash: visual variation never consumes simulation randomness.
  CB.visualHash = function (seed, x = 0, y = 0) {
    let n = (seed | 0) ^ Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return (n ^ (n >>> 16)) >>> 0;
  };

  CB.cityArt = function (climate, seed = 0) {
    const region = CB.REGION_ART[climate] || CB.REGION_ART.temperate;
    const identity = CB.visualHash(seed);
    return { ...region, identity, paletteOffset: identity % region.walls.length,
      roofOffset: (identity >>> 8) % region.roofs.length,
      // Small, coherent differences in building proportions between valleys.
      width: 0.94 + ((identity >>> 16) % 13) / 100,
      roofScale: 0.9 + ((identity >>> 20) % 21) / 100 };
  };
})(window.CityBuilder);
