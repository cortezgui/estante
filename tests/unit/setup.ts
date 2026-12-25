import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { afterEach, vi } from 'vitest';
import { deleteDatabaseForTests } from '../../src/db/database';

// O jsdom traz um Blob sem arrayBuffer() e um FileReader incompatível com o Blob
// do Node. Unificamos os dois com as implementações do Node, que têm a mesma API
// dos navegadores usada pelo app (arrayBuffer, text, slice, size, type).
Object.assign(globalThis, { Blob: NodeBlob, File: NodeFile });

// No navegador o CBR busca `unrar.wasm` em public/ (servido pelo Vite). No
// jsdom não há servidor: entregamos o wasm real do disco para qualquer URL
// terminada em /unrar.wasm e encaminhamos o resto ao fetch nativo do Node.
const wasmPath = path.join(process.cwd(), 'public', 'unrar.wasm');
const nativeFetch = globalThis.fetch?.bind(globalThis);
vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.endsWith('/unrar.wasm')) {
    return new Response(new Uint8Array(await readFile(wasmPath)), { status: 200 });
  }
  if (!nativeFetch) throw new Error('fetch indisponível neste ambiente de teste');
  return nativeFetch(input, init);
});

// O jsdom não implementa canvas (getContext lança "Not implemented" e polui a
// saída). A geração de capas por canvas é validada nos testes E2E em navegador.
HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;

// Cada teste começa com o banco local vazio.
afterEach(async () => {
  await deleteDatabaseForTests();
});
