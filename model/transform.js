import { BOARD, terminalPoint } from './draft.js';
import { terminals } from './symbols.js';

// 镜像轴：vertical 表示沿竖直轴左右镜像，horizontal 表示沿水平轴上下镜像。
export const MIRROR_AXES = ['vertical', 'horizontal'];

// 在当前朝向之外再叠加一次顺时针 90 度旋转（朝向作用在局部坐标上）。
export function composeTurn(node, quarterTurns) {
  return (((node.turn ?? 0) + quarterTurns) % 4 + 4) % 4;
}

// 在当前朝向之外再叠加一次镜像。R 与镜像的复合满足：
// R^t F R^u 等新朝向可直接由 (turn, flip) 的模 4 运算表达。
export function composeMirror(node, axis) {
  const turn = node.turn ?? 0;
  if (axis === 'vertical') {
    // 沿竖直轴镜像：turn' = -turn (mod 4)，flip 取反。
    return { turn: (((-turn) % 4) + 4) % 4, flip: !(node.flip === true) };
  }
  // 沿水平轴镜像：turn' = 2 - turn (mod 4)，flip 取反。
  return { turn: (((2 - turn) % 4) + 4) % 4, flip: !(node.flip === true) };
}

export function reflectedPosition(axis, center, point) {
  if (axis === 'vertical') return { x: 2 * center.x - point.x, y: point.y };
  return { x: point.x, y: 2 * center.y - point.y };
}

export function groupCenter(nodes) {
  const xs = nodes.map(node => node.x);
  const ys = nodes.map(node => node.y);
  return {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
  };
}

// 变换后每个真实端子都必须仍在图纸内；端子标识不变，仅几何位置改变。
export function assertTerminalsOnBoard(page, nodes) {
  for (const node of nodes) {
    for (const pin of terminals(node)) {
      const point = terminalPoint(node, pin.dx, pin.dy);
      if (point.x < 0 || point.x > BOARD.width || point.y < 0 || point.y > BOARD.height) {
        throw new Error('变换会使图元 ' + node.label + ' 的引脚 ' + pin.id + ' 移出图纸');
      }
    }
  }
}
