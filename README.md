# Estante — Biblioteca Digital Pessoal

O **Estante** é um PWA (aplicativo web instalável) em português do Brasil para montar uma biblioteca pessoal no próprio dispositivo e ler **PDF, EPUB, CBZ e CBR** com progresso salvo automaticamente, continuação de onde parou, leitor personalizável, marcadores, destaques, anotações, estatísticas e funcionamento offline.

- **Link público (GitHub Pages):** <https://cortezgui.github.io/estante/>
- **Repositório:** <https://github.com/cortezgui/estante>
- **Não precisa de conta.** Arquivos, capas, progresso e preferências ficam somente no IndexedDB do seu navegador; nada é enviado para servidores, não há telemetria e não há requisições externas.

---

## Funcionalidades

### Biblioteca
- Grade responsiva com capa, título, autor, formato, percentual e barra de progresso.
- Trechos **Continuar lendo** e **Adicionados recentemente**.
- Busca por título ou autor, filtro por formato (PDF, EPUB, CBZ, CBR), filtros de status (**Favoritos**, **Em andamento**, **Concluídos**, **Todos**) e ordenação (recentes, título A–Z, autor A–Z, último acesso).
- **Favoritos** e **coleções** criadas pelo usuário: o menu do livro abre os detalhes com favorito, coleções, tempo total de leitura, número de sessões, último acesso e opção de recomeçar a leitura.
- Tema claro/escuro/sistema, botões com alvo de toque de pelo menos 44 px, suporte a *safe areas* do iPhone e layout verificado em telas de 320–390 px.
- Botão **Adicionar livro** em destaque (além de arrastar e soltar no computador e do seletor de arquivos do sistema no iPhone/iPad via Arquivos/iCloud).

### Importação
- Vários arquivos de uma vez, com progresso individual, etapa atual e mensagens de erro legíveis em português.
- Validação pela extensão **e** pelos *magic bytes*: um RAR renomeado como `.cbz`, um ZIP renomeado como `.cbr`, um EPUB falso ou um PDF corrompido são recusados com explicação.
- Extração de metadados e capa: título/autor do PDF, título/autor/capa do EPUB, `ComicInfo.xml` de CBZ/CBR (título, autor, editora, idioma, sinopse) e primeira página como capa dos quadrinhos.
- Cópia persistente do arquivo no IndexedDB; o arquivo original nunca é alterado.
- Limites: **1 GB** por arquivo importado, **1 GB** descompactado para EPUB, **2 GB** descompactado para CBZ/CBR, **512 KB** para o `ComicInfo.xml`.

### Leitores
- **Painel de aparência/configurações** no próprio leitor (folha inferior no celular, painel lateral em telas largas): tema/cores, tipografia do EPUB, tamanho, espaçamento, margens, layout, zoom, navegação, gestos, animações e outras preferências, com alteração em tempo real. As configurações valem por livro e podem ser salvas como padrão global.
- **Temas e conforto visual:** Claro, Escuro, Sépia, Papel, Cinza e Personalizado (com cores próprias) no EPUB; brilho como camada de escurecimento do aplicativo (não altera o brilho físico da tela) e opção de reduzir elementos visuais; animações/transições configuráveis.
- **Tipografia do EPUB** sem alterar o arquivo original: fonte original, serifada, sem serifa, monoespaçada, Georgia ou Arial; tamanho (70–180%), peso, altura de linha, espaçamento entre letras, alinhamento, recuo e espaçamento entre parágrafos; opção de **restaurar estilo original**.
- **Layout:** página individual ou duas páginas (somente em telas com largura suficiente: ≥ 760 px no EPUB/quadrinhos e ≥ 820 px no PDF), rolagem vertical, paginação horizontal, margens, espaçamento entre páginas, largura máxima, orientação/rotação (PDF), tela cheia e ocultar controles.
- **PDF** (PDF.js): renderização em canvas com páginas sob demanda, rolagem vertical, zoom (botões, pinça, toque duplo, arrastar a página ampliada), ajustes Largura/Altura/Página inteira/Tamanho original/personalizado, rotação, filtros de cor (nenhum, sépia, cinza, noturno) e **modo texto experimental** extraído da camada de texto do PDF.js (a diagramação original não é preservada; PDFs digitalizados sem camada de texto não têm texto extraível). Execução de JavaScript desativada.
- **EPUB** (epub.js + JSZip): paginação ou rolagem vertical, sumário navegável (TOC), percentual e posição, capítulos, tempo restante estimado pelo ritmo real de leitura e gestos de toque. Os estilos originais do arquivo não são reescritos; as preferências são aplicadas por cima e podem ser desligadas.
- **CBZ/CBR:** página a página (horizontal) ou rolagem vertical, uma ou duas páginas em telas largas, zoom e gestos, ajuste à tela/largura/altura/tamanho original, margens e espaçamento. CBR é descompactado no próprio dispositivo com `node-unrar-js` (WebAssembly); arquivos protegidos por senha são detectados e recusados com aviso.
- **Marcadores, destaques e anotações:** marcadores nomeados em PDF, EPUB e quadrinhos; destaques com seleção de texto e cores no EPUB e no modo texto experimental do PDF; anotações vinculadas a um destaque (adicionar, editar e excluir). Em quadrinhos há apenas marcadores. Destaques e anotações do PDF ficam acessíveis mesmo depois de desligar o modo texto.
- **Navegação:** barra de progresso discreta, página atual/total e percentual, **ir para página**, sumário/capítulos, histórico de posições recentes, página anterior/próxima, gestos e tempo restante estimado.
- **Gestos (iPhone-first):** toque lateral direito/esquerdo para avançar/voltar, toque central para mostrar/ocultar controles, pinça (zoom em PDF/quadrinhos; tamanho do texto no EPUB com reflow em tempo real durante o gesto), toque duplo (100% ↔ 200% em PDF/quadrinhos) e arrastar a página ampliada. Todos podem ser desativados ou ajustados nas configurações; as áreas seguras do iPhone são respeitadas.
- **Estatísticas:** tempo por livro, sessão atual, histórico de sessões, concluídos, última leitura e tempo restante estimado.
- Barra superior com voltar à biblioteca, integrada ao botão/histórico de navegação do navegador.
- Estado de erro com opção de tentar novamente se um arquivo não puder ser aberto.

### Progresso, estatísticas e preferências
- Salvamento automático (agrupado em ~450 ms) e garantido ao sair, ao trocar de aba/app (`visibilitychange`) e ao fechar a página (`pagehide`/`beforeunload`).
- Estratégia por formato: PDF e quadrinhos guardam página atual, total e percentual; EPUB guarda posição exata em CFI, percentual e capítulo.
- Preferências de leitura por livro (zoom, ajuste, modo, tema, fonte, tamanho, layout, gestos, animações etc.) e preferências globais padrão (aplicadas aos livros sem configuração própria) são salvas no IndexedDB. É possível restaurar os padrões individualmente.
- **Sessões de leitura** são registradas com início/fim e tempo, alimentando as estatísticas por livro e o histórico recente. A sessão atual aparece em tempo real no painel de estatísticas.
- Ao reabrir, o leitor retoma na última página/posição e mostra um aviso discreto ("Retomado da página N" / "Retomado de …"). Alterar layout, fonte ou zoom preserva a página/posição atual sem recarregar o arquivo do livro.
- É possível **Recomeçar leitura** nos detalhes do livro (com confirmação) e **Excluir livro** (com confirmação explícita), removendo também marcadores, destaques, anotações, sessões e vínculos em coleções.

### Dados, backup e privacidade
- **Backup completo (`.zip`)**: `manifest.json` com metadados, progresso e preferências + arquivos dos livros + capas + dados do leitor avançado (marcadores, destaques, anotações, coleções, sessões de leitura e configuração global). No iPhone é salvo em **Arquivos › Downloads** (ou local escolhido pelo Safari). Guarde uma cópia fora do aparelho.
- **Backup de progresso (`.json`)**: leve, contém progresso, posição, preferências, último acesso e metadados; não contém os arquivos.
- **Restauração**:
  - backup completo com escolha entre **Adicionar à biblioteca** (mescla, mantém os livros atuais) e **Substituir biblioteca atual** (apaga os livros existentes antes de restaurar, com aviso da contagem); os dados avançados são restaurados para os livros correspondentes e as coleções são mescladas; a configuração global só é aplicada ao substituir a biblioteca;
  - backup de progresso aplicado somente a livros já existentes (mostra contagem de correspondências e ausentes);
  - backups antigos, sem os campos novos, continuam compatíveis;
  - EPUBs restaurados de backup passam novamente pela higienização; arquivos internos corrompidos são rejeitados sem gravar o registro; IDs e campos inválidos são ignorados (cores inválidas voltam ao padrão, anotações sem destaque válido são descartadas).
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
| Armazenamento | IndexedDB via `idb` (`estante-db` v2: `books`, `files`, `covers`, `bookmarks`, `highlights`, `annotations`, `sessions`, `collections`, `settings`; migração aditiva preservando dados da v1) |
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

- **Unitários** (`tests/unit`, 11 arquivos, 97 testes): detecção de formato e magic bytes, higienização de EPUB (scripts, eventos, URLs, CSS e preservação de conteúdo legítimo), preferências e normalização (incluindo preferências avançadas/globais e proteção contra chaves de protótipo), utilitários, banco IndexedDB v2 (incluindo armazenamento em `ArrayBuffer`, marcadores, destaques, anotações vinculadas, sessões, coleções e configurações, com limpeza em cascata), abertura de CBZ/CBR (WASM real, RAR5 real, senha, limites de expansão), importação de todos os fixtures válidos e inválidos, metadados do `ComicInfo.xml`, estatísticas e tempo restante, exportação/restauração de backups (completo, progresso, mesclar, substituir, backups adulterados e inválidos, backup estendido com dados avançados e compatibilidade com backups antigos).
- **Ponta a ponta** (`e2e/*.spec.ts`, Playwright): 6 testes em 4 arquivos de especificação executados em **Chromium** (Pixel 7, viewport 390×844) e **WebKit** (iPhone 14):
  1. *recursos avançados de leitura* (`e2e/avancado.spec.ts`) — painel de aparência, tema personalizado, tipografia do EPUB, sliders, brilho, reduzir visuais, restaurar estilo original, duas páginas indisponível em tela móvel, animações/transições, gestos, seleção/destaque/nota, marcadores, sumário, histórico, estatísticas, favoritos, coleções, detalhes do livro, PDF (toques laterais/central/duplo, pinça, arrasto, toolbar de seleção, modo texto, destaque, nota, rolagem vertical, persistência), quadrinhos (abas sem destaques/notas, marcador, ajuste Altura, persistência), recarga, viewport de 320 px sem rolagem horizontal, zero requisições externas e zero erros de console/página (fora os esperados e documentados no `BUGS.md`).
  2. *pinça ao vivo no EPUB* (`e2e/epubPinch.spec.ts`) — simula o gesto de dois dedos no documento do EPUB e confere o reflow ao vivo antes de soltar os dedos, a confirmação do tamanho final (165%), a restauração do estilo original quando a pinça volta ao tamanho inicial e o descarte da prévia em `touchcancel`, sem erros de console/página.
  3. *backup estendido* (`e2e/backupAvancado.spec.ts`) — exporta e confere no ZIP/manifesto marcador, destaque, anotação, favorito, coleção, sessão, preferência por livro e configuração global; apaga tudo; restaura substituindo; confere favorito, coleção, estatísticas, configuração global no IndexedDB e reabre o EPUB verificando tema, marcador, destaque e anotação restaurados.
  4. *importa, organiza, lê os quatro formatos, retoma progresso e funciona offline* — arquivos inválidos recusados com mensagem, importação dos 4 formatos + EPUB malicioso, capas reais extraídas, busca (com acentos), filtros, ordenação, leitura de PDF/EPUB/CBZ/CBR com navegação, zoom, modos de quadrinhos (página/vertical), TOC e aparência do EPUB, EPUB malicioso higienizado (0 scripts, 0 `on*`, CSP e sandbox ativos, `__epubPwned` ausente), persistência e retomada após recarregar, service worker + modo offline (inclusive CBR com `unrar.wasm` em cache), layout sem rolagem horizontal a 320px, zero requisições externas e zero erros de console/página (fora os esperados e documentados no `BUGS.md`).
  5. *exporta backups, apaga tudo, restaura (substituir/mesclar) e aplica progresso* — confere o ZIP completo (manifesto, arquivos e capas), o JSON de progresso, recusa de backup inválido, confirmação em duas etapas para apagar tudo, restauração substituindo e mesclando e restauração parcial de progresso.
  6. *PWA: manifesto, ícones, service worker e recursos offline* — campos do manifesto, todos os ícones respondendo, `apple-touch-icon`, `sw.js` com precache e `unrar.wasm`, `sw.js` sem URLs externas.

Antes de rodar o E2E pela primeira vez, instale os navegadores do Playwright: `npx playwright install chromium webkit`. O `playwright.config.ts` sobe `npm run preview` na porta 4173 (ou reaproveita um servidor já ativo).

### Situação real dos testes

- `npm run typecheck`, `npm test` (**11 arquivos, 97 testes**) e `npm run build`: executados e aprovados neste ambiente (Windows); o fluxo do GitHub Actions (Ubuntu) roda os mesmos três passos.
- **E2E:** `npx playwright test --project=chromium` → **6 testes aprovados**; `npx playwright test --project=webkit` → **6 testes aprovados**. Total: 12 execuções aprovadas nesta etapa.
- Os testes revelaram e cobriram bugs reais corrigidos (itens 9 a 15 do `BUGS.md`, incluindo o salto de página no modo vertical dos quadrinhos, a rejeição não tratada do epub.js, a pinça do EPUB no Safari, a ferramenta de seleção do PDF, os destaques/notas do PDF fora do modo texto, a capa restaurada de backup no WebKit e o nome do marcador sobrescrito ao abrir o painel ou quando a posição mudava). O `e2e/avancado.spec.ts` também cobre o modo de animações reduzidas; o `e2e/epubPinch.spec.ts` cobre a pinça com reflow ao vivo no EPUB.
- O workflow do GitHub Actions (`.github/workflows/deploy.yml`) roda `npm ci`, `npm run typecheck`, `npm test` e `npm run build` a cada push; o Playwright não roda no CI.
- **Não foi possível testar em um iPhone físico** (Safari real e modo Tela de Início). O WebKit do Playwright com descritor de iPhone 14 é uma emulação próxima, mas não substitui a verificação no aparelho. Em especial, a pinça multitoque física, o gesto de volta do iOS e o comportamento real de tela cheia/áreas seguras no Safari instalado na Tela de Início precisam de validação no aparelho.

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
- **EPUB:** scripts e recursos ativos são removidos de propósito; EPUBs que dependem de SVG/Canvas interativo ou mídia externa terão esses recursos bloqueados. O leitor aplica tipografia e temas por cima do conteúdo sem alterar o arquivo; o modo "restaurar estilo original" desliga as alterações de tipografia. A pinça no EPUB ajusta o tamanho do texto com reflow em tempo real durante o gesto (não há zoom geométrico do conteúdo): a página é reancorada ao soltar e o tamanho final é salvo; se a pinça voltar ao tamanho inicial, o estilo original é restaurado.
- **PDF:** PDFs com criptografia/senha ou estruturas danificadas podem falhar; PDF.js é usado sem eval. O **modo texto experimental** depende da camada de texto do PDF.js: não funciona em PDFs digitalizados sem texto, não preserva a diagramação original e a seleção/destaques só existem nesse modo. Destaques e notas já salvos continuam acessíveis no painel mesmo com o modo texto desligado.
- **Destaques e anotações:** disponíveis no EPUB e no modo texto experimental do PDF; quadrinhos têm apenas marcadores.
- **Duas páginas:** habilitado somente em telas com largura suficiente (≥ 760 px no EPUB e nos quadrinhos; ≥ 820 px no PDF); em celulares retrato fica página individual. No PDF, duas páginas só valem no layout de página individual e fora do modo texto; nos quadrinhos, fora do modo vertical. No EPUB, a rolagem vertical força coluna única.
- **Brilho:** é uma camada de escurecimento desenhada pelo aplicativo sobre o conteúdo/interface, não altera o brilho real da tela do aparelho.
- **Gestos e tela cheia:** os gestos são configuráveis e podem ser desativados; a tela cheia depende da API do navegador e pode não estar disponível no modo Tela de Início do iPhone. O comportamento em Safari físico não foi verificado.
- **Armazenamento persistente:** nem todo navegador concede; no iOS o comportamento depende da versão e do uso.
- **Sem backups automáticos na nuvem:** o Estante não tem servidor; a sincronização é manual via exportar/restaurar.
- **Teste em dispositivo físico:** pendente de verificação em iPhone real.

---

## Estrutura do projeto

```
src/
  App.tsx                  orquestra biblioteca, importação, leitores e diálogos
  components/              Sheet, ConfirmDialog, Toast, Spinner
  db/database.ts           IndexedDB v2 (livros, arquivos, capas, marcadores, destaques,
                           anotações, sessões, coleções, configurações) e migração
  features/
    backup/                geração e restauração de backups (estendido e compatível)
    comic/archive.ts       leitura de CBZ (JSZip) e CBR (node-unrar-js)
    data/DataSheet.tsx     configurações, armazenamento, backup, instalar, privacidade
    import/                detecção, higienização de EPUB, importação (pdf, epub, comic)
    library/               tela da biblioteca, capa, detalhes/favoritos/coleções, importação
    reader/                leitores PDF, EPUB e quadrinhos; painel de aparência; painel de
                           marcadores/destaques/notas/estatísticas; gestos; sessões e
                           estatísticas de leitura; salvamento de progresso
  hooks/, lib/, pwa/       tema, online, cobertura de capas, preferências, utilitários, PWA
public/                    ícones, manifest gerado, unrar.wasm, favicon
fixtures/                  arquivos reais de teste (válidos, inválidos e malicioso) + manifest.json + README.md
tests/unit/                testes unitários (Vitest)
e2e/                       testes de ponta a ponta (Playwright): estante, avançado e backup estendido
scripts/                   geração de ícones e fixtures
.github/workflows/deploy.yml   CI + publicação no GitHub Pages
```

## Avisos

- Os arquivos em `fixtures/` são sintéticos e servem apenas para testes (o CBR é um RAR5 real gerado com o `Rar.exe` da RARLAB).
- O crédito pelos formatos e bibliotecas pertence aos respectivos projetos (PDF.js, epub.js, JSZip, node-unrar-js, React, Vite, Workbox e demais dependências listadas no `package.json`).
