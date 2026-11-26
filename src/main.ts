import './styles.css';
import { startShell, type PageKey, type PageHandle } from './ui/shell';
import { store } from './core/store';
import { renderPitchPage } from './ui/pages/pitchPage';
import { renderPatternPage } from './ui/pages/patternPage';
import { renderPathPage } from './ui/pages/pathPage';
import { renderCameraPage } from './ui/pages/cameraPage';
import { renderConditionPage } from './ui/pages/conditionPage';
import { renderSettingsPage } from './ui/pages/settingsPage';

const PAGE_FACTORIES: Record<PageKey, () => PageHandle> = {
  pitch: renderPitchPage,
  pattern: renderPatternPage,
  path: renderPathPage,
  camera: renderCameraPage,
  condition: renderConditionPage,
  settings: renderSettingsPage,
};

async function boot() {
  await store.ready;
  startShell((key) => PAGE_FACTORIES[key]());
}

boot().catch((err) => {
  console.error(err);
  const app = document.getElementById('app');
  if (app) {
    app.innerHTML = `<div style="padding:40px;color:#ff9aa3;font-family:sans-serif">
      应用启动失败：${(err as Error).message}<br><br>请确认使用现代浏览器并运行 <code>npm install &amp;&amp; npm run dev</code>。</div>`;
  }
});
