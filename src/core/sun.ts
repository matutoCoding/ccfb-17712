import type { SunConfig } from './types';
import { deg2rad } from './math';

export interface LightRig {
  /** 指向太阳的单位向量 */
  sunDir: [number, number, number];
  sunColor: [number, number, number];
  sunIntensity: number;
  ambient: [number, number, number];
  /** 夜场灯位（世界坐标） */
  floodPositions: Array<[number, number, number]>;
  floodColor: [number, number, number];
  floodIntensity: number;
  isNight: boolean;
  solarElevationDeg: number;
  solarAzimuthDeg: number;
}

/**
 * 简化太阳天文计算（Spencer/Cooper 近似，精度对预览足够，误差 <1°）。
 * 返回从地面指向太阳的方向。
 */
export function solarPosition(
  date: string,
  time: string,
  latDeg: number,
  lonDeg: number,
  tzOffsetH: number,
): { dir: [number, number, number]; elevationDeg: number; azimuthDeg: number } {
  const d = new Date(`${date}T${time}:00`);
  const dayOfYear = Math.floor((d.getTime() - new Date(d.getFullYear(), 0, 0).getTime()) / 86400000);
  const decl = deg2rad(23.45 * Math.sin(deg2rad((360 / 365) * (dayOfYear - 81))));
  // 真太阳时（小时）
  const hours = d.getHours() + d.getMinutes() / 60;
  const solarTime = hours + (lonDeg - tzOffsetH * 15) / 15;
  const hourAngle = deg2rad(15 * (solarTime - 12));
  const lat = deg2rad(latDeg);

  const sinElev =
    Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(hourAngle);
  const elev = Math.asin(Math.max(-1, Math.min(1, sinElev)));

  // 方位角（从正北顺时针）
  const cosAz =
    (Math.sin(decl) - Math.sin(elev) * Math.sin(lat)) /
    Math.max(1e-6, Math.cos(elev) * Math.cos(lat));
  let az = Math.acos(Math.max(-1, Math.min(1, cosAz)));
  if (hourAngle > 0) az = 2 * Math.PI - az; // 下午太阳在西

  // 转世界坐标：x 北? 我们取 x 轴 = 球场长度方向，约定 az=0(北) -> -z?
  // 简单起见：北 = -Z，东 = +X。az 从北顺时针。
  const dir: [number, number, number] = [
    Math.cos(elev) * Math.sin(az),
    Math.sin(elev),
    -Math.cos(elev) * Math.cos(az),
  ];
  return { dir, elevationDeg: (elev * 180) / Math.PI, azimuthDeg: (az * 180) / Math.PI };
}

/** 测试球场的 4 座灯塔 + 顶棚灯带位置 */
export function floodLightPositions(lengthM: number, widthM: number): Array<[number, number, number]> {
  const hx = lengthM / 2 + 6;
  const hz = widthM / 2 + 12;
  return [
    [-hx, 34, -hz],
    [hx, 34, -hz],
    [-hx, 34, hz],
    [hx, 34, hz],
    [0, 40, -hz],
    [0, 40, hz],
  ];
}

export function buildLightRig(sun: SunConfig, pitchL: number, pitchW: number, lat: number, lon: number, tz: number): LightRig {
  if (sun.mode === 'night') {
    return {
      sunDir: [0, -1, 0],
      sunColor: [0.05, 0.06, 0.09],
      sunIntensity: 0.05,
      ambient: [0.16 * sun.ambientIntensity, 0.19 * sun.ambientIntensity, 0.26 * sun.ambientIntensity],
      floodPositions: floodLightPositions(pitchL, pitchW),
      floodColor: [1.0, 0.97, 0.9],
      floodIntensity: sun.floodIntensity,
      isNight: true,
      solarElevationDeg: -20,
      solarAzimuthDeg: 0,
    };
  }
  const sp = solarPosition(sun.date, sun.time, lat, lon, tz);
  const lowSun = Math.max(0, 1 - sp.elevationDeg / 25);
  return {
    sunDir: sp.dir,
    // 低角度阳光偏暖
    sunColor: [1.0, 1.0 - 0.22 * lowSun, 1.0 - 0.45 * lowSun],
    sunIntensity: sun.sunIntensity * Math.max(0.12, Math.sin(deg2rad(Math.max(2, sp.elevationDeg)))),
    ambient: [0.42 * sun.ambientIntensity, 0.5 * sun.ambientIntensity, 0.38 * sun.ambientIntensity],
    floodPositions: floodLightPositions(pitchL, pitchW),
    floodColor: [1, 0.97, 0.9],
    floodIntensity: 0,
    isNight: false,
    solarElevationDeg: sp.elevationDeg,
    solarAzimuthDeg: sp.azimuthDeg,
  };
}
