import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { AxiosError } from 'axios';
import toast from 'react-hot-toast';
import AdminLayout from '../../components/Layout/AdminLayout';
import StockAdjustModal from '../../components/StockAdjustModal';
import { useAuth } from '../../contexts/AuthContext';
import { api, imageUrl, SITE_ORIGIN } from '../../lib/api';
import { formatINR, discountPct, stockColorClass } from '../../lib/format';
import { useDebounce } from '../../lib/hooks';

type StatusFilter = 'all' | 'active' | 'draft' | 'archived';
type StockFilter  = 'all' | 'in_stock' | 'low_stock' | 'out_of_stock';
type SortCol      = 'created_at' | 'name' | 'mrp' | 'stock_qty' | 'status';
type SortDir      = 'asc' | 'desc';

interface CollectionItem { id: string; name: string; slug: string }
interface TagGroupData {
  label: string;
  is_filter: boolean;
  tags: Array<{ id: string; value: string }>;
}

interface Product {
  id: string;
  name: string;
  slug: string;
  sku: string;
  mrp: number | null;
  sale_price: number | null;
  stock_qty: number;
  status: 'active' | 'draft' | 'archived';
  primary_image: { gcs_path: string; alt_text: string } | null;
  first_category?: string;
  categories?: string[];
  tags?: Array<{ group: string; label: string; value: string }>;
  collections?: string[];
  hsn_code?: string | null;
  gst_rate?: number | string | null;
  image_count?: number;
  created_at: string;
}

const missingCls = 'text-kb-amber text-xs';

/** Category, occasion and the other tags: what the shop files it under. */
function FilingCell({ p }: { p: Product }) {
  const cats = p.categories?.length ? p.categories : (p.first_category ? [p.first_category] : []);
  const tags = p.tags ?? [];
  const occasions = tags.filter((t) => t.group === 'occasion');
  const others = tags.filter((t) => t.group !== 'occasion');
  const grouped = new Map<string, string[]>();
  for (const t of others) grouped.set(t.label, [...(grouped.get(t.label) ?? []), t.value]);
  return (
    <div className="space-y-1 min-w-[160px]">
      <p className="text-kb-charcoal">
        {cats.length ? cats.join(', ') : <span className={missingCls}>No category</span>}
      </p>
      <div className="flex flex-wrap gap-1">
        {occasions.length ? occasions.map((o) => (
          <span key={o.value} className="px-1.5 py-0.5 rounded bg-kb-teal/10 text-kb-teal text-[11px] leading-none">{o.value}</span>
        )) : <span className={missingCls}>No occasion</span>}
      </div>
      {(grouped.size > 0 || (p.collections?.length ?? 0) > 0) && (
        <p className="text-xs text-kb-muted">
          {[...grouped].map(([label, vals]) => `${label}: ${vals.join(', ')}`)
            .concat(p.collections?.length ? [`In: ${p.collections.join(', ')}`] : [])
            .join(' · ')}
        </p>
      )}
    </div>
  );
}

/** HSN, GST and photos: the things that block going live when missing. */
function ChecksCell({ p }: { p: Product }) {
  const photos = p.image_count ?? (p.primary_image ? 1 : 0);
  const gst = p.gst_rate != null && p.gst_rate !== '' ? `${Number(p.gst_rate)}% GST` : null;
  return (
    <div className="space-y-0.5 text-xs whitespace-nowrap">
      <p>{p.hsn_code ? <span className="text-kb-charcoal">HSN {p.hsn_code}</span> : <span className={missingCls}>No HSN</span>}
        {gst && <span className="text-kb-muted"> · {gst}</span>}</p>
      <p>{photos > 0
        ? <span className="text-kb-muted">{photos} photo{photos === 1 ? '' : 's'}</span>
        : <span className={missingCls}>No photos</span>}</p>
    </div>
  );
}

interface ProductsResponse {
  data: Product[];
  meta: {
    total: number; page: number; limit: number; pages: number;
    /** Products (archived aside) missing each thing, whatever the filters. */
    attention?: { photos: number; price: number; category: number; hsn: number };
  };
}

interface ApiErrorBody {
  error?: { message?: string; code?: string };
}

function StatusBadge({ status }: { status: Product['status'] }) {
  const cls = { active: 'badge-active', draft: 'badge-draft', archived: 'badge-archived' }[status];
  const label = { active: 'Active', draft: 'Draft', archived: 'Archived' }[status];
  return <span className={cls}>{label}</span>;
}

// Plain numbers: the shopper's "Only 2 left!" wording is no help here.
function StockCell({ qty }: { qty: number }) {
  return <span className={`${stockColorClass(qty)} tabular-nums`}>{qty}</span>;
}

function PriceCell({ mrp, salePrice }: { mrp: number; salePrice: number | null }) {
  // Drafts may not have a price yet.
  if (!Number.isFinite(mrp)) return <span className="text-xs text-kb-amber">No price yet</span>;
  if (salePrice && salePrice < mrp) {
    return (
      <div>
        <span className="font-semibold text-kb-gold">{formatINR(salePrice)}</span>
        <span className="ml-1.5 text-xs text-kb-muted line-through">{formatINR(mrp)}</span>
        <span
          className="ml-1 text-xs font-medium px-1 py-0.5 rounded"
          style={{ background: 'rgba(200,151,26,0.12)', color: 'var(--kb-gold)' }}
        >
          {discountPct(mrp, salePrice)}% off
        </span>
      </div>
    );
  }
  return <span className="font-medium">{formatINR(mrp)}</span>;
}

// ── Placeholder image ──────────────────────────────────────────────────────────
function ProductThumb({ image, name }: { image: Product['primary_image']; name: string }) {
  if (!image?.gcs_path) {
    return (
      <div className="w-12 h-12 rounded-md bg-gray-100 flex items-center justify-center flex-shrink-0">
        <svg className="w-5 h-5 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5"
            d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
        </svg>
      </div>
    );
  }
  return (
    <img
      src={imageUrl(image.gcs_path)}
      alt={image.alt_text ?? name}
      className="w-12 h-12 rounded-md object-cover flex-shrink-0 bg-gray-100"
      onError={(e) => { (e.target as HTMLImageElement).src = ''; }}
    />
  );
}

// ── Bulk Organisation Modal ────────────────────────────────────────────────────

function BulkOrgModal({
  selectedIds,
  onClose,
  onDone,
}: {
  selectedIds: string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();

  const { data: collectionsData } = useQuery<{ data: CollectionItem[] }>({
    queryKey: ['collections-list'],
    queryFn: () => api.get('/collections').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  });
  const { data: tagsData } = useQuery<{ data: Record<string, TagGroupData> }>({
    queryKey: ['tags-groups'],
    queryFn: () => api.get('/tags').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  });
  const { data: categoriesData } = useQuery<Array<{ id: string; name: string; children?: Array<{ id: string; name: string }> }>>({
    queryKey: ['categories'],
    queryFn: () => api.get('/categories').then((r) => r.data.data),
    staleTime: 5 * 60 * 1000,
  });

  const allCollections = collectionsData?.data ?? [];
  const tagGroupEntries = Object.entries(tagsData?.data ?? {})
    .map(([key, g]) => ({ key, label: g.label, tags: g.tags }))
    .filter((g) => g.tags.length > 0);
  const allTags = tagGroupEntries.flatMap((g) => g.tags);

  // Flatten category tree
  const flatCategories: Array<{ id: string; name: string; indent: boolean }> = [];
  for (const cat of categoriesData ?? []) {
    flatCategories.push({ id: cat.id, name: cat.name, indent: false });
    for (const child of cat.children ?? []) {
      flatCategories.push({ id: child.id, name: child.name, indent: true });
    }
  }

  const [selTags, setSelTags]               = useState<string[]>([]);
  const [selCollections, setSelCollections] = useState<string[]>([]);
  const [selCategories, setSelCategories]   = useState<string[]>([]);
  const [tagMode, setTagMode]               = useState<'add' | 'replace'>('add');
  const [collMode, setCollMode]             = useState<'add' | 'replace'>('add');
  const [catMode, setCatMode]               = useState<'add' | 'replace'>('add');
  const [applying, setApplying]             = useState(false);

  const toggleTag  = (id: string) => setSelTags((p) => p.includes(id) ? p.filter((x) => x !== id) : [...p, id]);
  const toggleColl = (id: string) => setSelCollections((p) => p.includes(id) ? p.filter((x) => x !== id) : [...p, id]);
  const toggleCat  = (id: string) => setSelCategories((p) => p.includes(id) ? p.filter((x) => x !== id) : [...p, id]);

  const nothingSelected = selTags.length === 0 && selCollections.length === 0 && selCategories.length === 0;

  const handleApply = async () => {
    if (nothingSelected) {
      toast.error('Select at least one tag, category, or collection to apply');
      return;
    }
    setApplying(true);
    try {
      await Promise.all(
        selectedIds.map(async (productId) => {
          const tasks: Promise<unknown>[] = [];

          if (selTags.length > 0) {
            if (tagMode === 'replace') {
              tasks.push(api.put(`/admin/products/${productId}/tags`, { tag_ids: selTags }));
            } else {
              const cur = await api.get(`/admin/products/${productId}`);
              const existing: string[] = (cur.data.data.tags ?? []).map((t: { id: string }) => t.id);
              tasks.push(api.put(`/admin/products/${productId}/tags`, { tag_ids: [...new Set([...existing, ...selTags])] }));
            }
          }

          if (selCollections.length > 0) {
            if (collMode === 'replace') {
              tasks.push(api.put(`/admin/products/${productId}/collections`, { collection_ids: selCollections }));
            } else {
              const cur = await api.get(`/admin/products/${productId}`);
              const existing: string[] = (cur.data.data.collections ?? []).map((c: { id: string }) => c.id);
              tasks.push(api.put(`/admin/products/${productId}/collections`, { collection_ids: [...new Set([...existing, ...selCollections])] }));
            }
          }

          if (selCategories.length > 0) {
            if (catMode === 'replace') {
              tasks.push(api.put(`/admin/products/${productId}/categories`, { category_ids: selCategories }));
            } else {
              const cur = await api.get(`/admin/products/${productId}`);
              const existing: string[] = (cur.data.data.categories ?? []).map((c: { id: string }) => c.id);
              tasks.push(api.put(`/admin/products/${productId}/categories`, { category_ids: [...new Set([...existing, ...selCategories])] }));
            }
          }

          await Promise.all(tasks);
        })
      );

      toast.success(`Updated ${selectedIds.length} product(s)`);
      queryClient.invalidateQueries({ queryKey: ['admin-products'] });
      onDone();
    } catch {
      toast.error('Some updates failed');
    } finally {
      setApplying(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-40" onClick={onClose} />
      <div className="fixed inset-y-0 right-0 z-50 flex flex-col w-full max-w-lg bg-white shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 flex-shrink-0">
          <div>
            <h2 className="text-base font-semibold text-kb-charcoal">Bulk Organisation</h2>
            <p className="text-xs text-kb-muted mt-0.5">Applying to {selectedIds.length} product(s)</p>
          </div>
          <button onClick={onClose} className="text-kb-muted hover:text-kb-charcoal">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Tags section */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-semibold text-kb-charcoal">Tags</h3>
              <div className="flex items-center gap-3 text-xs text-kb-muted">
                <label className="flex items-center gap-1 cursor-pointer">
                  <input type="radio" name="tag-mode" value="add" checked={tagMode === 'add'}
                    onChange={() => setTagMode('add')} className="accent-kb-teal" />
                  Add to existing
                </label>
                <label className="flex items-center gap-1 cursor-pointer">
                  <input type="radio" name="tag-mode" value="replace" checked={tagMode === 'replace'}
                    onChange={() => setTagMode('replace')} className="accent-kb-teal" />
                  Replace all
                </label>
              </div>
            </div>
            {tagGroupEntries.length === 0 ? (
              <p className="text-sm text-kb-muted">No tag groups configured.</p>
            ) : (
              <div className="space-y-3">
                {tagGroupEntries.map((group) => (
                  <div key={group.key}>
                    <p className="text-xs font-medium text-kb-muted uppercase tracking-wide mb-1">{group.label}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {group.tags.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => toggleTag(t.id)}
                          className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${
                            selTags.includes(t.id)
                              ? 'bg-kb-teal text-white border-kb-teal'
                              : 'bg-white text-kb-muted border-gray-200 hover:border-kb-teal hover:text-kb-teal'
                          }`}
                        >
                          {t.value}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Categories section */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-semibold text-kb-charcoal">Categories</h3>
              <div className="flex items-center gap-3 text-xs text-kb-muted">
                <label className="flex items-center gap-1 cursor-pointer">
                  <input type="radio" name="cat-mode" value="add" checked={catMode === 'add'}
                    onChange={() => setCatMode('add')} className="accent-kb-teal" />
                  Add to existing
                </label>
                <label className="flex items-center gap-1 cursor-pointer">
                  <input type="radio" name="cat-mode" value="replace" checked={catMode === 'replace'}
                    onChange={() => setCatMode('replace')} className="accent-kb-teal" />
                  Replace all
                </label>
              </div>
            </div>
            {(categoriesData ?? []).length === 0 ? (
              <p className="text-sm text-kb-muted">No categories configured.</p>
            ) : (
              <div className="space-y-2">
                {(categoriesData ?? []).map((parent) => (
                  <div key={parent.id}>
                    <div className="mb-1.5">
                      <button
                        type="button"
                        onClick={() => toggleCat(parent.id)}
                        className={`px-2.5 py-1 rounded-full text-xs border font-medium transition-colors ${
                          selCategories.includes(parent.id)
                            ? 'bg-kb-teal text-white border-kb-teal'
                            : 'bg-white text-kb-muted border-gray-200 hover:border-kb-teal hover:text-kb-teal'
                        }`}
                      >
                        {parent.name}
                      </button>
                    </div>
                    {parent.children && parent.children.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pl-4">
                        {parent.children.map((child) => (
                          <button
                            key={child.id}
                            type="button"
                            onClick={() => toggleCat(child.id)}
                            className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${
                              selCategories.includes(child.id)
                                ? 'bg-kb-teal text-white border-kb-teal'
                                : 'bg-white text-kb-muted border-gray-200 hover:border-kb-teal hover:text-kb-teal'
                            }`}
                          >
                            ↳ {child.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Collections section */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-semibold text-kb-charcoal">Collections</h3>
              <div className="flex items-center gap-3 text-xs text-kb-muted">
                <label className="flex items-center gap-1 cursor-pointer">
                  <input type="radio" name="coll-mode" value="add" checked={collMode === 'add'}
                    onChange={() => setCollMode('add')} className="accent-kb-teal" />
                  Add to existing
                </label>
                <label className="flex items-center gap-1 cursor-pointer">
                  <input type="radio" name="coll-mode" value="replace" checked={collMode === 'replace'}
                    onChange={() => setCollMode('replace')} className="accent-kb-teal" />
                  Replace all
                </label>
              </div>
            </div>
            {allCollections.length === 0 ? (
              <p className="text-sm text-kb-muted">No collections configured.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {allCollections.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => toggleColl(c.id)}
                    className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${
                      selCollections.includes(c.id)
                        ? 'bg-kb-teal text-white border-kb-teal'
                        : 'bg-white text-kb-muted border-gray-200 hover:border-kb-teal hover:text-kb-teal'
                    }`}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {!nothingSelected && (
            <div className="rounded-lg p-3 text-xs text-kb-muted bg-gray-50 border border-gray-100 space-y-1">
              <strong className="text-kb-charcoal">Will apply:</strong>
              {selCategories.length > 0 && (
                <div>{catMode === 'add' ? 'Add' : 'Replace with'} <strong>{selCategories.length}</strong> categor{selCategories.length === 1 ? 'y' : 'ies'}.</div>
              )}
              {selTags.length > 0 && (
                <div>{tagMode === 'add' ? 'Add' : 'Replace with'} <strong>{selTags.length}</strong> tag(s): {allTags.filter(t => selTags.includes(t.id)).map(t => `"${t.value}"`).join(', ')}.</div>
              )}
              {selCollections.length > 0 && (
                <div>{collMode === 'add' ? 'Add' : 'Replace with'} <strong>{selCollections.length}</strong> collection(s).</div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-gray-100 flex-shrink-0">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button
            className="btn-primary"
            onClick={handleApply}
            disabled={applying || nothingSelected}
          >
            {applying ? `Applying to ${selectedIds.length}…` : `Apply to ${selectedIds.length} product(s)`}
          </button>
        </div>
      </div>
    </>
  );
}

// ── Inline price editing ───────────────────────────────────────────────────────
function PriceEditor({ product, onDone }: { product: Product; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [mrp, setMrp]   = useState(product.mrp == null ? '' : String(parseFloat(String(product.mrp))));
  const [sale, setSale] = useState(product.sale_price == null ? '' : String(parseFloat(String(product.sale_price))));
  const save = useMutation({
    mutationFn: () => {
      const m = mrp.trim() === '' ? null : Number(mrp);
      const s = sale.trim() === '' ? null : Number(sale);
      if (m != null && !(m > 0)) throw new Error('MRP must be more than 0');
      if (s != null && (m == null || !(s > 0) || s >= m)) throw new Error('Sale price must be below the MRP');
      return api.put(`/admin/products/${product.id}`, { mrp: m, sale_price: s });
    },
    onSuccess: () => {
      toast.success('Price saved');
      queryClient.invalidateQueries({ queryKey: ['admin-products'] });
      onDone();
    },
    onError: (err: unknown) => toast.error(
      (err as AxiosError<ApiErrorBody>)?.response?.data?.error?.message ?? (err as Error).message ?? 'Could not save the price'),
  });
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') { e.preventDefault(); save.mutate(); }
    if (e.key === 'Escape') onDone();
  };
  const cls = 'w-20 border border-gray-200 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-kb-teal';
  return (
    <div className="flex items-center gap-1" data-no-row>
      <input autoFocus value={mrp} onChange={(e) => setMrp(e.target.value)} onKeyDown={onKey}
        inputMode="decimal" placeholder="MRP" aria-label="MRP" className={cls} />
      <input value={sale} onChange={(e) => setSale(e.target.value)} onKeyDown={onKey}
        inputMode="decimal" placeholder="Sale" aria-label="Sale price" className={cls} />
      <button type="button" onClick={() => save.mutate()} disabled={save.isPending}
        className="px-1.5 text-kb-teal font-semibold disabled:opacity-50" aria-label="Save price">✓</button>
      <button type="button" onClick={onDone} className="px-1 text-kb-muted" aria-label="Cancel">✕</button>
    </div>
  );
}

// ── Inline stock editing ───────────────────────────────────────────────────────
// Goes through stock-adjust, so the change is in the stock history like any other.
function StockEditor({ product, onDone }: { product: Product; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [qty, setQty] = useState(String(product.stock_qty));
  const save = useMutation({
    mutationFn: () => {
      const n = Number(qty);
      if (!Number.isInteger(n) || n < 0) throw new Error('Stock must be a whole number, 0 or more');
      const change = n - product.stock_qty;
      if (change === 0) return Promise.resolve(null);
      return api.post(`/admin/products/${product.id}/stock-adjust`, { change, reason: 'Set in the product list' });
    },
    onSuccess: (res) => {
      if (res) toast.success('Stock saved');
      queryClient.invalidateQueries({ queryKey: ['admin-products'] });
      onDone();
    },
    onError: (err: unknown) => toast.error(
      (err as AxiosError<ApiErrorBody>)?.response?.data?.error?.message ?? (err as Error).message ?? 'Could not save the stock'),
  });
  return (
    <div className="flex items-center gap-1" data-no-row>
      <input autoFocus value={qty} onChange={(e) => setQty(e.target.value)} inputMode="numeric" aria-label="Stock"
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save.mutate(); } if (e.key === 'Escape') onDone(); }}
        className="w-14 border border-gray-200 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-kb-teal" />
      <button type="button" onClick={() => save.mutate()} disabled={save.isPending}
        className="px-1.5 text-kb-teal font-semibold disabled:opacity-50" aria-label="Save stock">✓</button>
      <button type="button" onClick={onDone} className="px-1 text-kb-muted" aria-label="Cancel">✕</button>
    </div>
  );
}

// ── Row menu ───────────────────────────────────────────────────────────────────
function RowMenu({ children }: { children: (close: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey  = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <div className="relative" ref={ref} data-no-row>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-label="More actions" aria-expanded={open}
        className="w-7 h-7 rounded border border-gray-200 text-kb-muted hover:text-kb-charcoal hover:border-gray-300 leading-none">⋯</button>
      {open && (
        <div className="absolute right-0 top-8 z-20 w-48 rounded-md border border-gray-100 bg-white py-1 shadow-lg text-sm">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
const menuItem = 'block w-full text-left px-3 py-1.5 hover:bg-gray-50 text-kb-charcoal';

const ATTENTION: Array<{ key: 'photos' | 'price' | 'category' | 'hsn'; label: string }> = [
  { key: 'photos',   label: 'No photos' },
  { key: 'price',    label: 'No price' },
  { key: 'category', label: 'No category' },
  { key: 'hsn',      label: 'No HSN code' },
];

export default function ProductList() {
  const navigate      = useNavigate();
  const queryClient   = useQueryClient();
  const { user }      = useAuth();
  const isSuperAdmin  = user?.role === 'super_admin';

  // Filters live in the page address, so Back from a product, a reload or a
  // bookmark brings the same view back.
  const [sp, setSp] = useSearchParams();
  const get = (k: string) => sp.get(k) ?? '';
  const status      = (get('status') || 'all') as StatusFilter;
  const stockFilter = (get('stock') || 'all') as StockFilter;
  const collection  = get('collection');
  const category    = get('category');
  const missing     = get('missing');
  const page        = Math.max(1, parseInt(get('page') || '1', 10) || 1);
  const sortCol     = (get('sort_col') || 'created_at') as SortCol;
  const sortDir     = (get('sort_dir') || (sortCol === 'created_at' ? 'desc' : 'asc')) as SortDir;
  const tagFilters: Record<string, string> = {};
  sp.forEach((v, k) => { if (k.startsWith('tag_') && v) tagFilters[k.slice(4)] = v; });

  const update = (changes: Record<string, string | null>) => {
    setSp((prev) => {
      const n = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(changes)) {
        if (v == null || v === '' || v === 'all') n.delete(k); else n.set(k, v);
      }
      if (!('page' in changes)) n.delete('page');
      return n;
    }, { replace: true });
  };
  const setPage = (p: number) => update({ page: p > 1 ? String(p) : null });

  const [search, setSearch] = useState(get('q'));
  const debouncedSearch     = useDebounce(search, 400);
  useEffect(() => {
    if (debouncedSearch !== get('q')) update({ q: debouncedSearch.trim() || null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch]);

  const [selected, setSelected]                 = useState<Set<string>>(new Set());
  const [adjustingProduct, setAdjustingProduct] = useState<Product | null>(null);
  const [bulkOrgOpen, setBulkOrgOpen]           = useState(false);
  const [editing, setEditing]                   = useState<{ id: string; what: 'price' | 'stock' } | null>(null);

  const { data: collectionsData } = useQuery<{ data: CollectionItem[] }>({
    queryKey: ['collections-list'],
    queryFn: () => api.get('/collections').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  });
  const { data: tagsData } = useQuery<{ data: Record<string, TagGroupData> }>({
    queryKey: ['tags-groups'],
    queryFn: () => api.get('/tags').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  });
  const { data: categoriesData } = useQuery<Array<{ id: string; name: string; slug: string; parent_id?: string | null }>>({
    queryKey: ['admin-categories'],
    queryFn: () => api.get('/admin/categories').then((r) => r.data.data),
    staleTime: 5 * 60 * 1000,
  });
  const collections = collectionsData?.data ?? [];
  const tagGroups = tagsData?.data ?? {};
  const filterGroups = Object.entries(tagGroups).filter(([, g]) => g.is_filter && g.tags.length > 0);
  // Categories in tree order, children under their parent.
  const categoryOptions: Array<{ slug: string; label: string }> = [];
  {
    const all = categoriesData ?? [];
    const walk = (parent: string | null, depth: number) => {
      for (const c of all.filter((x) => (x.parent_id ?? null) === parent)) {
        categoryOptions.push({ slug: c.slug, label: `${depth ? '\u00a0\u00a0'.repeat(depth) + '↳ ' : ''}${c.name}` });
        walk(c.id, depth + 1);
      }
    };
    walk(null, 0);
  }

  const hasFilters = !!(get('q') || search || status !== 'all' || stockFilter !== 'all'
    || collection || category || missing || Object.values(tagFilters).some(Boolean));

  const handleSortCol = (col: SortCol) => {
    if (col === sortCol) update({ sort_col: col, sort_dir: sortDir === 'asc' ? 'desc' : 'asc' });
    else update({ sort_col: col === 'created_at' ? null : col, sort_dir: null });
  };

  const sortParam = sortCol === 'created_at'
    ? (sortDir === 'desc' ? 'newest' : 'oldest')
    : `${sortCol}_${sortDir}`;

  const params: Record<string, string> = { page: String(page), limit: '24', sort: sortParam };
  if (status !== 'all') params.status = status;
  if (get('q'))         params.q = get('q');
  if (collection)       params.collection = collection;
  if (category)         params.category = category;
  if (missing)          params.missing = missing;
  if (stockFilter === 'in_stock')      params.in_stock = 'true';
  if (stockFilter === 'out_of_stock')  { params.stock_max = '0'; }
  if (stockFilter === 'low_stock')     { params.stock_min = '1'; params.stock_max = '3'; }
  for (const [k, v] of Object.entries(tagFilters)) { if (v) params[k] = v; }

  const { data, isLoading, isFetching, isError, error } = useQuery<ProductsResponse, AxiosError>({
    queryKey: ['admin-products', params],
    queryFn: () => api.get('/admin/products', { params }).then((r) => r.data),
    placeholderData: (prev) => prev,
  });

  // Bulk status: each product that can change does; the rest are listed.
  const bulkMutation = useMutation({
    mutationFn: ({ ids, newStatus }: { ids: string[]; newStatus: string }) =>
      api.post('/admin/products/bulk-status', { ids, status: newStatus })
        .then((r) => r.data.data as { updated: string[]; skipped: Array<{ id: string; name: string; reason: string }> }),
    onSuccess: ({ updated, skipped }, { newStatus }) => {
      const verb = { active: 'Activated', draft: 'Moved to draft', archived: 'Archived' }[newStatus] ?? 'Updated';
      if (updated.length) toast.success(`${verb}: ${updated.length} product${updated.length === 1 ? '' : 's'}`);
      if (skipped.length) {
        toast.error(`Not changed (${skipped[0].reason.toLowerCase()}): ${skipped.map((s) => s.name).join(', ')}`, { duration: 8000 });
        setSelected(new Set(skipped.map((s) => s.id)));   // keep the ones still to fix selected
      } else {
        setSelected(new Set());
      }
      queryClient.invalidateQueries({ queryKey: ['admin-products'] });
    },
    onError: (err: unknown) => toast.error(
      (err as AxiosError<ApiErrorBody>)?.response?.data?.error?.message ?? 'Bulk update failed'),
  });

  // Clone: the server copies everything but the photos into a new draft,
  // which opens for renaming and its own photos.
  const cloneMutation = useMutation({
    mutationFn: (id: string) => api.post(`/admin/products/${id}/clone`).then((r) => r.data.data as { id: string; name: string }),
    onSuccess: (copy) => {
      toast.success('Copied as a draft, without photos. Rename it and add its photos.');
      queryClient.invalidateQueries({ queryKey: ['admin-products'] });
      navigate(`/products/${copy.id}/edit`);
    },
    onError: () => toast.error('Could not clone the product'),
  });

  // Hard-delete (super_admin only) — wipes the product, every cascaded
  // relation, and image files from disk. Optional force=true cleans up
  // order_items references (destroys order history; test-data only).
  const deleteMutation = useMutation({
    mutationFn: async ({ id, force }: { id: string; force: boolean }) => {
      const qs = force ? '?hard=true&force=true' : '?hard=true';
      const res = await api.delete(`/admin/products/${id}${qs}`);
      return res.data.data as { id: string; name: string; files_deleted: number };
    },
    onSuccess: (d) => {
      toast.success(`Deleted "${d.name}" (+${d.files_deleted} file${d.files_deleted === 1 ? '' : 's'})`);
      queryClient.invalidateQueries({ queryKey: ['admin-products'] });
    },
  });

  const handleDelete = async (product: Product) => {
    const confirmed = window.confirm(
      `Delete "${product.name}" for good?\n\n` +
      `This removes the product, its photos and everything linked to it.\n` +
      `It cannot be undone. To hide it instead, archive it.`
    );
    if (!confirmed) return;
    try {
      await deleteMutation.mutateAsync({ id: product.id, force: false });
    } catch (err: unknown) {
      const e = err as AxiosError<ApiErrorBody>;
      if (e.response?.data?.error?.code === 'PRODUCT_HAS_ORDERS') {
        if (window.confirm(`${e.response.data.error.message}\n\nProceed and also remove the order line items?`)) {
          try { await deleteMutation.mutateAsync({ id: product.id, force: true }); }
          catch (e2) { toast.error((e2 as AxiosError<ApiErrorBody>).response?.data?.error?.message ?? 'Delete failed.'); }
        }
      } else {
        toast.error(e.response?.data?.error?.message ?? 'Delete failed.');
      }
    }
  };

  const products: Product[] = data?.data ?? [];
  const meta = data?.meta ?? { total: 0, page: 1, limit: 24, pages: 1 };
  const attention = data?.meta?.attention;
  const errorMessage =
    ((error?.response?.data as ApiErrorBody | undefined)?.error?.message) ??
    'Please try again.';

  const allSelected = products.length > 0 && products.every((p) => selected.has(p.id));
  const toggleAll   = () => {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(products.map((p) => p.id)));
  };
  const toggleOne   = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    setSelected(next);
  };

  const clearFilters = () => { setSearch(''); setSp(new URLSearchParams(), { replace: true }); };

  // A click anywhere on a row opens the product, except on its controls.
  const openRow = (e: React.MouseEvent, p: Product) => {
    if ((e.target as HTMLElement).closest('button, input, a, select, label, [data-no-row]')) return;
    if (window.getSelection()?.toString()) return;   // selecting text, not opening
    navigate(`/products/${p.id}/edit`);
  };

  const selectCls = (on: boolean) =>
    `select-inline border rounded-md text-xs px-2.5 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-kb-teal transition-colors ${
      on ? 'border-kb-teal text-kb-teal font-medium' : 'border-gray-200 text-kb-muted'}`;

  return (
    <AdminLayout
      title="Products"
      action={
        <Link to="/products/new" className="btn-primary">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" />
          </svg>
          Add Product
        </Link>
      }
    >
      {/* Filters bar */}
      <div className="space-y-2 mb-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <svg className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-kb-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name or SKU…"
              autoComplete="off"
              style={{ paddingLeft: 30 }}
              className="pr-3 py-1.5 border border-gray-200 rounded-md text-sm w-56 focus:outline-none focus:ring-2 focus:ring-kb-teal"
            />
          </div>

          <select value={status} onChange={(e) => update({ status: e.target.value })}
            className="select-inline border border-gray-200 rounded-md text-sm px-2.5 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-kb-teal">
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="draft">Draft</option>
            <option value="archived">Archived</option>
          </select>

          <select value={stockFilter} onChange={(e) => update({ stock: e.target.value })}
            className="select-inline border border-gray-200 rounded-md text-sm px-2.5 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-kb-teal">
            <option value="all">All stock</option>
            <option value="in_stock">In stock</option>
            <option value="low_stock">Low stock (1–3)</option>
            <option value="out_of_stock">Out of stock</option>
          </select>

          {isFetching && !isLoading && (
            <div className="w-3.5 h-3.5 border-2 border-kb-teal border-t-transparent rounded-full animate-spin" />
          )}

          {hasFilters && (
            <button onClick={clearFilters} className="ml-auto text-xs text-kb-teal hover:underline">
              Clear all
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {categoryOptions.length > 0 && (
            <select value={category} onChange={(e) => update({ category: e.target.value })} className={selectCls(!!category)}>
              <option value="">Category</option>
              {categoryOptions.map((c) => <option key={c.slug} value={c.slug}>{c.label}</option>)}
            </select>
          )}
          {collections.length > 0 && (
            <select value={collection} onChange={(e) => update({ collection: e.target.value })} className={selectCls(!!collection)}>
              <option value="">Collection</option>
              {collections.map((c) => <option key={c.id} value={c.slug}>{c.name}</option>)}
            </select>
          )}
          {filterGroups.map(([key, group]) => (
            <select key={key} value={tagFilters[key] ?? ''} onChange={(e) => update({ [`tag_${key}`]: e.target.value })}
              className={selectCls(!!tagFilters[key])}>
              <option value="">{group.label}</option>
              {group.tags.map((t) => <option key={t.id} value={t.value}>{t.value}</option>)}
            </select>
          ))}
        </div>

        {/* Needs attention: what keeps products from selling well */}
        {attention && ATTENTION.some((a) => attention[a.key] > 0 || missing === a.key) && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-kb-muted">Needs attention:</span>
            {ATTENTION.filter((a) => attention[a.key] > 0 || missing === a.key).map((a) => (
              <button key={a.key} type="button" onClick={() => update({ missing: missing === a.key ? null : a.key })}
                className={`px-2.5 py-1 rounded-full border transition-colors ${
                  missing === a.key ? 'border-kb-amber bg-amber-50 text-kb-amber font-medium' : 'border-gray-200 text-kb-charcoal hover:border-gray-300'}`}>
                {a.label} · {attention[a.key]}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Bulk actions bar */}
      {selected.size > 0 && (
        <div
          className="flex items-center gap-3 px-4 py-2 rounded-md mb-3 text-sm"
          style={{ background: 'rgba(26,107,107,0.06)', border: '1px solid rgba(26,107,107,0.2)' }}
        >
          <span className="font-medium text-kb-teal">{selected.size} selected</span>
          <div className="flex gap-2 ml-2">
            {(['active', 'draft', 'archived'] as const).map((s) => (
              <button
                key={s}
                onClick={() => bulkMutation.mutate({ ids: [...selected], newStatus: s })}
                disabled={bulkMutation.isPending}
                className="px-3 py-1 rounded-md border text-xs font-medium hover:bg-white transition-colors"
              >
                {s === 'active' ? 'Activate' : s === 'draft' ? 'Move to draft' : 'Archive'}
              </button>
            ))}
            <button
              onClick={() => setBulkOrgOpen(true)}
              className="px-3 py-1 rounded-md border text-xs font-medium hover:bg-white transition-colors text-kb-teal border-kb-teal/40"
            >
              Organise
            </button>
          </div>
          <button onClick={() => setSelected(new Set())} className="ml-auto text-kb-muted hover:text-kb-charcoal" aria-label="Clear selection">
            ✕
          </button>
        </div>
      )}

      {/* Table */}
      <div className="card">
        {isError && (
          <div className="px-4 py-3 text-sm border-b border-red-100 bg-red-50 text-red-700">
            Failed to load products. {errorMessage}
          </div>
        )}
        {isLoading ? (
          <div className="flex items-center justify-center py-20">
            <div className="w-6 h-6 border-2 border-kb-teal border-t-transparent rounded-full animate-spin" />
          </div>
        ) : products.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <svg className="w-12 h-12 text-gray-200 mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1"
                d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
            </svg>
            <p className="text-sm font-medium text-kb-charcoal mb-1">
              {hasFilters ? 'No products match your filters' : 'No products yet'}
            </p>
            {hasFilters ? (
              <button onClick={clearFilters} className="text-sm text-kb-teal hover:underline">Clear filters</button>
            ) : (
              <Link to="/products/new" className="text-sm text-kb-teal hover:underline">Add your first product</Link>
            )}
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-100">
                <th className="px-3 py-3 text-left w-10">
                  <input type="checkbox" checked={allSelected} onChange={toggleAll} className="rounded" aria-label="Select all" />
                </th>
                <th className="px-2 py-3 text-left w-14"></th>
                {([['name', 'Name / SKU'], [null, 'Category & occasion'], ['mrp', 'Price'], ['stock_qty', 'Stock'], [null, 'HSN & photos'], ['status', 'Status']] as Array<[SortCol | null, string]>).map(([col, label]) => {
                  if (!col) return <th key={label} className={`px-3 py-3 text-left font-medium text-kb-muted ${label === 'HSN & photos' ? 'hidden xl:table-cell' : ''}`}>{label}</th>;
                  const active = sortCol === col;
                  return (
                    <th key={col} onClick={() => handleSortCol(col)}
                      className={`px-3 py-3 text-left font-medium cursor-pointer select-none whitespace-nowrap transition-colors ${
                        active ? 'text-kb-teal' : 'text-kb-muted hover:text-kb-charcoal'}`}>
                      <span className="inline-flex items-center gap-1">
                        {label}
                        <span className="text-[10px]">{active ? (sortDir === 'asc' ? '▲' : '▼') : '⇅'}</span>
                      </span>
                    </th>
                  );
                })}
                <th className="px-3 py-3 w-12"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {products.map((p) => {
                const editingPrice = editing?.id === p.id && editing.what === 'price';
                const editingStock = editing?.id === p.id && editing.what === 'stock';
                return (
                  <tr key={p.id} onClick={(e) => openRow(e, p)} className="hover:bg-gray-50 transition-colors cursor-pointer">
                    <td className="px-3 py-3">
                      <input type="checkbox" checked={selected.has(p.id)} onChange={() => toggleOne(p.id)} className="rounded"
                        aria-label={`Select ${p.name}`} />
                    </td>
                    <td className="px-2 py-3">
                      <ProductThumb image={p.primary_image} name={p.name} />
                    </td>
                    <td className="px-3 py-3 max-w-xs">
                      <Link to={`/products/${p.id}/edit`} className="font-medium text-kb-charcoal line-clamp-2 hover:text-kb-teal">{p.name}</Link>
                      <p className="text-xs text-kb-muted mt-0.5">{p.sku}</p>
                      {/* Narrow screens: HSN and photos here instead of their own column. */}
                      <div className="xl:hidden mt-1"><ChecksCell p={p} /></div>
                    </td>
                    <td className="px-3 py-3">
                      <FilingCell p={p} />
                    </td>
                    <td className="px-3 py-3">
                      {editingPrice ? (
                        <PriceEditor product={p} onDone={() => setEditing(null)} />
                      ) : (
                        <button type="button" onClick={() => setEditing({ id: p.id, what: 'price' })} title="Click to change the price"
                          className="text-left rounded px-1 -mx-1 hover:bg-white hover:ring-1 hover:ring-gray-200">
                          <PriceCell mrp={parseFloat(String(p.mrp))} salePrice={p.sale_price ? parseFloat(String(p.sale_price)) : null} />
                        </button>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      {editingStock ? (
                        <StockEditor product={p} onDone={() => setEditing(null)} />
                      ) : (
                        <button type="button" onClick={() => setEditing({ id: p.id, what: 'stock' })} title="Click to change the stock"
                          className="rounded px-1 -mx-1 hover:bg-white hover:ring-1 hover:ring-gray-200">
                          <StockCell qty={p.stock_qty} />
                        </button>
                      )}
                    </td>
                    <td className="px-3 py-3 hidden xl:table-cell">
                      <ChecksCell p={p} />
                    </td>
                    <td className="px-3 py-3">
                      <StatusBadge status={p.status} />
                    </td>
                    <td className="px-3 py-3 text-right">
                      <RowMenu>
                        {(close) => (
                          <>
                            <Link to={`/products/${p.id}/edit`} className={menuItem}>Edit</Link>
                            {p.status === 'active' && (
                              <a href={`${SITE_ORIGIN}/product/${p.slug}`} target="_blank" rel="noreferrer" className={menuItem} onClick={close}>
                                View on site ↗
                              </a>
                            )}
                            <button type="button" className={menuItem} onClick={() => { close(); setAdjustingProduct(p); }}>
                              Adjust stock, with a reason…
                            </button>
                            <button type="button" className={menuItem} disabled={cloneMutation.isPending}
                              onClick={() => { close(); cloneMutation.mutate(p.id); }}>
                              Clone
                            </button>
                            {isSuperAdmin && (
                              <>
                                <div className="my-1 border-t border-gray-100" />
                                <button type="button" className={`${menuItem} text-red-600 hover:bg-red-50`}
                                  onClick={() => { close(); handleDelete(p); }}>
                                  Delete for good…
                                </button>
                              </>
                            )}
                          </>
                        )}
                      </RowMenu>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Count and pages */}
      {meta.total > 0 && (
        <div className="flex items-center justify-between mt-4 text-sm">
          <p className="text-kb-muted">
            {meta.total} product{meta.total === 1 ? '' : 's'}
          </p>
          {meta.pages > 1 && (
            <div className="flex items-center gap-1">
              <button onClick={() => setPage(Math.max(1, page - 1))} disabled={page === 1}
                className="px-3 py-1 rounded border border-gray-200 text-kb-muted hover:bg-gray-50 disabled:opacity-40">‹</button>
              {Array.from({ length: meta.pages }, (_, i) => i + 1).map((n) => (
                <button key={n} onClick={() => setPage(n)}
                  className={`px-3 py-1 rounded border text-sm transition-colors ${
                    n === page ? 'border-kb-teal text-kb-teal font-medium' : 'border-gray-200 text-kb-muted hover:bg-gray-50'}`}>
                  {n}
                </button>
              ))}
              <button onClick={() => setPage(Math.min(meta.pages, page + 1))} disabled={page === meta.pages}
                className="px-3 py-1 rounded border border-gray-200 text-kb-muted hover:bg-gray-50 disabled:opacity-40">›</button>
            </div>
          )}
        </div>
      )}

      {adjustingProduct && (
        <StockAdjustModal product={adjustingProduct} onClose={() => setAdjustingProduct(null)} />
      )}

      {bulkOrgOpen && (
        <BulkOrgModal
          selectedIds={[...selected]}
          onClose={() => setBulkOrgOpen(false)}
          onDone={() => { setBulkOrgOpen(false); setSelected(new Set()); }}
        />
      )}
    </AdminLayout>
  );
}
