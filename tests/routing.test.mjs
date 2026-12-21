// Run with: node --test tests/routing.test.mjs
// Uses the installed TypeScript compiler in memory; no extra test dependency.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { runInThisContext } from 'node:vm';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { Provider } from 'react-redux';
import * as router from 'react-router';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const modules = new Map();
let redirects = [];
globalThis.__viteEnv = { VITE_API_BASE_URL: 'http://backend.test/api/v1' };

// Capture redirect destinations during server rendering, where navigation
// effects do not run. Routes, matching, outlets, and location hooks are real.
const routerForTests = {
  ...router,
  Navigate: (props) => { redirects.push(props); return null; },
};
const toastForServerRender = { __esModule: true, default: Object.assign(() => '', { custom: () => '', dismiss() { } }), Toaster: () => null };

function loadSource(path) {
  const filename = resolve(root, path);
  if (modules.has(filename)) return modules.get(filename).exports;
  const module = { exports: {} };
  modules.set(filename, module);
  const source = readFileSync(filename, 'utf8').replaceAll('import.meta.env', 'globalThis.__viteEnv');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    fileName: filename,
  });
  const executableSource = outputText.replaceAll('import.meta.env', '{}');
  const sourceRequire = (name) => {
    if (name.endsWith('.css')) return {};
    if (name === 'react-router') return routerForTests;
    if (name === 'react-hot-toast') return toastForServerRender;
    if (!name.startsWith('.')) return require(name);
    const base = resolve(dirname(filename), name);
    const dependencyPath = existsSync(base) ? base : ['.ts', '.tsx'].map((extension) => base + extension).find(existsSync);
    assert.ok(dependencyPath, `Cannot resolve ${name} from ${path}`);
    return loadSource(dependencyPath);
  };
  runInThisContext(`(function(require, module, exports) { ${executableSource}\n})`, { filename })(sourceRequire, module, module.exports);
  return module.exports;
}

const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const storage = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true, value: {
    getItem: (key) => storage.get(key) ?? null,
    removeItem: (key) => storage.delete(key),
  }
});
Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
after(() => {
  if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
  else delete globalThis.localStorage;
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
  else delete globalThis.window;
});

const { AppRoutes } = loadSource('src/routes/AppRoutes.tsx');
const { createAppStore } = loadSource('src/store/store.ts');
const navigation = loadSource('src/routes/navigation.ts');
const session = loadSource('src/services/session.ts');
const user = {
  id: 'test-user', fullName: 'Routing Test', email: 'routing@example.test',
  platformRole: 'USER', provider: 'LOCAL', status: 'ACTIVE', createdAt: ''
};
const admin = { ...user, platformRole: 'ADMIN' };
const search = '?token=a%2Bb%26c&inviteToken=a%2Bb%26c&source=one&source=two';

function renderRoute(path, storedUser = null, state, routeSearch = search) {
  storage.clear();
  if (storedUser) {
    storage.set('userInfo', JSON.stringify(storedUser));
    storage.set('accessToken', 'test-access-token');
  }
  redirects = [];
  const appStore = createAppStore();
  const testRouter = router.createMemoryRouter([{ path: '*', element: React.createElement(AppRoutes) }], {
    initialEntries: [{ pathname: path, search: routeSearch, hash: '#flow', state }],
  });
  return renderToString(React.createElement(Provider, { store: appStore },
    React.createElement(router.RouterProvider, { router: testRouter })));
}

test('public pages render directly, even with an existing ADMIN session', () => {
  for (const [path, content] of [
    ['/login', 'Chào mừng trở lại'],
    ['/register', 'Đăng ký tài khoản hệ thống local-first'],
    ['/forgot-password', 'Nhập email để nhận mã khôi phục'],
  ]) {
    assert.ok(renderRoute(path, admin).includes(content));
    assert.equal(redirects.length, 0);
  }
});

test('session restoration happens before protected routes render', () => {
  const homeHtml = renderRoute('/home', user);
  assert.ok(homeHtml.includes('Routing Test'));
  assert.ok(homeHtml.includes('Digital Twin'));
  assert.equal(redirects.length, 0);
  assert.ok(renderRoute('/admin', admin).includes('HESTA Admin Center'));
  assert.equal(redirects.length, 0);
  // ADMIN users are redirected to /admin (system admin only, not a homeowner).
  renderRoute('/home', admin);
  assert.equal(redirects[0]?.to, '/admin');
  assert.equal(redirects[0]?.replace, true);
});

test('dashboard only offers fullscreen for a camera plan and shows a connection status before the first frame', () => {
  const cache = loadSource('src/services/queryCache.ts');
  const { myHomesKey } = loadSource('src/services/homeApi.ts');
  const { homeDevicesKey } = loadSource('src/services/deviceApi.ts');
  const home = { homeId: 'home-1', homeName: 'Nhà A', role: 'OWNER' };
  try {
    cache.setCacheValue(myHomesKey(), [{ ...home, hasCamera: false }]);
    assert.doesNotMatch(renderRoute('/home', user), /camera-card|Xem camera toàn màn hình/);

    cache.setCacheValue(myHomesKey(), [{ ...home, hasCamera: true }]);
    cache.setCacheValue(homeDevicesKey(home.homeId), [{
      id: 'fan', homeId: home.homeId, name: 'Quạt', deviceType: 'FAN',
      status: 'ONLINE', currentState: { power: 'ON', watts: 0 },
    }]);
    const html = renderRoute('/home', user);
    const button = html.match(/<button[^>]*aria-label="Xem camera toàn màn hình"[^>]*>/)?.[0];
    assert.ok(button);
    assert.doesNotMatch(button, /disabled/);
    assert.match(html, /Đang kết nối camera…/);
    assert.doesNotMatch(html, /camera_living_room\.jpg|Ảnh minh họa|TRỰC TIẾP/);
    assert.match(html, /title="Tải tức thời của các thiết bị đang hoạt động\./);
    assert.match(html, />0 W</);
  } finally {
    cache.clearAllCache();
  }
});

test('home navigation keeps all menu entries and the same order on feature pages', () => {
  const labels = ['Tổng quan', 'Thiết bị', 'Digital Twin', 'Tiêu thụ điện', 'Kịch bản', 'Tự động hóa', 'Thành viên'];
  for (const path of ['/home', '/home/home-1/devices', '/home/home-1/energy', '/homes/home-1/scenes', '/homes/home-1/automation-rules', '/homes/home-1/recommendations', '/homes/home-1/members']) {
    const html = renderRoute(path, user);
    assert.equal((html.match(/<nav aria-label="Điều hướng chính"/g) ?? []).length, 1, `Expected one sidebar on ${path}`);
    const navigation = html.match(/<nav aria-label="Điều hướng chính"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
    assert.ok(navigation, `Main navigation missing on ${path}`);
    let previousIndex = -1;
    for (const label of labels) {
      const index = navigation.indexOf(label);
      assert.ok(index > previousIndex, `${label} missing or out of order on ${path}`);
      previousIndex = index;
    }
    // Admin is redirected to /admin from all home feature pages
    renderRoute(path, admin);
    assert.equal(redirects[0]?.to, '/admin');
  }
});

test('account avatar is an interactive disclosure on each user header', () => {
  for (const path of ['/home', '/home/home-1/devices', '/home/home-1/energy',
    '/homes/home-1/members', '/homes/home-1/security', '/homes/home-1/maintenance', '/contracts']) {
    const html = renderRoute(path, user);
    assert.match(html, /<button[^>]*aria-label="Tài khoản cá nhân"[^>]*aria-expanded="false"/, path);
  }
});

test('profile and home avatar buttons share the user photo or the first initial', () => {
  const avatarUrl = 'https://images.example.test/routing-user.jpg';
  const sharedButtons = ['Tài khoản cá nhân', 'Hồ sơ tài khoản'];
  for (const path of ['/profile', '/home']) {
    const withPhoto = renderRoute(path, { ...user, avatarUrl });
    const withoutPhoto = renderRoute(path, user);
    const labels = path === '/profile' ? ['Thay đổi ảnh đại diện', ...sharedButtons] : sharedButtons;
    for (const label of labels) {
      const button = new RegExp(`<button[^>]*aria-label="${label}"[^>]*>.*?</button>`, 's');
      const photo = withPhoto.match(button)?.[0] ?? '';
      const fallback = withoutPhoto.match(button)?.[0] ?? '';
      assert.equal(photo.match(/<img[^>]*\ssrc="([^"]+)"/)?.[1], avatarUrl, `${path} ${label}`);
      assert.doesNotMatch(fallback, /<img\b/, `${path} ${label}`);
      assert.match(fallback, />R</, `${path} ${label}`);
    }
  }
});

test('Members page renders a single header and a single mic/bell/avatar cluster', () => {
  const html = renderRoute('/homes/home-1/members', user);
  const headers = html.match(/<header class="[^"]*topbar[^"]*"/g) || [];
  assert.equal(headers.length, 1, 'Expected exactly one topbar on Members page');

  const topActions = html.match(/class="[^"]*top-actions[^"]*"/g) || [];
  assert.equal(topActions.length, 1, 'Expected exactly one top-actions cluster on Members page');

  assert.equal(html.includes('Quay lại Màn hình tổng quan'), false, 'Should not render back-to-dashboard bar');
  assert.equal(html.includes('Chào buổi'), false, 'Should not render dashboard greeting header');
});

test('login exposes an accessible password visibility control', () => {
  const html = renderRoute('/login');
  assert.match(html, /type="password"/);
  assert.match(html, /aria-label="Hiện mật khẩu"/);
  assert.match(html, /aria-pressed="false"/);
});

test('protected routes preserve the URL context and return destination', () => {
  for (const path of ['/home', '/admin', '/home/home-1/digital-twin']) {
    renderRoute(path);
    assert.deepEqual(redirects[0].to, { pathname: '/login', search, hash: '#flow' });
    assert.equal(redirects[0].state.returnTo, path);
    assert.equal(redirects[0].replace, true);
  }
  renderRoute('/admin', user);
  assert.deepEqual(redirects[0].to, { pathname: '/home', search, hash: '#flow' });
});

test('Scene editor supports direct entry and remains protected by the session guard', () => {
  const path = '/homes/home-1/scenes/scene-1';
  assert.ok(renderRoute(path, user).includes('Đang tải kịch bản'));
  assert.equal(redirects.length, 0);
  renderRoute(path);
  assert.deepEqual(redirects[0].to, { pathname: '/login', search, hash: '#flow' });
  assert.equal(redirects[0].state.returnTo, path);
});

test('scene and automation routes support direct entry and preserve login return paths', () => {
  const homeId = '11111111-1111-4111-8111-111111111111';
  assert.ok(renderRoute(`/homes/${homeId}/scenes`, user, undefined, '').includes('Kịch bản'));
  assert.ok(renderRoute(`/homes/${homeId}/automation-rules`, user, undefined, '').includes('Quy tắc tự động'));
  renderRoute(`/homes/${homeId}/scenes`, null, undefined, '');
  assert.equal(redirects[0].state.returnTo, `/homes/${homeId}/scenes`);
  assert.equal(navigation.loginDestination(user, '', redirects[0].state), `/homes/${homeId}/scenes`);
});

test('join renders the correct public or authenticated invitation view', () => {
  assert.ok(renderRoute('/join').includes('Bạn đã có tài khoản trên HESTA chưa?'));
  assert.ok(renderRoute('/join', user).includes('Xác nhận tham gia'));
  assert.equal(redirects.length, 0);
});

test('a join URL without an invitation redirects guests and shows the existing error for users', () => {
  renderRoute('/join', null, undefined, '');
  assert.equal(redirects[0].to.pathname, '/login');
  assert.ok(renderRoute('/join', user, undefined, '').includes('Đường dẫn không hợp lệ hoặc đã thiếu mã token.'));
  assert.equal(redirects.length, 0);
});

test('password reset supports restored history state and a safe direct-entry fallback', () => {
  assert.ok(renderRoute('/reset-password', null, { resetEmail: 'routing@example.test' }).includes('routing@example.test'));
  assert.equal(redirects.length, 0);
  renderRoute('/reset-password');
  assert.deepEqual(redirects[0].to, { pathname: '/forgot-password', search, hash: '#flow' });
});

test('root path redirects according to the restored platform role', () => {
  for (const [account, destination] of [[null, '/login'], [user, '/home'], [admin, '/admin']]) {
    renderRoute('/', account);
    assert.deepEqual(redirects[0].to, { pathname: destination, search, hash: '#flow' });
  }
});

test('unknown paths render the 404 page with a role-aware home link', () => {
  for (const [account, destination] of [[null, '/login'], [user, '/home'], [admin, '/admin']]) {
    const html = renderRoute('/khong-ton-tai', account);
    assert.equal(redirects.length, 0);
    assert.ok(html.includes('Không tìm thấy trang'));
    assert.ok(html.includes(`href="${destination}"`));
  }
});

test('invitation aliases preserve encoded tokens and repeated unrelated query keys', () => {
  const original = '?token=a%2Bb%26c&source=one&source=two';
  const result = new URLSearchParams(navigation.invitationSearch(original, 'inviteToken'));
  assert.equal(result.get('token'), 'a+b&c');
  assert.equal(result.get('inviteToken'), 'a+b&c');
  assert.deepEqual(result.getAll('source'), ['one', 'two']);
  assert.equal(navigation.invitationSearch(search, 'token'), search);
  assert.equal(new URLSearchParams(navigation.invitationSearch('?inviteToken=a%2Bb', 'token')).get('token'), 'a+b');
});

test('post-login destinations respect invitations, completed registration, roles, and safe return paths', () => {
  // Admin always goes to /admin
  assert.equal(navigation.loginDestination(admin, search, { returnTo: '/admin' }), '/admin');
  assert.equal(navigation.loginDestination(admin, '', { returnTo: '/home' }), '/admin');
  assert.equal(navigation.loginDestination(admin, '', {}), '/admin');
  // User respects safe return paths and invitations
  assert.equal(navigation.loginDestination(user, search, { returnTo: '/admin' }), '/join');
  assert.equal(navigation.loginDestination(user, search, { handledInviteToken: 'a+b&c', returnTo: '/join' }), '/home');
  assert.equal(navigation.loginDestination(user, '', { returnTo: '/admin' }), '/home');
  assert.equal(navigation.readNavigationState({ returnTo: '//untrusted.example' }).returnTo, undefined);
});

test('invalid stored sessions are signed out and cleanup preserves unrelated storage', () => {
  storage.clear();
  storage.set('userInfo', '{broken');
  storage.set('accessToken', 'test-token');
  storage.set('refreshToken', 'test-refresh');
  storage.set('unrelated-preference', 'keep');
  assert.equal(session.readStoredUser(), null);
  session.clearSession();
  assert.deepEqual([...storage.entries()], [['unrelated-preference', 'keep']]);
  storage.set('userInfo', JSON.stringify(user));
  assert.equal(session.readStoredUser(), null);
});

test('service expiry notifications reach one centralized subscriber and unsubscribe cleanly', () => {
  let notifications = 0;
  const unsubscribe = session.subscribeSessionExpired(() => { notifications += 1; });
  session.notifySessionExpired();
  unsubscribe();
  session.notifySessionExpired();
  assert.equal(notifications, 1);
});

test('existing home API 401 paths report expiry without independent storage cleanup', async () => {
  const homeApi = loadSource('src/services/homeApi.ts');
  const { apiClient } = loadSource('src/services/apiClient.ts');
  const originalAdapter = apiClient.defaults.adapter;
  const requests = [];
  let notifications = 0;
  storage.set('accessToken', 'test-access-token');
  storage.set('unrelated-preference', 'keep');
  apiClient.defaults.adapter = async (config) => {
    requests.push(config);
    const error = new Error('Request failed with status code 401');
    error.config = config;
    error.response = { status: 401, data: {}, headers: {}, config };
    throw error;
  };
  const unsubscribe = session.subscribeSessionExpired(() => { notifications += 1; });
  try {
    for (const request of [
      () => homeApi.getMyHomes(),
      () => homeApi.getHomeMembers('test-home'),
      () => homeApi.generateInvitation('test-home'),
      () => homeApi.joinHome('a+b&c'),
    ]) {
      await assert.rejects(request, /Phiên đăng nhập đã hết hạn/);
    }
    assert.equal(notifications, 4);
    assert.deepEqual(requests.map(({ method }) => method.toUpperCase()), ['GET', 'GET', 'POST', 'POST']);
    assert.equal(new URL(requests[3].url, 'http://backend.test').searchParams.get('codeOrToken'), 'a+b&c');
    assert.ok(requests.every(({ headers }) => headers.get('Authorization') === 'Bearer test-access-token'));
    assert.equal(storage.get('accessToken'), 'test-access-token');
    assert.equal(storage.get('unrelated-preference'), 'keep');
  } finally {
    apiClient.defaults.adapter = originalAdapter;
    unsubscribe();
  }
});
