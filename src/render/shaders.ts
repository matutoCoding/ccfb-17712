// WGSL：与 src/core/brdf.ts 逐式对应的各向异性草坪光照模型
export const SHADER_CODE = /* wgsl */ `
const PI: f32 = 3.14159265359;

struct U {
  viewProj: mat4x4<f32>,
  camPos: vec3<f32>,
  sunDir: vec3<f32>,
  sunColor: vec4<f32>,    // xyz color, w intensity
  ambient: vec4<f32>,
  p: vec4<f32>,           // x leanRad, y roughAlong, z roughAcross, w exposure
  albF: vec4<f32>,
  albB: vec4<f32>,
  sz: vec4<f32>,          // x pitchL, y pitchW, z time, w grassHeightM
  floodPos: array<vec4<f32>, 6>,
  floodCol: array<vec4<f32>, 6>, // xyz color, w intensity
  healthy: vec4<f32>,
  worn: vec4<f32>,
  fog: vec4<f32>,        // rgb = 显示空间雾/地平线色
  ab: vec4<f32>,         // x = 方向符号 (+1 顺 / -1 逆)
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var tDir: texture_2d<f32>;
@group(0) @binding(3) var tCond: texture_2d<f32>;

fn hash21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.xyx) * 0.1031);
  p3 = p3 + dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

fn aces(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51; let b = 0.03; let c = 2.43; let d = 0.59; let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}
fn finalize(rad: vec3<f32>) -> vec4<f32> {
  var c = aces(max(rad, vec3<f32>(0.0)) * u.p.w);
  c = pow(c, vec3<f32>(1.0 / 2.2));
  return vec4<f32>(c, 1.0);
}

// 在显示（gamma 编码）空间混合距离雾，雾色即清屏/地平线色
fn applyFog(world: vec3<f32>, display: vec4<f32>) -> vec4<f32> {
  let f = smoothstep(170.0, 620.0, length(u.camPos - world));
  return vec4<f32>(mix(display.rgb, u.fog.rgb, f), display.a);
}

fn g1ggx(noX: f32, a2: f32) -> f32 {
  return 2.0 * noX / (noX + sqrt(a2 + (1.0 - a2) * noX * noX));
}

fn directGrass(L: vec3<f32>, radiance: vec3<f32>, N: vec3<f32>, V: vec3<f32>,
               rho: vec3<f32>, d: vec2<f32>) -> vec3<f32> {
  let H = normalize(V + L);
  let NoL = dot(N, L);
  let NoV = max(1e-4, dot(N, V));
  let NoH = max(0.0, dot(N, H));
  let VoH = max(0.0, dot(V, H));

  let wrap = clamp((NoL + 0.45) / 1.45, 0.0, 1.0);
  let diff = wrap * wrap;

  // 各向异性 GGX，切向 d 关于 N 正交化
  let dN = d.x * N.x + d.y * N.z;
  let T = normalize(vec3<f32>(d.x - N.x * dN, -N.y * dN, d.y - N.z * dN));
  let B = cross(N, T);
  let ToH = dot(T, H);
  let BoH = dot(B, H);
  let ax = max(0.02, u.p.y * u.p.y);
  let ay = max(0.02, u.p.z * u.p.z);
  let denom = ToH * ToH / (ax * ax) + BoH * BoH / (ay * ay) + NoH * NoH;
  let D = 1.0 / max(1e-5, PI * ax * ay * denom * denom);
  let rAvg = (u.p.y + u.p.z) * 0.5;
  let a2 = max(0.02, rAvg * rAvg);
  let G = g1ggx(NoV, a2) * g1ggx(max(0.0, NoL), a2);
  let F = 0.035 + 0.965 * pow(1.0 - VoH, 5.0);
  let spec = D * G * F / max(1e-4, 4.0 * NoV * max(0.0, NoL));

  let gLight = d.x * L.x + d.y * L.z;
  let grainLight = 1.0 + 0.12 * gLight;
  let direct = (rho / PI * diff + vec3<f32>(spec)) * grainLight;
  return direct * radiance * max(0.15, wrap + 0.25);
}

fn grassShade(dIn: vec2<f32>, P: vec3<f32>, cond: vec4<f32>, seedV: f32, tip: f32) -> vec3<f32> {
  let V = normalize(u.camPos - P);
  let dl = max(length(dIn), 1e-4);
  let dx = dIn.x / dl;
  let dz = dIn.y / dl;

  let beta = u.p.x * 0.55;
  let sb = sin(beta);
  let cb = cos(beta);
  let N = normalize(vec3<f32>(-dx * sb, cb, -dz * sb));

  let gView = dx * V.x + dz * V.z;
  let tv = clamp((gView + 0.32) / 0.64, 0.0, 1.0);
  let backMix = tv * tv * (3.0 - 2.0 * tv);

  // 草况染色：直接用艺术化倍率，避免在线性小通道上做除法导致偏橙
  let wy = cond.g;
  let wr = cond.r;
  var tint = vec3<f32>(1.0 + 0.16 * wr, 1.0 + 0.05 * wr, 1.0 - 0.32 * wr);
  tint = mix(tint, vec3<f32>(1.32, 1.10, 0.60), wy * 0.72);

  var rho = mix(u.albF.xyz, u.albB.xyz, backMix) * tint;
  rho = rho * (0.92 + 0.16 * seedV);
  rho = rho * mix(0.6, 1.12, tip);
  // 稀疏处露土
  let soil = vec3<f32>(0.13, 0.10, 0.045);
  rho = mix(rho, soil, (1.0 - cond.b) * 0.55);

  var col = rho * u.ambient.xyz * 2.2;
  col = col + directGrass(u.sunDir, u.sunColor.xyz * u.sunColor.w, N, V, rho, vec2<f32>(dx, dz));

  for (var i = 0; i < 6; i = i + 1) {
    let fp = u.floodPos[i];
    let fc = u.floodCol[i];
    let lv = fp.xyz - P;
    let d2 = dot(lv, lv);
    let atten = fc.w / (1.0 + d2 * 0.02);
    if (atten > 0.02) {
      col = col + directGrass(normalize(lv), fc.xyz * atten, N, V, rho, vec2<f32>(dx, dz));
    }
  }
  return col;
}

// ---------- 地面 ----------
struct VOut {
  @builtin(position) clip: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) uv: vec2<f32>,
};
@vertex fn vsGround(@location(0) pos: vec3<f32>, @location(1) uv: vec2<f32>) -> VOut {
  var o: VOut;
  o.clip = u.viewProj * vec4<f32>(pos, 1.0);
  o.world = pos;
  o.uv = uv;
  return o;
}
@fragment fn fsGround(in: VOut) -> @location(0) vec4<f32> {
  let dirT = textureSample(tDir, samp, in.uv);
  let cond = textureSample(tCond, samp, in.uv);
  let d = (dirT.rg * 2.0 - 1.0) * u.ab.x;
  let n = hash21(in.world.xz * 3.7) * 0.55 + hash21(in.world.xz * 13.1) * 0.45;
  let rad = grassShade(d, in.world, cond, n, 0.92);
  return applyFog(in.world, finalize(rad));
}

// ---------- 缓冲区暗草 ----------
struct POut {
  @builtin(position) clip: vec4<f32>,
  @location(0) world: vec3<f32>,
};
@vertex fn vsPlain(@location(0) pos: vec3<f32>) -> POut {
  var o: POut;
  o.clip = u.viewProj * vec4<f32>(pos, 1.0);
  o.world = pos;
  return o;
}
@fragment fn fsPlain(in: POut) -> @location(0) vec4<f32> {
  let ndl = max(dot(vec3<f32>(0.0, 1.0, 0.0), u.sunDir), 0.0);
  var base = vec3<f32>(0.045, 0.13, 0.06);
  var col = base * (u.ambient.xyz * 1.7 + u.sunColor.xyz * u.sunColor.w * ndl * 0.55);
  // 细噪声
  let n = hash21(floor(in.world.xz * 0.12) * 1.7) * 0.6 + hash21(in.world.xz * 0.9) * 0.4;
  col = col * (0.9 + 0.18 * n);
  return applyFog(in.world, finalize(col));
}

// ---------- 标线 / 路径带状 ----------
struct ROut {
  @builtin(position) clip: vec4<f32>,
  @location(0) col: vec4<f32>,
};
@vertex fn vsRibbon(@location(0) pos: vec3<f32>, @location(1) col: vec4<f32>) -> ROut {
  var o: ROut;
  o.clip = u.viewProj * vec4<f32>(pos, 1.0);
  o.col = col;
  return o;
}
@fragment fn fsRibbon(in: ROut) -> @location(0) vec4<f32> {
  let lit = 0.72 + 0.35 * clamp(u.sunDir.y, 0.0, 1.0);
  let rgb = in.col.rgb * 1.22 * lit;
  let toned = finalize(rgb);
  return vec4<f32>(toned.rgb, in.col.a);
}

// ---------- 实例化草叶 ----------
struct BIn {
  @location(0) local: vec2<f32>,
  @location(1) i0: vec4<f32>,
  @location(2) i1: vec4<f32>,
};
struct BOut {
  @builtin(position) clip: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) uv: vec2<f32>,
  @location(2) dir: vec2<f32>,
  @location(3) seed: f32,
  @location(4) tip: f32,
};
@vertex fn vsBlade(in: BIn) -> BOut {
  var o: BOut;
  let bx = in.i0.x;
  let bz = in.i0.y;
  let seed = in.i0.z;
  let hScale = in.i0.w;
  let wScale = in.i1.x;
  let hue = in.i1.y;
  let jit = in.i1.z;

  let uv = vec2<f32>((bx + u.sz.x * 0.5) / u.sz.x, (bz + u.sz.y * 0.5) / u.sz.y);
  let dirT = textureSampleLevel(tDir, samp, uv, 0.0);
  var d = (dirT.rg * 2.0 - 1.0) * u.ab.x;
  let cs = cos(jit);
  let sn = sin(jit);
  d = vec2<f32>(d.x * cs - d.y * sn, d.x * sn + d.y * cs);
  if (length(d) < 0.01) { d = vec2<f32>(0.0, 1.0); }

  let yf = in.local.y;
  let h = u.sz.w * hScale * (0.85 + 0.3 * hue);
  let bend = pow(yf, 1.7) * sin(u.p.x) * h * 1.2;
  let side = vec2<f32>(-d.y, d.x);
  let across = in.local.x * 0.018 * wScale;
  let wx = bx + d.x * bend + side.x * across;
  let wz = bz + d.y * bend + side.y * across;
  let wy = max(0.0, yf * h - bend * bend * 0.25);

  o.world = vec3<f32>(wx, wy, wz);
  o.clip = u.viewProj * vec4<f32>(o.world, 1.0);
  o.uv = uv;
  o.dir = d;
  o.seed = hue + seed * 0.001;
  o.tip = yf;
  return o;
}
@fragment fn fsBlade(in: BOut) -> @location(0) vec4<f32> {
  let cond = textureSample(tCond, samp, in.uv);
  let rad = grassShade(in.dir, in.world, cond, in.seed, in.tip);
  return applyFog(in.world, finalize(rad));
}
`;
