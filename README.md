# Common Ground

A small, offline ecological city builder. Open `index.html` in a browser with WebGL enabled. There is no build step, network dependency, or runtime package installation. Three.js is bundled in `vendor/`.

## Where to change things

| File | Owns |
| --- | --- |
| `js/config.js` | Buildings, prices, upgrade prices, zone growth gates, tax defaults, policies, climates and milestones. Tool descriptions derive capacity figures from these records. |
| `js/art.js` | Shared colors, six regional material/vegetation palettes, terrain atlas layout and deterministic city appearance. Climate ground/water colors belong to the climate records. |
| `js/overlays.js` | Grouped map views, color scales, companion readings, legend samples and legacy layer aliases. |
| `js/environment.js` | Persistent water, groundwater, snow, heat, soil recovery, habitat services and reserve visitor pressure. |
| `js/advisors.js` | Ten advisor roles, monthly evidence snapshots, alert thresholds, hysteresis, escalation, cooldowns and saved report history. |
| `js/advisor-portraits.js` | Seeded SVG character generator, latitude wardrobes, expressions and vector contact-sheet export. |
| `js/advisor-panel.js` | Council roster, report filters, illustrated briefings and map/budget navigation. |
| `js/simulation.js` | City state, placement, monthly economics, utilities, habitat connectivity, growth and save serialization. Growth checks and power output are shared with the inspector. |
| `js/stories.js` | Place names, neighbors, wildlife sightings and inspector narratives. Reads city state without changing it. |
| `js/scene-batches.js` | Spatial batches for static opaque model parts. Preserves vertex colors, texture coordinates and shadows; glass and animated parts stay separate. |
| `js/renderer3d.js` | Terrain, models, camera and animation. Building models use a common `(group, context)` interface. Replaced tile geometry/materials are disposed; shared textures remain owned by the renderer. |
| `js/textures.js` | Seeded procedural canvas textures: regional terrain atlases, plaster, stone, bark, timber, slate, terracotta, thatch, metal and shared building surfaces. |
| `js/ui.js` | Dialog lifecycle, focus handling and selected-button states. |
| `js/storage.js` | Saved valleys in browser storage: one list of valleys (name, date, size) and one key per valley. `main.js` saves the open valley every game month, when the page is hidden or closed, and before another valley opens. Storage failures are handled without stopping play. |
| `js/main.js` | Input and coordination between simulation, rendering and UI. `_refreshCity()` clears transient state after creating/loading a city. |
| `style.css` | UI theme tokens, component styles and responsive layouts. |

Classic scripts share the `window.CityBuilder` namespace; their dependency order is declared in `index.html`. Keep shared rules in their owning module rather than repeating them in interface text or models. Versioned environmental layers round-trip without advancing time. Legacy 7- and 9-field cells migrate to clean water and recharged soil; corrupt saves are rejected before replacing the current city.

Older water-flow calculations could leave a negative pollutant residue of a few floating-point rounding units after a tile drained. The loader normalizes saved water-pollution values from −1e−12 through zero to zero, preserving the rest of the valley. Larger negative values and invalid values in other fields remain rejected. Transport now divides the transferred water by the available water before multiplying by pollutant mass, so draining a whole tile transfers exactly its available pollution. `tests/environment.test.cjs` covers this recovery and the full-drain regression.

## Checks

Run `node --test tests/*.test.cjs` for all tests, or run an individual file with Node. Tests use Node's built-in runner and the bundled Three.js, with no additional dependencies. They cover simulation/save behavior, shared rules and descriptions, every building model, overlays, camera framing, geometry/material disposal, advisor triggers, cooldowns, recovery, portrait variation and interface controller behavior. `tests/roads.test.cjs` covers diagonal road/bridge connections, traffic topology, corner access, road drag previews, pricing and cancellation. Scene checks exercise real Three.js objects without creating a WebGL context; interface doubles do not replace browser layout checks.

Optional: `node tests/advisors-browser.cjs` uses a local Chrome binary to check automatic briefings, pausing, map/budget links, filters, keyboard focus, 390px layouts and the portrait gallery. It uses `file://` URLs and Chrome's debugging pipe, without a server or npm dependencies. Set `CHROME_PATH` if Chrome is not at `/usr/bin/google-chrome`. The browser must be allowed to create its own IPC sockets; restrictive sandboxes may prevent it from launching.

`node tests/setup-browser.cjs` checks the setup dialog at 15 desktop, phone and landscape viewport sizes, with every climate and both 0 and 100 saved games. It checks for overflow and controls outside the dialog, and saves screenshots to `/tmp/citybuilder-setup`. It has the same Chrome requirements. `tests/setup.test.cjs` checks that compact selectors and desktop cards share their choices, and that saved-game selection, opening and deletion still work. Linux screenshots need a color emoji font such as Ubuntu's `fonts-noto-color-emoji` package; the interface includes platform emoji font fallbacks.

The setup dialog welcomes players with a village illustration and separates new and saved games. Small or short windows use native map-size and climate selectors; larger windows show choice cards and a description of the selected climate. The illustration shrinks on phones, and very short windows omit the welcome panel and climate description to keep the controls visible. Saved games use a selector so the number of saves does not change the dialog height.

Dialogs pause the simulation. On narrow screens, the **Valley** button shows planning and ecology panels. The build tray scrolls horizontally when a category does not fit. `main.js` measures the top bar and the build tray and passes them to `renderer.setViewInsets`, so the board is framed in the free band between them.

With Inspect selected, a click opens a tile and a drag pans the view. Right-drag, middle-drag and Shift+drag pan with any tool.

Roads and Green Avenues preview a continuous route from the pressed tile to the cursor, including 45° diagonals. Release to build the route at the displayed total price; Escape cancels. A blocked or unaffordable drag builds nothing. Existing roads can join a route without being charged again, and the Avenue tool charges the upgrade price on ordinary roads. Diagonal roads and bridges connect visually and carry traffic; lots touching a road at an edge or corner receive road access, subject to damage and elevation limits. Filled road corners keep their existing bends rather than adding diagonal shortcuts. These connections are derived from neighboring tiles, so existing saves need no migration.

## Valley advisors

The **Council** button opens a cast of ten named advisors and up to 24 reports, retaining the latest report about each active concern. Water, ecology, energy/climate, transport, finance, community, business, land/food, emergency and tourism advisors explain measured pressures in plain language. Each report includes dated evidence, a recommendation and a link to the relevant map layer and affected tile, or to the budget. Clicking an advisor filters the inbox; cleared concerns remain in the history.

The council reviews the city at the end of each month. Low thresholds and sharp declines trigger reports, while hysteresis prevents small fluctuations from clearing and retriggering a concern. A stable problem stays quiet; worsening conditions can be reported again after six months, and a higher severity can break through the cooldown. The highest severity is remembered until recovery. Automatic briefings normally appear at most once every three months, with urgent reports eligible once a month. Reading pauses the clock through the normal dialog lifecycle. Turn off **Pop up new briefings** to use the inbox instead; reports continue to arrive. Alerts do not interrupt a map drag or another dialog.

Disasters use a quieter policy: small fires and floods update the Council and recent-damage list without popups or monthly disaster toasts. Recurrences within six months update the same report, retaining its read state even after a quiet month. Stable ongoing incidents keep their locations and dates current. Major incidents (large affected areas or heavily damaged infrastructure) can interrupt, with a shared six-month interval for fire and flood briefings; reading one manually also starts this interval. The interval survives saving and loading, and older council saves infer it from reports already reviewed.

Flood and fire reports save every affected tile; floods also record peak water depth. **Show N flooded/burned tiles** opens a guide on the regular map, zooming to the worst site with a yellow outline. Previous/Next inspect individual sites; **All** fits them together. Nearby buildings and trees are temporarily hidden so an affected road remains visible; **Show surroundings** restores them, and closing the guide restores the full scene. The banner dates the report and shows the actual building name, coordinates, peak depth or current soil-water/fire-risk readings. Detailed local explanations open by default on desktop and are expandable on phones. Map notifications flow below the controls in a shared notice area. Older reports can highlight only their one saved target, if present.

Flood guidance separates immediate recovery from prevention: water below the damage threshold needs no removal, and existing damage recovers automatically if no further incident occurs. Widespread reports explicitly call for district planning and explain that one marsh will not protect the whole area. The guide offers **Plan wetland** on an affordable, empty grass/meadow plot within six cardinal steps on a level or uphill route. **Plan absorbent road upgrade** can retrofit an existing upstream road, or the affected road itself, to a Green Avenue without breaking its connection. These are local runoff reductions, not guaranteed flood protection. When neither fits, advice distinguishes lack of money from lack of space and explains the redevelopment trade-off: clearing a vacant/abandoned zone for storage, relocating an exposed building, or clearing, raising and rebuilding a repeatedly flooded lot. Raising ground can redirect water onto neighbours.

For fire prevention, wetland searches remain within three steps; **Plan shade trees** may also be offered on a moist, open, upwind or uphill adjacent plot. No plan clears an existing building, forest or protected plot. Each plan is priced and rechecked when selected, pauses the clock, selects its construction tool and highlights the suggested plot; money is spent only when the player places it. Escape cancels the preview. The explanations distinguish current conditions from recorded damage and explain why street trees on Green Avenues can burn. Wetlands require rain/runoff; shade trees consume groundwater. Recovered fire sites do not propose needless construction.

The regular map shows recent incidents as part of the landscape. Flooded lots have irregular pools and damp soil, with gentle water ripples; dry sites retain only the damp soil. Burned sites have soft ash patches and sparse, charred foliage. Small flickering flames and drifting smoke appear in the month of the fire, followed by fading burn scars. Effects respect the terrain and building depth, and historical reports locate their sites with subtle ground-level corner highlights. There are no floating pins or symbols.

Each monthly incident remains visible for three game months, independently of advisor cooldowns; repeated incidents on the same tile refresh its date. Click **Recent damage** to fit all affected areas, or **Flooded** / **Burned** to open that type's site guide. On phones, the planning panels close to reveal the centered map. The legend counts affected tiles, and selecting a tile shows dated damage in the inspector. Recent locations are saved with the valley. Overlays hide the landscape effects while report highlights remain visible. Switching valleys clears the previous valley's effects. Saves made before recent-incident recording start collecting effects with their next incidents. Viewing an old report does not re-create water or flames that have disappeared.

`tests/incident-advice.test.cjs` covers recurring and major-disaster briefing cadence, saved intervals, stable updates, local avenue/flood advice, feasible plans and reversible cutaways. The Chrome incident checks also stage an avenue fire and place a suggested wetland through real pointer input; guide and plan screenshots are saved to `/tmp/citybuilder-hands-on-avenue.png` and `/tmp/citybuilder-hands-on-plan.png`.

`tests/flood-locations.test.cjs` checks both incident types, saved locations, expiry, validation, effects geometry/disposal, aging and city changes; `node tests/flood-browser.cjs` checks natural effects on the regular map, shader compilation, fire/flood map buttons, inspector, navigation, reloads and phone layout in Chrome. Fresh incidents and their aftermath are captured in `/tmp/citybuilder-incidents-natural.png` and `/tmp/citybuilder-incidents-aftermath.png`. All effects use geometry and shaders without image assets or emoji fonts.

Ecology warnings require a meaningful loss from the valley's observed condition: an 8-point decline in a low Nature or species score, a sharp monthly Nature decline, or losing more than a quarter of the largest corridor (at least 6 tiles). A naturally low starting score is not a new crisis. Saved reference measurements retain cumulative losses across months and reloads, and rise when habitat improves. Recovery uses a smaller 4-point deficit and a corridor threshold of 85% to avoid repeated threshold alerts. Reports name the declining measure and show the reference values. Older saves without these references start from their current and previous measurements.

Ecological air pollution uses the pollution field averaged over the whole valley, while the effects of cars, coal and parking scale with the developed land share. Local pollution and its service costs still use the built-up area. This keeps a small settlement's dirty tiles from implying that all untouched habitat is equally polluted; water-quality damage, habitat removal and larger pollution footprints still lower ecological scores.

Reports, previous measurements, read state, cooldowns and the popup preference are saved with the valley. Saves without council data start with a fresh council. Portraits use a separate deterministic seed and never consume the simulation's random numbers. Every valley gets ten distinct names and varied faces, skin tones, ages, hairstyles, glasses, facial hair and accessories. Latitude changes practical clothing, hats and scenery, while preserving identity. Expressions reflect concerns or recovery. Everything runs offline; no image service, API key or model download is involved.

Open [the interactive portrait gallery](assets/advisors-gallery.html) to try seeds and download a vector contact sheet. [The sample portrait sheet](assets/advisors-preview.png) shows all ten advisors at six latitudes. Each region has its own landscape and wardrobe palette; the SVG export sizes itself to include every region. `CB.createAdvisorRoster(seed)`, `CB.advisorPortraitSVG(person, climate, mood)` and `CB.advisorContactSheetSVG(seed)` also expose the generator for extensions.

## Map layers

The planning menu has ten views, including the normal landscape. Four combine related readings:

| View | Ground color | Additional readings |
| --- | --- | --- |
| Water cycle | Brown to teal: depleted to stored groundwater | Larger pools mean deeper surface water; brown to blue pool color means polluted to clean water. Denser white stripes mean more snow awaiting thaw. Snow remains separate from liquid water. |
| Heat & air | Blue through neutral cream to red: local heat | Denser dark stripes mean more air pollution. |
| Greenery & wildlife | Tan to green: greenery | More gold dots mean greater biodiversity, including aquatic habitat. |
| Transit & parking | Tan to teal: transit access | Larger red corners mean more drivers without parking in reach. |

Every combined view has separate legend samples and exact hover/selected-tile readings. Graphic scales saturate at their catalog maxima; numerical readings retain the full values. Map colors are unlit so lighting and building shadows cannot be mistaken for another measurement. Planning views hide zones and vegetation to expose the readings, while roads and service infrastructure remain visible. Rendering and changing layers never advance the simulation.

Former individual layer IDs remain aliases, so saved advisor reports open the corresponding grouped map. `tests/overlays.test.cjs` checks independent readings, alias migration, terrain alignment, stable buffers and resource disposal. `node tests/overlays-browser.cjs` checks the four shaders in Chrome, hover readings, old links, phone legends and screenshots in `/tmp/citybuilder-overlays`. It uses the same Chrome setup as the other browser checks.

## Rendering performance

Run `node tests/performance.cjs` to profile a synthetic 4,352-citizen town. It reports visible mesh counts and CPU time for unchanged, seasonal and edited scenes. These are scene/CPU measurements, not GPU frame-rate measurements.

Static models are merged by compatible material into 8×8 tile chunks. Editing a tile rebuilds its chunk. Seasonal foliage colors update in place. Terrain geometry and the road graph refresh only when their inputs change; power/water flags do not rebuild models. The scene keeps static world matrices and shadow maps between edits; vehicles use unshadowed moving models. Animated turbines, wildlife and glass keep their normal behavior.

The existing Three.js engine also renders the regional art. Mediterranean towns have plaster walls, terracotta roofs, olives and cypresses; maritime towns use warm brick and slate among oaks and pines. Temperate valleys have timber cottages and mixed woodland. The steppe has adobe-style parapets, shaded pergolas, acacias and date palms. Tropical homes have raised verandas and thatched roofs among palms and jungle canopies. Fjord towns use colored timber, steep metal roofs, spruce and birch.

`CB.cityArt(climate, seed)` and `CB.visualHash(seed, x, y)` derive local palettes, proportions and model variations without consuming simulation randomness. City identity is covered by the existing saved seed; no save migration is needed. Soil, rock, leaf litter, streambeds, dry ground and snow use a shared, guttered 512×256 terrain atlas per climate. Landscape colors blend at shared corners; map overlays use exact legend colors and disable the terrain texture. Textures are generated once per renderer and survive tile edits and valley changes.

The visible heightfield samples a cubic surface at three subdivisions per tile, with shared normals for smooth hills and rounded banks. Riverbeds are anchored to water tile centers so narrow mountain channels remain visibly connected. This does not change simulation elevations or water flow. Buildings, picking and the planning grid follow the displayed surface; land grid lines stop at the waterline. Terrain color and texture buffers update only when their inputs change.

Palette colors are converted from sRGB to linear light to match the canvas textures and the renderer's sRGB output. Seasonal foliage uses the same conversion as newly created trees. Directional sunlight and softer ambient light give roofs, facades and tree canopies readable depth.

The interface uses a forest-green header, warm cream panels, leaf-green selections and restrained teal, clay and golden accents. Theme tokens live at the start of `style.css`; advisor role colors belong to `advisors.js`, and portrait landscape/wardrobe colors belong to `advisor-portraits.js`.

Run `node tests/regional-art.test.cjs` for all-region model checks, deterministic save/load appearance, same-size city replacement, terrain swatch changes, overlay colors, palm visibility and seasonal color consistency. Run `node tests/render-browser.cjs` to capture actual WebGL gameplay at landscape, town and close-up scales in every climate, plus a second city seed, autumn, polar winter, an overlay, perspective view and a narrow viewport. It also checks inspection and road placement through real mouse input. Captures and GPU draw statistics go to `/tmp/citybuilder-renders` (override with `RENDER_OUTPUT`); `CHROME_PATH` selects Chrome. `RENDER_CLIMATES=mediterranean,polar` selects a subset; `RENDER_QUICK=1` skips the extended scenarios. This browser check requires permission to create local IPC sockets, as does the advisor browser check.

## Economy

`CB.ECONOMY` in `js/config.js` owns monthly local service rates for health, education and sanitation. The rate rises with building level: $0.35 / $0.50 / $0.65 per resident and $0.12 / $0.35 / $0.55 per job for levels 1 / 2 / 3. Only occupied, active zones incur these costs. Infrastructure retains its catalog upkeep.

Ordinances have a base cost and an additional cost per resident or job, configured in `CB.POLICIES`. The budget displays the actual monthly bill and pricing formula. A small town can balance ordinary taxes; minimum taxes and every ordinance leave far less room for expansion.
A new valley starts with $3,600 to $5,200 (`startMoney` per climate), enough for one pump, one power source, a short road and about a dozen zones. Other money rules:

- **Taxes.** Each point above the default rate lowers happiness and demand. At `highTaxRate` (12%) occupants start to leave and no one moves in.
- **Farmland.** A farm grows $3 of produce a month (×1.5 on fertile soil, less in smog). Produce only earns money when residents buy it, up to $0.15 per resident.
- **Regional aid.** While the treasury is under $300, aid lifts the monthly balance to +$60 (at most $250 of aid), so a broke valley does not sink further. Money for a missing pump or power source comes from the bulldoze refund.
- **Bulldoze refund.** Removing an empty or abandoned lot, a road or a planting returns 50% of its price (`bulldozeRefundShare`) minus the $15 clearing fee. A building that wears (see below) returns that share when new and nothing after 8 years of wear. Its removal then also costs disposal, up to 120 months of its catalog upkeep (`disposalMonths`). An occupied lot costs compensation instead.
- **Wear.** `CB.AGING` owns the rules. Power, water, service, transit and parking buildings keep their catalog upkeep for 2 years of wear. After that each year of wear adds 50%, up to ×8. Wear comes from use: a town of 2,000 residents or more adds one month of wear each month, and a smaller town adds less, down to a quarter. Each tile stores `age` in months of wear. `getUpkeep(cell)` gives the current upkeep, and the budget shows the wear share (`stats.agingCost`). Two remedies exist. Rebuilding a building starts its wear again, at the price of the disposal and a new building. The Municipal Maintenance slider (`sim.maintenance`, 0 to 100) costs up to 220% of the catalog upkeep of these buildings and slows their aging by up to 85%.
- **Missing utilities.** While the valley has no power or no water source, the tool banner warns on every zone tile and the advisor bar turns red.
- **Milestones.** Residents needed: 150 / 500 / 1,500 / 3,000. Garden Town unlocks the Geothermal Plant and Water Works; Biophilic City unlocks the River Hydro Station.

## Land

`CB.CLIMATES` lists six climates from the easiest to the hardest. A new climate needs a record there and one entry in each of `CB.WATER.rain`, `CB.WATER.baseFlow`, `CB.THERMAL.background` and `CB.EVENTS.weights`; a test checks this.

| Climate | Label | Start money | Power / water demand | Solar | Years with a weather event |
| --- | --- | --- | --- | --- | --- |
| Mediterranean Shore | Really easy | $5,200 | ×0.92 / ×0.95 | ×1.15 | 2 of 11 |
| Maritime Lowland | Somewhat easy | $4,800 | ×0.97 / ×0.95 | ×0.95 | 4 of 12 |
| Temperate Valley | Medium | $4,150 | ×1.08 / ×1.0 | ×1.0 | 6 of 11 |
| Dry Steppe | Challenging | $4,100 | ×1.05 / ×1.3 | ×1.2 | 4 of 10 |
| Equatorial Tropics | Hard | $3,800 | ×1.25 / ×1.3 | ×1.05 | 5 of 10 |
| Subarctic Fjord | Almost impossible | $3,600 | ×1.4 / ×0.95 | ×0.7 | 7 of 11 |

Eco-grants for the seven milestones are $600 / $1,250 / $1,750 / $2,500 / $3,750 / $4,500 / $6,000.

Each climate has a `relief` record: the number of hills, their peak heights and radii, and the number of creeks. The Dry Steppe is a flat plain, the Temperate Valley has rolling hills, the Equatorial Tropics a basin with low hills, and the Subarctic Fjord mountains. A creek is a gorge of water tiles from beside one of the highest peaks to the river.

A River Hydro Station reads its site with `getHydroSite(cell)`. `head` is the highest ground within 2 tiles, and `headPower` turns it into an output multiplier: 0.5 on the valley floor, 1 / 1.6 / 2.2 under ground of height 2 / 3 / 4. The water beside the station is its reservoir: output falls below a depth of 0.35 and stops at 0.1.

`CB.SITE_COSTS` owns what the ground adds to a price. Hillsides cost +30% per elevation step above the valley floor. Building over old-growth forest costs $60 more. Rocky ground cannot be built on until Bulldoze clears it for $140. Nature plantings pay no site cost. Each climate sets its amount of rocky ground with `rockMult`.

## Wildlife reserves

`CB.RESERVE` owns the rules of the Wildlife Reserve zone, which unlocks at Garden Town. A reserve protects a tile as it is: old forest, riverbank, grass or rocky ground. It costs $40 a tile and $1 a month.

- **Perks.** Each reserve tile is habitat (old forest 11, riverbank 5.5, grass 4.5, rock 3.5) and joins wildlife corridors. A block of 9 or more joined reserve tiles is core habitat: its tiles count ×1.3, and core tiles add up to +10 to the Wildlife score when they cover 8% of the land.
- **Limits.** Homes, shops, industry, parking and coal plants cannot stand within 1 tile of a reserve, and a reserve cannot be placed within 1 tile of them. Roads, farms, lodges and nature may touch it.
- **Commitment.** Removing protection costs $60 a tile and returns nothing.

## Shared environmental layers

`js/environment.js` advances these layers once per game month. Inspection, placement previews, rendering and `recomputeFields()` only derive values; they never advance weather or move water. `CB.WATER`, `CB.BIOSPHERE` and `CB.THERMAL` in `config.js` own the tuning.

- **Water flow.** Each tile stores elevation (height), `surface` depth, `ground` water, and `waterPollution` mass, separate from air `pollution`. Four passes per wet month infiltrate `min(surface, absorb)`, filter pollution, then transfer water and proportional pollution to the lowest cardinal neighbor by elevation + depth. The descending elevation sort is cached until terraforming. Flow continues for two dry months after rain or melt, then stops. Each river and creek tile carries away `riverDrain` of its depth above `riverBase` in each pass, with its pollution. Upstream water keeps river and creek tiles at `baseFlow` depth, halved in a dry summer and in freezing months. Land beside water is recharged toward the river level (`bankRecharge`, `bankGround`), so riverside pumps and farms keep their groundwater while the river has water. Groundwater diffuses conservatively and slowly every month; deep drainage and evaporation prevent unlimited storage.
- **Spatial treatment.** Paving absorbs almost nothing; forests absorb strongly and wetlands also filter strongly. Water Works filter their own tile. Placing a remote wetland cannot clean an unrelated catchment. Farms and industry deposit waste locally, which waits for rain. Local water quality is concentration-based; the ecology panel reports the water-volume-weighted quality of rivers and streams.
- **Stored water and damage.** Farms, pumps and vegetation consume groundwater. Pumps lose output as their aquifer depletes, and crop yields fall in dry soil. Flooding above 0.65 depth damages built tiles, including roads, charges repairs and disrupts occupants. Bridges and river utilities tolerate another 0.6 depth. Damage reduces production, tax income and utilities; severe damage interrupts access. Sustained flow over three months marks streams, which cool their surroundings and join habitat corridors. Ordinary roads still fragment those corridors.
- **Soil recovery.** Terraforming clears old vegetation and fertile soil, resets soil/vegetation maturity, and restarts drainage. Soil recovers over months; damaged and abandoned land regrows faster with nearby habitat services. Forests mature with groundwater and local biodiversity. Trees consume water and cost land/upkeep, so filling every tile with greenery has tradeoffs.
- **Weather.** Storm rain falls in the first month of the storm season and enters the same flow pass; inland depressions can flood. A flooded farm takes damage but has no repair bill. Drought supplies no new rain, so layouts that conserve groundwater last longer. Blizzards store snow per tile; spring thaw feeds surface water and can flood developed drainage paths.
- **Habitat services.** Connected habitat exports a field within four tiles, weighted by biodiversity and distance. Farms read it for up to 25% pollination gains and pest control (18% baseline crop loss, up to 85% of that loss avoided). The same field speeds soil, vegetation and damage recovery. A distant map-wide Pollinators score cannot serve a farm.
- **Heat.** Local warmth persists and drifts west to east; cool air drains downhill from forests. Paving warms, foliage shades, and stored water cools. Heat affects power demand, evaporation and dry-vegetation fire risk. In subarctic climates and temperate winters warmth lowers heating demand; trees also shelter their downwind neighbors. Shading can increase cold-weather heating costs.
- **Tourism.** Lodges share the connected reserve/old-forest group they touch, with twelve wild tiles per full lodge. Income follows that group's biodiversity. Visitors above carrying capacity gradually wear down habitat, lowering biodiversity and income. Adjacent Parks and Green Avenues supply trails (+10 visitors each); other connected nature buffers add +3. Normal capacity is 1.4 visitors per wild tile. Residents employed by tourism are exempt from the visitor annoyance penalty in proportion to their share of the population. Remote reserves cannot fill these beds.

Water cycle combines groundwater color, surface pools sized by depth and colored by water quality, and white snow hatching. Heat & air combines heat color with pollution stripes. Habitat services and Visitor pressure retain their own maps. The inspector shows depths, absorption, recovery, damage, wear, fire risk and local crop/lodge services. The normal terrain view tints streams, flooding, accumulated snow and degraded land.

## Pressure and reward

- **Density.** `CB.ECONOMY.servicesPerCitizen` and `servicesPerJob` are set so a level-3 tile nets more than 1.6 times a level-2 tile. A level 2 or 3 block with transit access under `denseTransitNeed` costs `denseNoTransitServiceMult` times the services.
- **Scores.** `CB.SCORE_EFFECTS`: a Neighbors or Businesses score under 40 for 3 months empties 4% of the matching lots each month, lowest land value first, and keeps newcomers away. Each January, each of the three scores at 80 or more pays $0.60 per resident. Neighbors at 80 also speeds up upgrades.
- **Weather.** `CB.EVENTS`: from year 3, January draws one event by climate, or none (6 of 10 or 11 draws), and announces it: a dry summer (no rain recharge), an autumn storm (heavy runoff) or a hard winter (stored snow and power demand ×1.2). `getForecast()` and `getActiveEvent()` report it.
- **Weakest season.** `getSeasonLow()` gives the spare power and water in the weakest season of a normal year. Newcomers and upgrades need that spare capacity, and the advisor warns when it is below zero.
- **Loan.** `CB.LOAN`: `takeLoan()` and `repayLoan()` move $500. Interest is 1% of the debt each month. The limit is $3,000 plus $2 per resident. A treasury below zero at the end of a month becomes debt; at the limit all ordinances are closed.
- **Landmark groves.** `CB.LANDMARK`: after year 4, each grove of 6 or more joined old-forest tiles (unbuilt or in a reserve) gets a name. Its tiles spread more land value, and each landmark raises lodge income by 10%, up to 5 landmarks.

## Advanced zones and buildings

Each zone definition in `CB.BUILDINGS` states its behavior: `zoneClass` (whose tax rate and score it belongs to), `demandKey` (which demand bar fills it), `jobsAs`, `smogLimit`, `hatesConstruction`, and `moveIn` (extra conditions for newcomers). `CB.ZONE_STATS` holds residents, jobs, tax and smog by level. A new zone type needs these two entries, a model and a town-plan color.

| Building | Unlock | What it gives | What it costs |
| --- | --- | --- | --- |
| Allotment Gardens (nature) | from the start | Strong for Pollinators, +4 land value nearby | $70, must be within 2 tiles of homes |
| Mixed-Use Block (zone) | Garden Town | Half a home tile plus half a shop tile; 80% of its commuting residents walk | $190; newcomers need transit access 2 and land value 45 |
| Wildlife Reserve (zone) | Garden Town | See above | See above |
| Eco-Industry Park (zone) | Biophilic City | More jobs and tax than industry, about a sixth of the smog at level 1 | $320; newcomers need a Town Hall, transit access 2 and land value 40; leaves above smog 5.5 |
| Tourism Lodge (nature) | Biophilic City | Up to $130 a month, following adjacent habitat biodiversity | $900 and $25 a month; must touch a reserve or old forest and a road; needs 12 connected wild tiles per lodge; crowds degrade habitat without trails or buffers; 20 guests who drive |

Two links tie these to the rest of the rules:

- **Pollinators and farms.** A farm grows up to 25% more with nearby connected habitat (`farmPollinatorBonus`), with additional protection from pests.
- **Tourist crowds.** When lodge guests exceed 2% of the residents, the Neighbors score loses 2.5 points per further percent, up to 18 (`CB.ECONOMY.lodge`), reduced by the share of residents employed by tourism. Local carrying capacity also limits reserve wear.

## Scores and their explanations

Every score is a sum of named terms, and the interface shows those same terms.

- `CB.FIELDS` and `CB.LAND_VALUE` own how greenery, pollution and land value spread and add up. `simulation._tileSources(cell)` lists what one tile emits. `simulation.explainTile(cell)` returns the terms behind a tile's land value, greenery, pollution and biodiversity; the inspector shows them.
- `simulation.breakdown` holds the terms behind Neighbors, Businesses, Nature and the four ecology scores; the right panel shows them when a score is clicked. `simulation.trend` holds each score's change since last month.
- Ecology terms are shares and averages (share of commuters who drive, share of power from coal, planted nature as a share of everything built), so a large town is not penalized for its size alone.
- Traffic congestion follows the share of all commuters who drive and find no parking space.
- Parking and transit are local. A Parking Lot serves drivers within 5 tiles, a Parking Garage within 8, a Bus Stop carries riders from within 5 and a Subway Station from within 8, nearest tiles first. `stats.parkingSupply` counts the spaces that drivers can reach and `stats.parkingCapacity` counts all spaces built. Each tile holds `parkingShort`, shown as a red corner in Transit & parking; ground color shows transit access.
- The cars on the streets show these numbers: one car per 10 residents who drive to work (`stats.carCommuters`) and one bus per bus stop. Cars keep a gap and wait at corners, so they queue where streets meet. `stats.congestion` slows them by up to 65%. Traffic follows the game clock and stops when the game is paused.
