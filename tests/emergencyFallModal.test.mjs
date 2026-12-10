import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { runInThisContext } from 'node:vm';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);

function findElements(node, predicate, acc = []) {
  if (!node || typeof node !== 'object') return acc;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, acc);
    return acc;
  }
  if (predicate(node)) acc.push(node);
  if (node.props?.children) findElements(node.props.children, predicate, acc);
  return acc;
}

function loadFallServiceHarness() {
  const filename = resolve(root, 'src/services/fallDetectionService.ts');
  const source = readFileSync(filename, 'utf8').replaceAll('import.meta.env', 'globalThis.__viteEnv');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: filename,
  });

  const fetchCalls = [];
  let fetchResponder = async () => Response.json({
    state: 'STANDING',
    alert: false,
    incident_type: 'NONE',
    metrics: {},
    safe_zone: 'Phòng khách',
    fps: 30,
  });
  const fakeFetch = (url, config) => {
    fetchCalls.push({ url, config });
    return fetchResponder(url, config);
  };

  const mod = { exports: {} };
  const customRequire = (id) => {
    if (id === './apiClient') return { API_BASE_URL: 'https://api.test/api/v1', apiClient: { get: async () => ({ data: [] }), post: async () => ({}) } };
    if (id === './session') return { notifySessionExpired() {} };
    return require(id);
  };

  runInThisContext(`(function(require, module, exports, fetch) { ${outputText}\n})`, { filename })(
    customRequire,
    mod,
    mod.exports,
    fakeFetch,
  );

  return {
    exports: mod.exports,
    fetchCalls,
    setFetchResponder: (fn) => {
      fetchResponder = fn;
    },
  };
}

function createEmergencyModalHarness({
  user = { id: 'member-a', platformRole: 'USER' },
  getActiveIncidents = async () => [],
  checkAiStatus,
  dismissIncident,
} = {}) {
  const filename = resolve(root, 'src/components/emergency/EmergencyFallModal.tsx');
  const source = readFileSync(filename, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: filename,
  });

  const states = [];
  const refs = [];
  const intervals = [];
  let receiveFallEvent;
  let stateCursor = 0;
  let refCursor = 0;
  let renderedEffects = [];

  const FakeIcon = (props) => React.createElement('svg', props);

  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');

  const windowListeners = new Map();
  let nextIntervalId = 1;
  const audioNode = { connect() {}, disconnect() {} };
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      AudioContext: class {
        state = 'running';
        createOscillator() {
          return { ...audioNode, start() {}, stop() {}, frequency: { setValueAtTime() {} } };
        }
        createGain() {
          return { ...audioNode, gain: { setValueAtTime() {} } };
        }
      },
      addEventListener: (evt, fn) => {
        windowListeners.set(evt, fn);
      },
      removeEventListener: (evt) => {
        windowListeners.delete(evt);
      },
      setInterval: (fn, ms) => {
        const id = nextIntervalId++;
        intervals.push({ id, fn, ms });
        return id;
      },
      clearInterval: () => {},
      open: () => {},
    },
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { hidden: false },
  });

  const customRequire = (id) => {
    if (id === 'react') {
      return {
        ...React,
        default: React,
        useState: (initial) => {
          const idx = stateCursor++;
          if (!(idx in states)) {
            states[idx] = typeof initial === 'function' ? initial() : initial;
          }
          const setter = (next) => {
            states[idx] = typeof next === 'function' ? next(states[idx]) : next;
          };
          return [states[idx], setter];
        },
        useRef: (initial) => {
          const idx = refCursor++;
          if (!(idx in refs)) {
            refs[idx] = { current: initial };
          }
          return refs[idx];
        },
        useCallback: (fn) => fn,
        useEffect: (fn) => {
          renderedEffects.push(fn);
        },
      };
    }
    if (id === 'lucide-react') {
      return new Proxy({}, { get: () => FakeIcon });
    }
    if (id === '../../services/fallDetectionService') {
      return {
        fallDetectionService: {
          getActiveIncidents,
          checkAiStatus: checkAiStatus ?? (async () => null),
          dismissIncident: dismissIncident ?? (async () => {}),
          acknowledgeIncident: async () => {},
        },
      };
    }
    if (id === './FallCameraImage') {
      return { FallCameraImage: ({ homeId }) => React.createElement('img', { 'data-camera-home': homeId, alt: '' }) };
    }
    if (id === '@stomp/stompjs') {
      return {
        Client: class FakeClient {
          constructor(config) {
            this.config = config;
          }
          activate() {
            assert.equal(this.config.connectHeaders.Authorization, 'Bearer test-token');
            this.config.onConnect();
          }
          subscribe(destination, onMessage) {
            assert.equal(destination, '/user/topic/fall');
            receiveFallEvent = (event) => onMessage({ body: JSON.stringify(event) });
          }
          async deactivate() {}
        },
      };
    }
    if (id === '../../services/apiClient') {
      return { getRealtimeWebSocketUrl: () => 'wss://api.test/ws' };
    }
    if (id === '../../store/hooks') {
      return { useAppSelector: (sel) => sel() };
    }
    if (id === '../../store/selectors') {
      return { selectAccessToken: () => user ? 'test-token' : null, selectCurrentUser: () => user };
    }
    throw new Error(`Unexpected require from EmergencyFallModal.tsx: ${id}`);
  };

  const mod = { exports: {} };
  runInThisContext(`(function(require, module, exports) { ${outputText}\n})`, { filename })(
    customRequire,
    mod,
    mod.exports
  );

  const renderTree = () => {
    stateCursor = 0;
    refCursor = 0;
    renderedEffects = [];
    const session = mod.exports.EmergencyFallModal({});
    const tree = session ? session.type(session.props) : null;
    for (const ef of renderedEffects) {
      ef();
    }
    return tree;
  };

  const renderHtml = () => {
    stateCursor = 0;
    refCursor = 0;
    return renderToStaticMarkup(React.createElement(mod.exports.EmergencyFallModal));
  };

  const restoreGlobals = () => {
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow);
    else delete globalThis.window;
    if (prevDocument) Object.defineProperty(globalThis, 'document', prevDocument);
    else delete globalThis.document;
  };

  return {
    renderTree, renderHtml, intervals, restoreGlobals,
    get receiveFallEvent() { return receiveFallEvent; },
  };
}

test('EmergencyFallModal leaves admin and signed-out sessions unsubscribed even during a shared camera alert', () => {
  for (const user of [{ id: 'admin', platformRole: 'ADMIN' }, null]) {
    const harness = createEmergencyModalHarness({
      user,
      checkAiStatus: async () => ({ alert: true, state: 'CONFIRMED_FALL' }),
    });
    try {
      assert.equal(harness.renderTree(), null);
      assert.equal(harness.intervals.length, 0);
      assert.equal(harness.receiveFallEvent, undefined);
    } finally {
      harness.restoreGlobals();
    }
  }
});

test('EmergencyFallModal restores a pending incident from the authenticated API on connect', async () => {
  const harness = createEmergencyModalHarness({
    getActiveIncidents: async () => [{ id: 'pending', state: 'SUSPECTED_COUNTDOWN' }],
  });
  try {
    assert.equal(harness.renderTree(), null);
    await Promise.resolve();
    assert.match(harness.renderHtml(), /data-testid="sos-floating-bubble"/);
  } finally {
    harness.restoreGlobals();
  }
});

test('EmergencyFallModal opens the SOS bubble only for an authorized backend incident', async () => {
  const dismissed = [];
  let edgeRequests = 0;

  const harness = createEmergencyModalHarness({
    checkAiStatus: async () => {
      edgeRequests += 1;
      return { alert: true, state: 'CONFIRMED_FALL' };
    },
    dismissIncident: async (id) => dismissed.push(id),
  });

  try {
    // 1. No active incident -> null
    let tree = harness.renderTree();
    assert.equal(tree, null);
    assert.equal(harness.renderHtml(), '');

    for (const interval of harness.intervals) await interval.fn();
    assert.equal(edgeRequests, 0);

    harness.receiveFallEvent({
      id: 'incident-a',
      homeId: 'home-a',
      state: 'SUSPECTED_COUNTDOWN',
      incidentType: 'ACCIDENTAL_FALL',
      countdownRemainingSec: 30,
      roomName: 'Phòng khách',
      confidenceScore: 0.96,
      metrics: { spine_angle: 14, accel_g: 3.1, jerk_g_per_sec: 15, ptt_sec: 0.5 },
    });
    tree = harness.renderTree();
    assert.ok(tree);
    let html = harness.renderHtml();

    assert.equal(findElements(tree, (el) => el.props?.['data-testid'] === 'sos-screen-edge').length, 1);
    const bubbles = findElements(tree, (el) => el.props?.['data-testid'] === 'sos-floating-bubble');
    assert.equal(bubbles.length, 1);
    assert.equal(findElements(tree, (el) => el.props?.role === 'dialog').length, 0);
    assert.equal(findElements(tree, (el) => el.props?.role === 'heading').length, 0);
    assert.doesNotMatch(html, /role="dialog"|LIVE YOLOv8-POSE HUD|https:\/\/voice\.hesta\.homes\/camera\/video_feed/);
    assert.match(html, />30s</);
    harness.intervals.find((interval) => interval.ms === 1000).fn();
    assert.match(harness.renderHtml(), />29s</);

    // 4. Click SOS bubble -> full Emergency SOS modal opens with preserved fall metrics and bubble hides, border remains
    bubbles[0].props.onClick();
    tree = harness.renderTree();
    html = harness.renderHtml();
    assert.equal(findElements(tree, (el) => el.props?.['data-testid'] === 'sos-screen-edge').length, 1);
    assert.equal(findElements(tree, (el) => el.props?.['data-testid'] === 'sos-floating-bubble').length, 0);
    assert.equal(findElements(tree, (el) => el.props?.role === 'dialog').length, 1);
    assert.match(html, /role="dialog"[^>]*>.*>CẢNH BÁO TÉ NGÃ KHẨN CẤP \(EMERGENCY SOS\)</);
    assert.match(html, /14\.0°/);
    assert.match(html, /data-camera-home="home-a"/);
    assert.doesNotMatch(html, /GỌI CỨU HỘ 115|tel:115/);
    assert.match(html, /Tôi đang kiểm tra/);

    // 5. Click collapse button -> collapses back to SOS bubble + red border
    const collapseBtn = findElements(tree, (el) => el.props?.['data-testid'] === 'sos-collapse-btn')[0];
    assert.ok(collapseBtn);
    collapseBtn.props.onClick();
    tree = harness.renderTree();
    assert.equal(findElements(tree, (el) => el.props?.role === 'dialog').length, 0);
    assert.equal(findElements(tree, (el) => el.props?.['data-testid'] === 'sos-floating-bubble').length, 1);
    assert.equal(findElements(tree, (el) => el.props?.['data-testid'] === 'sos-screen-edge').length, 1);

    // 6. Re-open and dismiss -> clears everything back to null
    findElements(tree, (el) => el.props?.['data-testid'] === 'sos-floating-bubble')[0].props.onClick();
    tree = harness.renderTree();
    const dismissBtn = findElements(
      tree,
      (el) =>
        el.type === 'button' &&
        typeof el.props?.onClick === 'function' &&
        JSON.stringify(el.props.children).includes('TÔI ỔN / BÁO ĐỘNG GIẢ')
    )[0];
    assert.ok(dismissBtn);
    await dismissBtn.props.onClick();
    assert.deepEqual(dismissed, ['incident-a']);

    tree = harness.renderTree();
    assert.equal(tree, null);
    assert.equal(harness.renderHtml(), '');
  } finally {
    harness.restoreGlobals();
  }
});

test('fallDetectionService authorizes each home and only shares status within the same home and session', async () => {
  const prevEnv = globalThis.__viteEnv;
  globalThis.__viteEnv = { DEV: false, VITE_AI_CAMERA_URL: 'https://voice.hesta.homes/camera' };
  const harness = loadFallServiceHarness();
  try {
    const { fallDetectionService, resetAiStatusCache, openFallCameraStream } = harness.exports;
    resetAiStatusCache();

    // Concurrent calls should share a single in-flight GET request
    let resolveReq;
    harness.setFetchResponder(
      () =>
        new Promise((resolve) => {
          resolveReq = resolve;
        })
    );
    const p1 = fallDetectionService.checkAiStatus('home-a', 'token-a');
    const p2 = fallDetectionService.checkAiStatus('home-a', 'token-a');
    assert.equal(harness.fetchCalls.length, 1);
    assert.equal(harness.fetchCalls[0].url, 'https://api.test/api/v1/homes/home-a/fall-camera/api/status');
    assert.equal(harness.fetchCalls[0].config.headers.Authorization, 'Bearer token-a');
    resolveReq(Response.json({ state: 'STANDING', alert: false, incident_type: 'NONE', metrics: {}, safe_zone: 'A', fps: 30 }));
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.deepEqual(r1, r2);

    // Subsequent call within 1500ms TTL hits memory cache
    const r3 = await fallDetectionService.checkAiStatus('home-a', 'token-a');
    assert.equal(harness.fetchCalls.length, 1);
    assert.deepEqual(r3, r1);

    harness.setFetchResponder(async () => new Response(null, { status: 403 }));
    assert.equal(await fallDetectionService.checkAiStatus('home-b', 'token-a'), null);
    assert.equal(await fallDetectionService.checkAiStatus('home-a', 'token-b'), null);
    assert.equal(harness.fetchCalls.length, 3);
    assert.match(harness.fetchCalls[1].url, /\/homes\/home-b\/fall-camera\/api\/status$/);
    assert.equal(harness.fetchCalls[2].config.headers.Authorization, 'Bearer token-b');

    const signal = new AbortController().signal;
    await openFallCameraStream('home-b', 'token-b', signal);
    assert.equal(harness.fetchCalls[3].url, 'https://api.test/api/v1/homes/home-b/fall-camera/video_feed');
    assert.equal(harness.fetchCalls[3].config.headers.Authorization, 'Bearer token-b');
    assert.equal(harness.fetchCalls[3].config.signal, signal);
  } finally {
    globalThis.__viteEnv = prevEnv;
  }
});

test('development camera override only connects directly to loopback and sends no JWT', async () => {
  const prevEnv = globalThis.__viteEnv;
  try {
    globalThis.__viteEnv = { DEV: true, VITE_AI_CAMERA_URL: 'http://localhost:5000' };
    const local = loadFallServiceHarness();
    await local.exports.fallDetectionService.checkAiStatus('home-a', 'token-a');
    assert.equal(local.exports.localFallCameraStreamUrl, 'http://localhost:5000/video_feed');
    assert.equal(local.fetchCalls[0].url, 'http://localhost:5000/api/status');
    assert.equal(local.fetchCalls[0].config.headers, undefined);

    globalThis.__viteEnv = { DEV: true, VITE_AI_CAMERA_URL: 'https://voice.hesta.homes/camera' };
    const remote = loadFallServiceHarness();
    await remote.exports.fallDetectionService.checkAiStatus('home-a', 'token-a');
    assert.equal(remote.exports.localFallCameraStreamUrl, null);
    assert.equal(remote.fetchCalls[0].url, 'https://api.test/api/v1/homes/home-a/fall-camera/api/status');
  } finally {
    globalThis.__viteEnv = prevEnv;
  }
});

test('MJPEG reader handles split and coalesced frames and rejects oversized frame lengths', async () => {
  const filename = resolve(root, 'src/services/mjpegStream.ts');
  const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInThisContext(`(function(exports) { ${outputText}\n})`, { filename })(exports);
  const encoder = new TextEncoder();
  const body = (chunks) => new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  const frames = [];
  const part = '--frame\r\nContent-Type: image/jpeg\r\nContent-Length: 3\r\n\r\n';
  await exports.readMjpegFrames(body([part.slice(0, -1), '\na', `bc\r\n${part}def\r\n`]),
    (frame) => frames.push(new TextDecoder().decode(frame)));
  assert.deepEqual(frames, ['abc', 'def']);
  await assert.rejects(exports.readMjpegFrames(body([part.replace(': 3', ': 2097153')]), () => {}), /frame length/);
});
