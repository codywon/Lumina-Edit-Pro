export interface HistorySnapshot {
  id: string;
  timestamp: number;
  formattedTime: string;
  source: 'save' | 'auto' | 'manual';
  charCount: number;
  preview: string;
  content: string;
}

const STORAGE_PREFIX = 'lumina_history_';
const MAX_SNAPSHOTS_PER_DOC = 30;
export const MAX_SINGLE_SNAPSHOT_CHARS = 500_000;
export const MAX_TOTAL_HISTORY_CHARS = 1_500_000;

function formatTimestamp(time: number): string {
  const d = new Date(time);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');

  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();

  const timeStr = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  if (isToday) {
    return `今天 ${timeStr}`;
  }
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${timeStr}`;
}

export function getSnapshots(docKey: string): HistorySnapshot[] {
  if (!docKey) return [];
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${docKey}`);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch (e) {
    console.error('Failed to load history snapshots:', e);
    return [];
  }
}

function getTotalHistoryChars(excludeKey?: string): number {
  let total = 0;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith(STORAGE_PREFIX) && key !== excludeKey) {
      total += (localStorage.getItem(key) || '').length;
    }
  }
  return total;
}

function evictOldestSnapshot(excludeKey?: string): boolean {
  let oldestKey: string | null = null;
  let oldestIndex = -1;
  let oldestTs = Infinity;
  let oldestList: HistorySnapshot[] | null = null;

  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || !key.startsWith(STORAGE_PREFIX) || key === excludeKey) continue;
    try {
      const list = JSON.parse(localStorage.getItem(key) || '[]') as HistorySnapshot[];
      list.forEach((snap, idx) => {
        if (snap.timestamp < oldestTs) {
          oldestTs = snap.timestamp;
          oldestKey = key;
          oldestIndex = idx;
          oldestList = list;
        }
      });
    } catch {
      localStorage.removeItem(key);
      return true;
    }
  }

  if (!oldestKey || !oldestList || oldestIndex < 0) {
    return false;
  }

  oldestList.splice(oldestIndex, 1);
  if (oldestList.length === 0) {
    localStorage.removeItem(oldestKey);
  } else {
    localStorage.setItem(oldestKey, JSON.stringify(oldestList));
  }
  return true;
}

export function saveSnapshot(
  docKey: string,
  content: string,
  source: 'save' | 'auto' | 'manual' = 'save'
): HistorySnapshot | null {
  if (!docKey || !content || content.trim().length === 0) return null;
  if (content.length > MAX_SINGLE_SNAPSHOT_CHARS) {
    console.warn('Snapshot skipped: document exceeds maximum snapshot size budget');
    return null;
  }

  const targetKey = `${STORAGE_PREFIX}${docKey}`;
  try {
    const snapshots = getSnapshots(docKey);
    const now = Date.now();

    // Avoid saving identical snapshots if content is unchanged from the latest snapshot
    if (snapshots.length > 0 && snapshots[0].content === content) {
      return snapshots[0];
    }

    const firstLine = content.split('\n').find((l) => l.trim().length > 0) || '无标题';
    const preview = firstLine.replace(/^[#*`\s-]+/, '').trim().slice(0, 60);

    const newSnapshot: HistorySnapshot = {
      id: `snap_${now}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: now,
      formattedTime: formatTimestamp(now),
      source,
      charCount: content.length,
      preview,
      content,
    };

    let updated = [newSnapshot, ...snapshots].slice(0, MAX_SNAPSHOTS_PER_DOC);
    let serialized = JSON.stringify(updated);

    // Enforce global localStorage budget so timeline never crowds out user settings or AI keys
    while (getTotalHistoryChars(targetKey) + serialized.length > MAX_TOTAL_HISTORY_CHARS) {
      if (evictOldestSnapshot(targetKey)) continue;
      if (updated.length > 1) {
        updated = updated.slice(0, -1);
        serialized = JSON.stringify(updated);
        continue;
      }
      break;
    }

    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        localStorage.setItem(targetKey, serialized);
        return newSnapshot;
      } catch {
        if (evictOldestSnapshot(targetKey)) continue;
        if (updated.length > 1) {
          updated = updated.slice(0, -1);
          serialized = JSON.stringify(updated);
          continue;
        }
        return null;
      }
    }
    return null;
  } catch (e) {
    console.warn('Failed to save history snapshot (storage quota may be full):', e);
    return null;
  }
}

export function deleteSnapshot(docKey: string, snapshotId: string): void {
  if (!docKey || !snapshotId) return;
  try {
    const snapshots = getSnapshots(docKey);
    const updated = snapshots.filter((s) => s.id !== snapshotId);
    localStorage.setItem(`${STORAGE_PREFIX}${docKey}`, JSON.stringify(updated));
  } catch (e) {
    console.error('Failed to delete snapshot:', e);
  }
}

export function clearSnapshots(docKey: string): void {
  if (!docKey) return;
  try {
    localStorage.removeItem(`${STORAGE_PREFIX}${docKey}`);
  } catch (e) {
    console.error('Failed to clear snapshots:', e);
  }
}
