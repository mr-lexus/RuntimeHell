import { useEffect, useMemo, useRef, useState } from 'react';
import { listWorkspaceSources, openSavedFile, useUi } from '../state/ui';
import { KeyboardHint, TextInput } from './primitives';
import { Dialog } from './Dialog';
import { Icon } from './Icon';

export interface PaletteCommand { id: string; label: string; category: string; shortcut?: string; keywords?: string; enabled?: boolean; reason?: string; run: () => void | Promise<void>; }

export function CommandPalette({ commands, onClose }: { commands: readonly PaletteCommand[]; onClose: () => void }): React.JSX.Element {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const workspaceId = useUi((state) => state.activeFileId === null
    ? state.closedTabs[0]?.workspaceId ?? 'default'
    : state.files.find((file) => file.id === state.activeFileId)?.workspaceId ?? 'default');
  const [sources, setSources] = useState<PaletteCommand[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let active = true;
    setSources(null);
    setListError(null);
    void listWorkspaceSources(workspaceId).then((files) => {
      if (!active) return;
      setSources(files.map((file) => ({
        id: `workspace-${file.workspaceId}:${file.relPath}`, label: file.relPath,
        category: 'Workspace files', run: () => openSavedFile(file)
      })));
    }).catch((error: unknown) => {
      if (active) setListError(`Could not list workspace files: ${String(error)}`);
    });
    return () => { active = false; };
  }, [workspaceId]);
  const filtered = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    // Append disk matches so an async listing never moves the selected command.
    return commands.concat(sources ?? []).filter((command) => words.every((word) => `${command.label} ${command.category} ${command.keywords ?? ''}`.toLowerCase().includes(word))).slice(0, 80);
  }, [commands, sources, query]);
  const selectedIndex = Math.max(0, Math.min(index, filtered.length - 1));
  const resultCount = filtered.length === 1 ? '1 result' : `${filtered.length} results`;
  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [selectedIndex, query]);
  const execute = (command: PaletteCommand | undefined): void => {
    if (!command || command.enabled === false || opening) return;
    const result = command.run();
    if (!result) { onClose(); return; }
    setOpening(true);
    setOpenError(null);
    void result.then(onClose).catch((error: unknown) => {
      setOpening(false);
      setOpenError(String(error));
    });
  };
  return <Dialog label="Command palette" className="rh-palette-dialog" onClose={onClose}>
    <div className="rh-command-palette" onKeyDown={(event) => {
      if (event.key === 'ArrowDown') { event.preventDefault(); setIndex((selectedIndex + 1) % Math.max(1, filtered.length)); }
      if (event.key === 'ArrowUp') { event.preventDefault(); setIndex((selectedIndex - 1 + filtered.length) % Math.max(1, filtered.length)); }
      if (event.key === 'Enter') { event.preventDefault(); execute(filtered[selectedIndex]); }
    }}>
      <div className="rh-palette-search"><Icon name="search" size={19} /><TextInput autoFocus className="rh-palette-input" value={query} onChange={(event) => { setQuery(event.target.value); setIndex(0); setOpenError(null); }} placeholder="Find a file, tool or command…" aria-label="Search commands" role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls="rh-command-results" aria-activedescendant={filtered[selectedIndex] ? `palette-${selectedIndex}` : undefined} /><KeyboardHint>Esc</KeyboardHint></div>
      {(openError || listError) && <div role="alert" className="rh-palette-error">{openError ?? listError}</div>}
      <div className="rh-palette-results" id="rh-command-results" role="listbox" aria-label="Commands and files" ref={listRef}>
        {filtered.length === 0 && sources !== null && <div className="rh-empty-state"><strong>No results for “{query}”</strong><span>Try a filename, “layout”, “run” or “settings”.</span></div>}
        {filtered.map((command, rowIndex) => <div key={command.id} id={`palette-${rowIndex}`} className={`rh-palette-row ${rowIndex === selectedIndex ? 'is-highlighted' : ''} ${command.enabled === false ? 'is-disabled' : ''}`} role="option" aria-selected={rowIndex === selectedIndex} aria-disabled={command.enabled === false} title={command.reason ?? command.label} onMouseEnter={() => setIndex(rowIndex)} onMouseDown={(event) => event.preventDefault()} onClick={() => execute(command)}><Icon name={command.category === 'Open files' || command.category === 'Workspace files' ? 'code' : 'chevron'} size={14} /><span className="rh-palette-label">{command.label}</span><span className="rh-palette-category">{command.category}</span>{command.shortcut && <KeyboardHint>{command.shortcut}</KeyboardHint>}</div>)}
      </div>
      <footer className="rh-palette-footer"><span><kbd>↑ ↓</kbd> navigate</span><span><kbd>Enter</kbd> select</span><span role="status">{opening ? 'Opening file…' : !sources && !listError ? 'Loading files…' : resultCount}</span></footer>
    </div>
  </Dialog>;
}
