import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import AdminLayout from '../../components/Layout/AdminLayout';
import { api, SITE_ORIGIN } from '../../lib/api';
import { type FabricGuide, guideImageUrl, guideUrl } from './shared';

/** "Know your fabric" guides: what is live, where each shows, and their order. */
export default function FabricGuidesPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: guides = [], isLoading } = useQuery<FabricGuide[]>({
    queryKey: ['admin-fabric-guides'],
    queryFn: () => api.get('/admin/fabric-guides').then((r) => r.data.data ?? []),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['admin-fabric-guides'] });

  const toggleLive = useMutation({
    mutationFn: (g: FabricGuide) => api.put(`/admin/fabric-guides/${g.id}`, { is_active: !g.is_active }),
    onSuccess: (_r, g) => { toast.success(g.is_active ? `${g.name} is hidden` : `${g.name} is live`); refresh(); },
    onError: () => toast.error('Could not change the guide'),
  });

  const reorder = useMutation({
    mutationFn: (ids: string[]) => api.put('/admin/fabric-guides/reorder', { ids }),
    onSuccess: refresh,
    onError: () => { toast.error('Could not change the order'); refresh(); },
  });

  const move = (index: number, by: -1 | 1) => {
    const ids = guides.map((g) => g.id);
    const to = index + by;
    if (to < 0 || to >= ids.length) return;
    [ids[index], ids[to]] = [ids[to], ids[index]];
    // Show the new order at once; the server confirms it.
    queryClient.setQueryData<FabricGuide[]>(['admin-fabric-guides'], ids.map((id) => guides.find((g) => g.id === id)!));
    reorder.mutate(ids);
  };

  const openRow = (e: React.MouseEvent, g: FabricGuide) => {
    if ((e.target as HTMLElement).closest('button, a, input, label')) return;
    navigate(`/fabric-guides/${g.id}/edit`);
  };

  const live = guides.filter((g) => g.is_active).length;

  return (
    <AdminLayout
      title="Fabric guides"
      action={
        <Link to="/fabric-guides/new" className="btn-primary">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" />
          </svg>
          New guide
        </Link>
      }
    >
      <p className="mb-4 text-sm text-kb-muted max-w-3xl">
        The "Know your fabric" pages at{' '}
        <a href={`${SITE_ORIGIN}/fabrics`} target="_blank" rel="noreferrer" className="text-kb-teal hover:underline">/fabrics</a>.
        A guide shows on a product's page, and as an ⓘ link in the menu, when a category the
        product is in has the same name or web address as the guide.
        {guides.length > 0 && <> {live} of {guides.length} live.</>}
      </p>

      {isLoading ? (
        <div className="card p-10 flex items-center justify-center">
          <div className="w-6 h-6 border-2 border-kb-teal border-t-transparent rounded-full animate-spin" />
        </div>
      ) : guides.length === 0 ? (
        <div className="card p-10 text-center text-kb-muted">
          No guides yet. <Link to="/fabric-guides/new" className="text-kb-teal hover:underline">Write the first one</Link>
        </div>
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-100 bg-gray-50">
                <th className="px-4 py-3 text-left font-medium text-kb-muted w-20">Order</th>
                <th className="px-4 py-3 text-left font-medium text-kb-muted">Guide</th>
                <th className="px-4 py-3 text-left font-medium text-kb-muted">Shows on products in</th>
                <th className="px-4 py-3 text-center font-medium text-kb-muted">Live</th>
                <th className="px-4 py-3 text-right font-medium text-kb-muted" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {guides.map((g, i) => {
                const cats = g.categories ?? [];
                return (
                  <tr key={g.id} onClick={(e) => openRow(e, g)} className="hover:bg-gray-50 transition-colors cursor-pointer">
                    <td className="px-4 py-3">
                      <div className="flex gap-1">
                        <button type="button" aria-label={`Move ${g.name} up`} disabled={i === 0 || reorder.isPending}
                          onClick={() => move(i, -1)}
                          className="w-7 h-7 rounded border border-gray-200 text-kb-muted hover:bg-white disabled:opacity-30">↑</button>
                        <button type="button" aria-label={`Move ${g.name} down`} disabled={i === guides.length - 1 || reorder.isPending}
                          onClick={() => move(i, 1)}
                          className="w-7 h-7 rounded border border-gray-200 text-kb-muted hover:bg-white disabled:opacity-30">↓</button>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        {g.image ? (
                          <img src={guideImageUrl(g.image)} alt="" className="w-14 h-10 rounded object-cover bg-gray-100 flex-shrink-0" />
                        ) : (
                          <div className="w-14 h-10 rounded bg-gray-100 flex-shrink-0 grid place-items-center text-[10px] text-kb-muted">No picture</div>
                        )}
                        <div className="min-w-0">
                          <p className="font-medium text-kb-charcoal">{g.name}</p>
                          <p className="text-xs text-kb-muted truncate max-w-md">{g.tagline || '—'}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {cats.length > 0 ? (
                        <span className="text-kb-charcoal">
                          {cats.map((c) => `${c.name} (${c.live_products} live)`).join(', ')}
                        </span>
                      ) : (
                        <span className="text-amber-700" title="No category has this guide's name or web address">
                          No matching category
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <label className="inline-flex items-center cursor-pointer">
                        <input type="checkbox" className="rounded" checked={g.is_active}
                          disabled={toggleLive.isPending}
                          onChange={() => toggleLive.mutate(g)}
                          aria-label={`${g.name} live`} />
                      </label>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <Link to={`/fabric-guides/${g.id}/edit`} className="text-kb-teal hover:underline mr-4">Edit</Link>
                      {g.is_active && (
                        <a href={guideUrl(g.slug)} target="_blank" rel="noreferrer" className="text-kb-muted hover:text-kb-teal">View ↗</a>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </AdminLayout>
  );
}
