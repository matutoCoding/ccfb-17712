import type { CameraSpec, PitchProfile, Scheme } from './types';
import { uid } from './math';

/** IFAB / FIFA 标准球场档案（自测用虚拟球场：云洲体育场） */
export function createTestPitch(): PitchProfile {
  return {
    id: 'pitch-test-yunzhou',
    name: '云洲体育场 · 主场地',
    lengthM: 105,
    widthM: 68,
    runoffM: 4,
    lineWidthM: 0.12,
    latitudeDeg: 31.23,
    longitudeDeg: 121.47,
    timezoneOffsetH: 8,
    accentColor: '#37b24d',
    note: '系统自带测试球场，尺寸 105×68m，四周缓冲区 4m。机位均为虚拟测试机位。',
    builtin: true,
  };
}

/** 几个典型转播机位：主看台高位 / 战术高机位 / 场边低机位 / 球门后 */
export function createTestCameras(): CameraSpec[] {
  return [
    {
      id: 'cam-main-high',
      name: '主机位 · 看台高位',
      kind: 'main-high',
      // 中线后方看台高处，典型转播主机位
      position: [0, 26, 62],
      target: [0, 0, -6],
      fovDeg: 32,
      description: '中线后方主看台，高度约 26m。职业转播主机位，条纹通常最清楚。',
      builtin: true,
    },
    {
      id: 'cam-tactical-high',
      name: '战术高机位 · 顶棚',
      kind: 'tactical-high',
      position: [0, 46, 18],
      target: [0, 0, 0],
      fovDeg: 42,
      description: '顶棚战术机位，接近垂直俯瞰。条纹被透视压缩最小，反差通常偏弱。',
      builtin: true,
    },
    {
      id: 'cam-sideline-low',
      name: '低机位 · 场边',
      kind: 'sideline-low',
      position: [-18, 2.2, 37],
      target: [6, 0.4, -10],
      fovDeg: 40,
      description: '场边肩扛/低机位，草叶近乎平视，各向异性高光最强但透视不均。',
      builtin: true,
    },
    {
      id: 'cam-behind-goal',
      name: '球门后机位',
      kind: 'behind-goal',
      position: [0, 7.5, -44],
      target: [0, 0, 8],
      fovDeg: 30,
      description: '南侧球门后方看台，沿球场纵轴观察，顺/逆条带沿纵深交替。',
      builtin: true,
    },
  ];
}

export function createDefaultScheme(): Scheme {
  const pitch = createTestPitch();
  const cameras = createTestCameras();
  const now = Date.now();
  return {
    id: uid('scheme'),
    name: '示例方案 · 下午场直条',
    updatedAt: now,
    pitch,
    pattern: {
      type: 'straight',
      stripeWidthM: 2.5, // 与割草机有效幅宽一致，一趟一条
      angleDeg: 90, // 沿球场宽度方向作业 -> 主机位画面里的经典竖条
      checkerSizeM: 10,
      centerX: 0,
      centerZ: 0,
      reverse: false,
      leanAngleDeg: 64,
      roughnessAlong: 0.26,
      roughnessAcross: 0.74,
      // 顺剪叶面：较深、反射收敛；逆剪看到叶背/叶鞘：偏亮银绿
      frontAlbedo: [0.105, 0.29, 0.055],
      backAlbedo: [0.34, 0.47, 0.16],
      custom: null,
    },
    pathConfig: {
      mowerWidthM: 2.5,
      overlapPct: 0,
      headlandPasses: 2,
      turnRadiusM: 1.4,
      mowSpeedKmh: 11,
      followPatternAngle: true,
      angleDeg: 90,
      turnStyle: 'u',
    },
    plan: null,
    cameras,
    activeCameraId: 'cam-main-high',
    sun: {
      mode: 'day',
      date: '2026-09-20',
      time: '16:30',
      sunIntensity: 3.2,
      floodIntensity: 55,
      ambientIntensity: 0.55,
    },
    condition: {
      grassHeightMm: 28,
      density: 0.94,
      healthyColor: [0.13, 0.36, 0.07],
      wornColor: [0.55, 0.5, 0.16],
      wearZones: [
        {
          id: uid('wear'),
          name: '北球门区',
          x: 0,
          z: -52.5 + 5.5,
          radiusXM: 9,
          radiusZM: 5,
          strength: 0.85,
          yellowing: 0.75,
        },
        {
          id: uid('wear'),
          name: '南球门区',
          x: 0,
          z: 52.5 - 5.5,
          radiusXM: 9,
          radiusZM: 5,
          strength: 0.8,
          yellowing: 0.7,
        },
        {
          id: uid('wear'),
          name: '中圈拼抢区',
          x: 0,
          z: 0,
          radiusXM: 10,
          radiusZM: 7,
          strength: 0.35,
          yellowing: 0.25,
        },
      ],
    },
    settings: {
      quality: {
        bladeDensity: 'high',
        customBladeCount: 420_000,
        renderScale: 1,
        adaptive: true,
        targetFps: 45,
        vsync: false,
        showFps: true,
      },
      units: 'metric',
      showPathOverlay: false,
      showMarkings: true,
      showBlades: true,
      exposure: 1.05,
    },
  };
}

export const PITCH_PRESETS: Array<{ name: string; lengthM: number; widthM: number; note: string }> = [
  { name: 'FIFA 标准 / 世界杯', lengthM: 105, widthM: 68, note: '国际 A 级赛事标准' },
  { name: '英超常见尺寸', lengthM: 105, widthM: 68, note: '多数英超俱乐部' },
  { name: '综合体育场', lengthM: 105, widthM: 64, note: '带跑道综合场常见宽度' },
  { name: '五人制/小球场', lengthM: 40, widthM: 20, note: '非正式 5 人制参考' },
];
