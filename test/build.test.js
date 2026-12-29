import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectIncludes, fillPlaceholders } from '../src/shared/build.js';

test('project headers are named as they are on disk, whatever case and .. the compiler prints', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-includes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const f of ['Source/Zone/PC.h', 'Source/shared/AegisChanges.h']) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), '');
  }
  const log = ['z:\\job\\source\\zone\\PC.h', 'z:\\job\\source\\zone\\../shared/AegisChanges.h', 'Z:\\job\\Source\\shared\\AegisChanges.h'].map((p) => `Note: including file: ${p}`).join('\n');
  assert.deepEqual(projectIncludes(log, dir).sort(), ['Source/Zone/PC.h', 'Source/shared/AegisChanges.h']);
});

test('project headers are read from /showIncludes, compiler headers are left out', () => {
  const log = [
    '== WoW/Source/Foo.cpp',
    'Note: including file: Z:\\job\\WoW\\Source\\Foo.h',
    'Note: including file:  Z:\\opt\\toolchain\\vs2010sp1\\VC\\include\\windows.h',
    'Note: including file:   Z:\\job\\Engine\\Source\\Base\\Bar.inl',
    'Note: including file:   z:\\job\\Engine\\Source\\Base\\Bar.inl',
  ].join('\r\n');
  assert.deepEqual(projectIncludes(log, '/tmp/td-job').sort(), ['Engine/Source/Base/Bar.inl', 'WoW/Source/Foo.h']);
});

test('project headers are found when cl mixes separators in one path', () => {
  const log = [
    'Note: including file: Z:\\job/src/Engine/Source/Base/Vc8Compat.h',
    'Note: including file:  Z:\\job/src\\WoW/structs/Mists.h',
    'Note: including file:  Z:\\opt\\toolchain/vc8/include\\stddef.h',
  ].join('\r\n');
  assert.deepEqual(projectIncludes(log, '/tmp/td-job').sort(), ['src/Engine/Source/Base/Vc8Compat.h', 'src/WoW/structs/Mists.h']);
});

test('placeholders', () => {
  assert.equal(fillPlaceholders('/I${SRC}\\ThirdParty /FI${TC}\\compat\\x.h', { src: 'Z:\\job', tc: 'Z:\\opt\\toolchain' }), '/IZ:\\job\\ThirdParty /FIZ:\\opt\\toolchain\\compat\\x.h');
});
