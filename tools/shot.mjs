// Headless Chrome (real GPU) screenshot + input test rig for Ocean Cove.
// node tools/shot.mjs <url> <out.png> [width] [height] [mobile] [script]
// script: comma list of steps: wait:ms | key:Code:ms | touchwalk:ms | touchlook:dx:dy | click:x:y | shot:file
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [url, out, w = '1440', h = '900', mobile = '0', script = 'wait:2500'] = process.argv.slice(2);
const W = Number(w), Hh = Number(h), isMobile = mobile === '1';
const port = 9300 + Math.floor(Math.random() * 500);
const profile = path.join(os.tmpdir(), 'ocove-cdp-' + process.pid);
mkdirSync(profile, { recursive: true });
const chrome = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', [
  '--headless=new', '--use-angle=d3d11', '--enable-gpu', '--use-gl=angle', '--mute-audio', '--no-first-run',
  '--hide-scrollbars', '--remote-debugging-port=' + port, '--user-data-dir=' + profile,
  '--window-size=' + Math.max(W, 500) + ',' + Hh, 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const done = (code) => {
  try { chrome.kill(); } catch {}
  setTimeout(() => { try { rmSync(profile, { recursive: true, force: true }); } catch {} process.exit(code); }, 700);
};
setTimeout(() => { console.log('TIMEOUT'); done(2); }, 90000).unref();

let target;
for (let i = 0; i < 60 && !target; i++) {
  await sleep(250);
  try {
    const list = await (await fetch('http://127.0.0.1:' + port + '/json')).json();
    target = list.find((t) => t.type === 'page');
  } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
if (ws.readyState !== 1) await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0;
const pending = new Map();
const problems = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') problems.push('EXCEPTION ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) problems.push(m.params.type.toUpperCase() + ' ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') problems.push('LOG ' + m.params.entry.text + ' ' + (m.params.entry.url || ''));
});
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.result?.value;
const shot = async (file) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(file, Buffer.from(r.result.data, 'base64'));
  console.log('SHOT ' + file);
};

await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: Hh, deviceScaleFactor: isMobile ? 2 : 1, mobile: isMobile });
if (isMobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Page.navigate', { url });
for (let i = 0; i < 80; i++) { await sleep(250); if ((await ev('window.__frames||0')) > 5) break; }

const state = async (label) => console.log(label, await ev('JSON.stringify({frames:window.__frames,p:window.__player&&{x:+__player.x.toFixed(2),y:+__player.y.toFixed(2),z:+__player.z.toFixed(2),yaw:+__player.yaw.toFixed(3),pitch:+__player.pitch.toFixed(3)},start:getComputedStyle(document.getElementById("start")).display,sw:document.documentElement.scrollWidth,iw:innerWidth,gl:(()=>{const c=document.createElement("canvas").getContext("webgl2");const e=c&&c.getExtension("WEBGL_debug_renderer_info");return e?c.getParameter(e.UNMASKED_RENDERER_WEBGL):"none"})()})'));
await state('LOADED');
for (const step of script.split(',')) {
  const [cmd, a, b] = step.split(':');
  if (cmd === 'wait') await sleep(Number(a));
  else if (cmd === 'key') {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', code: a, key: a.replace('Key', '').toLowerCase(), windowsVirtualKeyCode: a.startsWith('Key') ? a.charCodeAt(3) : 0 });
    await sleep(Number(b));
    await send('Input.dispatchKeyEvent', { type: 'keyUp', code: a, key: a.replace('Key', '').toLowerCase(), windowsVirtualKeyCode: a.startsWith('Key') ? a.charCodeAt(3) : 0 });
    await state('AFTER key ' + a);
  } else if (cmd === 'click') {
    const x = Number(a), y = Number(b);
    if (isMobile) {
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
      await sleep(60);
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    }
    await sleep(300);
    await state('AFTER click');
  } else if (cmd === 'touchwalk') {
    const x = Math.round(W * 0.2), y = Math.round(Hh * 0.7);
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
    await sleep(50);
    await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 60, id: 1 }] });
    await sleep(Number(a));
    if (b) await shot(b.replace('@', ':'));
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await state('AFTER touchwalk');
  } else if (cmd === 'touchlook') {
    const x = Math.round(W * 0.75), y = Math.round(Hh * 0.5);
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 2 }] });
    for (let i = 1; i <= 6; i++) { await sleep(30); await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (Number(a) * i) / 6, y: y + (Number(b) * i) / 6, id: 2 }] }); }
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await state('AFTER touchlook');
  } else if (cmd === 'drag') {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 700, y: 450, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 6; i++) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700 + (Number(a) * i) / 6, y: 450 + (Number(b) * i) / 6, button: 'left', buttons: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 700 + Number(a), y: 450 + Number(b), button: 'left', clickCount: 1 });
    await state('AFTER drag');
  }
}
await shot(out);
console.log(problems.length ? 'PROBLEMS\n' + problems.slice(0, 12).join('\n') : 'NO CONSOLE PROBLEMS');
done(0);
