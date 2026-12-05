import { isTauriRuntime } from '../native';
import { getNativeInvoke } from '../native';
import { CurrentExeInfo, DownloadProgress, ReleaseInfo, UpdateCheckResult } from './types';
import { isNewerVersion } from './version';

export const CURRENT_APP_VERSION = '1.1.9';
export const DEFAULT_UPDATE_FEED_URL = 'https://api.github.com/repos/codywon/Lumina-Edit-Pro/releases/latest';

export async function getCurrentExeInfo(): Promise<CurrentExeInfo | null> {
  if (!isTauriRuntime()) return null;
  try {
    const invoke = getNativeInvoke();
    return await invoke<CurrentExeInfo>('app_get_exe_info');
  } catch (err) {
    console.warn('Failed to get exe info:', err);
    return null;
  }
}

export async function checkForUpdate(options: {
  feedUrl?: string;
  githubToken?: string;
} = {}): Promise<UpdateCheckResult> {
  const url = options.feedUrl?.trim() || DEFAULT_UPDATE_FEED_URL;
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github.v3+json',
  };

  const token = options.githubToken?.trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const res = await fetch(url, { headers });
    if (!res.ok) {
      if (res.status === 404) {
        return {
          hasUpdate: false,
          currentVersion: CURRENT_APP_VERSION,
          error: '未找到发布版本记录，当前可能已是最新版本',
        };
      }
      return {
        hasUpdate: false,
        currentVersion: CURRENT_APP_VERSION,
        error: `检查更新失败 (HTTP ${res.status}): ${res.statusText}`,
      };
    }

    const data = await res.json();
    const tagName = data.tag_name || '';
    const version = tagName.replace(/^[vV]/, '');
    const body = data.body || '';
    const name = data.name || tagName;
    const publishedAt = data.published_at || '';
    const htmlUrl = data.html_url || '';

    // Find the Windows executable asset
    const assets = Array.isArray(data.assets) ? data.assets : [];
    const exeAsset =
      assets.find((a: any) => a.name?.toLowerCase().endsWith('.exe')) ||
      assets[0];

    const rawDigest = typeof exeAsset?.digest === 'string' ? exeAsset.digest.trim() : '';
    const assetSha256 = rawDigest
      ? rawDigest.replace(/^sha256:/i, '')
      : undefined;

    const latestRelease: ReleaseInfo = {
      version,
      tagName,
      name,
      body,
      publishedAt,
      assetUrl: exeAsset?.browser_download_url || '',
      assetName: exeAsset?.name || 'Lumina-Edit-Pro.exe',
      assetSize: exeAsset?.size || 0,
      assetSha256,
      htmlUrl,
    };

    const hasUpdate = isNewerVersion(version, CURRENT_APP_VERSION);

    return {
      hasUpdate,
      currentVersion: CURRENT_APP_VERSION,
      latestRelease,
    };
  } catch (err: any) {
    return {
      hasUpdate: false,
      currentVersion: CURRENT_APP_VERSION,
      error: err?.message || '网络连接失败，请检查网络设置',
    };
  }
}

export async function downloadUpdate(
  assetUrl: string,
  totalExpectedBytes: number,
  onProgress?: (progress: DownloadProgress) => void,
  abortSignal?: AbortSignal,
  githubToken?: string,
  expectedSha256?: string
): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error('仅在桌面客户端环境下支持自动下载与安装');
  }

  const cleanUrl = assetUrl?.trim();
  if (!cleanUrl || !(cleanUrl.startsWith('https://') || cleanUrl.startsWith('http://'))) {
    throw new Error('当前版本未提供有效的可执行安装包下载地址');
  }

  if (abortSignal?.aborted) {
    await cancelUpdate();
    throw new Error('下载已由用户取消');
  }

  const invoke = getNativeInvoke();
  let unlisten: (() => void) | null = null;
  const onAbort = () => {
    void cancelUpdate();
  };

  try {
    abortSignal?.addEventListener('abort', onAbort, { once: true });

    try {
      const { listen } = await import('@tauri-apps/api/event');
      unlisten = await listen<DownloadProgress>('update-download-progress', (event) => {
        if (event.payload) {
          onProgress?.(event.payload);
        }
      });
    } catch {
      // Fallback when event listener API is unavailable
    }

    onProgress?.({
      receivedBytes: 0,
      totalBytes: totalExpectedBytes || 0,
      percent: 0,
    });

    await invoke<void>('app_download_update', {
      payload: {
        url: cleanUrl,
        expectedSize: totalExpectedBytes > 0 ? totalExpectedBytes : null,
        expectedSha256: expectedSha256?.trim() || null,
        githubToken: githubToken?.trim() || null,
      },
    });

    if (abortSignal?.aborted) {
      await cancelUpdate();
      throw new Error('下载已由用户取消');
    }

    onProgress?.({
      receivedBytes: totalExpectedBytes || 0,
      totalBytes: totalExpectedBytes || 0,
      percent: 100,
    });
  } finally {
    abortSignal?.removeEventListener('abort', onAbort);
    unlisten?.();
  }
}

export async function cancelUpdate(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const invoke = getNativeInvoke();
    await invoke<void>('app_cancel_update');
  } catch (err) {
    console.warn('Cancel update warning:', err);
  }
}

export async function applyUpdateAndRestart(): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error('仅在桌面客户端环境下支持自动替换并重启');
  }
  const invoke = getNativeInvoke();
  await invoke<void>('app_apply_update_and_restart');
}
