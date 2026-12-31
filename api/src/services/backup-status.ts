import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';

/**
 * The nightly backup (~/bin/kb-backup.sh on the server) writes one line a
 * run to its log: "<UTC time> OK <size> <file>" or "<UTC time> FAIL <reason>".
 * Other lines in the log (gcloud's own messages) are skipped.
 */
export interface BackupStatus {
  /** No log: backups are not set up here (as on a developer's machine). */
  configured:    boolean;
  last_ok_at:    string | null;
  last_ok_size:  string | null;
  /** The newest run failed: when and why. */
  failed_at:     string | null;
  failed_reason: string | null;
  /** No good backup in the last STALE_HOURS: the nightly job may not be running. */
  stale:         boolean;
}

export const STALE_HOURS = 26;
const LINE = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ) (OK|FAIL) ?(.*)$/;

export function parseBackupLog(text: string, now: Date = new Date()): BackupStatus {
  let lastOk: { at: string; size: string } | null = null;
  let last: { at: string; ok: boolean; rest: string } | null = null;
  for (const line of text.split('\n')) {
    const m = LINE.exec(line.trim());
    if (!m) continue;
    const [, at, kind, rest] = m;
    last = { at, ok: kind === 'OK', rest };
    if (kind === 'OK') lastOk = { at, size: rest.split(' ')[0] || '' };
  }
  const failed = last && !last.ok ? last : null;
  const stale = !lastOk || now.getTime() - Date.parse(lastOk.at) > STALE_HOURS * 3600 * 1000;
  return {
    configured:    true,
    last_ok_at:    lastOk?.at ?? null,
    last_ok_size:  lastOk?.size || null,
    failed_at:     failed?.at ?? null,
    failed_reason: failed?.rest || null,
    stale,
  };
}

export async function readBackupStatus(): Promise<BackupStatus> {
  const file = process.env.BACKUP_LOG || path.join(os.homedir(), 'backups', 'backup.log');
  try {
    const text = await fs.readFile(file, 'utf8');
    return parseBackupLog(text.slice(-64 * 1024));
  } catch {
    return { configured: false, last_ok_at: null, last_ok_size: null, failed_at: null, failed_reason: null, stale: false };
  }
}
