const { performance } = require('node:perf_hooks');
const { renderer, makePopulatedCity } = require('./helpers.cjs');
const view = renderer(),
  city = makePopulatedCity();
function measure(label, count, action) {
  const samples = [];
  for (let i = 0; i < count; i++) {
    const start = performance.now();
    action(i);
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return {
    label,
    medianMs: +samples[Math.floor(count / 2)].toFixed(2),
    p95Ms: +samples[Math.min(count - 1, Math.floor(count * 0.95))].toFixed(2),
  };
}
view.syncSimulation(city);
let meshes = 0,
  shadowCasters = 0,
  triangles = 0;
view.scene.traverseVisible((object) => {
  if (!object.isMesh) return;
  meshes++;
  shadowCasters += Number(object.castShadow);
  triangles += (object.geometry.index?.count ?? object.geometry.attributes.position.count) / 3;
});
const population = city.stats.population;
const results = [
  measure('unchanged city sync', 20, () => view.syncSimulation(city)),
  measure('season change sync', 8, (i) => {
    city.month = i % 2 ? 1 : 7;
    view.syncSimulation(city);
  }),
  measure('single tile edit sync', 12, (i) => {
    city.grid[32][32].building = i % 2 ? 'forest' : 'park';
    view.syncSimulation(city);
  }),
];
console.log(
  JSON.stringify({ population, visibleMeshes: meshes, shadowCasters, triangles, results }, null, 2),
);
view._clearGroup(view.baseGroup);
