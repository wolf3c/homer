import type { Link, Root, Text } from 'mdast';
import type { Node, Parent } from 'unist';
import type { VFile } from 'vfile';
import type { SkillReference } from '../src/web-history.js';

const literalNodes = new Set([
  'code', 'inlineCode', 'math', 'inlineMath', 'html', 'link', 'linkReference',
]);
const skillTokens = /\$([\p{L}\p{M}\p{N}_+-]+(?:[.:][\p{L}\p{M}\p{N}_+-]+)*)/gu;

function hasChildren(node: Node): node is Parent {
  return 'children' in node;
}

export function remarkMessageSkills(skills: readonly SkillReference[]) {
  return (tree: Root, file: VFile) => {
    const source = String(file.value);
    const paths = new Map<string, string | null>();
    for (const { name, path } of skills) {
      paths.set(name, !paths.has(name) || paths.get(name) === path ? path : null);
    }
    const occurrences = new Map<string, number>();
    for (const match of source.matchAll(skillTokens)) {
      if (!paths.has(match[1])) continue;
      occurrences.set(match[1], occurrences.has(match[1]) ? -1 : match.index);
    }

    const visit = (parent: Parent) => {
      // Inline HTML can enclose separate text nodes in Markdown.
      if (parent.children.some(child => child.type === 'html')) return;
      parent.children = parent.children.flatMap((node): Node[] => {
        if (literalNodes.has(node.type)) return [node];
        if (hasChildren(node)) visit(node);
        if (node.type !== 'text') return [node];

        const { value, position } = node as Text;
        const start = position?.start.offset;
        const end = position?.end.offset;
        if (start === undefined || end === undefined || source.slice(start, end) !== value) return [node];

        const children: Node[] = [];
        let cursor = 0;
        for (const match of value.matchAll(skillTokens)) {
          const [, name] = match;
          const offset = start + match.index;
          const path = paths.get(name)?.replace(/^[a-z]:[\\/].*/i, absolute => '/'+absolute.replaceAll('\\', '/'));
          if (!path?.startsWith('/') || path.startsWith('//') || !/\/SKILL\.md$/i.test(path) ||
              /[\p{Cc}\p{Cs}]/u.test(path) || occurrences.get(name) !== offset) continue;
          if (/[\p{L}\p{M}\p{N}_$\\]$/u.test(source.slice(0, offset))) continue;
          if (match.index > cursor) children.push({ type: 'text', value: value.slice(cursor, match.index) } as Text);
          const link: Link = {
            type: 'link',
            url: `file://${path.split('/').map(encodeURIComponent).join('/')}`,
            data: { hProperties: { dataMessageSkill: true } },
            children: [{ type: 'text', value: match[0] }],
          };
          children.push(link);
          cursor = match.index + match[0].length;
        }
        if (!cursor) return [node];
        if (cursor < value.length) children.push({ type: 'text', value: value.slice(cursor) } as Text);
        return children;
      });
    };
    visit(tree);
  };
}
