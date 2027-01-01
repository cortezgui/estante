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

## 9. Modo vertical dos quadrinhos pulava de página ao entrar
- **Sintoma:** no teste E2E, depois de abrir o CBZ, avançar para a página 2, aumentar o zoom para 125% e tocar em "Vertical", o leitor mostrava "Página 9 de 10" por um instante e assentava na página 5. Ao voltar para o modo "Página", o progresso salvo era 50% (página 5) em vez de 25% (página 2).
- **Causa:** os espaços do modo vertical não têm altura reservada enquanto a imagem não é decodificada (o `placeholder` mede 62vh e a imagem entra com `height: auto`). Logo ao entrar no modo vertical, as imagens vizinhas começam a carregar (lazy loading com `rootMargin` de 180%); nesse instante o espaço 0 podia estar com altura 0 (imagem já "pronta" mas ainda sem dimensões), então o `scrollToPage(1)` inicial calculou `top: 12px` em vez de ~530px. Quando as imagens carregaram, a altura da faixa mudou, o *scroll anchoring* do navegador deslocou a rolagem para ~2500–2950px e os eventos de `scroll` resultantes atualizaram a página atual para 9 e depois para 5.
- **Correção:** ao entrar no modo vertical, o leitor fixa a página alvo (`anchorRef`) e a realinha com `scrollToPage` a cada mudança de tamanho da faixa (`ResizeObserver`) e por verificação curta até a imagem da página alvo carregar (limite de 5s). Enquanto a fixação está ativa, os eventos de rolagem não alteram a página atual; qualquer gesto do usuário (`touchstart`, `wheel`, `pointerdown` ou teclado) solta a fixação na hora e devolve o controle da rolagem.
- **Arquivo:** `src/features/reader/ComicReader.tsx`.
- **Verificação:** em WebKit, depois de entrar no modo vertical na página 2, a legenda permaneceu "Página 2 de 10" durante 2,4s, o espaço visível no ponto de foco era o índice 1 e a rolagem manual do usuário voltou a atualizar a página (foi para a 4). No E2E, alternar os modos, voltar ao modo página, recarregar e retomar passou a manter a página 2 em Chromium e WebKit.

## 10. epub.js: `TypeError` não capturado ao fechar o leitor EPUB durante o carregamento de uma seção
- **Sintoma:** no WebKit (Playwright), depois de fechar o leitor EPUB e abrir outro livro em seguida, o teste registrou `pageerror: TypeError: undefined is not an object (evaluating 'this.hooks.content')` (promessa rejeitada sem tratamento). O erro era intermitente e dependia do tempo.
- **Causa:** `Section.destroy()` do epub.js (chamado por `book.destroy()` na limpeza do componente) define `this.hooks = undefined`. Se uma seção ainda estava carregando naquele momento (pré-carregamento da próxima seção ou re-render após ajuste de aparência), o `then` pendente de `Section.load` chama `this.hooks.content.trigger(...)` e rejeita uma promessa que a própria biblioteca não captura. O `try/catch` em volta de `destroy()` não alcança essa rejeição assíncrona.
- **Correção:** a limpeza do `EpubReader` chama `armEpubTeardownGuard()`, que durante 5s após fechar um EPUB escuta `unhandledrejection` e chama `preventDefault()` somente quando a mensagem do erro corresponde a essa corrida (`this.hooks` ou leitura de `content`/`hooks`). Outras rejeições continuam sendo reportadas normalmente. A limpeza segue chamando `rendition.destroy()` e `openedBook.destroy()`; é uma mitigação localizada de uma corrida da biblioteca, sem afetar conteúdo ou sandbox.
- **Arquivo:** `src/features/reader/EpubReader.tsx`.
- **Verificação:** `unhandledrejection` com a mensagem do WebKit sem o guard continua virando `pageerror`; a suíte E2E completa (que antes falhava de forma intermitente) passou em Chromium e WebKit.

## 11. Pinça no EPUB disputava com o zoom nativo do Safari
- **Sintoma:** no leitor EPUB em WebKit/iOS, o gesto de pinça podia ser capturado pelo navegador (zoom da página/iframe) em vez de ajustar apenas o tamanho do texto; em alguns toques o conteúdo também rolava durante o gesto.
- **Causa:** os eventos proprietários `gesturestart`/`gesturechange` do WebKit não eram cancelados, e o listener de `touchmove` no documento do iframe era passivo, impedindo `preventDefault` durante a pinça. Toques em botões e campos também podiam iniciar o gesto.
- **Correção:** o leitor EPUB passou a cancelar `gesturestart`/`gesturechange`, registrar `touchmove` com `passive: false` e chamar `preventDefault` durante a pinça; o `touchstart` ignora alvos interativos e a pinça ajusta `fontSize` dentro dos limites de 80–180%.
- **Arquivo:** `src/features/reader/EpubReader.tsx`.
- **Verificação:** revisão dos eventos e suíte E2E de EPUB executada em Chromium e WebKit; a pinça multitoque física em iPhone real permanece pendente de teste no aparelho.

## 12. Ferramenta de seleção do PDF podia ficar cortada pela área rolável
- **Sintoma:** ao selecionar texto no modo texto experimental do PDF, a barra de destaque podia aparecer deslocada ou fora da área visível quando a página estava ampliada/rolada.
- **Causa:** a barra estava posicionada dentro de `.pdf-scroll`, que tem rolagem própria; as coordenadas da seleção podiam ficar relativas ao conteúdo rolado, e não à viewport do leitor.
- **Correção:** a barra de seleção passou a ser renderizada como sobreposição em `main`, fora de `.pdf-scroll`, com `data-no-gesture` e `onMouseDown` impedindo que o clique na barra apagasse a seleção antes do destaque.
- **Arquivo:** `src/features/reader/PdfReader.tsx`, `src/features/reader/EpubReader.tsx`.
- **Verificação:** fluxo E2E de seleção, destaque e anotação em PDF e EPUB aprovado em Chromium e WebKit (viewport 390×844 e iPhone 14).

## 13. Destaques e anotações de PDF ficavam inacessíveis ao desligar o modo texto
- **Sintoma:** depois de destacar um trecho no modo texto experimental do PDF, desligar o modo texto e reabrir o livro, as abas **Destaques** e **Notas** sumiam de "Marcadores e notas"; os dados continuavam salvos, mas não podiam ser consultados.
- **Causa:** `ReaderNotesSheet` recebia `canHighlight={Boolean(prefs.textMode)}`; esse valor controlava tanto a criação de novos destaques quanto a exibição das abas, ocultando também os destaques já existentes.
- **Correção:** a condição passou a ser `Boolean(prefs.textMode) || highlights.length > 0 || annotations.length > 0`, mantendo as abas visíveis quando há conteúdo salvo mesmo sem o modo texto ativo.
- **Arquivo:** `src/features/reader/PdfReader.tsx`.
- **Verificação:** teste E2E de PDF avançado: destaque e nota criados no modo texto, modo desligado, recarga da página e consulta dos dois itens restaurados em Chromium e WebKit.

## 14. Capa restaurada de backup usava URL de objeto já revogada no WebKit
- **Sintoma:** no WebKit, ao restaurar um backup completo depois de apagar a biblioteca, o console registrava `Failed to load resource` para uma URL `blob:` da capa; a capa podia piscar quebrada antes de carregar a imagem nova.
- **Causa:** `useCoverUrls` limpava a URL no `ref` e revogava o blob ao mudar a revisão, mas não limpava o estado React nem impedia o retorno da URL antiga durante o render da nova revisão. Como o backup preserva o ID do livro, a capa restaurada recebia a URL revogada da mesma ID antes do efeito rodar.
- **Correção:** o efeito marca a revisão como alterada e atualiza o estado para vazio, e o hook retorna `{}` enquanto a revisão atual ainda não foi processada, evitando entregar URLs de uma geração anterior.
- **Arquivo:** `src/hooks/useCoverUrls.ts`.
- **Verificação:** novo E2E de backup estendido (apagar tudo → restaurar → reabrir) passou em Chromium e WebKit sem erro de console; o E2E de backup existente também passou.

## 15. Nome do marcador podia ser sobrescrito ao abrir o painel ou quando a posição mudava
- **Sintoma:** no E2E em WebKit, preencher o nome do marcador e salvar podia resultar no rótulo padrão ("Página 1") ou no rótulo padrão concatenado com o texto digitado ("Capítulo 1 — A Biblioteca EscondidaAntes do backup"); com o painel aberto, uma atualização de posição do livro apagava o que estava sendo digitado. O foco automático do painel também podia roubar o foco de um campo já focado.
- **Causa:** `ReaderNotesSheet` inicializava o formulário em um `useEffect` dependente de `currentLabel`; o efeito rodava depois da primeira pintura e novamente a cada mudança de posição, sobrescrevendo o valor controlado do campo. Além disso, `Sheet` focava o primeiro elemento focável 40 ms após abrir, mesmo se o usuário já tivesse focado outro campo.
- **Correção:** o estado do formulário passou a ser ajustado durante a renderização na transição de painel fechado → aberto (antes da primeira pintura), e mudanças de posição com o painel aberto não resetam mais o nome digitado; o foco automático do `Sheet` só é aplicado se o foco ainda não estiver dentro do painel.
- **Arquivos:** `src/features/reader/ReaderNotesSheet.tsx`, `src/components/Sheet.tsx`.
- **Verificação:** E2E de backup estendido e de recursos avançados aprovados em WebKit após a correção; a suíte completa (6 testes em cada navegador) também passou.
- **Extra relacionado:** a pinça do EPUB passou a atualizar o tamanho do texto ao vivo durante o gesto (reflow contínuo com `requestAnimationFrame`, prévia sem gravar preferências a cada passo, confirmação/reancoragem ao soltar, descarte em `touchcancel`), coberta por `e2e/epubPinch.spec.ts`. Não é um bug, mas faz parte da mesma rodada de correções de interação.

---

## Observações que não são bugs do aplicativo
- **Chromium:** `Permissions policy violation: unload is not allowed in this document.` — aviso emitido pelo próprio Chromium porque dependências (`pdfjs-dist`/`epubjs`) registram listeners de `unload`. Não afeta o funcionamento e não é um erro da aplicação.
- **WebKit:** a mensagem de `UnknownError` de Blob/IndexedDB citada no item 2 era do ambiente do navegador e foi resolvida no app com o armazenamento em `ArrayBuffer`.
- **Playwright (trace):** com `trace: 'retain-on-failure'`, o Playwright injeta scripts em frames para capturar snapshots. No iframe do EPUB (`sandbox="allow-same-origin"`, sem `allow-scripts`) isso gera no console `Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed...`. É o sandbox funcionando: nenhum script do EPUB é executado. O teste E2E ignora apenas essa mensagem (além do aviso de `unload` e do bloqueio de CSP da imagem quebrada `src="x"` do EPUB malicioso, que também é o comportamento desejado) e continua exigindo zero scripts, zero `on*` e zero URLs suspeitas no documento.
- **WebKit (capas):** imagens de capa usam `loading="lazy"`; fora da viewport elas só são buscadas ao entrar na tela. O helper `waitForImageLoaded` do E2E passou a chamar `scrollIntoViewIfNeeded()` antes de verificar a imagem — comportamento esperado, não é bug.
- **WebKit (input de arquivo):** um arquivo com extensão fora do `accept` do input de restauração dispara `change`, mas o WebKit esvazia `input.files`. O teste de backup inválido passou a usar um `.json` com conteúdo inválido (extensão aceita) e a aguardar o botão de restaurar ficar habilitado, pois o app ignora corretamente entradas enquanto uma exportação está em andamento.
- **PDF em rolagem vertical (E2E):** as páginas verticais são renderizadas sob demanda com um espaço reservado proporcional; ao rolar até o fim, as páginas que entram na tela ganham a altura real e o conteúdo inferior cresce, então uma única atribuição de `scrollTop` podia parar antes do fim (o teste lia "Página 5 de 8" no WebKit em vez da página final). O aplicativo não tem defeito nesse fluxo — o indicador reflete corretamente a página visível naquele instante; o teste passou a repetir a rolagem até a altura estabilizar.

## Pendências de verificação
- Teste em **iPhone físico** (Safari real e modo Tela de Início) ainda não realizado; a validação móvel usou WebKit do Playwright com descritor de iPhone 14.
