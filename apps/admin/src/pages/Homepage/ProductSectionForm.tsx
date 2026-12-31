import { useState, useEffect, useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { api, imageUrl } from '../../lib/api';
import ImageDropzone from './ImageDropzone';
import { EditorButtons, FieldGroup, FieldsAndPreview, PreviewPane, WideEditor, displayFont, type Device } from './WideEditor';

/**
 * A homepage product section and where its products come from:
 *   filter  — any mix of categories, collections, tags (any group) and badges.
 *             Within one kind any may match; across kinds all must, like the
 *             shop filters. E.g. Suits + Sarees with Silk = silk suits and
 *             silk sarees.
 *   picked  — products chosen one by one, shown in that order.
 *   latest  — newest products.
 * 'collection' and 'tag_filter' are the older single-source kinds; the
 * storefront still shows them, and this form opens them as 'filter'.
 */
export interface SectionFilter {
  categories?: string[];   // slugs
  collections?: string[];  // slugs
  tags?: string[];         // tag ids
  badges?: string[];       // badge names
  on_sale?: boolean;
  in_stock?: boolean;
}

export interface ProductSectionPayload {
  heading: string;
  source_type?: 'filter' | 'picked' | 'latest' | 'collection' | 'tag_filter';
  filter?: SectionFilter;
  sort?: string;
  product_ids?: string[];
  /** Short description of the source for the block list, made on save. */
  source_label?: string;
  // Older single-source fields, read when converting.
  source_id?: string;
  collection_slug?: string;
  tag_group?: string;
  tag_value?: string;
  editorial_text?: string;
  limit?: number;
  view_all_url?: string;
  show_view_all?: boolean;
  layout?: 'grid' | 'asymmetric' | 'row' | 'spotlight';
  /** Optional picture shown above the products, with the heading, the
   *  editorial text and a button to the View All link: one unit, so the
   *  picture's link always matches the products under it. */
  image_desktop?: string | null;
  /** Side of the picture the text sits on, on wider screens. */
  text_side?: 'left' | 'right';
  /** Part of the picture kept in view when phones crop it. */
  image_focus?: 'left' | 'center' | 'right';
  cta_label?: string;
}

interface Named { id: string; name: string; slug: string }
interface Category extends Named { parent_id?: string | null }
interface TagGroup { label: string; is_filter: boolean; tags: Array<{ id: string; value: string; group_name: string }> }
interface Badge { id: string; name: string; hex_color?: string; text_color?: string }
interface PickedProduct { id: string; name: string }

type Layout = 'grid' | 'asymmetric' | 'row' | 'spotlight';

interface FormValues { heading: string; editorial_text: string; view_all_url: string; cta_label: string }

const inputCls = 'w-full border border-gray-200 rounded-md px-3 py-2 text-sm focus:ring-2 focus:ring-kb-teal/30 focus:border-kb-teal outline-none';

const SORTS = [
  { value: 'newest',       label: 'Newest first' },
  { value: 'price_asc',    label: 'Price: low to high' },
  { value: 'price_desc',   label: 'Price: high to low' },
  { value: 'discount_pct', label: 'Biggest discount' },
];

const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

function Chips<T>({ items, selected, onToggle, keyOf, labelOf, indentOf }: {
  items: T[];
  selected: string[];
  onToggle: (key: string) => void;
  keyOf: (t: T) => string;
  labelOf: (t: T) => string;
  indentOf?: (t: T) => boolean;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((t) => {
        const k = keyOf(t);
        const on = selected.includes(k);
        return (
          <button
            key={k}
            type="button"
            onClick={() => onToggle(k)}
            className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${
              on ? 'bg-kb-teal text-white border-kb-teal' : 'bg-white text-kb-muted border-gray-200 hover:border-kb-teal hover:text-kb-teal'
            }`}
          >
            {indentOf?.(t) ? '↳ ' : ''}{labelOf(t)}
          </button>
        );
      })}
    </div>
  );
}

function FilterRow({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs font-medium text-kb-charcoal mb-1.5">{title}</p>
      {children}
    </div>
  );
}

export default function ProductSectionForm({
  defaultValues,
  onSave,
  blockId,
  isSaving,
  collections,
  tagsData,
  categories,
  title,
  onClose,
}: {
  title: string;
  onClose: () => void;
  defaultValues: Partial<ProductSectionPayload>;
  onSave: (payload: ProductSectionPayload, pendingImage?: File) => void;
  blockId: string | null;
  isSaving: boolean;
  collections: Array<Named & { product_count?: number }>;
  tagsData: Record<string, TagGroup>;
  categories: Category[];
}) {
  const { register, handleSubmit, setValue, watch } = useForm<FormValues>({
    defaultValues: {
      heading:        defaultValues.heading        ?? '',
      editorial_text: defaultValues.editorial_text ?? '',
      view_all_url:   defaultValues.view_all_url   ?? '',
      cta_label:      defaultValues.cta_label      ?? '',
    },
  });
  const [image, setImage]               = useState<string | null>(defaultValues.image_desktop ?? null);
  const [pendingImage, setPendingImage] = useState<File | undefined>();
  const [textSide, setTextSide]         = useState<'left' | 'right'>(defaultValues.text_side ?? 'left');
  const [imageFocus, setImageFocus]     = useState<'left' | 'center' | 'right'>(defaultValues.image_focus ?? 'center');
  const hasImage = !!image || !!pendingImage;

  const { data: badges = [] } = useQuery<Badge[]>({
    queryKey: ['admin-badges'],
    queryFn: () => api.get('/admin/badges').then((r) => r.data.data ?? []),
    staleTime: 5 * 60 * 1000,
  });

  // Open older single-source sections as a filter with that one thing in it.
  const initialFilter = useMemo<SectionFilter>(() => {
    const d = defaultValues;
    if (d.source_type === 'filter') return d.filter ?? {};
    if (d.source_type === 'tag_filter' && d.tag_group && d.tag_value) {
      const tag = tagsData[d.tag_group]?.tags.find((t) => t.value === d.tag_value);
      return tag ? { tags: [tag.id] } : {};
    }
    if (d.source_type === 'collection' || (!d.source_type && d.collection_slug)) {
      const slug = collections.find((c) => c.id === d.source_id)?.slug ?? d.collection_slug;
      return slug ? { collections: [slug] } : {};
    }
    return {};
  }, [defaultValues, tagsData, collections]);

  const [sourceType, setSourceType] = useState<'filter' | 'picked' | 'latest'>(
    defaultValues.source_type === 'latest' || defaultValues.source_type === 'picked' ? defaultValues.source_type : 'filter'
  );
  const [cats, setCats]       = useState<string[]>(initialFilter.categories ?? []);
  const [cols, setCols]       = useState<string[]>(initialFilter.collections ?? []);
  const [tagIds, setTagIds]   = useState<string[]>(initialFilter.tags ?? []);
  const [badgeNames, setBadgeNames] = useState<string[]>(initialFilter.badges ?? []);
  const [onSale, setOnSale]   = useState<boolean>(initialFilter.on_sale ?? false);
  const [inStock, setInStock] = useState<boolean>(initialFilter.in_stock ?? false);
  const [sort, setSort]       = useState<string>(defaultValues.sort ?? 'newest');
  const [picked, setPicked]   = useState<PickedProduct[]>([]);
  const [search, setSearch]   = useState('');
  const [limit, setLimit]     = useState<number>(defaultValues.limit ?? 8);
  const [showViewAll, setShowViewAll] = useState<boolean>(defaultValues.show_view_all ?? true);
  const [layout, setLayout]   = useState<Layout>(defaultValues.layout ?? 'grid');

  // Names for hand-picked products saved earlier.
  useEffect(() => {
    const ids = defaultValues.product_ids ?? [];
    if (ids.length === 0) return;
    api.get('/products', { params: { ids: ids.join(',') } }).then((r) => {
      const byId = new Map((r.data.data as PickedProduct[]).map((p) => [p.id, p]));
      setPicked(ids.map((id) => byId.get(id) ?? { id, name: 'No longer live' }));
    }).catch(() => setPicked(ids.map((id) => ({ id, name: id.slice(0, 8) }))));
  }, [defaultValues.product_ids]);

  const filter: SectionFilter = {
    ...(cats.length ? { categories: cats } : {}),
    ...(cols.length ? { collections: cols } : {}),
    ...(tagIds.length ? { tags: tagIds } : {}),
    ...(badgeNames.length ? { badges: badgeNames } : {}),
    ...(onSale ? { on_sale: true } : {}),
    ...(inStock ? { in_stock: true } : {}),
  };
  const filterKey = JSON.stringify(filter);

  // Live count of products the filter matches (live products only).
  const [matchCount, setMatchCount] = useState<number | null>(null);
  useEffect(() => {
    if (sourceType !== 'filter') return;
    const t = setTimeout(() => {
      const f: SectionFilter = JSON.parse(filterKey);
      const params: Record<string, string> = { limit: '1' };
      if (f.categories)  params.category   = f.categories.join(',');
      if (f.collections) params.collection = f.collections.join(',');
      if (f.tags)        params.tags       = f.tags.join(',');
      if (f.badges)      params.badge      = f.badges.join(',');
      if (f.on_sale)     params.on_sale    = 'true';
      if (f.in_stock)    params.in_stock   = 'true';
      api.get('/products', { params }).then((r) => setMatchCount(r.data.meta?.total ?? r.data.data.length))
        .catch(() => setMatchCount(null));
    }, 300);
    return () => clearTimeout(t);
  }, [sourceType, filterKey]);

  const { data: searchResults = [] } = useQuery<PickedProduct[]>({
    queryKey: ['section-product-search', search],
    queryFn: () => api.get('/admin/products', { params: { q: search, status: 'active', limit: 10 } })
      .then((r) => r.data.data as PickedProduct[]),
    enabled: sourceType === 'picked' && search.trim().length >= 2,
  });

  // Tags by id, for labels and the shop link.
  const tagById = useMemo(() => {
    const m = new Map<string, { group: string; value: string; is_filter: boolean }>();
    for (const [group, g] of Object.entries(tagsData)) for (const t of g.tags) m.set(t.id, { group, value: t.value, is_filter: g.is_filter });
    return m;
  }, [tagsData]);

  // Categories in tree order: each parent followed by its children.
  const orderedCats = useMemo(() => {
    const kids = new Map<string | null, Category[]>();
    for (const c of categories) kids.set(c.parent_id ?? null, [...(kids.get(c.parent_id ?? null) ?? []), c]);
    const out: Array<Category & { depth: number }> = [];
    const walk = (parent: string | null, depth: number) => {
      for (const c of kids.get(parent) ?? []) { out.push({ ...c, depth }); walk(c.id, depth + 1); }
    };
    walk(null, 0);
    return out;
  }, [categories]);

  // "View all" goes to the shop with the same filter, where the shop can show it.
  useEffect(() => {
    if (sourceType === 'latest') { setValue('view_all_url', '/shop?sort=newest'); return; }
    if (sourceType !== 'filter') return;
    const f: SectionFilter = JSON.parse(filterKey);
    const q = new URLSearchParams();
    if (f.categories)  q.set('category', f.categories.join(','));
    if (f.collections) q.set('collection', f.collections.join(','));
    const byGroup = new Map<string, string[]>();
    for (const id of f.tags ?? []) {
      const t = tagById.get(id);
      if (t?.is_filter) byGroup.set(t.group, [...(byGroup.get(t.group) ?? []), t.value]);
    }
    for (const [g, vals] of byGroup) q.set(g, vals.join(','));
    if (f.badges)   q.set('badge', f.badges.join(','));
    if (f.on_sale)  q.set('on_sale', 'true');
    if (f.in_stock) q.set('in_stock', 'true');
    if (sort !== 'newest') q.set('sort', sort);
    setValue('view_all_url', `/shop${q.toString() ? `?${q}` : ''}`);
  }, [sourceType, filterKey, sort, tagById, setValue]);

  const sourceLabel = (): string => {
    if (sourceType === 'latest') return 'Latest arrivals';
    if (sourceType === 'picked') return `${picked.length} hand-picked`;
    const parts = [
      cats.map((s) => categories.find((c) => c.slug === s)?.name ?? s).join(', '),
      cols.map((s) => collections.find((c) => c.slug === s)?.name ?? s).join(', '),
      tagIds.map((id) => tagById.get(id)?.value ?? '').filter(Boolean).join(', '),
      badgeNames.join(', '),
      onSale ? 'On sale' : '',
      inStock ? 'In stock' : '',
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : 'All products';
  };

  const onSubmit = (values: FormValues) => {
    onSave({
      image_desktop:  image,
      text_side:      textSide,
      image_focus:    imageFocus,
      cta_label:      values.cta_label.trim() || undefined,
      heading:        values.heading,
      source_type:    sourceType,
      filter:         sourceType === 'filter' ? filter : undefined,
      sort:           sourceType === 'filter' ? sort : undefined,
      product_ids:    sourceType === 'picked' ? picked.map((p) => p.id) : undefined,
      source_label:   sourceLabel(),
      editorial_text: values.editorial_text || undefined,
      limit:          layout === 'asymmetric' ? 5 : layout === 'spotlight' ? 1 : limit,
      view_all_url:   showViewAll ? (values.view_all_url || undefined) : undefined,
      show_view_all:  showViewAll,
      layout,
    }, pendingImage);
  };

  const tagGroups = Object.entries(tagsData).filter(([, g]) => g.tags.length > 0);

  // ── Preview: the products this section would show now ──
  const [device, setDevice] = useState<Device>('desktop');
  const shownLimit = layout === 'asymmetric' ? 5 : layout === 'spotlight' ? 1 : limit;
  const previewParams = useMemo(() => {
    if (sourceType === 'picked') return picked.length ? { ids: picked.map((x) => x.id).join(',') } : null;
    if (sourceType === 'latest') return { sort: 'newest', limit: String(shownLimit) };
    const f: SectionFilter = JSON.parse(filterKey);
    const params: Record<string, string> = { sort, limit: String(shownLimit) };
    if (f.categories)  params.category   = f.categories.join(',');
    if (f.collections) params.collection = f.collections.join(',');
    if (f.tags)        params.tags       = f.tags.join(',');
    if (f.badges)      params.badge      = f.badges.join(',');
    if (f.on_sale)     params.on_sale    = 'true';
    if (f.in_stock)    params.in_stock   = 'true';
    return params;
  }, [sourceType, picked, filterKey, sort, shownLimit]);
  const { data: previewProducts = [] } = useQuery<PreviewProduct[]>({
    queryKey: ['section-preview', previewParams],
    queryFn: () => api.get('/products', { params: previewParams }).then((r) => (r.data.data ?? []) as PreviewProduct[]),
    enabled: !!previewParams,
    staleTime: 30 * 1000,
  });
  const products = (sourceType === 'picked'
    ? picked.map((x) => previewProducts.find((p) => p.id === x.id)).filter((p): p is PreviewProduct => !!p)
    : previewProducts).slice(0, shownLimit);

  const pendingUrl = useMemo(() => (pendingImage ? URL.createObjectURL(pendingImage) : null), [pendingImage]);
  const pictureUrl = pendingUrl ?? (image ? imageUrl(image) : null);
  const heading = watch('heading');
  const editorial = watch('editorial_text');
  const ctaLabel = watch('cta_label');

  const initial = useRef(JSON.stringify({ sourceType, cats, cols, tagIds, badgeNames, onSale, inStock, sort, limit, showViewAll, layout, textSide, imageFocus, image, heading, editorial, ctaLabel }));
  const close = () => {
    const now = JSON.stringify({ sourceType, cats, cols, tagIds, badgeNames, onSale, inStock, sort, limit, showViewAll, layout, textSide, imageFocus, image, heading, editorial, ctaLabel });
    if ((now !== initial.current || pendingImage) && !confirm('Discard your changes to this section?')) return;
    onClose();
  };

  const whatItShows = (
    <>
      <FieldGroup title="Which products">
        <div className="grid grid-cols-3 gap-2">
          {([
            { value: 'filter', label: 'Matching',        desc: 'Categories, collections, tags…' },
            { value: 'picked', label: 'Hand-picked',     desc: 'Choose them one by one' },
            { value: 'latest', label: 'Latest arrivals', desc: 'Newest products' },
          ] as const).map((st) => (
            <button
              key={st.value}
              type="button"
              onClick={() => setSourceType(st.value)}
              className={[
                'py-3 px-3 rounded-lg border text-left transition-colors',
                sourceType === st.value ? 'border-kb-teal bg-teal-50 text-kb-teal' : 'border-gray-200 text-kb-muted hover:border-gray-300',
              ].join(' ')}
            >
              <div className="text-sm font-medium">{st.label}</div>
              <div className="text-xs mt-0.5 opacity-70">{st.desc}</div>
            </button>
          ))}
        </div>

        {sourceType === 'filter' && (
          <div className="space-y-3">
            <p className="text-xs text-kb-muted">
              Pick as many as you like. Within a row any can match; across rows all must
              (Suits + Sarees with Silk shows silk suits and silk sarees). Nothing picked shows all products.
            </p>
            {orderedCats.length > 0 && (
              <FilterRow title="Categories (includes their subcategories)">
                <Chips items={orderedCats} selected={cats} onToggle={(k) => setCats((l) => toggle(l, k))}
                  keyOf={(c) => c.slug} labelOf={(c) => c.name} indentOf={(c) => c.depth > 0} />
              </FilterRow>
            )}
            {collections.length > 0 && (
              <FilterRow title="Collections">
                <Chips items={collections} selected={cols} onToggle={(k) => setCols((l) => toggle(l, k))}
                  keyOf={(c) => c.slug} labelOf={(c) => c.name} />
              </FilterRow>
            )}
            {tagGroups.map(([group, g]) => (
              <FilterRow key={group} title={g.label || group}>
                <Chips items={g.tags} selected={tagIds} onToggle={(k) => setTagIds((l) => toggle(l, k))}
                  keyOf={(t) => t.id} labelOf={(t) => t.value} />
              </FilterRow>
            ))}
            {badges.length > 0 && (
              <FilterRow title="Badges">
                <Chips items={badges} selected={badgeNames} onToggle={(k) => setBadgeNames((l) => toggle(l, k))}
                  keyOf={(b) => b.name} labelOf={(b) => b.name} />
              </FilterRow>
            )}
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-1.5 text-sm text-kb-charcoal cursor-pointer">
                <input type="checkbox" checked={onSale} onChange={(e) => setOnSale(e.target.checked)} className="accent-kb-teal" />
                On sale only
              </label>
              <label className="flex items-center gap-1.5 text-sm text-kb-charcoal cursor-pointer">
                <input type="checkbox" checked={inStock} onChange={(e) => setInStock(e.target.checked)} className="accent-kb-teal" />
                In stock only
              </label>
              <select value={sort} onChange={(e) => setSort(e.target.value)} className="border border-gray-200 rounded-md px-2 py-1 text-sm">
                {SORTS.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
              </select>
            </div>
            <p className={`text-sm font-medium ${matchCount === 0 ? 'text-kb-error' : 'text-kb-teal'}`}>
              {matchCount === null ? 'Counting…' : `${matchCount} live product${matchCount === 1 ? '' : 's'} match`}
            </p>
          </div>
        )}

        {sourceType === 'picked' && (
          <div className="space-y-3">
            <input value={search} onChange={(e) => setSearch(e.target.value)} className={inputCls} placeholder="Search live products by name…" />
            {search.trim().length >= 2 && (
              <ul className="max-h-48 overflow-y-auto divide-y divide-gray-100 border border-gray-100 rounded-md">
                {searchResults.filter((r) => !picked.some((x) => x.id === r.id)).map((r) => (
                  <li key={r.id} className="flex items-center justify-between px-3 py-1.5 text-sm">
                    <span className="truncate">{r.name}</span>
                    <button type="button" onClick={() => setPicked((l) => [...l, { id: r.id, name: r.name }])}
                      className="text-xs font-medium text-kb-teal hover:underline flex-shrink-0 ml-2">Add</button>
                  </li>
                ))}
                {searchResults.length === 0 && <li className="px-3 py-2 text-xs text-kb-muted">No live products found</li>}
              </ul>
            )}
            {picked.length === 0 ? (
              <p className="text-xs text-kb-muted">No products yet. Search above and add them; they show in this order.</p>
            ) : (
              <ol className="space-y-1">
                {picked.map((x, i) => (
                  <li key={x.id} className="flex items-center gap-2 text-sm bg-gray-50 rounded-md px-2 py-1">
                    <span className="text-xs text-kb-muted w-4">{i + 1}</span>
                    <span className="flex-1 truncate">{x.name}</span>
                    <button type="button" disabled={i === 0} aria-label="Move up"
                      onClick={() => setPicked((l) => { const n = [...l]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n; })}
                      className="px-1 text-kb-muted disabled:opacity-30">↑</button>
                    <button type="button" disabled={i === picked.length - 1} aria-label="Move down"
                      onClick={() => setPicked((l) => { const n = [...l]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; return n; })}
                      className="px-1 text-kb-muted disabled:opacity-30">↓</button>
                    <button type="button" aria-label="Remove" onClick={() => setPicked((l) => l.filter((y) => y.id !== x.id))}
                      className="px-1 text-kb-error">✕</button>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
      </FieldGroup>

      <FieldGroup title="View All link">
        <label className="flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" checked={showViewAll} onChange={(e) => setShowViewAll(e.target.checked)} className="accent-kb-teal" />
          <span className="text-sm text-kb-charcoal">Show a View All link</span>
        </label>
        {showViewAll && <input {...register('view_all_url')} className={inputCls} placeholder="/shop?category=suits" />}
        <p className="text-[11px] text-kb-muted">Filled in for you from the products above; change it if you like.</p>
      </FieldGroup>
    </>
  );

  const howItLooks = (
    <>
      <FieldGroup title="Text">
        <div>
          <label className="block text-xs text-kb-muted mb-1">Section Heading *</label>
          <input {...register('heading', { required: true })} className={inputCls} placeholder="Featured Silks" />
        </div>
        <div>
          <label className="block text-xs text-kb-muted mb-1">Text under the heading (optional)</label>
          <textarea {...register('editorial_text')} rows={2} className={inputCls} placeholder="A line or two about these pieces…" />
        </div>
      </FieldGroup>

      <FieldGroup title="Layout">
        <div className="grid grid-cols-2 gap-2">
          {([
            { value: 'grid',       label: 'Grid',          desc: 'Rows of cards, 2–4 across' },
            { value: 'row',        label: 'Scrolling row', desc: 'One row that scrolls sideways' },
            { value: 'asymmetric', label: 'Asymmetric',    desc: 'One large + four smaller' },
            { value: 'spotlight',  label: 'Spotlight',     desc: 'One product, large, with Add to Cart' },
          ] as const).map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => {
                setLayout(opt.value);
                if (opt.value === 'asymmetric') setLimit(5);
                if ((opt.value === 'grid' || opt.value === 'row') && ![4, 8, 12].includes(limit)) setLimit(8);
              }}
              className={[
                'py-3 px-3 rounded-lg border text-left transition-colors',
                layout === opt.value ? 'border-kb-teal bg-teal-50 text-kb-teal' : 'border-gray-200 text-kb-muted hover:border-gray-300',
              ].join(' ')}
            >
              <div className="text-sm font-medium">{opt.label}</div>
              <div className="text-xs mt-0.5 opacity-70">{opt.desc}</div>
            </button>
          ))}
        </div>
        {layout === 'asymmetric' && <p className="text-xs text-kb-muted">Shows 5 products. With fewer than 5, it shows the grid instead.</p>}
        {layout === 'spotlight' && (
          <p className="text-xs text-kb-muted">
            Shows the first product{sourceType === 'picked' ? ' you picked' : ' that matches'}, with its photos in motion
            (if motion is on in Settings), its description and Add to Cart.
          </p>
        )}
        {(layout === 'grid' || layout === 'row') && (
          <div className="flex items-center gap-4">
            <span className="text-xs text-kb-muted">Up to</span>
            {[4, 8, 12].map((n) => (
              <label key={n} className="flex items-center gap-1.5 cursor-pointer">
                <input type="radio" checked={limit === n} onChange={() => setLimit(n)} className="accent-kb-teal" />
                <span className="text-sm text-kb-charcoal">{n}</span>
              </label>
            ))}
            <span className="text-xs text-kb-muted">products</span>
          </div>
        )}
      </FieldGroup>

      <FieldGroup title="Picture above the products (optional)">
        <p className="text-xs text-kb-muted">
          A wide strip with the heading, the text and a button to the View All link.
          Use a picture without words in it: type the words above instead.
        </p>
        <ImageDropzone
          label=""
          currentPath={defaultValues.image_desktop ?? undefined}
          blockId={blockId}
          field="image_desktop"
          onFileReady={(f) => setPendingImage(f)}
          onUploaded={(x) => setImage(x)}
          onRemoved={() => { setImage(null); setPendingImage(undefined); }}
        />
        {hasImage && (
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-kb-muted mb-1">Text on the</label>
              <select value={textSide} onChange={(e) => setTextSide(e.target.value as 'left' | 'right')} className={inputCls}>
                <option value="left">Left</option>
                <option value="right">Right</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-kb-muted mb-1" title="Phones show a narrower slice of the picture">On phones keep</label>
              <select value={imageFocus} onChange={(e) => setImageFocus(e.target.value as 'left' | 'center' | 'right')} className={inputCls}>
                <option value="left">Left part</option>
                <option value="center">Middle</option>
                <option value="right">Right part</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-kb-muted mb-1">Button text</label>
              <input {...register('cta_label')} className={inputCls} placeholder="Explore" />
            </div>
          </div>
        )}
        {hasImage && !showViewAll && (
          <p className="text-xs text-kb-amber">The button is hidden while the View All link is turned off.</p>
        )}
      </FieldGroup>
    </>
  );

  const preview = (
    <PreviewPane device={device} onDevice={setDevice}
      note="A close sketch of the shop's section, with the products it would show now. Prices and photos come from the live catalogue.">
      <SectionSketch device={device} heading={heading} editorial={editorial} picture={pictureUrl} textSide={textSide}
        imageFocus={imageFocus} ctaLabel={showViewAll ? ctaLabel : ''} layout={layout} products={products}
        showViewAll={showViewAll} />
    </PreviewPane>
  );

  return (
    <WideEditor title={title} subtitle="A row or grid of products on the homepage." onClose={close}
      footer={<EditorButtons onCancel={close} saving={isSaving} form="product-section-form" label="Save section"
        disabled={sourceType === 'picked' && picked.length === 0} />}>
      <form id="product-section-form" onSubmit={handleSubmit(onSubmit)} className="h-full">
        <FieldsAndPreview fields={whatItShows} more={howItLooks} preview={preview} />
      </form>
    </WideEditor>
  );
}

// ── Preview sketch ────────────────────────────────────────────────────────────

interface PreviewProduct {
  id: string;
  name: string;
  mrp: string;
  sale_price: string | null;
  primary_image: { gcs_path: string } | null;
}

const inr = (v: string | null) => (v == null ? '' : `₹${Math.round(Number(v)).toLocaleString('en-IN')}`);

function Card({ p, big = false }: { p?: PreviewProduct; big?: boolean }) {
  return (
    <div>
      <div className={`relative ${big ? 'aspect-[4/5]' : 'aspect-[3/4]'} rounded-xl overflow-hidden bg-gray-100`}>
        {p?.primary_image?.gcs_path && <img src={imageUrl(p.primary_image.gcs_path)} alt="" className="absolute inset-0 w-full h-full object-cover" />}
      </div>
      <p className={`mt-2 ${big ? 'text-base' : 'text-sm'} text-kb-charcoal truncate`}>{p?.name ?? 'Product'}</p>
      {p && (
        <p className="text-sm">
          <span className="font-semibold text-kb-charcoal">{inr(p.sale_price ?? p.mrp)}</span>
          {p.sale_price && p.sale_price !== p.mrp && <span className="ml-2 text-xs text-kb-muted line-through">{inr(p.mrp)}</span>}
        </p>
      )}
    </div>
  );
}

function SectionSketch({ device, heading, editorial, picture, textSide, imageFocus, ctaLabel, layout, products, showViewAll }: {
  device: Device;
  heading: string;
  editorial: string;
  picture: string | null;
  textSide: 'left' | 'right';
  imageFocus: 'left' | 'center' | 'right';
  ctaLabel: string;
  layout: Layout;
  products: PreviewProduct[];
  showViewAll: boolean;
}) {
  const phone = device === 'phone';
  const title = heading || 'Section heading';
  const none = products.length === 0;
  return (
    <div className="bg-kb-cream" style={{ padding: phone ? '40px 16px' : '64px 80px' }}>
      {picture ? (
        <div className="relative rounded-2xl overflow-hidden mb-8" style={{ height: phone ? 320 : 360 }}>
          <img src={picture} alt="" className="absolute inset-0 w-full h-full object-cover" style={{ objectPosition: phone ? imageFocus : 'center' }} />
          <div className={`absolute inset-0 ${textSide === 'left' ? 'bg-gradient-to-r' : 'bg-gradient-to-l'} from-black/60 via-black/25 to-transparent`} />
          <div className={`absolute inset-y-0 flex flex-col justify-center p-8 max-w-md text-white ${textSide === 'left' ? 'left-0' : 'right-0 text-right items-end'}`}>
            <p className="text-4xl font-semibold leading-tight" style={displayFont}>{title}</p>
            {editorial && <p className="mt-3 text-sm text-white/85">{editorial}</p>}
            {ctaLabel && <span className="mt-5 inline-block self-start px-6 py-2.5 rounded-full bg-white text-kb-teal text-sm font-semibold">{ctaLabel} →</span>}
          </div>
        </div>
      ) : (
        <div className="flex items-end justify-between gap-4 mb-8">
          <div>
            <p className={`${phone ? 'text-3xl' : 'text-4xl'} font-semibold text-kb-charcoal leading-tight`} style={displayFont}>{title}</p>
            {editorial && <p className="mt-2 text-sm text-kb-muted max-w-xl">{editorial}</p>}
          </div>
          {showViewAll && <span className="text-sm font-medium text-kb-teal whitespace-nowrap">View All ›</span>}
        </div>
      )}

      {none ? (
        <p className="text-sm text-kb-muted text-center py-10">No live products to show: the section stays hidden on the shop.</p>
      ) : layout === 'spotlight' ? (
        <div className={`grid gap-8 items-center ${phone ? 'grid-cols-1' : 'grid-cols-2'}`}>
          <Card p={products[0]} big />
          <div>
            <p className="text-3xl font-semibold text-kb-charcoal" style={displayFont}>{products[0].name}</p>
            <p className="mt-2 text-lg font-semibold">{inr(products[0].sale_price ?? products[0].mrp)}</p>
            <span className="mt-5 inline-block px-6 py-3 rounded-lg bg-kb-teal text-white text-sm font-medium">Add to Cart</span>
          </div>
        </div>
      ) : layout === 'asymmetric' && products.length >= 5 ? (
        <div className={`grid gap-4 ${phone ? 'grid-cols-2' : 'grid-cols-4'}`}>
          <div className={phone ? 'col-span-2' : 'col-span-2 row-span-2'}><Card p={products[0]} big /></div>
          {products.slice(1, 5).map((p) => <Card key={p.id} p={p} />)}
        </div>
      ) : layout === 'row' ? (
        <div className="flex gap-4 overflow-hidden">
          {products.map((p) => <div key={p.id} className="flex-shrink-0" style={{ width: phone ? '44%' : '23%' }}><Card p={p} /></div>)}
        </div>
      ) : (
        <div className={`grid gap-4 ${phone ? 'grid-cols-2' : 'grid-cols-4'}`}>
          {products.map((p) => <Card key={p.id} p={p} />)}
        </div>
      )}
    </div>
  );
}
