import fs from 'node:fs';
import path from 'node:path';

export const FIXTURE_DIR = path.resolve(process.cwd(), 'fixtures');

function readFixture(relativePath: string): Buffer {
  return fs.readFileSync(path.join(FIXTURE_DIR, relativePath));
}

/** Devolve uma cópia própria em ArrayBuffer (sem compartilhar o pool do Buffer). */
export function fixtureBuffer(relativePath: string): ArrayBuffer {
  const buffer = readFixture(relativePath);
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

export function fixtureFile(relativePath: string, name?: string): File {
  const buffer = fixtureBuffer(relativePath);
  return new File([buffer], name ?? path.basename(relativePath));
}

export interface FixtureManifestEntry {
  path: string;
  kind: string;
  description: string;
  expected: {
    ok: boolean;
    title?: string;
    author?: string;
    pageCount?: number;
    chapterCount?: number;
    unsafe?: boolean;
    errorIncludes?: string;
  };
  size: number;
  sha256: string;
}

export function readFixtureManifest(): { fixtures: FixtureManifestEntry[] } {
  return JSON.parse(readFixture('manifest.json').toString('utf8')) as { fixtures: FixtureManifestEntry[] };
}
