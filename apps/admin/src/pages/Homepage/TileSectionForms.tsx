import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { api, imageUrl } from '../../lib/api';
import { guideImageUrl, type FabricGuide } from '../FabricGuides/shared';

// "Shop by fabric" and "Shop by occasion" homepage sections.

export interface FabricTilesPayload {
  heading: string;
  subheading?: string;
  /** Guide slugs to show; empty or absent: every fabric that has products. */
  fabrics?: string[];
}

export interface OccasionTile { tag_id: string; label?: string; image?: string | null }
export interface OccasionTilesPayload {
  heading: string;
  subheading?: string;
  tiles: OccasionTile[];
}

interface TagItem { id: string; value: string; group_name: string; product_count?: number }
interface TagGroupData { label: string; is_filter: boolean; tags: TagItem[] }

const inputCls = 'w-full border border-gray-200 rounded-md px-3 py-2 text-sm focus:ring-2 focus:ring-kb-teal/30 focus:border-kb-teal outline-none';

function HeadingFields({ heading, subheading, setHeading, setSubheading, placeholder }: {
  heading: string; subheading: string; placeholder: string;
  setHeading: (v: string) => void; setSubheading: (v: string) => void;
}) {
  return (
    <>
      <div>
        <label className="block text-xs text-kb-muted mb-1">Heading *</label>
        <input value={heading} onChange={(e) => setHeading(e.target.value)} className={inputCls} placeholder={placeholder} required />
      </div>
      <div>
        <label className="block text-xs text-kb-muted mb-1">Line under the heading</label>
        <input value={subheading} onChange={(e) => setSubheading(e.target.value)} className={inputCls} placeholder="Optional" />
      </div>
    </>
  );
}

function SaveButton({ isSaving }: { isSaving: boolean }) {
  return (
    <button type="submit" disabled={isSaving}
      className="w-full px-4 py-2.5 bg-kb-teal text-white text-sm font-medium rounded-lg hover:opacity-90 disabled:opacity-50">
      {isSaving ? 'Saving…' : 'Save Block'}
    </button>
  );
}

const liveCount = (g: FabricGuide) => (g.categories ?? []).reduce((n, c) => n + c.live_products, 0);

// ── Shop by fabric ────────────────────────────────────────────────────────────

export function FabricTilesForm({ defaultValues, onSave, isSaving }: {
  defaultValues: Partial<FabricTilesPayload>;
  onSave: (payload: FabricTilesPayload) => void;
  isSaving: boolean;
}) {
  const [heading, setHeading] = useState(defaultValues.heading ?? 'Shop by fabric');
  const [subheading, setSubheading] = useState(defaultValues.subheading ?? '');
  const [picked, setPicked] = useState<string[]>(defaultValues.fabrics ?? []);
  const [mode, setMode] = useState<'all' | 'pick'>(picked.length ? 'pick' : 'all');

  const { data: guides = [], isLoading } = useQuery<FabricGuide[]>({
    queryKey: ['admin-fabric-guides'],
    queryFn: () => api.get('/admin/fabric-guides').then((r) => r.data.data ?? []),
  });
  const shown = guides.filter((g) => g.is_active);

  const toggle = (slug: string) =>
    setPicked((p) => (p.includes(slug) ? p.filter((s) => s !== slug) : [...p, slug]));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'pick' && picked.length === 0) { toast.error('Pick at least one fabric'); return; }
    onSave({ heading: heading.trim(), subheading: subheading.trim() || undefined, fabrics: mode === 'pick' ? picked : [] });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <HeadingFields heading={heading} subheading={subheading} setHeading={setHeading}
        setSubheading={setSubheading} placeholder="Shop by fabric" />

      <div>
        <label className="block text-xs text-kb-muted mb-2">Fabrics</label>
        <div className="flex gap-1.5 mb-2">
          {([['all', 'All with products'], ['pick', 'Choose']] as const).map(([v, label]) => (
            <button key={v} type="button" onClick={() => setMode(v)}
              className={['px-2.5 py-1 text-xs rounded-md border transition-colors',
                mode === v ? 'border-kb-teal bg-teal-50 text-kb-teal font-medium' : 'border-gray-200 text-kb-muted hover:border-gray-300'].join(' ')}>
              {label}
            </button>
          ))}
        </div>
        <p className="text-xs text-kb-muted mb-2">
          Each tile uses the fabric guide's picture and opens that fabric's shop page, in the order set
          under Fabric guides. A fabric with no products on sale is left out until it has some.
        </p>
        {isLoading ? (
          <p className="text-xs text-kb-muted">Loading fabrics…</p>
        ) : (
          <ul className="divide-y divide-gray-50 border border-gray-100 rounded-lg">
            {shown.map((g) => {
              const n = liveCount(g);
              const on = mode === 'all' ? n > 0 : picked.includes(g.slug);
              return (
                <li key={g.id}>
                  <label className={`flex items-center gap-3 px-3 py-2 ${mode === 'pick' ? 'cursor-pointer hover:bg-gray-50' : ''}`}>
                    {mode === 'pick' && (
                      <input type="checkbox" checked={picked.includes(g.slug)} onChange={() => toggle(g.slug)}
                        className="accent-kb-teal" aria-label={g.name} />
                    )}
                    {g.image ? (
                      <img src={guideImageUrl(g.image)} alt="" className="w-8 h-8 rounded-full object-cover border border-gray-100" />
                    ) : (
                      <span className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-xs text-kb-muted">{g.name[0]}</span>
                    )}
                    <span className={`flex-1 text-sm ${on ? 'text-kb-charcoal' : 'text-kb-muted'}`}>{g.name}</span>
                    <span className={`text-xs ${n > 0 ? 'text-kb-muted' : 'text-amber-600'}`}>
                      {n > 0 ? `${n} live` : 'No products: hidden'}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <SaveButton isSaving={isSaving} />
    </form>
  );
}

// ── Shop by occasion ─────────────────────────────────────────────────────────

function TilePicture({ path, onChange }: { path?: string | null; onChange: (path: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const upload = async (file: File) => {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('image', file);
      const res = await api.post<{ data: { path: string } }>('/admin/homepage/tile-image', fd,
        { headers: { 'Content-Type': 'multipart/form-data' } });
      onChange(res.data.data.path);
    } catch {
      toast.error('Upload failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col items-center gap-1 w-12 flex-shrink-0">
      <button type="button" onClick={() => input.current?.click()} disabled={busy}
        title={path ? 'Change picture' : 'Add a picture'}
        className="relative w-12 h-[60px] flex-shrink-0 rounded-md border border-dashed border-gray-300 overflow-hidden hover:border-kb-teal disabled:opacity-50">
        {path ? (
          <img src={imageUrl(path)} alt="" className="absolute inset-0 w-full h-full object-cover" />
        ) : (
          <span className="text-[10px] leading-tight text-kb-muted">{busy ? '…' : '+ Photo'}</span>
        )}
      </button>
      <input ref={input} type="file" accept="image/*" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
      {path && (
        <button type="button" onClick={() => onChange(null)} className="text-[11px] text-kb-muted hover:text-kb-error">
          Remove
        </button>
      )}
    </div>
  );
}

export function OccasionTilesForm({ defaultValues, onSave, isSaving, tagsData }: {
  defaultValues: Partial<OccasionTilesPayload>;
  onSave: (payload: OccasionTilesPayload) => void;
  isSaving: boolean;
  tagsData: Record<string, TagGroupData>;
}) {
  const [heading, setHeading] = useState(defaultValues.heading ?? 'Shop by occasion');
  const [subheading, setSubheading] = useState(defaultValues.subheading ?? '');
  const [tiles, setTiles] = useState<OccasionTile[]>(defaultValues.tiles ?? []);

  // The shop can only filter by filter groups, so only their tags can be tiles.
  const groups = Object.entries(tagsData).filter(([, g]) => g.is_filter);
  const tagById = new Map(groups.flatMap(([, g]) => g.tags.map((t) => [t.id, t] as const)));
  const used = new Set(tiles.map((t) => t.tag_id));
  const defaultGroup = groups.find(([name]) => name === 'occasion') ?? groups[0];
  const nextTag = defaultGroup?.[1].tags.find((t) => !used.has(t.id))
    ?? groups.flatMap(([, g]) => g.tags).find((t) => !used.has(t.id));

  const update = (i: number, patch: Partial<OccasionTile>) =>
    setTiles((ts) => ts.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const move = (i: number, d: -1 | 1) => setTiles((ts) => {
    const next = [...ts];
    const j = i + d;
    if (j < 0 || j >= next.length) return ts;
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = tiles
      .filter((t) => tagById.has(t.tag_id))
      .map((t) => ({ tag_id: t.tag_id, ...(t.label?.trim() ? { label: t.label.trim() } : {}), ...(t.image ? { image: t.image } : {}) }));
    if (clean.length === 0) { toast.error('Add at least one tile'); return; }
    onSave({ heading: heading.trim(), subheading: subheading.trim() || undefined, tiles: clean });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <HeadingFields heading={heading} subheading={subheading} setHeading={setHeading}
        setSubheading={setSubheading} placeholder="Shop by occasion" />

      <div>
        <label className="block text-xs text-kb-muted mb-1">Tiles</label>
        <p className="text-xs text-kb-muted mb-2">
          Each tile opens the shop filtered by its tag. Without a picture of its own, a tile uses the
          newest product's photo. A tag with no products on sale is left out until it has some.
        </p>
        <ul className="space-y-2">
          {tiles.map((t, i) => {
            const tag = tagById.get(t.tag_id);
            const n = tag?.product_count ?? 0;
            return (
              <li key={`${t.tag_id}-${i}`} className="flex items-start gap-2 border border-gray-100 rounded-lg p-2">
                <div className="flex flex-col gap-0.5 pt-1">
                  <button type="button" onClick={() => move(i, -1)} disabled={i === 0} title="Move up"
                    className="p-0.5 rounded hover:bg-gray-100 text-kb-muted disabled:opacity-30 text-xs">↑</button>
                  <button type="button" onClick={() => move(i, 1)} disabled={i === tiles.length - 1} title="Move down"
                    className="p-0.5 rounded hover:bg-gray-100 text-kb-muted disabled:opacity-30 text-xs">↓</button>
                </div>
                <TilePicture path={t.image} onChange={(image) => update(i, { image })} />
                <div className="flex-1 min-w-0 space-y-1.5">
                  <select value={t.tag_id} onChange={(e) => update(i, { tag_id: e.target.value })} className={inputCls}
                    aria-label="Tag">
                    {!tag && <option value={t.tag_id}>(tag removed)</option>}
                    {groups.map(([name, g]) => (
                      <optgroup key={name} label={g.label}>
                        {g.tags.map((o) => (
                          <option key={o.id} value={o.id} disabled={o.id !== t.tag_id && used.has(o.id)}>{o.value}</option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <input value={t.label ?? ''} onChange={(e) => update(i, { label: e.target.value })}
                    className={inputCls} placeholder={tag ? `Label (default: ${tag.value})` : 'Label'} aria-label="Label" />
                  <p className={`text-xs ${!tag ? 'text-kb-error' : n > 0 ? 'text-kb-muted' : 'text-amber-600'}`}>
                    {!tag ? 'This tag no longer exists: it is dropped on save' : n > 0 ? `${n} live` : 'No products: hidden'}
                  </p>
                </div>
                <button type="button" onClick={() => setTiles((ts) => ts.filter((_, j) => j !== i))}
                  className="text-xs text-kb-error hover:underline pt-1">Del</button>
              </li>
            );
          })}
        </ul>
        {nextTag && (
          <button type="button" onClick={() => setTiles((ts) => [...ts, { tag_id: nextTag.id }])}
            className="mt-2 text-xs text-kb-teal hover:underline">
            + Add tile
          </button>
        )}
      </div>

      <SaveButton isSaving={isSaving} />
    </form>
  );
}
