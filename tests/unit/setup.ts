import 'fake-indexeddb/auto';
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { afterEach } from 'vitest';
import { deleteDatabaseForTests } from '../../src/db/database';

// O jsdom traz um Blob sem arrayBuffer() e um FileReader incompatível com o Blob
// do Node. Unificamos os dois com as implementações do Node, que têm a mesma API
// dos navegadores usada pelo app (arrayBuffer, text, slice, size, type).
Object.assign(globalThis, { Blob: NodeBlob, File: NodeFile });

// O jsdom não implementa canvas (getContext lança "Not implemented" e polui a
// saída). A geração de capas por canvas é validada nos testes E2E em navegador.
HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;

// Cada teste começa com o banco local vazio.
afterEach(async () => {
  await deleteDatabaseForTests();
});
