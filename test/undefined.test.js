import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { newPrototypes, definesFunction, undefinedDeclarations } from '../src/server/undefined.js';
import { undefinedFunctions } from '../src/client/ops.js';
import { Workspace } from '../src/client/workspace.js';

test('td check finds the declarations the server would refuse', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-undefined-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
  const git = (...a) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...a], { cwd: dir, stdio: 'pipe' });
  write('data/decomp.json', JSON.stringify({ name: 'x', sourceDirs: ['src'], includeDirs: [], headerGlobs: [] }));
  write('src/other.cpp', 'void OnMain() {\n}\n');
  write('src/a.h', 'void Legacy();\n');
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  const ws = new Workspace(dir);
  ws._symbols = new Map([['fn_00001', { id: 'fn_00001', name: 'Room::Named' }], ['fn_00002', { id: 'fn_00002', name: null }]]);
  write('src/a.h', ['void Legacy();', 'void OnMain();', 'void Named();', 'void fn_00002();', 'void Local();', 'int GetAcceptableType(int aid);', ''].join('\n'));
  write('src/a.cpp', 'void Local() {\n}\n');
  assert.deepEqual(undefinedFunctions(ws, ['src/a.h', 'src/a.cpp']), ['GetAcceptableType']);
  assert.deepEqual(undefinedFunctions(ws, ['src/a.cpp', 'src/deleted.cpp']), []);
});

test('functions a submission declares but nobody defines are found', () => {
  const before = 'static void LoadAddOnMetadata(UIADDON* addon, const char* line) {\n}\n';
  const after = [
    'int32_t LocaleStringToIndex(const char* locale);',
    'int32_t LocaleIndexToClientLocale(int32_t index);',
    'void Helper(int a);',
    'void Known(int a);',
    'void Elsewhere(int a);',
    'static void LoadAddOnMetadata(UIADDON* addon, const char* line) {',
    '    return Compute(addon);',
    '    x = Other(1);',
    '    ScopedGuard resultGuard(addon);',
    '    std::vector<int> timeslots(16);',
    '}',
    'static const CImVector s_shipMarkerColor(0xFF, 0xFF, 0xFF, 0xFF);',
    'class Widget {',
    '    void Member(int a);',
    '    virtual std::size_t BlockSize() const = 0;',
    '    virtual void SetKey(int key) = 0;',
    '};',
    'void Helper(int a) {',
    '}',
  ].join('\n');
  assert.deepEqual(newPrototypes(after, before).sort(), ['Elsewhere', 'Helper', 'Known', 'LocaleIndexToClientLocale', 'LocaleStringToIndex', 'Member'], 'locals constructed with arguments are not prototypes');
  assert.ok(definesFunction(after, 'Helper'));
  assert.ok(!definesFunction(after, 'LocaleStringToIndex'));
  const missing = undefinedDeclarations({ 'a.cpp': after }, { before: () => before, known: (n) => n === 'Known', existsElsewhere: (n) => n === 'Elsewhere' });
  assert.deepEqual(missing.sort(), ['LocaleIndexToClientLocale', 'LocaleStringToIndex', 'Member']);
  assert.deepEqual(undefinedDeclarations({ 'a.cpp': before }, { before: () => before, known: () => false, existsElsewhere: () => false }), [], 'nothing new, nothing to report');
});
