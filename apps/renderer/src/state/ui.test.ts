import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.useFakeTimers();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const file = { id: 'work:main.ts', workspaceId: 'work', relPath: 'main.ts', content: 'initial', language: 'typescript', dirty: false };

it('lists only workspace sources and excludes open Windows paths without reading their content', async () => {
  const paths = ['src/MAIN.ts', 'index.tsx', 'lib/math.mjs', 'a.cts', 'package.json', '.env', 'image.jpg', 'data.js.map'];
  const listFiles = vi.fn().mockResolvedValue({ files: paths.map((relPath) => ({ relPath })) });
  const readFile = vi.fn();
  vi.stubGlobal('window', { api: { listFiles, readFile, platform: 'win32' } });
  const { listWorkspaceSources, useUi } = await import('./ui');
  useUi.getState().openFile({ ...file, relPath: 'src\\main.ts' });
  useUi.getState().openFile({ ...file, id: 'other:index.tsx', workspaceId: 'other', relPath: 'index.tsx' });
  expect(await listWorkspaceSources('work')).toEqual([
    { workspaceId: 'work', relPath: 'index.tsx' },
    { workspaceId: 'work', relPath: 'lib/math.mjs' },
    { workspaceId: 'work', relPath: 'a.cts' }
  ]);
  expect(listFiles).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'work' });
  expect(readFile).not.toHaveBeenCalled();
});

it('reopens the latest saved contents in closure order without queuing autosaves', async () => {
  const readFile = vi.fn().mockResolvedValue({ ok: true, content: 'latest on disk' });
  const saveFile = vi.fn().mockResolvedValue({ ok: true, bytes: 5 });
  vi.stubGlobal('window', { api: { readFile, saveFile } });
  const { useUi, reopenLastClosedTab } = await import('./ui');
  const ui = useUi.getState();
  ui.openFile(file);
  ui.updateContent(file.id, 'edits');
  ui.openFile({ ...file, id: 'other:main.ts', workspaceId: 'other' });
  await ui.closeFile(file.id);
  await ui.closeFile('other:main.ts');
  expect(useUi.getState().closedTabs).toEqual([
    { workspaceId: 'other', relPath: 'main.ts' },
    { workspaceId: 'work', relPath: 'main.ts' }
  ]);
  await reopenLastClosedTab();
  await reopenLastClosedTab();
  await reopenLastClosedTab();
  await vi.runAllTimersAsync();
  expect(readFile.mock.calls).toEqual([[{ workspaceId: 'other', relPath: 'main.ts' }], [{ workspaceId: 'work', relPath: 'main.ts' }]]);
  expect(saveFile).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'work', relPath: 'main.ts', content: 'edits' });
  expect(useUi.getState().files).toMatchObject([
    { id: 'other:main.ts', content: 'latest on disk', dirty: false },
    { id: 'work:main.ts', content: 'latest on disk', dirty: false }
  ]);
  expect(useUi.getState().closedTabs).toEqual([]);
});

it('leaves the workspace untouched after a failed read and allows a retry', async () => {
  const readFile = vi.fn().mockResolvedValueOnce({ ok: false, error: 'unavailable' }).mockResolvedValueOnce({ ok: true, content: 'saved' });
  const saveFile = vi.fn();
  vi.stubGlobal('window', { api: { readFile, saveFile } });
  const { useUi, reopenLastClosedTab } = await import('./ui');
  const ui = useUi.getState();
  ui.openFile(file);
  await ui.closeFile(file.id);
  await expect(reopenLastClosedTab()).rejects.toThrow('unavailable');
  expect(useUi.getState().files).toEqual([]);
  await reopenLastClosedTab();
  expect(useUi.getState().files).toEqual([{ ...file, content: 'saved' }]);
  await vi.runAllTimersAsync();
  expect(saveFile).not.toHaveBeenCalled();
});

it('preserves new edits if the target is opened while its workspace read is pending', async () => {
  const readFile = vi.fn().mockResolvedValue({ ok: true, content: 'stale' });
  vi.stubGlobal('window', { api: { readFile } });
  const { useUi, openSavedFile } = await import('./ui');
  const path = { workspaceId: 'work', relPath: 'main.ts' };
  const opening = openSavedFile(path);
  const ui = useUi.getState();
  ui.openFile(file);
  ui.updateContent(file.id, 'edited');
  await opening;
  await openSavedFile(path);
  expect(readFile).toHaveBeenCalledExactlyOnceWith(path);
  expect(useUi.getState().files).toMatchObject([{ dirty: true, content: 'edited' }]);
});

it('keeps the renamed tab separate when opening its original saved path', async () => {
  const readFile = vi.fn().mockResolvedValue({ ok: true, content: 'original' });
  vi.stubGlobal('window', { api: { readFile } });
  const { useUi, openSavedFile } = await import('./ui');
  useUi.getState().openFile({ ...file, relPath: 'renamed.ts' });
  await openSavedFile({ workspaceId: 'work', relPath: file.relPath });
  expect(useUi.getState().files).toMatchObject([
    { id: file.id, relPath: 'renamed.ts', content: 'initial' },
    { relPath: file.relPath, content: 'original' }
  ]);
  expect(useUi.getState().activeFileId).not.toBe(file.id);
});

it('preserves edited and closed demo files and reuses an unchanged demo tab', async () => {
  const saveFile = vi.fn().mockResolvedValue({ ok: true, bytes: 4 });
  vi.stubGlobal('window', { api: { listFiles: async () => ({ files: [{ relPath: 'analysis-demo-2.ts' }] }), saveFile } });
  const { useUi, createSourceTab } = await import('./ui');
  useUi.getState().openFile({ ...file, id: 'work:analysis-demo.ts', relPath: 'analysis-demo.ts', dirty: true });
  await createSourceTab('work', 'demo');
  await createSourceTab('work', 'demo');
  expect(saveFile).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'work', relPath: 'analysis-demo-3.ts', content: 'demo', createOnly: true });
  expect(useUi.getState().files).toMatchObject([{ dirty: true, content: 'initial' }, { dirty: false, content: 'demo' }]);
});

it('does not queue an overwrite when a new tab name was claimed after listing files', async () => {
  const saveFile = vi.fn().mockRejectedValue(new Error('File already exists'));
  vi.stubGlobal('window', { api: { listFiles: async () => ({ files: [] }), saveFile } });
  const { useUi, createSourceTab } = await import('./ui');
  await expect(createSourceTab('work')).rejects.toThrow('File already exists');
  await vi.runAllTimersAsync();
  expect(saveFile).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ createOnly: true }));
  expect(useUi.getState().files).toEqual([]);
});

it('asks before replacing a saved active file with older history', async () => {
  const confirm = vi.fn(() => false);
  vi.stubGlobal('window', { confirm });
  const { useUi, restoreRunSnapshot } = await import('./ui');
  useUi.getState().openFile(file);
  restoreRunSnapshot('work', { relPath: file.relPath, contentSnapshot: 'older' });
  expect(confirm).toHaveBeenCalledOnce();
  expect(useUi.getState().files).toEqual([file]);
});

it('retains the original tab when renaming to an existing file', async () => {
  vi.stubGlobal('window', { api: { saveFile: vi.fn().mockRejectedValue(new Error('File already exists')) } });
  const { useUi } = await import('./ui');
  const ui = useUi.getState();
  ui.openFile(file);
  await ui.renameFile(file.id, 'taken.ts');
  expect(useUi.getState().files).toEqual([file]);
  expect(useUi.getState().saveErrors[file.id]).toMatch(/already exists/i);
});

it('saves edits made during a rename to the newly acquired name', async () => {
  let finish!: () => void;
  const save = vi.fn().mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }))
    .mockResolvedValue({ ok: true, bytes: 6 });
  vi.stubGlobal('window', { api: { saveFile: save } });
  const { useUi } = await import('./ui');
  const ui = useUi.getState();
  ui.openFile(file);
  const renaming = ui.renameFile(file.id, 'renamed.ts');
  await vi.advanceTimersByTimeAsync(0);
  expect(save).toHaveBeenCalledWith({ workspaceId: 'work', relPath: 'renamed.ts', content: 'initial', createOnly: true });
  ui.updateContent(file.id, 'edited');
  const closing = ui.closeFile(file.id);
  finish();
  await renaming;
  await closing;
  expect(save).toHaveBeenLastCalledWith({ workspaceId: 'work', relPath: 'renamed.ts', content: 'edited' });
  expect(useUi.getState().files).toHaveLength(0);
});

it('keeps a dirty tab open when the write on close fails', async () => {
  vi.stubGlobal('window', { api: { saveFile: vi.fn().mockRejectedValue(new Error('disk full')) } });
  const { useUi } = await import('./ui');
  const ui = useUi.getState();
  ui.openFile(file);
  ui.updateContent(file.id, 'edited');
  await ui.closeFile(file.id);
  expect(useUi.getState().files).toMatchObject([{ content: 'edited', dirty: true }]);
  expect(useUi.getState().closedTabs).toEqual([]);
  expect(useUi.getState().saveErrors[file.id]).toContain('disk full');
  const other = { ...file, id: 'work:other.ts', relPath: 'other.ts' };
  vi.stubGlobal('window', { api: { saveFile: vi.fn().mockResolvedValue({ ok: true, bytes: 7 }) } });
  ui.openFile(other);
  await ui.saveFile(other.id);
  expect(useUi.getState().saveErrors[file.id]).toContain('disk full');
  await ui.closeFile(file.id);
  expect(useUi.getState().files).toEqual([other]);
  expect(useUi.getState().saveErrors[file.id]).toBeUndefined();
});

it('keeps newer edits dirty while an earlier autosave is completing', async () => {
  let finishWrite!: () => void;
  const save = vi.fn().mockImplementationOnce(() => new Promise<void>((resolve) => { finishWrite = resolve; }))
    .mockResolvedValue({ ok: true, bytes: 6 });
  vi.stubGlobal('window', { api: { saveFile: save } });
  const { useUi } = await import('./ui');
  const ui = useUi.getState();
  ui.openFile(file);
  ui.updateContent(file.id, 'first');
  await vi.advanceTimersByTimeAsync(500);
  expect(save).toHaveBeenCalledWith({ workspaceId: 'work', relPath: 'main.ts', content: 'first' });
  ui.updateContent(file.id, 'second');
  await vi.advanceTimersByTimeAsync(500);
  expect(save).toHaveBeenCalledTimes(1);
  expect(useUi.getState().files[0]?.dirty).toBe(true);
  finishWrite();
  await vi.advanceTimersByTimeAsync(0);
  expect(save).toHaveBeenLastCalledWith({ workspaceId: 'work', relPath: 'main.ts', content: 'second' });
  expect(useUi.getState().files[0]?.dirty).toBe(false);
});
