window.CityBuilder = window.CityBuilder || {};

(function (CB) {
  // Combine opaque, static model parts in spatial chunks. Vertex colors preserve each
  // part's tint, allowing houses and trees to share a draw without sharing a color.
  // Glass and animated subtrees remain separate for correct sorting and movement.
  class SceneBatches {
    constructor(parent, chunkSize = 8) {
      this.parent = parent;
      this.chunkSize = chunkSize;
      this.root = new THREE.Group();
      this.root.name = 'Static town batches';
      parent.add(this.root);
      this.chunks = new Map();
      this.dirty = new Set();
      this.ranges = new Map();
    }

    setTile(x, y, group) {
      const key = `${Math.floor(x / this.chunkSize)},${Math.floor(y / this.chunkSize)}`;
      if (!this.chunks.has(key)) this.chunks.set(key, { tiles: new Map(), meshes: [] });
      this.chunks.get(key).tiles.set(`${x},${y}`, group);
      this.dirty.add(key);
    }

    _materialKey(mesh) {
      const m = mesh.material;
      // Only model materials used by this renderer are eligible. Complex materials
      // remain ordinary meshes rather than losing shader inputs during a merge.
      if (
        !m?.isMeshLambertMaterial ||
        m.transparent ||
        m.vertexColors ||
        m.alphaTest ||
        m.normalMap ||
        m.bumpMap ||
        m.lightMap ||
        m.aoMap ||
        m.emissiveMap ||
        m.alphaMap ||
        m.wireframe ||
        mesh.geometry.morphAttributes.position ||
        Array.isArray(m)
      )
        return null;
      return [
        m.type,
        m.map?.uuid || '',
        m.emissive.getHex(),
        m.emissiveIntensity,
        m.opacity,
        m.side,
        m.flatShading,
        m.depthWrite,
        m.depthTest,
        m.fog,
        m.blending,
        m.premultipliedAlpha,
        m.polygonOffset,
        m.polygonOffsetFactor,
        m.polygonOffsetUnits,
        mesh.castShadow,
        mesh.receiveShadow,
      ].join('|');
    }

    flush() {
      if (!this.dirty.size) return false;
      this.parent.updateWorldMatrix(true, false);
      const inverse = new THREE.Matrix4().copy(this.parent.matrixWorld).invert();
      for (const key of this.dirty) {
        const chunk = this.chunks.get(key);
        this._disposeMeshes(chunk);
        const buckets = new Map();
        for (const [tile, group] of chunk.tiles) {
          group.updateWorldMatrix(false, true);
          this.ranges.set(tile, []);
          if (group.userData.incidentHidden) continue;
          const planHidden = Boolean(group.userData.planHidden);
          const animated = new Set((group.userData.animRefs || []).map((ref) => ref.mesh));
          const visit = (object) => {
            if (animated.has(object) || (object !== group && !object.visible && !object.userData.batchSource)) return;
            if (object.isMesh) {
              const key = this._materialKey(object);
              if (key !== null) {
                const bucketKey = `${planHidden ? 1 : 0}|${key}`;
                if (!buckets.has(bucketKey)) buckets.set(bucketKey, { planHidden, entries: [] });
                buckets.get(bucketKey).entries.push({ tile, source: object });
                object.userData.batchSource = true;
                object.visible = false;
              }
            }
            object.children.forEach(visit);
          };
          visit(group);
        }
        for (const { planHidden, entries } of buckets.values()) {
          this._merge(chunk, entries, inverse, planHidden);
        }
      }
      this.root.updateMatrixWorld(true);
      this.dirty.clear();
      return true;
    }

    _merge(chunk, entries, inverse, planHidden = false) {
      const count = entries.reduce(
        (sum, { source }) =>
          sum + (source.geometry.index?.count ?? source.geometry.attributes.position.count),
        0,
      );
      const positions = new Float32Array(count * 3),
        normals = new Float32Array(count * 3);
      const colors = new Float32Array(count * 3),
        uvs = new Float32Array(count * 2);
      const matrix = new THREE.Matrix4(),
        normalMatrix = new THREE.Matrix3();
      const position = new THREE.Vector3(),
        normal = new THREE.Vector3();
      const geometry = new THREE.BufferGeometry();
      const template = entries[0].source;
      const material = template.material.clone();
      material.color.setHex(0xffffff);
      material.vertexColors = true;
      const mesh = new THREE.Mesh(geometry, material);
      mesh.userData.planHidden = planHidden;
      mesh.castShadow = template.castShadow;
      mesh.receiveShadow = template.receiveShadow;
      mesh.matrixAutoUpdate = false;
      let offset = 0;
      for (const { tile, source } of entries) {
        const g = source.geometry,
          attributes = g.attributes;
        const n = g.index?.count ?? attributes.position.count;
        matrix.multiplyMatrices(inverse, source.matrixWorld);
        normalMatrix.getNormalMatrix(matrix);
        const color = source.material.color;
        this.ranges
          .get(tile)
          .push({ mesh, material: source.material, offset, count: n, color: color.getHex() });
        for (let i = 0; i < n; i++) {
          const index = g.index ? g.index.getX(i) : i;
          const p = (offset + i) * 3,
            uv = (offset + i) * 2;
          position
            .fromBufferAttribute(attributes.position, index)
            .applyMatrix4(matrix)
            .toArray(positions, p);
          if (attributes.normal)
            normal
              .fromBufferAttribute(attributes.normal, index)
              .applyNormalMatrix(normalMatrix)
              .toArray(normals, p);
          if (attributes.uv) {
            uvs[uv] = attributes.uv.getX(index);
            uvs[uv + 1] = attributes.uv.getY(index);
          }
          colors[p] = color.r;
          colors[p + 1] = color.g;
          colors[p + 2] = color.b;
        }
        offset += n;
      }
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geometry.computeBoundingSphere();
      this.root.add(mesh);
      chunk.meshes.push(mesh);
    }

    updateColors(x, y) {
      for (const range of this.ranges.get(`${x},${y}`) || []) {
        const color = range.material.color;
        if (range.color === color.getHex()) continue;
        range.color = color.getHex();
        const attribute = range.mesh.geometry.attributes.color;
        for (let i = range.offset; i < range.offset + range.count; i++) {
          attribute.setXYZ(i, color.r, color.g, color.b);
        }
        attribute.needsUpdate = true;
      }
    }

    _disposeMeshes(chunk) {
      for (const mesh of chunk.meshes) {
        this.root.remove(mesh);
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      chunk.meshes = [];
    }

    dispose() {
      for (const chunk of this.chunks.values()) this._disposeMeshes(chunk);
      this.parent.remove(this.root);
      this.chunks.clear();
      this.ranges.clear();
      this.dirty.clear();
    }
  }
  CB.SceneBatches = SceneBatches;
})(window.CityBuilder);
