// Run after a local npm run build with the default relative API URL.
// node tests/cameraFullscreen.browser.mjs
import { readFileSync } from 'node:fs';
import { chromium, expect } from '@playwright/test';
import { preview } from 'vite';

// Keep an actual multipart connection open. Reuse a bundled JPEG for the bytes
// so any separate request for the illustration URL is a regression.
const jpeg = readFileSync('public/camera_living_room.jpg');
let streams = 0;
function mockApi(req, res) {
  if (req.url.endsWith('/video_feed')) {
    streams++;
    res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=frame' });
    const tick = setInterval(() => {
      res.write(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`);
      res.write(jpeg);
      res.write('\r\n');
    }, 180);
    res.on('close', () => clearInterval(tick));
    return;
  }
  const send = value => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(value));
  };
  if (req.url.endsWith('/api/status')) return send({ is_camera_online: true, fps: 30, alert: false });
  if (req.url.startsWith('/emergency/fall/active')) return send([]);
  if (req.url.startsWith('/notifications')) return send({ result: { content: [], totalElements: 0, number: 0, last: true } });
  if (req.url.startsWith('/homes/my-homes')) {
    return send({ result: [{ homeId: 'home-1', homeName: 'Test', role: 'OWNER', hasCamera: true }] });
  }
  send({ result: [] });
}

const web = await preview({
  configFile: false,
  preview: { host: '127.0.0.1', port: 0 },
  plugins: [{
    name: 'camera-test',
    configurePreviewServer(server) { server.middlewares.use('/api/v1/', mockApi); },
  }],
});
const url = `http://127.0.0.1:${web.httpServer.address().port}`;
let browser;
try {
  browser = await chromium.launch();
  for (const [width, height, native] of [[1920, 1080, true], [320, 650, false], [844, 390, false]]) {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.route('**/*', route => route.request().url().startsWith(url + '/') ? route.continue() : route.abort());
    await page.addInitScript(enabled => {
      localStorage.setItem('accessToken', 'camera-test');
      localStorage.setItem('userInfo', JSON.stringify({
        id: 'qa', fullName: 'Test', platformRole: 'USER', email: 'qa@example.test',
      }));
      if (!enabled) Object.defineProperty(document, 'fullscreenEnabled', { value: false });
    }, native);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let illustrations = 0;
    page.on('request', req => { if (req.url().endsWith('/camera_living_room.jpg')) illustrations++; });
    const initial = streams;
    const home = url + '/home?homeId=home-1';
    await page.goto(home, { waitUntil: 'domcontentloaded' });
    const zoom = page.getByRole('button', { name: 'Xem camera toàn màn hình' });
    const close = page.getByRole('button', { name: 'Thoát toàn màn hình' });
    const frame = page.locator('.camera-image');
    await expect(frame).toBeVisible();
    const original = await frame.elementHandle();
    const first = await frame.getAttribute('src');
    const inFullscreen = () => page.evaluate(() => Boolean(document.fullscreenElement));
    for (const exit of ['button', 'escape', 'button']) {
      await zoom.click();
      await expect(close).toBeVisible();
      await expect(frame).toBeVisible();
      if (native) await expect.poll(inFullscreen).toBe(true);
      expect(await frame.boundingBox()).toEqual({ x: 0, y: 0, width, height });
      if (exit === 'button') await close.click();
      else if (native) await page.evaluate(() => document.exitFullscreen());
      else await page.keyboard.press('Escape');
      await expect(zoom).toBeVisible();
      await expect.poll(inFullscreen).toBe(false);
      expect(await original.evaluate(img => img.isConnected)).toBe(true);
      expect(page.url()).toBe(home);
    }
    await expect(frame).not.toHaveAttribute('src', first);
    expect(streams - initial).toBe(1);
    expect(illustrations).toBe(0);
    expect(errors).toEqual([]);
    console.log(`${width}x${height}: one stream, no illustration, three fullscreen round trips`);
    await page.close();
  }
} finally {
  await browser?.close();
  await web.close();
}
