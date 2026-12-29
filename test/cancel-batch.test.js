import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, now } from '../src/server/db.js';
import { Tasks } from '../src/server/tasks.js';
import { Maintenance } from '../src/server/maintenance.js';
import { machineFailed } from '../src/shared/build.js';

function fixture() {
  const store = new Store(':memory:');
  store.run(`INSERT INTO versions (id, sha256, file, size, is_current, created_at) VALUES ('1.0', 'x', 'x', 1, 1, ?)`, now());
  const user = (name, role = 'contributor') => ({ id: Number(store.run(`INSERT INTO users (name, role, status, created_at) VALUES (?, ?, 'active', ?)`, name, role, now()).lastInsertRowid), name, role });
  const tasks = new Tasks({ store, repo: { head: () => 'c' }, project: { matchPolicy: { maxCleanupCycles: 99 } }, config: {} });
  const batch = (who, state, kind = 'code') => Number(store.run(`INSERT INTO batches (user_id, base_commit, files_json, state, kind, created_at) VALUES (?, 'c', '{}', ?, ?, ?)`, who.id, state, kind, now()).lastInsertRowid);
  const attempt = (who, batchId, addr, state) => {
    const symbol = store.ensureSymbol({ kind: 'function', versionId: '1.0', addr, size: 8 }).symbol.id;
    const task = Number(store.run(`INSERT INTO tasks (symbol_id, state, updated_at) VALUES (?, ?, ?)`, symbol, state, now()).lastInsertRowid);
    const id = Number(store.run(`INSERT INTO attempts (task_id, user_id, batch_id, base_commit, files_json, state, created_at) VALUES (?, ?, ?, 'c', '{}', ?, ?)`, task, who.id, batchId, state, now()).lastInsertRowid);
    return { id, task };
  };
  return { store, tasks, user, batch, attempt };
}

test('a batch of any unfinished state is cancelled whole; its functions go back to the author', () => {
  const { store, tasks, user, batch, attempt } = fixture();
  const ann = user('ann');
  for (const state of ['queued', 'verifying', 'open', 'merging']) {
    const b = batch(ann, state);
    const attemptState = { queued: 'queued', verifying: 'verifying', open: 'peer_review', merging: 'approved' }[state];
    const a = attempt(ann, b, 0x401000 + 0x100 * ['queued', 'verifying', 'open', 'merging'].indexOf(state), attemptState);
    const r = tasks.cancelBatch(ann, b);
    assert.equal(r.was, state);
    assert.deepEqual(r.withdrawn, [a.id]);
    assert.equal(store.get('SELECT state FROM batches WHERE id = ?', b).state, 'returned');
    assert.equal(store.get('SELECT state FROM attempts WHERE id = ?', a.id).state, 'withdrawn');
    const t = store.get('SELECT state, lease_user FROM tasks WHERE id = ?', a.task);
    assert.deepEqual([t.state, t.lease_user], ['leased', ann.id], `${state}: the function is back in ann's claim`);
  }
});

test('only the author or an admin cancels, and only an unfinished batch', () => {
  const { tasks, user, batch } = fixture();
  const ann = user('ann');
  const bob = user('bob');
  const boss = user('boss', 'admin');
  const b = batch(ann, 'queued', 'maintenance');
  assert.throws(() => tasks.cancelBatch(bob, b), /no such batch of yours/);
  assert.equal(tasks.cancelBatch(boss, b).state, 'cancelled', 'an admin may cancel anyone\'s');
  assert.throws(() => tasks.cancelBatch(ann, b), /is returned; only batches that have not finished/);
  assert.throws(() => tasks.cancelBatch(ann, batch(ann, 'merged')), /is merged/);
});

test('an admin rechecks a batch refused only for functions that looked removed', () => {
  const { store, tasks, user, batch, attempt } = fixture();
  const ann = user('ann');
  const boss = user('boss', 'admin');
  let addr = 0x402000;
  const refused = (...nows) => {
    const b = batch(ann, 'returned');
    const a = attempt(ann, b, addr += 0x100, 'needs_cleanup');
    store.run('UPDATE attempts SET result_json = ? WHERE id = ?', JSON.stringify({ feedback: { regressions: nows.map((now) => ({ id: 'fn_9', now })) } }), a.id);
    store.run('UPDATE tasks SET cleanup_cycles = 1 WHERE id = ?', a.task);
    return { b, ...a };
  };
  const race = refused('removed');
  assert.throws(() => tasks.recheckBatch(ann, race.b), /only admins/);
  assert.deepEqual(tasks.recheckBatch(boss, race.b), { batch: race.b, state: 'queued', functions: 1 });
  assert.deepEqual({ ...store.get('SELECT state, result_json FROM attempts WHERE id = ?', race.id) }, { state: 'queued', result_json: null });
  assert.deepEqual({ ...store.get('SELECT state, cleanup_cycles FROM tasks WHERE id = ?', race.task) }, { state: 'verifying', cleanup_cycles: 0 });
  assert.throws(() => tasks.recheckBatch(boss, race.b), /is queued/);

  assert.throws(() => tasks.recheckBatch(boss, refused('removed', 'mismatch').b), /1 of 1 do not qualify/, 'a real regression');
  assert.throws(() => tasks.recheckBatch(boss, refused().b), /do not qualify/, 'refused for something else');
  const claimed = refused('removed');
  store.run(`UPDATE tasks SET state = 'leased' WHERE id = ?`, claimed.task);
  assert.throws(() => tasks.recheckBatch(boss, claimed.b), /do not qualify/, 'someone is working on it');
  const newer = refused('removed');
  store.run(`INSERT INTO attempts (task_id, user_id, batch_id, base_commit, files_json, state, created_at) VALUES (?, ?, ?, 'c', '{}', 'needs_cleanup', ?)`, newer.task, ann.id, batch(ann, 'returned'), now());
  assert.throws(() => tasks.recheckBatch(boss, newer.b), /do not qualify/, 'submitted again since');
});

test('a batch refused only for #include lines can be rechecked, one with another gate error cannot', () => {
  const { store, tasks, user, batch, attempt } = fixture();
  const ann = user('ann');
  const boss = user('boss', 'admin');
  let addr = 0x405000;
  const refused = (...messages) => {
    const b = batch(ann, 'returned');
    const a = attempt(ann, b, (addr += 0x100), 'rejected');
    store.run(`UPDATE tasks SET state = 'open' WHERE id = ?`, a.task);
    store.run('UPDATE attempts SET result_json = ? WHERE id = ?', JSON.stringify({ feedback: { lintErrors: messages.map((message) => ({ file: 'src/a.cpp', line: 1, message })) } }), a.id);
    return b;
  };
  const include = '#include path must be relative and inside the include directories: ../a.h';
  assert.equal(tasks.recheckBatch(boss, refused(include, include)).state, 'queued');
  assert.throws(() => tasks.recheckBatch(boss, refused(include, 'inline assembly is not allowed')), /do not qualify/);
  assert.throws(() => tasks.recheckBatch(boss, refused()), /do not qualify/);
});

test('a full disk is not the fault of the code: such a batch can be rechecked, one with a compiler error cannot', () => {
  const full = '[compiler container exited with code 123]\n/job/out/a_cpp.sh: 3: printf: printf: I/O error';
  assert.equal(machineFailed({ compiled: false, log: full }), true);
  assert.equal(machineFailed({ compiled: true, log: full }), false);
  assert.equal(machineFailed({ compiled: false, log: `a.cpp(4) : error C2065: 'x' : undeclared identifier\n${full}` }), false, 'the code has an error of its own');

  const { store, tasks, user, batch, attempt } = fixture();
  const ann = user('ann');
  const boss = user('boss', 'admin');
  const errors = (log) => ({ compileErrors: [{ file: 'src/a.cpp', log }] });
  const verified = batch(ann, 'returned');
  const v = attempt(ann, verified, 0x403000, 'needs_cleanup');
  store.run('UPDATE attempts SET result_json = ? WHERE id = ?', JSON.stringify({ feedback: errors(full) }), v.id);
  assert.equal(tasks.recheckBatch(boss, verified).state, 'queued');

  const merging = (log, addr) => {
    const b = batch(ann, 'returned');
    const a = attempt(ann, b, addr, 'returned');
    store.run(`UPDATE tasks SET state = 'needs_cleanup' WHERE id = ?`, a.task);
    store.run('UPDATE attempts SET result_json = ? WHERE id = ?', JSON.stringify({ feedback: { summary: 'peers agreed' }, returned: 'x' }), a.id);
    store.run('UPDATE batches SET result_json = ? WHERE id = ?', JSON.stringify({ noSplit: 'y', mergeFailure: { feedback: errors(log) }, returned: 'x' }), b);
    return { b, ...a };
  };
  const m = merging(full, 0x403100);
  assert.deepEqual(tasks.recheckBatch(boss, m.b), { batch: m.b, state: 'open', functions: 1 });
  assert.deepEqual({ ...store.get('SELECT state, result_json FROM attempts WHERE id = ?', m.id) }, { state: 'approved', result_json: '{"feedback":{"summary":"peers agreed"}}' }, 'its approval stands');
  assert.equal(store.get('SELECT state FROM tasks WHERE id = ?', m.task).state, 'approved');
  assert.equal(store.get('SELECT result_json FROM batches WHERE id = ?', m.b).result_json, '{"noSplit":"y"}');
  assert.throws(() => tasks.recheckBatch(boss, merging('a.cpp(4) : error C2065: x', 0x403200).b), /do not qualify/);
});

test('a maintenance batch cancelled while it verifies records nothing and commits nothing', async () => {
  const { store, tasks, user, batch } = fixture();
  const ann = user('ann', 'maintainer');
  const b = batch(ann, 'verifying', 'maintenance');
  let committed = false;
  const m = new Maintenance({ store, repo: {}, project: {}, verifier: {}, merger: {}, log: { info() {}, error() {} } });
  m.verifyAndMerge = async () => {
    tasks.cancelBatch(ann, b);
    committed = true; // what a merge outcome would report; run() must not record it
    return { state: 'merged', commit: 'abc', result: {} };
  };
  await m.run(b);
  assert.ok(committed);
  const row = store.get('SELECT state, merged_commit, result_json FROM batches WHERE id = ?', b);
  assert.equal(row.state, 'returned');
  assert.equal(row.merged_commit, null);
  assert.equal(JSON.parse(row.result_json).cancelled, true);
});
