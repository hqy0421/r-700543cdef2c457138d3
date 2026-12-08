import { indexDraft } from '../model/draft.js';
import { variantImpact } from '../model/symbols.js';
import {
  MIRROR_AXES, assertTerminalsOnBoard, composeMirror, composeTurn,
  groupCenter, reflectedPosition,
} from '../model/transform.js';

function pageFor(draft, pageId) {
  const page = draft.pages.find(item => item.id === pageId);
  if (!page) throw new Error('图页不存在');
  return page;
}

function nodeFor(page, nodeId) {
  const node = page.nodes.find(item => item.id === nodeId);
  if (!node) throw new Error('图元不存在');
  return node;
}

export function edit(draft, action) {
  const next = structuredClone(draft);
  switch (action.type) {
    case 'add-page':
      next.pages.push({ id: action.id, title: action.title, nodes: [], wires: [] });
      break;
    case 'add-alias':
      next.aliases.push(structuredClone(action.alias));
      break;
    case 'remove-alias':
      next.aliases = next.aliases.filter(alias => alias.id !== action.id);
      break;
    default:
      editPage(next, pageFor(next, action.page), action);
  }
  indexDraft(next);
  return next;
}

function editPage(draft, page, action) {
  switch (action.type) {
    case 'add-node':
      page.nodes.push(structuredClone(action.node));
      break;
    case 'move-node':
      Object.assign(nodeFor(page, action.id), { x: action.x, y: action.y });
      break;
    case 'rename-node':
      nodeFor(page, action.id).label = action.label;
      break;
    case 'connect':
      page.wires.push(structuredClone(action.wire));
      break;
    case 'remove-wire':
      page.wires = page.wires.filter(wire => wire.id !== action.id);
      break;
    case 'remove-node':
      nodeFor(page, action.id);
      page.nodes = page.nodes.filter(node => node.id !== action.id);
      page.wires = page.wires.filter(wire => wire.a.node !== action.id && wire.b.node !== action.id);
      draft.aliases = draft.aliases.filter(({ left, right }) =>
        ![left, right].some(end => end.page === page.id && end.node === action.id));
      break;
    case 'switch-variant': {
      const node = nodeFor(page, action.id);
      if (node.kind !== 'symbol') throw new Error('只有符号有变体');
      const impact = variantImpact(page, node, action.variant);
      if (impact.detached.length && !action.detach) {
        throw new Error('换版会拆除导线：' + impact.detached.join('、'));
      }
      node.variant = action.variant;
      page.wires = page.wires.filter(wire => !impact.detached.includes(wire.id));
      break;
    }
    case 'rotate-symbol': {
      // 只旋转一个符号：引脚标识与既有导线全部保留，导线随后在新几何位置上显示。
      const node = nodeFor(page, action.id);
      if (node.kind !== 'symbol') throw new Error('只有符号可以旋转');
      const quarter = action.direction === 'ccw' ? -1 : 1;
      node.turn = composeTurn(node, quarter);
      assertTerminalsOnBoard(page, [node]);
      break;
    }
    case 'mirror-group': {
      // 镜像一组图元：组内图元的朝向与位置一起镜像，组外图元不动；
      // 导线只按端点标识引用真实引脚，因此组内外的既有连接全部保留。
      if (!MIRROR_AXES.includes(action.axis)) throw new Error('镜像方向无效');
      const ids = [...new Set(action.ids ?? [])];
      if (ids.length === 0) throw new Error('镜像组为空');
      const group = ids.map(id => nodeFor(page, id));
      const center = groupCenter(group);
      for (const node of group) {
        Object.assign(node, composeMirror(node, action.axis));
        const moved = reflectedPosition(action.axis, center, { x: node.x, y: node.y });
        node.x = moved.x;
        node.y = moved.y;
      }
      assertTerminalsOnBoard(page, group);
      break;
    }
    default:
      throw new Error('未知编辑操作：' + action.type);
  }
}
