import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearSnapshots,
  getSnapshots,
  MAX_SINGLE_SNAPSHOT_CHARS,
  MAX_TOTAL_HISTORY_CHARS,
  saveSnapshot,
} from './timeline';

describe('timeline snapshot quota & deduplication', () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('deduplicates identical consecutive snapshots', () => {
    const first = saveSnapshot('doc-a', '# Hello\n\nWorld', 'save');
    const second = saveSnapshot('doc-a', '# Hello\n\nWorld', 'save');

    expect(first).not.toBeNull();
    expect(second?.id).toBe(first?.id);
    expect(getSnapshots('doc-a')).toHaveLength(1);
  });

  it('skips oversized single-document snapshots without touching settings', () => {
    localStorage.setItem('app-settings', '{"fontSize":16}');
    const huge = 'a'.repeat(MAX_SINGLE_SNAPSHOT_CHARS + 10);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const snap = saveSnapshot('huge-doc', huge, 'save');

    expect(snap).toBeNull();
    expect(getSnapshots('huge-doc')).toHaveLength(0);
    expect(localStorage.getItem('app-settings')).toBe('{"fontSize":16}');
    warnSpy.mockRestore();
  });

  it('evicts oldest snapshots across documents when exceeding total storage budget', () => {
    const chunk = 'x'.repeat(350_000);
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => {
      now += 1000;
      return now;
    });

    for (let i = 0; i < 4; i++) {
      saveSnapshot(`old-doc-${i}`, `${i}-${chunk}`, 'save');
    }
    expect(getSnapshots('old-doc-0')).toHaveLength(1);

    // Writing another large snapshot pushes total chars past MAX_TOTAL_HISTORY_CHARS (1.5M)
    const newest = saveSnapshot('new-doc', `new-${chunk}`, 'save');
    expect(newest).not.toBeNull();
    expect(getSnapshots('new-doc')).toHaveLength(1);
    expect(getSnapshots('old-doc-0')).toHaveLength(0);

    clearSnapshots('new-doc');
    expect(MAX_TOTAL_HISTORY_CHARS).toBe(1_500_000);
  });

  it('does not double-count the target document existing snapshots against other documents', () => {
    let now = 2_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => {
      now += 1000;
      return now;
    });

    // doc-b uses ~150k chars, doc-a accumulates ~900k chars across 2 saves, then saves ~400k more (total ~1.45M < 1.5M)
    saveSnapshot('doc-b', `b-${'b'.repeat(150_000)}`, 'save');
    saveSnapshot('doc-a', `a1-${'a'.repeat(450_000)}`, 'save');
    saveSnapshot('doc-a', `a2-${'a'.repeat(450_000)}`, 'save');
    const third = saveSnapshot('doc-a', `a3-${'a'.repeat(400_000)}`, 'save');

    expect(third).not.toBeNull();
    expect(getSnapshots('doc-a')).toHaveLength(3);
    expect(getSnapshots('doc-b')).toHaveLength(1);
  });
});
