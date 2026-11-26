/* 核心不变量测试：顺/逆剪亮度互换、反向严格变号、路径规划 */
import { createDefaultScheme, createTestCameras } from '../src/core/defaults.ts';
import { evaluateAllCameras, evaluateCamera, probeFlip } from '../src/core/contrast.ts';
import { planPath } from '../src/core/pathplan.ts';
import { sampleMow } from '../src/core/patterns.ts';

let failures = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    failures++;
    console.error('  ✗ ' + msg);
  } else {
    console.log('  ✓ ' + msg);
  }
}

const s = createDefaultScheme();
s.cameras = createTestCameras();

console.log('\n[1] 方向场：相邻条带方向严格相反');
{
  // 沿条带法向每隔一个条宽采样
  const a0 = (s.pattern.angleDeg * Math.PI) / 180;
  const nx = -Math.sin(a0);
  const nz = Math.cos(a0);
  let opposite = 0;
  let total = 0;
  for (let t = -30; t <= 30; t += 0.3) {
    const x = nx * t;
    const z = nz * t;
    const a = sampleMow(s.pattern, x, z, 105, 68);
    const b = sampleMow(s.pattern, x + nx * s.pattern.stripeWidthM, z + nz * s.pattern.stripeWidthM, 105, 68);
    total++;
    if (Math.abs(a.dx + b.dx) < 1e-6 && Math.abs(a.dz + b.dz) < 1e-6) opposite++;
  }
  assert(opposite === total, `相隔一个条宽的两条带方向相反 (${opposite}/${total})`);
}

console.log('\n[2] 关键验收：同一点 d 与 -d 亮度排序明确，全局反向后实际亮度交换');
{
  const cam = s.cameras[0];
  const p1 = probeFlip(s, cam, 12, 8);
  console.log(
    `  顺茬亮度=${p1.lumAlong.toFixed(4)} 逆茬亮度=${p1.lumAgainst.toFixed(4)} 比值=${p1.ratio.toFixed(3)} (${p1.alongBrighter ? '顺更亮' : '逆更亮'})`,
  );
  assert(Math.abs(p1.lumAlong - p1.lumAgainst) / Math.max(p1.lumAlong, p1.lumAgainst) > 0.08, '顺/逆亮度差 >8%');

  const before = p1.lumActual;
  s.pattern.reverse = true;
  const p2 = probeFlip(s, cam, 12, 8);
  console.log(`  反向后实际亮度=${p2.lumActual.toFixed(4)} (反向前 ${before.toFixed(4)})`);
  const expectedAfter = Math.abs(before - p1.lumAlong) < Math.abs(before - p1.lumAgainst) ? p1.lumAgainst : p1.lumAlong;
  assert(Math.abs(p2.lumActual - expectedAfter) < 1e-9, '全局反向后该点亮度严格等于反向前另一方向的亮度');
  s.pattern.reverse = false;
}

console.log('\n[3] 对比度量化：每个机位有数值，reverse 后 signed 严格变号');
{
  const r1 = evaluateAllCameras(s);
  for (const r of r1) {
    console.log(
      `  ${r.cameraName}: Michelson=${(r.michelson * 100).toFixed(1)}% signed=${r.signedContrast.toFixed(4)} 比值=${r.ratio.toFixed(2)} [${r.rating}]`,
    );
    assert(Number.isFinite(r.michelson) && r.michelson > 0.005, `${r.cameraName} 对比度有效且非零`);
  }
  s.pattern.reverse = true;
  const r2 = evaluateAllCameras(s);
  for (let i = 0; i < r1.length; i++) {
    const a = r1[i].signedContrast;
    const b = r2[i].signedContrast;
    assert(Math.abs(a + b) < 1e-9, `${r1[i].cameraName} signed 严格变号 (${a.toFixed(4)} vs ${b.toFixed(4)})`);
    assert(Math.abs(r1[i].michelson - r2[i].michelson) < 1e-12, `${r1[i].cameraName} |contrast| 不变`);
  }
  s.pattern.reverse = false;

  // 机位差异：低机位通常比战术顶视强
  const main = r1.find((r) => r.cameraId === 'cam-main-high')!;
  const tactical = r1.find((r) => r.cameraId === 'cam-tactical-high')!;
  console.log(`  主机位 ${(main.michelson * 100).toFixed(1)}% vs 战术顶视 ${(tactical.michelson * 100).toFixed(1)}%`);
}

console.log('\n[4] 角度敏感性：正午中心点，平行视线的条纹“出不来”，对正机位很强');
{
  const cam = s.cameras[0];
  const oldTime = s.sun.time;
  s.sun.time = '12:00';
  const centerMichelson = (): number => {
    const p = probeFlip(s, cam, 0, 0);
    return Math.abs(p.lumAlong - p.lumAgainst) / (p.lumAlong + p.lumAgainst);
  };
  s.pattern.angleDeg = 0;
  const parallel = centerMichelson();
  s.pattern.angleDeg = 90;
  const across = centerMichelson();
  s.sun.time = oldTime;
  console.log(`  中心局部 Michelson angle=0(平行视线) ${(parallel * 100).toFixed(2)}%`);
  console.log(`  中心局部 Michelson angle=90(正对机位) ${(across * 100).toFixed(2)}%`);
  assert(parallel < 0.03, '平行视线 + 顶光时中心对比 <3%（复现转播“出不来”）');
  assert(across > parallel * 3, '正对机位的中心对比 ≥3 倍平行情况');
}

console.log('\n[5] 路径规划：幅宽/里程/掉头/方向交替');
{
  const plan = planPath(s.pathConfig, s.pattern, s.pitch.lengthM, s.pitch.widthM);
  console.log(
    `  passes=${plan.passes.length} 总里程=${(plan.totalLengthM / 1000).toFixed(2)}km 掉头=${plan.turnCount} 预计=${plan.mowingMinutes.toFixed(0)}min 警告=${plan.warnings.length}`,
  );
  assert(plan.passes.length > 10, '行程数量 >10');
  assert(plan.totalLengthM > 2500, '标准场修剪里程 >2.5km（含 headland）');
  assert(plan.turnCount > 5, '掉头弧数量 >5');
  assert(plan.turnZones.length > 5, '掉头区数量 >5');
  const stripePasses = plan.passes.filter((p) => p.kind === 'stripe-a' || p.kind === 'stripe-b');
  let alt = true;
  for (let i = 2; i < stripePasses.length; i++) {
    const prev = stripePasses[i - 1];
    const cur = stripePasses[i];
    if (Math.abs(prev.dirX + cur.dirX) > 1e-6 || Math.abs(prev.dirZ + cur.dirZ) > 1e-6) alt = false;
  }
  assert(alt, '相邻平行行程方向严格相反');
}

console.log('\n[6] 四种图案 + 自画都能采样且无 NaN');
{
  for (const type of ['straight', 'checker', 'diagonal', 'circles', 'custom'] as const) {
    s.pattern.type = type;
    if (type === 'custom') {
      const { createDefaultCustomField } = await import('../src/core/patterns.ts');
      s.pattern.custom = createDefaultCustomField();
    }
    let bad = 0;
    for (let i = 0; i < 500; i++) {
      const x = (Math.random() - 0.5) * 105;
      const z = (Math.random() - 0.5) * 68;
      const m = sampleMow(s.pattern, x, z, 105, 68);
      if (!Number.isFinite(m.dx) || !Number.isFinite(m.dz)) bad++;
      const l = Math.hypot(m.dx, m.dz);
      if (Math.abs(l - 1) > 1e-6) bad++;
    }
    assert(bad === 0, `${type} 采样全部为单位有限向量`);
  }
  s.pattern.type = 'straight';
}

console.log(failures === 0 ? '\n全部通过 ✅' : `\n${failures} 项失败 ❌`);
process.exit(failures === 0 ? 0 : 1);
