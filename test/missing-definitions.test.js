import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/server/db.js';
import { CoffObject } from '../src/shared/coff.js';
import { dropUnitDefs, markLinkRecordsComplete, missingDefinitions, moveUnitDefs, storeUnitDefs } from '../src/server/linked.js';
import { buildCoff } from './helpers.js';

const TEMPLATE = '?pop_front@?$deque@IV?$allocator@I@std@@@std@@QAEXXZ';
const unit = (file, defined, needed) => ({ file, compiled: true, defined, needed });
const main = (...units) => {
  const store = new Store(':memory:');
  storeUnitDefs(store, { units });
  return store;
};
const names = (missing) => missing.map((m) => [m.decorated, [...m.units].sort()]);

test('dropping the last definition of a function that is still used would not link', () => {
  const store = main(unit('a.cpp', [TEMPLATE], []), unit('b.cpp', [TEMPLATE], []), unit('c.cpp', [], [TEMPLATE]));
  // One of two copies becomes extern template: the other unit still defines it.
  const first = { units: [unit('a.cpp', [], [TEMPLATE])] };
  assert.deepEqual(missingDefinitions(store, first), []);
  storeUnitDefs(store, first);
  // The second one drops the last copy; users outside the change count as well.
  assert.deepEqual(names(missingDefinitions(store, { units: [unit('b.cpp', [], [TEMPLATE])] })), [[TEMPLATE, ['a.cpp', 'b.cpp', 'c.cpp']]]);
  // Moving the definition into another unit of the same change is fine.
  assert.deepEqual(missingDefinitions(store, { units: [unit('b.cpp', [], [TEMPLATE]), unit('c.cpp', [TEMPLATE], [])] }), []);
});

test('a dropped definition nobody uses is fine', () => {
  const store = main(unit('a.cpp', ['?f@@YAXXZ'], []));
  assert.deepEqual(missingDefinitions(store, { units: [unit('a.cpp', [], [])] }), []);
});

test('deleting the defining unit counts; moving it does not', () => {
  const store = main(unit('old.cpp', ['?f@@YAXXZ'], []), unit('user.cpp', [], ['?f@@YAXXZ']));
  assert.deepEqual(names(missingDefinitions(store, { units: [] }, ['old.cpp'])), [['?f@@YAXXZ', ['user.cpp']]]);
  assert.deepEqual(missingDefinitions(store, { units: [unit('new.cpp', ['?f@@YAXXZ'], [])] }, ['old.cpp']), []);
});

test('what main already leaves undefined does not hold up other work', () => {
  const store = main(unit('a.cpp', [], [TEMPLATE, '_memcpy']));
  markLinkRecordsComplete(store, true);
  assert.deepEqual(missingDefinitions(store, { units: [unit('a.cpp', [], [TEMPLATE, '_memcpy']), unit('b.cpp', [], [TEMPLATE])] }), []);
});

test('a new extern template without any definition is refused once all of main is recorded', () => {
  const store = main(unit('a.cpp', ['?a@@YAXXZ'], []));
  const change = { units: [unit('a.cpp', ['?a@@YAXXZ'], [TEMPLATE])] };
  assert.deepEqual(missingDefinitions(store, change), [], 'partial records: another unit may define it');
  markLinkRecordsComplete(store, true);
  assert.deepEqual(names(missingDefinitions(store, change)), [[TEMPLATE, ['a.cpp']]]);
  // First use of plain library functions and of templates the C++ runtime defines.
  const library = ['_CreateFileA@28', '?_Xlength_error@std@@YAXPBD@Z', '?uflow@?$basic_streambuf@DU?$char_traits@D@std@@@std@@MAEHXZ'];
  assert.deepEqual(missingDefinitions(store, { units: [unit('a.cpp', ['?a@@YAXXZ'], library)] }), []);
});

test('results without needs keep the recorded ones; dropped and moved units take theirs along', () => {
  const store = main(unit('a.cpp', ['?f@@YAXXZ'], []), unit('user.cpp', [], ['?f@@YAXXZ']));
  storeUnitDefs(store, { units: [{ file: 'user.cpp', compiled: true, defined: [] }] });
  const drop = { units: [unit('a.cpp', [], [])] };
  assert.deepEqual(names(missingDefinitions(store, drop)), [['?f@@YAXXZ', ['user.cpp']]]);
  moveUnitDefs(store, 'moved.cpp', 'user.cpp');
  assert.deepEqual(names(missingDefinitions(store, drop)), [['?f@@YAXXZ', ['moved.cpp']]]);
  dropUnitDefs(store, ['moved.cpp']);
  assert.deepEqual(missingDefinitions(store, drop), []);
});

test('an object needs the undefined functions its code refers to, not unused or debug-only ones', () => {
  const reloc = (symbolIndex) => ({ offset: 0, symbolIndex, type: 0x14 });
  const fn = (name, section) => ({ name, section, type: 0x20 });
  const obj = new CoffObject(buildCoff({
    sections: [
      { name: '.text', data: Buffer.alloc(8), relocs: [reloc(1), reloc(2), reloc(5)] },
      { name: '.debug$S', data: Buffer.alloc(8), characteristics: 0x42100040, relocs: [reloc(3)] },
    ],
    symbols: [fn('?own@@YAXXZ', 1), fn('?used@@YAXXZ', 0), { name: '?data@@3HA', section: 0 }, fn('?debug@@YAXXZ', 0), fn('?unused@@YAXXZ', 0), fn('?own2@@YAXXZ', 1)],
  }));
  assert.deepEqual(obj.neededFunctions(), ['?used@@YAXXZ']);
});
