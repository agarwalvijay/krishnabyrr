import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { parseBackupLog, readBackupStatus } from './backup-status';

const now = new Date('2026-12-31T12:00:00Z');

describe('backup status', () => {
  it('reports the newest good backup and skips other lines', () => {
    const s = parseBackupLog([
      '2026-12-30T21:00:40Z OK 95K kb-2026-12-30T2100Z.dump',
      'Average throughput: 1.6MiB/s',
      '2026-12-31T03:16:30Z OK 96K kb-2026-12-31T0314Z.dump',
      '',
    ].join('\n'), now);
    expect(s).toMatchObject({ configured: true, last_ok_at: '2026-12-31T03:16:30Z', last_ok_size: '96K', failed_at: null, stale: false });
  });

  it('reports a failure when the newest run failed, keeping the last good one', () => {
    const s = parseBackupLog('2026-12-30T03:16:30Z OK 96K a.dump\n2026-12-31T03:00:05Z FAIL upload of the database\n', now);
    expect(s).toMatchObject({ last_ok_at: '2026-12-30T03:16:30Z', failed_at: '2026-12-31T03:00:05Z', failed_reason: 'upload of the database', stale: true });
  });

  it('clears the failure once a later run succeeds', () => {
    const s = parseBackupLog('2026-12-30T21:00:05Z FAIL pg_dump\n2026-12-31T09:00:00Z OK 96K b.dump\n', now);
    expect(s).toMatchObject({ failed_at: null, stale: false });
  });

  it('is stale when no backup ran in over a day, and when there is none', () => {
    expect(parseBackupLog('2026-12-30T08:00:00Z OK 96K a.dump\n', now).stale).toBe(true);
    expect(parseBackupLog('', now)).toMatchObject({ last_ok_at: null, stale: true });
  });

  it('says backups are not set up when there is no log', async () => {
    const before = process.env.BACKUP_LOG;
    process.env.BACKUP_LOG = path.join(os.tmpdir(), `kb-no-such-log-${Date.now()}`);
    expect((await readBackupStatus()).configured).toBe(false);
    const file = `${process.env.BACKUP_LOG}.log`;
    await fs.writeFile(file, `${new Date().toISOString().replace(/\.\d+Z$/, 'Z')} OK 1K x.dump\n`);
    process.env.BACKUP_LOG = file;
    expect(await readBackupStatus()).toMatchObject({ configured: true, stale: false });
    await fs.unlink(file);
    process.env.BACKUP_LOG = before;
  });
});
