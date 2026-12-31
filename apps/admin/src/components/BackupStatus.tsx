import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';

// How the nightly backup of the database and photos went (GET /admin/dashboard/backup).

interface BackupStatus {
  configured: boolean;
  last_ok_at: string | null;
  last_ok_size: string | null;
  failed_at: string | null;
  failed_reason: string | null;
  stale: boolean;
}

function useBackupStatus() {
  return useQuery<BackupStatus>({
    queryKey: ['admin-backup-status'],
    queryFn: () => api.get('/admin/dashboard/backup').then((r) => r.data.data),
    refetchInterval: 30 * 60 * 1000,
    staleTime: 5 * 60 * 1000,
  });
}

/** "today at 2:30 am", "yesterday at 2:30 am" or "29 Dec at 2:30 am", in India time. */
function when(iso: string): string {
  const tz = 'Asia/Kolkata';
  const d = new Date(iso);
  const day = (x: Date) => x.toLocaleDateString('en-CA', { timeZone: tz });
  const time = d.toLocaleTimeString('en-IN', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).toLowerCase();
  const now = new Date();
  if (day(d) === day(now)) return `today at ${time}`;
  if (day(d) === day(new Date(now.getTime() - 864e5))) return `yesterday at ${time}`;
  return `${d.toLocaleDateString('en-IN', { timeZone: tz, day: 'numeric', month: 'short' })} at ${time}`;
}

function problem(s: BackupStatus): string | null {
  if (!s.configured) return null;
  if (s.failed_at) return `The backup ${when(s.failed_at)} failed: ${s.failed_reason ?? 'no reason given'}.`;
  if (s.stale) return s.last_ok_at ? `No backup since ${when(s.last_ok_at)}: the nightly backup may have stopped.` : 'No backup has run yet.';
  return null;
}

const lastGood = (s: BackupStatus) => (s.last_ok_at ? ` Last good backup: ${when(s.last_ok_at)}.` : '');

/** Dashboard line: green when the last backup worked, red when it did not. */
export function BackupLine() {
  const { data: s } = useBackupStatus();
  if (!s?.configured) return null;
  const bad = problem(s);
  return (
    <div role="status" className={`flex items-start gap-2 rounded-lg border px-4 py-2.5 text-sm ${bad ? 'border-red-200 bg-red-50 text-red-800' : 'border-green-200 bg-green-50 text-green-800'}`}>
      <span aria-hidden="true" className={`mt-1.5 w-2 h-2 rounded-full flex-shrink-0 ${bad ? 'bg-red-500' : 'bg-green-500'}`} />
      <span>
        {bad ? <><strong>Backup problem.</strong> {bad}{s.failed_at ? lastGood(s) : ''}</>
          : <>Database and photos backed up {when(s.last_ok_at!)}{s.last_ok_size ? ` (${s.last_ok_size})` : ''}.</>}
      </span>
    </div>
  );
}

/** Banner for every other admin page, shown only when something is wrong. */
export function BackupBanner() {
  const { data: s } = useBackupStatus();
  const bad = s && problem(s);
  if (!bad) return null;
  return (
    <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800">
      <strong>Backup problem.</strong> {bad}{s!.failed_at ? lastGood(s!) : ''}
    </div>
  );
}
