import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { edit } from '../editor/edit.js';
import { pointOf, terminalPoint, orientationOf } from '../model/draft.js';
import { report } from '../review/report.js';
import { makeTable, compareTables } from '../exchange/table.js';
import { createStore } from '../server/store.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const seed = JSON.parse(readFileSync(new URL('../fixtures/paper-signals.json', import.meta.url), 'utf8'));
const page = draft => draft.pages.find(item => item.id === 'send');
const node = (draft, id) => page(draft).nodes.find(item => item.id === id);
const wireIds = draft => page(draft).wires.map(wire => wire.id);
const signalMembers = (draft, endpoint) => report(draft).signals
  .find(signal => signal.members.some(end => end.key === endpoint)).members.map(end => end.key);

test('rotating one symbol moves its real pins while every wire keeps the same endpoint identity', () => {
  const before = pointOf(node(seed, 'S1'), 'out');
  const rotated = edit(seed, { type: 'rotate-symbol', page: 'send', id: 'S1', direction: 'cw' });
  assert.deepEqual(orientationOf(node(rotated, 'S1')), { turn: 1, flip: false });

  // 引脚位置确实移动到旋转后的真实位置，而不是留在变换前的坐标。
  const after = pointOf(node(rotated, 'S1'), 'out');
  assert.notDeepEqual(after, before);
  const expected = terminalPoint(node(rotated, 'S1'), 46, -11);
  assert.deepEqual(after, expected);

  // 既有导线一根未拆，端点仍引用同一个真实引脚标识。
  assert.deepEqual(wireIds(rotated), wireIds(seed));
  const wire = page(rotated).wires.find(item => item.id === 'w1');
  assert.deepEqual(wire.a, { node: 'S1', pin: 'out' });
  assert.deepEqual(wire.b, { node: 'J1', pin: 'tap' });

  // 连接关系完全不变，因为连接只由页/图元/引脚三段身份决定。
  assert.deepEqual(signalMembers(rotated, 'send/S1/out'), signalMembers(seed, 'send/S1/out'));
});

test('four quarter turns return the symbol to its original orientation and pin positions', () => {
  let draft = structuredClone(seed);
  const originalOut = pointOf(node(draft, 'S1'), 'out');
  const originalRef = pointOf(node(draft, 'S1'), 'ref');
  for (let step = 0; step < 4; step += 1) {
    draft = edit(draft, { type: 'rotate-symbol', page: 'send', id: 'S1', direction: 'cw' });
  }
  assert.deepEqual(orientationOf(node(draft, 'S1')), { turn: 0, flip: false });
  assert.deepEqual(pointOf(node(draft, 'S1'), 'out'), originalOut);
  assert.deepEqual(pointOf(node(draft, 'S1'), 'ref'), originalRef);
});

test('counter-clockwise rotation is the inverse of clockwise rotation for every starting orientation', () => {
  let draft = structuredClone(seed);
  draft = edit(draft, { type: 'rotate-symbol', page: 'send', id: 'M1', direction: 'cw' });
  draft = edit(draft, { type: 'rotate-symbol', page: 'send', id: 'M1', direction: 'cw' });
  const twice = pointOf(node(draft, 'M1'), 'b');
  draft = edit(draft, { type: 'rotate-symbol', page: 'send', id: 'M1', direction: 'ccw' });
  const backOnce = pointOf(node(draft, 'M1'), 'b');
  assert.notDeepEqual(backOnce, twice);
  draft = edit(draft, { type: 'rotate-symbol', page: 'send', id: 'M1', direction: 'ccw' });
  assert.deepEqual(orientationOf(node(draft, 'M1')), { turn: 0, flip: false });
});

test('mirroring a group reflects member geometry and flips orientation, leaving outside nodes fixed', () => {
  const mirrored = edit(seed, {
    type: 'mirror-group', page: 'send', ids: ['S1', 'J1'], axis: 'vertical',
  });
  // 组中心在 x = (130+310)/2 = 220，S1 反射到 x = 310，J1 反射到 x = 130。
  assert.deepEqual({ x: node(mirrored, 'S1').x, y: node(mirrored, 'S1').y }, { x: 310, y: 100 });
  assert.deepEqual({ x: node(mirrored, 'J1').x, y: node(mirrored, 'J1').y }, { x: 130, y: 89 });
  assert.equal(node(mirrored, 'S1').flip, true);
  // 组外图元位置与朝向都不动。
  assert.deepEqual(
    { x: node(mirrored, 'P1').x, y: node(mirrored, 'P1').y, ...orientationOf(node(mirrored, 'P1')) },
    { x: node(seed, 'P1').x, y: node(seed, 'P1').y, turn: 0, flip: false },
  );

  // 组内既有导线随成员移动，但端点身份不变；组外端点（P1/tap）也未被改动。
  assert.deepEqual(wireIds(mirrored), wireIds(seed));
  const w2 = page(mirrored).wires.find(item => item.id === 'w2');
  assert.deepEqual(w2.a, { node: 'J1', pin: 'tap' });
  assert.deepEqual(w2.b, { node: 'P1', pin: 'tap' });
  assert.deepEqual(signalMembers(mirrored, 'send/S1/out'), signalMembers(seed, 'send/S1/out'));
});

test('mirroring twice on the same axis restores every member position and orientation', () => {
  let draft = edit(seed, { type: 'mirror-group', page: 'send', ids: ['S1', 'M1'], axis: 'horizontal' });
  draft = edit(draft, { type: 'mirror-group', page: 'send', ids: ['S1', 'M1'], axis: 'horizontal' });
  for (const id of ['S1', 'M1']) {
    assert.deepEqual(
      { x: node(draft, id).x, y: node(draft, id).y, ...orientationOf(node(draft, id)) },
      { x: node(seed, id).x, y: node(seed, id).y, turn: 0, flip: false },
    );
  }
});

test('both operation sequences are accurate and produce the same surviving real endpoints', () => {
  // 顺序 A：先旋转 S1，再把 S1 与 M1 作为一组左右镜像。
  let orderA = structuredClone(seed);
  orderA = edit(orderA, { type: 'rotate-symbol', page: 'send', id: 'S1', direction: 'cw' });
  orderA = edit(orderA, { type: 'mirror-group', page: 'send', ids: ['S1', 'M1'], axis: 'vertical' });

  // 顺序 B：先建组镜像，再旋转 S1。
  let orderB = structuredClone(seed);
  orderB = edit(orderB, { type: 'mirror-group', page: 'send', ids: ['S1', 'M1'], axis: 'vertical' });
  orderB = edit(orderB, { type: 'rotate-symbol', page: 'send', id: 'S1', direction: 'cw' });

  // 两个顺序各自确定且互不相同（D4 中旋转与镜像不交换），但端子集合与连接身份完全一致。
  assert.notDeepEqual(orientationOf(node(orderA, 'S1')), orientationOf(node(orderB, 'S1')));
  const endpointsOf = draft => report(draft).signals.map(signal =>
    signal.members.map(member => member.key).sort()).sort().map(row => row.join('|'));
  assert.deepEqual(endpointsOf(orderA), endpointsOf(seed));
  assert.deepEqual(endpointsOf(orderB), endpointsOf(seed));
  assert.deepEqual(endpointsOf(orderA), endpointsOf(orderB));
  assert.deepEqual(wireIds(orderA), wireIds(seed));
  assert.deepEqual(wireIds(orderB), wireIds(seed));

  // 两种顺序下，在图上续接的新导线都按实际点到的引脚身份建立，不借邻脚。
  orderA = edit(orderA, { type: 'connect', page: 'send', wire: {
    id: 'new-a', a: { node: 'S1', pin: 'ref' }, b: { node: 'J2', pin: 'tap' },
  } });
  orderB = edit(orderB, { type: 'connect', page: 'send', wire: {
    id: 'new-b', a: { node: 'S1', pin: 'ref' }, b: { node: 'J2', pin: 'tap' },
  } });
  const linkA = page(orderA).wires.find(wire => wire.id === 'new-a');
  const linkB = page(orderB).wires.find(wire => wire.id === 'new-b');
  assert.deepEqual(linkA.a, { node: 'S1', pin: 'ref' });
  assert.deepEqual(linkB.a, { node: 'S1', pin: 'ref' });
});

test('a transform that would push a real pin off the board is rejected and changes nothing', () => {
  // 把 S1 移到左边界附近，顺时针旋转后 out 引脚（局部 dx=46）会转到下方，
  // 改用镜像把引脚翻到左侧越界：S1 在 x=12 时镜像后 out 的 x = 12 - 46 < 0。
  const close = edit(seed, { type: 'move-node', page: 'send', id: 'S1', x: 12, y: 100 });
  assert.throws(
    () => edit(close, { type: 'mirror-group', page: 'send', ids: ['S1'], axis: 'vertical' }),
    /移出图纸/,
  );
  // 失败的操作不得留下任何半截修改。
  assert.deepEqual(node(close, 'S1').x, 12);
  assert.equal(node(close, 'S1').flip, undefined);
});

test('only symbols can be rotated; empty or unknown mirror groups are rejected', () => {
  assert.throws(
    () => edit(seed, { type: 'rotate-symbol', page: 'send', id: 'J1', direction: 'cw' }),
    /只有符号可以旋转/,
  );
  assert.throws(() => edit(seed, { type: 'mirror-group', page: 'send', ids: [], axis: 'vertical' }), /镜像组为空/);
  assert.throws(
    () => edit(seed, { type: 'mirror-group', page: 'send', ids: ['S1'], axis: 'sideways' }),
    /镜像方向无效/,
  );
  assert.throws(
    () => edit(seed, { type: 'mirror-group', page: 'send', ids: ['GHOST'], axis: 'vertical' }),
    /图元不存在/,
  );
});

test('orientation survives save and reopen through the store with the same real terminals', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'circuitfolio-transform-'));
  const statePath = join(directory, 'draft.json');
  t.after(async () => { await rm(directory, { recursive: true, force: true }); });
  const store = createStore(statePath, structuredClone(seed));
  let state = store.load();
  let draft = edit(state.draft, { type: 'rotate-symbol', page: 'send', id: 'S1', direction: 'cw' });
  draft = edit(draft, { type: 'mirror-group', page: 'send', ids: ['M1', 'J2'], axis: 'vertical' });
  state = store.save(draft, state.revision);

  const reopened = store.load().draft;
  assert.deepEqual(orientationOf(node(reopened, 'S1')), { turn: 1, flip: false });
  assert.equal(node(reopened, 'M1').flip, true);

  // 重开后引脚几何位置与保存前一致，连接表信号成员也一致。
  assert.deepEqual(pointOf(node(reopened, 'S1'), 'out'), pointOf(node(draft, 'S1'), 'out'));
  const before = makeTable(draft, state.revision);
  const after = makeTable(reopened, state.revision);
  assert.equal(compareTables(after, before).matches, true);
});
