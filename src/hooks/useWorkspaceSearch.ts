import { useCallback, useEffect, useRef, useState } from 'react';
import { readFile, type WorkspaceEntry, type WorkspaceFileEntry } from '../lib/fileSystem';

export interface WorkspaceSearchMatch {
  line: number;
  preview: string;
  highlights: { start: number; end: number }[];
  matchIndex: number;
}

export interface WorkspaceSearchResult {
  entry: WorkspaceFileEntry;
  matchCount: number;
  matchedBy: 'content' | 'filename';
  matches: WorkspaceSearchMatch[];
}

export function collectWorkspaceFiles(entries: WorkspaceEntry[], accumulator: WorkspaceFileEntry[] = []) {
  for (const entry of entries) {
    if (entry.kind === 'file') {
      accumulator.push(entry);
    } else if (entry.kind === 'directory') {
      collectWorkspaceFiles(entry.children, accumulator);
    }
  }
  return accumulator;
}

export function isMarkdownFile(name: string) {
  const lower = name.toLowerCase();
  return lower.endsWith('.md') || lower.endsWith('.mdx') || lower.endsWith('.markdown');
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildWorkspaceSearchPattern(
  query: string,
  options: { caseSensitive: boolean; wholeWord: boolean }
) {
  const escapedQuery = escapeRegex(query);
  if (!escapedQuery) {
    return null;
  }
  const pattern = options.wholeWord ? `\\b${escapedQuery}\\b` : escapedQuery;
  const flags = options.caseSensitive ? 'g' : 'gi';
  return { pattern, flags };
}

function hasRegexMatch(text: string, pattern: string, flags: string) {
  const regex = new RegExp(pattern, flags);
  return regex.test(text);
}

function collectLineMatches(line: string, pattern: string, flags: string) {
  const regex = new RegExp(pattern, flags);
  const matches: { start: number; end: number }[] = [];
  let match: RegExpExecArray | null;

  while ((match = regex.exec(line)) !== null) {
    matches.push({ start: match.index, end: match.index + match[0].length });
    if (match.index === regex.lastIndex) {
      regex.lastIndex += 1;
    }
  }

  return matches;
}

function buildLinePreview(
  line: string,
  matches: { start: number; end: number }[],
  maxLength = 120
) {
  const firstMatch = matches[0];
  let start = 0;
  let end = line.length;

  if (line.length > maxLength) {
    const matchLength = firstMatch.end - firstMatch.start;
    const context = Math.max(12, Math.floor((maxLength - matchLength) / 2));
    start = Math.max(firstMatch.start - context, 0);
    end = start + maxLength;

    if (end > line.length) {
      end = line.length;
      start = Math.max(0, end - maxLength);
    }
  }

  const prefix = start > 0 ? '…' : '';
  const suffix = end < line.length ? '…' : '';
  const base = line.slice(start, end);
  const preview = `${prefix}${base}${suffix}`;
  const offset = start - (prefix ? 1 : 0);

  const highlights = matches
    .filter((match) => match.end > start && match.start < end)
    .map((match) => ({
      start: Math.max(match.start, start) - offset,
      end: Math.min(match.end, end) - offset,
    }));

  return { preview, highlights };
}

function buildWorkspaceSearchMatches(content: string, pattern: string, flags: string) {
  const lines = content.split(/\r?\n/);
  const matches: WorkspaceSearchMatch[] = [];
  let totalMatches = 0;

  lines.forEach((line, index) => {
    const lineMatches = collectLineMatches(line, pattern, flags);
    if (lineMatches.length === 0) {
      return;
    }

    const matchIndex = totalMatches;
    totalMatches += lineMatches.length;
    const { preview, highlights } = buildLinePreview(line, lineMatches);

    matches.push({
      line: index + 1,
      preview,
      highlights,
      matchIndex,
    });
  });

  return { matches, totalMatches };
}

interface UseWorkspaceSearchOptions {
  workspaceDirectoryHandle: unknown;
  workspaceEntries: WorkspaceEntry[];
  activeWorkspaceFilePath: string | null;
}

export function useWorkspaceSearch({
  workspaceDirectoryHandle,
  workspaceEntries,
  activeWorkspaceFilePath,
}: UseWorkspaceSearchOptions) {
  const [workspaceSearchQuery, setWorkspaceSearchQuery] = useState('');
  const [workspaceSearchOptions, setWorkspaceSearchOptions] = useState({ caseSensitive: false, wholeWord: false });
  const [workspaceSearchResults, setWorkspaceSearchResults] = useState<WorkspaceSearchResult[]>([]);
  const [workspaceSearchStatus, setWorkspaceSearchStatus] = useState<'idle' | 'searching' | 'done'>('idle');
  const [workspaceSearchHasFallback, setWorkspaceSearchHasFallback] = useState(false);
  const workspaceContentCacheRef = useRef<Map<string, string>>(new Map());
  const workspaceSearchTokenRef = useRef(0);

  useEffect(() => {
    workspaceContentCacheRef.current.clear();
    setWorkspaceSearchResults([]);
    setWorkspaceSearchStatus('idle');
    setWorkspaceSearchHasFallback(false);
    setWorkspaceSearchQuery('');
  }, [workspaceDirectoryHandle]);

  const pruneCachedWorkspacePaths = useCallback((availablePaths: Set<string>) => {
    for (const cachedPath of Array.from(workspaceContentCacheRef.current.keys())) {
      if (!availablePaths.has(cachedPath)) {
        workspaceContentCacheRef.current.delete(cachedPath);
      }
    }
  }, []);

  const readWorkspaceEntryContent = useCallback(async (entry: WorkspaceFileEntry) => {
    const cache = workspaceContentCacheRef.current;
    if (cache.has(entry.path)) {
      return { readable: true, content: cache.get(entry.path) ?? '' };
    }

    try {
      if (entry.handle && typeof entry.handle.getFile === 'function') {
        const content = await readFile(entry.handle);
        cache.set(entry.path, content);
        return { readable: true, content };
      }

      if (entry.file && typeof entry.file.text === 'function') {
        const content = await readFile(entry.file);
        cache.set(entry.path, content);
        return { readable: true, content };
      }
    } catch (error) {
      console.error('Error reading workspace file:', error);
    }

    return { readable: false, content: '' };
  }, []);

  const buildWorkspaceDocContext = useCallback(async (query: string) => {
    const trimmed = query.trim();
    if (!trimmed || !workspaceEntries.length) return '';

    const patternData = buildWorkspaceSearchPattern(trimmed, { caseSensitive: false, wholeWord: false });
    if (!patternData) return '';
    const { pattern, flags } = patternData;

    const files = collectWorkspaceFiles(workspaceEntries).filter((entry) => isMarkdownFile(entry.name));
    const maxHits = 8;
    const maxPerFile = 2;
    const hits: string[] = [];

    for (const entry of files) {
      if (activeWorkspaceFilePath && entry.path === activeWorkspaceFilePath) continue;
      const { readable, content } = await readWorkspaceEntryContent(entry);
      if (!readable) continue;
      const { matches } = buildWorkspaceSearchMatches(content, pattern, flags);
      if (matches.length === 0) continue;
      for (const match of matches.slice(0, maxPerFile)) {
        hits.push(`- 【${entry.name}#L${match.line}】${match.preview}`);
        if (hits.length >= maxHits) break;
      }
      if (hits.length >= maxHits) break;
    }

    if (!hits.length) return '';
    return `文档检索（工作区）：\n${hits.join('\n')}`;
  }, [activeWorkspaceFilePath, readWorkspaceEntryContent, workspaceEntries]);

  useEffect(() => {
    const query = workspaceSearchQuery.trim();
    if (!query) {
      setWorkspaceSearchResults([]);
      setWorkspaceSearchStatus('idle');
      setWorkspaceSearchHasFallback(false);
      return;
    }

    const patternData = buildWorkspaceSearchPattern(query, workspaceSearchOptions);
    if (!patternData) {
      setWorkspaceSearchResults([]);
      setWorkspaceSearchStatus('idle');
      setWorkspaceSearchHasFallback(false);
      return;
    }

    const { pattern, flags } = patternData;
    const token = workspaceSearchTokenRef.current + 1;
    workspaceSearchTokenRef.current = token;
    setWorkspaceSearchStatus('searching');
    const timer = window.setTimeout(() => {
      const files = collectWorkspaceFiles(workspaceEntries);

      void (async () => {
        const results: WorkspaceSearchResult[] = [];
        let hasFallback = false;

        for (const entry of files) {
          const { readable, content } = await readWorkspaceEntryContent(entry);

          if (workspaceSearchTokenRef.current !== token) {
            return;
          }

          if (readable) {
            const { matches, totalMatches } = buildWorkspaceSearchMatches(content, pattern, flags);
            if (totalMatches > 0) {
              results.push({
                entry,
                matchCount: totalMatches,
                matchedBy: 'content',
                matches,
              });
            }
          } else {
            const nameMatches = hasRegexMatch(entry.name, pattern, flags);
            if (nameMatches) {
              hasFallback = true;
              results.push({
                entry,
                matchCount: 0,
                matchedBy: 'filename',
                matches: [],
              });
            }
          }
        }

        if (workspaceSearchTokenRef.current === token) {
          setWorkspaceSearchResults(results);
          setWorkspaceSearchStatus('done');
          setWorkspaceSearchHasFallback(hasFallback);
        }
      })();
    }, 200);

    return () => clearTimeout(timer);
  }, [readWorkspaceEntryContent, workspaceEntries, workspaceSearchQuery, workspaceSearchOptions.caseSensitive, workspaceSearchOptions.wholeWord]);

  const handleWorkspaceSearchChange = useCallback((query: string) => {
    setWorkspaceSearchQuery(query);
  }, []);

  const handleWorkspaceSearchOptionsChange = useCallback(
    (partial: Partial<{ caseSensitive: boolean; wholeWord: boolean }>) => {
      setWorkspaceSearchOptions((prev) => ({ ...prev, ...partial }));
    },
    []
  );

  return {
    workspaceSearchQuery,
    workspaceSearchOptions,
    workspaceSearchResults,
    workspaceSearchStatus,
    workspaceSearchHasFallback,
    workspaceContentCacheRef,
    pruneCachedWorkspacePaths,
    buildWorkspaceDocContext,
    handleWorkspaceSearchChange,
    handleWorkspaceSearchOptionsChange,
  };
}
