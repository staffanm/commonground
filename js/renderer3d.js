window.CityBuilder = window.CityBuilder || {};

(function (CB) {
  // All building models accept (group, context); model selection stays here.
  const MODEL_BUILDERS = {
    residential: '_buildResidential', commercial: '_buildCommercial', industrial: '_buildIndustrial',
    solar: '_buildSolarWind', coal: '_buildCoal', water_pump: '_buildWaterPump',
    farm: '_buildFarm', geothermal: '_buildGeothermal', hydro: '_buildHydro', water_works: '_buildWaterWorks',
    civic_hub: '_buildCivicHub', bus_stop: '_buildBusStop', subway: '_buildSubway',
    parking: '_buildParking', parking_garage: '_buildParkingGarage', meadow: '_buildMeadow',
    allotment: '_buildAllotment', mixed: '_buildMixed', eco_industry: '_buildEcoIndustry', lodge: '_buildLodge', forest: '_buildForest', park: '_buildPark', wetland: '_buildWetland', botanical: '_buildBotanical',
  };
  const PLANTED_COLORS = new Set([0x43a047, 0x4caf50, 0x7cb342, 0x558b2f, 0x81c784, 0x66bb6a]);

  class Renderer3D {
    constructor(container) {
      this.container = container;
      this.gridSize = CB.GRID_SIZE;
      this.tileSize = CB.TILE_SIZE;
      this.halfWorld = (this.gridSize * this.tileSize) / 2;

      this.cameraMode = 'iso'; // 'iso' | 'persp'
      this.yaw = Math.PI / 4; // Classic 45 deg isometric angle
      this.targetYaw = Math.PI / 4;
      this.pitch = Math.atan(Math.sin(Math.PI / 4)); // ~35.264 deg true isometric
      this.zoom = 0.62;
      this.targetZoom = 0.62;
      this.panTarget = new THREE.Vector3(0, 0, 0);
      this.targetPan = new THREE.Vector3(0, 0, 0);

      this.tileMeshes = [];
      this.buildingGroups = [];
      this.buildingSigs = [];
      this.animatedItems = []; // { type, mesh, phase, speed, basePos }
      this.wildlifeActors = []; // birds, butterflies
      this.smokeParticles = [];
      this.vehicles = []; // 3D commuting cars, vans & city buses
      this.roadNodes = new Map();
      this.overlayMode = 'none';

      this.hoverTile = null;
      this.selectedTile = null;
      this.time = 0;

      this._initThree();
      this.tex = CB.createTextures ? CB.createTextures() : {};
      const anisotropy = Math.min(4, this.renderer.capabilities?.getMaxAnisotropy() || 1);
      for (const texture of Object.values(this.tex)) texture.anisotropy = anisotropy;
      this._initLights();
      this.baseGroup = new THREE.Group();
      this.scene.add(this.baseGroup);
      this._initBaseBoard();
      this._initCursors();
      this._initWildlifePool();
      this._initVehiclePool();
      // Static town matrices are updated on edits, not for thousands of parts each frame.
      this.scene.autoUpdate = false;
      this.scene.updateMatrixWorld(true);
    }

    rebuildForGridSize(newSize) {
      if (this.gridSize === newSize) return;
      this.gridSize = newSize;
      this.halfWorld = (this.gridSize * this.tileSize) / 2;

      // Clear previous board, terrain, water, grid lines & building containers
      this._clearGroup(this.baseGroup);
      this.buildingGroups = [];
      this.buildingSigs = [];
      this.roadNodes.clear();
      this.selectedTile = null;
      this.hoverTile = null;
      if (this.selectOutline) this.selectOutline.visible = false;
      if (this.hoverMesh) this.hoverMesh.visible = false;
      if (this.hoverOutline) this.hoverOutline.visible = false;
      if (this.incidentRoot) this.setIncidentSites([]);
      if (this.recentIncidentRoot) {
        this._clearGroup(this.recentIncidentRoot);
        this.recentIncidentRoot.visible = false;
        this._recentIncidentSignature = null;
      }

      // Scale shadow camera frustum & default zoom cleanly to match new map size
      const d = Math.round(this.halfWorld * 1.6);
      this.sunLight.shadow.camera.left = -d;
      this.sunLight.shadow.camera.right = d;
      this.sunLight.shadow.camera.top = d;
      this.sunLight.shadow.camera.bottom = -d;
      this.sunLight.shadow.camera.far = Math.max(190, d * 4);
      this.sunLight.shadow.camera.updateProjectionMatrix();

      this._initBaseBoard();
      this.resetCamera();
    }

    _initThree() {
      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;

      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color(0xd7edf5);
      this.scene.fog = new THREE.FogExp2(0xd7edf5, 0.0026);

      // Orthographic Isometric Camera (default)
      const aspect = w / h;
      const frustum = 30;
      this.orthoCamera = new THREE.OrthographicCamera(
        (-frustum * aspect) / 2,
        (frustum * aspect) / 2,
        frustum / 2,
        -frustum / 2,
        -180,
        320
      );

      // Perspective 3D Camera (toggleable)
      this.perspCamera = new THREE.PerspectiveCamera(42, aspect, 0.5, 360);
      this.camera = this.orthoCamera;

      this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(w, h);
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.needsUpdate = true;
      this.renderer.outputEncoding = THREE.sRGBEncoding;
      this.container.appendChild(this.renderer.domElement);

      this.raycaster = new THREE.Raycaster();
      this.mouseNDC = new THREE.Vector2();

      this._updateCameraTransform();
    }

    _initLights() {
      const hemi = new THREE.HemisphereLight(0xfffcf0, 0x879a83, 0.52);
      hemi.position.set(0, 50, 0);
      this.scene.add(hemi);

      const sun = new THREE.DirectionalLight(0xfff1db, 0.85);
      sun.position.set(-35, 70, 45);
      sun.castShadow = true;
      const d = 54;
      sun.shadow.camera.left = -d;
      sun.shadow.camera.right = d;
      sun.shadow.camera.top = d;
      sun.shadow.camera.bottom = -d;
      sun.shadow.camera.near = 5;
      sun.shadow.camera.far = 190;
      sun.shadow.mapSize.width = 2048;
      sun.shadow.mapSize.height = 2048;
      sun.shadow.bias = -0.0005;
      this.scene.add(sun);
      this.sunLight = sun;

      const rim = new THREE.DirectionalLight(0xdcece8, 0.16);
      rim.position.set(-30, 20, -25);
      this.scene.add(rim);
    }

    _initBaseBoard() {
      // Diorama earth slab beneath the smooth terrain
      const worldW = this.gridSize * this.tileSize;
      this._addBoardLayer(worldW + 0.8, 1.3, -1.65, CB.ART.board);
      this._addBoardLayer(worldW + 1.25, 0.2, -1.9, CB.ART.rim);
      const ground = new THREE.Mesh(
        new THREE.PlaneGeometry(worldW * 12, worldW * 12), this._mat(CB.CLIMATES.temperate.skyHex)
      );
      ground.rotation.x = -Math.PI / 2;
      ground.position.y = -2.05;
      ground.receiveShadow = true;
      this.baseGroup.add(ground);
      this.groundMesh = ground;

      const N = this.gridSize;
      this.cornerY = Array.from({ length: N + 1 }, () => new Float32Array(N + 1));
      this.tileElevs = Array.from({ length: N }, () => new Uint8Array(N));

      // 1. Continuous textured heightfield, with separate tile vertices for map overlays.
      this.terrainTileUV = [];
      const detail = CB.TERRAIN_DETAIL;
      for (let x = 0; x < detail; x++) for (let y = 0; y < detail; y++) {
        const u = x / detail, v = y / detail, u1 = (x + 1) / detail, v1 = (y + 1) / detail;
        this.terrainTileUV.push([u, v], [u, v1], [u1, v1], [u, v], [u1, v1], [u1, v]);
      }
      this.terrainVerticesPerTile = this.terrainTileUV.length;
      this.terrainTileWeights = this.terrainTileUV.map(([u, v]) => [(1 - u) * (1 - v), (1 - u) * v, u * (1 - v), u * v]);
      this.terrainTextureUV = Array.from({ length: 8 }, (_, rotation) => this.terrainTileUV.map(([u, v]) => {
        if (rotation & 1) [u, v] = [v, u];
        return [rotation & 2 ? 1 - u : u, rotation & 4 ? 1 - v : v];
      }));
      this._terrainUVKeys = new Int16Array(N * N).fill(-1);
      this._terrainOverlayColors = new Uint32Array(N * N);
      this._terrainColorMode = null;
      const vertCount = N * N * this.terrainVerticesPerTile;
      const positions = new Float32Array(vertCount * 3);
      const colors = new Float32Array(vertCount * 3);
      const terrainGeo = new THREE.BufferGeometry();
      terrainGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      terrainGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(vertCount * 2), 2));
      terrainGeo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(vertCount * 3), 3));
      const terrainMat = new THREE.MeshLambertMaterial({ vertexColors: true });
      this.terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
      this.terrainMesh.receiveShadow = true;
      this.terrainMesh.castShadow = true;
      this.baseGroup.add(this.terrainMesh);
      this._initOverlayMarks(positions);

      // 2. Smooth perimeter skirt connecting outer hills down to the diorama slab
      const skirtVerts = N * 4 * detail * 6;
      const skirtPos = new Float32Array(skirtVerts * 3);
      const skirtGeo = new THREE.BufferGeometry();
      skirtGeo.setAttribute('position', new THREE.BufferAttribute(skirtPos, 3));
      skirtGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(skirtVerts * 2), 2));
      this.skirtMesh = new THREE.Mesh(skirtGeo, new THREE.MeshLambertMaterial({ color: 0x7b6752, map: this.tex.stone || null, side: THREE.DoubleSide }));
      this.skirtMesh.receiveShadow = true;
      this.baseGroup.add(this.skirtMesh);

      // 3. Sparkling translucent water plane sitting cleanly inside carved riverbeds & lakes
      const waterPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(worldW - 0.04, worldW - 0.04),
        new THREE.MeshPhongMaterial({
          color: 0xffffff,
          map: this.tex.water || null,
          specular: 0xb9dbd8,
          shininess: 85,
          transparent: true,
          opacity: 0.82,
        })
      );
      waterPlane.rotation.x = -Math.PI / 2;
      waterPlane.position.y = 0.16;
      if (this.tex.water) this.tex.water.repeat.set(worldW / 7, worldW / 7);
      waterPlane.receiveShadow = true;
      this.baseGroup.add(waterPlane);
      this.waterPlane = waterPlane;

      // 4. Conforming subtle square grid lines hugging the smooth hills
      const gridSegCount = 2 * N * (N + 1) * detail;
      const gridLinePos = new Float32Array(gridSegCount * 2 * 3);
      const gridLineGeo = new THREE.BufferGeometry();
      gridLineGeo.setAttribute('position', new THREE.BufferAttribute(gridLinePos, 3));
      this.gridLines = new THREE.LineSegments(
        gridLineGeo,
        new THREE.LineBasicMaterial({ color: new THREE.Color(0x34593b).convertSRGBToLinear(), transparent: true, opacity: 0.32 })
      );
      this.baseGroup.add(this.gridLines);

      // 5. Building containers
      this.buildingsRoot = new THREE.Group();
      this.buildingsRoot.visible = true;
      this.baseGroup.add(this.buildingsRoot);
      for (let x = 0; x < N; x++) {
        this.buildingGroups[x] = [];
        this.buildingSigs[x] = [];
        for (let y = 0; y < N; y++) {
          const pos = this.gridToWorld(x, y);
          const bGroup = new THREE.Group();
          bGroup.position.set(pos.x, CB.ELEV_STEP, pos.z);
          this.buildingsRoot.add(bGroup);
          this.buildingGroups[x][y] = bGroup;
          this.buildingSigs[x][y] = '';
        }
      }
      this.buildingBatches = new CB.SceneBatches(this.buildingsRoot);
      this._terrainSignature = null;
      this._roadSignature = null;
    }

    _initOverlayMarks(positions) {
      // One transparent draw over the same terrain triangles. Local tile UVs
      // keep the symbols aligned with the grid and independent of terrain art.
      const count = positions.length / 3, uv = new Float32Array(count * 2);
      for (let i = 0; i < count; i++) uv.set(this.terrainTileUV[i % this.terrainVerticesPerTile], i * 2);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(positions.slice(), 3));
      geometry.setAttribute('tileUV', new THREE.BufferAttribute(uv, 2));
      geometry.setAttribute('readings', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
      geometry.setAttribute('groundColor', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
      const material = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, toneMapped: false,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
        uniforms: { kind: { value: 0 }, inkA: { value: new THREE.Color() },
          inkB: { value: new THREE.Color() }, inkC: { value: new THREE.Color() } },
        vertexShader: `
          attribute vec2 tileUV;
          attribute vec3 readings;
          attribute vec3 groundColor;
          varying vec2 vTile;
          varying vec3 vReadings;
          varying vec3 vGroundColor;
          void main() {
            vTile = tileUV;
            vReadings = readings;
            vGroundColor = groundColor;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          uniform int kind;
          uniform vec3 inkA;
          uniform vec3 inkB;
          uniform vec3 inkC;
          varying vec2 vTile;
          varying vec3 vReadings;
          varying vec3 vGroundColor;
          float stripes(float amount) {
            if (amount <= 0.001) return 0.0;
            float cycles = 2.0 + 6.0 * amount;
            float band = abs(fract((vTile.x + vTile.y) * cycles) - 0.5);
            float width = ${CB.OVERLAY_HATCH_WIDTH / 2} * cycles;
            return 1.0 - smoothstep(width - 0.01, width + 0.01, band);
          }
          void main() {
            vec4 mark = vec4(0.0);
            if (kind == 1) {
              if (vReadings.x > 0.001) {
                float side = 0.12 + sqrt(vReadings.x) * 0.72;
                vec2 d = abs(vTile - 0.5);
                float pool = 1.0 - smoothstep(side * 0.5 - 0.01, side * 0.5 + 0.01, max(d.x, d.y));
                mark = vec4(mix(inkA, inkB, vReadings.y), pool * 0.96);
              }
              float snow = stripes(vReadings.z) * 0.92;
              float alpha = snow + mark.a * (1.0 - snow);
              if (alpha > 0.0) mark = vec4((inkC * snow + mark.rgb * mark.a * (1.0 - snow)) / alpha, alpha);
            } else if (kind == 2) {
              mark = vec4(inkA, stripes(vReadings.x) * 0.78);
            } else if (kind == 3 && vReadings.x > 0.001) {
              float nearest = 2.0;
              for (int i = 0; i < 9; i++) {
                if (float(i) >= ceil(vReadings.x * 9.0)) continue;
                vec2 center = (vec2(mod(float(i), 3.0), floor(float(i) / 3.0)) + 0.5) / 3.0;
                nearest = min(nearest, distance(vTile, center));
              }
              float rim = 1.0 - smoothstep(0.065, 0.075, nearest);
              float dot = 1.0 - smoothstep(0.045, 0.055, nearest);
              mark = vec4(mix(vec3(1.0, 0.92, 0.72), inkA, dot), rim * 0.96);
            } else if (kind == 4 && vReadings.x > 0.001) {
              float side = 0.12 + sqrt(vReadings.x) * 0.7;
              float corner = 1.0 - smoothstep(side - 0.01, side + 0.01, 1.0 - vTile.x + vTile.y);
              mark = vec4(inkA, corner * 0.94);
            }
            // Data colors are unlit, so shadows cannot be confused with a
            // second reading and the fill matches the legend's swatches.
            gl_FragColor = vec4(mix(vGroundColor, mark.rgb, mark.a), 1.0);
            #include <encodings_fragment>
          }`,
      });
      this.overlayMarks = new THREE.Mesh(geometry, material);
      this.overlayMarks.name = 'Combined map readings';
      this.overlayMarks.visible = false;
      this.baseGroup.add(this.overlayMarks);
      this._overlayMarkerMode = null;
    }

    _updateOverlayMarks(sim) {
      const overlay = CB.OVERLAY_BY_ID[this.overlayMode];
      this.overlayMarks.visible = Boolean(overlay?.shader);
      if (!this.overlayMarks.visible) return;
      if (this._overlayMarkerMode !== overlay.id) {
        const uniforms = this.overlayMarks.material.uniforms;
        uniforms.kind.value = overlay.shader;
        const channels = overlay.secondary;
        for (const [name, hex] of Object.entries(overlay.id === 'water'
          ? { inkA: channels[1].from, inkB: channels[1].to, inkC: channels[2].ink }
          : { inkA: channels[0].ink })) uniforms[name].value.setHex(hex).convertSRGBToLinear();
        this._overlayMarkerMode = overlay.id;
      }
      const attribute = this.overlayMarks.geometry.attributes.readings, data = attribute.array;
      const fills = this.overlayMarks.geometry.attributes.groundColor, color = new THREE.Color();
      let changed = false, fillChanged = false;
      for (let x = 0; x < this.gridSize; x++) for (let y = 0; y < this.gridSize; y++) {
        const values = CB.getOverlayData(overlay.id, sim.grid[x][y]).map(Math.fround);
        const offset = (x * this.gridSize + y) * this.terrainVerticesPerTile * 3;
        const updateReadings = values.some((value, i) => data[offset + i] !== value);
        color.setHex(CB.getOverlayColor(overlay.id, sim.grid[x][y])).convertSRGBToLinear();
        const rgb = color.toArray().map(Math.fround);
        const updateFill = rgb.some((value, i) => fills.array[offset + i] !== value);
        if (!updateReadings && !updateFill) continue;
        changed = changed || updateReadings;
        fillChanged = fillChanged || updateFill;
        for (let i = 0; i < this.terrainVerticesPerTile; i++) {
          if (updateReadings) data.set(values, offset + i * 3);
          if (updateFill) fills.array.set(rgb, offset + i * 3);
        }
      }
      if (changed) attribute.needsUpdate = true;
      if (fillChanged) fills.needsUpdate = true;
    }

    _initCursors() {
      // Hover tile highlight
      const hoverGeo = new THREE.BoxGeometry(this.tileSize * 0.98, 0.28, this.tileSize * 0.98);
      const hoverMat = new THREE.MeshBasicMaterial({
        color: 0x2ee59d,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      });
      this.hoverMesh = new THREE.Mesh(hoverGeo, hoverMat);
      this.hoverMesh.visible = false;
      this.scene.add(this.hoverMesh);

      // Hover wireframe outline
      const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(this.tileSize, 0.34, this.tileSize));
      this.hoverOutline = new THREE.LineSegments(
        edges,
        new THREE.LineBasicMaterial({ color: 0xffffff })
      );
      this.hoverOutline.visible = false;
      this.scene.add(this.hoverOutline);

      // Selected tile indicator
      const selEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(this.tileSize + 0.08, 0.42, this.tileSize + 0.08));
      this.selectOutline = new THREE.LineSegments(
        selEdges,
        new THREE.LineBasicMaterial({ color: 0xffd54f })
      );
      this.selectOutline.visible = false;
      this.scene.add(this.selectOutline);
      this.incidentRoot = new THREE.Group();
      this.incidentRoot.name = 'Reported incident locations';
      this.incidentRoot.visible = false;
      this.scene.add(this.incidentRoot);
      this.incidentSites = [];
      this.recentIncidentRoot = new THREE.Group();
      this.recentIncidentRoot.name = 'Recent flood and fire damage';
      this.recentIncidentRoot.visible = false;
      this.scene.add(this.recentIncidentRoot);
      this.recentIncidentSites = [];
    }

    _initWildlifePool() {
      // Create ambient birds & butterflies that appear when biodiversity thrives
      this.wildlifeGroup = new THREE.Group();
      this.scene.add(this.wildlifeGroup);

      const birdBodyGeo = new THREE.ConeGeometry(0.11, 0.38, 4);
      birdBodyGeo.rotateX(Math.PI / 2);
      const wingGeo = new THREE.PlaneGeometry(0.32, 0.14);

      for (let i = 0; i < 24; i++) {
        const isButterfly = i >= 12;
        const g = new THREE.Group();
        if (isButterfly) {
          const colors = [0xffeb3b, 0xff9800, 0x80deea, 0xf48fb1, 0xffffff];
          const mat = new THREE.MeshBasicMaterial({
            color: colors[i % colors.length],
            side: THREE.DoubleSide,
          });
          const lw = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.12), mat);
          lw.position.x = -0.07;
          const rw = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.12), mat);
          rw.position.x = 0.07;
          g.add(lw, rw);
          g.userData = { type: 'butterfly', lw, rw };
        } else {
          const mat = new THREE.MeshLambertMaterial({ color: i % 2 === 0 ? 0xffffff : 0x5c6bc0, side: THREE.DoubleSide });
          const body = new THREE.Mesh(birdBodyGeo, mat);
          const lw = new THREE.Mesh(wingGeo, mat);
          lw.position.set(-0.16, 0, 0);
          lw.rotation.x = -Math.PI / 2;
          const rw = new THREE.Mesh(wingGeo, mat);
          rw.position.set(0.16, 0, 0);
          rw.rotation.x = -Math.PI / 2;
          g.add(body, lw, rw);
          g.userData = { type: 'bird', lw, rw };
        }
        g.visible = false;
        this.wildlifeGroup.add(g);
        this.wildlifeActors.push({
          group: g,
          isButterfly,
          cx: 0,
          cz: 0,
          radius: isButterfly ? 1.4 + Math.random() * 1.5 : 4 + Math.random() * 5,
          height: isButterfly ? 0.9 + Math.random() * 0.9 : 4.2 + Math.random() * 2.5,
          speed: isButterfly ? 1.1 + Math.random() * 0.8 : 0.45 + Math.random() * 0.35,
          phase: Math.random() * Math.PI * 2,
        });
      }

      // Smoke puff pool for thermal plants & polluting industry
      this.smokeGroup = new THREE.Group();
      this.scene.add(this.smokeGroup);
      const smokeGeo = new THREE.DodecahedronGeometry(0.28, 0);
      for (let i = 0; i < 24; i++) {
        const mat = new THREE.MeshLambertMaterial({ color: 0x777c82, transparent: true, opacity: 0.45 });
        const m = new THREE.Mesh(smokeGeo, mat);
        m.visible = false;
        this.smokeGroup.add(m);
        this.smokeParticles.push({
          mesh: m,
          origin: new THREE.Vector3(),
          age: Math.random(),
          active: false,
        });
      }
    }

    _initVehiclePool() {
      this.vehicleGroup = new THREE.Group();
      this.scene.add(this.vehicleGroup);

      const colors = [0xe53935, 0x1e88e5, 0xfdd835, 0x43a047, 0xfb8c00, 0xf5f5f5, 0x8e24aa, 0x26a69a];
      const cabinMat = new THREE.MeshLambertMaterial({ color: 0xb3e5fc });
      const wheelMat = new THREE.MeshLambertMaterial({ color: 0x263238 });

      for (let i = 0; i < 48; i++) {
        const g = new THREE.Group();
        const isBus = i % 7 === 0;
        const isVan = i % 5 === 1;
        const bodyCol = isBus ? 0x2ecc71 : colors[i % colors.length];
        const bodyMat = new THREE.MeshLambertMaterial({ color: bodyCol });

        const len = isBus ? 0.56 : isVan ? 0.44 : 0.36;
        const wid = isBus ? 0.22 : 0.2;
        const hgt = isBus ? 0.22 : isVan ? 0.18 : 0.12;

        const body = new THREE.Mesh(new THREE.BoxGeometry(wid, hgt, len), bodyMat);
        body.position.y = hgt / 2 + 0.04;
        g.add(body);

        if (!isBus) {
          const cab = new THREE.Mesh(
            new THREE.BoxGeometry(wid * 0.84, 0.1, len * 0.52),
            isVan ? bodyMat : cabinMat
          );
          cab.position.set(0, hgt + 0.08, -0.02);
          g.add(cab);
        } else {
          // Bus windshield strip
          const win = new THREE.Mesh(new THREE.BoxGeometry(wid + 0.01, 0.08, len * 0.78), cabinMat);
          win.position.set(0, hgt * 0.72 + 0.04, 0);
          g.add(win);
        }

        // Subtle wheel axles
        const wheelGeo = new THREE.BoxGeometry(wid + 0.03, 0.06, 0.09);
        const w1 = new THREE.Mesh(wheelGeo, wheelMat);
        w1.position.set(0, 0.04, len * 0.28);
        const w2 = new THREE.Mesh(wheelGeo, wheelMat);
        w2.position.set(0, 0.04, -len * 0.28);
        g.add(w1, w2);

        g.visible = false;
        this.vehicleGroup.add(g);
        this.vehicles.push({
          group: g,
          fromKey: null,
          toKey: null,
          prevKey: null,
          nextKey: null,
          t: 0,
          speed: isBus ? 1.15 : isVan ? 1.45 : 1.7 + (i % 4) * 0.18,
          isBus,
          active: false,
        });
      }
    }

    gridToWorld(gx, gy) {
      return {
        x: (gx + 0.5) * this.tileSize - this.halfWorld,
        z: (gy + 0.5) * this.tileSize - this.halfWorld,
      };
    }

    setCameraMode(mode) {
      this.cameraMode = mode;
      this.camera = mode === 'iso' ? this.orthoCamera : this.perspCamera;
      this.resize();
      this._updateCameraTransform();
    }

    toggleCameraMode() {
      this.setCameraMode(this.cameraMode === 'iso' ? 'persp' : 'iso');
      return this.cameraMode;
    }

    rotateBy(deltaRad) {
      this.targetYaw += deltaRad;
    }

    zoomBy(factor) {
      this.targetZoom = Math.max(0.08, Math.min(2.4, this.targetZoom * factor));
    }

    // dx moves the view toward screen right, dz toward screen bottom (world units on the ground).
    panBy(dx, dz) {
      // The camera sits at (sin yaw, cos yaw) from its target, so screen right is (cos yaw, -sin yaw)
      // and screen down is (sin yaw, cos yaw).
      const cos = Math.cos(this.yaw);
      const sin = Math.sin(this.yaw);
      const wx = dx * cos + dz * sin;
      const wz = -dx * sin + dz * cos;
      const limit = this.halfWorld * 0.88;
      this.targetPan.x = Math.max(-limit, Math.min(limit, this.targetPan.x + wx));
      this.targetPan.z = Math.max(-limit, Math.min(limit, this.targetPan.z + wz));
    }

    // Drag the ground with the pointer: the tile under the cursor stays under the cursor.
    panByPixels(dxPixels, dyPixels) {
      const height = this.container.clientHeight || window.innerHeight;
      const unitsPerPixel = 30 / (this.zoom * height);
      this.panBy(-dxPixels * unitsPerPixel, (-dyPixels * unitsPerPixel) / Math.sin(this.pitch));
    }

    // Screen pixels covered by the top bar and the build dock. The board is framed and centered
    // in the band between them.
    setViewInsets(top, bottom) {
      this.viewInsets = { top, bottom };
    }

    resetCamera() {
      this.targetYaw = Math.PI / 4;
      const width = this.container.clientWidth || window.innerWidth;
      const height = this.container.clientHeight || window.innerHeight;
      const span = this.gridSize * this.tileSize * Math.SQRT2;
      const insets = this.viewInsets;
      const freeShare = insets ? ((height - insets.top - insets.bottom) / height) * 0.94 : 0.68;
      // Frame the miniature on any map size or screen; zoom buttons can move in for detail.
      this.targetZoom = Math.max(0.08, Math.min(
        (width / height) * 30 / span * 0.88,
        30 / (span * Math.sin(this.pitch) + CB.MAX_ELEV * CB.ELEV_STEP) * freeShare
      ));
      this.targetPan.set(0, 0, 0);
    }

    _updateCameraTransform() {
      const dist = 68;
      const horiz = dist * Math.cos(this.pitch);
      const cx = this.panTarget.x + Math.sin(this.yaw) * horiz;
      const cy = Math.sin(this.pitch) * dist;
      const cz = this.panTarget.z + Math.cos(this.yaw) * horiz;

      // Update ortho
      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;
      const aspect = w / h;
      const frustum = 30 / this.zoom;
      this.orthoCamera.left = (-frustum * aspect) / 2;
      this.orthoCamera.right = (frustum * aspect) / 2;
      this.orthoCamera.top = frustum / 2;
      this.orthoCamera.bottom = -frustum / 2;
      this.orthoCamera.position.set(cx, cy, cz);
      this.orthoCamera.lookAt(this.panTarget);
      this.orthoCamera.updateProjectionMatrix();

      // Update perspective
      const pDist = 42 / this.zoom;
      const pHoriz = pDist * Math.cos(this.pitch);
      this.perspCamera.position.set(
        this.panTarget.x + Math.sin(this.yaw) * pHoriz,
        Math.sin(this.pitch) * pDist,
        this.panTarget.z + Math.cos(this.yaw) * pHoriz
      );
      this.perspCamera.lookAt(this.panTarget);

      // Shift the picture so the camera target sits in the middle of the free band.
      const shift = this.viewInsets ? (this.viewInsets.top - this.viewInsets.bottom) / 2 : 0;
      for (const camera of [this.orthoCamera, this.perspCamera]) {
        if (shift) camera.setViewOffset(w, h, 0, -shift, w, h);
        else if (camera.view) camera.clearViewOffset();
      }
    }

    resize() {
      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;
      this.renderer.setSize(w, h);
      this.perspCamera.aspect = w / h;
      this.perspCamera.updateProjectionMatrix();
      this._updateCameraTransform();
    }

    pickTile(clientX, clientY) {
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.mouseNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      this.mouseNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.mouseNDC, this.camera);
      const hits = this.raycaster.intersectObjects([this.terrainMesh, this.waterPlane], false);
      if (hits.length > 0) {
        const pt = hits[0].point;
        const gx = Math.floor((pt.x + this.halfWorld) / this.tileSize);
        const gy = Math.floor((pt.z + this.halfWorld) / this.tileSize);
        if (gx >= 0 && gy >= 0 && gx < this.gridSize && gy < this.gridSize) {
          return { x: gx, y: gy };
        }
      }
      return null;
    }

    getSurfaceY(gx, gy) {
      if (!this.cornerY || gx < 0 || gy < 0 || gx >= this.gridSize || gy >= this.gridSize) return CB.ELEV_STEP;
      const elev = this.tileElevs[gx][gy];
      if (elev === 0) return 0.16;
      return this._terrainHeightAt(gx + 0.5, gy + 0.5);
    }

    _sampleTerrainHeight(gx, gy) {
      const N = this.gridSize;
      const x = Math.min(N - 1, Math.floor(gx)), y = Math.min(N - 1, Math.floor(gy));
      const u = gx - x, v = gy - y;
      const height = (dx, dy) => this.cornerY[Math.max(0, Math.min(N, x + dx))][Math.max(0, Math.min(N, y + dy))];
      const cubic = (a, b, c, d, t) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
      const row = dy => cubic(height(-1, dy), height(0, dy), height(1, dy), height(2, dy), u);
      let h = cubic(row(-1), row(0), row(1), row(2), v);
      // Anchor channels to water tile centers. Corner averaging alone can lift
      // a narrow stream above the waterline when high hills meet on both banks.
      const rx = Math.floor(gx - 0.5), ry = Math.floor(gy - 0.5);
      const smooth = t => t * t * (3 - 2 * t);
      const ru = smooth(gx - 0.5 - rx), rv = smooth(gy - 0.5 - ry);
      const wet = (x, y) => this._terrainWater[Math.max(0, Math.min(N - 1, x)) * N + Math.max(0, Math.min(N - 1, y))];
      const river = (1 - ru) * ((1 - rv) * wet(rx, ry) + rv * wet(rx, ry + 1)) +
        ru * ((1 - rv) * wet(rx + 1, ry) + rv * wet(rx + 1, ry + 1));
      if (river > 0) h += (Math.min(h, CB.ELEV_STEP - (CB.ELEV_STEP + 0.24) * river) - h) * smooth(Math.min(1, river * 2));
      const shore = Math.max(0, 1 - Math.abs(h - 0.16) / 0.35);
      return h + shore * 0.035 * Math.sin(gx * 2.7 + this._shorePhase) * Math.cos(gy * 1.9 - this._shorePhase);
    }

    _terrainHeightAt(gx, gy) {
      if (!this._heightSamples) return this._sampleTerrainHeight(gx, gy);
      const D = CB.TERRAIN_DETAIL, size = this.gridSize * D, stride = size + 1;
      const x = Math.max(0, Math.min(size, gx * D)), y = Math.max(0, Math.min(size, gy * D));
      const ix = Math.min(size - 1, Math.floor(x)), iy = Math.min(size - 1, Math.floor(y));
      const u = x - ix, v = y - iy, h = this._heightSamples, i = ix * stride + iy;
      return v >= u ? (1 - v) * h[i] + (v - u) * h[i + 1] + u * h[i + stride + 1]
        : (1 - u) * h[i] + (u - v) * h[i + stride] + v * h[i + stride + 1];
    }

    _getTileSlope(gx, gy) {
      if (!this.cornerY || this.tileElevs[gx][gy] === 0) return { pitchX: 0, pitchZ: 0 };
      const yNW = this.cornerY[gx][gy];
      const yNE = this.cornerY[gx + 1][gy];
      const ySW = this.cornerY[gx][gy + 1];
      const ySE = this.cornerY[gx + 1][gy + 1];
      const dX = ((yNE + ySE) - (yNW + ySW)) / 2;
      const dZ = ((ySW + ySE) - (yNW + yNE)) / 2;
      return {
        pitchZ: Math.atan2(dX, this.tileSize),
        pitchX: -Math.atan2(dZ, this.tileSize),
      };
    }

    _updateTerrainColors(sim) {
      const colors = this.terrainMesh.geometry.attributes.color;
      const uvs = this.terrainMesh.geometry.attributes.uv;
      const color = new THREE.Color();
      const A = CB.TERRAIN_ATLAS;
      const corners = this.terrainTileUV;
      const natural = this.overlayMode === 'none', N = this.gridSize;
      const modeChanged = this._terrainColorMode !== this.overlayMode;
      let naturalChanged = modeChanged, uvChanged = false, colorChanged = false;
      // Share corner colors in the landscape view so soil, snow and vegetation
      // meet softly. Planning overlays keep their exact, discrete tile colors.
      if (natural) {
        if (this._soilColors?.length !== N * N * 3) {
          this._soilColors = new Float32Array(N * N * 3);
          this._cornerColors = new Float32Array((N + 1) * (N + 1) * 3);
        }
        for (let x = 0; x < N; x++) for (let y = 0; y < N; y++) {
          color.setHex(this._computeTileColor(sim.grid[x][y])).convertSRGBToLinear();
          if (sim.grid[x][y].terrain === CB.TERRAIN.WATER) {
            color.setHex(this._lerpHex(this._currentClimate.cliffHex, this._currentClimate.grassHex, 0.25)).convertSRGBToLinear();
          }
          color.toArray(this._soilColors, (x * N + y) * 3);
        }
        for (let x = 0; x <= N; x++) for (let y = 0; y <= N; y++) {
          let r = 0, g = 0, b = 0, count = 0;
          for (let dx = -1; dx <= 0; dx++) for (let dy = -1; dy <= 0; dy++) {
            const tx = x + dx, ty = y + dy;
            if (tx < 0 || ty < 0 || tx >= N || ty >= N) continue;
            const index = (tx * N + ty) * 3;
            r += this._soilColors[index]; g += this._soilColors[index + 1]; b += this._soilColors[index + 2]; count++;
          }
          const index = (x * (N + 1) + y) * 3;
          const variation = (0.975 + (CB.visualHash(this._visualSeed, x, y) % 6) / 100) / count;
          r = Math.fround(r * variation); g = Math.fround(g * variation); b = Math.fround(b * variation);
          if (this._cornerColors[index] !== r || this._cornerColors[index + 1] !== g || this._cornerColors[index + 2] !== b) naturalChanged = true;
          this._cornerColors[index] = r; this._cornerColors[index + 1] = g; this._cornerColors[index + 2] = b;
        }
      }
      let offset = 0;
      for (let x = 0; x < this.gridSize; x++) for (let y = 0; y < this.gridSize; y++) {
        const cell = sim.grid[x][y];
        const tileIndex = x * N + y;
        let tileColorChanged = naturalChanged;
        if (!natural) {
          const hex = this._computeTileColor(cell);
          tileColorChanged = modeChanged || this._terrainOverlayColors[tileIndex] !== hex;
          this._terrainOverlayColors[tileIndex] = hex;
          if (tileColorChanged) color.setHex(hex);
        }
        let swatch = CB.TERRAIN_SWATCHES[cell.terrain] || 0;
        if (cell.terrain !== 'water') {
          if (cell.snow > 0.4 || (this._currentClimate.id === 'polar' && (cell.elevation >= 3 || this._currentSeasonIdx === 3))) swatch = 5;
          else if (cell.stream || cell.surface > CB.WATER.floodDepth) swatch = 7;
          else if (cell.ground < 0.2 && !cell.building) swatch = 6;
        }
        const hash = CB.visualHash(this._visualSeed, x, y);
        const rotation = (hash >>> 3) & 7, uvKey = swatch * 8 + rotation;
        const tileUVChanged = this._terrainUVKeys[tileIndex] !== uvKey;
        this._terrainUVKeys[tileIndex] = uvKey;
        if (!tileColorChanged && !tileUVChanged) { offset += corners.length; continue; }
        colorChanged = colorChanged || tileColorChanged;
        uvChanged = uvChanged || tileUVChanged;
        const c = this._cornerColors, weights = this.terrainTileWeights, texUV = this.terrainTextureUV[rotation];
        const a = (x * (N + 1) + y) * 3, b = a + 3, d = a + (N + 1) * 3, e = d + 3;
        for (let i = 0; i < corners.length; i++) {
          if (tileColorChanged && natural) {
            const [w0, w1, w2, w3] = weights[i];
            colors.setXYZ(offset, c[a] * w0 + c[b] * w1 + c[d] * w2 + c[e] * w3,
              c[a + 1] * w0 + c[b + 1] * w1 + c[d + 1] * w2 + c[e + 1] * w3,
              c[a + 2] * w0 + c[b + 2] * w1 + c[d + 2] * w2 + c[e + 2] * w3);
          } else if (tileColorChanged) colors.setXYZ(offset, color.r, color.g, color.b);
          if (tileUVChanged) uvs.setXY(offset, ((swatch % 4) * A.cell + A.inset + texUV[i][0] * A.size) / (A.cell * A.columns),
            1 - (Math.floor(swatch / 4) * A.cell + A.inset + texUV[i][1] * A.size) / (A.cell * A.rows));
          offset++;
        }
      }
      if (colorChanged) colors.needsUpdate = true;
      if (uvChanged) uvs.needsUpdate = true;
      this._terrainColorMode = this.overlayMode;
    }

    _rebuildTerrainMesh(sim) {
      const N = this.gridSize;
      const ts = this.tileSize;
      const hw = this.halfWorld;
      this._terrainWater = new Uint8Array(N * N);
      for (let x = 0; x < N; x++) for (let y = 0; y < N; y++) {
        this._terrainWater[x * N + y] = Number(sim.grid[x][y].elevation === 0);
      }

      // 1. Compute smoothed corner heights by averaging up to 4 adjacent tiles
      for (let vx = 0; vx <= N; vx++) {
        for (let vz = 0; vz <= N; vz++) {
          let sum = 0, cnt = 0;
          for (let dx = -1; dx <= 0; dx++) {
            for (let dz = -1; dz <= 0; dz++) {
              const tx = vx + dx, tz = vz + dz;
              if (tx >= 0 && tz >= 0 && tx < N && tz < N) {
                const c = sim.grid[tx][tz];
                const e = c.elevation !== undefined ? c.elevation : (c.terrain === CB.TERRAIN.WATER ? 0 : 1);
                sum += e === 0 ? -0.24 : e * CB.ELEV_STEP;
                cnt++;
              }
            }
          }
          this.cornerY[vx][vz] = cnt > 0 ? sum / cnt : CB.ELEV_STEP;
        }
      }

      // 2. Sample a shared cubic surface. More samples round river bends and
      // hill contours; shared normals keep lighting smooth across tile borders.
      const D = CB.TERRAIN_DETAIL, segments = N * D, stride = segments + 1;
      this._heightSamples = new Float32Array(stride * stride);
      const heights = this._heightSamples, smoothNormals = new Float32Array(stride * stride * 3);
      for (let x = 0; x <= segments; x++) for (let y = 0; y <= segments; y++) {
        heights[x * stride + y] = this._sampleTerrainHeight(x / D, y / D);
      }
      for (let x = 0; x <= segments; x++) for (let y = 0; y <= segments; y++) {
        const left = Math.max(0, x - 1), right = Math.min(segments, x + 1);
        const top = Math.max(0, y - 1), bottom = Math.min(segments, y + 1);
        const nx = (heights[left * stride + y] - heights[right * stride + y]) / ((right - left) * ts / D);
        const nz = (heights[x * stride + top] - heights[x * stride + bottom]) / ((bottom - top) * ts / D);
        const length = Math.hypot(nx, 1, nz), i = (x * stride + y) * 3;
        smoothNormals[i] = nx / length; smoothNormals[i + 1] = 1 / length; smoothNormals[i + 2] = nz / length;
      }
      const positions = this.terrainMesh.geometry.attributes.position;
      const normals = this.terrainMesh.geometry.attributes.normal;
      let vertex = 0;
      for (let x = 0; x < N; x++) for (let y = 0; y < N; y++) {
        for (const [u, v] of this.terrainTileUV) {
          const sx = x * D + Math.round(u * D), sy = y * D + Math.round(v * D), i = sx * stride + sy;
          positions.setXYZ(vertex, (x + u) * ts - hw, heights[i], (y + v) * ts - hw);
          normals.setXYZ(vertex++, smoothNormals[i * 3], smoothNormals[i * 3 + 1], smoothNormals[i * 3 + 2]);
        }
      }
      positions.needsUpdate = normals.needsUpdate = true;
      this.terrainMesh.geometry.computeBoundingSphere();
      const marks = this.overlayMarks.geometry.attributes.position;
      marks.array.set(positions.array);
      for (let i = 1; i < marks.array.length; i += 3) marks.array[i] += 0.025;
      marks.needsUpdate = true;
      this.overlayMarks.geometry.boundingSphere = this.terrainMesh.geometry.boundingSphere.clone();
      this.overlayMarks.geometry.boundingSphere.center.y += 0.025;
      this._updateTerrainColors(sim);

      // 3. Populate perimeter diorama skirt
      const sArr = this.skirtMesh.geometry.attributes.position.array;
      let sIdx = 0;
      const botY = -0.35;
      const addSkirtQuad = (ax, ay, az, bx, by, bz) => {
        sArr[sIdx++] = ax; sArr[sIdx++] = ay; sArr[sIdx++] = az;
        sArr[sIdx++] = ax; sArr[sIdx++] = botY; sArr[sIdx++] = az;
        sArr[sIdx++] = bx; sArr[sIdx++] = botY; sArr[sIdx++] = bz;

        sArr[sIdx++] = ax; sArr[sIdx++] = ay; sArr[sIdx++] = az;
        sArr[sIdx++] = bx; sArr[sIdx++] = botY; sArr[sIdx++] = bz;
        sArr[sIdx++] = bx; sArr[sIdx++] = by; sArr[sIdx++] = bz;
      };
      for (let i = 0; i < segments; i++) {
        const a = i / D, b = (i + 1) / D, wa = a * ts - hw, wb = b * ts - hw;
        addSkirtQuad(wa, this._terrainHeightAt(a, 0), -hw, wb, this._terrainHeightAt(b, 0), -hw);
        addSkirtQuad(wb, this._terrainHeightAt(b, N), hw, wa, this._terrainHeightAt(a, N), hw);
        addSkirtQuad(-hw, this._terrainHeightAt(0, b), wb, -hw, this._terrainHeightAt(0, a), wa);
        addSkirtQuad(hw, this._terrainHeightAt(N, a), wa, hw, this._terrainHeightAt(N, b), wb);
      }
      this.skirtMesh.geometry.attributes.position.needsUpdate = true;
      const skirtUV = this.skirtMesh.geometry.attributes.uv;
      for (let i = 0; i < skirtUV.count; i++) {
        const j = i * 3;
        skirtUV.setXY(i, (Math.abs(sArr[j]) === hw ? sArr[j + 2] : sArr[j]) * 0.25, sArr[j + 1] * 0.45);
      }
      skirtUV.needsUpdate = true;
      this.skirtMesh.geometry.computeVertexNormals();

      // 4. A readable planning grid follows the same surface. Clip each line
      // at the waterline so the river never shows submerged checkerboard cells.
      const gArr = this.gridLines.geometry.attributes.position.array;
      let gIdx = 0;
      const lift = 0.035, waterY = this.waterPlane.position.y + 0.012;
      const addGrid = (ax, az, bx, bz) => {
        let ay = this._terrainHeightAt(ax, az), by = this._terrainHeightAt(bx, bz);
        if (ay <= waterY && by <= waterY) {
          for (let i = 0; i < 6; i++) gArr[gIdx++] = 0;
          return;
        }
        if (ay < waterY) {
          const t = (waterY - ay) / (by - ay);
          ax += (bx - ax) * t; az += (bz - az) * t; ay = waterY;
        } else if (by < waterY) {
          const t = (waterY - by) / (ay - by);
          bx += (ax - bx) * t; bz += (az - bz) * t; by = waterY;
        }
        gArr[gIdx++] = ax * ts - hw; gArr[gIdx++] = ay + lift; gArr[gIdx++] = az * ts - hw;
        gArr[gIdx++] = bx * ts - hw; gArr[gIdx++] = by + lift; gArr[gIdx++] = bz * ts - hw;
      };
      for (let x = 0; x <= N; x++) for (let y = 0; y < segments; y++) addGrid(x, y / D, x, (y + 1) / D);
      for (let y = 0; y <= N; y++) for (let x = 0; x < segments; x++) addGrid(x / D, y, (x + 1) / D, y);
      this.gridLines.geometry.attributes.position.needsUpdate = true;
      this.gridLines.geometry.computeBoundingSphere();
    }

    setHover(tile, valid, isInspect = false) {
      this.hoverTile = tile;
      if (!tile) {
        this.hoverMesh.visible = false;
        this.hoverOutline.visible = false;
        return;
      }
      const pos = this.gridToWorld(tile.x, tile.y);
      const sy = this.getSurfaceY(tile.x, tile.y);
      if (isInspect) {
        // Neutral subtle wireframe outline in Inspect mode so it's unmistakable you won't accidentally build!
        this.hoverMesh.visible = false;
        this.hoverOutline.position.set(pos.x, sy + 0.08, pos.z);
        this.hoverOutline.material.color.setHex(0xffffff);
        this.hoverOutline.visible = true;
        return;
      }
      this.hoverMesh.position.set(pos.x, sy + 0.06, pos.z);
      this.hoverMesh.material.color.setHex(valid ? 0x2ee59d : 0xff5252);
      this.hoverMesh.visible = true;

      this.hoverOutline.position.set(pos.x, sy + 0.08, pos.z);
      this.hoverOutline.material.color.setHex(valid ? 0xffffff : 0xff8a80);
      this.hoverOutline.visible = true;
    }

    setSelected(tile) {
      this.selectedTile = tile;
      if (!tile) {
        this.selectOutline.visible = false;
        return;
      }
      const pos = this.gridToWorld(tile.x, tile.y);
      const sy = this.getSurfaceY(tile.x, tile.y);
      this.selectOutline.position.set(pos.x, sy + 0.12, pos.z);
      this.selectOutline.visible = true;
    }

    setIncidentSites(sites, selected = 0, kind = 'flood') {
      this.incidentSites = sites.map(site => ({ ...site }));
      this.incidentIndex = selected;
      this.incidentKind = kind;
      this._buildIncidentMarkers(this.incidentRoot, sites, selected, kind);
      if (this._incidentSim?.size === this.gridSize) this._syncRecentIncidents(this._incidentSim);
      if (!sites.length) this.incidentCutaway = false;
      this._applyIncidentCutaway();
    }

    setIncidentCutaway(enabled) {
      this.incidentCutaway = enabled;
      this._applyIncidentCutaway();
    }

    _applyIncidentCutaway() {
      const site = this.incidentCutaway && this.incidentSites[this.incidentIndex];
      let changed = false;
      for (let x = 0; x < this.buildingGroups.length; x++) for (let y = 0; y < this.buildingGroups[x].length; y++) {
        const group = this.buildingGroups[x][y], cell = this._incidentSim?.grid[x]?.[y];
        const hidden = Boolean(site && cell && Math.max(Math.abs(x - site.x), Math.abs(y - site.y)) <= 2 &&
          (x !== site.x || y !== site.y) && !CB.BUILDINGS[cell.building]?.isRoad);
        if (Boolean(group.userData.incidentHidden) === hidden) continue;
        changed = true;
        group.userData.incidentHidden = hidden; group.visible = !hidden;
        this.buildingBatches?.setTile(x, y, group);
      }
      this.buildingBatches?.flush();
      if (changed && this.renderer.shadowMap) this.renderer.shadowMap.needsUpdate = true;
    }

    _syncRecentIncidents(sim) {
      this._incidentSim = sim;
      this.recentIncidentSites = sim.getRecentIncidentSites();
      const month = (sim.year - 1) * 12 + sim.month - 1;
      const signature = this._terrainSignature + ':' + month + JSON.stringify(this.recentIncidentSites.map(site => {
        const cell = sim.grid[site.x][site.y];
        return [site, cell.surface, cell.vegetation];
      }));
      if (signature !== this._recentIncidentSignature) {
        this._buildIncidentLandscape(sim, month);
        this._recentIncidentSignature = signature;
      }
      this.recentIncidentRoot.visible = this.overlayMode === 'none' && this.recentIncidentSites.length > 0;
    }

    // Historical reports locate sites without putting old water or flames back into the valley.
    _buildIncidentMarkers(group, sites, selected = -1) {
      this._clearGroup(group);
      group.visible = sites.length > 0;
      if (!sites.length) return;
      const lines = [], colors = [], color = new THREE.Color();
      sites.forEach((site, index) => {
        color.setHex(index === selected ? 0xf2ce7a : 0xb9a784).convertSRGBToLinear();
        for (const [u, v, du, dv] of [[0.06, 0.06, 1, 1], [0.94, 0.06, -1, 1],
          [0.94, 0.94, -1, -1], [0.06, 0.94, 1, -1]]) {
          for (const [a, b] of [[[u, v], [u + du * 0.22, v]], [[u, v], [u, v + dv * 0.22]]]) {
            for (const [x, y] of [a, b]) {
              lines.push((site.x + x) * this.tileSize - this.halfWorld,
                this._terrainHeightAt(site.x + x, site.y + y) + 0.065,
                (site.y + y) * this.tileSize - this.halfWorld);
              colors.push(color.r, color.g, color.b);
            }
          }
        }
      });
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      const outline = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
        vertexColors: true, depthTest: false, depthWrite: false, transparent: true, opacity: 0.85, toneMapped: false,
      }));
      outline.name = 'Report site corner highlights';
      outline.renderOrder = 101;
      group.add(outline);
      group.updateMatrixWorld(true);
    }

    _buildIncidentLandscape(sim, month) {
      const group = this.recentIncidentRoot;
      this._clearGroup(group);
      const positions = [], colors = [], alphas = [], water = [], flames = [];
      const color = new THREE.Color();
      const vertex = (p, hex, alpha, liquid) => {
        positions.push(...p);
        color.setHex(hex).convertSRGBToLinear();
        colors.push(color.r, color.g, color.b); alphas.push(alpha); water.push(liquid);
      };
      // Soft, irregular patches share the terrain's height and disappear into the grass at their edges.
      const patch = (site, radius, hex, opacity, liquid = false) => {
        const center = this.gridToWorld(site.x, site.y), sy = this.getSurfaceY(site.x, site.y);
        const cell = sim.grid[site.x][site.y];
        const plane = sy + 0.025 + Math.min(0.28, cell.surface * 0.22);
        const segments = 18, hash = CB.visualHash(sim.seed, site.x, site.y);
        const point = (angle, ring) => {
          const ripple = 0.9 + 0.09 * Math.sin(angle * 3 + hash % 13) + 0.06 * Math.sin(angle * 7 + hash % 5);
          const gx = Math.max(0.01, Math.min(this.gridSize - 0.01,
            site.x + 0.5 + Math.cos(angle) * radius * ring * ripple / this.tileSize));
          const gy = Math.max(0.01, Math.min(this.gridSize - 0.01,
            site.y + 0.5 + Math.sin(angle) * radius * ring * ripple / this.tileSize));
          const ground = this._terrainHeightAt(gx, gy);
          return { p: [gx * this.tileSize - this.halfWorld, liquid ? Math.max(ground + 0.012, plane) : ground + 0.018,
            gy * this.tileSize - this.halfWorld], alpha: liquid && ground > plane ? 0 : (1 - ring ** 4) * opacity };
        };
        const middle = { p: [center.x, liquid ? plane : sy + 0.018, center.z], alpha: opacity };
        const put = p => vertex(p.p, hex, p.alpha, liquid ? 1 : 0);
        for (let i = 0; i < segments; i++) {
          const a = i * Math.PI * 2 / segments, b = (i + 1) * Math.PI * 2 / segments;
          const innerA = point(a, 0.72), innerB = point(b, 0.72), outerA = point(a, 1), outerB = point(b, 1);
          put(middle); put(innerA); put(innerB);
          put(innerA); put(outerA); put(outerB);
          put(innerA); put(outerB); put(innerB);
        }
      };
      for (const site of this.recentIncidentSites) {
        const age = month - site.month, cell = sim.grid[site.x][site.y];
        const fade = [1, 0.6, 0.3][age] || 0;
        if (site.kind === 'flood') {
          patch(site, 1.38, 0x7d8170, 0.42 * fade);
          // Residual puddles reflect water still in the simulation. Dry lots retain only damp soil.
          if (cell.surface > 0.005) patch(site, 1.31,
            this._lerpHex(this._currentClimate.waterHex, 0x709a9c, 0.35),
            (0.52 + Math.min(0.2, cell.surface)) * fade, true);
        } else {
          patch(site, 1.3, 0x4b4840, 0.8 * fade);
          patch(site, 0.83, 0x343a36, 0.36 * fade);
          if (age === 0) {
            const hash = CB.visualHash(sim.seed, site.x, site.y);
            for (let i = 0; i < 3; i++) {
              const angle = i * Math.PI * 2 / 3 + hash % 7;
              const x = site.x + 0.5 + Math.cos(angle) * 0.29, z = site.y + 0.5 + Math.sin(angle) * 0.29;
              flames.push({ x: x * this.tileSize - this.halfWorld, z: z * this.tileSize - this.halfWorld,
                y: this._terrainHeightAt(x, z) + 0.035, height: 0.38 + ((hash + i * 13) % 25) / 100, phase: hash % 31 + i * 2 });
            }
          }
        }
      }
      if (positions.length) {
        const geometry = new THREE.BufferGeometry();
        for (const [key, values, size] of [['position', positions, 3], ['color', colors, 3], ['alpha', alphas, 1], ['liquid', water, 1]])
          geometry.setAttribute(key, new THREE.Float32BufferAttribute(values, size));
        const material = new THREE.ShaderMaterial({
          uniforms: { time: { value: this.time } }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
          vertexShader: `
            attribute vec3 color; attribute float alpha; attribute float liquid;
            varying vec3 vColor; varying float vAlpha; varying float vLiquid; varying vec2 vWorld;
            void main() { vColor=color; vAlpha=alpha; vLiquid=liquid; vWorld=position.xz;
              gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }
          `,
          fragmentShader: `
            uniform float time; varying vec3 vColor; varying float vAlpha; varying float vLiquid; varying vec2 vWorld;
            void main() {
              float ripple=pow(max(0.0,sin(vWorld.x*14.0+sin(vWorld.y*11.0)+time*0.8)),24.0);
              gl_FragColor=vec4(vColor+vec3(ripple*0.065*vLiquid),vAlpha);
              #include <encodings_fragment>
            }
          `,
        });
        const ground = new THREE.Mesh(geometry, material);
        ground.name = 'Puddles, damp soil and burn scars'; ground.renderOrder = 3;
        group.add(ground);
      }
      group.userData.flames = null;
      if (flames.length) {
        const shape = new THREE.LatheGeometry([new THREE.Vector2(0, 0), new THREE.Vector2(0.16, 0.06),
          new THREE.Vector2(0.23, 0.28), new THREE.Vector2(0.13, 0.58), new THREE.Vector2(0.055, 0.8), new THREE.Vector2(0, 1)], 7);
        const outer = new THREE.InstancedMesh(shape, new THREE.MeshBasicMaterial({
          color: new THREE.Color(0xec8545).convertSRGBToLinear(), transparent: true, opacity: 0.72, depthWrite: false,
        }), flames.length);
        const core = new THREE.InstancedMesh(shape, new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffdf8d).convertSRGBToLinear() }), flames.length);
        outer.name = 'Small flames at fresh burn sites'; core.name = 'Warm flame cores';
        outer.frustumCulled = core.frustumCulled = false;
        outer.instanceMatrix.setUsage(THREE.DynamicDrawUsage); core.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        group.add(outer, core); group.userData.flames = { outer, core, sites: flames };
        this._animateIncidentLandscape(0);
      }
      group.updateMatrixWorld(true);
    }

    _animateIncidentLandscape(time) {
      const group = this.recentIncidentRoot;
      const ground = group.children.find(mesh => mesh.material?.uniforms?.time);
      if (ground) ground.material.uniforms.time.value = time;
      const fire = group.userData.flames;
      if (!fire) return;
      const matrix = this._flameMatrix || (this._flameMatrix = new THREE.Matrix4());
      fire.sites.forEach((site, i) => {
        const height = site.height * (1 + Math.sin(time * 6 + site.phase) * 0.12);
        const sway = Math.sin(time * 4 + site.phase) * 0.035;
        matrix.makeScale(0.68, height, 0.68); matrix.setPosition(site.x + sway, site.y, site.z);
        fire.outer.setMatrixAt(i, matrix);
        matrix.makeScale(0.38, height * 0.68, 0.38); matrix.setPosition(site.x + sway + 0.015, site.y + 0.008, site.z);
        fire.core.setMatrixAt(i, matrix);
      });
      fire.outer.instanceMatrix.needsUpdate = fire.core.instanceMatrix.needsUpdate = true;
    }

    focusTiles(tiles) {
      if (!tiles.length) return;
      const positions = tiles.map(tile => ({ ...this.gridToWorld(tile.x, tile.y), y: this.getSurfaceY(tile.x, tile.y) }));
      const xs = positions.map(p => p.x), zs = positions.map(p => p.z);
      this.targetPan.set((Math.min(...xs) + Math.max(...xs)) / 2, 0, (Math.min(...zs) + Math.max(...zs)) / 2);
      const sin = Math.sin(this.targetYaw), cos = Math.cos(this.targetYaw);
      const right = positions.map(p => p.x * cos - p.z * sin);
      const down = positions.map(p => (p.x * sin + p.z * cos) * Math.sin(this.pitch) - p.y * Math.cos(this.pitch));
      const single = tiles.length === 1;
      let modelHeight = 2.7;
      if (single) {
        const group = this.buildingGroups[tiles[0].x]?.[tiles[0].y];
        const bounds = group && new THREE.Box3().setFromObject(group);
        modelHeight = bounds && !bounds.isEmpty() ? Math.max(0.2, bounds.max.y - bounds.min.y) : 0.2;
      }
      const spanX = Math.max(...right) - Math.min(...right) + this.tileSize * (single ? 1.8 : 2.5);
      const spanY = Math.max(...down) - Math.min(...down) + modelHeight * Math.cos(this.pitch) + this.tileSize * (single ? 1.1 : 2);
      const width = this.container.clientWidth || window.innerWidth, height = this.container.clientHeight || window.innerHeight;
      const freeWidth = width * (width <= 760 ? 0.9 : 0.55);
      const freeHeight = Math.max(80, height - (this.viewInsets?.top || 80) - (this.viewInsets?.bottom || 180) - (single ? 30 : 100));
      this.targetZoom = Math.max(0.08, Math.min(single ? 2.4 : 1.55, 30 * freeWidth / (height * spanX), 30 * freeHeight / (height * spanY)));
    }

    setRoadPreview(tiles = []) {
      if (!this.roadPreview) {
        if (!tiles.length) return;
        this.roadPreview = new THREE.Group();
        this.scene.add(this.roadPreview);
      }
      this._clearGroup(this.roadPreview);
      for (const tile of tiles) {
        const pos = this.gridToWorld(tile.x, tile.y);
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.04, 1.65),
          new THREE.MeshBasicMaterial({ color: tile.valid ? 0x81c784 : 0xef7770,
            transparent: true, opacity: 0.55, depthTest: false, depthWrite: false }));
        mesh.position.set(pos.x, this.getSurfaceY(tile.x, tile.y) + 0.13, pos.z);
        mesh.renderOrder = 10;
        this.roadPreview.add(mesh);
      }
      this.roadPreview.updateMatrixWorld(true);
    }

    setOverlay(mode) {
      mode = CB.resolveOverlayId(mode);
      if ((mode !== 'none') !== (this.overlayMode !== 'none') && this.renderer.shadowMap) {
        this.renderer.shadowMap.needsUpdate = true;
      }
      this.overlayMode = mode;
      this._applyOverlayVisibility();
    }

    _applyOverlayVisibility() {
      const overlayActive = this.overlayMode !== 'none';
      this.overlayMarks.visible = Boolean(CB.OVERLAY_BY_ID[this.overlayMode]?.shader);
      if (this.buildingsRoot) this.buildingsRoot.visible = true;
      for (const column of this.buildingGroups) {
        for (const group of column) {
          group.visible = !group.userData.incidentHidden && !(overlayActive && group.userData.planHidden);
        }
      }
      if (this.buildingBatches) {
        for (const mesh of this.buildingBatches.root.children) {
          mesh.visible = !(overlayActive && mesh.userData.planHidden);
        }
      }
      if (this.wildlifeGroup) this.wildlifeGroup.visible = !overlayActive;
      if (this.smokeGroup) this.smokeGroup.visible = !overlayActive;
    }

    syncSimulation(sim) {
      if (sim.size !== this.gridSize) {
        this.rebuildForGridSize(sim.size);
      }
      const previousSeason = this._currentSeasonIdx;
      this._currentClimate = sim.getClimate ? sim.getClimate() : CB.CLIMATES.temperate;
      this._currentSeasonIdx = sim.getSeasonIndex ? sim.getSeasonIndex() : 0;
      this._visualSeed = sim.seed || 0;
      this._shorePhase = (CB.visualHash(this._visualSeed) % 628) / 100;
      this._cityArt = CB.cityArt(this._currentClimate.id, this._visualSeed);
      this._recentFireTiles = new Set(sim.getRecentIncidentSites().filter(site => site.kind === 'fire').map(site => `${site.x},${site.y}`));
      const terrainMap = this.overlayMode === 'none' ? this.tex[`terrain_${this._currentClimate.id}`] || null : null;
      if (this.terrainMesh.material.map !== terrainMap) {
        this.terrainMesh.material.map = terrainMap;
        this.terrainMesh.material.needsUpdate = true;
      }

      // Update sky, fog & skirt palette to match climate!
      this.scene.background.setHex(this._currentClimate.skyHex);
      if (this.scene.fog) this.scene.fog.color.setHex(this._currentClimate.skyHex);
      if (this.skirtMesh) this.skirtMesh.material.color.setHex(this._currentClimate.cliffHex).convertSRGBToLinear();
      if (this.groundMesh) this.groundMesh.material.color.setHex(this._currentClimate.skyHex).convertSRGBToLinear();
      if (this.waterPlane) {
        this.waterPlane.material.color.setHex(this._currentClimate.waterHex).convertSRGBToLinear();
        this.waterPlane.visible = this.overlayMode === 'none';
      }
      if (this.gridLines) this.gridLines.material.opacity = this.overlayMode === 'none' ? 0.32 : 0.44;

      this.animatedItems = [];
      const smokeSources = [];
      const bioHotspots = [];

      const terrainSignature = this._visualSeed + ':' + sim.grid.map(column => column.map(cell => cell.elevation).join(',')).join('|');
      const terrainChanged = terrainSignature !== this._terrainSignature;
      if (terrainChanged) {
        this._rebuildTerrainMesh(sim);
        this._terrainSignature = terrainSignature;
      } else {
        this._updateTerrainColors(sim);
      }
      this._updateOverlayMarks(sim);
      const seasonChanged = previousSeason !== this._currentSeasonIdx;
      let shadowsChanged = terrainChanged;

      for (let x = 0; x < this.gridSize; x++) {
        for (let y = 0; y < this.gridSize; y++) {
          const cell = sim.grid[x][y];
          const elev = cell.elevation !== undefined ? cell.elevation : (cell.terrain === CB.TERRAIN.WATER ? 0 : 1);
          this.tileElevs[x][y] = elev;

          // Position building group smoothly on top of the hill surface
          const bGroup = this.buildingGroups[x][y];
          const surfY = this.getSurfaceY(x, y);
          const positionChanged = bGroup.position.y !== surfY;
          bGroup.position.y = surfY;

          // Compute visual signature for building
          const roadMask = cell.building && CB.BUILDINGS[cell.building].isRoad
            ? this._getRoadMask(sim, x, y)
            : 0;
          const slope = cell.building && CB.BUILDINGS[cell.building].isRoad && elev > 0
            ? this._getTileSlope(x, y)
            : { pitchX: 0, pitchZ: 0 };
          const slopeKey = `${slope.pitchX.toFixed(2)},${slope.pitchZ.toFixed(2)}`;
          const bridgeDeckY = cell.building && CB.BUILDINGS[cell.building].isRoad && cell.terrain === CB.TERRAIN.WATER
            ? this._getBridgeDeckWorldY(sim, x, y)
            : 0;
          const burn = this._recentFireTiles.has(`${x},${y}`) ? Math.round((1 - cell.vegetation) * 10) / 10 : 0;
          const sig = `${this._currentClimate.id}|${this._visualSeed}|${cell.terrain}|${elev}|${cell.building || ''}|${cell.level}|${cell.abandoned ? 1 : 0}|${cell.constructionTimer > 0 ? 1 : 0}|${cell.maturity || 0}|${roadMask}|${cell.landmark ? 'L' : ''}|${slopeKey}|${bridgeDeckY.toFixed(2)}|${burn}`;

          if (this.buildingSigs[x][y] !== sig) {
            this.buildingSigs[x][y] = sig;
            this._rebuildTileVisual(x, y, cell, roadMask, slope, bridgeDeckY);
            this.buildingBatches.setTile(x, y, bGroup);
            shadowsChanged = true;
          } else {
            if (positionChanged) {
              this.buildingBatches.setTile(x, y, bGroup);
              shadowsChanged = true;
            }
            // Seasons tint existing foliage rather than regenerating the entire town.
            if (seasonChanged && !cell.abandoned) {
              const materials = new Set();
              bGroup.traverse(object => {
                if (object.material?.userData.foliage) materials.add(object.material);
              });
              for (const material of materials) {
                const { x, z, style, seed, burn = 0 } = material.userData.foliage;
                material.color.setHex(this._lerpHex(this._treeColor(x, z, style, seed), 0x555449, burn)).convertSRGBToLinear();
              }
              this.buildingBatches.updateColors(x, y);
            }
          }

          // Track animated elements & hotspots
          if (bGroup.userData.animRefs) {
            for (const ref of bGroup.userData.animRefs) {
              this.animatedItems.push(ref);
            }
          }
          if (cell.building === 'coal' || (cell.building === 'industrial' && cell.level >= 1 && cell.level <= 2 && !cell.abandoned)) {
            const p = this.gridToWorld(x, y);
            smokeSources.push({ x: p.x, z: p.z, y: surfY + (cell.building === 'coal' ? 2.5 : 1.5) });
          }
          if (cell.biodiversity >= 5.5) {
            const p = this.gridToWorld(x, y);
            bioHotspots.push({ x: p.x, z: p.z, bio: cell.biodiversity });
          }
        }
      }
      if (this.selectedTile) this.setSelected(this.selectedTile);
      if (terrainChanged && this.incidentSites.length) this.setIncidentSites(this.incidentSites, this.incidentIndex, this.incidentKind);
      this._syncRecentIncidents(sim);
      this._applyIncidentCutaway();

      const month = (sim.year - 1) * 12 + sim.month - 1;
      const burnSources = this.recentIncidentSites.filter(site => site.kind === 'fire' && site.month === month)
        .map(site => ({ ...this.gridToWorld(site.x, site.y), y: this.getSurfaceY(site.x, site.y) + 0.3 }));
      smokeSources.unshift(...burnSources);

      // Assign smoke sources
      for (let i = 0; i < this.smokeParticles.length; i++) {
        const sp = this.smokeParticles[i];
        if (smokeSources.length > 0 && i < smokeSources.length * 4) {
          const src = smokeSources[i % smokeSources.length];
          sp.origin.set(src.x, src.y, src.z);
          sp.active = true;
          sp.mesh.visible = true;
        } else {
          sp.active = false;
          sp.mesh.visible = false;
        }
      }

      // Assign wildlife actors proportional to organic life score
      const activeCount = Math.floor((sim.metrics.organic / 100) * this.wildlifeActors.length);
      for (let i = 0; i < this.wildlifeActors.length; i++) {
        const w = this.wildlifeActors[i];
        if (i < activeCount && bioHotspots.length > 0) {
          const spot = bioHotspots[(i * 7) % bioHotspots.length];
          w.cx = spot.x;
          w.cz = spot.z;
          w.group.visible = true;
        } else {
          w.group.visible = false;
        }
      }

      this.buildingBatches.flush();
      this._applyOverlayVisibility();
      if (shadowsChanged && this.renderer.shadowMap) this.renderer.shadowMap.needsUpdate = true;
      // Camera movement, ecology, and tax changes do not change road connectivity.
      const roadSignature = terrainSignature + sim.grid.map(column => column.map(cell =>
        CB.BUILDINGS[cell.building]?.isRoad ? cell.building : '').join(',')).join('|');
      if (roadSignature !== this._roadSignature) {
        this._rebuildRoadGraph(sim);
        this._roadSignature = roadSignature;
      } else {
        this._updateTraffic(sim);
      }
      if (terrainChanged) this.scene.updateMatrixWorld(true);
    }

    _rebuildRoadGraph(sim) {
      this.roadNodes.clear();
      const N = this.gridSize;
      for (let x = 0; x < N; x++) {
        for (let y = 0; y < N; y++) {
          const c = sim.grid[x][y];
          if (!c.building || !CB.BUILDINGS[c.building].isRoad) continue;
          const pos = this.gridToWorld(x, y);
          const roadElev = c.terrain === CB.TERRAIN.WATER ? 1 : (c.elevation || 1);
          const wy = c.terrain === CB.TERRAIN.WATER
            ? (this._getBridgeDeckWorldY(sim, x, y) + 0.08)
            : (this.getSurfaceY(x, y) + 0.08);
          this.roadNodes.set(`${x},${y}`, { x, y, wx: pos.x, wy, wz: pos.z, elev: roadElev, neighbors: [] });
        }
      }

      for (const [key, node] of this.roadNodes.entries()) {
        for (const { dx, dy } of CB.ROAD_DIRECTIONS) {
          const nKey = `${node.x + dx},${node.y + dy}`;
          const nb = this.roadNodes.get(nKey);
          if (nb && CB.roadsConnect(sim.grid, node.x, node.y, nb.x, nb.y)) {
            node.neighbors.push(nKey);
          }
        }
      }

      this._validRoadKeys = Array.from(this.roadNodes.keys()).filter((k) => this.roadNodes.get(k).neighbors.length > 0);
      this._updateTraffic(sim);
    }

    _updateTraffic(sim) {
      const validKeys = this._validRoadKeys || [];
      // One car per 10 people who drive to work; one bus per bus stop once people live here.
      // An empty town has empty streets. At most one vehicle per road tile, so queues can move.
      const drivers = sim.stats.carCommuters || 0;
      const hasRoads = validKeys.length >= 2;
      let carsLeft = hasRoads ? Math.ceil(drivers / 10) : 0;
      let busesLeft = hasRoads && sim.stats.population > 0 ? sim.stats.busStopCount || 0 : 0;
      let roomLeft = validKeys.length;
      this.trafficSlowdown = 1 - 0.65 * (sim.stats.congestion || 0);

      for (let i = 0; i < this.vehicles.length; i++) {
        const v = this.vehicles[i];
        const wanted = roomLeft > 0 && (v.isBus ? busesLeft > 0 : carsLeft > 0);
        if (wanted) {
          roomLeft--;
          if (v.isBus) busesLeft--;
          else carsLeft--;
          v.active = true;
          v.group.visible = true;
          if (!v.fromKey || !this.roadNodes.get(v.fromKey)?.neighbors.includes(v.toKey)) {
            const startKey = validKeys[(i * 5) % validKeys.length];
            const startNode = this.roadNodes.get(startKey);
            v.fromKey = startKey;
            v.toKey = startNode.neighbors[i % startNode.neighbors.length];
            v.prevKey = null;
            v.nextKey = null;
            v.t = (i * 0.37) % 1;
          }
        } else {
          v.active = false;
          v.group.visible = false;
          v.fromKey = null;
          v.toKey = null;
        }
      }
    }

    _getBridgeDeckWorldY(sim, x, y) {
      // Match bridge deck smoothly to adjacent riverbank road heights so there is no step!
      let sum = 0, cnt = 0;
      for (const { dx, dy } of CB.ROAD_DIRECTIONS) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < this.gridSize && ny < this.gridSize) {
          const nc = sim.grid[nx][ny];
          if (nc.terrain !== CB.TERRAIN.WATER && CB.roadsConnect(sim.grid, x, y, nx, ny)) {
            sum += this.getSurfaceY(nx, ny);
            cnt++;
          }
        }
      }
      const targetY = cnt > 0 ? sum / cnt + 0.03 : 0.42;
      return Math.max(0.32, Math.min(0.62, targetY));
    }

    _getRoadMask(sim, x, y) {
      let mask = 0;
      for (const { dx, dy, bit } of CB.ROAD_DIRECTIONS) {
        if (CB.roadsConnect(sim.grid, x, y, x + dx, y + dy)) mask |= bit;
      }
      return mask;
    }

    _getRoadRampMask(sim, x, y) {
      // Bitmask of adjacent road neighbors that are 1 level higher than this tile
      let mask = 0;
      const myElev = sim.grid[x][y].elevation;
      const isHigher = (nx, ny) => {
        if (nx < 0 || ny < 0 || nx >= this.gridSize || ny >= this.gridSize) return false;
        const nc = sim.grid[nx][ny];
        if (!nc.building || !CB.BUILDINGS[nc.building].isRoad) return false;
        const nElev = nc.terrain === CB.TERRAIN.WATER ? 1 : nc.elevation;
        return nElev === myElev + 1;
      };
      if (isHigher(x, y - 1)) mask |= 1;
      if (isHigher(x + 1, y)) mask |= 2;
      if (isHigher(x, y + 1)) mask |= 4;
      if (isHigher(x - 1, y)) mask |= 8;
      return mask;
    }

    _computeTileColor(cell) {
      const clim = this._currentClimate || CB.CLIMATES.temperate;
      const sIdx = this._currentSeasonIdx || 0;
      if (this.overlayMode === 'none') {
        if (cell.terrain === CB.TERRAIN.WATER) {
          return cell.pollution > 4 ? 0x3b6966 : clim.waterHex;
        }
        let baseCol = clim.grassHex;
        if (cell.terrain === CB.TERRAIN.FERTILE) baseCol = clim.fertileHex;
        else if (cell.terrain === CB.TERRAIN.OLD_FOREST) baseCol = clim.oldForestHex;
        else if (cell.terrain === CB.TERRAIN.ROCK) baseCol = this._lerpHex(clim.cliffHex, 0xb9b7ab, 0.55);
        // Each elevation step is a visibly lighter shade, so hills read at a glance.
        else if ((cell.elevation || 1) >= 2) baseCol = this._lerpHex(clim.grassHex, clim.highlandHex, Math.min(1, ((cell.elevation || 1) - 1) * 0.45));
        else if (cell.pollution > 5) baseCol = 0x878358;
        else if (cell.greenery > 4) baseCol = this._lerpHex(clim.grassHex, clim.fertileHex, 0.55);

        // Subtle seasonal flavor in Temperate & Polar climates!
        if (clim.id === 'temperate' && sIdx === 2) {
          baseCol = this._lerpHex(baseCol, 0xc7a354, 0.2); // Golden autumn tint
        } else if (clim.id === 'temperate' && sIdx === 3 && (cell.elevation || 1) >= 2) {
          baseCol = this._lerpHex(baseCol, 0xeef5f9, 0.35); // Light winter snow on hills
        } else if (clim.id === 'polar' && sIdx === 3) {
          baseCol = this._lerpHex(baseCol, 0xf0f6fa, 0.52); // Polar winter blanket
        }
        if (cell.stream) baseCol = this._lerpHex(baseCol, clim.waterHex, 0.6);
        if (cell.surface > CB.WATER.floodDepth && cell.terrain !== CB.TERRAIN.WATER) {
          baseCol = this._lerpHex(baseCol, clim.waterHex, Math.min(0.65, cell.surface * 0.35));
        }
        if (cell.snow > 0) baseCol = this._lerpHex(baseCol, 0xf0f6fa, Math.min(0.8, cell.snow * 0.4));
        if (cell.reserveWear > 0 || cell.damage > 0) baseCol = this._lerpHex(baseCol, 0x9b7856, Math.max(cell.reserveWear, cell.damage) * 0.45);
        return baseCol;
      }

      return CB.getOverlayColor(this.overlayMode, cell) ?? clim.grassHex;
    }

    _lerpHex(from, to, amount) {
      return CB.lerpHex(from, to, amount);
    }

    _clearGroup(group) {
      if (group === this.baseGroup && this.buildingBatches) {
        this.buildingBatches.dispose();
        this.buildingBatches = null;
      }
      // Textures belong to the renderer, while geometries/materials belong to each tile.
      // Dispose shared resources once within this subtree, then detach its objects.
      const geometries = new Set(), materials = new Set();
      for (const child of group.children) child.traverse(object => {
        if (object.geometry) geometries.add(object.geometry);
        if (object.material) {
          for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material);
        }
      });
      group.clear();
      geometries.forEach(geometry => geometry.dispose());
      materials.forEach(material => material.dispose());
      group.userData.animRefs = [];
    }

    _addBoardLayer(width, depth, baseY, color) {
      const half = width / 2, radius = 1.1;
      const shape = new THREE.Shape();
      shape.moveTo(-half + radius, -half);
      shape.lineTo(half - radius, -half);
      shape.quadraticCurveTo(half, -half, half, -half + radius);
      shape.lineTo(half, half - radius);
      shape.quadraticCurveTo(half, half, half - radius, half);
      shape.lineTo(-half + radius, half);
      shape.quadraticCurveTo(-half, half, -half, half - radius);
      shape.lineTo(-half, -half + radius);
      shape.quadraticCurveTo(-half, -half, -half + radius, -half);
      const geometry = new THREE.ExtrudeGeometry(shape, {
        depth, bevelEnabled: true, bevelSize: 0.12, bevelThickness: 0.06, bevelSegments: 2, steps: 1, curveSegments: 4,
      });
      const layer = new THREE.Mesh(geometry, this._mat(color));
      layer.rotation.x = -Math.PI / 2;
      layer.position.y = baseY;
      layer.castShadow = true;
      layer.receiveShadow = true;
      this.baseGroup.add(layer);
    }

    // Storybook palette: no color is dark or harsh. Strong colors lose some saturation and
    // dark colors move toward a mid tone, so every model sits in the same soft range.
    _soft(hex) {
      this._softCache = this._softCache || new Map();
      if (this._softCache.has(hex)) return this._softCache.get(hex);
      const color = new THREE.Color(hex), hsl = { h: 0, s: 0, l: 0 };
      color.getHSL(hsl);
      const s = Math.min(hsl.s, 0.48);
      const l = hsl.l < 0.64 ? hsl.l + (0.64 - hsl.l) * 0.45 : hsl.l;
      const soft = color.setHSL(hsl.h, s, l).getHex();
      this._softCache.set(hex, soft);
      return soft;
    }

    // A box with soft corners: one smooth step around each edge.
    _softBoxGeometry(w, h, d) {
      const smallest = Math.min(w, h, d);
      if (smallest < 0.09) return new THREE.BoxGeometry(w, h, d);
      const r = Math.min(0.075, smallest * 0.3);
      const geometry = new THREE.BoxGeometry(w, h, d, 3, 3, 3);
      const pos = geometry.attributes.position, nor = geometry.attributes.normal;
      const half = [w / 2, h / 2, d / 2];
      const p = [0, 0, 0], inner = [0, 0, 0];
      for (let i = 0; i < pos.count; i++) {
        p[0] = pos.getX(i); p[1] = pos.getY(i); p[2] = pos.getZ(i);
        for (let a = 0; a < 3; a++) {
          const limit = half[a] - r;
          // Move the inner grid lines to where the rounding starts.
          if (Math.abs(p[a]) < half[a] - 1e-6) p[a] = Math.sign(p[a]) * limit;
          inner[a] = Math.max(-limit, Math.min(limit, p[a]));
        }
        const dx = p[0] - inner[0], dy = p[1] - inner[1], dz = p[2] - inner[2];
        const len = Math.hypot(dx, dy, dz);
        if (len > 0) {
          pos.setXYZ(i, inner[0] + (dx / len) * r, inner[1] + (dy / len) * r, inner[2] + (dz / len) * r);
          nor.setXYZ(i, dx / len, dy / len, dz / len);
        } else {
          pos.setXYZ(i, p[0], p[1], p[2]);
        }
      }
      // Keep the texture even: the inner grid lines moved, so their texture coordinates move too.
      // BoxGeometry makes 16 vertices per side, in the order +x, -x, +y, -y, +z, -z.
      const uv = geometry.attributes.uv;
      const spans = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
      const even = (t, span) => (Math.abs(t - 1 / 3) < 0.01 ? r / span : Math.abs(t - 2 / 3) < 0.01 ? 1 - r / span : t);
      for (let i = 0; i < uv.count; i++) {
        const [uSpan, vSpan] = spans[Math.floor(i / 16)];
        uv.setXY(i, even(uv.getX(i), uSpan), even(uv.getY(i), vSpan));
      }
      return geometry;
    }

    // Three small puffs of smoke above a chimney.
    _addSmoke(group, x, y, z) {
      const material = this._mat(0xfffaf0, null, { transparent: true, opacity: 0.85 });
      [[0, 0, 0.07], [0.07, 0.15, 0.095], [0.02, 0.33, 0.12]].forEach(([ox, oy, r]) => {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), material);
        puff.position.set(x + ox, y + oy, z);
        group.add(puff);
      });
    }

    // A friendly street front for a plain facade: an arched door under a small awning,
    // and a window box with flowers. `z` is the front wall, `x` the door position.
    _addFrontCharm(group, z, seed, x = -0.28) {
      const awning = CB.ART.awnings[seed % CB.ART.awnings.length];
      this._addBox(group, 0.22, 0.34, 0.06, 0xb48a6c, x, 0.17, z + 0.02, false);
      const arch = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.06, 12, 1, false, 0, Math.PI), this._mat(0xb48a6c));
      arch.rotation.set(Math.PI / 2, Math.PI / 2, 0);
      arch.position.set(x, 0.34, z + 0.02);
      group.add(arch);
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 5), this._mat(0xf3d79a));
      knob.position.set(x + 0.06, 0.18, z + 0.06);
      group.add(knob);
      const shade = this._addBox(group, 0.38, 0.06, 0.22, awning, x, 0.53, z + 0.1, false);
      shade.rotation.x = 0.35;
      this._addBox(group, 0.36, 0.08, 0.11, 0xb68b70, x + 0.55, 0.3, z + 0.05, false);
      this._addFlowers(group, x + 0.43, z + 0.07, seed, 3, 0.26);
      this._addBox(group, 0.34, 0.03, 0.26, 0xe6dcc6, x, 0.015, z + 0.16, false, 'pavers');
    }

    _mat(color, texKey = null, extra = null) {
      const art = this._cityArt;
      if (art && ['brick', 'siding', 'windowsWarm', 'shingles'].includes(texKey)) {
        const roof = texKey === 'shingles';
        const palette = roof ? art.roofs : art.walls;
        const index = ((this._tileArtSeed || 0) + (roof ? art.roofOffset : art.paletteOffset)) % palette.length;
        color = this._lerpHex(color, palette[index], roof ? 0.9 : 0.78);
        if (roof) texKey = art.roof;
        else if (texKey !== 'windowsWarm') texKey = art.wall;
      } else if (art && PLANTED_COLORS.has(color)) {
        color = this._lerpHex(color, art.leaves[((this._tileArtSeed || 0) >>> 4) % art.leaves.length], 0.7);
        texKey = texKey || 'foliage';
      } else if (!['foliage', 'bark', 'stone'].includes(texKey)) color = this._soft(color);
      // Palette hex values and canvas images are sRGB; Three r128 shades in linear light.
      const opts = { color: new THREE.Color(color).convertSRGBToLinear() };
      if (texKey && this.tex && this.tex[texKey]) opts.map = this.tex[texKey];
      if (extra) Object.assign(opts, extra);
      return new THREE.MeshLambertMaterial(opts);
    }

    _addBox(group, w, h, d, color, x, y, z, castShadow = true, texKey = null) {
      const m = new THREE.Mesh(
        this._softBoxGeometry(w, h, d),
        this._mat(color, texKey)
      );
      m.position.set(x, y, z);
      m.castShadow = castShadow;
      m.receiveShadow = true;
      group.add(m);
      return m;
    }

    _treeColor(x, z, style, seed = this._tileArtSeed || 0) {
      const art = this._cityArt || CB.cityArt('temperate');
      const hash = CB.visualHash(this._visualSeed ^ seed, Math.round(x * 100), Math.round(z * 100));
      if (['pine', 'spruce', 'cypress', 'palm'].includes(style)) return art.needles[hash % art.needles.length];
      const season = this._currentSeasonIdx || 0;
      const temperate = ['temperate', 'oceanic', 'polar'].includes(this._currentClimate?.id);
      const flowering = temperate && season === 0 && hash % 7 === 0;
      const colors = temperate && season === 2 ? CB.ART.autumn : flowering ? CB.ART.blossom : art.leaves;
      return colors[hash % colors.length];
    }

    _addTree(group, x, z, scale = 1.0, style = 'broad') {
      const art = this._cityArt || CB.cityArt('temperate');
      style = style === 'pine' ? art.trees[0] : style === 'broad' ? art.trees[1] : style;
      const tree = new THREE.Group();
      tree.name = `${style} tree`;
      tree.position.set(x, 0, z);
      const hash = CB.visualHash(this._tileArtSeed, Math.round(x * 100), Math.round(z * 100));
      tree.rotation.y = (hash % 628) / 100;
      tree.scale.setScalar(scale * (0.94 + (hash % 13) / 100));
      const burn = this._tileBurn || 0;
      const foliage = this._mat(this._lerpHex(this._treeColor(x, z, style), 0x555449, burn), 'foliage');
      foliage.userData.foliage = { x, z, style, seed: this._tileArtSeed || 0, burn };
      const bark = style === 'birch' ? 0xdfddc8 : style === 'olive' ? 0x887d61 : 0x8e7252;
      const trunkMat = this._mat(this._lerpHex(bark, 0x3f433c, burn), 'bark');
      const add = (geometry, material, px, py, pz, sx = 1, sy = 1, sz = 1) => {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.set(px, py, pz); mesh.scale.set(sx, sy, sz);
        if (material === foliage) mesh.scale.multiplyScalar(1 - burn * 0.68);
        mesh.castShadow = mesh.receiveShadow = true;
        tree.add(mesh); return mesh;
      };
      const trunkH = style === 'palm' ? 1.12 : style === 'jungle' ? 0.8 : style === 'acacia' ? 0.62 : 0.46;
      const trunk = add(new THREE.CylinderGeometry(0.035, 0.07, trunkH, 7), trunkMat, 0, trunkH / 2, 0);
      if (style === 'palm') {
        trunk.rotation.z = 0.1;
        // Seven ridged, arching fronds: a clean palm silhouette without alpha cards.
        for (let i = 0; i < 7; i++) {
          const geometry = new THREE.BufferGeometry();
          const pts = [0,0,0, 0.22,0.12,0, 0.44,0.04,0, 0.67,-0.22,0,
            0.2,0.08,-0.12, 0.43,0,-0.1, 0.2,0.08,0.12, 0.43,0,0.1];
          geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
          geometry.setIndex([0,1,4, 0,6,1, 1,5,4, 1,2,5, 1,7,2, 1,6,7, 2,3,5, 2,7,3]);
          geometry.computeVertexNormals();
          const frond = add(geometry, foliage, -0.1, trunkH, 0);
          frond.rotation.y = i * Math.PI * 2 / 7;
        }
      } else if (['pine', 'spruce', 'cypress'].includes(style)) {
        const cypress = style === 'cypress', spruce = style === 'spruce';
        const tiers = cypress ? 3 : 4;
        for (let i = 0; i < tiers; i++) {
          const radius = cypress ? 0.19 - i * 0.035 : (spruce ? 0.35 : 0.38) - i * 0.075;
          add(new THREE.ConeGeometry(radius, cypress ? 0.78 : 0.58, 9), foliage,
            0, 0.56 + i * (cypress ? 0.24 : 0.23), 0);
        }
      } else {
        const flat = ['olive', 'acacia'].includes(style), jungle = style === 'jungle';
        const crownY = trunkH + (flat ? 0.12 : 0.25);
        const clusters = [[0, 0.1, 0, 0.34], [0.2, 0, 0.12, 0.27], [-0.2, 0.02, -0.1, 0.29]];
        for (const [px, py, pz, radius] of clusters) {
          const branch = add(new THREE.CylinderGeometry(0.018, 0.034, 0.38, 5), trunkMat, px * 0.6, trunkH - 0.04, pz * 0.6);
          branch.rotation.z = -px * 2;
          add(new THREE.SphereGeometry(radius, 9, 6), foliage, px, crownY + py, pz,
            jungle ? 1.25 : style === 'acacia' ? 1.4 : 1, flat ? 0.48 : style === 'birch' ? 1.35 : 1, jungle ? 1.15 : 1);
        }
        if (style === 'birch') {
          const scars = this._mat(0x5e6256, 'bark');
          for (let i = 0; i < 3; i++) add(new THREE.CylinderGeometry(0.047, 0.05, 0.025, 7), scars, 0, 0.1 + i * 0.12, 0);
        }
      }
      group.add(tree);
      return tree;
    }

    _rebuildTileVisual(x, y, cell, roadMask, slope = { pitchX: 0, pitchZ: 0 }, bridgeDeckY = 0.42) {
      const group = this.buildingGroups[x][y];
      this._clearGroup(group);
      this._tileArtSeed = CB.visualHash(this._visualSeed, x, y);
      this._tileBurn = this._recentFireTiles?.has(`${x},${y}`) ? Math.round((1 - cell.vegetation) * 10) / 10 : 0;
      // Planning colors and marks must remain readable under forest canopies.
      // Roads and service infrastructure provide the useful map landmarks.
      group.userData.planHidden = !cell.building || Boolean(CB.BUILDINGS[cell.building]?.isZone || CB.BUILDINGS[cell.building]?.isNature);
      const animRefs = group.userData.animRefs;

      // Natural ground when no building is placed. A reserve keeps the ground as it is.
      const isReserve = cell.building === 'reserve';
      if (!cell.building || isReserve) {
        if (isReserve) this._buildReserve(group, cell, x * 31 + y * 17, animRefs);
        if (cell.terrain === CB.TERRAIN.OLD_FOREST) {
          const pine = ((x * 37 + y * 13) % 100) / 100 < (this._currentClimate?.pineBias ?? 0.4);
          const highStyle = (cell.elevation || 1) >= 3 || pine ? 'pine' : 'broad';
          // A landmark grove has grown taller.
          const tall = cell.landmark ? 1.4 : 1;
          this._addTree(group, -0.45, -0.35, 1.15 * tall, pine ? 'pine' : 'broad', animRefs);
          this._addTree(group, 0.42, -0.25, 1.0 * tall, highStyle, animRefs);
          this._addTree(group, 0.05, 0.42, 1.25 * tall, highStyle, animRefs);
          this._addTree(group, -0.42, 0.45, 0.85 * tall, 'pine', animRefs);
        }
        if (cell.terrain === CB.TERRAIN.ROCK) this._addBoulders(group, x * 31 + y * 17);
        if (cell.terrain === CB.TERRAIN.GRASS && (x * 31 + y * 17) % 19 === 0 && this._currentClimate?.id !== 'arid') {
          this._addFlowers(group, -0.3, 0.22, x + y, 3);
        }
        if (cell.terrain === CB.TERRAIN.GRASS && this._tileArtSeed % 11 === 0) {
          this._addGroundCover(group, this._tileArtSeed);
        }
        if (cell.constructionTimer > 0) this._addConstructionCones(group);
        return;
      }

      const b = cell.building;
      const lvl = cell.level !== undefined ? cell.level : 1;
      const seed = this._tileArtSeed % 10000;

      if (b === 'road' || b === 'avenue') {
        if (cell.terrain === CB.TERRAIN.WATER) {
          this._buildBridge(group, roadMask, b === 'avenue', animRefs, bridgeDeckY);
        } else {
          this._buildRoad(group, roadMask, b === 'avenue', animRefs, slope);
        }
      } else if (CB.BUILDINGS[b]?.isZone && lvl === 0) {
        this._buildVacantZone(group, b);
      } else {
        const builder = MODEL_BUILDERS[b];
        if (builder) this[builder](group, { level: lvl, seed, animRefs, maturity: cell.maturity || 1 });
        if (CB.BUILDINGS[b]?.isZone && cell.abandoned) this._applyAbandonedStyle(group);
      }

      // Subtle orange construction cones while tile is actively under construction / disrupted
      if (cell.constructionTimer > 0) {
        this._addConstructionCones(group);
      }
    }

    _addConstructionCones(group) {
      const coneMat = new THREE.MeshLambertMaterial({ color: 0xff6d00 });
      const baseMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
      for (const [cx, cz] of [[-0.78, 0.78], [0.78, -0.78]]) {
        const base = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.04, 0.16), baseMat);
        base.position.set(cx, 0.04, cz);
        const cone = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.22, 6), coneMat);
        cone.position.set(cx, 0.15, cz);
        group.add(base, cone);
      }
    }

    _buildCurvedRoadMesh(w, h, color, cornerX, cornerZ, aStart, aEnd) {
      // Smooth quarter-circle road arc around (cornerX, cornerZ) from edge-center to edge-center
      const half = this.tileSize / 2;
      const rIn = half - w / 2;
      const rOut = half + w / 2;
      const shape = new THREE.Shape();
      shape.absarc(0, 0, rOut, aStart, aEnd, false);
      shape.absarc(0, 0, rIn, aEnd, aStart, true);
      shape.closePath();

      const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 16 });
      // Rotate from XY plane into XZ plane (shape +Y becomes -Z)
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, this._mat(color, 'asphalt'));
      mesh.position.set(cornerX, 0.01, cornerZ);
      mesh.receiveShadow = true;
      return mesh;
    }

    _buildRoad(group, mask, isAvenue, animRefs, slope = { pitchX: 0, pitchZ: 0 }) {
      const roadColor = isAvenue ? CB.ART.avenue : CB.ART.road;
      const w = isAvenue ? 0.92 : 1.04;
      const h = 0.08;
      const half = this.tileSize / 2;

      // Tilt road container gently to hug smooth rolling hill slopes!
      const roadTilt = new THREE.Group();
      roadTilt.rotation.x = slope.pitchX;
      roadTilt.rotation.z = slope.pitchZ;
      group.add(roadTilt);

      if (mask & 240) {
        this._buildRoadSpokes(roadTilt, mask, w, h, roadColor);
        if (isAvenue) {
          for (const [tx, tz] of [[-0.72, -0.72], [0.72, -0.72], [-0.72, 0.72], [0.72, 0.72]]) {
            const inRoad = CB.ROAD_DIRECTIONS.some(({ dx, dy, bit }) => (mask & bit) &&
              tx * dx + tz * dy > 0 && Math.abs(tx * dy - tz * dx) / Math.hypot(dx, dy) < w / 2 + 0.22);
            if (inRoad) continue;
            this._addBox(roadTilt, 0.3, 0.1, 0.3, 0x558b2f, tx, 0.05, tz, false);
            this._addTree(group, tx, tz, 0.5, 'broad', animRefs);
          }
        }
        return;
      }

      // Pure 90-degree corner masks -> render a smooth sweeping curved road!
      // In rotated XY->XZ: angle 0 = +X, PI/2 = -Z (N), PI = -X (W), 3*PI/2 = +Z (S)
      const cornerCurves = {
        3:  { cx:  half, cz: -half, a0: Math.PI,          a1: Math.PI * 1.5, trees: [[-0.68, 0.68], [0.68, -0.68]] }, // N + E
        6:  { cx:  half, cz:  half, a0: Math.PI * 0.5,    a1: Math.PI,       trees: [[-0.68, -0.68], [0.68, 0.68]] }, // E + S
        12: { cx: -half, cz:  half, a0: 0,                a1: Math.PI * 0.5, trees: [[0.68, -0.68], [-0.68, 0.68]] }, // S + W
        9:  { cx: -half, cz: -half, a0: Math.PI * 1.5,    a1: Math.PI * 2,   trees: [[0.68, 0.68], [-0.68, -0.68]] }, // W + N
      };

      if (cornerCurves[mask]) {
        const cc = cornerCurves[mask];
        roadTilt.add(this._buildCurvedRoadMesh(w, h, roadColor, cc.cx, cc.cz, cc.a0, cc.a1));
        // Curved dashed center stripe
        const stripe = this._buildCurvedRoadMesh(0.08, 0.015, 0xeceff1, cc.cx, cc.cz, cc.a0 + 0.25, cc.a1 - 0.25);
        stripe.position.y = h + 0.005;
        roadTilt.add(stripe);

        if (isAvenue) {
          for (const [tx, tz] of cc.trees) {
            this._addBox(roadTilt, 0.34, 0.1, 0.34, 0x558b2f, tx, 0.05, tz, false);
            this._addTree(group, tx, tz, 0.62, 'broad', animRefs);
          }
        }
        return;
      }

      // Pure straight roads (N+S = 5 or E+W = 10) -> single clean straight slab with zero middle bulge!
      if (mask === 5) {
        this._addBox(roadTilt, w, h, this.tileSize + 0.14, roadColor, 0, h / 2, 0, false, 'asphalt');
        this._addBox(roadTilt, 0.1, 0.09, 0.34, 0xeceff1, 0, h / 2, 0, false);
      } else if (mask === 10) {
        this._addBox(roadTilt, this.tileSize + 0.14, h, w, roadColor, 0, h / 2, 0, false, 'asphalt');
        this._addBox(roadTilt, 0.34, 0.09, 0.1, 0xeceff1, 0, h / 2, 0, false);
      } else {
        // T-junction, 4-way, or dead-end: flush center cylinder matching exact road width w (radius w*0.5)
        const hub = new THREE.Mesh(
          new THREE.CylinderGeometry(w * 0.5, w * 0.5, h, 16),
          this._mat(roadColor, 'asphalt')
        );
        hub.position.y = h / 2;
        hub.receiveShadow = true;
        roadTilt.add(hub);

        const arm = half + 0.07;
        if (mask & 1) this._addBox(roadTilt, w, h, arm, roadColor, 0, h / 2, -arm / 2, false, 'asphalt');
        if (mask & 4) this._addBox(roadTilt, w, h, arm, roadColor, 0, h / 2, arm / 2, false, 'asphalt');
        if (mask & 2) this._addBox(roadTilt, arm, h, w, roadColor, arm / 2, h / 2, 0, false, 'asphalt');
        if (mask & 8) this._addBox(roadTilt, arm, h, w, roadColor, -arm / 2, h / 2, 0, false, 'asphalt');

        this._addBox(roadTilt, 0.12, 0.09, 0.12, 0xeceff1, 0, h / 2, 0, false);
      }

      // Green Avenue: street trees & planters on corners!
      if (isAvenue) {
        const corners = [
          [-0.72, -0.72],
          [0.72, -0.72],
          [-0.72, 0.72],
          [0.72, 0.72],
        ];
        for (let i = 0; i < corners.length; i++) {
          const [cx, cz] = corners[i];
          this._addBox(roadTilt, 0.34, 0.1, 0.34, 0x558b2f, cx, 0.05, cz, false);
          if (i === 0 || i === 3) {
            this._addTree(group, cx, cz, 0.62, 'broad', animRefs);
          }
        }
      }
    }

    _buildRoadSpokes(group, mask, w, h, color) {
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(w / 2, w / 2, h, 24), this._mat(color, 'asphalt'));
      hub.position.y = h / 2;
      hub.receiveShadow = true;
      group.add(hub);
      for (const { dx, dy, bit } of CB.ROAD_DIRECTIONS) {
        if (!(mask & bit)) continue;
        const arm = new THREE.Group();
        arm.rotation.y = Math.atan2(dx, dy);
        const length = this.tileSize / 2 * Math.hypot(dx, dy) + 0.09;
        this._addBox(arm, w, h, length, color, 0, h / 2, length / 2, false, 'asphalt');
        this._addBox(arm, 0.08, 0.015, 0.3, 0xeceff1, 0, h + 0.008, length * 0.65, false);
        group.add(arm);
      }
    }

    _buildDiagonalBridge(group, mask, isEcoBridge, animRefs, bridgeDeckY) {
      const deckY = Math.max(0.16, bridgeDeckY - 0.16);
      const width = isEcoBridge ? 1.44 : 1.2;
      const deck = new THREE.Group();
      deck.position.y = deckY;
      group.add(deck);
      const center = new THREE.Mesh(new THREE.CylinderGeometry(width / 2, width / 2, 0.12, 24), this._mat(0xc5bfb3));
      center.position.y = -0.06;
      deck.add(center);
      for (const { dx, dy, bit } of CB.ROAD_DIRECTIONS) {
        if (!(mask & bit)) continue;
        const arm = new THREE.Group();
        arm.rotation.y = Math.atan2(dx, dy);
        const length = this.tileSize / 2 * Math.hypot(dx, dy) + 0.1;
        const unit = Math.hypot(dx, dy), ux = dx / unit, uz = dy / unit;
        const sideIsClear = offset => [0.6, (length + 0.6) / 2, length].every(t => {
          const px = ux * t + uz * offset, pz = uz * t - ux * offset;
          return !CB.ROAD_DIRECTIONS.some(other => other.bit !== bit && (mask & other.bit) &&
            px * other.dx + pz * other.dy > 0 &&
            Math.abs(px * other.dy - pz * other.dx) / Math.hypot(other.dx, other.dy) < 0.64);
        });
        this._addBox(arm, width, 0.12, length, 0xc5bfb3, 0, -0.06, length / 2);
        // Leave the central junction and the connection at the far end open.
        for (const side of [-1, 1]) {
          const offset = side * (width / 2 - 0.04);
          if (sideIsClear(offset)) {
            this._addBox(arm, 0.08, 0.18, length - 0.6, isEcoBridge ? 0x4e7d44 : 0x90a4ae,
              offset, 0.11, (length + 0.6) / 2);
          }
          this._addBox(arm, 0.2, deckY + 0.48, 0.2, 0xc5bfb3,
            side * (width / 2 - 0.16), -(deckY + 0.48) / 2, length * 0.7);
        }
        if (isEcoBridge && sideIsClear(0.57)) {
          this._addBox(arm, 0.16, 0.12, 0.4, 0x558b2f, 0.57, 0.08, length * 0.75, false);
          const tree = this._addTree(arm, 0.57, length * 0.75, 0.3, 'broad', animRefs);
          tree.position.y = 0.14;
        }
        deck.add(arm);
      }
      this._buildRoadSpokes(deck, mask, isEcoBridge ? 0.92 : 1.04, 0.08, isEcoBridge ? CB.ART.avenue : CB.ART.road);
    }

    _buildBridge(group, mask, isEcoBridge, animRefs, bridgeDeckY = 0.42) {
      if (mask & 240) {
        this._buildDiagonalBridge(group, mask, isEcoBridge, animRefs, bridgeDeckY);
        return;
      }
      // Determine dominant bridge orientation (EW vs NS)
      const ew = Boolean(mask & 2) || Boolean(mask & 8);
      const ns = Boolean(mask & 1) || Boolean(mask & 4);
      // Group origin is at water surface y=0.16; align bridge deck cleanly with neighboring riverbank roads!
      const deckY = Math.max(0.16, bridgeDeckY - 0.16);
      const deckColor = isEcoBridge ? CB.ART.avenue : CB.ART.road;
      const stoneColor = 0xc5bfb3;
      const railColor = isEcoBridge ? 0x4e7d44 : 0x90a4ae;
      const deckWidth = isEcoBridge ? 1.44 : 1.2;

      // Support piers dipping deep into the riverbed beneath the slab
      const pierH = deckY + 0.48;
      const pierY = deckY - pierH / 2 - 0.04;
      for (const [px, pz] of [[-0.56, -0.46], [0.56, -0.46], [-0.56, 0.46], [0.56, 0.46]]) {
        this._addBox(group, 0.22, pierH, 0.22, stoneColor, px, pierY, pz, true);
      }

      // Bridge structural underside slab (wide enough to solidly support railings & eco-planters!)
      const spanW = ew || !ns ? this.tileSize + 0.16 : deckWidth;
      const spanD = ns && !ew ? this.tileSize + 0.16 : deckWidth;
      this._addBox(group, spanW, 0.12, spanD, stoneColor, 0, deckY - 0.06, 0, true);

      // Asphalt roadway deck on top (flush with adjacent roads)
      const w = isEcoBridge ? 0.92 : 1.04;
      const h = 0.08;
      const half = this.tileSize / 2;
      if (ew && !ns) {
        this._addBox(group, this.tileSize + 0.18, h, w, deckColor, 0, deckY + h / 2, 0, false);
        this._addBox(group, 0.34, 0.09, 0.1, 0xeceff1, 0, deckY + h / 2, 0, false);
      } else if (ns && !ew) {
        this._addBox(group, w, h, this.tileSize + 0.18, deckColor, 0, deckY + h / 2, 0, false);
        this._addBox(group, 0.1, 0.09, 0.34, 0xeceff1, 0, deckY + h / 2, 0, false);
      } else {
        this._addBox(group, w, h, w, deckColor, 0, deckY + h / 2, 0, false);
        const arm = half + 0.08;
        if (mask & 1) this._addBox(group, w, h, arm, deckColor, 0, deckY + h / 2, -arm / 2, false);
        if (mask & 4) this._addBox(group, w, h, arm, deckColor, 0, deckY + h / 2, arm / 2, false);
        if (mask & 2) this._addBox(group, arm, h, w, deckColor, arm / 2, deckY + h / 2, 0, false);
        if (mask & 8) this._addBox(group, arm, h, w, deckColor, -arm / 2, deckY + h / 2, 0, false);
        if (mask === 0) this._addBox(group, this.tileSize + 0.14, h, w, deckColor, 0, deckY + h / 2, 0, false);
      }

      // Bridge railings & integrated eco-planters sitting solidly ON the stone slab
      const railH = 0.18;
      const railY = deckY + railH / 2 + 0.02;
      const edgeOff = deckWidth / 2 - 0.08;
      if (!(mask & 1)) this._addBox(group, spanW - 0.04, railH, 0.1, railColor, 0, railY, -edgeOff, true);
      if (!(mask & 4)) this._addBox(group, spanW - 0.04, railH, 0.1, railColor, 0, railY, edgeOff, true);
      if (!(mask & 2) && ns && !ew) this._addBox(group, 0.1, railH, spanD - 0.04, railColor, edgeOff, railY, 0, true);
      if (!(mask & 8) && ns && !ew) this._addBox(group, 0.1, railH, spanD - 0.04, railColor, -edgeOff, railY, 0, true);

      // Green Eco-Bridge: planters tucked cleanly INSIDE the stone deck edge between roadway & parapet!
      if (isEcoBridge) {
        const planterOff = w / 2 + 0.12;
        if (!(mask & 1)) {
          this._addBox(group, spanW * 0.86, 0.12, 0.18, 0x558b2f, 0, deckY + 0.08, -planterOff, false);
          const t1 = this._addTree(group, -0.45, -planterOff, 0.42, 'broad', animRefs);
          t1.position.y = deckY + 0.12;
          const t2 = this._addTree(group, 0.45, -planterOff, 0.4, 'broad', animRefs);
          t2.position.y = deckY + 0.12;
        }
        if (!(mask & 4)) {
          this._addBox(group, spanW * 0.86, 0.12, 0.18, 0x558b2f, 0, deckY + 0.08, planterOff, false);
        }
        if (ns && !ew && !(mask & 2)) {
          this._addBox(group, 0.18, 0.12, spanD * 0.86, 0x558b2f, planterOff, deckY + 0.08, 0, false);
          const t3 = this._addTree(group, planterOff, 0, 0.42, 'broad', animRefs);
          t3.position.y = deckY + 0.12;
        }
      }
    }

    _buildVacantZone(group, zoneType) {
      const col = CB.BUILDINGS[zoneType].color;

      // Subtle translucent zoned lot pad
      const pad = new THREE.Mesh(
        new THREE.BoxGeometry(1.74, 0.04, 1.74),
        new THREE.MeshLambertMaterial({ color: col, transparent: true, opacity: 0.34 })
      );
      pad.position.set(0, 0.025, 0);
      group.add(pad);

      // Crisp colored perimeter border curbs
      const t = 0.09, h = 0.07, s = 1.76;
      this._addBox(group, s, h, t, col, 0, h / 2, -s / 2 + t / 2, false);
      this._addBox(group, s, h, t, col, 0, h / 2, s / 2 - t / 2, false);
      this._addBox(group, t, h, s, col, -s / 2 + t / 2, h / 2, 0, false);
      this._addBox(group, t, h, s, col, s / 2 - t / 2, h / 2, 0, false);

      // Corner wooden survey stakes
      for (const [sx, sz] of [[-0.78, -0.78], [0.78, -0.78], [-0.78, 0.78], [0.78, 0.78]]) {
        this._addBox(group, 0.07, 0.26, 0.07, 0xd7ccc8, sx, 0.13, sz, false);
      }
    }

    _applyAbandonedStyle(group) {
      // Desaturate and darken all meshes in an abandoned building so it looks weathered & empty
      const originals = new Set();
      group.traverse((obj) => {
        if (obj.isMesh && obj.material && obj.material.color) {
          originals.add(obj.material);
          const c = obj.material.color;
          const lum = c.r * 0.3 + c.g * 0.59 + c.b * 0.11;
          obj.material = obj.material.clone();
          obj.material.color.setRGB(lum * 0.52, lum * 0.5, lum * 0.48);
        }
      });
      originals.forEach(material => material.dispose());
    }

    _addFlowers(group, x, z, seed, count = 4, baseY = 0) {
      const geometry = new THREE.SphereGeometry(0.055, 5, 4);
      const flowers = this._cityArt?.flowers || CB.ART.flowers;
      const material = this._mat(flowers[Math.abs(seed) % flowers.length]);
      for (let i = 0; i < count; i++) {
        const flower = new THREE.Mesh(geometry, material);
        flower.position.set(x + i * 0.12, baseY + 0.12 + (i % 2) * 0.035, z + (i % 2) * 0.08);
        group.add(flower);
      }
    }

    _addCottageDetails(group, seed, variant) {
      const facade = new THREE.Group();
      if (variant === 2) { facade.position.set(-0.38, 0, 0.05); facade.scale.x = 0.5; }
      if (variant === 3) facade.position.z = -0.05;
      group.add(facade);
      // Chunky cream trim, honey-colored windows, and a tiny front-door garden.
      this._addBox(facade, 0.22, 0.39, 0.06, 0xab896d, -0.2, 0.195, 0.55);
      this._addBox(facade, 0.035, 0.035, 0.035, 0xf3d79a, -0.14, 0.19, 0.59, false);
      this._addBox(facade, 0.29, 0.25, 0.06, 0xfff6df, 0.27, 0.42, 0.54, false);
      this._addBox(facade, 0.21, 0.17, 0.025, CB.ART.window, 0.27, 0.42, 0.58, false);
      this._addBox(facade, 0.025, 0.17, 0.03, 0xfff6df, 0.27, 0.42, 0.6, false);
      this._addBox(facade, 0.32, 0.09, 0.16, 0xb68b70, 0.27, 0.23, 0.61, false);
      this._addFlowers(facade, 0.15, 0.63, seed, 3, 0.22);
      this._addBox(facade, 0.36, 0.035, 0.36, 0xdfd5bd, -0.2, 0.018, 0.72, false, 'pavers');
    }

    _addRegionalRoof(group, w, d, y, seed, x = 0, z = 0) {
      const art = this._cityArt || CB.cityArt('temperate');
      const color = art.roofs[(seed + art.roofOffset) % art.roofs.length];
      const climate = this._currentClimate?.id;
      if (climate === 'arid') {
        this._addBox(group, w, 0.1, d, color, x, y, z, true, 'shingles');
        for (const side of [-1, 1]) {
          this._addBox(group, 0.065, 0.16, d, color, x + side * (w / 2 - 0.04), y + 0.1, z, true, 'shingles');
        }
        this._addBox(group, w, 0.16, 0.065, color, x, y + 0.1, z - d / 2 + 0.04, true, 'shingles');
        return;
      }
      const rise = art.roofRise * art.roofScale * Math.min(1.15, w / 1.3);
      let geometry;
      if (climate === 'mediterranean' || climate === 'equatorial') {
        geometry = new THREE.ConeGeometry(1, rise, 4);
        geometry.rotateY(Math.PI / 4);
        geometry.scale(w / Math.SQRT2, 1, d / Math.SQRT2);
        geometry.translate(0, rise / 2, 0);
      } else {
        const shape = new THREE.Shape();
        shape.moveTo(-w / 2, 0); shape.lineTo(w / 2, 0); shape.lineTo(0, rise); shape.closePath();
        geometry = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false, steps: 1 });
        geometry.translate(0, 0, -d / 2);
      }
      const roof = new THREE.Mesh(geometry, this._mat(color, 'shingles'));
      roof.name = `${art.roof} roof`;
      roof.position.set(x, y, z); roof.castShadow = roof.receiveShadow = true;
      group.add(roof);
    }

    _buildRegionalHome(group, seed, variant) {
      const art = this._cityArt || CB.cityArt('temperate');
      const climate = this._currentClimate?.id || 'temperate';
      const wall = art.walls[(seed + art.paletteOffset) % art.walls.length];
      const w = (variant === 1 ? 0.94 : 1.12) * art.width, d = variant === 3 ? 1.15 : 1.02;
      const raised = climate === 'equatorial' ? 0.2 : 0.06;
      const h = variant === 3 ? 0.91 : 0.68;
      if (climate === 'equatorial') {
        for (const px of [-w * 0.4, w * 0.4]) for (const pz of [-d * 0.4, d * 0.4]) {
          this._addBox(group, 0.075, raised, 0.075, 0x9b805a, px, raised / 2, pz, true, 'timber');
        }
        this._addBox(group, w + 0.08, 0.06, d + 0.06, art.trim, 0, raised - 0.03, 0, false, 'timber');
      } else this._addBox(group, w + 0.08, raised, d + 0.06, art.stone, 0, raised / 2, 0, false, 'stone');
      this._addBox(group, w, h, d, wall, 0, raised + h / 2, 0, true, 'siding');
      this._addRegionalRoof(group, w + 0.2, d + 0.22, raised + h, seed);
      const front = new THREE.Group(); front.position.set(0, raised, d / 2 - 0.51); group.add(front);
      this._addCottageDetails(front, seed, 0);
      // Shutters, eave trim and a stone threshold give houses depth at close zoom.
      for (const side of [-1, 1]) {
        this._addBox(group, 0.07, 0.27, 0.05, art.trim, 0.27 + side * 0.18, raised + 0.42, d / 2 + 0.04, false, 'timber');
      }
      this._addBox(group, w + 0.06, 0.045, 0.055, art.trim, 0, raised + h - 0.02, d / 2 + 0.015, false);
      if (climate === 'polar' || climate === 'equatorial') {
        // Snow-sheltered porches and shaded tropical verandas.
        this._addBox(group, w + 0.12, 0.055, 0.36, art.trim, 0, raised + 0.02, d / 2 + 0.16, false, 'timber');
        this._addBox(group, w + 0.18, 0.065, 0.43, art.roofs[seed % 3], 0, raised + 0.64, d / 2 + 0.12, true, 'shingles');
        for (const side of [-1, 1]) this._addBox(group, 0.045, 0.6, 0.045, art.trim, side * w * 0.46, raised + 0.32, d / 2 + 0.28, true, 'timber');
      } else if ((climate === 'arid' || climate === 'mediterranean') && variant !== 2) {
        this._addBox(group, 0.46, 0.035, 0.66, art.stone, -0.65, 0.025, 0.12, false, 'pavers');
        for (const pz of [-0.12, 0.39]) this._addBox(group, 0.04, 0.66, 0.04, 0x9c8058, -0.79, 0.33, pz, true, 'timber');
        for (let i = 0; i < 5; i++) this._addBox(group, 0.48, 0.035, 0.04, 0xb69b70, -0.61, 0.67, -0.12 + i * 0.13, false, 'timber');
      } else if (climate === 'oceanic' || climate === 'temperate') {
        this._addBox(group, 0.13, 0.4, 0.15, wall, -0.27, raised + h + 0.26, -0.26, true, 'brick');
      }
      if (variant === 2) {
        this._addBox(group, 0.39, h * 0.63, 0.65, wall, -0.62, raised + h * 0.315, -0.16, true, 'siding');
        this._addRegionalRoof(group, 0.49, 0.77, raised + h * 0.63, seed, -0.62, -0.16);
      }
      const garden = this._addTree(group, 0.64, -0.56, 0.52, seed % 3 ? 'broad' : 'pine');
      garden.rotation.y += seed % 5;
      this._addFlowers(group, 0.52, 0.65, seed, 3);
    }

    _buildResidential(group, { level: lvl, seed, animRefs }) {
      const variant = seed % 4;
      if (lvl === 1) {
        this._buildRegionalHome(group, seed, variant);
      } else if (lvl === 2) {
        const v2 = seed % 3;
        if (v2 === 0) {
          // Style 1: Warm Brick Brownstone Twin Rowhouses
          this._addBox(group, 0.68, 1.56, 1.28, 0xfff0e6, -0.38, 0.78, 0, true, 'brick');
          this._addBox(group, 0.68, 1.42, 1.28, 0xffe4cc, 0.38, 0.71, 0, true, 'windowsWarm');
          this._addBox(group, 0.74, 0.12, 1.34, 0x5d4037, -0.38, 1.6, 0, true, 'shingles');
          this._addBox(group, 0.74, 0.12, 1.34, 0x7b4c38, 0.38, 1.46, 0, true, 'shingles');
          this._addBox(group, 0.42, 0.14, 0.3, 0x4caf50, -0.38, 1.72, 0.28, false);
          this._addBox(group, 0.14, 0.34, 0.14, 0x8d553b, 0.5, 1.66, -0.4); // Chimney
          this._addSmoke(group, 0.5, 1.92, -0.4);
          this._addFrontCharm(group, 0.64, seed, -0.38);
        } else if (v2 === 1) {
          // Style 2: U-Shaped Courtyard Apartments with green terrace
          this._addBox(group, 1.48, 1.48, 0.66, 0xfaf2e6, 0, 0.74, -0.34, true, 'windowsWarm');
          this._addBox(group, 0.52, 1.32, 0.76, 0xf2e4d2, -0.48, 0.66, 0.3, true, 'windowsWarm');
          this._addBox(group, 0.52, 1.32, 0.76, 0xf2e4d2, 0.48, 0.66, 0.3, true, 'windowsWarm');
          this._addBox(group, 1.52, 0.12, 0.7, 0x8d553b, 0, 1.52, -0.34, true, 'shingles');
          this._addBox(group, 0.52, 0.06, 0.62, 0xd7ccc8, 0, 0.03, 0.38, false, 'pavers');
          this._addTree(group, 0, 0.38, 0.52, 'broad');
        } else {
          // Style 3: Scandinavian Pastel Step-Roof Flats with balconies
          const pastel = seed % 2 === 0 ? 0xe0f2f1 : 0xfce4ec;
          this._addBox(group, 1.42, 1.32, 1.24, pastel, 0, 0.66, 0, true, 'windowsWarm');
          this._addBox(group, 0.92, 0.52, 0.92, 0xffffff, -0.18, 1.56, -0.1, true, 'siding');
          this._addBox(group, 0.98, 0.1, 0.98, 0x455a64, -0.18, 1.86, -0.1, true, 'shingles');
          this._addBox(group, 0.42, 0.12, 0.85, 0x43a047, 0.44, 1.36, 0, false); // Roof planter
          this._addFlowers(group, 0.34, -0.3, seed, 3, 1.38);
          this._addFlowers(group, 0.34, 0.2, seed + 2, 3, 1.38);
          this._addFrontCharm(group, 0.62, seed);
        }
      } else {
        const v3 = seed % 3;
        if (v3 === 0) {
          // Style 1: Stepped Solarpunk Eco-Terrace with rooftop orchard
          this._addBox(group, 1.56, 1.18, 1.54, 0xfaf7f0, 0, 0.59, 0, true, 'windowsWarm');
          this._addBox(group, 1.6, 0.12, 1.58, 0x43a047, 0, 1.22, 0);
          this._addBox(group, 1.18, 1.35, 1.18, 0xffffff, 0, 1.9, 0, true, 'glassFacade');
          this._addBox(group, 1.24, 0.12, 1.24, 0x4caf50, 0, 2.62, 0);
          this._addBox(group, 0.82, 0.92, 0.82, 0xf1f8e9, 0, 3.12, 0, true, 'siding');
          const t = this._addTree(group, 0, 0, 0.55, 'broad');
          t.position.y = 3.58;
        } else if (v3 === 1) {
          // Style 2: Twin-Wing Canopy Commons with sky-bridge
          this._addBox(group, 0.62, 2.75, 1.36, 0xf5f0e6, -0.44, 1.38, 0, true, 'windowsWarm');
          this._addBox(group, 0.62, 2.35, 1.36, 0xe8f5e9, 0.44, 1.18, 0, true, 'windowsWarm');
          this._addBox(group, 0.46, 0.38, 0.72, 0x80deea, 0, 1.85, 0, true, 'glassFacade'); // Sky bridge
          this._addBox(group, 0.66, 0.12, 1.4, 0x43a047, -0.44, 2.8, 0);
          this._addBox(group, 0.66, 0.12, 1.4, 0x43a047, 0.44, 2.4, 0);
          const t1 = this._addTree(group, -0.44, 0, 0.46, 'broad');
          t1.position.y = 2.85;
          const t2 = this._addTree(group, 0.44, 0, 0.44, 'broad');
          t2.position.y = 2.45;
        } else {
          // Style 3: Rounded Botanical Atrium Tower (smooth high-poly cylinder!)
          this._addBox(group, 1.54, 0.85, 1.54, 0xf4efe6, 0, 0.42, 0, true, 'windowsWarm');
          const cyl = new THREE.Mesh(
            new THREE.CylinderGeometry(0.62, 0.68, 2.45, 20),
            this._mat(0xffffff, 'glassFacade')
          );
          cyl.position.y = 2.05;
          cyl.castShadow = true;
          group.add(cyl);
          // Circular green balcony rings
          for (const ry of [1.45, 2.35, 3.28]) {
            const ring = new THREE.Mesh(
              new THREE.CylinderGeometry(0.72, 0.72, 0.12, 20),
              this._mat(0x43a047, 'foliage')
            );
            ring.position.y = ry;
            group.add(ring);
          }
          const t = this._addTree(group, 0, 0, 0.5, 'broad');
          t.position.y = 3.34;
        }
      }
    }

    _buildCommercial(group, { level: lvl, seed, animRefs }) {
      const awnings = CB.ART.awnings;
      const ac = awnings[seed % awnings.length];

      if (lvl === 1) {
        const v1 = seed % 4;
        if (v1 === 0) {
          // Style 1: Brick Corner Bakery with striped awning & outdoor bistro table
          this._addBox(group, 1.32, 0.94, 1.18, 0xffffff, 0, 0.47, -0.06, true, 'brick');
          this._addBox(group, 1.38, 0.12, 1.24, 0x5d4037, 0, 0.98, -0.06, true, 'shingles');
          this._addBox(group, 1.18, 0.16, 0.42, ac, 0, 0.56, 0.62); // Awning
          this._addBox(group, 0.95, 0.36, 0.08, 0x81d4fa, 0, 0.28, 0.55, false, 'glassFacade'); // Shop window
          this._addBox(group, 0.16, 0.45, 0.16, 0x795548, 0.42, 1.15, -0.35); // Bakery oven chimney
          this._addSmoke(group, 0.42, 1.46, -0.35);
        } else if (v1 === 1) {
          // Style 2: Cozy Timber Bookshop & Café with pitched roof & bay window
          this._addBox(group, 1.26, 0.88, 1.12, 0xffe8cc, 0, 0.44, 0, true, 'siding');
          const roof = new THREE.Mesh(new THREE.ConeGeometry(0.96, 0.5, 4), this._mat(0x37474f, 'shingles'));
          roof.rotation.y = Math.PI / 4;
          roof.position.set(0, 1.12, 0);
          roof.castShadow = true;
          group.add(roof);
          this._addBox(group, 0.65, 0.44, 0.24, 0x64b5f6, 0, 0.32, 0.56, false, 'glassFacade'); // Bay window
          this._addBox(group, 0.36, 0.22, 0.06, ac, -0.42, 0.68, 0.58, false); // Hanging sign
        } else if (v1 === 2) {
          // Style 3: Glasshouse Florist with conservatory dome & flower display
          this._addBox(group, 1.36, 0.42, 1.22, 0xf5efe6, 0, 0.21, 0, true, 'siding');
          const dome = new THREE.Mesh(
            new THREE.CylinderGeometry(0.58, 0.58, 1.22, 14, 1, false, 0, Math.PI),
            this._mat(0xb2ebf2, 'glassFacade', { transparent: true, opacity: 0.82 })
          );
          dome.rotation.z = Math.PI / 2;
          dome.rotation.y = Math.PI / 2;
          dome.position.set(0, 0.42, 0);
          group.add(dome);
          // Colorful flower buckets outside
          this._addBox(group, 0.22, 0.16, 0.22, 0xff4081, -0.42, 0.08, 0.72, false);
          this._addBox(group, 0.22, 0.16, 0.22, 0xffeb3b, 0, 0.08, 0.72, false);
          this._addBox(group, 0.22, 0.16, 0.22, 0x7c4dff, 0.42, 0.08, 0.72, false);
        } else {
          // Style 4: Neighborhood Grocer & Bike Shop
          this._addBox(group, 1.42, 0.86, 1.22, 0xe3f2fd, 0, 0.43, 0, true, 'windowsWarm');
          this._addBox(group, 1.48, 0.16, 1.28, ac, 0, 0.92, 0);
          this._addBox(group, 1.1, 0.14, 0.36, 0xffffff, 0, 0.52, 0.66);
          // Fruit crates by the door
          this._addBox(group, 0.2, 0.14, 0.2, 0xc99c7e, -0.4, 0.07, 0.78, false);
          this._addBox(group, 0.2, 0.14, 0.2, 0xc99c7e, -0.15, 0.07, 0.78, false);
          this._addFlowers(group, -0.46, 0.78, seed, 2, 0.08);
          this._addFlowers(group, -0.21, 0.78, seed + 1, 2, 0.08);
        }
      } else if (lvl === 2) {
        const v2 = seed % 3;
        if (v2 === 0) {
          // Style 1: Artisan Market Hall with barrel-vault glass skylight!
          this._addBox(group, 1.56, 1.35, 1.42, 0xfff3e6, 0, 0.68, 0, true, 'brick');
          const vault = new THREE.Mesh(
            new THREE.CylinderGeometry(0.62, 0.62, 1.44, 16, 1, false, 0, Math.PI),
            this._mat(0xb3e5fc, 'glassFacade')
          );
          vault.rotation.z = Math.PI / 2;
          vault.position.set(0, 1.35, 0);
          vault.castShadow = true;
          group.add(vault);
          this._addFrontCharm(group, 0.71, seed);
        } else if (v2 === 1) {
          // Style 2: Corner Plaza with Glass Curtain Wall & Clock Turret
          this._addBox(group, 1.52, 1.85, 1.44, 0xffffff, 0, 0.92, 0, true, 'glassFacade');
          this._addBox(group, 1.58, 0.18, 1.5, 0x1565c0, 0, 1.88, 0);
          const turret = new THREE.Mesh(
            new THREE.CylinderGeometry(0.32, 0.34, 0.65, 14),
            this._mat(0xffe0b2, 'siding')
          );
          turret.position.set(0.5, 2.25, 0.45);
          group.add(turret);
          const cap = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.38, 14), this._mat(0x37474f, 'shingles'));
          cap.position.set(0.5, 2.75, 0.45);
          group.add(cap);
        } else {
          // Style 3: Timber-Frame Arcade with sunny rooftop terrace café
          this._addBox(group, 1.52, 1.55, 1.42, 0xfaf2e4, 0, 0.78, 0, true, 'windowsWarm');
          this._addBox(group, 1.56, 0.14, 1.46, 0x5d4037, 0, 1.6, 0);
          // Café umbrella on roof terrace
          const umb = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.2, 10), this._mat(ac));
          umb.position.set(-0.32, 1.98, 0.22);
          group.add(umb);
          const t = this._addTree(group, 0.4, -0.28, 0.45, 'broad');
          t.position.y = 1.66;
          this._addFrontCharm(group, 0.71, seed);
        }
      } else {
        const v3 = seed % 2;
        if (v3 === 0) {
          // Style 1: Curved Biophilic Glass Office Tower with mid-rise sky garden
          this._addBox(group, 1.56, 1.45, 1.54, 0xffffff, 0, 0.72, 0, true, 'glassFacade');
          this._addBox(group, 1.6, 0.16, 1.58, 0x2e7d32, 0, 1.5, 0);
          const tower = new THREE.Mesh(
            new THREE.CylinderGeometry(0.64, 0.72, 2.4, 22),
            this._mat(0xe1f5fe, 'glassFacade')
          );
          tower.position.y = 2.75;
          tower.castShadow = true;
          group.add(tower);
          const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 0.16, 22), this._mat(0x0277bd));
          crown.position.y = 3.96;
          group.add(crown);
          const t = this._addTree(group, 0.42, 0.42, 0.45, 'broad');
          t.position.y = 1.58;
        } else {
          // Style 2: Cantilevered Atrium Exchange with rooftop glasshouse
          this._addBox(group, 1.48, 1.8, 1.48, 0xffffff, 0, 0.9, 0, true, 'glassFacade');
          this._addBox(group, 1.56, 0.14, 1.56, 0x43a047, 0, 1.85, 0);
          this._addBox(group, 1.24, 1.75, 1.24, 0xe8f5e9, 0, 2.78, 0, true, 'windowsWarm');
          const dome = new THREE.Mesh(
            new THREE.SphereGeometry(0.56, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2),
            this._mat(0x80deea, 'glassFacade', { transparent: true, opacity: 0.8 })
          );
          dome.position.y = 3.65;
          group.add(dome);
        }
      }
    }

    _buildIndustrial(group, { level: lvl, seed, animRefs }) {
      if (lvl === 1) {
        const v1 = seed % 3;
        if (v1 === 0) {
          // Style 1: Red-Brick Foundry with smokestack
          this._addBox(group, 1.5, 0.92, 1.32, 0xffffff, 0, 0.46, 0, true, 'brick');
          this._addBox(group, 1.56, 0.14, 1.38, 0x4e342e, 0, 0.96, 0, true, 'shingles');
          const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 1.55, 12), this._mat(0x616161, 'brick'));
          stack.position.set(0.46, 1.15, -0.36);
          stack.castShadow = true;
          group.add(stack);
          this._addSmoke(group, 0.46, 2.0, -0.36);
        } else if (v1 === 1) {
          // Style 2: Timber Joinery Barn with lumber stack
          this._addBox(group, 1.44, 0.82, 1.2, 0xd7a878, 0, 0.41, -0.1, true, 'siding');
          const roof = new THREE.Mesh(new THREE.ConeGeometry(1.04, 0.56, 4), this._mat(0x5d4037, 'shingles'));
          roof.rotation.y = Math.PI / 4;
          roof.position.set(0, 1.08, -0.1);
          roof.castShadow = true;
          group.add(roof);
          this._addBox(group, 0.72, 0.22, 0.28, 0xc49a6c, -0.2, 0.11, 0.64); // Stacked timber planks
        } else {
          // Style 3: Curved Quonset / Arched Craft Shed
          const arch = new THREE.Mesh(
            new THREE.CylinderGeometry(0.68, 0.68, 1.46, 16, 1, false, 0, Math.PI),
            this._mat(0x90a4ae, 'siding')
          );
          arch.rotation.z = Math.PI / 2;
          arch.position.set(0, 0.04, 0);
          arch.castShadow = true;
          group.add(arch);
          this._addBox(group, 0.42, 0.48, 0.36, 0x546e7a, 0.52, 0.24, 0.48); // Loading office
        }
      } else if (lvl === 2) {
        const v2 = seed % 2;
        if (v2 === 0) {
          // Style 1: Sawtooth Daylight Factory with 3 skylight bays
          this._addBox(group, 1.6, 1.15, 1.46, 0xeceff1, 0, 0.58, 0, true, 'siding');
          for (const ox of [-0.46, 0, 0.46]) {
            const bay = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.34, 1.4), this._mat(0x81d4fa, 'glassFacade'));
            bay.position.set(ox, 1.24, 0);
            bay.rotation.z = 0.25;
            bay.castShadow = true;
            group.add(bay);
          }
        } else {
          // Style 2: Modular Assembly Plant + Twin Cylindrical Silos
          this._addBox(group, 1.18, 1.22, 1.44, 0xdbe3e8, -0.22, 0.61, 0, true, 'windowsWarm');
          this._addBox(group, 1.22, 0.14, 1.48, 0xfb8c00, -0.22, 1.26, 0);
          for (const oz of [-0.36, 0.36]) {
            const silo = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 1.55, 16), this._mat(0xb0bec5));
            silo.position.set(0.56, 0.78, oz);
            silo.castShadow = true;
            group.add(silo);
          }
        }
      } else {
        const v3 = seed % 2;
        if (v3 === 0) {
          // Style 1: Geodesic Bio-Materials Lab with living green wall & solar wing
          this._addBox(group, 1.58, 1.45, 1.52, 0xf7fafc, 0, 0.72, 0, true, 'glassFacade');
          this._addBox(group, 1.62, 0.18, 1.56, 0x26a69a, 0, 1.52, 0);
          const dome = new THREE.Mesh(
            new THREE.IcosahedronGeometry(0.58, 2),
            this._mat(0xb2ebf2, 'glassFacade', { transparent: true, opacity: 0.82 })
          );
          dome.position.set(0, 1.82, 0);
          group.add(dome);
          this._addBox(group, 0.12, 1.15, 1.22, 0x43a047, 0.81, 0.72, 0, false, 'foliage'); // Living wall
        } else {
          // Style 2: Helios Clean-Tech Campus (curved rotunda + angled solar canopy)
          const rotunda = new THREE.Mesh(
            new THREE.CylinderGeometry(0.74, 0.78, 1.55, 22),
            this._mat(0xf5f9fa, 'glassFacade')
          );
          rotunda.position.y = 0.78;
          rotunda.castShadow = true;
          group.add(rotunda);
          const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.08, 1.05), this._mat(0x1565c0));
          canopy.position.set(0, 1.72, 0);
          canopy.rotation.x = 0.24;
          group.add(canopy);
        }
      }
    }

    _buildSolarWind(group, { animRefs }) {
      // Base pad
      this._addBox(group, 1.65, 0.08, 1.65, 0x7cb342, 0, 0.04, 0, false);
      // Two solar panels
      const pMat = new THREE.MeshLambertMaterial({ color: 0x1a5fb4 });
      for (const zOff of [-0.45, 0.45]) {
        const panel = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.06, 0.55), pMat);
        panel.position.set(-0.32, 0.36, zOff);
        panel.rotation.x = 0.35;
        panel.castShadow = true;
        group.add(panel);
      }
      // Wind turbine tower
      const mast = new THREE.Mesh(
        new THREE.CylinderGeometry(0.05, 0.09, 2.2, 6),
        new THREE.MeshLambertMaterial({ color: 0xf5f5f5 })
      );
      mast.position.set(0.45, 1.1, 0);
      mast.castShadow = true;
      group.add(mast);

      // Spinning rotor hub
      const rotor = new THREE.Group();
      rotor.position.set(0.45, 2.15, 0.08);
      const bladeMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
      for (let i = 0; i < 3; i++) {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.72, 0.03), bladeMat);
        blade.position.y = 0.34;
        const pivot = new THREE.Group();
        pivot.rotation.z = (i * Math.PI * 2) / 3;
        pivot.add(blade);
        rotor.add(pivot);
      }
      group.add(rotor);
      animRefs.push({ type: 'spin', mesh: rotor, speed: 2.6 });
    }

    _buildCoal(group) {
      this._addBox(group, 1.62, 1.15, 1.5, 0x546e7a, 0, 0.58, 0);
      this._addBox(group, 1.66, 0.16, 1.54, 0x37474f, 0, 1.2, 0);
      // Twin smokestacks
      for (const ox of [-0.38, 0.38]) {
        const stack = new THREE.Mesh(
          new THREE.CylinderGeometry(0.16, 0.24, 2.2, 8),
          new THREE.MeshLambertMaterial({ color: 0x455a64 })
        );
        stack.position.set(ox, 1.35, -0.35);
        stack.castShadow = true;
        group.add(stack);
        // Red warning stripe
        const stripe = new THREE.Mesh(
          new THREE.CylinderGeometry(0.17, 0.18, 0.22, 8),
          new THREE.MeshLambertMaterial({ color: 0xe53935 })
        );
        stripe.position.set(ox, 2.15, -0.35);
        group.add(stripe);
      }
    }

    // Rocky ground: a few boulders, placed from the tile's own seed so they never move.
    _addBoulders(group, seed) {
      seed = CB.visualHash(this._visualSeed, seed);
      const art = this._cityArt || CB.cityArt('temperate');
      const spots = [[-0.42, -0.3, 0.42], [0.36, -0.38, 0.3], [0.1, 0.34, 0.5], [-0.5, 0.42, 0.26], [0.55, 0.3, 0.22]];
      spots.forEach(([ox, oz, size], i) => {
        const r = size * (0.8 + ((seed * (i + 3)) % 7) / 14);
        const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 0), this._mat(this._lerpHex(art.stone, this._currentClimate?.cliffHex || art.stone, i % 2 ? 0.25 : 0.55), 'stone'));
        rock.position.set(ox, r * 0.45, oz);
        rock.rotation.set((seed * (i + 1)) % 3, (seed * (i + 2)) % 5, 0);
        rock.scale.y = 0.7;
        rock.castShadow = true;
        rock.receiveShadow = true;
        group.add(rock);
      });
    }

    _addGroundCover(group, seed) {
      const dry = this._currentClimate?.id === 'arid';
      const art = this._cityArt || CB.cityArt('temperate');
      const material = this._mat(dry ? 0xbca675 : art.leaves[seed % 3], 'foliage');
      for (let i = 0; i < 4; i++) {
        const h = 0.12 + ((seed >>> (i * 3)) % 9) / 100;
        const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.035, h, 3), material);
        tuft.position.set(-0.45 + i * 0.12, h / 2, 0.35 + (i % 2) * 0.1);
        tuft.rotation.z = (i - 1.5) * 0.2;
        group.add(tuft);
      }
    }

    _buildFarm(group, { seed }) {
      // Crop rows in one of three crops, and a small barn on some fields
      const crop = [0xd9c45a, 0x9fbf5a, 0xc9a24f][seed % 3];
      this._addBox(group, 1.8, 0.05, 1.8, 0x9a7b55, 0, 0.03, 0, false, 'plaster');
      for (let i = 0; i < 6; i++) {
        this._addBox(group, 1.6, 0.14, 0.14, crop, 0, 0.11, -0.75 + i * 0.3, false);
      }
      if (seed % 4 === 0) {
        this._addBox(group, 0.5, 0.4, 0.4, 0xb5533c, 0.55, 0.25, 0.6);
        this._addBox(group, 0.56, 0.1, 0.46, 0x7a3b2c, 0.55, 0.5, 0.6);
      }
    }

    _buildGeothermal(group) {
      this._addBox(group, 1.7, 0.1, 1.7, 0xb0b8ae, 0, 0.05, 0, false);
      this._addBox(group, 0.9, 0.7, 0.8, 0xe8e4d6, -0.3, 0.45, 0.35);
      this._addBox(group, 0.94, 0.08, 0.84, 0x6f8f7a, -0.3, 0.84, 0.35);
      // Two condenser domes joined by a pipe
      for (const [ox, oz, r] of [[0.4, -0.35, 0.42], [-0.35, -0.42, 0.3]]) {
        const dome = new THREE.Mesh(
          new THREE.SphereGeometry(r, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2),
          this._mat(0xdfe7e4)
        );
        dome.position.set(ox, 0.1, oz);
        dome.castShadow = true;
        group.add(dome);
      }
      this._addBox(group, 0.6, 0.1, 0.1, 0xc97b4a, 0.02, 0.22, -0.4);
      // Steam vent
      const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 1.1, 8), this._mat(0xc9cfc6));
      vent.position.set(0.5, 0.65, 0.4);
      vent.castShadow = true;
      group.add(vent);
    }

    _buildHydro(group) {
      this._addBox(group, 1.7, 0.1, 1.7, 0xb0b8ae, 0, 0.05, 0, false);
      // Weir wall with a turbine hall on top
      this._addBox(group, 1.66, 0.55, 0.5, 0xcfd3c8, 0, 0.37, -0.45);
      this._addBox(group, 1.1, 0.6, 0.7, 0xe9e5d8, -0.2, 0.4, 0.3);
      this._addBox(group, 1.16, 0.1, 0.76, 0x4f7f97, -0.2, 0.75, 0.3);
      // Spillway water and three penstocks
      this._addBox(group, 1.5, 0.04, 0.5, 0x6fc3d6, 0, 0.13, 0.02, false);
      for (const ox of [-0.5, 0, 0.5]) {
        const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.5, 8), this._mat(0x4f7f97));
        pipe.rotation.x = Math.PI / 2;
        pipe.position.set(ox, 0.3, -0.2);
        group.add(pipe);
      }
      this._addBox(group, 0.3, 0.5, 0.3, 0xd9b36a, 0.6, 0.35, 0.45);
    }

    _buildWaterWorks(group) {
      this._addBox(group, 1.7, 0.1, 1.7, 0xb0b8ae, 0, 0.05, 0, false);
      this._addBox(group, 0.9, 0.55, 1.2, 0xe1f5fe, -0.35, 0.37, 0);
      this._addBox(group, 0.94, 0.08, 1.24, 0x0288d1, -0.35, 0.68, 0);
      // Two settling basins
      for (const oz of [-0.4, 0.4]) {
        const basin = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.22, 14), this._mat(0x7ccde0));
        basin.position.set(0.45, 0.2, oz);
        group.add(basin);
      }
      // Water tower
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 1.3, 8), this._mat(0xf5f5f5));
      leg.position.set(-0.35, 1.3, 0);
      leg.castShadow = true;
      group.add(leg);
      const tank = new THREE.Mesh(new THREE.SphereGeometry(0.36, 12, 8), this._mat(0x29a3dd));
      tank.position.set(-0.35, 2.0, 0);
      tank.scale.y = 0.75;
      tank.castShadow = true;
      group.add(tank);
    }

    _buildWaterPump(group) {
      this._addBox(group, 1.3, 0.65, 1.1, 0xe1f5fe, -0.15, 0.33, 0);
      const tank = new THREE.Mesh(
        new THREE.CylinderGeometry(0.45, 0.45, 1.15, 10),
        new THREE.MeshLambertMaterial({ color: 0x0288d1 })
      );
      tank.position.set(0.35, 0.62, 0);
      tank.castShadow = true;
      group.add(tank);
      const cap = new THREE.Mesh(
        new THREE.ConeGeometry(0.48, 0.28, 10),
        new THREE.MeshLambertMaterial({ color: 0xb3e5fc })
      );
      cap.position.set(0.35, 1.32, 0);
      group.add(cap);
    }

    _buildCivicHub(group, { animRefs }) {
      // Grounded, timeless Town Hall & Public Library with warm brick, slate roof & clocktower
      this._addBox(group, 1.78, 0.12, 1.78, 0xe8dfd2, 0, 0.06, 0, false, 'pavers');
      // Main warm brick & sandstone hall
      this._addBox(group, 1.44, 1.05, 1.06, 0xffffff, 0, 0.62, -0.14, true, 'brick');
      // Stone entrance porch & columns
      this._addBox(group, 0.72, 0.68, 0.34, 0xf2eadf, 0, 0.44, 0.42, true, 'siding');
      // Warm pitched roof
      const roof = new THREE.Mesh(
        new THREE.ConeGeometry(1.12, 0.56, 4),
        this._mat(0x546e7a, 'shingles')
      );
      roof.rotation.y = Math.PI / 4;
      roof.position.set(0, 1.42, -0.14);
      roof.castShadow = true;
      group.add(roof);
      // Classic small clocktower cupola
      this._addBox(group, 0.34, 0.52, 0.34, 0xf5efe6, 0, 1.66, -0.14, true, 'siding');
      const spire = new THREE.Mesh(
        new THREE.ConeGeometry(0.28, 0.35, 4),
        this._mat(0x455a64, 'shingles')
      );
      spire.rotation.y = Math.PI / 4;
      spire.position.set(0, 2.08, -0.14);
      group.add(spire);
      // Courtyard shade trees
      this._addTree(group, -0.65, 0.6, 0.55, 'broad');
      this._addTree(group, 0.65, 0.6, 0.55, 'broad');
    }

    _buildBusStop(group) {
      // Sidewalk pad + yellow boarding curb
      this._addBox(group, 1.5, 0.08, 1.3, 0xcfd8dc, 0, 0.04, 0, false);
      this._addBox(group, 1.4, 0.09, 0.14, 0xfdd835, 0, 0.05, 0.58, false);
      // Glass-and-steel transit shelter with sedum green roof
      this._addBox(group, 0.08, 0.62, 0.08, 0x37474f, -0.45, 0.35, -0.2);
      this._addBox(group, 0.08, 0.62, 0.08, 0x37474f, 0.45, 0.35, -0.2);
      this._addBox(group, 1.05, 0.08, 0.56, 0x43a047, 0, 0.68, -0.06); // Green shelter roof!
      // Wooden bench
      this._addBox(group, 0.72, 0.12, 0.22, 0x8d6e63, 0, 0.18, -0.1);
      // Bus sign pole + green route sign
      this._addBox(group, 0.06, 0.95, 0.06, 0x546e7a, 0.62, 0.48, 0.3);
      this._addBox(group, 0.24, 0.24, 0.08, 0x2ecc71, 0.62, 0.92, 0.3);
    }

    _buildSubway(group) {
      // Granite station plaza
      this._addBox(group, 1.76, 0.1, 1.76, 0xdce4e8, 0, 0.05, 0, false);
      // Recessed dark stairwell entrance leading underground
      this._addBox(group, 1.05, 0.06, 0.75, 0x263238, 0, 0.11, 0.15, false);
      // Modern arched glass & steel metro headhouse canopy
      this._addBox(group, 1.24, 0.78, 0.95, 0x80deea, 0, 0.52, -0.05);
      this._addBox(group, 1.32, 0.14, 1.05, 0x00838f, 0, 0.94, -0.05);
      // Tall glowing Metro pylon
      this._addBox(group, 0.16, 1.45, 0.16, 0x263238, 0.68, 0.76, 0.55);
      this._addBox(group, 0.32, 0.32, 0.2, 0x00e5ff, 0.68, 1.38, 0.55);
    }

    _buildParking(group, { seed }) {
      // Dark asphalt surface lot
      this._addBox(group, 1.82, 0.07, 1.82, 0x454c54, 0, 0.035, 0, false);
      // Crisp white painted parking bay dividers
      for (const lx of [-0.55, 0, 0.55]) {
        this._addBox(group, 0.05, 0.08, 0.52, 0xeceff1, lx, 0.04, -0.48, false);
        this._addBox(group, 0.05, 0.08, 0.52, 0xeceff1, lx, 0.04, 0.48, false);
      }
      // 3-4 tiny parked cars sitting in stalls
      const carCols = [0xe53935, 0x1e88e5, 0xfdd835, 0xf5f5f5, 0x8e24aa];
      const spots = [[-0.28, -0.48], [0.28, -0.48], [-0.28, 0.48], [0.28, 0.48]];
      for (let i = 0; i < 3; i++) {
        const [cx, cz] = spots[(i + seed) % spots.length];
        const col = carCols[(i * 2 + seed) % carCols.length];
        this._addBox(group, 0.24, 0.14, 0.4, col, cx, 0.14, cz);
      }
    }

    _buildParkingGarage(group, { seed }) {
      // Dark interior core representing recessed parking bays
      this._addBox(group, 1.48, 1.32, 1.42, 0x37474f, 0, 0.66, 0);
      // Four crisp concrete deck slabs + warm timber facade slats
      for (let floor = 0; floor < 4; floor++) {
        const y = 0.08 + floor * 0.4;
        this._addBox(group, 1.66, 0.12, 1.6, 0xcfd8dc, 0, y, 0);
      }
      // Corner support pillars
      for (const [px, pz] of [[-0.76, -0.72], [0.76, -0.72], [-0.76, 0.72], [0.76, 0.72]]) {
        this._addBox(group, 0.14, 1.38, 0.14, 0xb0bec5, px, 0.7, pz);
      }
      // Bright blue "P" parking sign on front facade
      this._addBox(group, 0.34, 0.34, 0.08, 0x1e88e5, -0.48, 1.15, 0.82);
      // Rooftop parked cars
      const carCols = [0xe53935, 0x43a047, 0xfdd835, 0x1e88e5];
      for (let i = 0; i < 2; i++) {
        this._addBox(group, 0.24, 0.14, 0.4, carCols[(i + seed) % carCols.length], -0.32 + i * 0.64, 1.41, -0.15);
      }
    }

    // Marker posts with a green cap at two corners, and wild growth on ground that has none.
    _buildReserve(group, cell, seed, animRefs) {
      for (const [px, pz] of [[-0.86, -0.86], [0.86, 0.86]]) {
        this._addBox(group, 0.07, 0.34, 0.07, 0x8d6e4f, px, 0.17, pz, false);
        this._addBox(group, 0.11, 0.07, 0.11, 0x2e7d32, px, 0.37, pz, false);
      }
      if (cell.terrain === CB.TERRAIN.OLD_FOREST) return;
      const tuft = new THREE.MeshLambertMaterial({ color: cell.terrain === CB.TERRAIN.ROCK ? 0x8a9a6a : 0x7fae62 });
      for (let i = 0; i < 6; i++) {
        const angle = ((i * 137.5 + seed * 7) * Math.PI) / 180;
        const r = 0.2 + ((i * 29 + seed) % 50) / 100;
        const blade = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.3, 5), tuft);
        blade.position.set(Math.cos(angle) * r, 0.15, Math.sin(angle) * r);
        group.add(blade);
      }
      if (cell.terrain !== CB.TERRAIN.ROCK) {
        this._addTree(group, ((seed % 7) - 3) * 0.12, ((seed % 5) - 2) * 0.15, 0.5, seed % 2 ? 'broad' : 'pine', animRefs);
      }
    }

    // A shop floor with an awning, and one to four floors of homes with balconies above it.
    _buildMixed(group, { level: lvl, seed, animRefs }) {
      const walls = [0xf2e3c9, 0xe8d5c0, 0xd9e2ec, 0xf0d9cf][seed % 4];
      const awning = CB.ART.awnings[seed % CB.ART.awnings.length];
      const floors = lvl === 1 ? 1 : lvl === 2 ? 2 : 4;
      const w = lvl === 3 ? 1.5 : 1.36;
      this._addBox(group, w, 0.5, 1.3, 0xfafafa, 0, 0.25, 0, true, 'brick');
      this._addBox(group, w * 0.8, 0.3, 0.06, 0x81d4fa, 0, 0.24, 0.66, false, 'glassFacade');
      this._addBox(group, w * 0.92, 0.1, 0.34, awning, 0, 0.52, 0.72, false);
      for (let f = 0; f < floors; f++) {
        const y = 0.5 + f * 0.42;
        this._addBox(group, w - 0.08, 0.42, 1.22, walls, 0, y + 0.21, 0, true, 'siding');
        this._addBox(group, w * 0.7, 0.16, 0.04, 0x90caf9, 0, y + 0.24, 0.63, false, 'glassFacade');
        this._addBox(group, w * 0.5, 0.05, 0.16, 0x8d6e63, (f % 2 ? 0.2 : -0.2), y + 0.06, 0.68, false);
      }
      const top = 0.5 + floors * 0.42;
      if (lvl === 3) {
        this._addBox(group, w - 0.1, 0.08, 1.2, 0x7cb342, 0, top + 0.04, 0, false);
        this._addBox(group, 0.3, 0.2, 0.3, 0x558b2f, 0.3, top + 0.18, -0.2, false); // roof garden shrub
      } else {
        this._addBox(group, w, 0.1, 1.3, 0x6d4c41, 0, top + 0.05, 0, true, 'shingles');
      }
    }

    // A low workshop hall with a planted roof, a strip of solar panels and a glass lab wing.
    _buildEcoIndustry(group, { level: lvl, seed, animRefs }) {
      const h = lvl === 1 ? 0.5 : lvl === 2 ? 0.66 : 0.8;
      this._addBox(group, 1.5, h, 1.0, 0xeceff1, 0, h / 2, -0.2, true, 'siding');
      this._addBox(group, 1.46, 0.07, 0.96, 0x7cb342, 0, h + 0.035, -0.2, false);
      for (let i = 0; i < 3; i++) {
        this._addBox(group, 0.38, 0.03, 0.5, 0x1e3a5f, -0.48 + i * 0.48, h + 0.09, -0.2, false);
      }
      const labH = lvl === 3 ? 1.1 : 0.4;
      this._addBox(group, 0.7, labH, 0.5, 0x80deea, seed % 2 ? 0.38 : -0.38, labH / 2, 0.56, true, 'glassFacade');
      if (lvl >= 2) this._addTree(group, seed % 2 ? -0.5 : 0.5, 0.6, 0.5, 'broad', animRefs);
      this._addBox(group, 0.5, 0.3, 0.04, 0x455a64, 0, 0.15, 0.31, false); // loading door
    }

    // Two timber cabins with pitched roofs, a deck and a campfire ring.
    _buildLodge(group, { seed }) {
      const cabins = [[-0.4, -0.3, 0.8], [0.45, 0.25, 0.62]];
      for (const [cx, cz, s] of cabins) {
        this._addBox(group, s, s * 0.5, s * 0.8, 0xa9764a, cx, s * 0.25, cz, true, 'siding');
        this._addRegionalRoof(group, s * 1.16, s, s * 0.5, seed, cx, cz);
        this._addBox(group, s * 0.25, s * 0.2, 0.04, 0xffe082, cx, s * 0.26, cz + s * 0.41, false);
      }
      this._addBox(group, 0.7, 0.05, 0.4, 0xc8a273, -0.4, 0.03, 0.4, false, 'timber'); // deck
      this._addBox(group, 0.14, 0.06, 0.14, 0x757575, 0.5, 0.03, -0.5, false); // fire ring
      this._addBox(group, 0.07, 0.08, 0.07, seed % 2 ? 0xff7043 : 0xffa726, 0.5, 0.09, -0.5, false);
    }

    // Four small plots with rows of vegetables and flowers, a shed and a low fence.
    _buildAllotment(group, { seed }) {
      const soil = 0x8a6a4a, crops = [0x6fae52, 0x9bc45a, 0x4f9a4a, 0xd98a3a];
      const flowers = CB.ART.flowers;
      [[-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]].forEach(([px, pz], plot) => {
        this._addBox(group, 0.72, 0.05, 0.72, soil, px, 0.03, pz, false);
        if (plot === seed % 4) {
          this._addBox(group, 0.34, 0.3, 0.3, 0xb5651d, px, 0.18, pz, true); // tool shed
          this._addBox(group, 0.4, 0.06, 0.36, 0x7a4a2a, px, 0.36, pz, false);
          return;
        }
        for (let row = 0; row < 3; row++) {
          const color = (plot + row + seed) % 3 === 0
            ? flowers[(plot + row + seed) % flowers.length]
            : crops[(plot * 2 + row + seed) % crops.length];
          this._addBox(group, 0.6, 0.1, 0.12, color, px, 0.1, pz - 0.22 + row * 0.22, false);
        }
      });
      for (const side of [-0.92, 0.92]) {
        this._addBox(group, 1.86, 0.1, 0.03, 0xd8c9a8, 0, 0.09, side, false);
        this._addBox(group, 0.03, 0.1, 1.86, 0xd8c9a8, side, 0.09, 0, false);
      }
    }

    _buildMeadow(group, { seed, animRefs }) {
      // Soft flowering meadow patches
      const flowerColors = CB.ART.flowers;
      for (let i = 0; i < 12; i++) {
        const angle = ((i * 137.5 + seed) * Math.PI) / 180;
        const r = 0.18 + ((i * 23) % 62) / 100;
        const fx = Math.cos(angle) * r;
        const fz = Math.sin(angle) * r;
        const col = flowerColors[(i + seed) % flowerColors.length];
        const f = new THREE.Mesh(
          new THREE.DodecahedronGeometry(0.09, 0),
          new THREE.MeshLambertMaterial({ color: col })
        );
        f.position.set(fx, 0.1, fz);
        group.add(f);
      }
      // Small flowering shrub
      this._addTree(group, 0.45, -0.35, 0.42, 'broad', animRefs);
    }

    _buildForest(group, { maturity, seed, animRefs }) {
      const scaleMult = maturity >= 3 ? 1.12 : maturity === 2 ? 0.88 : 0.62;
      const positions = [
        [-0.44, -0.38, 'pine'],
        [0.42, -0.3, 'broad'],
        [0.02, 0.05, 'broad'],
        [-0.38, 0.44, 'broad'],
        [0.45, 0.4, 'pine'],
      ];
      const count = maturity >= 2 ? 5 : 3;
      for (let i = 0; i < count; i++) {
        const [tx, tz, style] = positions[i];
        this._addTree(group, tx, tz, (0.85 + ((i * 13 + seed) % 30) / 100) * scaleMult, style, animRefs);
      }
    }

    _buildPark(group, { animRefs }) {
      // Cross paths
      this._addBox(group, 1.7, 0.06, 0.36, this._cityArt?.stone || 0xd7ccc8, 0, 0.03, 0, false, 'pavers');
      this._addBox(group, 0.36, 0.06, 1.7, this._cityArt?.stone || 0xd7ccc8, 0, 0.03, 0, false, 'pavers');
      // Central fountain basin
      const basin = new THREE.Mesh(
        new THREE.CylinderGeometry(0.38, 0.42, 0.18, 10),
        new THREE.MeshLambertMaterial({ color: 0xbdbdbd })
      );
      basin.position.set(0, 0.1, 0);
      group.add(basin);
      const water = new THREE.Mesh(
        new THREE.CylinderGeometry(0.3, 0.3, 0.2, 10),
        new THREE.MeshLambertMaterial({ color: 0x4fc3f7 })
      );
      water.position.set(0, 0.11, 0);
      group.add(water);
      // Corner park trees
      this._addTree(group, -0.58, -0.58, 0.78, 'broad', animRefs);
      this._addTree(group, 0.58, 0.58, 0.72, 'broad', animRefs);
      this._addTree(group, -0.58, 0.58, 0.6, 'pine', animRefs);
    }

    _buildWetland(group, { animRefs }) {
      // Shallow marsh pools
      const pool1 = new THREE.Mesh(
        new THREE.CylinderGeometry(0.58, 0.58, 0.05, 10),
        new THREE.MeshLambertMaterial({ color: 0x26a69a })
      );
      pool1.position.set(-0.15, 0.03, 0.1);
      group.add(pool1);
      const pool2 = new THREE.Mesh(
        new THREE.CylinderGeometry(0.38, 0.38, 0.05, 10),
        new THREE.MeshLambertMaterial({ color: 0x26a69a })
      );
      pool2.position.set(0.42, 0.03, -0.35);
      group.add(pool2);
      // Lily pads
      for (const [lx, lz] of [[-0.25, 0.18], [0.05, -0.05], [0.4, -0.32]]) {
        const pad = new THREE.Mesh(
          new THREE.CylinderGeometry(0.12, 0.12, 0.03, 7),
          new THREE.MeshLambertMaterial({ color: 0x66bb6a })
        );
        pad.position.set(lx, 0.07, lz);
        group.add(pad);
      }
      // Cattail reeds (calm, no unsettling swaying)
      const reedMat = this._mat(0x558b2f);
      for (const [rx, rz] of [[-0.65, -0.45], [-0.55, -0.55], [0.55, 0.45], [0.65, 0.32], [-0.5, 0.58]]) {
        const reed = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.55, 6), reedMat);
        reed.position.set(rx, 0.28, rz);
        group.add(reed);
      }
    }

    _buildBotanical(group, { animRefs }) {
      // Manicured garden terrace
      this._addBox(group, 1.78, 0.1, 1.78, 0x81c784, 0, 0.05, 0, false);
      // Glass conservatory dome
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(0.62, 0.66, 0.38, 12),
        new THREE.MeshLambertMaterial({ color: 0xf5f5f5 })
      );
      base.position.set(0, 0.24, 0);
      base.castShadow = true;
      group.add(base);

      const glassDome = new THREE.Mesh(
        new THREE.SphereGeometry(0.6, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2),
        new THREE.MeshLambertMaterial({ color: 0x80deea, transparent: true, opacity: 0.78 })
      );
      glassDome.position.set(0, 0.42, 0);
      group.add(glassDome);

      // Flowering beds + corner ornamental trees
      const bedColors = [0xff4081, 0xffab40, 0x7c4dff, 0xffeb3b];
      const corners = [[-0.65, -0.65], [0.65, -0.65], [-0.65, 0.65], [0.65, 0.65]];
      corners.forEach(([cx, cz], idx) => {
        this._addBox(group, 0.34, 0.14, 0.34, bedColors[idx], cx, 0.12, cz, false);
      });
      this._addTree(group, 0, 0, 0.5, 'broad', animRefs); // Indoor palm/tree visible inside glass!
    }

    // dt moves the camera; worldDt moves the traffic and is 0 while the game is paused.
    render(dt, worldDt = dt) {
      this.time += dt;
      if (this.recentIncidentRoot.visible) this._animateIncidentLandscape(this.time);

      // Smooth camera interpolation
      this.yaw += (this.targetYaw - this.yaw) * Math.min(1, dt * 10);
      this.zoom += (this.targetZoom - this.zoom) * Math.min(1, dt * 10);
      this.panTarget.lerp(this.targetPan, Math.min(1, dt * 12));
      this._updateCameraTransform();

      // Animate spinning wind turbines (trees & reeds stay calm!)
      for (let i = 0; i < this.animatedItems.length; i++) {
        const item = this.animatedItems[i];
        if (item.type === 'spin') {
          item.mesh.rotation.z -= dt * item.speed;
        }
      }
      // Subtle calm river water shimmer
      if (this.tex && this.tex.water) {
        this.tex.water.offset.y = (this.time * 0.03) % 1;
      }

      // Animate wildlife (birds & butterflies)
      for (let i = 0; i < this.wildlifeActors.length; i++) {
        const w = this.wildlifeActors[i];
        if (!w.group.visible) continue;
        const a = this.time * w.speed + w.phase;
        const nx = w.cx + Math.cos(a) * w.radius;
        const nz = w.cz + Math.sin(a) * w.radius;
        const ny = w.height + Math.sin(a * 2.3) * (w.isButterfly ? 0.25 : 0.45);
        w.group.position.set(nx, ny, nz);
        w.group.rotation.y = -a;
        const flap = Math.sin(this.time * (w.isButterfly ? 16 : 9) + w.phase) * 0.65;
        w.group.userData.lw.rotation.z = flap;
        w.group.userData.rw.rotation.z = -flap;
      }

      // Animate smoke particles
      for (let i = 0; i < this.smokeParticles.length; i++) {
        const sp = this.smokeParticles[i];
        if (!sp.active) continue;
        sp.age += dt * 0.35;
        if (sp.age >= 1) sp.age = 0;
        const t = sp.age;
        sp.mesh.position.set(
          sp.origin.x + t * 1.4,
          sp.origin.y + t * 2.8,
          sp.origin.z + Math.sin(t * 5 + i) * 0.3
        );
        const s = 0.5 + t * 1.3;
        sp.mesh.scale.set(s, s, s);
        sp.mesh.material.opacity = (1 - t) * 0.45;
      }

      // Animate 3D commuting vehicles along roads, ramps & bridges
      for (let i = 0; i < this.vehicles.length; i++) {
        const v = this.vehicles[i];
        if (!v.active) continue;
        const from = this.roadNodes.get(v.fromKey);
        const to = this.roadNodes.get(v.toKey);
        if (!from || !to) continue;

        // Keep a gap to the vehicle ahead in the same lane, so cars queue where streets meet.
        const gap = 0.45;
        let limit = Infinity;
        for (const o of this.vehicles) {
          if (o !== v && o.active && o.fromKey === v.fromKey && o.toKey === v.toKey && o.t > v.t) {
            limit = Math.min(limit, o.t - gap);
          }
        }
        v.t = Math.max(v.t, Math.min(v.t + worldDt * v.speed * (this.trafficSlowdown ?? 1), limit));
        if (v.t >= 1) {
          if (!v.nextKey || !to.neighbors.includes(v.nextKey)) {
            const forward = to.neighbors.filter((k) => k !== v.fromKey);
            const choices = forward.length > 0 ? forward : to.neighbors;
            v.nextKey = choices[Math.floor(Math.random() * choices.length)];
          }
          // Wait at the corner while the start of the next lane is occupied.
          const blocked = this.vehicles.some((o) =>
            o !== v && o.active && o.fromKey === v.toKey && o.toKey === v.nextKey && o.t < gap);
          if (blocked || !v.nextKey) {
            v.t = 0.999;
          } else {
            v.t -= 1;
            v.prevKey = v.fromKey;
            v.fromKey = v.toKey;
            v.toKey = v.nextKey;
            v.nextKey = null;
          }
        }

        const f = this.roadNodes.get(v.fromKey);
        const tNode = this.roadNodes.get(v.toKey);
        if (!f || !tNode) continue;

        const dx = tNode.wx - f.wx;
        const dy = tNode.wy - f.wy;
        const dz = tNode.wz - f.wz;
        const lenXZ = Math.hypot(dx, dz) || 1;
        // Right-hand lane offset so oncoming cars pass smoothly
        const rightX = -dz / lenXZ;
        const rightZ = dx / lenXZ;
        const lane = 0.21;

        v.group.position.set(
          f.wx + dx * v.t + rightX * lane,
          f.wy + dy * v.t,
          f.wz + dz * v.t + rightZ * lane
        );
        v.group.rotation.y = Math.atan2(dx, dz);
        v.group.rotation.x = -Math.atan2(dy, lenXZ);
      }

      this.wildlifeGroup.updateMatrixWorld(true);
      this.smokeGroup.updateMatrixWorld(true);
      this.vehicleGroup.updateMatrixWorld(true);
      for (const item of this.animatedItems) item.mesh.updateMatrixWorld(true);
      this.hoverMesh.updateMatrixWorld(true);
      this.hoverOutline.updateMatrixWorld(true);
      this.selectOutline.updateMatrixWorld(true);
      this.renderer.render(this.scene, this.camera);
    }
  }

  CB.Renderer3D = Renderer3D;
})(window.CityBuilder);
