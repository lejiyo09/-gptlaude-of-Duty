import * as THREE from 'three';

/**
 * Geometry LOD for the lite presets (ultralow / superhyperultralow).
 *
 * Vertex-clustering decimation: every vertex is snapped into a cell of size
 * `cell`, vertices that land in the same cell AND face roughly the same way
 * collapse into one, and triangles that become degenerate are dropped. It is
 * O(n), keeps every vertex attribute the materials read (uv, normal, colour,
 * the world's mask attributes) and keeps hard edges hard because the cell key
 * includes a quantised normal.
 *
 * It only ever touches RENDER geometry. Collision lives in separate proxies
 * (src/world/builder.js), so a decimated client plays on exactly the same
 * level as a full-detail one — which is what a shared multiplayer server needs.
 */
export function clusterDecimate(geo, cell) {
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  if (!pos || pos.count < 64) return geo;
  const n = pos.count;
  const inv = 1 / cell;
  const keyOf = new Map();
  const remap = new Int32Array(n);
  const keep = [];
  for (let i = 0; i < n; i++) {
    const x = Math.round(pos.getX(i) * inv);
    const y = Math.round(pos.getY(i) * inv);
    const z = Math.round(pos.getZ(i) * inv);
    let k = x + ',' + y + ',' + z;
    if (nor) {
      k += '|' + Math.round(nor.getX(i) * 1.5) + ',' + Math.round(nor.getY(i) * 1.5) + ',' + Math.round(nor.getZ(i) * 1.5);
    }
    let r = keyOf.get(k);
    if (r === undefined) {
      r = keep.length;
      keyOf.set(k, r);
      keep.push(i);
    }
    remap[i] = r;
  }

  const src = geo.index ? geo.index.array : null;
  const triCount = (src ? src.length : n) / 3;
  const idx = [];
  const groups = geo.groups.length ? geo.groups : [{ start: 0, count: triCount * 3, materialIndex: 0 }];
  const outGroups = [];
  for (const g of groups) {
    const start = idx.length;
    const end = Math.min(g.start + g.count, triCount * 3);
    for (let t = g.start; t < end; t += 3) {
      const a = remap[src ? src[t] : t];
      const b = remap[src ? src[t + 1] : t + 1];
      const c = remap[src ? src[t + 2] : t + 2];
      if (a === b || b === c || a === c) continue;
      idx.push(a, b, c);
    }
    outGroups.push({ start, count: idx.length - start, materialIndex: g.materialIndex });
  }

  const out = new THREE.BufferGeometry();
  for (const name in geo.attributes) {
    const at = geo.attributes[name];
    if (at.isInterleavedBufferAttribute) return geo; // not worth handling
    const size = at.itemSize;
    const arr = new at.array.constructor(keep.length * size);
    for (let j = 0; j < keep.length; j++) {
      const s = keep[j] * size;
      for (let c = 0; c < size; c++) arr[j * size + c] = at.array[s + c];
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size, at.normalized));
  }
  out.setIndex(idx);
  if (geo.groups.length) for (const g of outGroups) out.addGroup(g.start, g.count, g.materialIndex);
  out.computeBoundingBox();
  out.computeBoundingSphere();
  out.userData = { ...geo.userData, lod: true };
  return out;
}

function triCount(geo) {
  return (geo.index ? geo.index.count : geo.attributes.position?.count ?? 0) / 3;
}

/**
 * Decimate every static mesh under `root`. `cellFor(mesh, geo)` returns the
 * cluster size in the mesh's local units, or 0 to leave it alone. Shared
 * geometries are decimated once. Returns { before, after } triangle counts.
 */
export function lodPass(root, cellFor) {
  const done = new Map();
  let before = 0, after = 0;
  root.traverse((o) => {
    if (!(o.isMesh || o.isInstancedMesh) || o.isSkinnedMesh || !o.geometry) return;
    const geo = o.geometry;
    const mult = o.isInstancedMesh ? o.count : 1;
    let lod = done.get(geo);
    if (lod === undefined) {
      const cell = cellFor(o, geo);
      lod = cell > 0 ? clusterDecimate(geo, cell) : geo;
      done.set(geo, lod);
    }
    before += triCount(geo) * mult;
    after += triCount(lod) * mult;
    if (lod !== geo) o.geometry = lod;
  });
  for (const [g, l] of done) if (l !== g) g.dispose();
  return { before: Math.round(before), after: Math.round(after) };
}

/**
 * Merge sibling leaf meshes that share a material into one mesh, under the
 * same parent, so an animated group (a bolt, a magazine, a finger joint) still
 * moves as one. Leaves only: a mesh with children, a transparent mesh, a
 * skinned/instanced mesh or one with a material array is never merged.
 * Returns { before, after } leaf-mesh counts.
 */
export function mergeStaticChildren(root, mergeGeometries) {
  let before = 0, after = 0;
  const parents = [];
  root.traverse((o) => { if (o.children.length > 1) parents.push(o); });
  for (const parent of parents) {
    const buckets = new Map();
    for (const c of parent.children) {
      if (!c.isMesh || c.isSkinnedMesh || c.isInstancedMesh || c.children.length) continue;
      if (Array.isArray(c.material) || c.material.transparent || !c.visible || c.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender) continue;
      const g = c.geometry;
      if (g.morphAttributes && Object.keys(g.morphAttributes).length) continue;
      const sig = c.material.uuid + '|' + Object.keys(g.attributes).sort().join(',') + '|' + !!g.index +
        '|' + c.castShadow + c.receiveShadow + c.renderOrder + Object.keys(c.userData).sort().join(',');
      let b = buckets.get(sig);
      if (!b) buckets.set(sig, (b = []));
      b.push(c);
    }
    for (const list of buckets.values()) {
      if (list.length < 2) continue;
      const geos = list.map((c) => { c.updateMatrix(); const g = c.geometry.clone(); g.applyMatrix4(c.matrix); return g; });
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      const first = list[0];
      const m = new THREE.Mesh(merged, first.material);
      m.name = first.name ? first.name + '+merged' : 'merged';
      m.castShadow = first.castShadow;
      m.receiveShadow = first.receiveShadow;
      m.frustumCulled = first.frustumCulled;
      m.renderOrder = first.renderOrder;
      m.layers.mask = first.layers.mask;
      m.userData = { ...first.userData };
      before += list.length;
      after += 1;
      for (const c of list) parent.remove(c);
      parent.add(m);
    }
  }
  return { before, after };
}
