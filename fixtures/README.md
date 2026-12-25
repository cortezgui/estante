# Fixtures de teste

Arquivos reais e inválidos usados pelos testes unitários (`tests/unit`) e E2E (`e2e`). São gerados de forma reproduzível por `scripts/generate-fixtures.mjs` (`npm run fixtures`), com exceção do CBR real, criado com o RAR oficial da RARLAB e depois conferido pelo próprio script (cabeçalhos RAR5, CRC e SHA-256). O `manifest.json` guarda nome, descrição, tamanho, SHA-256 e o resultado esperado de cada arquivo.

## Válidos

| Arquivo | Conteúdo |
| --- | --- |
| `pdf/estante-guia.pdf` | PDF de 8 páginas com metadados (título "Estante: Guia de Leitura", autor "Projeto Estante"), capa e texto em português. |
| `epub/estante-cronicas.epub` | EPUB 3 com capa, ilustração, 4 capítulos, sumário, metadados em português e capítulos com texto longo. |
| `epub/unsafe.epub` | EPUB 3 malicioso: scripts, iframe, atributos `on*`, URLs remotas (`https://example.com/...`, `__epubPwned`) e CSS com `url()` externa. Serve para provar que a higienização remove conteúdo ativo e que o sandbox/CSP bloqueia o restante. |
| `cbz/estante-quadrinhos.cbz` | CBZ com 10 páginas JPEG, `ComicInfo.xml` (título "Estante em Quadrinhos", autor "Equipe Estante") e arquivos que devem ser ignorados (`__MACOSX`, `.DS_Store`, texto). |
| `cbr/estante-quadrinhos.cbr` | CBR real (RAR5) com 8 páginas JPEG e `ComicInfo.xml`, criado com o RAR oficial. |

## Inválidos

| Arquivo | Motivo da recusa |
| --- | --- |
| `invalid/vazio.pdf` | Zero bytes. |
| `invalid/nota.txt` | Extensão não suportada. |
| `invalid/corrompido.pdf` | Assinatura PDF correta, estrutura destruída. |
| `invalid/epub-falso.epub` | Texto puro com extensão `.epub`. |
| `invalid/epub-truncado.epub` | EPUB cortado em um terço. |
| `invalid/cbz-sem-imagens.cbz` | ZIP válido, porém sem imagens de página. |
| `invalid/cbz-truncado.cbz` | CBZ cortado ao meio (assinatura ZIP válida, pacote inválido). |
| `invalid/rar-como-cbz.cbz` | RAR renomeado como `.cbz` (magic não combina com a extensão). |
| `invalid/zip-como-cbr.cbr` | ZIP renomeado como `.cbr` (magic não combina com a extensão). |
| `invalid/senha.cbr` | CBR protegido por senha (senha de teste: `Estante123`). |

## Observações

- Os fixtures são pequenos de propósito (exceto os pacotes de teste de limite, gerados em memória nos testes unitários). Nenhum arquivo é baixado da internet em tempo de teste.
- `tests/unit/setup.ts` serve o `public/unrar.wasm` real ao `fetch` dos testes unitários e usa `Blob`/`File` do Node; o CBR é extraído pelo mesmo WASM usado no navegador.
- Para regenerar: `npm run fixtures` (requer o `Rar.exe` apenas para recriar o CBR; sem ele o script preserva o CBR existente e refaz a verificação).
