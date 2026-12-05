import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

// hazardAlert.ts has no imports, so it transpiles to a standalone module.
const source = readFileSync(new URL('../src/components/emergency/hazardAlert.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
const mod = { exports: {} };
new Function('module', 'exports', outputText)(mod, mod.exports);
const { hazardKind } = mod.exports;

test('backend fire and smoke titles map to their own display', () => {
  assert.equal(hazardKind({ title: '🔥 CHÁY tại Bếp!' }), 'fire');
  assert.equal(hazardKind({ title: 'Cảnh báo phát hiện lửa!' }), 'fire');
  assert.equal(hazardKind({ title: '💨 Phát hiện KHÓI tại Phòng khách!' }), 'smoke');
  assert.equal(hazardKind({ title: 'Cảnh báo phát hiện khói!' }), 'smoke');
  assert.equal(hazardKind({ title: 'Cảnh báo rò rỉ khí Gas!' }), 'other');
});
