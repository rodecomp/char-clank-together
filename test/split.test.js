import { test } from 'node:test';
import assert from 'node:assert/strict';
import { functionRegions, withoutFunctions, definitionUnchanged } from '../src/server/split.js';

test('definitionUnchanged compares one annotated definition with main', () => {
  const claim = '// FOLDED: fn_00001\nvoid A::F()\n{\n\tg();\n}\n';
  const base = `int x;\n\n${claim}\nint y;\n`;
  assert.equal(definitionUnchanged(`int z;\n${base}`, 4, base), true, 'moved by an edit above it');
  assert.equal(definitionUnchanged(base.replace(/\n/g, '\r\n'), 3, base), true, 'line endings do not count');
  assert.equal(definitionUnchanged(base.replace('g();', 'h();'), 3, base), false, 'another body');
  assert.equal(definitionUnchanged(base, 3, base.replace('// FOLDED: fn_00001\n', '')), false, 'the claim is new');
  assert.equal(definitionUnchanged(base, 3, ''), false, 'a new file');
});

const file = `#include "a.h"

// FUNCTION: fn_00001
int a() {
  const char* s = "}";
  return 1; // }
}

// FUNCTION: fn_00002
// FUNCTION: fn_00003
int folded() { /* { */ return 2; }

// FUNCTION: fn_00004
int b() {
  return 4;
}
`;

test('function regions run from the annotations to the closing brace', () => {
  const r = functionRegions(file);
  assert.deepEqual([r.get('fn_00001').start, r.get('fn_00001').end], [2, 7]);
  assert.equal(r.get('fn_00002'), r.get('fn_00003'));
  assert.deepEqual([r.get('fn_00004').start, r.get('fn_00004').end], [12, 16]);
});

test('withoutFunctions restores pending functions from the base, or drops new ones', () => {
  const base = file.replace('return 4;', 'return 0; // old');
  const out = withoutFunctions({ 'a.cpp': file }, ['fn_00004'], () => base);
  assert.equal(out['a.cpp'], base);
  const dropped = withoutFunctions({ 'a.cpp': file }, ['fn_00004'], () => null);
  assert.doesNotMatch(dropped['a.cpp'], /int b\(\)/);
  assert.match(dropped['a.cpp'], /int folded\(\)/);
  // One body shared by a pending and a finished function: only the pending annotation goes.
  const kept = withoutFunctions({ 'a.cpp': file }, ['fn_00002'], () => null)['a.cpp'];
  assert.doesNotMatch(kept, /fn_00002/);
  assert.match(kept, /\/\/ FUNCTION: fn_00003\nint folded\(\)/);
});

test('an annotated declaration is a region of its own instead of stopping the split', () => {
  const text = '// STUB: fn_00010\nvoid declared(int a);\n\n// FUNCTION: fn_00011\nint defined() {\n  return 1;\n}\n';
  const r = functionRegions(text);
  assert.deepEqual([r.get('fn_00010').start, r.get('fn_00010').end], [0, 2]);
  assert.deepEqual([r.get('fn_00011').start, r.get('fn_00011').end], [3, 7]);
  const out = withoutFunctions({ 'a.cpp': text }, ['fn_00011'], () => null);
  assert.equal(out['a.cpp'], '// STUB: fn_00010\nvoid declared(int a);\n\n');
});

test('a split restores a pending revision and removes rejected helpers alongside an approved function', () => {
  const base = '// FUNCTION: fn_00001\nint f() { return 1; }\n';
  const helper = '// FUNCTION: fn_00002\nint helper() { return 2; }\n';
  const approved = '// FUNCTION: fn_00003\nint approved() { return 3; }\n';
  const text = helper + base.replace('return 1;', 'return helper();') + approved;
  const out = withoutFunctions({ 'a.cpp': text }, ['fn_00001', 'fn_00002'], () => base);
  assert.equal(out['a.cpp'], base + approved);
});

test('a pending function main has without an annotation goes back to main\'s code instead of vanishing', () => {
  const base = 'int A::f(int a,\n\tint b) const\n{\n  return 1;\n}\n\nint g() { return f(1, 2); }\n';
  const tag = '// OFFSET: 0x00D51E60\n// FUNCTION: fn_00001\n';
  const split = (text, from = base) => withoutFunctions({ 'a.cpp': text }, ['fn_00001'], () => from)?.['a.cpp'];
  assert.equal(split(tag + base), base);
  assert.equal(split(tag + base.replace('return 1;', 'return 2;')), base);
  // Two classes in one file with the same head: the unchanged one is found by its code.
  const twins = 'struct A {\n  void operator()(int a) { x(a); }\n};\nstruct B {\n  void operator()(int a) { y(a); }\n};\n';
  const second = '  void operator()(int a) { y(a); }';
  assert.equal(split(twins.replace(second, tag + second), twins), twins);
  // Rewritten, it could be either: the batch must not split.
  assert.equal(split(twins.replace(second, tag + second.replace('y(a)', 'z(a)')), twins), undefined);
});

test('an OFFSET line goes with the annotation it belongs to when a split drops it', () => {
  const text = 'int a() {\n  return 1;\n}\n\n// OFFSET: 0x00D51E60\n// FUNCTION: fn_00002\nint b() {\n  return 2;\n}\n';
  assert.equal(withoutFunctions({ 'a.cpp': text }, ['fn_00002'], () => null)['a.cpp'], 'int a() {\n  return 1;\n}\n\n');
});
