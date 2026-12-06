window.CityBuilder = window.CityBuilder || {};

(function (CB) {
  // Deterministic place names, neighbors and stories; this module never changes the city.
  CB.getTileStory = function (simulation, cell) {
    const h = Math.abs((cell.x * 73856093) ^ (cell.y * 19349663) ^ (simulation.seed * 83492791));
    const pick = (arr, salt = 0) => arr[(h + salt) % arr.length];
    const nearWater = simulation._hasAdjacentTerrain(cell.x, cell.y, CB.TERRAIN.WATER, 2);

    const b = cell.building;
    const def = b ? CB.BUILDINGS[b] : null;
    // Mixed-use blocks tell the stories of homes; eco-industry parks those of industry.
    const kind = def?.zoneClass || b;

    // Nature / Parks / Old-Growth Forest wildlife sightings
    if (!b && cell.terrain === CB.TERRAIN.OLD_FOREST) {
      const sightings =
        cell.biodiversity >= 10
          ? 'Nesting owls, red squirrels, moss-covered oaks & woodland songbirds.'
          : 'Chickadees, ferns & shady ancient pines.';
      return {
        placeName: pick([
          'Whispering Grove',
          'Mossback Woods',
          'Elder Pine Stand',
          'Fernhollow Woods',
        ]),
        inhabitants: `🦉 Wildlife: ${sightings}`,
        quote:
          cell.pollution > 3
            ? '"The outer needles are stressed by nearby smog — wetlands or more trees would help."'
            : '"Quiet, cool canopy — a sanctuary for local birds."',
        upgradeInfo: null,
      };
    }

    if (def && def.isNature) {
      const bio = cell.biodiversity;
      let critters = 'Sparrows, clover bees & garden beetles.';
      if (b === 'wetland') {
        critters =
          bio >= 10
            ? 'Green tree frogs, blue herons, dragonflies & pond turtles!'
            : 'Reeds, damselflies & chorus frogs filtering runoff.';
      } else if (b === 'meadow') {
        critters =
          bio >= 8
            ? 'Monarch butterflies, bumblebees, goldfinches & wildflowers!'
            : 'Honeybees & painted lady butterflies.';
      } else if (b === 'botanical') {
        critters = 'Rare orchids, hummingbirds, mason bees & weekend strollers.';
      } else if (b === 'forest') {
        critters =
          bio >= 9
            ? 'Woodpeckers, red foxes, robins & thriving undergrowth!'
            : 'Young saplings sheltering finches and songbirds.';
      } else if (b === 'park') {
        critters = 'Joggers, picnic blankets, ducks by the fountain & shade trees.';
      }
      return {
        placeName: pick(
          ['Sunlit Glade', 'Bramble Commons', 'Willow Bend', 'Clover Sanctuary', 'Starling Green'],
          3,
        ),
        inhabitants: `🦋 Spotted here: ${critters}`,
        quote:
          cell.corridorId >= 0
            ? '"Connected to a living wildlife corridor — species move freely through here!"'
            : '"Link this space with meadows, forests, or Green Avenues to grow a wildlife corridor."',
        upgradeInfo: null,
      };
    }

    if (!def || !def.isZone) {
      // Quirky stories for Roads, Bridges, Utilities & Town Hall!
      if (def && def.isRoad) {
        const isBridge = cell.terrain === CB.TERRAIN.WATER;
        return {
          placeName: isBridge
            ? b === 'avenue'
              ? pick(['Willow Arch Eco-Bridge', 'Kingfisher Crossing', 'Fern Span'])
              : pick(['Riverbend Bridge', 'Old Mill Crossing', 'Stone Pier Bridge'])
            : b === 'avenue'
              ? pick(['Linden Promenade', 'Sycamore Way', 'Birchwood Avenue', 'Clover Boulevard'])
              : pick(['Elm Street', 'Cedar Lane', 'Mill Road', 'Oak Avenue']),
          inhabitants: isBridge
            ? '🚲 Commuters, cyclists & river breezes.'
            : '🚗 Daily commuters, delivery vans & dog walkers.',
          quirk: pick(
            [
              '🦆 A stubborn mallard family insists on crossing right here every Tuesday morning.',
              '📮 Features a bright mint-green mailbox that neighbors decorate for every solstice.',
              '🎸 A street cellist plays Bach here on sunny Friday afternoons.',
              '🌰 Squirrels have stashed roughly 400 acorns in the planters along this stretch.',
              '☕ Cyclists always wave at the bakery corner on their morning commute.',
            ],
            19,
          ),
          quote:
            cell.constructionTimer > 0
              ? '"Fresh asphalt & orange cones — traffic is inching by until crews wrap up!"'
              : b === 'avenue'
                ? '"The tree shade keeps this street 4°C cooler in summer."'
                : '"Smooth pavement keeping the town connected."',
          upgradeInfo: null,
        };
      }
      if (b === 'solar') {
        const windBonus =
          Math.max(0, cell.elevation - 1) * simulation.getClimate().windBonusPerElev;
        return {
          placeName: pick(['Suncrest Array', 'Breezehill Turbines', 'Skymeadow Power']),
          inhabitants:
            `⚡ Producing ${simulation.getPowerOutput(cell)} clean power` +
            (windBonus > 0 ? ` (+${windBonus} hill wind bonus!)` : '.'),
          quirk: pick(
            [
              '🌬️ Turbine #2 hums in a gentle B-flat whenever the valley breeze picks up.',
              '🐑 Local clover grows thick beneath the solar panels — beloved by bumblebees.',
              '🔭 Amateur astronomers use the hill beside these panels for stargazing.',
            ],
            23,
          ),
          quote:
            windBonus > 0
              ? '"Up on this ridge, the turbines barely ever stop spinning!"'
              : '"Quiet, clean sunshine powering the neighborhood."',
          upgradeInfo: null,
        };
      }
      if (b === 'water_pump') {
        return {
          placeName: pick(['Clearbrook Intake', 'Riverbend Pump House', 'Bluewater Station']),
          inhabitants: `💧 Pumping +${Math.round(simulation.getWaterOutput(cell))} water from the local aquifer.`,
          quirk:
            '🐟 Engineer Marco installed a fish-safe mesh screen so minnows swim right past unharmed.',
          quote:
            cell.ground < 0.7
              ? '"The aquifer is running low. We need rain soaking into unpaved ground upstream."'
              : simulation.getLocalWaterQuality(cell) < 70
              ? '"Polluted runoff is reaching the intake — filter it along its drainage path."'
              : '"Healthy groundwater keeps the valley supplied."',
          upgradeInfo: null,
        };
      }
      if (b === 'civic_hub') {
        return {
          placeName: pick([
            'Old Oak Town Hall & Library',
            'Valley Commons Library',
            'Clocktower Hall',
          ]),
          inhabitants: '📚 Head Librarian Ingrid & town council volunteers.',
          quirk: pick(
            [
              '🕰️ The clocktower chimes 2 minutes early — nobody has the heart to fix it.',
              '🌱 The library lends out heirloom seed packets alongside mystery novels.',
              '♟️ Three fierce chess tables run continuously under the courtyard tree.',
            ],
            29,
          ),
          quote: '"Everyone is welcome here — from story-hour toddlers to weekend gardeners."',
          upgradeInfo: null,
        };
      }
      if (b === 'bus_stop') {
        return {
          placeName: pick([
            'Maple & 3rd Bus Stop',
            'Riverview Transit Shelter',
            'Clover Line Stop',
            'Greenway Bus Bay',
          ]),
          inhabitants: `🚌 Electric neighborhood buses (+${def.transitCap} transit, ${def.transitRadius}-tile reach).`,
          quirk: pick(
            [
              '📖 Commuters swap paperbacks on the shelter bench every Friday.',
              '⏱️ Bus #4 always pauses three seconds extra if it sees someone jogging up the sidewalk.',
              '🌿 A small sedum mat on the shelter roof catches rainwater for passing bees.',
            ],
            37,
          ),
          quote: '"Easy way to cut car traffic without tearing up the street!"',
          upgradeInfo: null,
        };
      }
      if (b === 'subway') {
        const connected = simulation.stats.subwayCount >= 2;
        return {
          placeName: pick([
            'Valley Central Metro',
            'Riverfront Underground',
            'Linden Square Station',
            'Canopy Line Metro',
          ]),
          inhabitants: connected
            ? `🚇 High-capacity Metro Network (+${def.transitCap} transit, ${def.transitRadius}-tile reach)!`
            : '🚇 Single station stub — build a 2nd Subway Station to open the Metro Line!',
          quirk: pick(
            [
              '🎻 Acoustic violinist plays near the ticket turnstiles during evening rush.',
              '🎨 Platform tiles feature a hand-glazed ceramic mural of local valley birds.',
              '🚲 40 bicycle parking racks outside are packed every sunny morning.',
            ],
            41,
          ),
          quote:
            cell.constructionTimer > 0
              ? '"Tunnel boring machines are shaking the block — noisy now, transformative once open!"'
              : connected
                ? '"Gliding under the river in 90 seconds — who needs a parking spot?"'
                : '"Waiting for a second station so trains can start running!"',
          upgradeInfo: null,
        };
      }
      if (b === 'parking') {
        return {
          placeName: pick([
            'Elm Street Surface Lot',
            'Central Asphalt Lot',
            'Commuter Parking Bay',
          ]),
          inhabitants: `🅿️ +${def.parkingCap} car parking spaces for a car-dependent town.`,
          quirk: pick(
            [
              '☀️ Asphalt radiates noticeable heat on sunny afternoons.',
              '🚗 Shoppers appreciate the space, though neighbors wonder if a Bus Stop or Subway could replace it with a park.',
            ],
            43,
          ),
          quote: '"Keeps car commuters moving, at the cost of greenery & stormwater runoff."',
          upgradeInfo: null,
        };
      }
      if (b === 'parking_garage') {
        return {
          placeName: pick(['Spiral Deck Garage', 'Downtown Mobility Deck', 'Terrace Parkade']),
          inhabitants: `🏗️ +${def.parkingCap} multi-deck parking spaces for high-density districts.`,
          quirk: pick(
            [
              '⚡ Features solar-shaded EV chargers on the top deck and a tiny espresso cart by the exit.',
              '🚗 Frees up 2 extra city blocks compared to surface asphalt lots.',
            ],
            47,
          ),
          quote:
            '"Much more compact than sprawl lots — though a Subway Station still keeps the air cleaner!"',
          upgradeInfo: null,
        };
      }
      if (b === 'hydro') {
        const site = simulation.getHydroSite(cell);
        return {
          placeName: site.head >= 3 ? 'Gorge Dam Power Station' : 'River Hydro Station',
          inhabitants: `⚡ Producing ${simulation.getPowerOutput(cell)} power: head ${site.head} gives ×${def.headPower[site.head]}, reservoir ${Math.round(site.reservoir * 100)}% (water depth ${site.depth.toFixed(2)}).`,
          quirk: site.head <= 1
            ? '🐟 The valley floor gives little head. A creek gorge under a peak gives up to 2.2 times the power.'
            : '🐟 The fish ladder beside the dam is busy every spring.',
          quote: site.reservoir < 1
            ? '"The water is low. Output comes back when the river rises."'
            : '"Full reservoir, steady turbines."',
          upgradeInfo: null,
        };
      }
      if (b === 'coal') {
        return {
          placeName: 'Ironworks Thermal Station',
          inhabitants: `⚡ High output (+${simulation.getPowerOutput(cell)} Power), heavy coal smoke.`,
          quirk:
            '🧤 Operators keep a potted fern on the control desk hoping the town transitions to wind soon.',
          quote: '"Keeping the lights on, though the neighbors aren\'t fond of the smokestacks."',
          upgradeInfo: null,
        };
      }
      return null;
    }

    // Vacant Zoned Lot
    if (cell.level === 0) {
      return {
        placeName:
          kind === 'residential'
            ? 'Sunny Residential Plot'
            : kind === 'commercial'
              ? 'Market Corner Plot'
              : 'Workshop Lot',
        inhabitants: 'No one has moved in yet.',
        quote: cell.statusNote.startsWith('Attractive')
          ? '"Looks like a wonderful spot — folks are already touring the lot!"'
          : `"Waiting on the city: ${cell.statusNote.replace(/^Vacant \(|\)$/g, '')}."`,
        upgradeInfo: null,
      };
    }

    // Abandoned Building
    if (cell.abandoned) {
      return {
        placeName: pick(['Quiet Cottage', 'Shuttered Shop', 'Silent Workshop'], 5),
        inhabitants: '🏚️ Former occupants moved away.',
        quote: '"Fix power, water, roads, taxes, or smog and new neighbors will gladly renovate!"',
        upgradeInfo: null,
      };
    }

    // Occupied Residential / Commercial / Industrial
    let placeName = '';
    let inhabitants = '';
    if (kind === 'residential') {
      if (cell.level === 1) {
        placeName = pick([
          'Maple Cottage',
          'Fernwood Nook',
          'Clover House',
          'Birch Lane Cottage',
          'Acorn Home',
          'Larkspur Cottage',
        ]);
        inhabitants = pick(
          [
            'Maya & Leo Alvarez — tending a rosemary & tomato patch.',
            'Nils Lindqvist — woodcarver & early-morning birdwatcher.',
            'Priya & Arun Nair — botanical illustrator & tea lover.',
            'Hannah & Sam Brooks — baking cinnamon rolls on Sundays.',
            'Tessa Morales — ceramicist with three sunny window boxes.',
            'Kenji Sato — bicycle commuter & backyard beekeeper.',
          ],
          7,
        );
      } else if (cell.level === 2) {
        placeName = pick([
          'Willow Courtyard',
          'Linden Terrace',
          'Alder Flats',
          'Juniper Walk',
          'Cedar Apartments',
        ]);
        inhabitants = pick(
          [
            '32 neighbors — including Clara Okafor (baker), the Sato family & two balcony cats.',
            '32 neighbors — sharing a courtyard pergola, tool library & herb planters.',
            '32 neighbors — teachers, florists & cyclists who wave from every balcony.',
            '32 neighbors — weekend potlucks under the courtyard trees.',
          ],
          11,
        );
      } else {
        placeName = pick([
          'Sunleaf Eco-Terrace',
          'Canopy Commons',
          'Verdant Spire',
          'Solstice Gardens',
        ]);
        inhabitants =
          '68 residents sharing a rooftop apple orchard, rainwater garden & community beehives.';
      }
    } else if (kind === 'commercial') {
      if (cell.level === 1) {
        placeName = pick([
          'Bramble Corner Bakery',
          'Moss & Mug Café',
          'Thistle Bookshop',
          'Honeycomb Florist',
          'Sprout Grocer',
        ]);
        inhabitants = pick(
          [
            'Run by Samira Haddad — famous for warm sourdough & wildflower honey buns.',
            'Run by Owen & Maeve — pour-over coffee and secondhand paperbacks.',
            'Run by Elena Rossi — fresh local greens & potted ferns.',
            'Run by Devon Park — neighborhood bike repair & herbal iced tea.',
          ],
          13,
        );
      } else if (cell.level === 2) {
        placeName = pick([
          'Riverstone Market Plaza',
          'Greenbough Arcade',
          'Meadowlark Exchange',
          'Sunbeam Plaza',
        ]);
        inhabitants =
          '26 staff across an artisan bakery, refill grocer, indie bookshop & sunny terrace café.';
      } else {
        placeName = pick([
          'Sylva Biophilic Hub',
          'Glasshouse Collective',
          'Canopy Innovation Center',
        ]);
        inhabitants =
          '55 people in green-architecture studios, a sunlit conservatory bistro & local co-op.';
      }
    } else {
      if (cell.level === 1) {
        placeName = pick([
          'Oak & Iron Workshop',
          'Hearthstone Joinery',
          'Riverbend Foundry',
          'Timber & Gear Works',
        ]);
        inhabitants = '14 craftspeople & machinists building local goods.';
      } else if (cell.level === 2) {
        placeName = pick(['Clearwater Craft Works', 'Sunframe Assembly', 'Linden Modular Works']);
        inhabitants = '32 makers crafting solar frames, electric cargo bikes & timber panels.';
      } else {
        placeName = pick([
          'Verdant Eco-Tech Lab',
          'Mycelium Materials Studio',
          'Helios Clean-Tech',
        ]);
        inhabitants =
          '62 engineers pioneering biodegradable packaging & zero-emission battery tech.';
      }
    }

    // Cozy contextual quote
    let quote = '';
    if (cell.disruption >= 3.0) {
      quote =
        kind === 'commercial'
          ? '"Roadwork and scaffolding next door slowed our foot traffic today — hoping the dust settles soon!"'
          : '"The jackhammers & trucks next door rattled our teacups all morning! Pace the building, Mayor!"';
    } else if (!cell.roadAccess) {
      quote =
        '"We have power, but we really need a road touching our lot so folks & deliveries can reach us!"';
    } else if (!cell.powered || !cell.watered) {
      quote = '"Hoping the city hooks up full power & clean water soon!"';
    } else if (kind !== 'industrial' && cell.pollution > 4.0) {
      quote =
        '"The air feels hazy today — planting Native Forests or Wetlands nearby would really help."';
    } else if (cell.level === 3) {
      quote =
        '"Living and working surrounded by rooftop trees and birdsong — we never want to leave!"';
    } else if (cell.level === 2) {
      quote = nearWater
        ? '"With the river breeze and rising neighborhood charm, we expanded upstairs!"'
        : '"Life has been so lovely on this street that we grew into a cozy second story!"';
    } else if (cell.greenery >= 3.0) {
      quote = '"We love the leafy view and hearing songbirds outside the window every morning."';
    } else if (nearWater) {
      quote = '"Evening strolls along the riverbank make this our favorite corner of town."';
    } else {
      quote =
        '"Settling in nicely! A nearby park or tree-lined avenue would make this block shine."';
    }

    // The checklist presents the exact rules used by monthly growth.
    const checks = simulation.getZoneUpgradeChecks(cell).map((check) => {
      const format = {
        utilities: () => 'Road, power & water',
        civic: () => 'Build a Town Hall & Library in city',
        landValue: () => `Land Value ≥ ${check.required} (now ${Math.round(check.current)})`,
        greenery: () => `Greenery ≥ ${check.required} (now ${check.current.toFixed(1)})`,
        pollution: () => `Clean air < ${check.required} smog (now ${check.current.toFixed(1)})`,
      };
      return { ok: check.ok, text: format[check.id]() };
    });
    const upgradeInfo = {
      header:
        cell.level === 3
          ? '✨ Max Level — Thriving Solarpunk Tier!'
          : `To grow to Level ${cell.level + 1}:`,
      checks,
    };

    const quirkPool =
      kind === 'residential'
        ? [
            '🐈 Neighborhood mascot: a three-legged ginger cat named Barnaby naps on the warm steps.',
            '📚 Little Free Library out front currently holds 12 mysteries & a sourdough starter guide.',
            '🌻 Won "Best Window-Box Lavender" at last year\'s valley street fair.',
            '🥧 Acoustic guitar jam every Thursday at 7pm — neighbors trade rhubarb pie.',
            '🚲 Four cargo bikes parked out front, zero traffic complaints.',
            '🦉 A tiny wooden owl house hangs under the eaves (occupied since spring!).',
            '🍅 Famous on the block for giving away baskets of cherry tomatoes in August.',
          ]
        : kind === 'commercial'
          ? [
              '🥐 The morning cardamom-bun smell drifts two blocks down the street.',
              '🐶 Keeps a ceramic water bowl & biscuit jar by the door for passing dogs.',
              '📋 Corkboard inside is covered in lost-cat flyers, piano lessons & plant swaps.',
              '🪴 Trades a free espresso for any customer who brings in a rooted plant cutting.',
              '🎵 Plays soft vinyl jazz whenever it rains in the valley.',
            ]
          : [
              '🔧 Fixes neighborhood lawnmowers & bikes for free on Saturday mornings.',
              '🐝 Keeps two painted beehives on the sunny south loading dock.',
              '🪵 Offcut cedar scraps are donated to local woodcarvers & schools.',
              '☕ Runs on a 1978 espresso machine that everyone swears makes the best cup in town.',
            ];

    const quirk = pick(quirkPool, 31);

    return { placeName, inhabitants, quirk, quote, upgradeInfo };
  };

  // Valley names. The patterns are place-name habits from many languages, put into English:
  // "White Ford" (Slavic Belgorod style), "Under the Lindens" (German), "Lake's End" (Finnish),
  // "Valley of the Cranes" (Arabic and Spanish "of the" names), "Clear Water" (Chinese, Japanese),
  // "Bishop's Meadow" (German, Swedish owner names), "Seven Springs" (Turkish, Persian numbers).
  const NAME_WORDS = {
    common: {
      quality: ['White', 'Green', 'Clear', 'Quiet', 'Long', 'Broad', 'Deep', 'Golden', 'New', 'Old', 'Upper', 'Lower', 'Little', 'Great', 'Bright', 'Still'],
      thing: ['Stone', 'Mill', 'Heron', 'Crane', 'Willow', 'Reed', 'Swallow', 'Otter', 'Honey', 'Salt', 'Bell', 'Lantern'],
      plural: ['Cranes', 'Herons', 'Swallows', 'Willows', 'Bees', 'Bells', 'Lanterns', 'Storks', 'Reeds'],
      feature: ['Ford', 'Bridge', 'Meadow', 'Brook', 'Water', 'Field', 'Hill', 'Bend', 'Village', 'Market', 'Garden', 'Spring', 'Crossing', 'Shore', 'Haven'],
      owner: ['Miller', 'Shepherd', 'Bishop', 'Ferryman', 'Weaver', 'Potter', 'Beekeeper', 'Fisher', 'Smith', 'Widow', 'Monk', 'King', 'Queen'],
      owned: ['Rest', 'Bridge', 'Meadow', 'Garden', 'Well', 'Ford', 'Home', 'Field', 'Landing'],
      number: ['Two', 'Three', 'Five', 'Seven', 'Nine', 'Twelve', 'Forty'],
      counted: ['Springs', 'Bridges', 'Mills', 'Stones', 'Brothers', 'Sisters', 'Wells'],
      where: ['Under', 'Among', 'Beside', 'Between', 'Beyond'],
      ending: ["Lake's End", "River's Mouth", "Forest's Edge", "Valley's Head", "Water's Edge", "Field's End", "Road's End", "Hill's Foot", "Marsh Side", "Riverside Market"],
    },
    temperate: {
      thing: ['Birch', 'Linden', 'Alder', 'Oak', 'Beech', 'Elm', 'Hazel', 'Apple', 'Cherry', 'Stork', 'Hare', 'Barley', 'Rye'],
      plural: ['Lindens', 'Birches', 'Oaks', 'Alders', 'Apple Trees', 'Cherry Trees'],
      feature: ['Dale', 'Grove', 'Orchard', 'Heath', 'Marsh', 'Mill Pond'],
    },
    arid: {
      quality: ['Red', 'Dry', 'Sunlit', 'Windy'],
      thing: ['Tamarisk', 'Fig', 'Olive', 'Almond', 'Date Palm', 'Juniper', 'Thyme', 'Gazelle', 'Falcon', 'Camel', 'Sand'],
      plural: ['Falcons', 'Olive Trees', 'Fig Trees', 'Tamarisks', 'Gazelles', 'Winds', 'Stars'],
      feature: ['Well', 'Oasis', 'Wadi', 'Steppe', 'Plain', 'Gate', 'Caravan Rest', 'Cistern'],
    },
    equatorial: {
      quality: ['Warm', 'Misty', 'Emerald', 'Rainy'],
      thing: ['Banyan', 'Mango', 'Bamboo', 'Lotus', 'Jasmine', 'Cinnamon', 'Kingfisher', 'Hornbill', 'Egret', 'Rice', 'Monsoon', 'Orchid'],
      plural: ['Banyans', 'Mango Trees', 'Kingfishers', 'Egrets', 'Fireflies', 'Orchids', 'Lotus Flowers', 'Rains'],
      feature: ['Terrace', 'Lagoon', 'Delta', 'Paddy', 'Landing', 'Grove', 'Pond'],
    },
    polar: {
      quality: ['Frost', 'Pale', 'North', 'Silver', 'Winter'],
      thing: ['Spruce', 'Pine', 'Larch', 'Rowan', 'Reindeer', 'Elk', 'Ptarmigan', 'Salmon', 'Cloudberry', 'Lingonberry', 'Snow', 'Aurora'],
      plural: ['Pines', 'Spruces', 'Reindeer', 'Northern Lights', 'Ravens', 'Swans', 'Larches'],
      feature: ['Fell', 'Fjord', 'Bay', 'Bog', 'Moor', 'Rapids', 'Tarn', 'Ridge'],
    },
  };

  // `random` returns a number in [0, 1); tests pass a fixed sequence.
  CB.generateValleyName = function (climateId, random = Math.random) {
    const local = NAME_WORDS[climateId] || NAME_WORDS.temperate;
    const word = (kind) => {
      const pool = [...(NAME_WORDS.common[kind] || []), ...(local[kind] || []), ...(local[kind] || [])];
      return pool[Math.floor(random() * pool.length)];
    };
    const patterns = [
      () => `${word('quality')} ${word('feature')}`,
      () => `${word('thing')} ${word('feature')}`,
      () => `${word('thing')} ${word('feature')}`,
      () => `${word('quality')} ${word('thing')} ${word('feature')}`,
      () => `${word('feature')} of the ${word('plural')}`,
      () => `${word('where')} the ${word('plural')}`,
      () => `${word('owner')}'s ${word('owned')}`,
      () => `${word('number')} ${word('counted')}`,
      () => (random() < 0.5 ? word('ending') : `${word('quality')} ${word('ending')}`),
    ];
    return patterns[Math.floor(random() * patterns.length)]();
  };
})(window.CityBuilder);
