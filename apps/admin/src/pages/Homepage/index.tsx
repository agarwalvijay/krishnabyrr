import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import AdminLayout from '../../components/Layout/AdminLayout';
import { api, imageUrl } from '../../lib/api';
import ProductSectionForm, { type ProductSectionPayload } from './ProductSectionForm';
import BannerEditor, { slidesOf, HEIGHT_OPTIONS, type BannerPayload } from './BannerSlidesForm';
import AnnouncementBarCard from './AnnouncementBarCard';
import { FabricTilesForm, OccasionTilesForm, type FabricTilesPayload, type OccasionTilesPayload } from './TileSectionForms';

// ── Types ─────────────────────────────────────────────────────────────────────

type BlockType = 'banner' | 'product_section' | 'fabric_tiles' | 'occasion_tiles';

const BLOCK_TYPE_LABELS: Record<BlockType, string> = {
  banner: 'Banner',
  product_section: 'Product Section',
  fabric_tiles: 'Shop by fabric',
  occasion_tiles: 'Shop by occasion',
};

interface CollectionItem {
  id: string;
  name: string;
  slug: string;
  product_count: number;
}

interface CategoryItem {
  id: string;
  name: string;
  slug: string;
  parent_id?: string | null;
}

interface TagItem {
  id: string;
  value: string;
  group_name: string;
}

interface TagGroupData {
  label: string;
  is_filter: boolean;
  tags: TagItem[];
}

interface HomepageBlock {
  id: string;
  type: BlockType;
  display_order: number;
  is_active: boolean;
  payload: BannerPayload | ProductSectionPayload | FabricTilesPayload | OccasionTilesPayload;
  source_collection?: CollectionItem | null;
}

// ── FIX 7: Slide-Over with parallel data loading ──────────────────────────────

function BlockSlideOver({
  block,
  onClose,
}: {
  block: HomepageBlock | { type: BlockType; display_order: number } | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const isNew = !block || !('id' in block);
  const existingBlock = isNew ? null : (block as HomepageBlock);
  const [blockType, setBlockType] = useState<BlockType | null>(block?.type ?? null);
  const [isSaving, setIsSaving] = useState(false);

  // FIX 7: Pre-load all dropdown data in parallel, staleTime 5 min
  const { data: collectionsData, isLoading: loadingCols } = useQuery({
    queryKey: ['admin-collections'],
    queryFn: () =>
      api.get<{ data: CollectionItem[] }>('/admin/collections').then((r) => r.data.data),
    staleTime: 5 * 60 * 1000,
  });
  const { data: tagsData, isLoading: loadingTags } = useQuery({
    queryKey: ['tags-grouped'],
    queryFn: () =>
      api.get<{ data: Record<string, TagGroupData> }>('/tags').then((r) => r.data.data),
    staleTime: 5 * 60 * 1000,
  });
  const { data: categoriesData, isLoading: loadingCats } = useQuery({
    queryKey: ['admin-categories'],
    queryFn: () =>
      api.get<{ data: CategoryItem[] }>('/admin/categories').then((r) => r.data.data),
    staleTime: 5 * 60 * 1000,
  });

  const isLoadingFormData = loadingCols || loadingTags || loadingCats;
  const collections = collectionsData ?? [];
  const tags        = tagsData        ?? {};
  const categories  = categoriesData  ?? [];

  const handleBannerSave = async (payload: BannerPayload) => {
    setIsSaving(true);
    try {
      // Saving keeps a hidden banner hidden; a new one starts shown.
      const body = { type: 'banner', display_order: block?.display_order ?? 99, payload };
      if (isNew) await api.post('/admin/homepage/blocks', { ...body, is_active: true });
      else await api.put(`/admin/homepage/blocks/${existingBlock!.id}`, body);
      toast.success(isNew ? 'Block created' : 'Block updated');
      queryClient.invalidateQueries({ queryKey: ['admin-homepage-blocks'] });
      onClose();
    } catch {
      toast.error('Save failed');
    } finally {
      setIsSaving(false);
    }
  };

  const handleProductSectionSave = async (payload: ProductSectionPayload, pendingImage?: File) => {
    setIsSaving(true);
    try {
      const body = {
        type: 'product_section',
        display_order: block?.display_order ?? 99,
        is_active: true,
        payload,
      };
      const res = isNew
        ? await api.post<{ data: HomepageBlock }>('/admin/homepage/blocks', body)
        : await api.put<{ data: HomepageBlock }>(`/admin/homepage/blocks/${existingBlock!.id}`, body);
      // A new section's picture can only be uploaded once the section exists.
      if (pendingImage) {
        const fd = new FormData();
        fd.append('image', pendingImage);
        await api.post(`/admin/homepage/blocks/${res.data.data.id}/image?field=image_desktop`, fd,
          { headers: { 'Content-Type': 'multipart/form-data' } });
      }
      toast.success(isNew ? 'Block created' : 'Block updated');
      queryClient.invalidateQueries({ queryKey: ['admin-homepage-blocks'] });
      onClose();
    } catch {
      toast.error('Save failed');
    } finally {
      setIsSaving(false);
    }
  };

  const handleTilesSave = async (payload: FabricTilesPayload | OccasionTilesPayload) => {
    setIsSaving(true);
    try {
      const body = { type: blockType, display_order: block?.display_order ?? 99, payload };
      if (isNew) await api.post('/admin/homepage/blocks', { ...body, is_active: true });
      else await api.put(`/admin/homepage/blocks/${existingBlock!.id}`, body);
      toast.success(isNew ? 'Block created' : 'Block updated');
      queryClient.invalidateQueries({ queryKey: ['admin-homepage-blocks'] });
      onClose();
    } catch {
      toast.error('Save failed');
    } finally {
      setIsSaving(false);
    }
  };

  const existingPayload = existingBlock?.payload ?? {};

  const editTitle = (what: string) => `${isNew ? 'New' : 'Edit'} ${what}`;
  if (blockType && blockType !== 'banner' && !isLoadingFormData) {
    if (blockType === 'fabric_tiles') return (
      <FabricTilesForm title={editTitle('"Shop by fabric"')} onClose={onClose}
        defaultValues={existingPayload as Partial<FabricTilesPayload>} onSave={handleTilesSave} isSaving={isSaving} />
    );
    if (blockType === 'occasion_tiles') return (
      <OccasionTilesForm title={editTitle('"Shop by occasion"')} onClose={onClose}
        defaultValues={existingPayload as Partial<OccasionTilesPayload>} onSave={handleTilesSave} isSaving={isSaving} tagsData={tags} />
    );
    return (
      <ProductSectionForm title={editTitle('product section')} onClose={onClose}
        defaultValues={existingPayload as Partial<ProductSectionPayload>} onSave={handleProductSectionSave}
        blockId={existingBlock?.id ?? null} isSaving={isSaving} collections={collections} tagsData={tags} categories={categories} />
    );
  }

  // Banners have slides, fields and a preview: they get the large editor.
  if (blockType === 'banner') {
    const blocks = queryClient.getQueryData<{ data: HomepageBlock[] }>(['admin-homepage-blocks'])?.data ?? [];
    const firstOnPage = existingBlock ? blocks[0]?.id === existingBlock.id : blocks.length === 0;
    return (
      <BannerEditor
        title={isNew ? 'New banner' : 'Edit banner'}
        defaultValues={existingPayload as BannerPayload}
        onSave={handleBannerSave}
        isSaving={isSaving}
        onClose={onClose}
        collections={collections}
        categories={categories}
        firstOnPage={firstOnPage}
      />
    );
  }

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} />
      <div className="relative z-50 w-full max-w-md bg-white shadow-xl flex flex-col overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 sticky top-0 bg-white">
          <h2 className="font-semibold text-kb-charcoal text-base">
            {isNew ? 'Add Block' : 'Edit Block'}
          </h2>
          <button
            onClick={onClose}
            className="p-2 rounded-md hover:bg-gray-50 text-kb-muted"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="flex-1 px-5 py-5 space-y-5">
          {/* Block type selector — new blocks only */}
          {isNew && (
            <div>
              <label className="block text-sm font-semibold text-kb-charcoal mb-2">Block Type</label>
              <div className="grid grid-cols-2 gap-2">
                {(Object.keys(BLOCK_TYPE_LABELS) as BlockType[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setBlockType(t)}
                    className={[
                      'flex-1 py-2 text-sm rounded-md border transition-colors',
                      blockType === t
                        ? 'border-kb-teal bg-teal-50 text-kb-teal font-medium'
                        : 'border-gray-200 text-kb-muted hover:border-gray-300',
                    ].join(' ')}
                  >
                    {BLOCK_TYPE_LABELS[t]}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Single spinner while all form data loads */}
          {blockType === null ? (
            <p className="text-sm text-kb-muted">Choose what to add.</p>
          ) : isLoadingFormData ? (
            <div className="flex flex-col items-center justify-center py-12 gap-3">
              <div className="w-8 h-8 border-4 border-kb-teal border-t-transparent rounded-full animate-spin" />
              <p className="text-xs text-kb-muted">Loading form data…</p>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// ── FIX 5: Richer Block Cards ─────────────────────────────────────────────────

function BlockCard({
  block,
  onEdit,
  onDelete,
  onToggleActive,
}: {
  block: HomepageBlock;
  onEdit: () => void;
  onDelete: () => void;
  onToggleActive: () => void;
}) {
  const bp = block.payload as BannerPayload;
  const pp = block.payload as ProductSectionPayload;
  const slides = block.type === 'banner' ? slidesOf(bp) : [];
  const first = slides[0];

  const thumbnailUrl = first?.image_desktop ? imageUrl(first.image_desktop) : null;

  const sourceLabel = block.type === 'product_section'
    ? pp.source_label
      ?? (block.source_collection
        ? block.source_collection.name
        : pp.tag_group && pp.tag_value
          ? `${pp.tag_group}: ${pp.tag_value}`
          : pp.source_type === 'latest' ? 'Latest arrivals' : pp.collection_slug ?? '—')
    : null;

  return (
    <div className={[
      'flex items-center gap-3 bg-white border rounded-xl p-3 transition-opacity',
      block.is_active ? 'border-gray-100' : 'border-gray-100 opacity-60',
    ].join(' ')}>
      {/* Preview thumbnail / icon */}
      {block.type === 'banner' ? (
        thumbnailUrl ? (
          <img
            src={thumbnailUrl}
            alt=""
            className="flex-shrink-0 w-20 h-12 object-cover rounded-md border border-gray-100"
          />
        ) : (
          <div
            className="flex-shrink-0 w-20 h-12 rounded-md border border-gray-100 flex items-center justify-center"
            style={{ backgroundColor: first?.bg_color ?? '#FAF6EF' }}
          >
            <span className="text-xs font-semibold text-white/80 drop-shadow">A</span>
          </div>
        )
      ) : block.type === 'fabric_tiles' || block.type === 'occasion_tiles' ? (
        <div className="flex-shrink-0 w-20 h-12 rounded-md bg-amber-50 border border-amber-100 flex items-center justify-center gap-1">
          {block.type === 'fabric_tiles'
            ? [0, 1, 2].map((k) => <span key={k} className="w-3.5 h-3.5 rounded-full bg-amber-300/80" />)
            : [0, 1, 2].map((k) => <span key={k} className="w-3 h-5 rounded-sm bg-amber-300/80" />)}
        </div>
      ) : (
        <div className="flex-shrink-0 w-20 h-12 rounded-md bg-teal-50 border border-teal-100 flex items-center justify-center">
          <svg className="w-5 h-5 text-kb-teal" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
              d="M4 5a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1H5a1 1 0 01-1-1V5zm0 10a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1H5a1 1 0 01-1-1v-4zm10-10a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1V5zm0 10a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1v-4z"
            />
          </svg>
        </div>
      )}

      {/* Content */}
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-kb-charcoal truncate">
          {block.type === 'banner' ? first?.heading ?? 'Banner' : (block.payload as { heading?: string }).heading}
        </p>
        {block.type === 'product_section' && (
          <p className="text-xs text-kb-muted mt-0.5 truncate">
            {sourceLabel} · {pp.limit ?? 8} items
            {pp.show_view_all && pp.view_all_url ? ` · ${pp.view_all_url}` : ''}
          </p>
        )}
        {block.type === 'fabric_tiles' && (
          <p className="text-xs text-kb-muted mt-0.5 truncate">
            Fabric tiles · {(block.payload as FabricTilesPayload).fabrics?.length
              ? `${(block.payload as FabricTilesPayload).fabrics!.length} fabrics chosen`
              : 'every fabric with products'}
          </p>
        )}
        {block.type === 'occasion_tiles' && (
          <p className="text-xs text-kb-muted mt-0.5 truncate">
            Occasion tiles · {(block.payload as OccasionTilesPayload).tiles?.length ?? 0} tiles
          </p>
        )}
        {block.type === 'banner' && (
          <p className="text-xs text-kb-muted mt-0.5 truncate">
            {HEIGHT_OPTIONS.find((o) => o.value === (bp.height ?? 'lg'))?.label} banner
            {' · '}{slides.length === 1 ? '1 slide' : `${slides.length} slides`}
            {slides.some((x) => x.coupon_code) ? ` · offers: ${slides.filter((x) => x.coupon_code).map((x) => x.coupon_code).join(', ')}` : ''}
            {slides.length === 1 && first?.cta_href ? ` · → ${first.cta_href}` : ''}
          </p>
        )}
      </div>

      {/* Display order */}
      <span className="flex-shrink-0 text-xs text-kb-muted w-5 text-center">{block.display_order}</span>

      {/* Actions */}
      <div className="flex-shrink-0 flex items-center gap-2">
        <button
          onClick={onToggleActive}
          title={block.is_active ? 'Deactivate' : 'Activate'}
          className={`text-xs px-2 py-1 rounded-md border transition-colors ${
            block.is_active
              ? 'border-gray-200 text-kb-muted hover:text-kb-error hover:border-kb-error/30'
              : 'border-green-200 text-green-700 hover:bg-green-50'
          }`}
        >
          {block.is_active ? 'Hide' : 'Show'}
        </button>
        <button onClick={onEdit}   className="text-xs text-kb-teal hover:underline">Edit</button>
        <button onClick={onDelete} className="text-xs text-kb-error hover:underline">Del</button>
      </div>
    </div>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function HomepagePage() {
  const queryClient = useQueryClient();
  const [slideBlock, setSlideBlock] = useState<HomepageBlock | null | 'new'>(null);

  const { data, isLoading } = useQuery<{ data: HomepageBlock[] }>({
    queryKey: ['admin-homepage-blocks'],
    queryFn: () => api.get('/admin/homepage/blocks').then((r) => r.data),
  });

  const blocks = data?.data ?? [];

  const deleteMutation = {
    mutate: async (id: string) => {
      try {
        await api.delete(`/admin/homepage/blocks/${id}`);
        toast.success('Block deleted');
        queryClient.invalidateQueries({ queryKey: ['admin-homepage-blocks'] });
      } catch {
        toast.error('Delete failed');
      }
    },
  };

  const toggleActive = async (id: string, is_active: boolean) => {
    try {
      await api.put(`/admin/homepage/blocks/${id}`, { is_active });
      queryClient.invalidateQueries({ queryKey: ['admin-homepage-blocks'] });
    } catch {
      toast.error('Update failed');
    }
  };

  const reorder = async (reordered: HomepageBlock[]) => {
    try {
      await api.put('/admin/homepage/blocks/reorder', {
        blocks: reordered.map((b, i) => ({ id: b.id, display_order: i + 1 })),
      });
      queryClient.invalidateQueries({ queryKey: ['admin-homepage-blocks'] });
    } catch {
      toast.error('Reorder failed');
    }
  };

  const moveBlock = (index: number, direction: 'up' | 'down') => {
    const newBlocks = [...blocks];
    const target = direction === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= newBlocks.length) return;
    [newBlocks[index], newBlocks[target]] = [newBlocks[target], newBlocks[index]];
    reorder(newBlocks);
  };

  return (
    <AdminLayout
      title="Homepage Builder"
      action={
        <button
          onClick={() => setSlideBlock('new')}
          className="flex items-center gap-2 px-4 py-2 bg-kb-teal text-white text-sm font-medium rounded-lg hover:opacity-90"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          Add Block
        </button>
      }
    >
      <p className="text-sm text-kb-muted mb-5">
        Blocks are displayed in order on the homepage. Use ↑↓ to reorder, and Show or Hide to
        turn a block on or off. Changes show on the storefront within a minute.
      </p>

      <AnnouncementBarCard />

      {isLoading ? (
        <div className="flex justify-center py-12">
          <div className="w-8 h-8 border-4 border-kb-teal border-t-transparent rounded-full animate-spin" />
        </div>
      ) : blocks.length === 0 ? (
        <div className="text-center py-16 border-2 border-dashed border-gray-100 rounded-xl">
          <p className="text-kb-muted text-sm mb-3">No blocks yet.</p>
          <button
            onClick={() => setSlideBlock('new')}
            className="text-sm text-kb-teal hover:underline"
          >
            Add your first block →
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {blocks.map((block, index) => (
            <div key={block.id} className="flex items-center gap-2">
              {/* Up / down controls */}
              <div className="flex flex-col gap-0.5">
                <button
                  onClick={() => moveBlock(index, 'up')}
                  disabled={index === 0}
                  className="p-1 rounded hover:bg-gray-100 text-kb-muted disabled:opacity-30"
                  title="Move up"
                >
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
                  </svg>
                </button>
                <button
                  onClick={() => moveBlock(index, 'down')}
                  disabled={index === blocks.length - 1}
                  className="p-1 rounded hover:bg-gray-100 text-kb-muted disabled:opacity-30"
                  title="Move down"
                >
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
              </div>

              <div className="flex-1">
                <BlockCard
                  block={block}
                  onEdit={() => setSlideBlock(block)}
                  onDelete={() => {
                    if (confirm('Delete this block?')) deleteMutation.mutate(block.id);
                  }}
                  onToggleActive={() => toggleActive(block.id, !block.is_active)}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Slide-over */}
      {slideBlock !== null && (
        <BlockSlideOver
          block={slideBlock === 'new' ? null : (slideBlock as HomepageBlock)}
          onClose={() => setSlideBlock(null)}
        />
      )}
    </AdminLayout>
  );
}
