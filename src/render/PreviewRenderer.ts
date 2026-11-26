import type { CameraSpec, Scheme } from '../core/types';
import { mat4LookAt, mat4Multiply, mat4Perspective, v3, type Vec3 } from '../core/math';
import { bakeDirectionField } from '../core/patterns';
import { bakeConditionField, sampleCondition } from '../core/conditions';
import { buildLightRig, type LightRig } from '../core/sun';
import { linearAlbedo, srgbToLinear } from '../core/brdf';
import { buildPitchGeometry } from '../core/pitchGeometry';
import {
  buildBladeInstances,
  buildPlane,
  buildRibbonMesh,
  buildZoneFillMesh,
  type MeshData,
} from './geometry';
import { SHADER_CODE } from './shaders';

export interface RenderStats {
  fps: number;
  frameMs: number;
  instances: number;
  resolutionScale: number;
  pixelCount: number;
  backend: string;
}

interface Orbit {
  target: Vec3;
  yaw: number;
  pitch: number;
  radius: number;
}

const BLADE_COUNTS: Record<string, number> = {
  low: 120_000,
  medium: 260_000,
  high: 430_000,
  ultra: 900_000,
};

export class PreviewRenderer {
  static isSupported(): boolean {
    return typeof navigator !== 'undefined' && !!navigator.gpu;
  }

  private canvas: HTMLCanvasElement;
  private device!: GPUDevice;
  private context!: GPUCanvasContext;
  private format!: GPUTextureFormat;
  private pipelineGround!: GPURenderPipeline;
  private pipelinePlain!: GPURenderPipeline;
  private pipelineRibbon!: GPURenderPipeline;
  private pipelineZone!: GPURenderPipeline;
  private pipelineBlade!: GPURenderPipeline;
  private uniformBuffers: GPUBuffer[] = [];
  private bindGroups: GPUBindGroup[] = [];
  private sampler!: GPUSampler;
  /** 顺/逆同屏对照 */
  compareAB = false;

  private dirTex: GPUTexture | null = null;
  private condTex: GPUTexture | null = null;
  private depthTex: GPUTexture | null = null;

  private groundBuf: GPUBuffer | null = null;
  private groundIdxBuf: GPUBuffer | null = null;
  private groundIdxCount = 0;
  private apronBuf: GPUBuffer | null = null;
  private apronIdxBuf: GPUBuffer | null = null;
  private apronIdxCount = 0;
  private outerBuf: GPUBuffer | null = null;
  private outerIdxBuf: GPUBuffer | null = null;
  private outerIdxCount = 0;
  private markBuf: GPUBuffer | null = null;
  private markIdxBuf: GPUBuffer | null = null;
  private markIdxCount = 0;
  private pathBuf: GPUBuffer | null = null;
  private pathIdxBuf: GPUBuffer | null = null;
  private pathIdxCount = 0;
  private zoneBuf: GPUBuffer | null = null;
  private zoneIdxBuf: GPUBuffer | null = null;
  private zoneIdxCount = 0;
  private bladeGeomBuf: GPUBuffer | null = null;
  private bladeInstBuf: GPUBuffer | null = null;
  private bladeCount = 0;

  private scheme: Scheme | null = null;
  private rig: LightRig | null = null;
  private orbit: Orbit = { target: [0, 0, 0], yaw: 0, pitch: 0.5, radius: 90 };
  private fovDeg = 34;
  private activeCamera: CameraSpec | null = null;

  private raf = 0;
  private disposed = false;
  private lastT = performance.now();
  private fpsAccum = 0;
  private fpsFrames = 0;
  private statsTimer = 0;
  onStats: ((s: RenderStats) => void) | null = null;
  private adaptiveScale = 1;
  private lowSamples = 0;
  private lastFrameMs = 16;

  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private ro: ResizeObserver | null = null;

  private constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
  }

  static async create(canvas: HTMLCanvasElement): Promise<PreviewRenderer> {
    if (!navigator.gpu) throw new Error('当前浏览器不支持 WebGPU（navigator.gpu 不存在）。请使用最新版 Chrome/Edge 并开启硬件加速。');
    const r = new PreviewRenderer(canvas);
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('未找到可用的 WebGPU 适配器（可能是远程桌面/虚拟机没有 GPU）。');
    r.device = await adapter.requestDevice();
    r.device.addEventListener?.('uncapturederror', (e) => {
      const err = (e as GPUUncapturedErrorEvent).error;
      console.error('WebGPU uncaptured error:', err?.message ?? String(err));
    });
    r.context = canvas.getContext('webgpu') as GPUCanvasContext;
    if (!r.context) throw new Error('无法获取 webgpu canvas context。');
    r.format = navigator.gpu.getPreferredCanvasFormat();
    r.context.configure({ device: r.device, format: r.format, alphaMode: 'opaque' });

    r.sampler = r.device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });
    r.uniformBuffers = [0, 1].map(() => r.device.createBuffer({ size: 512, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));

    const module = r.device.createShaderModule({ code: SHADER_CODE });
    module.getCompilationInfo?.().then((info) => {
      for (const m of info.messages) {
        console.error(`[WGSL ${m.type}] line ${m.lineNum}:${m.linePos} ${m.message}`);
      }
    });
    r.buildPipelines(module);
    r.attachControls();
    r.ro = new ResizeObserver(() => r.resize());
    r.ro.observe(canvas);
    r.resize();
    return r;
  }

  private buildPipelines(module: GPUShaderModule) {
    const bgl = this.device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 2, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 3, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      ],
    });
    this.bgl = bgl;
    const layout: GPUPipelineLayout = this.device.createPipelineLayout({ bindGroupLayouts: [bgl] });
    this.pipelineLayout = layout;
    const commonDepth: GPUDepthStencilState = {
      format: 'depth24plus',
      depthWriteEnabled: true,
      depthCompare: 'less',
    };

    this.pipelineGround = this.device.createRenderPipeline({
      layout,
      vertex: {
        module,
        entryPoint: 'vsGround',
        buffers: [{ arrayStride: 20, attributes: [
          { shaderLocation: 0, format: 'float32x3', offset: 0 },
          { shaderLocation: 1, format: 'float32x2', offset: 12 },
        ] }],
      },
      fragment: { module, entryPoint: 'fsGround', targets: [{ format: this.format }] },
      depthStencil: commonDepth,
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    });

    this.pipelinePlain = this.device.createRenderPipeline({
      layout,
      vertex: {
        module,
        entryPoint: 'vsPlain',
        buffers: [{ arrayStride: 20, attributes: [{ shaderLocation: 0, format: 'float32x3', offset: 0 }] }],
      },
      fragment: { module, entryPoint: 'fsPlain', targets: [{ format: this.format }] },
      depthStencil: commonDepth,
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    });

    const ribbonVb: GPUVertexBufferLayout = {
      arrayStride: 28,
      attributes: [
        { shaderLocation: 0, format: 'float32x3', offset: 0 },
        { shaderLocation: 1, format: 'float32x4', offset: 12 },
      ],
    };
    this.pipelineRibbon = this.device.createRenderPipeline({
      layout,
      vertex: { module, entryPoint: 'vsRibbon', buffers: [ribbonVb] },
      fragment: { module, entryPoint: 'fsRibbon', targets: [{ format: this.format }] },
      depthStencil: commonDepth,
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    });
    this.pipelineZone = this.device.createRenderPipeline({
      layout,
      vertex: { module, entryPoint: 'vsRibbon', buffers: [ribbonVb] },
      fragment: {
        module,
        entryPoint: 'fsRibbon',
        targets: [{
          format: this.format,
          blend: {
            color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          },
        }],
      },
      depthStencil: { ...commonDepth, depthWriteEnabled: false },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    });

    this.pipelineBlade = this.device.createRenderPipeline({
      layout,
      vertex: {
        module,
        entryPoint: 'vsBlade',
        buffers: [
          { arrayStride: 8, attributes: [{ shaderLocation: 0, format: 'float32x2', offset: 0 }] },
          { arrayStride: 32, stepMode: 'instance', attributes: [
            { shaderLocation: 1, format: 'float32x4', offset: 0 },
            { shaderLocation: 2, format: 'float32x4', offset: 16 },
          ] },
        ],
      },
      fragment: { module, entryPoint: 'fsBlade', targets: [{ format: this.format }] },
      depthStencil: commonDepth,
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    });
  }
  private pipelineLayout!: GPUPipelineLayout;
  private bgl!: GPUBindGroupLayout;

  // ---------------- 数据更新 ----------------
  setScheme(s: Scheme) {
    this.scheme = s;
    this.rig = buildLightRig(
      s.sun, s.pitch.lengthM, s.pitch.widthM,
      s.pitch.latitudeDeg, s.pitch.longitudeDeg, s.pitch.timezoneOffsetH,
    );
    this.lastDirSig = '';
    this.lastCondSig = '';
    this.lastMeshSig = '';
    this.lastBladeSig = '';
    this.sync(s, true);
  }

  private lastDirSig = '';
  private lastCondSig = '';
  private lastMeshSig = '';
  private lastBladeSig = '';

  /** 按签名只重建变化的 GPU 资源；滑块拖动时也安全 */
  sync(s: Scheme, force = false) {
    this.scheme = s;
    this.rig = buildLightRig(
      s.sun, s.pitch.lengthM, s.pitch.widthM,
      s.pitch.latitudeDeg, s.pitch.longitudeDeg, s.pitch.timezoneOffsetH,
    );
    const dirSig = JSON.stringify(s.pattern);
    if (force || dirSig !== this.lastDirSig) {
      this.lastDirSig = dirSig;
      this.dirTex?.destroy();
      // 方向纹理始终烘焙“未全局反向”的内在方向；全局反向由 uniform ab.x 控制，
      // 这样 A/B 同屏可以用两份 uniform 分别给 +1 / -1。
      const dir = bakeDirectionField({ ...s.pattern, reverse: false }, s.pitch.lengthM, s.pitch.widthM, 512);
      this.dirTex = this.makeDataTexture(dir.rgba, dir.cols, dir.rows);
      this.rebuildBindGroup();
    }
    const condSig = JSON.stringify(s.condition);
    if (force || condSig !== this.lastCondSig) {
      this.lastCondSig = condSig;
      this.condTex?.destroy();
      const cond = bakeConditionField(s.condition, s.pitch.lengthM, s.pitch.widthM, 512);
      this.condTex = this.makeDataTexture(cond.rgba, cond.cols, cond.rows);
      this.rebuildBindGroup();
    }
    const meshSig = JSON.stringify({
      L: s.pitch.lengthM, W: s.pitch.widthM, lw: s.pitch.lineWidthM, ro: s.pitch.runoffM,
      marks: s.settings.showMarkings, overlay: s.settings.showPathOverlay,
      plan: s.plan ? [s.plan.generatedAt, s.plan.passes.length, s.plan.turnZones.length] : null,
    });
    if (force || meshSig !== this.lastMeshSig) {
      this.lastMeshSig = meshSig;
      this.rebuildMeshes(s);
    }
    const bladeSig = JSON.stringify({
      L: s.pitch.lengthM, W: s.pitch.widthM, q: s.settings.quality.bladeDensity,
      custom: s.settings.quality.customBladeCount, show: s.settings.showBlades,
      d: s.condition.density, zones: s.condition.wearZones.map((z) => [z.x, z.z, z.radiusXM, z.radiusZM, z.strength]),
    });
    if (force || bladeSig !== this.lastBladeSig) {
      this.lastBladeSig = bladeSig;
      this.rebuildBlades(s);
    }
  }

  setCamera(cam: CameraSpec) {
    this.activeCamera = cam;
    this.fovDeg = cam.fovDeg;
    const off = v3.sub(cam.position, cam.target);
    this.orbit.target = [...cam.target];
    this.orbit.radius = Math.max(5, v3.len(off));
    this.orbit.yaw = Math.atan2(off[0], off[2]);
    this.orbit.pitch = Math.asin(Math.max(-0.99, Math.min(0.99, off[1] / this.orbit.radius)));
  }

  private rebuildTextures(s: Scheme) {
    this.dirTex?.destroy();
    this.condTex?.destroy();
    const dir = bakeDirectionField(s.pattern, s.pitch.lengthM, s.pitch.widthM, 512);
    this.dirTex = this.makeDataTexture(dir.rgba, dir.cols, dir.rows);
    const cond = bakeConditionField(s.condition, s.pitch.lengthM, s.pitch.widthM, 512);
    this.condTex = this.makeDataTexture(cond.rgba, cond.cols, cond.rows);
  }

  private makeDataTexture(rgba: Uint8Array, w: number, h: number): GPUTexture {
    const tex = this.device.createTexture({
      size: [w, h, 1],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.device.queue.writeTexture(
      { texture: tex },
      rgba as BufferSource,
      { bytesPerRow: w * 4, rowsPerImage: h },
      [w, h, 1],
    );
    return tex;
  }

  private rebuildBindGroup() {
    if (!this.dirTex || !this.condTex) return;
    this.bindGroups = this.uniformBuffers.map((ub) => this.device.createBindGroup({
      layout: this.bgl,
      entries: [
        { binding: 0, resource: { buffer: ub } },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: this.dirTex!.createView() },
        { binding: 3, resource: this.condTex!.createView() },
      ],
    }));
  }

  private uploadMesh(mesh: MeshData | null): { vb: GPUBuffer | null; ib: GPUBuffer | null; count: number } {
    if (!mesh || mesh.indices.length === 0) return { vb: null, ib: null, count: 0 };
    const vb = this.device.createBuffer({ size: mesh.vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(vb, 0, mesh.vertices as BufferSource);
    const ib = this.device.createBuffer({ size: mesh.indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(ib, 0, mesh.indices as BufferSource);
    return { vb, ib, count: mesh.indices.length };
  }

  private rebuildMeshes(s: Scheme) {
    this.groundBuf?.destroy(); this.groundIdxBuf?.destroy();
    this.apronBuf?.destroy(); this.apronIdxBuf?.destroy();
    this.outerBuf?.destroy(); this.outerIdxBuf?.destroy();
    this.markBuf?.destroy(); this.markIdxBuf?.destroy();
    this.pathBuf?.destroy(); this.pathIdxBuf?.destroy();
    this.zoneBuf?.destroy(); this.zoneIdxBuf?.destroy();

    const ground = buildPlane(s.pitch.lengthM, s.pitch.widthM, 0);
    let m = this.uploadMesh(ground);
    this.groundBuf = m.vb; this.groundIdxBuf = m.ib; this.groundIdxCount = m.count;

    const apron = buildPlane(s.pitch.lengthM + s.pitch.runoffM * 2, s.pitch.widthM + s.pitch.runoffM * 2, -0.02);
    m = this.uploadMesh(apron);
    this.apronBuf = m.vb; this.apronIdxBuf = m.ib; this.apronIdxCount = m.count;

    // 外围大地（远处融入雾/地平线色，避免黑空）
    const outer = buildPlane(1200, 1200, -0.08);
    m = this.uploadMesh(outer);
    this.outerBuf = m.vb; this.outerIdxBuf = m.ib; this.outerIdxCount = m.count;

    if (s.settings.showMarkings) {
      const geo = buildPitchGeometry(s.pitch);
      const lin = (c: number) => srgbToLinear(c);
      const white: [number, number, number, number] = [lin(0.96), lin(0.97), lin(0.95), 1];
      const markRibbons = geo.lines.map((l) => ({
        pts: l.pts, width: s.pitch.lineWidthM * 1.15, color: white, y: 0.025, closed: l.closed,
      }));
      for (const sp of geo.spots) {
        const pts = [];
        for (let i = 0; i <= 24; i++) {
          const a = (i / 24) * Math.PI * 2;
          pts.push({ x: sp.x + Math.cos(a) * sp.r * 0.8, z: sp.z + Math.sin(a) * sp.r * 0.8 });
        }
        markRibbons.push({ pts, width: sp.r * 1.1, color: white, y: 0.026, closed: true });
      }
      m = this.uploadMesh(buildRibbonMesh(markRibbons));
      this.markBuf = m.vb; this.markIdxBuf = m.ib; this.markIdxCount = m.count;
    } else {
      this.markIdxCount = 0;
    }

    // 掉头区
    if (s.plan && s.settings.showPathOverlay) {
      const zoneMesh = buildZoneFillMesh(s.plan.turnZones, [1, 0.72, 0.2, 0.28], 0.04);
      m = this.uploadMesh(zoneMesh);
      this.zoneBuf = m.vb; this.zoneIdxBuf = m.ib; this.zoneIdxCount = m.count;

      const colorFor = (kind: string): [number, number, number, number] => {
        switch (kind) {
          case 'headland': return [1, 0.55, 0.16, 1];
          case 'turn': return [1, 0.32, 0.36, 1];
          case 'ring': return [0.18, 0.84, 0.88, 1];
          case 'connector': return [0.62, 0.7, 0.78, 1];
          default: return [0.92, 0.96, 1, 1];
        }
      };
      const ribbons = s.plan.passes.map((p) => ({
        pts: p.points, width: p.kind === 'turn' ? 0.1 : 0.16, color: colorFor(p.kind), y: 0.06,
      }));
      m = this.uploadMesh(buildRibbonMesh(ribbons));
      this.pathBuf = m.vb; this.pathIdxBuf = m.ib; this.pathIdxCount = m.count;
    } else {
      this.pathIdxCount = 0;
      this.zoneIdxCount = 0;
    }
  }

  private rebuildBlades(s: Scheme) {
    this.bladeInstBuf?.destroy();
    if (this.bladeGeomBuf === null) {
      const geom = new Float32Array([-0.5, 0, 0.5, 0, 0, 1]);
      this.bladeGeomBuf = this.device.createBuffer({ size: geom.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      this.device.queue.writeBuffer(this.bladeGeomBuf, 0, geom as BufferSource);
    }
    if (!s.settings.showBlades) {
      this.bladeCount = 0;
      return;
    }
    const q = s.settings.quality.bladeDensity;
    const target = q === 'custom' ? s.settings.quality.customBladeCount : BLADE_COUNTS[q] ?? BLADE_COUNTS.high;
    const instances = buildBladeInstances(
      s.pitch.lengthM, s.pitch.widthM, target,
      (x, z) => sampleCondition(s.condition, x, z).density,
    );
    this.bladeCount = instances.count;
    this.bladeInstBuf = this.device.createBuffer({
      size: Math.max(8, instances.data.byteLength),
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    if (instances.count > 0) this.device.queue.writeBuffer(this.bladeInstBuf, 0, instances.data as BufferSource);
  }

  // ---------------- 尺寸 / 输入 ----------------
  resize() {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const scale = dpr * this.adaptiveScale * (this.scheme?.settings.quality.renderScale ?? 1);
    const w = Math.max(2, Math.round(rect.width * scale));
    const h = Math.max(2, Math.round(rect.height * scale));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.depthTex?.destroy();
      this.depthTex = this.device.createTexture({
        size: [w, h],
        format: 'depth24plus',
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
    }
  }

  private attachControls() {
    const c = this.canvas;
    c.style.touchAction = 'none';
    c.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.orbit.yaw -= dx * 0.0052;
      this.orbit.pitch = Math.max(0.03, Math.min(1.52, this.orbit.pitch + dy * 0.0042));
    });
    const end = () => { this.dragging = false; };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.orbit.radius = Math.max(12, Math.min(220, this.orbit.radius * (1 + Math.sign(e.deltaY) * 0.09)));
    }, { passive: false });
    c.addEventListener('dblclick', () => {
      if (this.activeCamera) this.setCamera(this.activeCamera);
    });
  }

  start() {
    const loop = () => {
      if (this.disposed) return;
      this.frame();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
    this.device?.destroy?.();
  }

  // ---------------- 帧 ----------------
  private frame() {
    const now = performance.now();
    const dt = now - this.lastT;
    this.lastT = now;
    this.lastFrameMs = this.lastFrameMs * 0.92 + Math.min(100, dt) * 0.08;

    if (!this.scheme || this.bindGroups.length < 2 || !this.depthTex) {
      this.resize();
      return;
    }
    this.resize();
    const s = this.scheme;

    const cp = Math.cos(this.orbit.pitch);
    const eye: Vec3 = [
      this.orbit.target[0] + Math.sin(this.orbit.yaw) * cp * this.orbit.radius,
      this.orbit.target[1] + Math.sin(this.orbit.pitch) * this.orbit.radius,
      this.orbit.target[2] + Math.cos(this.orbit.yaw) * cp * this.orbit.radius,
    ];
    const view = mat4LookAt(eye, this.orbit.target);
    const time = now / 1000;

    // 地平线/雾色（显示 gamma 空间），清屏色与雾远端一致
    const fog: [number, number, number] = this.rig?.isNight
      ? [0.025, 0.035, 0.06]
      : this.rig && this.rig.solarElevationDeg < 12
        ? [0.62, 0.55, 0.5]
        : [0.52, 0.63, 0.74];

    const encoder = this.device.createCommandEncoder();
    const viewTex = this.context.getCurrentTexture();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: viewTex.createView(),
        clearValue: { r: fog[0], g: fog[1], b: fog[2], a: 1 },
        loadOp: 'clear',
        storeOp: 'store',
      }],
      depthStencilAttachment: {
        view: this.depthTex.createView(),
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });

    const cw = this.canvas.width;
    const ch = this.canvas.height;

    if (this.compareAB) {
      const hw = Math.floor(cw / 2);
      const vpL = mat4Multiply(mat4Perspective((this.fovDeg * Math.PI) / 180, hw / ch, 0.1, 900), view);
      const vpR = mat4Multiply(mat4Perspective((this.fovDeg * Math.PI) / 180, (cw - hw) / ch, 0.1, 900), view);
      this.writeUniforms(0, s, vpL, eye, time, +1);
      this.writeUniforms(1, s, vpR, eye, time, -1);

      pass.setViewport(0, 0, hw, ch, 0, 1);
      pass.setScissorRect(0, 0, hw, ch);
      this.drawScene(pass, 0, s);

      pass.setViewport(hw, 0, cw - hw, ch, 0, 1);
      pass.setScissorRect(hw, 0, cw - hw, ch);
      this.drawScene(pass, 1, s);
    } else {
      const proj = mat4Perspective((this.fovDeg * Math.PI) / 180, cw / Math.max(1, ch), 0.1, 900);
      const vp = mat4Multiply(proj, view);
      const sign = s.pattern.reverse ? -1 : 1;
      this.writeUniforms(0, s, vp, eye, time, sign);
      pass.setViewport(0, 0, cw, ch, 0, 1);
      pass.setScissorRect(0, 0, cw, ch);
      this.drawScene(pass, 0, s);
    }

    pass.end();
    this.device.queue.submit([encoder.finish()]);

    // FPS / 自适应
    this.fpsAccum += dt;
    this.fpsFrames++;
    this.statsTimer += dt;
    if (this.statsTimer >= 600) {
      const fps = (1000 * this.fpsFrames) / this.fpsAccum;
      this.fpsAccum = 0; this.fpsFrames = 0; this.statsTimer = 0;
      const q = s.settings.quality;
      if (q.adaptive) {
        if (fps < q.targetFps - 4) {
          this.lowSamples++;
          if (this.lowSamples >= 2 && this.adaptiveScale > 0.6) {
            this.adaptiveScale = Math.max(0.6, +(this.adaptiveScale - 0.1).toFixed(2));
            this.lowSamples = 0;
          }
        } else if (fps > q.targetFps + 12 && this.adaptiveScale < 1) {
          this.adaptiveScale = Math.min(1, +(this.adaptiveScale + 0.05).toFixed(2));
          this.lowSamples = 0;
        } else {
          this.lowSamples = 0;
        }
      }
      this.onStats?.({
        fps: Math.round(fps),
        frameMs: +this.lastFrameMs.toFixed(1),
        instances: this.bladeCount,
        resolutionScale: +(this.adaptiveScale * (q.renderScale ?? 1)).toFixed(2),
        pixelCount: this.canvas.width * this.canvas.height,
        backend: 'WebGPU',
      });
    }
  }

  private drawScene(pass: GPURenderPassEncoder, bgIndex: number, s: Scheme) {
    pass.setBindGroup(0, this.bindGroups[bgIndex]);

    if (this.outerBuf && this.outerIdxBuf) {
      pass.setPipeline(this.pipelinePlain);
      pass.setVertexBuffer(0, this.outerBuf);
      pass.setIndexBuffer(this.outerIdxBuf, 'uint32');
      pass.drawIndexed(this.outerIdxCount);
    }
    if (this.apronBuf && this.apronIdxBuf) {
      pass.setPipeline(this.pipelinePlain);
      pass.setVertexBuffer(0, this.apronBuf);
      pass.setIndexBuffer(this.apronIdxBuf, 'uint32');
      pass.drawIndexed(this.apronIdxCount);
    }
    if (this.groundBuf && this.groundIdxBuf) {
      pass.setPipeline(this.pipelineGround);
      pass.setVertexBuffer(0, this.groundBuf);
      pass.setIndexBuffer(this.groundIdxBuf, 'uint32');
      pass.drawIndexed(this.groundIdxCount);
    }
    if (this.markBuf && this.markIdxBuf && this.markIdxCount > 0) {
      pass.setPipeline(this.pipelineRibbon);
      pass.setVertexBuffer(0, this.markBuf);
      pass.setIndexBuffer(this.markIdxBuf, 'uint32');
      pass.drawIndexed(this.markIdxCount);
    }
    if (this.zoneBuf && this.zoneIdxBuf && this.zoneIdxCount > 0) {
      pass.setPipeline(this.pipelineZone);
      pass.setVertexBuffer(0, this.zoneBuf);
      pass.setIndexBuffer(this.zoneIdxBuf, 'uint32');
      pass.drawIndexed(this.zoneIdxCount);
    }
    if (this.pathBuf && this.pathIdxBuf && this.pathIdxCount > 0) {
      pass.setPipeline(this.pipelineRibbon);
      pass.setVertexBuffer(0, this.pathBuf);
      pass.setIndexBuffer(this.pathIdxBuf, 'uint32');
      pass.drawIndexed(this.pathIdxCount);
    }
    if (this.bladeCount > 0 && this.bladeGeomBuf && this.bladeInstBuf && s.settings.showBlades) {
      pass.setPipeline(this.pipelineBlade);
      pass.setVertexBuffer(0, this.bladeGeomBuf);
      pass.setVertexBuffer(1, this.bladeInstBuf);
      pass.draw(3, this.bladeCount, 0, 0);
    }
  }

  private writeUniforms(bufIndex: number, s: Scheme, vp: Float32Array, eye: Vec3, time: number, dirSign: number) {
    const d = new Float32Array(120);
    d.set(vp, 0);
    d[16] = eye[0]; d[17] = eye[1]; d[18] = eye[2];
    const rig = this.rig!;
    d[20] = rig.sunDir[0]; d[21] = rig.sunDir[1]; d[22] = rig.sunDir[2];
    d[24] = rig.sunColor[0]; d[25] = rig.sunColor[1]; d[26] = rig.sunColor[2]; d[27] = rig.sunIntensity;
    d[28] = rig.ambient[0]; d[29] = rig.ambient[1]; d[30] = rig.ambient[2]; d[31] = 1;
    d[32] = (s.pattern.leanAngleDeg * Math.PI) / 180;
    d[33] = s.pattern.roughnessAlong;
    d[34] = s.pattern.roughnessAcross;
    d[35] = s.settings.exposure;
    const f = linearAlbedo(s.pattern.frontAlbedo);
    const b = linearAlbedo(s.pattern.backAlbedo);
    d[36] = f[0]; d[37] = f[1]; d[38] = f[2]; d[39] = 1;
    d[40] = b[0]; d[41] = b[1]; d[42] = b[2]; d[43] = 1;
    d[44] = s.pitch.lengthM; d[45] = s.pitch.widthM; d[46] = time; d[47] = s.condition.grassHeightMm / 1000;
    for (let i = 0; i < 6; i++) {
      const fp = rig.floodPositions[i] ?? [0, -100, 0] as [number, number, number];
      d[48 + i * 4] = fp[0]; d[49 + i * 4] = fp[1]; d[50 + i * 4] = fp[2]; d[51 + i * 4] = 0;
      const fc = rig.floodColor;
      d[72 + i * 4] = fc[0]; d[73 + i * 4] = fc[1]; d[74 + i * 4] = fc[2]; d[75 + i * 4] = rig.floodIntensity;
    }
    const hc = s.condition.healthyColor;
    const wc = s.condition.wornColor;
    d[96] = srgbToLinear(hc[0]); d[97] = srgbToLinear(hc[1]); d[98] = srgbToLinear(hc[2]); d[99] = 1;
    d[100] = srgbToLinear(wc[0]); d[101] = srgbToLinear(wc[1]); d[102] = srgbToLinear(wc[2]); d[103] = 1;
    const fog: [number, number, number] = rig.isNight
      ? [0.025, 0.035, 0.06]
      : rig.solarElevationDeg < 12 ? [0.62, 0.55, 0.5] : [0.52, 0.63, 0.74];
    d[104] = fog[0]; d[105] = fog[1]; d[106] = fog[2]; d[107] = 1;
    d[108] = dirSign; d[109] = 0; d[110] = 0; d[111] = 0;
    this.device.queue.writeBuffer(this.uniformBuffers[bufIndex], 0, d.buffer, d.byteOffset, d.byteLength);
  }
}
