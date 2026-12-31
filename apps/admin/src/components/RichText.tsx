import { Fragment, type ReactNode } from 'react';

// Preview of wording written in Settings (the exchange policy and its
// lines). A little formatting only: "## " a heading, "- " or "1. " a list
// item, **bold**, [words](link); a blank line ends a paragraph. Nothing is
// inserted as HTML. A copy of the shop's apps/web/components/ui/RichText.tsx,
// so the preview matches the shop: change both together.

const SAFE_LINK = /^(https?:\/\/|mailto:|tel:|\/)/;

/** **bold** and [words](link) within one line. */
export function RichInline({ text, linkClassName = 'text-kb-teal underline' }: { text: string; linkClassName?: string }) {
  const out: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) {
      out.push(<strong key={m.index}>{m[1]}</strong>);
    } else if (SAFE_LINK.test(m[3])) {
      const external = /^https?:/.test(m[3]);
      out.push(
        <a key={m.index} href={m[3]} className={linkClassName}
          {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{m[2]}</a>,
      );
    } else {
      out.push(m[2]);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out.map((x, i) => <Fragment key={i}>{x}</Fragment>)}</>;
}

type Block =
  | { kind: 'h'; text: string }
  | { kind: 'p'; lines: string[] }
  | { kind: 'ul' | 'ol'; items: string[] };

export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let cur: Block | null = null;
  const close = () => { if (cur) blocks.push(cur); cur = null; };
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (!line) { close(); continue; }
    const h = /^#{2,3}\s+(.*)$/.exec(line);
    const ul = /^[-*•]\s+(.*)$/.exec(line);
    const ol = /^\d+[.)]\s+(.*)$/.exec(line);
    if (h) { close(); blocks.push({ kind: 'h', text: h[1] }); continue; }
    const kind = ul ? 'ul' : ol ? 'ol' : null;
    if (kind) {
      if (!cur || cur.kind !== kind) { close(); cur = { kind, items: [] }; }
      (cur as { items: string[] }).items.push((ul ?? ol)![1]);
      continue;
    }
    if (!cur || cur.kind !== 'p') { close(); cur = { kind: 'p', lines: [] }; }
    (cur as { lines: string[] }).lines.push(line);
  }
  close();
  return blocks;
}

function BlockView({ b }: { b: Block }) {
  if (b.kind === 'p') return <p><RichInline text={b.lines.join(' ')} /></p>;
  const items = b.kind === 'h' ? [] : b.items;
  const List = b.kind === 'ol' ? 'ol' : 'ul';
  return (
    <List className={`${b.kind === 'ol' ? 'list-decimal' : 'list-disc'} pl-5 space-y-1`}>
      {items.map((t, i) => <li key={i}><RichInline text={t} /></li>)}
    </List>
  );
}

/** Wording in sections: each heading with what follows it. */
export default function RichText({ text, className = 'space-y-4' }: { text: string; className?: string }) {
  const sections: Array<{ heading: string | null; blocks: Block[] }> = [{ heading: null, blocks: [] }];
  for (const b of parseBlocks(text)) {
    if (b.kind === 'h') sections.push({ heading: b.text, blocks: [] });
    else sections[sections.length - 1].blocks.push(b);
  }
  return (
    <div className={className}>
      {sections.filter((s) => s.heading || s.blocks.length).map((s, i) => (
        <div key={i} className="space-y-2">
          {s.heading && <h3 className="font-sans text-[15px] leading-snug font-semibold text-kb-charcoal"><RichInline text={s.heading} /></h3>}
          {s.blocks.map((b, j) => <BlockView key={j} b={b} />)}
        </div>
      ))}
    </div>
  );
}
