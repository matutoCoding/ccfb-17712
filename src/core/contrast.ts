import type { CameraSpec, ContrastReport, Scheme } from './types';
import { sampleMow, stripeAxis } from './patterns';
import { buildLightRig } from './sun';
import { linearAlbedo, shadeGrass, type ShadeParams } from './brdf';
import { sampleCondition } from './conditions';

export interface FlipProbe {
  cameraName: string;
  /** 探测点（球场坐标） */
  x: number;
  z: number;
  lumAlong: number;
  lumAgainst: number;
  /** 当前方案在该点的实际亮度 */
  lumActual: number;
  actualDir: 1 | -1;
  /** along 是否比 against 亮 */
  alongBrighter: boolean;
  ratio: number;
}

function makeShadeParams(s: Scheme, x: number, z: number, dx: number, dz: number): ShadeParams {
  const cond = sampleCondition(s.condition, x, z);
  return {
    dx,
    dz,
    leanTiltRad: (s.pattern.leanAngleDeg * Math.PI) / 180,
    roughAlong: s.pattern.roughnessAlong,
    roughAcross: s.pattern.roughnessAcross,
    frontAlbedo: linearAlbedo(s.pattern.frontAlbedo),
    backAlbedo: linearAlbedo(s.pattern.backAlbedo),
    conditionTint: cond.tint,
    heightMm: s.condition.grassHeightMm,
    exposure: s.settings.exposure,
  };
}

/**
 * 对单个机位量化条纹对比度。
 * 在球场内规则采样，每点都计算 d 与 -d 一对亮度，
 * 因此 signedContrast 在全局反向后严格变号、绝对值不变。
 */
export function evaluateCamera(s: Scheme, cam: CameraSpec, samplesX = 26, samplesZ = 18): ContrastReport {
  const rig = buildLightRig(
    s.sun,
    s.pitch.lengthM,
    s.pitch.widthM,
    s.pitch.latitudeDeg,
    s.pitch.longitudeDeg,
    s.pitch.timezoneOffsetH,
  );

  let sumQ = 0;
  let sumAbsQ = 0;
  let sumLocalRatio = 0;
  let n = 0;
  const hx = s.pitch.lengthM / 2 - 1.5;
  const hz = s.pitch.widthM / 2 - 1.5;

  for (let ix = 0; ix < samplesX; ix++) {
    const x = -hx + (2 * hx * ix) / (samplesX - 1);
    for (let iz = 0; iz < samplesZ; iz++) {
      const z = -hz + (2 * hz * iz) / (samplesZ - 1);
      // 条带无向轴 a；球场实际条带就是 +a / -a 两个总体
      const axis = stripeAxis(s.pattern, x, z, s.pitch.lengthM, s.pitch.widthM);
      const spA = makeShadeParams(s, x, z, axis.dx, axis.dz);
      const spB = makeShadeParams(s, x, z, -axis.dx, -axis.dz);
      const pa = { x, y: 0, z, vx: cam.position[0], vy: cam.position[1], vz: cam.position[2] };
      const lA = shadeGrass(pa, spA, rig).lum;
      const lB = shadeGrass(pa, spB, rig).lum;
      const q = (lA - lB) / Math.max(1e-5, lA + lB);
      sumQ += q;
      sumAbsQ += Math.abs(q);
      sumLocalRatio += Math.max(lA, lB) / Math.max(1e-4, Math.min(lA, lB));
      n++;
    }
  }
  const meanSignedQ = sumQ / Math.max(1, n);
  const michelson = sumAbsQ / Math.max(1, n);
  const ratio = sumLocalRatio / Math.max(1, n);
  // reverse 把所有点的实际方向取反，因此带符号指标严格变号
  const signedContrast = s.pattern.reverse ? -meanSignedQ : meanSignedQ;

  let rating: ContrastReport['rating'];
  let note: string;
  if (michelson < 0.04) {
    rating = 'weak';
    note = '条纹几乎出不来：条纹走向可能与机位视线方位平行/垂直关系不利，或阳光太平/太逆。';
  } else if (michelson < 0.09) {
    rating = 'fair';
    note = '条纹偏弱，转播压缩后可能不明显，可加大倒伏角或调整条纹走向。';
  } else if (michelson < 0.16) {
    rating = 'good';
    note = '条纹清晰，转播镜头中可稳定分辨。';
  } else {
    rating = 'excellent';
    note = '条纹非常强烈，顺/逆茬反差充足。';
  }

  return {
    cameraId: cam.id,
    cameraName: cam.name,
    signedContrast,
    michelson,
    ratio,
    meanBright: (1 + michelson) / 2,
    meanDark: (1 - michelson) / 2,
    rating,
    note,
  };
}

export function evaluateAllCameras(s: Scheme): ContrastReport[] {
  return s.cameras.map((c) => evaluateCamera(s, c));
}

/**
 * 关键验收探针：同一块草（默认中圈点），同一机位，
 * 分别按 d 与 -d 修剪的亮度；并给出当前方案的实际亮度。
 */
export function probeFlip(s: Scheme, cam: CameraSpec, x = 0, z = 0): FlipProbe {
  const rig = buildLightRig(
    s.sun,
    s.pitch.lengthM,
    s.pitch.widthM,
    s.pitch.latitudeDeg,
    s.pitch.longitudeDeg,
    s.pitch.timezoneOffsetH,
  );
  const axis = stripeAxis(s.pattern, x, z, s.pitch.lengthM, s.pitch.widthM);
  const pa = { x, y: 0, z, vx: cam.position[0], vy: cam.position[1], vz: cam.position[2] };
  const along = shadeGrass(pa, makeShadeParams(s, x, z, axis.dx, axis.dz), rig).lum;
  const against = shadeGrass(pa, makeShadeParams(s, x, z, -axis.dx, -axis.dz), rig).lum;

  const actualDir = sampleMow(s.pattern, x, z, s.pitch.lengthM, s.pitch.widthM);
  const actual = shadeGrass(pa, makeShadeParams(s, x, z, actualDir.dx, actualDir.dz), rig).lum;
  return {
    cameraName: cam.name,
    x,
    z,
    lumAlong: along,
    lumAgainst: against,
    lumActual: actual,
    actualDir: s.pattern.reverse ? -1 : 1,
    alongBrighter: along >= against,
    ratio: Math.max(along, against) / Math.max(1e-4, Math.min(along, against)),
  };
}
