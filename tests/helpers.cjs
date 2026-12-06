global.window = global;
global.THREE = require('../vendor/three.min.js');
for (const name of [
  'config',
  'art',
  'overlays',
  'ui',
  'environment',
  'advisors',
  'advisor-portraits',
  'simulation',
  'stories',
  'storage',
  'scene-batches',
  'renderer3d',
])
  require(`../js/${name}.js`);
const CB = global.CityBuilder;

// Exercise real Three.js scenes and geometry without requiring a GPU or a browser.
class SceneRenderer extends CB.Renderer3D {
  _initThree() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color();
    this.orthoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, -180, 320);
    this.perspCamera = new THREE.PerspectiveCamera(42, 1.44, 0.5, 360);
    this.camera = this.orthoCamera;
    this.renderer = {
      domElement: { style: {} },
      shadowMap: { needsUpdate: true, autoUpdate: false },
      setSize() {},
      render() {},
    };
    this.raycaster = new THREE.Raycaster();
    this.mouseNDC = new THREE.Vector2();
    this._updateCameraTransform();
  }
}
const renderer = () => new SceneRenderer({ clientWidth: 1440, clientHeight: 1000 });

function makePopulatedCity() {
  const city = new CB.CitySimulation({ size: 34, seed: 42 });
  const put = (x, y, building, level = 1) =>
    Object.assign(city.grid[x][y], {
      terrain: 'grass',
      elevation: 1,
      building,
      level,
      constructionTimer: 0,
    });
  for (let row = 0; row < 8; row++) {
    const y = 3 + row * 3;
    for (let x = 2; x < 31; x++) put(x, y + 1, 'road');
    for (let col = 0; col < 8; col++) {
      const x = 3 + col * 3;
      put(x, y, 'residential', 3);
      put(x, y + 2, col < 6 ? 'commercial' : 'industrial', 2);
    }
  }
  for (let x = 2; x < 10; x++) put(x, 29, x % 2 ? 'forest' : 'park');
  city.recomputeFields();
  return city;
}
module.exports = { CB, SceneRenderer, renderer, makePopulatedCity };
