import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveNativeAbsolutePath, useDocumentExternalSync } from './useDocumentExternalSync';
import { createNativeFileHandle, createNativeWorkspaceFileHandle } from '../services/workspace/nativeHandle';

describe('resolveNativeAbsolutePath', () => {
  it('returns the path directly for single native file handles', () => {
    const handle = createNativeFileHandle('D:/Notes/guide.md', 'guide.md');
    expect(resolveNativeAbsolutePath(handle)).toBe('D:/Notes/guide.md');
  });

  it('combines workspaceId and relative path for native workspace file handles', () => {
    const handle = createNativeWorkspaceFileHandle('D:/Workspace/', '/docs/arch.md', 'arch.md');
    expect(resolveNativeAbsolutePath(handle)).toBe('D:/Workspace/docs/arch.md');
  });

  it('returns null for browser or unknown handles', () => {
    expect(resolveNativeAbsolutePath({ kind: 'file', name: 'browser.md' })).toBeNull();
    expect(resolveNativeAbsolutePath(null)).toBeNull();
  });
});

describe('useDocumentExternalSync', () => {
  afterEach(() => {
    delete (window as any).__TAURI_INTERNALS__;
    vi.restoreAllMocks();
  });

  it('clears externalModifiedPath when switching to another native file so old content is never reloaded into the new file', async () => {
    let mtimeA = 100;
    const mockInvoke = vi.fn(async (cmd: string, args?: { payload?: { path?: string } }) => {
      const targetPath = args?.payload?.path;
      if (cmd === 'file_mtime') {
        return targetPath === 'D:/Notes/A.md' ? mtimeA : 500;
      }
      if (cmd === 'file_read') {
        return targetPath === 'D:/Notes/A.md' ? '# modified A on disk' : '# B';
      }
      return null;
    });
    (window as any).__TAURI_INTERNALS__ = { invoke: mockInvoke };

    const handleA = createNativeFileHandle('D:/Notes/A.md', 'A.md');
    const handleB = createNativeFileHandle('D:/Notes/B.md', 'B.md');
    const contentRef = { current: '# A' };
    const lastSavedContentRef = { current: '# A' };
    const syncDocumentContent = vi.fn();

    const { result, rerender } = renderHook(
      ({ activeFileHandle }) =>
        useDocumentExternalSync({
          activeFileHandle,
          contentRef,
          lastSavedContentRef,
          syncDocumentContent,
          showToast: vi.fn(),
          showErrorToast: vi.fn(),
        }),
      { initialProps: { activeFileHandle: handleA } }
    );

    await act(async () => {
      await Promise.resolve();
    });

    mtimeA = 200;
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.externalModifiedPath).toBe('D:/Notes/A.md');

    contentRef.current = '# B';
    rerender({ activeFileHandle: handleB });

    expect(result.current.externalModifiedPath).toBeNull();

    await act(async () => {
      await result.current.handleReloadExternalFile();
    });
    expect(syncDocumentContent).not.toHaveBeenCalled();
  });
});
