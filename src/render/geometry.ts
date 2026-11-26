export interface RibbonItem {
  pts: Array<{ x: number; z: number }>;
  width: number;
  color: [number, number, number, number];
  y?: number;
  closed?: boolean;
}

export interface MeshData {
  vertices: Float32Array;
  indices: Uint32Array;
  floatsPerVertex: number;
}

/**
 * 把折线转成可渲染的带状三角网格（pos3 + color4 = 7 floats/vert）。
 * 相邻段之间补方形接点，避免急转弯处裂缝。
 */
export function buildRibbonMesh(items: RibbonItem[]): MeshData {
  const v: number[] = [];
  const idx: number[] = [];

  const addVertex = (x: number, y: number, z: number, c: [number, number, number, number]) => {
    v.push(x, y, z, c[0], c[1], c[2], c[3]);
    return v.length / 7 - 1;
  };

  for (const item of items) {
    const y = item.y ?? 0.03;
    const hw = item.width / 2;
    const c = item.color;
    let pts = item.pts;
    if (item.closed && pts.length > 2) pts = [...pts, pts[0]];
    if (pts.length < 2) continue;

    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      let tx = p1.x - p0.x;
      let tz = p1.z - p0.z;
      const len = Math.hypot(tx, tz);
      if (len < 1e-6) continue;
      tx /= len;
      tz /= len;
      const nx = -tz;
      const nz = tx;
      const base = v.length / 7;
      addVertex(p0.x + nx * hw, y, p0.z + nz * hw, c);
      addVertex(p0.x - nx * hw, y, p0.z - nz * hw, c);
      addVertex(p1.x + nx * hw, y, p1.z + nz * hw, c);
      addVertex(p1.x - nx * hw, y, p1.z - nz * hw, c);
      idx.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);

      // 接点方块
      const jx = p1.x;
      const jz = p1.z;
      const jb = v.length / 7;
      addVertex(jx + nx * hw + tx * hw, y, jz + nz * hw + tz * hw, c);
      addVertex(jx - nx * hw + tx * hw, y, jz - nz * hw + tz * hw, c);
      addVertex(jx + nx * hw - tx * hw, y, jz + nz * hw - tz * hw, c);
      addVertex(jx - nx * hw - tx * hw, y, jz - nz * hw - tz * hw, c);
      idx.push(jb, jb + 1, jb + 2, jb + 2, jb + 1, jb + 3);
    }
  }

  return { vertices: new Float32Array(v), indices: new Uint32Array(idx), floatsPerVertex: 7 };
}

/** 草坪平面：pos3 + uv2 = 5 floats */
export function buildPlane(sizeX: number, sizeZ: number, y = 0): MeshData {
  const x = sizeX / 2;
  const z = sizeZ / 2;
  const vertices = new Float32Array([
    -x, y, -z, 0, 0,
    x, y, -z, 1, 0,
    x, y, z, 1, 1,
    -x, y, z, 0, 1,
  ]);
  const indices = new Uint32Array([0, 2, 1, 0, 3, 2]);
  return { vertices, indices, floatsPerVertex: 5 };
}

/** 掉头区填充：每个四角多边形 2 三角形（pos3+color4） */
export function buildZoneFillMesh(
  zones: Array<{ corners: Array<{ x: number; z: number }> }>,
  color: [number, number, number, number],
  y = 0.045,
): MeshData {
  const v: number[] = [];
  const idx: number[] = [];
  for (const z of zones) {
    if (z.corners.length !== 4) continue;
    const b = v.length / 7;
    for (const c of z.corners) v.push(c.x, y, c.z, color[0], color[1], color[2], color[3]);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  return { vertices: new Float32Array(v), indices: new Uint32Array(idx), floatsPerVertex: 7 };
}

/** 三角形草叶本地几何：pos2 (x: -0.5..0.5, y:0..1)，3 顶点 */
export function buildBladeGeometry(): Float32Array {
  return new Float32Array([
    -0.5, 0,
    0.5, 0,
    0, 1,
  ]);
}

export interface BladeInstances {
  data: Float32Array; // 每个实例 8 floats: x,z,seed,hScale, wScale,hue,leanJitter,density
  count: number;
}

/** 在球场内生成 jitter-grid 草叶实例，按密度/磨损剔除 */
export function buildBladeInstances(
  pitchL: number,
  pitchW: number,
  targetCount: number,
  densityAt: (x: number, z: number) => number,
): BladeInstances {
  const out: number[] = [];
  // 由目标数量反推网格间距
  const area = pitchL * pitchW;
  let spacing = Math.sqrt(area / targetCount);
  spacing = Math.max(0.05, spacing);
  const nx = Math.ceil(pitchL / spacing);
  const nz = Math.ceil(pitchW / spacing);
  let produced = 0;
  for (let ix = 0; ix < nx; ix++) {
    for (let iz = 0; iz < nz; iz++) {
      if (produced >= targetCount) break;
      const gx = -pitchL / 2 + (ix + 0.5) * spacing;
      const gz = -pitchW / 2 + (iz + 0.5) * spacing;
      const x = gx + (Math.random() - 0.5) * spacing * 0.9;
      const z = gz + (Math.random() - 0.5) * spacing * 0.9;
      if (Math.abs(x) > pitchL / 2 - 0.05 || Math.abs(z) > pitchW / 2 - 0.05) continue;
      const dens = densityAt(x, z);
      if (Math.random() > dens) continue;
      const seed = Math.random() * 1000;
      const hScale = 0.7 + Math.random() * 0.65;
      const wScale = 0.75 + Math.random() * 0.7;
      const hue = Math.random();
      const leanJit = (Math.random() - 0.5) * 0.8;
      out.push(x, z, seed, hScale, wScale, hue, leanJit, dens);
      produced++;
    }
  }
  return { data: new Float32Array(out), count: produced };
}
