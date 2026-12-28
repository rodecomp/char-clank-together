import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installPs1, installSh } from '../src/server/install.js';
import { toolchainEnv } from '../src/client/ops.js';
import { DEFAULT_PROJECT } from '../src/shared/project.js';

const kits = { main: { root: 'A' }, 'ragnarok-vc90': { root: 'B' } };

function scripts(t, project) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-install-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dataDir, 'downloads'));
  fs.writeFileSync(path.join(dataDir, 'downloads/SHA256SUMS'), ['td-windows-x64.exe', 'td-linux-x64', 'td-linux-arm64'].map((n) => `${'a'.repeat(64)}  ${n}\n`).join(''));
  const config = { dataDir, publicUrl: 'https://example.test' };
  return [installPs1(config, project), installSh(config, project)];
}

test('a project without its own names keeps the established installation', (t) => {
  const project = { ...DEFAULT_PROJECT, name: 'rodecomp', toolchain: 'main' };
  const [ps1, sh] = scripts(t, project);
  assert.ok(ps1.includes("'ClankTogether\\bin'"));
  assert.ok(ps1.includes("'mcp', 'add', 'clank-together'"));
  assert.ok(ps1.includes("'^(RODECOMP_[A-Z0-9_]+)=(.+)$'"));
  assert.ok(sh.includes('BIN="$HOME/.local/bin"'));
  assert.ok(sh.includes('codex mcp add clank-together --'));
  assert.ok(sh.includes('# >>> clank-together toolchains >>>'));
  assert.deepEqual(toolchainEnv(project, kits), { RODECOMP_TOOLCHAIN: 'A', RODECOMP_VC90_TOOLCHAIN: 'B' });
});

test('a project with its own names shares no registration, variable or td with the default one', (t) => {
  const project = { ...DEFAULT_PROJECT, name: 'zonedecomp', toolchain: 'main', mcpName: 'zonedecomp', toolchainEnvPrefix: 'ZONEDECOMP' };
  const [ps1, sh] = scripts(t, project);
  for (const script of [ps1, sh]) {
    assert.doesNotMatch(script, /clank-together/);
    assert.doesNotMatch(script, /RODECOMP_[A-Z0-9_]*TOOLCHAIN/);
  }
  assert.ok(ps1.includes("'ClankTogether\\zonedecomp\\bin'"));
  assert.ok(ps1.includes("'^(ZONEDECOMP_[A-Z0-9_]+)=(.+)$'"));
  assert.ok(sh.includes('BIN="$HOME/.local/share/clank/zonedecomp/bin"'));
  assert.deepEqual(toolchainEnv(project, kits), { ZONEDECOMP_TOOLCHAIN: 'A', ZONEDECOMP_VC90_TOOLCHAIN: 'B' });
});
