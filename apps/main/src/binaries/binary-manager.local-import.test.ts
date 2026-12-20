import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { importLocalArtifact, readManifest, removeEntry, targetDirFor, writeManifest } from './binary-manager.js';
import { manifestPath, runtimeDir } from './paths.js';
import { executableName, managedRuntimeExecutablePath } from '../platform.js';

let sandbox: string;
let previousCache: string | undefined;

beforeEach(async () => {
  sandbox = await mkdtemp(join(tmpdir(), 'rh-local-import-'));
  previousCache = process.env['RH_CACHE_ROOT'];
  process.env['RH_CACHE_ROOT'] = join(sandbox, 'cache');
});

afterEach(async () => {
  if (previousCache === undefined) delete process.env['RH_CACHE_ROOT'];
  else process.env['RH_CACHE_ROOT'] = previousCache;
  await rm(sandbox, { recursive: true, force: true });
});

describe('importLocalArtifact', () => {
  it('copies a native executable into the private runtime cache and records it', async () => {
    const source = join(sandbox, 'node.exe');
    await writeFile(source, 'fake node executable');

    const entry = await importLocalArtifact('runtime', 'node', source, 'local-test-1');
    expect(entry.source).toBe('local-import');
    expect(entry.installedPath).toBeTruthy();
    expect(await readFile(managedRuntimeExecutablePath(targetDirFor(entry), 'node'), 'utf8')).toBe('fake node executable');
    expect((await readManifest()).entries).toContainEqual(entry);

    await removeEntry('runtime', 'node', 'local-test-1');
    expect((await readManifest()).entries).toEqual([]);
  });

  it('copies a complete engine directory without touching the source', async () => {
    const source = join(sandbox, 'quickjs');
    await mkdir(source, { recursive: true });
    await writeFile(join(source, executableName('qjs')), 'fake qjs executable');

    const entry = await importLocalArtifact('engine', 'quickjs', source, 'local-test-2');
    expect(await readFile(join(targetDirFor(entry), executableName('qjs')), 'utf8')).toBe('fake qjs executable');
    expect(await readFile(join(source, executableName('qjs')), 'utf8')).toBe('fake qjs executable');
    await removeEntry('engine', 'quickjs', 'local-test-2');
  });

  it('rolls back a staged install when the manifest cannot be published and permits retry', async () => {
    const source = join(sandbox, 'retry.exe');
    await writeFile(source, 'retry');
    const blocked = `${manifestPath()}.tmp`;
    await mkdir(blocked, { recursive: true });
    await expect(importLocalArtifact('runtime', 'node', source, 'retry')).rejects.toThrow();
    await expect(access(runtimeDir('node', 'retry'))).rejects.toMatchObject({ code: 'ENOENT' });
    await rm(blocked, { recursive: true });
    await importLocalArtifact('runtime', 'node', source, 'retry');
    await removeEntry('runtime', 'node', 'retry');
  });

  it('does not replace a corrupt manifest with an incomplete list of installations', async () => {
    const source = join(sandbox, 'retry.exe');
    await writeFile(source, 'retry');
    await mkdir(join(sandbox, 'cache'));
    await writeFile(manifestPath(), '{incomplete');
    await expect(importLocalArtifact('runtime', 'node', source, 'retry')).rejects.toThrow();
    expect(await readFile(manifestPath(), 'utf8')).toBe('{incomplete');
    await expect(access(runtimeDir('node', 'retry'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('restores a removed installation when saving the new manifest fails', async () => {
    const source = join(sandbox, 'kept.exe');
    await writeFile(source, 'keep');
    const entry = await importLocalArtifact('runtime', 'node', source, 'kept');
    await mkdir(`${manifestPath()}.tmp`);
    await expect(removeEntry('runtime', 'node', 'kept')).rejects.toThrow();
    expect(await readFile(managedRuntimeExecutablePath(targetDirFor(entry), 'node'), 'utf8')).toBe('keep');
    expect((await readManifest()).entries).toEqual([entry]);
  });

  it('refuses to delete an unrelated directory listed in a stale manifest', async () => {
    const source = join(sandbox, 'unrelated');
    await mkdir(source);
    await writeFile(join(source, executableName('node')), 'keep');
    const entry = await importLocalArtifact('runtime', 'node', join(source, executableName('node')), 'stale');
    await writeManifest({ schemaVersion: 1, entries: [{ ...entry, installedPath: source }] });
    await expect(removeEntry('runtime', 'node', 'stale')).rejects.toThrow(/path/i);
    expect(await readFile(join(source, executableName('node')), 'utf8')).toBe('keep');
  });
});
