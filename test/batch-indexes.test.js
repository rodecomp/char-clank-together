import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/server/db.js';

const plan = (store, sql, ...args) => store.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args).map((r) => r.detail).join('\n');

test('counting an account\'s waiting batches never reads its finished ones', () => {
  const store = new Store(':memory:');
  // submitBatch's limit and the verifier's fair ordering, both inside write transactions.
  const waiting = plan(store, `SELECT COUNT(*) AS n FROM batches WHERE user_id = ? AND state IN ('queued', 'verifying')`, 1);
  assert.match(waiting, /COVERING INDEX batches_user_state \(user_id=\? AND state=\?\)/);
  const pick = plan(store, `SELECT b.* FROM batches b WHERE b.state = 'queued'
    ORDER BY (SELECT COUNT(*) FROM batches v WHERE v.user_id = b.user_id AND v.state = 'verifying'), b.id LIMIT 1`);
  assert.match(pick, /SEARCH v USING COVERING INDEX batches_user_state \(user_id=\? AND state=\?\)/);
  // The recent-submission limits still go by time.
  const recent = plan(store, `SELECT COUNT(*) AS n FROM batches WHERE user_id = ? AND created_at > ? AND state != 'skip'`, 1, 0);
  assert.match(recent, /INDEX batches_user_time \(user_id=\? AND created_at>\?\)/);
});
