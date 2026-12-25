import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIXTURE_DIR, fixtureBuffer, fixtureFile } from './fixtures';

describe('ambiente de testes', () => {
  it('lê fixtures do disco e cria File com arrayBuffer funcional', async () => {
    expect(fs.existsSync(path.join(FIXTURE_DIR, 'manifest.json'))).toBe(true);
    const buffer = fixtureBuffer('invalid/nota.txt');
    expect(buffer.byteLength).toBeGreaterThan(0);
    const file = fixtureFile('invalid/nota.txt');
    expect(file.name).toBe('nota.txt');
    expect(file.size).toBe(buffer.byteLength);
    const read = await file.arrayBuffer();
    expect(new TextDecoder().decode(read)).toBe(new TextDecoder().decode(buffer));
  });

  it('tem DOMParser, Blob e indexedDB disponíveis', async () => {
    expect(typeof DOMParser).toBe('function');
    expect(typeof indexedDB).toBe('object');
    const blob = new Blob(['abc'], { type: 'text/plain' });
    expect(await blob.text()).toBe('abc');
  });
});
