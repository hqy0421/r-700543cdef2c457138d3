import { terminals, variant } from './symbols.js';

export const BOARD = { width: 820, height: 460 };
const identifier = /^[A-Za-z0-9_-]{1,64}$/;

function requireThat(condition, detail) {
  if (!condition) throw new Error(detail);
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function caption(value) {
  return typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 100;
}

function rows(items, limit, label) {
  requireThat(Array.isArray(items) && items.length <= limit, label + '列表无效');
  const names = new Set();
  for (const item of items) {
    requireThat(object(item) && typeof item.id === 'string' && identifier.test(item.id),
      label + '编号无效');
    requireThat(!names.has(item.id), label + '编号重复：' + item.id);
    names.add(item.id);
  }
  return items;
}

function coordinate(value, maximum) {
  return Number.isFinite(value) && value >= 0 && value <= maximum;
}

export function keyOf(page, node, pin) {
  return [page, node, pin].join('/');
}

export function nodeKey(page, node) {
  return [page, node].join('/');
}

function validNode(node) {
  requireThat(caption(node.label), '图元名称无效：' + node.id);
  requireThat(coordinate(node.x, BOARD.width) && coordinate(node.y, BOARD.height),
    '图元坐标超出图纸：' + node.id);
  if (node.kind === 'symbol') {
    requireThat(typeof node.family === 'string' && typeof node.variant === 'string'
      && variant(node.family, node.variant), '未知符号或变体：' + node.id);
  } else if (node.kind === 'bus') {
    requireThat(Number.isInteger(node.width) && node.width >= 1 && node.width <= 16,
      '总线宽度须在 1 到 16 之间：' + node.id);
  } else {
    requireThat(['junction', 'port', 'tag'].includes(node.kind), '未知图元类型：' + node.kind);
  }
  requireThat(node.turn === undefined || (Number.isInteger(node.turn) && node.turn >= 0 && node.turn <= 3),
    '图元旋转方向无效：' + node.id);
  requireThat(node.flip === undefined || typeof node.flip === 'boolean',
    '图元镜像标记无效：' + node.id);
}

export function indexDraft(draft) {
  requireThat(object(draft) && draft.schema === 1 && typeof draft.id === 'string'
    && identifier.test(draft.id) && caption(draft.title), '工作稿格式无效');
  const pages = rows(draft.pages, 40, '图页');
  requireThat(pages.length > 0, '工作稿至少需要一页');
  const endpoints = new Map();
  const nodes = new Map();
  for (const page of pages) {
    requireThat(caption(page.title), '图页名称无效');
    for (const node of rows(page.nodes, 250, '图元')) {
      validNode(node);
      nodes.set(nodeKey(page.id, node.id), node);
      for (const pin of terminals(node)) {
        const point = terminalPoint(node, pin.dx, pin.dy);
        requireThat(coordinate(point.x, BOARD.width) && coordinate(point.y, BOARD.height),
          '图元端子超出图纸：' + node.id + '/' + pin.id);
        const key = keyOf(page.id, node.id, pin.id);
        endpoints.set(key, {
          key, page: page.id, node: node.id, pin: pin.id,
          label: node.label, kind: node.kind, role: pin.role,
        });
      }
    }
    const wirePairs = new Set();
    for (const wire of rows(page.wires, 1000, '导线')) {
      const keys = [wire.a, wire.b].map(end => {
        requireThat(object(end) && typeof end.node === 'string' && typeof end.pin === 'string',
          '导线端点无效：' + wire.id);
        const key = keyOf(page.id, end.node, end.pin);
        const endpoint = endpoints.get(key);
        requireThat(endpoint?.node === end.node && endpoint?.pin === end.pin,
          '导线引用了未知端点：' + wire.id);
        return key;
      });
      const pair = keys.sort().join('|');
      requireThat(keys[0] !== keys[1] && !wirePairs.has(pair), '导线自连或重复：' + wire.id);
      wirePairs.add(pair);
    }
  }
  requireThat(endpoints.size <= 8192, '工作稿的端点数不能超过 8192');
  const aliasPairs = new Set();
  for (const alias of rows(draft.aliases, 300, '总线别名')) {
    const sides = [alias.left, alias.right].map(end => {
      requireThat(object(end) && typeof end.page === 'string' && identifier.test(end.page)
        && typeof end.node === 'string' && identifier.test(end.node), '总线引用无效：' + alias.id);
      const key = nodeKey(end.page, end.node);
      requireThat(nodes.get(key)?.kind === 'bus', '别名引用了未知总线：' + alias.id);
      return key;
    });
    const pair = sides.sort().join('|');
    requireThat(sides[0] !== sides[1] && !aliasPairs.has(pair), '别名自连或重复：' + alias.id);
    aliasPairs.add(pair);
  }
  return { endpoints, nodes };
}

export function pointOf(node, pinId) {
  const { dx, dy } = terminals(node).find(pin => pin.id === pinId);
  return terminalPoint(node, dx, dy);
}

// 图元朝向：flip 表示先沿局部竖直轴（左右）镜像，再按 turn 顺时针旋转 90 度的次数。
// 朝向只改变端子的几何位置，不改变端子标识，因此导线始终引用同一真实引脚。
export function orientationOf(node) {
  return { turn: normalizeTurn(node.turn), flip: node.flip === true };
}

export function normalizeTurn(turn) {
  return Number.isInteger(turn) ? ((turn % 4) + 4) % 4 : 0;
}

// 把局部坐标按图元朝向变换为图纸坐标（不含图元原点平移）。
export function orientedOffset(node, dx, dy) {
  const { turn, flip } = orientationOf(node);
  if (flip) dx = -dx;
  for (let step = 0; step < turn; step += 1) {
    [dx, dy] = [-dy, dx];
  }
  return { dx, dy };
}

export function terminalPoint(node, dx, dy) {
  const offset = orientedOffset(node, dx, dy);
  return { x: node.x + offset.dx, y: node.y + offset.dy };
}

// 供 SVG <g> 使用的朝向变换字符串。SVG transform 从右向左施加，
// 因此模型里“先镜像、再旋转”的顺序在字符串中要把 rotate 写在 scale 之前。
export function orientationTransform(node) {
  const { turn, flip } = orientationOf(node);
  return 'rotate(' + turn * 90 + ')' + (flip ? ' scale(-1 1)' : '');
}

// 让嵌套在变换组内的文字保持正立。组的朝向变换为 G = R^t · F（字符串顺序），
// 文字总变换应为 T(node)·T(p)·I（p 为朝向化插槽，线性部分恒等），
// 因此文字自身变换 = G⁻¹·T(p)，字符串顺序即：逆镜像 → 逆旋转 → 平移到插槽。
export function uprightTransform(node, x, y) {
  const placed = orientedOffset(node, x, y);
  const { turn, flip } = orientationOf(node);
  return (flip ? 'scale(-1 1) ' : '') + 'rotate(' + (-turn * 90) + ') translate('
    + placed.dx + ' ' + placed.dy + ')';
}
