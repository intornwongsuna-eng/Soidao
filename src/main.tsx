import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import '@fontsource/ibm-plex-sans-thai/thai-400.css';
import '@fontsource/ibm-plex-sans-thai/thai-500.css';
import '@fontsource/ibm-plex-sans-thai/thai-600.css';
import '@fontsource/ibm-plex-sans-thai/thai-700.css';
import '@fontsource/ibm-plex-sans-thai/latin-400.css';
import '@fontsource/ibm-plex-sans-thai/latin-500.css';
import '@fontsource/ibm-plex-sans-thai/latin-600.css';
import '@fontsource/ibm-plex-sans-thai/latin-700.css';
import './styles.css';
import './gacha.css';
import './admin.css';
import App from './App';
import ErrorBoundary from './ui/ErrorBoundary';
import { markUpdateReady, setUpdater } from './ui/update';
import { chooseBackend } from './data/store';

const updateSW = registerSW({
  immediate: true,
  onNeedRefresh: () => markUpdateReady(), // applied later, only on the idle screen (see App)
  onRegisteredSW: (_url, reg) => { if (reg) setInterval(() => void reg.update(), 60 * 60 * 1000); }, // check hourly on always-on devices
});
setUpdater(updateSW);

const Crashed = () => (
  <div className="fatal">
    <h2>เกิดข้อผิดพลาด</h2>
    <p>ข้อมูลการสุ่มทั้งหมดยังอยู่ในเครื่องครบ</p>
    <button className="btn btn-white" style={{ maxWidth: 320, margin: '16px auto 0' }} onClick={() => location.reload()}>แตะเพื่อเปิดใหม่</button>
  </div>
);
// local database by default; the central database when this device was signed in to it
void chooseBackend().catch((e) => console.error(e)).finally(() =>
  createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary fallback={<Crashed />}><App /></ErrorBoundary></StrictMode>));
