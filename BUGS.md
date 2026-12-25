# BUGS.md — problemas encontrados e correções

Registro dos defeitos reais observados durante o desenvolvimento, com causa e correção aplicada. Itens que não foram reproduzidos não estão listados.

## 1. Canvas do PDF com observador de redimensionamento antes de entrar no DOM
- **Sintoma:** após abrir um PDF, o redimensionamento/zoom não recalculava a página corretamente; o observador de tamanho ficava associado a `null` porque o canvas ainda não existia quando o efeito rodou.
- **Causa:** efeito de configuração do `ResizeObserver` sem depender do documento carregado (`doc`), executando antes da renderização do `<canvas>`.
- **Correção:** o efeito passou a depender de `doc` e a observar o elemento somente depois que o canvas está montado; o redimensionamento é refeito a cada mudança de `fitMode`, zoom ou tamanho do contêiner.
- **Arquivo:** `src/features/reader/PdfReader.tsx`.

## 2. WebKit não conseguia gravar `Blob` no IndexedDB
- **Sintoma:** no Playwright WebKit (emulação Safari/iPhone), a importação de qualquer livro falhava com `UnknownError: Error preparing Blob/File data to be stored in object store`.
- **Causa:** a implementação de IndexedDB do WebKit não aceita objetos `Blob` do contexto da página em algumas situações; o app gravava os arquivos e capas diretamente como `Blob`.
- **Correção:** arquivos e capas passaram a ser persistidos como `{ buffer: ArrayBuffer, type: string }` (`StoredBinary`); a leitura recria o `Blob` tipado (`storedToBlob`/`getFileBlob`). A importação já entrega o `ArrayBuffer` preparado, evitando cópias extras.
- **Arquivos:** `src/db/database.ts`, `src/features/import/{types,pdf,comic,epub,importService}.ts`.
- **Verificação:** após a correção, os quatro formatos foram importados e abertos em WebKit (emulação iPhone 14) sem erros de console.

## 3. Chaves de protótipo aceitas como tema/fonte válidos de EPUB
- **Sintoma:** um backup adulterado ou preferência corrompida com `theme: "toString"` (ou outra chave herdada de `Object.prototype`) passava pela normalização e podia causar falhas de leitura ou tema indefinido.
- **Causa:** a validação usava o operador `in` (`theme in EPUB_THEMES`), que também retorna `true` para propriedades herdadas do protótipo.
- **Correção:** validação com `Object.prototype.hasOwnProperty.call(EPUB_THEMES, theme)` (e checagens equivalentes para fonte e demais preferências).
- **Arquivo:** `src/lib/preferences.ts`.
- **Verificação:** teste unitário de normalização com chaves de protótipo e teste de backup de progresso com `theme: "toString"` (normalizado para `"papel"`).

## 4. Tamanho descompactado de entrada ZIP ≥ 2 GB virava negativo no JSZip
- **Sintoma:** ao testar o limite de expansão de CBZ/EPUB, um ZIP declarando entrada com 2 GB ou mais **não** era rejeitado; o total calculado ficava menor que o real.
- **Causa:** o JSZip lê o campo de tamanho descompactado do diretório central como inteiro de 32 bits **com sinal**; valores entre 2 GB e 4 GB chegam negativos (ex.: `0xC0000000` → `-1073741824`). O código apenas ignorava/estampava valores negativos.
- **Correção:** criada a função `zipEntryUncompressedSize`, que soma `2^32` quando o valor lido é negativo antes de acumular nos limites (1 GB para EPUB, 2 GB para CBZ/CBR).
- **Arquivos:** `src/lib/utils.ts`, `src/features/import/epub.ts`, `src/features/comic/archive.ts`.
- **Verificação:** teste unitário que altera o campo no diretório central de um CBZ pequeno para `0xC0000000` e confirma a rejeição pelo limite de 2 GB; teste correspondente para EPUB.

## 5. `instanceof ArrayBuffer` falhando entre realms
- **Sintoma:** nos testes (jsdom/Node) `saveBook` com um `ArrayBuffer` real caía no caminho de `Blob` e lançava `Failed to execute 'readAsArrayBuffer' on 'FileReader': parameter 1 is not of type 'Blob'`; em iframes/workers o mesmo tipo de checagem pode falhar.
- **Causa:** `file instanceof ArrayBuffer` é falso quando o `ArrayBuffer` vem de outro *realm* (contexto) que não o global do script.
- **Correção:** detecção por `Object.prototype.toString.call(value) === '[object ArrayBuffer]'`.
- **Arquivo:** `src/db/database.ts`.
- **Extra relacionado:** o `Blob` do jsdom não tinha `arrayBuffer()` e o `FileReader` do jsdom rejeitava o `Blob` do Node; o setup dos testes passou a usar `Blob`/`File` do `node:buffer` (mesma API dos navegadores) para os testes de backup exercitarem o fluxo real.

## 6. Teste unitário de CBR dependia de um servidor local para o `unrar.wasm`
- **Sintoma:** os testes passavam no Windows (havia um servidor de preview em `localhost:4173`), mas falharam no GitHub Actions (Ubuntu) com `connect ECONNREFUSED 127.0.0.1:4173` ao importar o CBR.
- **Causa:** em produção o `node-unrar-js` baixa `unrar.wasm` via `fetch(new URL('unrar.wasm', document.baseURI))`; no jsdom não existe servidor, e apenas o teste de `comicArchive` tinha um stub de `fetch`. O teste de importação acabava usando o servidor local por acaso.
- **Correção:** stub global de `fetch` em `tests/unit/setup.ts` que serve o `public/unrar.wasm` real do disco para qualquer URL terminada em `/unrar.wasm` e encaminha o restante ao `fetch` nativo do Node.
- **Verificação:** `npm test` passou a rodar isolado, sem servidor; o workflow do GitHub Actions voltou a passar.

## 7. Extração de metadados de quadrinhos (`ComicInfo.xml`) ausente
- **Sintoma:** CBZ e CBR eram importados com título derivado do nome do arquivo, ignorando `Title`, `Writer`, `Publisher`, `LanguageISO` e `Summary` do `ComicInfo.xml` (o manifesto de fixtures esperava "Estante em Quadrinhos" e "Equipe Estante").
- **Causa:** o extrator de quadrinhos coletava apenas as imagens; o `ComicInfo.xml` era descartado na leitura.
- **Correção:** CBZ e CBR passaram a extrair o `ComicInfo.xml` (com limite de 512 KB), e `parseComicInfo` lê os campos como texto (via `DOMParser` em modo XML, sem renderizar HTML). Título usa `Title` (ou `Series` como reserva); autor usa `Writer`; editora, idioma e sinopse vão para `metadata`. XML inválido é ignorado sem falhar a importação. O gerador de fixtures passou a incluir `ComicInfo.xml` também no CBR.
- **Arquivos:** `src/features/comic/archive.ts`, `src/features/import/comic.ts`, `scripts/generate-fixtures.mjs`.
- **Verificação:** testes unitários de `parseComicInfo` e de importação dos fixtures CBZ e CBR com título/autor esperados.

## 8. Interpretação incorreta do teste de limite de 2 GB
- **Sintoma:** o teste "rejeita CBZ com mais de 2 GB descompactados" falhava porque o arquivo alterado continuava abrindo.
- **Causa:** o teste original tentava ajustar campos do diretório central em um deslocamento incorreto e/ou não considerava que o JSZip interpreta o campo com sinal (ver item 4).
- **Correção:** o teste passou a gerar um ZIP pequeno, localizar a assinatura do diretório central (`PK\x01\x02`) e gravar `0xC0000000` no campo de tamanho descompactado (deslocamento +24) em *little-endian*, confirmando a rejeição após a correção do item 4.

---

## Observações que não são bugs do aplicativo
- **Chromium:** `Permissions policy violation: unload is not allowed in this document.` — aviso emitido pelo próprio Chromium porque dependências (`pdfjs-dist`/`epubjs`) registram listeners de `unload`. Não afeta o funcionamento e não é um erro da aplicação.
- **WebKit:** a mensagem de `UnknownError` de Blob/IndexedDB citada no item 2 era do ambiente do navegador e foi resolvida no app com o armazenamento em `ArrayBuffer`.

## Pendências de verificação
- Teste em **iPhone físico** (Safari real e modo Tela de Início) ainda não realizado; a validação móvel usou WebKit do Playwright com descritor de iPhone 14.
