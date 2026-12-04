import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { isTauriRuntime } from '../services/native/environment';
import { getNativeFileMtime, readNativeFile } from '../services/workspace/client';
import { isNativeFileHandle, isNativeWorkspaceFileHandle } from '../services/workspace';

export function resolveNativeAbsolutePath(handle: unknown): string | null {
  if (isNativeFileHandle(handle)) {
    return handle.path;
  }
  if (isNativeWorkspaceFileHandle(handle)) {
    const root = handle.workspaceId.replace(/[\\/]+$/, '');
    const rel = handle.path.replace(/^[\\/]+/, '');
    return `${root}/${rel}`;
  }
  return null;
}

interface UseDocumentExternalSyncOptions {
  activeFileHandle: unknown;
  contentRef: MutableRefObject<string>;
  lastSavedContentRef: MutableRefObject<string>;
  syncDocumentContent: (nextContent: string) => void;
  showToast: (message: string, type?: 'info' | 'warning' | 'error') => void;
  showErrorToast: (message: string) => void;
}

export function useDocumentExternalSync({
  activeFileHandle,
  contentRef,
  lastSavedContentRef,
  syncDocumentContent,
  showToast,
  showErrorToast,
}: UseDocumentExternalSyncOptions) {
  const lastKnownMtimeRef = useRef<number>(0);
  const activeFilePathRef = useRef<string | null>(null);
  const [externalModifiedPath, setExternalModifiedPath] = useState<string | null>(null);

  const refreshKnownMtime = useCallback(async (handle: unknown) => {
    if (!isTauriRuntime()) return;
    const filePath = resolveNativeAbsolutePath(handle);
    if (!filePath || filePath !== activeFilePathRef.current) return;
    try {
      const mtime = await getNativeFileMtime(filePath);
      if (filePath === activeFilePathRef.current) {
        lastKnownMtimeRef.current = mtime;
      }
    } catch {
      // Ignore transient mtime read errors
    }
  }, []);

  useEffect(() => {
    setExternalModifiedPath(null);
    lastKnownMtimeRef.current = 0;

    if (!isTauriRuntime()) {
      activeFilePathRef.current = null;
      return;
    }
    const filePath = resolveNativeAbsolutePath(activeFileHandle);
    activeFilePathRef.current = filePath;
    if (!filePath) {
      return;
    }

    let cancelled = false;
    getNativeFileMtime(filePath)
      .then((mtime) => {
        if (!cancelled) {
          lastKnownMtimeRef.current = mtime;
        }
      })
      .catch(() => {});

    const checkExternalChange = async () => {
      try {
        const mtime = await getNativeFileMtime(filePath);
        if (cancelled) return;
        if (lastKnownMtimeRef.current > 0 && mtime > lastKnownMtimeRef.current) {
          const diskContent = await readNativeFile(filePath);
          if (cancelled) return;
          if (diskContent !== contentRef.current) {
            setExternalModifiedPath(filePath);
          } else {
            lastKnownMtimeRef.current = mtime;
          }
        }
      } catch {
        // file may be momentarily locked
      }
    };

    const interval = setInterval(checkExternalChange, 3000);
    const onFocus = () => {
      void checkExternalChange();
    };
    window.addEventListener('focus', onFocus);

    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [activeFileHandle, contentRef]);

  const handleReloadExternalFile = useCallback(async () => {
    const targetPath = externalModifiedPath;
    if (!targetPath || targetPath !== activeFilePathRef.current) {
      setExternalModifiedPath(null);
      return;
    }
    try {
      const diskContent = await readNativeFile(targetPath);
      if (targetPath !== activeFilePathRef.current) {
        setExternalModifiedPath(null);
        return;
      }
      syncDocumentContent(diskContent);
      const mtime = await getNativeFileMtime(targetPath);
      if (targetPath === activeFilePathRef.current) {
        lastKnownMtimeRef.current = mtime;
      }
      lastSavedContentRef.current = diskContent;
      setExternalModifiedPath(null);
      showToast('已从磁盘重新载入外部修改的内容', 'info');
    } catch {
      showErrorToast('重新载入文件失败，请检查文件权限');
    }
  }, [externalModifiedPath, lastSavedContentRef, showErrorToast, showToast, syncDocumentContent]);

  const handleDismissExternalFile = useCallback(async () => {
    if (!externalModifiedPath) return;
    try {
      const mtime = await getNativeFileMtime(externalModifiedPath);
      lastKnownMtimeRef.current = mtime;
    } catch {
      // ignore
    }
    setExternalModifiedPath(null);
    showToast('已保留当前编辑器中的内容', 'info');
  }, [externalModifiedPath, showToast]);

  return {
    externalModifiedPath,
    refreshKnownMtime,
    handleReloadExternalFile,
    handleDismissExternalFile,
  };
}
