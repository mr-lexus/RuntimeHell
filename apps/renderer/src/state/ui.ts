import { create } from 'zustand';
import type { HistoryRecord, ReadFileRequest } from '@rh/protocol';
import { detectSourceLanguage } from '../editor/language-detection';
import { primaryShortcut } from '../platform-ui';

export interface OpenFile {
  id: string;
  workspaceId?: string;
  relPath: string;
  language: string;
  content: string;
  dirty: boolean;
}

export type DrawerTab = 'console' | 'inspector' | 'analysis' | 'packages' | 'runtimes' | 'performance';

interface UiState {
  files: OpenFile[];
  closedTabs: ReadFileRequest[];
  activeFileId: string | null;
  drawerTab: DrawerTab;
  drawerRatio: number; // 0..1 height fraction of the bottom drawer
  openFile: (file: OpenFile) => void;
  closeFile: (id: string) => Promise<void>;
  moveFile: (id: string, targetId: string, after: boolean) => void;
  renameFile: (id: string, relPath: string) => Promise<boolean>;
  setActive: (id: string) => void;
  updateContent: (id: string, content: string) => void;
  saveFile: (id: string) => Promise<boolean>;
  saveErrors: Record<string, string>;
  setDrawerTab: (tab: DrawerTab) => void;
  setDrawerRatio: (ratio: number) => void;
}

const LAYOUT_KEY = 'rh.ui.drawerRatio';
const MAX_CLOSED_TABS = 30;
const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pendingWrites = new Map<string, { file: OpenFile; result: Promise<boolean> }>();
const pendingRenames = new Map<string, Promise<boolean>>();

function sourceKey(file: Pick<OpenFile, 'workspaceId' | 'relPath'>): string {
  const path = file.relPath.replace(/[\\/]+/g, '/');
  const key = `${file.workspaceId ?? 'default'}:${path}`;
  return globalThis.window?.api?.platform === 'win32' ? key.toLowerCase() : key;
}

export function needsFileSave(file: OpenFile): boolean {
  return file.dirty || pendingRenames.has(file.id);
}

function scheduleSave(id: string): void {
  clearTimeout(saveTimers.get(id));
  saveTimers.set(id, setTimeout(() => { void useUi.getState().saveFile(id); }, 500));
}

function loadRatio(): number {
  const raw = localStorage.getItem(LAYOUT_KEY);
  const n = raw === null ? NaN : Number(raw);
  return Number.isFinite(n) && n > 0.05 && n < 0.9 ? n : 0.35;
}

/**
 * INTERIM (documented): layout proportions persist to localStorage until the
 * settings store lands in todo 21, which will migrate this key.
 */
export const useUi = create<UiState>((set, get) => ({
  files: [],
  closedTabs: [],
  activeFileId: null,
  drawerTab: 'console',
  drawerRatio: loadRatio(),
  saveErrors: {},
  openFile: (file) => {
    if (get().files.some((f) => f.id === file.id)) {
      set({ activeFileId: file.id });
      return;
    }
    set((s) => ({
      files: [...s.files, file],
      activeFileId: file.id,
      closedTabs: s.closedTabs.filter((tab) => sourceKey(tab) !== sourceKey(file))
    }));
    if (file.dirty) scheduleSave(file.id);
  },
  closeFile: async (id) => {
    const file = get().files.find((f) => f.id === id);
    if (file && needsFileSave(file) && !await get().saveFile(id)) return;
    set((s) => {
      const closedIndex = s.files.findIndex((f) => f.id === id);
      const closed = s.files[closedIndex];
      if (!closed || closed.dirty) return s;
      const files = s.files.filter((f) => f.id !== id);
      const nextActive = s.activeFileId === id
        ? (files[Math.min(closedIndex, files.length - 1)]?.id ?? null)
        : s.activeFileId;
      // Remember only the location. Reopening must read the latest saved file.
      const tab = { workspaceId: closed.workspaceId ?? 'default', relPath: closed.relPath };
      return { files, activeFileId: nextActive, closedTabs: [tab, ...s.closedTabs].slice(0, MAX_CLOSED_TABS) };
    });
  },
  moveFile: (id, targetId, after) =>
    set((s) => {
      const fromIndex = s.files.findIndex((f) => f.id === id);
      const targetIndex = s.files.findIndex((f) => f.id === targetId);
      if (fromIndex === -1 || targetIndex === -1 || fromIndex === targetIndex) return s;
      const files = [...s.files];
      const [moved] = files.splice(fromIndex, 1);
      const adjustedTargetIndex = files.findIndex((f) => f.id === targetId);
      if (moved === undefined || adjustedTargetIndex === -1) return s;
      files.splice(adjustedTargetIndex + (after ? 1 : 0), 0, moved);
      return { files };
    }),
  renameFile: (id, relPath) => {
    if (pendingRenames.has(id)) return Promise.resolve(false);
    const result = (pendingWrites.get(id)?.result ?? Promise.resolve()).then(async () => {
      const source = get().files.find((f) => f.id === id);
      if (!source) return false;
      if (source.relPath === relPath) return true;
      try {
        const workspaceId = source.workspaceId ?? 'default';
        if (get().files.some((f) => f.id !== id && (f.workspaceId ?? 'default') === workspaceId && f.relPath.toLowerCase() === relPath.toLowerCase())) {
          throw new Error(`A tab named ${relPath} is already open.`);
        }
        await window.api.saveFile({ workspaceId, relPath, content: source.content, createOnly: true });
        set((s) => {
          const saveErrors = { ...s.saveErrors };
          delete saveErrors[id];
          return { files: s.files.map((f) => f.id === id ? { ...f, relPath, dirty: f.content !== source.content } : f), saveErrors };
        });
        return true;
      } catch (error) {
        set((s) => ({ saveErrors: { ...s.saveErrors, [id]: `Could not rename ${source.relPath}: ${String(error)}` } }));
        if (get().files.find((f) => f.id === id)?.dirty) scheduleSave(id);
        return false;
      }
    }).finally(() => { pendingRenames.delete(id); });
    pendingRenames.set(id, result);
    return result;
  },
  setActive: (id) => set({ activeFileId: id }),
  updateContent: (id, content) => {
    set((s) => ({ files: s.files.map((f) => (f.id === id ? { ...f, content, dirty: true } : f)) }));
    scheduleSave(id);
  },
  saveFile: (id) => {
    clearTimeout(saveTimers.get(id));
    saveTimers.delete(id);
    const renaming = pendingRenames.get(id);
    if (renaming) return renaming.then((saved) => {
      if (!saved) return false;
      const latest = get().files.find((f) => f.id === id);
      return latest?.dirty ? get().saveFile(id) : true;
    });
    const file = get().files.find((f) => f.id === id);
    if (!file) return Promise.resolve(false);
    const pending = pendingWrites.get(id);
    if (pending?.file === file) return pending.result;
    // Finish the previous write before publishing a newer snapshot to disk.
    const result = (pending?.result ?? Promise.resolve()).then(async () => {
      try {
        await window.api.saveFile({ workspaceId: file.workspaceId ?? 'default', relPath: file.relPath, content: file.content });
        set((s) => {
          const saveErrors = { ...s.saveErrors };
          delete saveErrors[id];
          return { files: s.files.map((f) => f === file ? { ...f, dirty: false } : f), saveErrors };
        });
        return true;
      } catch (error) {
        set((s) => ({ saveErrors: { ...s.saveErrors, [id]: `Could not save ${file.relPath}: ${String(error)}` } }));
        return false;
      }
    }).finally(() => {
      if (pendingWrites.get(id)?.file === file) pendingWrites.delete(id);
    });
    pendingWrites.set(id, { file, result });
    return result;
  },
  setDrawerTab: (drawerTab) => set({ drawerTab }),
  setDrawerRatio: (ratio) => {
    localStorage.setItem(LAYOUT_KEY, String(ratio));
    set({ drawerRatio: ratio });
  }
}));

/** Active file convenience selector. */
export function useActiveFile(): OpenFile | null {
  return useUi((s) => s.files.find((f) => f.id === s.activeFileId) ?? null);
}

export function getActiveFile(): OpenFile | null {
  const s = useUi.getState();
  return s.files.find((f) => f.id === s.activeFileId) ?? null;
}

export async function listWorkspaceSources(workspaceId: string): Promise<ReadFileRequest[]> {
  const { files } = await window.api.listFiles({ workspaceId });
  const open = new Set(useUi.getState().files.map(sourceKey));
  return files
    .filter(({ relPath }) => /\.(?:[cm]?[jt]s|[jt]sx)$/i.test(relPath))
    .map(({ relPath }) => ({ workspaceId, relPath }))
    .filter((file) => !open.has(sourceKey(file)));
}

export async function openSavedFile({ workspaceId, relPath }: ReadFileRequest): Promise<void> {
  const key = sourceKey({ workspaceId, relPath });
  const activateOpenTab = (): boolean => {
    const ui = useUi.getState();
    const open = ui.files.find((file) => sourceKey(file) === key);
    if (!open) return false;
    ui.setActive(open.id);
    return true;
  };
  if (activateOpenTab()) return;
  const read = await window.api.readFile({ workspaceId, relPath });
  // Another open or restore may have acquired this path during the read.
  if (activateOpenTab()) return;
  if (!read.ok) throw new Error(`Could not open ${relPath}: ${read.error}`);
  const ui = useUi.getState();
  const pathId = `${workspaceId}:${relPath}`;
  ui.openFile({
    // Renaming a tab keeps its model ID even when its old path is reopened.
    id: ui.files.some((file) => file.id === pathId) ? crypto.randomUUID() : pathId,
    workspaceId, relPath, content: read.content, dirty: false,
    language: detectSourceLanguage(read.content, relPath) === 'ts' ? 'typescript' : 'javascript'
  });
}

export async function reopenLastClosedTab(): Promise<void> {
  const last = useUi.getState().closedTabs[0];
  if (last) await openSavedFile(last);
}

export function restoreRunSnapshot(workspaceId: string, snapshot: Pick<HistoryRecord, 'relPath' | 'contentSnapshot' | 'snapshotTruncated'>): void {
  if (snapshot.snapshotTruncated) return;
  const ui = useUi.getState();
  const file = ui.files.find((item) => (item.workspaceId ?? 'default') === workspaceId && item.relPath === snapshot.relPath);
  if (file) {
    if (file.content !== snapshot.contentSnapshot) {
      if (!window.confirm(`Replace the current contents of ${file.relPath} with this run snapshot?`)) return;
      ui.updateContent(file.id, snapshot.contentSnapshot);
    }
    ui.setActive(file.id);
    return;
  }
  if (!window.confirm(`Restore this run snapshot to ${snapshot.relPath}? This replaces the file's saved contents.`)) return;
  const pathId = `${workspaceId}:${snapshot.relPath}`;
  ui.openFile({
    id: ui.files.some((item) => item.id === pathId) ? crypto.randomUUID() : pathId,
    workspaceId,
    relPath: snapshot.relPath,
    language: detectSourceLanguage(snapshot.contentSnapshot, snapshot.relPath) === 'ts' ? 'typescript' : 'javascript',
    content: snapshot.contentSnapshot,
    dirty: true
  });
}

/** Reserve the new path before opening the editor so autosave cannot overwrite an existing file. */
export async function createSourceTab(workspaceId: string, demoCode?: string): Promise<void> {
  const stored = await window.api.listFiles({ workspaceId });
  const ui = useUi.getState();
  const files = ui.files.filter((file) => (file.workspaceId ?? 'default') === workspaceId);
  if (demoCode !== undefined) {
    const demo = files.find((file) => /^analysis-demo(?:-\d+)?\.ts$/.test(file.relPath) && file.content === demoCode);
    if (demo) {
      ui.setActive(demo.id);
      return;
    }
  }
  const occupied = new Set(stored.files.map((file) => file.relPath.toLowerCase()));
  for (const file of files) occupied.add(file.relPath.toLowerCase());
  let n = demoCode === undefined ? files.length : 0;
  let relPath: string;
  let id: string;
  do {
    n++;
    relPath = demoCode === undefined ? `untitled-${n}.ts` : n === 1 ? 'analysis-demo.ts' : `analysis-demo-${n}.ts`;
    id = `${workspaceId}:${relPath}`;
  } while (occupied.has(relPath.toLowerCase()) || files.some((file) => file.id === id));
  const content = demoCode ?? `// ${relPath} — ${primaryShortcut('Enter')} runs\nconsole.log('hello from tab ${n}');\n`;
  await window.api.saveFile({ workspaceId, relPath, content, createOnly: true });
  ui.openFile({ id, workspaceId, relPath, language: 'typescript', content, dirty: false });
}
