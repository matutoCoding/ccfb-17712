// 全局数据模型：球场档案 / 图案 / 路径 / 机位 / 草况 / 设置 / 方案

export type ID = string;

/** 球场档案（单位：米） */
export interface PitchProfile {
  id: ID;
  name: string;
  /** 场地总长（底线到底线，X 轴） */
  lengthM: number;
  /** 场地总宽（边线到边线，Z 轴） */
  widthM: number;
  /** 四周缓冲区/ runoff 宽度 */
  runoffM: number;
  /** 画线宽度 */
  lineWidthM: number;
  /** 坐落地纬度（用于太阳计算） */
  latitudeDeg: number;
  longitudeDeg: number;
  timezoneOffsetH: number;
  /** 主队配色（UI 用） */
  accentColor: string;
  note?: string;
  builtin?: boolean;
}

export type PatternType = 'straight' | 'checker' | 'diagonal' | 'circles' | 'custom';

/** 自画方向场（低分辨率向量栅格） */
export interface CustomField {
  cols: number;
  rows: number;
  /** 长度 cols*rows*2，单位向量 dx,dz */
  vectors: number[];
}

export interface PatternConfig {
  type: PatternType;
  /** 条带宽度（通常等于剪草幅宽） */
  stripeWidthM: number;
  /** 直条/斜格的走向角（度，相对 X 轴 / 球场长度方向） */
  angleDeg: number;
  /** 方格边长 */
  checkerSizeM: number;
  /** 同心圆中心（球场局部坐标，米） */
  centerX: number;
  centerZ: number;
  /** 全局反向：所有草叶倒伏方向取反（顺剪↔逆剪） */
  reverse: boolean;
  /** 草叶与竖直方向夹角（度），越接近 90 伏得越倒 */
  leanAngleDeg: number;
  /** 各向异性粗糙度（沿叶片方向） */
  roughnessAlong: number;
  /** 各向异性粗糙度（横切叶片方向） */
  roughnessAcross: number;
  /** 迎光/顺面反射强度 */
  frontAlbedo: [number, number, number];
  /** 背面（偏银白）反射率 */
  backAlbedo: [number, number, number];
  /** 自画数据 */
  custom?: CustomField | null;
}

export type PassKind = 'stripe-a' | 'stripe-b' | 'headland' | 'turn' | 'ring' | 'connector';

export interface PathPoint {
  x: number;
  z: number;
}

export interface MowPass {
  id: ID;
  kind: PassKind;
  /** 折线点（米，球场局部坐标） */
  points: PathPoint[];
  /** 该行程的主方向（单位向量），决定草叶倒伏 */
  dirX: number;
  dirZ: number;
  /** 幅宽 m */
  widthM: number;
  lengthM: number;
  order: number;
}

export interface TurnZone {
  id: ID;
  /** 旋转矩形四角（世界平面坐标） */
  corners: PathPoint[];
  side: 'start' | 'end' | 'ring';
}

export interface PathPlan {
  generatedAt: number;
  mowerWidthM: number;
  effectiveWidthM: number;
  overlapPct: number;
  headlandWidthM: number;
  turnRadiusM: number;
  angleDeg: number;
  passes: MowPass[];
  turnZones: TurnZone[];
  totalLengthM: number;
  mowingMinutes: number;
  turnCount: number;
  warnings: string[];
}

export interface PathConfig {
  mowerWidthM: number;
  overlapPct: number;
  headlandPasses: number;
  turnRadiusM: number;
  mowSpeedKmh: number;
  /** 路径角度是否跟随图案 */
  followPatternAngle: boolean;
  angleDeg: number;
  /** 掉头方式 */
  turnStyle: 'u' | 'keyhole';
}

export type CameraKind = 'main-high' | 'tactical-high' | 'sideline-low' | 'behind-goal' | 'custom';

export interface CameraSpec {
  id: ID;
  name: string;
  kind: CameraKind;
  /** 机位世界坐标（米） */
  position: [number, number, number];
  /** 注视点 */
  target: [number, number, number];
  fovDeg: number;
  /** 说明 */
  description?: string;
  builtin?: boolean;
}

export type LightingMode = 'day' | 'night';

export interface SunConfig {
  mode: LightingMode;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  /** 夜场灯光强度倍率 */
  floodIntensity: number;
  /** 日光强度倍率 */
  sunIntensity: number;
  ambientIntensity: number;
}

export interface WearZone {
  id: ID;
  name: string;
  x: number;
  z: number;
  radiusXM: number;
  radiusZM: number;
  /** 0..1 磨损强度 */
  strength: number;
  /** 是否明显黄化 */
  yellowing: number;
}

export interface ConditionConfig {
  /** 平均草高 mm */
  grassHeightMm: number;
  /** 平均密度 0..1 */
  density: number;
  /** 基础绿 */
  healthyColor: [number, number, number];
  /** 黄化色 */
  wornColor: [number, number, number];
  wearZones: WearZone[];
}

/** 草况记录（按日期的巡检记录） */
export interface ConditionRecord {
  id: ID;
  pitchId: ID;
  date: string;
  heightMm: number;
  density: number;
  wearPct: number;
  yellowPct: number;
  moisture: number;
  mowed: boolean;
  note: string;
  createdAt: number;
}

export interface QualitySettings {
  /** 草叶实例总量档位 */
  bladeDensity: 'low' | 'medium' | 'high' | 'ultra' | 'custom';
  customBladeCount: number;
  renderScale: number;
  adaptive: boolean;
  targetFps: number;
  vsync: boolean;
  showFps: boolean;
}

export interface Settings {
  quality: QualitySettings;
  units: 'metric';
  /** 是否在 3D 视图叠加路径 */
  showPathOverlay: boolean;
  showMarkings: boolean;
  showBlades: boolean;
  exposure: number;
}

/** 一个完整方案 */
export interface Scheme {
  id: ID;
  name: string;
  updatedAt: number;
  pitch: PitchProfile;
  pattern: PatternConfig;
  pathConfig: PathConfig;
  plan: PathPlan | null;
  cameras: CameraSpec[];
  activeCameraId: ID;
  sun: SunConfig;
  condition: ConditionConfig;
  settings: Settings;
}

export interface ContrastReport {
  cameraId: ID;
  cameraName: string;
  /** 带符号 Michelson 对比度（顺/逆约定），全局反向后符号翻转 */
  signedContrast: number;
  /** 绝对 Michelson 0..1 */
  michelson: number;
  /** 明/暗亮度比 */
  ratio: number;
  meanBright: number;
  meanDark: number;
  rating: 'weak' | 'fair' | 'good' | 'excellent';
  note: string;
}
