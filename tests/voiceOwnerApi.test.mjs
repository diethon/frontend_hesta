import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, beforeEach, test } from 'node:test';
import { runInThisContext } from 'node:vm';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const modules = new Map();
globalThis.__viteEnv = { VITE_VOICE_SERVICE_URL: 'https://voice.test' };

function loadSource(path) {
  const filename = resolve(root, path);
  if (modules.has(filename)) return modules.get(filename).exports;
  const module = { exports: {} };
  modules.set(filename, module);
  const source = readFileSync(filename, 'utf8').replaceAll('import.meta.env', 'globalThis.__viteEnv');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
    fileName: filename,
  });
  const sourceRequire = (name) => {
    if (!name.startsWith('.')) return require(name);
    const base = resolve(dirname(filename), name);
    const dependencyPath = ['.ts', '.tsx'].map((extension) => base + extension).find(existsSync);
    assert.ok(dependencyPath, `Cannot resolve ${name} from ${path}`);
    return loadSource(dependencyPath);
  };
  runInThisContext(`(function(require, module, exports) { ${outputText}\n})`, { filename })(sourceRequire, module, module.exports);
  return module.exports;
}

const storage = new Map([['accessToken', 'owner-token']]);
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
} });

const api = loadSource('src/services/voiceOwnerApi.ts');
const originalFetch = globalThis.fetch;
let calls = [];
let reply = () => ({ status: 200, body: { ok: true } });

beforeEach(() => {
  calls = [];
  reply = () => ({ status: 200, body: { ok: true } });
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: new URL(url), init });
    const { status, body } = reply(url, init);
    return { ok: status < 400, status, json: async () => body };
  };
});

after(() => { globalThis.fetch = originalFetch; });

test('voice owner API hits the Pi speaker routes with the user token', async () => {
  await api.getVoiceOwnerStatus('home-1');
  await api.setVoiceOwnerEnabled('home-1', true);
  await api.captureVoiceSample('home-1', 'Đức', 'wake', 3);
  await api.finishEnrollment('home-1', 'Đức');
  await api.removeVoiceOwner('home-1', 'Đức Anh');
  await api.testVoiceOwner('home-1');
  assert.deepEqual(calls.map(({ url, init }) => `${init.method ?? 'GET'} ${url.pathname}`), [
    'GET /api/voice/speaker',
    'PUT /api/voice/speaker/enabled',
    'POST /api/voice/speaker/capture',
    'POST /api/voice/speaker/enroll/finish',
    'DELETE /api/voice/speaker/people/%C4%90%E1%BB%A9c%20Anh',
    'POST /api/voice/speaker/test',
  ]);
  assert.equal(calls[0].url.origin, 'https://voice.test');
  assert.equal(calls[0].url.searchParams.get('homeId'), 'home-1');
  assert.equal(calls[4].url.searchParams.get('homeId'), 'home-1');
  assert.ok(calls.every(({ init }) => init.headers.Authorization === 'Bearer owner-token'));
  assert.deepEqual(JSON.parse(calls[2].init.body), { homeId: 'home-1', name: 'Đức', kind: 'wake', index: 3 });
  assert.deepEqual(JSON.parse(calls[1].init.body), { homeId: 'home-1', enabled: true });
});

test('voice owner API surfaces the server detail message', async () => {
  reply = () => ({ status: 403, body: { detail: 'Chỉ chủ nhà mới được thay đổi giọng chủ nhà' } });
  await assert.rejects(api.setVoiceOwnerEnabled('home-1', false), (err) => {
    assert.equal(err.status, 403);
    assert.match(err.message, /Chỉ chủ nhà/);
    return true;
  });
});

test('voice owner API explains an unreachable Pi', async () => {
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(api.getVoiceOwnerStatus('home-1'), (err) => err.status === 0 && /Pi/.test(err.message));
});

test('enrollment steps resume from the first missing sentence', () => {
  const steps = api.buildEnrollSteps({ enroll: ['a', 'b'], wake: ['Hét ta ơi', 'Hét ta ơi', 'Hét ta ơi'] });
  assert.deepEqual(steps.map((s) => `${s.kind}${s.index}`), ['enroll1', 'enroll2', 'wake1', 'wake2', 'wake3']);
  assert.equal(api.firstPendingStep(steps, { enroll: [1, 2], wake: [1] }), 3);
  assert.equal(api.firstPendingStep(steps, { enroll: [2], wake: [] }), 0);
  assert.equal(api.firstPendingStep(steps, { enroll: [1, 2], wake: [1, 2, 3] }), -1);
});

test('voice access API reads and saves per-voice device permissions', async () => {
  const access = {
    name: 'Việt',
    scope: 'CUSTOM',
    rooms: [{ roomId: 'room-pk', level: 'CONTROL' }],
    devices: [{ deviceId: 'ac-pn', level: 'VIEW' }],
  };
  reply = () => ({ status: 200, body: access });
  assert.deepEqual(await api.getVoiceAccess('home-1', 'Việt'), access);
  await api.saveVoiceAccess('home-1', access);
  assert.deepEqual(calls.map(({ url, init }) => `${init.method ?? 'GET'} ${url.pathname}`), [
    'GET /api/voice/speaker/access',
    'PUT /api/voice/speaker/access',
  ]);
  assert.equal(calls[0].url.searchParams.get('name'), 'Việt');
  assert.equal(calls[0].url.searchParams.get('homeId'), 'home-1');
  assert.deepEqual(JSON.parse(calls[1].init.body), { homeId: 'home-1', ...access });
  assert.ok(calls.every(({ init }) => init.headers.Authorization === 'Bearer owner-token'));
});
