# Estante — Biblioteca Digital Pessoal

O **Estante** é um PWA (aplicativo web instalável) em português do Brasil para montar uma biblioteca pessoal no próprio dispositivo e ler **PDF, EPUB, CBZ e CBR** com progresso salvo automaticamente, continuação de onde parou e funcionamento offline.

- **Link público (GitHub Pages):** <https://cortezgui.github.io/estante/>
- **Repositório:** <https://github.com/cortezgui/estante>
- **Não precisa de conta.** Arquivos, capas, progresso e preferências ficam somente no IndexedDB do seu navegador; nada é enviado para servidores, não há telemetria e não há requisições externas.

---

## Funcionalidades

### Biblioteca
- Grade responsiva com capa, título, autor, formato, percentual e barra de progresso.
- Trechos **Continuar lendo** e **Adicionados recentemente**.
- Busca por título ou autor, filtro por formato (PDF, EPUB, CBZ, CBR) e ordenação (recentes, título A–Z, autor A–Z, último acesso).
- Tema claro/escuro/sistema, botões com alvo de toque de pelo menos 44 px, suporte a *safe areas* do iPhone e layout verificado em telas de 320–390 px.
- Botão **Adicionar livro** em destaque (além de arrastar e soltar no computador e do seletor de arquivos do sistema no iPhone/iPad via Arquivos/iCloud).

### Importação
- Vários arquivos de uma vez, com progresso individual, etapa atual e mensagens de erro legíveis em português.
- Validação pela extensão **e** pelos *magic bytes*: um RAR renomeado como `.cbz`, um ZIP renomeado como `.cbr`, um EPUB falso ou um PDF corrompido são recusados com explicação.
- Extração de metadados e capa: título/autor do PDF, título/autor/capa do EPUB, `ComicInfo.xml` de CBZ/CBR (título, autor, editora, idioma, sinopse) e primeira página como capa dos quadrinhos.
- Cópia persistente do arquivo no IndexedDB; o arquivo original nunca é alterado.
- Limites: **1 GB** por arquivo importado, **1 GB** descompactado para EPUB, **2 GB** descompactado para CBZ/CBR, **512 KB** para o `ComicInfo.xml`.

### Leitores
- **PDF** (PDF.js): renderização em canvas, navegação por página, botão e controle deslizante, zoom, ajuste à largura ou página inteira. Execução de JavaScript desativada.
- **EPUB** (epub.js + JSZip): página anterior/próxima, percentual, capítulo/posição, sumário navegável (TOC), tamanho do texto (70–180%), espaçamento entre linhas, fonte serifada/sem serifa e cinco temas de fundo.
- **CBZ/CBR**: modo página a página (horizontal) ou rolagem vertical, zoom, ajuste à tela/largura, navegação por página e percentual. CBR é descompactado no próprio dispositivo com `node-unrar-js` (WebAssembly); arquivos protegidos por senha são detectados e recusados com aviso.
- Barra superior com voltar à biblioteca, integrada ao botão/histórico de navegação do navegador.
- Estado de erro com opção de tentar novamente se um arquivo não puder ser aberto.

### Progresso e preferências
- Salvamento automático (agrupado em ~450 ms) e garantido ao sair, ao trocar de aba/app (`visibilitychange`) e ao fechar a página (`pagehide`/`beforeunload`).
- Estratégia por formato: PDF e quadrinhos guardam página atual, total e percentual; EPUB guarda posição exata em CFI, percentual e capítulo.
- Preferências de leitura por livro (zoom, ajuste, modo, tema, fonte, tamanho etc.) também são salvas.
- Ao reabrir, o leitor retoma na última página/posição e mostra um aviso discreto ("Retomado da página N" / "Retomado de …").
- É possível **Recomeçar leitura** nos detalhes do livro (com confirmação) e **Excluir livro** (com confirmação explícita).

### Dados, backup e privacidade
- **Backup completo (`.zip`)**: `manifest.json` com metadados, progresso e preferências + arquivos dos livros + capas. No iPhone é salvo em **Arquivos › Downloads** (ou local escolhido pelo Safari). Guarde uma cópia fora do aparelho.
- **Backup de progresso (`.json`)**: leve, contém progresso, posição, preferências, último acesso e metadados; não contém os arquivos.
- **Restauração**:
  - backup completo com escolha entre **Adicionar à biblioteca** (mescla, mantém os livros atuais) e **Substituir biblioteca atual** (apaga os livros existentes antes de restaurar, com aviso da contagem);
  - backup de progresso aplicado somente a livros já existentes (mostra contagem de correspondências e ausentes);
  - EPUBs restaurados de backup passam novamente pela higienização; arquivos internos corrompidos são rejeitados sem gravar o registro; IDs e campos inválidos são ignorados.
- **Baixar arquivo** original de um livro nos detalhes.
- **Apagar todos os dados** com confirmação por diálogo vermelho.
- Solicitação de **armazenamento persistente** ao navegador (quando suportado, ex.: Chrome/Edge/Android) e exibição do uso/estimativa de espaço.
- Avisos honestos sobre o iOS: o Safari pode aplicar limites de cota e remover dados de sites pouco usados; não há garantia de retenção ilimitada.
- **Sem transferência por LAN**: um PWA estático em HTTPS não tem servidor de sinalização nem TLS próprio para receber conexões da rede local; por isso a entrada de arquivos no iPhone é feita pelo seletor de Arquivos/iCloud, e a troca entre dispositivos usa backup/restauração. O aplicativo não faz upload de nada.

### Segurança
- Detecção de formato por assinatura de arquivo (PDF `%PDF-`, ZIP `PK\x03\x04`, RAR4/RAR5), além da extensão.
- EPUBs são higienizados **na importação e na restauração**: remove `<script>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, atributos `on*`, URLs `javascript:`/`data:`/remotas, `srcset`, `@import` e `url()` remotos em CSS; injeta `<meta http-equiv="Content-Security-Policy">` restritiva em cada documento; a leitura ocorre em iframe isolado (`sandbox`).
- PDF.js configurado com `isEvalSupported: false` e sem acesso à rede.
- XML do `ComicInfo.xml` é lido apenas como texto para metadados; nunca é renderizado como HTML.
- Nada é registrado em servidores; a aplicação não inclui telemetria nem fontes/recursos de CDNs (fontes Manrope e Lora são empacotadas no build).

---

## Tecnologias

| Camada | Ferramenta |
| --- | --- |
| Interface | React 19, TypeScript 5.9, Vite 7, CSS próprio (sem framework de UI) |
| PWA | `vite-plugin-pwa` (Workbox `generateSW`), manifest próprio, Service Worker com precache do app, workers, WASM e fontes |
| Ícones | `lucide-react` |
| Fontes | `@fontsource-variable/manrope` e `@fontsource-variable/lora` (auto-hospedadas) |
| Armazenamento | IndexedDB via `idb` (`estante-db`: lojas `books`, `files`, `covers`) |
| PDF | `pdfjs-dist` 4.10.38 (build legacy + worker local) |
| EPUB | `epubjs` + `jszip` |
| Quadrinhos | `jszip` (CBZ) e `node-unrar-js` (CBR, WASM em `public/unrar.wasm`) |
| Backups | `jszip` + JSON |
| Testes | Vitest + jsdom + fake-indexeddb; Playwright (Chromium e WebKit) |

---

## Como rodar localmente

Pré-requisitos: Node.js 20+ (recomendado 22) e npm.

```bash
npm install
npm run dev        # servidor de desenvolvimento em http://localhost:5173
npm run build      # verificação de tipos + build de produção em dist/
npm run preview    # serve o build em http://localhost:4173
```

O `vite.config.ts` usa `base: './'`, portanto o build funciona em qualquer subcaminho (como `/estante/` no GitHub Pages).

### Scripts

| Comando | O que faz |
| --- | --- |
| `npm run dev` | Desenvolvimento com HMR |
| `npm run build` | `tsc -b` + build de produção (`dist/`) |
| `npm run preview` | Pré-visualiza o build (necessário para PWA/Service Worker) |
| `npm run typecheck` | Checagem de tipos de app, testes e configs |
| `npm test` | Testes unitários (Vitest) |
| `npm run test:e2e` | Testes de ponta a ponta (Playwright; requer navegadores instalados) |
| `npm run test:e2e:webkit` | Apenas o projeto WebKit (emulação iPhone 14) |
| `npm run fixtures` | Regenera os arquivos de teste em `fixtures/` (CBR requer `Rar.exe`/`rar`; veja `scripts/generate-fixtures.mjs`) |
| `npm run icons` | Regenera os ícones do PWA a partir de `public/icons/favicon.svg` |

---

## Testes

- **Unitários** (`tests/unit`): detecção de formato e magic bytes, higienização de EPUB (scripts, eventos, URLs, CSS e preservação de conteúdo legítimo), preferências e normalização, utilitários, banco IndexedDB (incluindo armazenamento em `ArrayBuffer`), abertura de CBZ/CBR (WASM real, RAR5 real, senha, limites de expansão), importação de todos os fixtures válidos e inválidos, metadados do `ComicInfo.xml`, exportação/restauração de backups (completo, progresso, mesclar, substituir, backups adulterados e inválidos).
- **Ponta a ponta** (`e2e/estante.spec.ts`, Playwright): 3 especificações executadas em **Chromium** (Pixel 7, viewport 390×844) e **WebKit** (iPhone 14):
  1. *importa, organiza, lê os quatro formatos, retoma progresso e funciona offline* — arquivos inválidos recusados com mensagem, importação dos 4 formatos + EPUB malicioso, capas reais extraídas, busca (com acentos), filtros, ordenação, leitura de PDF/EPUB/CBZ/CBR com navegação, zoom, modos de quadrinhos (página/vertical), TOC e aparência do EPUB, EPUB malicioso higienizado (0 scripts, 0 `on*`, CSP e sandbox ativos, `__epubPwned` ausente), persistência e retomada após recarregar, service worker + modo offline (inclusive CBR com `unrar.wasm` em cache), layout sem rolagem horizontal a 320px, zero requisições externas e zero erros de console/página (fora os esperados e documentados no `BUGS.md`).
  2. *exporta backups, apaga tudo, restaura (substituir/mesclar) e aplica progresso* — confere o ZIP completo (manifesto, arquivos e capas), o JSON de progresso, recusa de backup inválido, confirmação em duas etapas para apagar tudo, restauração substituindo e mesclando e restauração parcial de progresso.
  3. *PWA: manifesto, ícones, service worker e recursos offline* — campos do manifesto, todos os ícones respondendo, `apple-touch-icon`, `sw.js` com precache e `unrar.wasm`, `sw.js` sem URLs externas.

Antes de rodar o E2E pela primeira vez, instale os navegadores do Playwright: `npx playwright install chromium webkit`. O `playwright.config.ts` sobe `npm run preview` na porta 4173 (ou reaproveita um servidor já ativo).

### Situação real dos testes

- `npm run typecheck`, `npm test` (**9 arquivos, 87 testes**) e `npm run build`: executados e aprovados neste ambiente (Windows) e no fluxo do GitHub Actions (Ubuntu).
- **E2E:** `npx playwright test --project=chromium` → **3 testes aprovados** (~2min); `npx playwright test --project=webkit` → **3 testes aprovados** (~2,5min). Total: 6 execuções aprovadas.
- Os testes de E2E revelaram e cobriram dois bugs reais corrigidos nesta etapa (itens 9 e 10 do `BUGS.md`: salto de página ao entrar no modo vertical dos quadrinhos e rejeição não tratada do epub.js ao fechar o leitor) e ajustes de robustez dos próprios testes (itens em "Observações" do `BUGS.md`).
- O workflow do GitHub Actions (`.github/workflows/deploy.yml`) roda `npm ci`, `npm run typecheck`, `npm test` e `npm run build` a cada push; o Playwright não roda no CI.
- **Não foi possível testar em um iPhone físico** (Safari real e modo Tela de Início). O WebKit do Playwright com descritor de iPhone 14 é uma emulação próxima, mas não substitui a verificação no aparelho.

---

## Publicar (GitHub Pages, Netlify, Vercel)

### GitHub Pages (já configurado)
O workflow [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) roda a cada `push` na branch `main`:
1. instala dependências (`npm ci`);
2. roda `npm run typecheck`, `npm test` e `npm run build`;
3. publica `dist/` no GitHub Pages.

O link fica em **<https://cortezgui.github.io/estante/>**. Para publicar em outra conta, faça fork, ative *Settings › Pages › Source: GitHub Actions* e faça push na `main`.

### Netlify / Vercel
- **Netlify:** build `npm run build`, diretório de publicação `dist`.
- **Vercel:** framework Vite (ou "Other"), build `npm run build`, saída `dist`.
- Qualquer hospedagem estática com HTTPS e fallback para `index.html` (ou o próprio `navigateFallback` do Service Worker cuida das rotas do app) funciona.

---

## Instalar no iPhone (Safari)

1. No iPhone, abra **<https://cortezgui.github.io/estante/>** no **Safari**.
2. Toque no botão **Compartilhar** (quadrado com seta para cima).
3. Escolha **Adicionar à Tela de Início** e confirme em **Adicionar**.
4. Abra o Estante pelo ícone na Tela de Início. Ele inicia em tela cheia (modo `standalone`) e funciona offline depois da primeira carga.

Observações importantes:
- Use o ícone da Tela de Início para a experiência de aplicativo. **Cada navegador/instalação mantém seu próprio armazenamento local** (Safari e o app na Tela de Início não compartilham o IndexedDB); para levar a biblioteca de um para o outro, exporte um backup completo em um e restaure no outro.
- O Safari pode exigir uma primeira abertura online para instalar o Service Worker e o cache offline.
- Para importar livros, toque em **Adicionar livro** e escolha arquivos do app **Arquivos** (iCloud Drive, No seu iPhone etc.).
- Os backups exportados vão para **Arquivos › Downloads**; confirme o download e salve uma cópia no iCloud Drive ou em outro lugar.
- O sistema pode remover dados de sites não utilizados se o armazenamento estiver baixo. Exporte backups regularmente.

---

## Limitações conhecidas

- **Tamanho e memória no iOS:** arquivos muito grandes (especialmente CBRs e PDFs com muitas imagens) podem exceder a memória disponível no Safari móvel; o limite de 1 GB por arquivo é um teto de segurança, não uma garantia de desempenho.
- **CBR:** depende de descompactação WASM no dispositivo; RARs com múltiplos volumes, formatos exóticos ou senha são recusados.
- **EPUB:** scripts e recursos ativos são removidos de propósito; EPUBs que dependem de SVG/Canvas interativo ou mídia externa terão esses recursos bloqueados.
- **PDF:** PDFs com criptografia/senha ou estruturas danificadas podem falhar; PDF.js é usado sem eval.
- **Armazenamento persistente:** nem todo navegador concede; no iOS o comportamento depende da versão e do uso.
- **Sem backups automáticos na nuvem:** o Estante não tem servidor; a sincronização é manual via exportar/restaurar.
- **Teste em dispositivo físico:** pendente de verificação em iPhone real.

---

## Estrutura do projeto

```
src/
  App.tsx                  orquestra biblioteca, importação, leitores e diálogos
  components/              Sheet, ConfirmDialog, Toast, Spinner
  db/database.ts           IndexedDB (books, files, covers), backup binário
  features/
    backup/                geração e restauração de backups
    comic/archive.ts       leitura de CBZ (JSZip) e CBR (node-unrar-js)
    data/DataSheet.tsx     configurações, armazenamento, backup, instalar, privacidade
    import/                detecção, higienização de EPUB, importação (pdf, epub, comic)
    library/               tela da biblioteca, capa, detalhes, folha de importação
    reader/                leitores PDF, EPUB e quadrinhos + salvamento de progresso
  hooks/, lib/, pwa/       tema, online, cobertura de capas, utilitários, aviso de atualização
public/                    ícones, manifest gerado, unrar.wasm, favicon
fixtures/                  arquivos reais de teste (válidos, inválidos e malicioso) + manifest.json + README.md
tests/unit/                testes unitários (Vitest)
e2e/estante.spec.ts        testes de ponta a ponta (Playwright)
scripts/                   geração de ícones e fixtures
.github/workflows/deploy.yml   CI + publicação no GitHub Pages
```

## Avisos

- Os arquivos em `fixtures/` são sintéticos e servem apenas para testes (o CBR é um RAR5 real gerado com o `Rar.exe` da RARLAB).
- O crédito pelos formatos e bibliotecas pertence aos respectivos projetos (PDF.js, epub.js, JSZip, node-unrar-js, React, Vite, Workbox e demais dependências listadas no `package.json`).
