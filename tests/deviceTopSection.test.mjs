import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// 1. Transpile deviceHelpers & devicePageHelpers
const deviceHelpersSource = readFileSync(
  new URL('../src/components/device/deviceHelpers.ts', import.meta.url),
  'utf8'
);
const { outputText: deviceHelpersJs } = ts.transpileModule(deviceHelpersSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const deviceHelpersModule = { exports: {} };
new Function('module', 'exports', deviceHelpersJs)(deviceHelpersModule, deviceHelpersModule.exports);

const helpersSource = readFileSync(
  new URL('../src/components/device/devicePageHelpers.ts', import.meta.url),
  'utf8'
);
const { outputText: helpersJs } = ts.transpileModule(helpersSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const helpersModule = { exports: {} };
const helpersRequire = (id) => {
  if (id === './deviceHelpers') return deviceHelpersModule.exports;
  throw new Error(`Unexpected require from devicePageHelpers.ts: ${id}`);
};
new Function('module', 'exports', 'require', helpersJs)(helpersModule, helpersModule.exports, helpersRequire);
const {
  calculateActivePowerWatts,
  formatWattage,
  mapDeviceToUI,
  getDeviceRatedWattage,
  SORT_OPTIONS,
  DEVICE_TYPE_FILTER_OPTIONS,
} = helpersModule.exports;

// 2. Transpile DevicesOverviewStrip
const stripSource = readFileSync(
  new URL('../src/components/device/DevicesOverviewStrip.tsx', import.meta.url),
  'utf8'
);
const { outputText: stripJs } = ts.transpileModule(stripSource, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.React,
    target: ts.ScriptTarget.ES2022,
  },
});
const stripModule = { exports: {} };
const stripRequire = (id) => {
  if (id === 'react') return React;
  if (id === 'lucide-react') {
    const FakeIcon = (props) => React.createElement('svg', props);
    return {
      Wifi: FakeIcon,
      Power: FakeIcon,
      Zap: FakeIcon,
      ArrowUpRight: FakeIcon,
      ChevronRight: FakeIcon,
    };
  }
  if (id === './devicePageHelpers') {
    return helpersModule.exports;
  }
  throw new Error(`Unexpected require: ${id}`);
};
new Function('module', 'exports', 'require', stripJs)(
  stripModule,
  stripModule.exports,
  stripRequire
);
const DevicesOverviewStrip = stripModule.exports.DevicesOverviewStrip;

// 3. Transpile DeviceFilterDropdown
const dropdownSource = readFileSync(
  new URL('../src/components/device/DeviceFilterDropdown.tsx', import.meta.url),
  'utf8'
);
const { outputText: dropdownJs } = ts.transpileModule(dropdownSource, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.React,
    target: ts.ScriptTarget.ES2022,
  },
});
const dropdownModule = { exports: {} };
const dropdownRequire = (id) => {
  if (id === 'react') return React;
  if (id === 'lucide-react') {
    const FakeIcon = (props) => React.createElement('svg', props);
    return {
      ChevronDown: FakeIcon,
      Check: FakeIcon,
      X: FakeIcon,
      Filter: FakeIcon,
    };
  }
  throw new Error(`Unexpected require: ${id}`);
};
new Function('module', 'exports', 'require', dropdownJs)(
  dropdownModule,
  dropdownModule.exports,
  dropdownRequire
);
const { DeviceFilterDropdown, DeviceMobileFilterModal } = dropdownModule.exports;

test('Filter & Sort options contain all required values', () => {
  assert.deepEqual(DEVICE_TYPE_FILTER_OPTIONS, [
    'Tất cả',
    'Đèn',
    'Điều hòa',
    'Quạt',
    'TV',
    'Cảm biến',
    'Cổng',
    'Công tắc',
    'Camera',
  ]);

  assert.deepEqual(SORT_OPTIONS, [
    'Nhóm theo phòng',
    'Nhóm theo loại',
    'Tên A–Z',
    'Trạng thái (đang bật trước)',
    'Gần đây nhất',
  ]);
});

test('formatWattage formats watts and kilowatts with tabular formatting', () => {
  assert.equal(formatWattage(0), '0 W');
  assert.equal(formatWattage(85), '85 W');
  assert.equal(formatWattage(1200), '1.2 kW');
  assert.equal(formatWattage(10500), '10.5 kW');
});

test('DevicesOverviewStrip renders loaded values and captions correctly', () => {
  const html = renderToStaticMarkup(
    React.createElement(DevicesOverviewStrip, {
      onlineCount: 8,
      totalCount: 13,
      offlineCount: 5,
      activeCount: 2,
      estimatedWattage: 450,
      todayKwh: 3.5,
      todayCostVnd: 7500,
      onNavigateToEnergy: () => {},
    })
  );

  // Online count & total
  assert.match(html, />8<\/span>/);
  assert.match(html, /\/13/);
  // Offline caption
  assert.match(html, /5 ngoại tuyến/);
  // Active count & caption
  assert.match(html, />2<\/div>/);
  assert.match(html, /2 thiết bị đang mở/);
  // Wattage & caption
  assert.match(html, /450 W/);
  assert.match(html, /Công suất phụ tải/);
  assert.match(html, /title="Tải tức thời của các thiết bị đang hoạt động\./);
  // Today kWh, VND, and Chi tiết link
  assert.match(html, /3,5/);
  assert.match(html, /kWh/);
  assert.match(html, /Chi tiết/);
});

test('DevicesOverviewStrip avoids device status claims for an empty home', () => {
  const html = renderToStaticMarkup(
    React.createElement(DevicesOverviewStrip, { onlineCount: 0, totalCount: 0, offlineCount: 0, activeCount: 0 })
  );
  assert.match(html, /Chưa có thiết bị/);
  assert.doesNotMatch(html, /Tất cả trực tuyến|Tất cả đang tắt/);
});

test('DevicesOverviewStrip renders zero/inactive captions accurately', () => {
  const html = renderToStaticMarkup(
    React.createElement(DevicesOverviewStrip, {
      onlineCount: 10,
      totalCount: 10,
      offlineCount: 0,
      activeCount: 0,
      estimatedWattage: 0,
      todayKwh: 0,
      todayCostVnd: 0,
    })
  );

  assert.match(html, /Tất cả trực tuyến/);
  assert.match(html, /Tất cả đang tắt/);
  assert.match(html, /0 W/);
  assert.match(html, /0,0/);
});

test('DevicesOverviewStrip displays "—" fallback when metrics are missing or null', () => {
  const html = renderToStaticMarkup(
    React.createElement(DevicesOverviewStrip, {
      onlineCount: undefined,
      totalCount: null,
      offlineCount: null,
      activeCount: null,
      estimatedWattage: null,
      todayKwh: null,
      todayCostVnd: null,
    })
  );

  // Must render "—" for all 4 cells without hiding any cell
  const dashOccurrences = (html.match(/—/g) || []).length;
  assert.ok(dashOccurrences >= 4, `Expected at least 4 dashes, found ${dashOccurrences}`);
  // Cell titles still present
  assert.match(html, /Trực tuyến/);
  assert.match(html, /Đang bật/);
  assert.match(html, /Tải tức thời/);
  assert.match(html, /Hôm nay/);
});

test('DevicesOverviewStrip renders pulse skeletons when loading', () => {
  const html = renderToStaticMarkup(
    React.createElement(DevicesOverviewStrip, {
      loading: true,
    })
  );

  assert.match(html, /animate-pulse/);
});

test('DeviceFilterDropdown renders labelPrefix and active value in button', () => {
  const html = renderToStaticMarkup(
    React.createElement(DeviceFilterDropdown, {
      labelPrefix: 'Loại',
      value: 'Đèn',
      options: DEVICE_TYPE_FILTER_OPTIONS,
      onChange: () => {},
    })
  );

  assert.match(html, /Loại:/);
  assert.match(html, /Đèn/);
  assert.match(html, /aria-haspopup="listbox"/);
});

test('DeviceMobileFilterModal renders all options when open', () => {
  const html = renderToStaticMarkup(
    React.createElement(DeviceMobileFilterModal, {
      isOpen: true,
      onClose: () => {},
      typeFilter: 'Tất cả',
      onTypeChange: () => {},
      sort: 'Nhóm theo phòng',
      onSortChange: () => {},
      typeOptions: DEVICE_TYPE_FILTER_OPTIONS,
      sortOptions: SORT_OPTIONS,
    })
  );

  // Must render all type options
  for (const opt of DEVICE_TYPE_FILTER_OPTIONS) {
    assert.ok(html.includes(opt), `Expected html to include type option ${opt}`);
  }
  // Must render all sort options
  for (const opt of SORT_OPTIONS) {
    assert.ok(html.includes(opt), `Expected html to include sort option ${opt}`);
  }
  // Must render apply button
  assert.match(html, /Áp dụng/);
});

test('mapDeviceToUI ignores and purges stale hesta_wattage_* localStorage overrides', () => {
  const prevWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const store = new Map([
    ['hesta_wattage_dev-ac', '750'],
    ['hesta_wattage_dev-light', '999'],
  ]);
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: (k) => store.get(k) ?? null,
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
      },
    },
  });

  try {
    const acMapped = mapDeviceToUI(
      {
        id: 'dev-ac',
        name: 'Điều hòa phòng khách',
        deviceType: 'AIR_CONDITIONER',
        status: 'ONLINE',
        currentState: { power: 'ON', temperature: 24 },
        settings: { wattage: 1800 },
      },
      {},
      {}
    );
    assert.equal(acMapped.raw?.settings?.wattage, 1800);
    assert.equal(store.has('hesta_wattage_dev-ac'), false);

    const lightMapped = mapDeviceToUI(
      {
        id: 'dev-light',
        name: 'Đèn trần',
        deviceType: 'LIGHT',
        status: 'ONLINE',
        currentState: { power: 'ON' },
        settings: {},
      },
      {},
      {}
    );
    assert.equal(lightMapped.raw?.settings?.wattage, undefined);
    assert.equal(store.has('hesta_wattage_dev-light'), false);
  } finally {
    if (prevWindowDesc) {
      Object.defineProperty(globalThis, 'window', prevWindowDesc);
    } else {
      delete globalThis.window;
    }
  }
});

function powerDevice(deviceType, settings = {}, currentState = { power: 'ON' }) {
  return {
    id: `id-${deviceType}`,
    homeId: 'home-a',
    name: deviceType,
    deviceType,
    status: 'ONLINE',
    currentState,
    settings,
  };
}

test('calculateActivePowerWatts totals five lights, a fan and a TV using measurements before ratings', () => {
  const lights = Array.from({ length: 5 }, (_, i) => ({
    ...powerDevice('LIGHT', { wattage: 9 }),
    id: `light-${i}`,
  }));
  const fan = powerDevice('FAN', { wattage: 75 }, { power: true, watts: '60' });
  const tv = powerDevice('TV', { wattage: 120 }, { power: 'ON', powerWatts: 88 });
  assert.equal(calculateActivePowerWatts([...lights, fan, tv]), 193);
});

test('calculateActivePowerWatts skips offline and inactive devices even with a previous measurement', () => {
  const fan = powerDevice('FAN', {}, { power: 'ON', watts: 60 });
  assert.equal(calculateActivePowerWatts([]), 0);
  assert.equal(calculateActivePowerWatts([
    { ...fan, status: 'OFFLINE' },
    powerDevice('TV', {}, { power: 'OFF', watts: 88 }),
    powerDevice('LIGHT', {}, { power: false, watts: 9 }),
    powerDevice('SMART_PLUG', {}, { watts: 500 }),
  ]), 0);
});

test('a realtime power reading supersedes a previous reading under another key', () => {
  const fan = powerDevice('FAN', { wattage: 75 }, { power: 'ON', watts: 60 });
  for (const [metric, value] of [['ACTIVE_POWER', 30], ['POWER', 0]]) {
    const patch = deviceHelpersModule.exports.normalizeSensorReadingPatch(metric, value);
    fan.currentState = { ...fan.currentState, ...patch };
    assert.equal(fan.currentState.power, 'ON');
    assert.equal(calculateActivePowerWatts([fan]), value);
  }
});

test('calculateActivePowerWatts keeps measured zero and falls back for invalid readings', () => {
  const measured = watts => powerDevice('FAN', { wattage: 75 }, { power: 'ON', watts });
  assert.equal(calculateActivePowerWatts([measured(0)]), 0);
  for (const invalid of [-1, Infinity, 'invalid', ' ', null, false]) {
    assert.equal(calculateActivePowerWatts([measured(invalid)]), 75);
  }
  assert.equal(calculateActivePowerWatts([powerDevice('TV', { wattage: -1 })]), 120);
});

test('getDeviceRatedWattage prioritizes settings -> breakdown -> Backend-aligned defaults', () => {
  const mk = powerDevice;

  // 1. Custom DB settings wins over breakdown and default
  assert.equal(getDeviceRatedWattage(mk('AIR_CONDITIONER', { wattage: 2000 }), 1500), 2000);
  // 2. Breakdown wattage wins over default when DB has no custom wattage
  assert.equal(getDeviceRatedWattage(mk('AIR_CONDITIONER'), 1350), 1350);
  // 3. Backend-aligned defaults when neither DB nor breakdown provides wattage
  assert.equal(getDeviceRatedWattage(mk('AIR_CONDITIONER')), 1500);
  assert.equal(getDeviceRatedWattage(mk('WATER_PUMP')), 370);
  assert.equal(getDeviceRatedWattage(mk('GATE')), 350);
  assert.equal(getDeviceRatedWattage(mk('TV')), 120);
  assert.equal(getDeviceRatedWattage(mk('FAN')), 65);
  assert.equal(getDeviceRatedWattage(mk('LIGHT')), 40);
  assert.equal(getDeviceRatedWattage(mk('LED_RGB')), 24);
  assert.equal(getDeviceRatedWattage(mk('LUX_SENSOR')), 2);
});
