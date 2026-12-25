import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';

const fixture = (relative: string) => path.resolve(process.cwd(), 'fixtures', relative);

const card = (page: Page, selector: string) => page.locator(`[data-testid="book-card"]${selector}`);

/**
 * Mensagens de console esperadas, que não são erros do aplicativo:
 * - Chromium reclamando de listeners `unload` registrados por PDF.js/epub.js;
 * - Playwright (trace/snapshot) tentando avaliar scripts dentro do iframe do EPUB, que é
 *   `sandbox="allow-same-origin"` sem `allow-scripts` — o bloqueio é o comportamento desejado;
 * - CSP do leitor bloqueando a imagem relativa quebrada (`src="x"`) que restou no EPUB malicioso
 *   depois de a higienização remover os atributos perigosos; o bloqueio também é desejado.
 */
function isExpectedConsoleNoise(text: string): boolean {
  return (
    /Permissions policy violation: unload is not allowed/i.test(text) ||
    /Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed/i.test(text) ||
    (/Content Security Policy/i.test(text) && /OEBPS\/text\/x|img-src/i.test(text))
  );
}

async function waitForImageLoaded(locator: ReturnType<Page['locator']>, message: string) {
  // Capas usam `loading="lazy"`; no WebKit a imagem só é buscada depois de entrar na viewport.
  await locator.scrollIntoViewIfNeeded();
  await expect(locator, message).toBeVisible();
  await expect
    .poll(async () => locator.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), {
      message,
      timeout: 15_000,
    })
    .toBe(true);
}

test.describe('Estante', () => {
  test('importa, organiza, lê os quatro formatos, retoma progresso e funciona offline', async ({ page, context }) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    const external: string[] = [];
    const base = new URL('/', page.url() === 'about:blank' ? 'http://127.0.0.1:4173' : page.url()).origin;
    page.on('console', (message) => {
      if (message.type() === 'error' && !isExpectedConsoleNoise(message.text())) {
        errors.push(message.text());
      }
    });
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('request', (request) => {
      const url = request.url();
      if (!url.startsWith(base) && !url.startsWith('blob:') && !url.startsWith('data:')) external.push(url);
    });

    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Sua biblioteca, sempre com você/ })).toBeVisible();

    // ---------------------------------------------------------------- arquivos inválidos
    await page.locator('[data-testid="file-input"]').setInputFiles([
      fixture('invalid/rar-como-cbz.cbz'),
      fixture('invalid/epub-falso.epub'),
      fixture('invalid/nota.txt'),
      fixture('invalid/senha.cbr'),
      fixture('invalid/corrompido.pdf'),
    ]);
    await expect(page.getByRole('heading', { name: 'Importação concluída com avisos' })).toBeVisible({ timeout: 45_000 });
    const errorTexts = (await page.locator('.import-item-error').allTextContents()).join('\n');
    expect(errorTexts).toMatch(/ZIP válido/);
    expect(errorTexts).toMatch(/EPUB válido/);
    expect(errorTexts).toMatch(/Formato não reconhecido/);
    expect(errorTexts).toMatch(/senha/i);
    expect(errorTexts).toMatch(/corrompido/i);
    await page.getByRole('button', { name: 'Concluir' }).click();
    await expect(card(page, '')).toHaveCount(0);

    // ---------------------------------------------------------------- importação válida (inclui EPUB malicioso)
    await page.locator('[data-testid="file-input"]').setInputFiles([
      fixture('pdf/estante-guia.pdf'),
      fixture('epub/estante-cronicas.epub'),
      fixture('cbz/estante-quadrinhos.cbz'),
      fixture('cbr/estante-quadrinhos.cbr'),
      fixture('epub/unsafe.epub'),
    ]);
    await expect(page.getByRole('heading', { name: 'Livros adicionados à estante' })).toBeVisible({ timeout: 90_000 });
    await expect(page.locator('.import-item-ok')).toHaveCount(5);
    await page.getByRole('button', { name: 'Concluir' }).click();
    await expect(card(page, '')).toHaveCount(5);

    // Capas reais extraídas na importação (PDF, EPUB, CBZ, CBR).
    const pdfCard = card(page, '[data-format="pdf"]');
    const epubCard = card(page, '[data-format="epub"]').filter({ hasText: 'As Crônicas da Estante' });
    const unsafeCard = card(page, '').filter({ hasText: 'EPUB com Conteúdo Ativo' });
    const cbzCard = card(page, '[data-format="cbz"]');
    const cbrCard = card(page, '[data-format="cbr"]');
    await expect(pdfCard).toContainText('Estante: Guia de Leitura');
    await expect(pdfCard).toContainText('Projeto Estante');
    await expect(cbzCard).toContainText('Estante em Quadrinhos');
    await expect(cbzCard).toContainText('Equipe Estante');
    await expect(cbrCard).toContainText('Estante em Quadrinhos');
    for (const [name, locator] of [
      ['PDF', pdfCard],
      ['EPUB', epubCard],
      ['CBZ', cbzCard],
      ['CBR', cbrCard],
    ] as const) {
      await waitForImageLoaded(locator.locator('.book-card-cover img'), `capa do ${name}`);
    }

    // ---------------------------------------------------------------- busca, filtros e ordenação
    const search = page.locator('[data-testid="search-input"]');
    await search.fill('cronicas');
    await expect(card(page, '')).toHaveCount(1);
    await expect(card(page, '')).toContainText('As Crônicas da Estante');
    await search.fill('Clara');
    await expect(card(page, '')).toHaveCount(1);
    await search.fill('termo-inexistente');
    await expect(page.getByRole('heading', { name: 'Nenhum livro encontrado' })).toBeVisible();
    await page.getByRole('button', { name: 'Limpar busca e filtros' }).click();
    await expect(card(page, '')).toHaveCount(5);

    const chips = page.locator('.filter-chips');
    await chips.getByRole('button', { name: 'CBZ', exact: true }).click();
    await expect(card(page, '')).toHaveCount(1);
    await expect(card(page, '[data-format="cbz"]')).toHaveCount(1);
    await chips.getByRole('button', { name: 'EPUB', exact: true }).click();
    await expect(card(page, '')).toHaveCount(2);
    await chips.getByRole('button', { name: 'CBR', exact: true }).click();
    await expect(card(page, '[data-format="cbr"]')).toHaveCount(1);
    await chips.getByRole('button', { name: 'Todos', exact: true }).click();
    await expect(card(page, '')).toHaveCount(5);

    const sort = page.locator('[data-testid="sort-select"]');
    await sort.selectOption('title');
    await expect(page.locator('.book-card-title').first()).toHaveText('As Crônicas da Estante');
    await sort.selectOption('author');
    await expect(page.locator('.book-card-title').first()).toHaveText('As Crônicas da Estante');
    await sort.selectOption('recent');
    await expect(page.locator('.book-card-title').first()).toHaveText('EPUB com Conteúdo Ativo');

    // ---------------------------------------------------------------- PDF
    await pdfCard.locator('.book-card-open').click();
    const pdfCanvas = page.locator('[data-testid="pdf-canvas"]');
    await expect(pdfCanvas).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => pdfCanvas.evaluate((c: HTMLCanvasElement) => c.width), { timeout: 20_000 }).toBeGreaterThan(200);
    await expect(page.locator('[data-testid="pdf-page-label"]')).toHaveText(/Página 1 de 8/);
    await page.locator('[data-testid="pdf-next"]').click();
    await expect(page.locator('[data-testid="pdf-page-label"]')).toHaveText(/Página 2 de 8/);
    await page.getByRole('button', { name: 'Página anterior' }).click();
    await expect(page.locator('[data-testid="pdf-page-label"]')).toHaveText(/Página 1 de 8/);
    await page.locator('[data-testid="pdf-next"]').click();
    await expect(page.locator('[data-testid="pdf-page-label"]')).toHaveText(/Página 2 de 8/);
    await page.getByRole('button', { name: 'Aumentar zoom' }).click();
    await expect(page.locator('.pdf-reader .zoom-value')).toHaveText('125%');
    await page.locator('.pdf-reader').getByRole('button', { name: 'Página', exact: true }).click();
    await expect(page.locator('.pdf-reader').getByRole('button', { name: 'Página', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.waitForTimeout(700);
    await page.getByRole('button', { name: 'Voltar à biblioteca' }).click();
    await expect(page.locator('[data-testid="pdf-reader"]')).toHaveCount(0);

    await expect(card(page, '[data-format="pdf"] .book-card-progress-label')).toContainText('25%');
    await expect(page.locator('[data-testid="continue-card"]').filter({ hasText: 'Estante: Guia de Leitura' })).toBeVisible();
    await sort.selectOption('lastOpened');
    await expect(page.locator('.book-card-title').first()).toHaveText('Estante: Guia de Leitura');
    await sort.selectOption('recent');

    // ---------------------------------------------------------------- EPUB malicioso: conteúdo ativo removido
    await unsafeCard.locator('.book-card-open').click();
    await expect(page.locator('[data-testid="epub-percent"]')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-testid="epub-stage"] iframe').first()).toBeAttached({ timeout: 30_000 });
    await page.waitForTimeout(1500);
    const sanitized = await page.evaluate(() => {
      const iframe = document.querySelector('[data-testid="epub-stage"] iframe') as HTMLIFrameElement | null;
      const doc = iframe?.contentDocument ?? null;
      const top = window as Window & { __epubPwned?: unknown };
      const frame = iframe?.contentWindow as (Window & { __epubPwned?: unknown }) | null;
      const urlAttrs = ['src', 'href', 'srcset', 'poster', 'action', 'data'];
      const suspicious: string[] = [];
      if (doc) {
        for (const element of Array.from(doc.querySelectorAll('*'))) {
          for (const attr of Array.from(element.attributes)) {
            if (
              urlAttrs.includes(attr.name.toLowerCase()) &&
              /^(https?:)?\/\//i.test(attr.value.trim()) &&
              !attr.value.trim().startsWith(`${location.origin}/`)
            ) {
              suspicious.push(`${element.tagName}:${attr.name}=${attr.value}`);
            }
          }
        }
      }
      return {
        topPwned: top.__epubPwned ?? null,
        framePwned: frame?.__epubPwned ?? null,
        accessible: Boolean(doc && doc.body),
        csp: doc?.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? null,
        scripts: doc?.querySelectorAll('script').length ?? -1,
        active: doc?.querySelectorAll('iframe,object,embed,form').length ?? -1,
        onAttrs: doc
          ? Array.from(doc.querySelectorAll('*')).some((element) =>
              Array.from(element.attributes).some((attr) => attr.name.toLowerCase().startsWith('on')),
            )
          : true,
        suspicious,
        remoteText: doc ? /example\.com|__epubPwned/i.test(doc.documentElement.innerHTML) : true,
        paragraphs: doc?.querySelectorAll('p').length ?? 0,
      };
    });
    expect(sanitized.topPwned, 'script não pode executar na página principal').toBeNull();
    expect(sanitized.framePwned, 'script não pode executar no iframe do EPUB').toBeNull();
    expect(sanitized.accessible, 'conteúdo do EPUB deve estar renderizado').toBe(true);
    expect(sanitized.csp).toContain("default-src 'none'");
    expect(sanitized.scripts).toBe(0);
    expect(sanitized.active).toBe(0);
    expect(sanitized.onAttrs).toBe(false);
    expect(sanitized.suspicious).toEqual([]);
    expect(sanitized.remoteText).toBe(false);
    expect(sanitized.paragraphs).toBeGreaterThan(0);

    await page.getByRole('button', { name: 'Voltar à biblioteca' }).click();
    await expect(page.locator('[data-testid="epub-reader"]')).toHaveCount(0);

    // ---------------------------------------------------------------- EPUB válido: sumário, aparência e progresso
    await epubCard.locator('.book-card-open').click();
    await expect(page.locator('[data-testid="epub-percent"]')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-testid="epub-chapter"]')).toContainText('Capítulo 1', { timeout: 15_000 });
    await page.waitForTimeout(1200);
    const bgBefore = await page
      .locator('[data-testid="epub-reader"]')
      .evaluate((element) => getComputedStyle(element).getPropertyValue('--epub-bg').trim().toLowerCase());

    await page.locator('[data-testid="epub-appearance-button"]').click();
    await page.locator('[data-testid="epub-theme-escuro"]').click();
    for (let index = 0; index < 6; index += 1) {
      await page.getByRole('button', { name: 'Aumentar tamanho do texto' }).click();
      await page.waitForTimeout(60);
    }
    await expect(page.locator('.appearance-value')).toHaveText('130%');
    await page.getByRole('button', { name: 'Sem serifa' }).click();
    await expect(page.getByRole('button', { name: 'Sem serifa' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Fechar aparência' }).click();
    await expect(page.locator('.appearance-sheet')).toHaveCount(0);
    const bgAfter = await page
      .locator('[data-testid="epub-reader"]')
      .evaluate((element) => getComputedStyle(element).getPropertyValue('--epub-bg').trim().toLowerCase());
    expect(bgAfter).toBe('#151b19');
    expect(bgAfter).not.toBe(bgBefore);

    // A fonte e o tema escolhidos chegam ao documento dentro do iframe.
    const frameStyle = await page.evaluate(() => {
      const iframe = document.querySelector('[data-testid="epub-stage"] iframe') as HTMLIFrameElement | null;
      const doc = iframe?.contentDocument;
      const body = doc?.body;
      if (!doc || !body) return null;
      const style = getComputedStyle(body);
      return { fontSize: parseFloat(style.fontSize), background: style.backgroundColor, family: style.fontFamily };
    });
    if (frameStyle) {
      expect(frameStyle.fontSize).toBeGreaterThan(20);
      expect(frameStyle.family.toLowerCase()).not.toContain('lora');
    }

    await page.locator('[data-testid="epub-next"]').click();
    await expect(page.locator('[data-testid="epub-percent"]')).not.toHaveText('0%', { timeout: 15_000 });
    await page.waitForTimeout(700);
    const percentAfterNext = await page.locator('[data-testid="epub-percent"]').textContent();

    await page.locator('[data-testid="epub-toc-button"]').click();
    await expect(page.locator('[data-testid="toc-item"]')).toHaveCount(4);
    await expect(page.locator('[data-testid="toc-item"]').nth(1)).toContainText('Capítulo 2');
    await page.locator('[data-testid="toc-item"]').nth(1).click();
    await expect(page.locator('[data-testid="toc-item"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="epub-chapter"]')).toContainText('Capítulo 2', { timeout: 15_000 });
    await page.waitForTimeout(1000);
    const percentAtChapter2 = await page.locator('[data-testid="epub-percent"]').textContent();
    expect(percentAtChapter2).not.toBe(percentAfterNext);
    await page.getByRole('button', { name: 'Voltar à biblioteca' }).click();
    await expect(page.locator('[data-testid="epub-reader"]')).toHaveCount(0);
    await expect(epubCard.locator('.book-card-progress-label')).not.toContainText('Não iniciado');

    // ---------------------------------------------------------------- CBZ
    await cbzCard.locator('.book-card-open').click();
    await waitForImageLoaded(page.locator('[data-testid="comic-image"]'), 'primeira página do CBZ');
    await expect(page.locator('[data-testid="comic-page-label"]')).toHaveText(/Página 1 de 10/);
    await page.locator('[data-testid="comic-next"]').click();
    await expect(page.locator('[data-testid="comic-page-label"]')).toHaveText(/Página 2 de 10/);
    await page.getByRole('button', { name: 'Aumentar zoom' }).click();
    await expect(page.locator('.comic-reader .zoom-value')).toHaveText('125%');
    await page.locator('[data-testid="comic-mode-vertical"]').click();
    await expect(page.locator('[data-testid="comic-vertical-scroll"]')).toBeVisible();
    await waitForImageLoaded(page.locator('.comic-vertical-img').first(), 'imagem no modo vertical');
    await expect(page.locator('.comic-vertical-slot')).toHaveCount(10);
    await page.locator('.comic-reader .segmented-control').getByRole('button', { name: 'Página', exact: true }).click();
    await expect(page.locator('[data-testid="comic-horizontal-scroll"]')).toBeVisible();
    await waitForImageLoaded(page.locator('[data-testid="comic-image"]'), 'página no modo horizontal');
    await page.waitForTimeout(700);
    await page.getByRole('button', { name: 'Voltar à biblioteca' }).click();
    await expect(page.locator('[data-testid="comic-reader"]')).toHaveCount(0);

    // ---------------------------------------------------------------- CBR (WASM)
    await cbrCard.locator('.book-card-open').click();
    await waitForImageLoaded(page.locator('[data-testid="comic-image"]'), 'primeira página do CBR');
    await expect(page.locator('[data-testid="comic-page-label"]')).toHaveText(/Página 1 de 8/, { timeout: 15_000 });
    await page.locator('[data-testid="comic-next"]').click();
    await expect(page.locator('[data-testid="comic-page-label"]')).toHaveText(/Página 2 de 8/);
    await page.getByRole('button', { name: 'Voltar à biblioteca' }).click();
    await expect(page.locator('[data-testid="comic-reader"]')).toHaveCount(0);
    await expect(card(page, '[data-format="cbr"] .book-card-progress-label')).toContainText('25%');

    // ---------------------------------------------------------------- recarga: persistência e retomada
    await page.waitForTimeout(600);
    await page.reload();
    await expect(card(page, '')).toHaveCount(5);
    await expect(card(page, '[data-format="pdf"] .book-card-progress-label')).toContainText('25%');

    await card(page, '[data-format="pdf"]').locator('.book-card-open').click();
    await expect(pdfCanvas).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-testid="pdf-page-label"]')).toHaveText(/Página 2 de 8/);
    await expect(page.locator('.reader-notice')).toContainText('Retomado da página 2');
    await expect(page.locator('.pdf-reader .zoom-value')).toHaveText('125%');
    await page.getByRole('button', { name: 'Voltar à biblioteca' }).click();
    await expect(page.locator('[data-testid="pdf-reader"]')).toHaveCount(0);

    await card(page, '[data-format="epub"]').filter({ hasText: 'As Crônicas da Estante' }).locator('.book-card-open').click();
    await expect(page.locator('[data-testid="epub-chapter"]')).toContainText('Capítulo 2', { timeout: 25_000 });
    const resumedBg = await page
      .locator('[data-testid="epub-reader"]')
      .evaluate((element) => getComputedStyle(element).getPropertyValue('--epub-bg').trim().toLowerCase());
    expect(resumedBg).toBe('#151b19');
    await page.getByRole('button', { name: 'Voltar à biblioteca' }).click();
    await expect(page.locator('[data-testid="epub-reader"]')).toHaveCount(0);

    await card(page, '[data-format="cbz"]').locator('.book-card-open').click();
    await waitForImageLoaded(page.locator('[data-testid="comic-image"]'), 'CBZ após recarga');
    await expect(page.locator('[data-testid="comic-page-label"]')).toHaveText(/Página 2 de 10/);
    await expect(page.locator('.comic-reader .zoom-value')).toHaveText('125%');
    await expect(page.locator('.reader-notice')).toContainText('Retomado da página 2');
    await page.getByRole('button', { name: 'Voltar à biblioteca' }).click();
    await expect(page.locator('[data-testid="comic-reader"]')).toHaveCount(0);

    // ---------------------------------------------------------------- PWA offline
    await expect
      .poll(async () => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.active)), {
        timeout: 20_000,
      })
      .toBe(true);
    if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) {
      await page.reload();
      await expect(card(page, '')).toHaveCount(5);
    }
    await expect.poll(async () => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

    await context.setOffline(true);
    try {
      await page.reload();
      await expect(card(page, '')).toHaveCount(5, { timeout: 20_000 });
      await expect(page.locator('.offline-pill')).toBeVisible();
      await card(page, '[data-format="pdf"]').locator('.book-card-open').click();
      await expect(pdfCanvas).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('[data-testid="pdf-page-label"]')).toHaveText(/Página 2 de 8/);
      await page.getByRole('button', { name: 'Voltar à biblioteca' }).click();
      await expect(page.locator('[data-testid="pdf-reader"]')).toHaveCount(0);

      // O WASM do CBR também está no cache offline.
      await card(page, '[data-format="cbr"]').locator('.book-card-open').click();
      await waitForImageLoaded(page.locator('[data-testid="comic-image"]'), 'CBR offline');
      await expect(page.locator('[data-testid="comic-page-label"]')).toHaveText(/Página 2 de 8/);
      await page.getByRole('button', { name: 'Voltar à biblioteca' }).click();
      await expect(page.locator('[data-testid="comic-reader"]')).toHaveCount(0);
    } finally {
      await context.setOffline(false);
    }

    // ---------------------------------------------------------------- tela estreita (320 px)
    const originalViewport = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 700 });
    await expect
      .poll(async () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), {
        message: 'sem rolagem horizontal a 320 px',
      })
      .toBeLessThanOrEqual(1);
    if (originalViewport) await page.setViewportSize(originalViewport);

    // ---------------------------------------------------------------- rede e console
    expect(external, 'nenhuma requisição externa').toEqual([]);
    expect(errors, 'nenhum erro de console/página').toEqual([]);
  });

  test('exporta backups, apaga tudo, restaura (substituir/mesclar) e aplica progresso', async ({ page }) => {
    test.setTimeout(150_000);
    const project = test.info().project.name;

    await page.goto('/');
    await page.locator('[data-testid="file-input"]').setInputFiles([
      fixture('pdf/estante-guia.pdf'),
      fixture('epub/estante-cronicas.epub'),
    ]);
    await expect(page.getByRole('heading', { name: 'Livros adicionados à estante' })).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Concluir' }).click();
    await expect(card(page, '')).toHaveCount(2);

    // Lê até a página 2 do PDF (25%) para gerar progresso real.
    await card(page, '[data-format="pdf"]').locator('.book-card-open').click();
    await expect(page.locator('[data-testid="pdf-canvas"]')).toBeVisible({ timeout: 30_000 });
    await page.locator('[data-testid="pdf-next"]').click();
    await expect(page.locator('[data-testid="pdf-page-label"]')).toHaveText(/Página 2 de 8/);
    await page.getByRole('button', { name: 'Voltar à biblioteca' }).click();
    await expect(page.locator('[data-testid="pdf-reader"]')).toHaveCount(0);
    await expect(card(page, '[data-format="pdf"] .book-card-progress-label')).toContainText('25%');

    // EPUB também avança para ter posição salva.
    await card(page, '[data-format="epub"]').locator('.book-card-open').click();
    await expect(page.locator('[data-testid="epub-percent"]')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1800);
    await page.locator('[data-testid="epub-next"]').click();
    await expect(page.locator('[data-testid="epub-percent"]')).not.toHaveText('0%', { timeout: 15_000 });
    await page.waitForTimeout(900);
    await page.getByRole('button', { name: 'Voltar à biblioteca' }).click();
    await expect(page.locator('[data-testid="epub-reader"]')).toHaveCount(0);

    await page.locator('[data-testid="open-data"]').click();
    await expect(page.locator('[data-testid="export-full"]')).toBeVisible();
    await expect(page.locator('[data-testid="export-full"]')).toBeEnabled();

    // ---------------------------------------------------------------- backup completo (.zip)
    const [downloadFull] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('[data-testid="export-full"]').click(),
    ]);
    expect(downloadFull.suggestedFilename()).toMatch(/^estante-backup-\d{4}-\d{2}-\d{2}\.zip$/);
    const fullPath = path.resolve('test-results', `e2e-${project}-backup-completo.zip`);
    await downloadFull.saveAs(fullPath);
    const zip = await JSZip.loadAsync(await fs.readFile(fullPath));
    const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
    expect(manifest).toMatchObject({ app: 'estante', version: 1, kind: 'full' });
    expect(manifest.books).toHaveLength(2);
    const manifestPdf = manifest.books.find((book: { format: string }) => book.format === 'pdf');
    const manifestEpub = manifest.books.find((book: { format: string }) => book.format === 'epub');
    expect(manifestPdf).toMatchObject({ title: 'Estante: Guia de Leitura', author: 'Projeto Estante', hasCover: true });
    expect(manifestPdf.progress).toMatchObject({ currentPage: 2, totalPages: 8, percentage: 0.25 });
    expect(manifestEpub).toMatchObject({ title: 'As Crônicas da Estante', author: 'Clara Mendes', hasCover: true });
    expect(manifestEpub.progress.cfi).toBeTruthy();
    expect(zip.file(`files/${manifestPdf.id}.pdf`)).toBeTruthy();
    expect(zip.file(`files/${manifestEpub.id}.epub`)).toBeTruthy();
    expect(zip.file(`covers/${manifestPdf.id}.jpg`)).toBeTruthy();
    expect(zip.file(`covers/${manifestEpub.id}.jpg`)).toBeTruthy();
    expect((await zip.file(`files/${manifestPdf.id}.pdf`)!.async('uint8array')).length).toBe(7561);

    // ---------------------------------------------------------------- backup de progresso (.json)
    const [downloadProgress] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('[data-testid="export-progress"]').click(),
    ]);
    expect(downloadProgress.suggestedFilename()).toMatch(/^estante-progresso-\d{4}-\d{2}-\d{2}\.json$/);
    const progressPath = path.resolve('test-results', `e2e-${project}-backup-progresso.json`);
    await downloadProgress.saveAs(progressPath);
    const progressBackup = JSON.parse(await fs.readFile(progressPath, 'utf8'));
    expect(progressBackup).toMatchObject({ app: 'estante', version: 1, kind: 'progress' });
    expect(progressBackup.books).toHaveLength(2);
    expect(progressBackup.books.find((book: { format: string }) => book.format === 'pdf').progress).toMatchObject({
      currentPage: 2,
      percentage: 0.25,
    });

    // ---------------------------------------------------------------- backup inválido é recusado com mensagem
    // O botão de restaurar só habilita quando a exportação anterior terminou (inclusive no WebKit).
    await expect(page.locator('[data-testid="restore-button"]')).toBeEnabled();
    // Extensão aceita (.json), conteúdo inválido: recusado antes mesmo de abrir a confirmação.
    await page.locator('[data-testid="restore-input"]').setInputFiles({
      name: 'backup-invalido.json',
      mimeType: 'application/json',
      buffer: Buffer.from('isto não é um backup do Estante'),
    });
    await expect(page.locator('.toast-error').last()).toContainText('Selecione um backup', { timeout: 10_000 });
    await expect(page.locator('.restore-dialog')).toHaveCount(0);

    // ---------------------------------------------------------------- apagar tudo (com confirmação em duas etapas)
    await page.locator('[data-testid="clear-all"]').click();
    await expect(page.getByRole('heading', { name: 'Apagar todos os dados?' })).toBeVisible();
    await page.getByRole('button', { name: 'Manter meus livros' }).click();
    await expect(page.getByRole('heading', { name: 'Apagar todos os dados?' })).toHaveCount(0);
    await expect(card(page, '')).toHaveCount(2);

    await page.locator('[data-testid="clear-all"]').click();
    await page.locator('[data-testid="confirm-action"]').click();
    await expect(
      page.locator('.toast-text').filter({ hasText: 'Todos os livros, capas e progressos foram apagados' }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(card(page, '')).toHaveCount(0);
    await expect(page.locator('[data-testid="export-full"]')).toBeDisabled();

    // ---------------------------------------------------------------- restaurar backup completo (substituir)
    await expect(page.locator('[data-testid="restore-button"]')).toBeEnabled();
    await page.locator('[data-testid="restore-input"]').setInputFiles(fullPath);
    await expect(page.getByRole('heading', { name: 'Restaurar backup completo' })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.restore-dialog')).toContainText('2 livros');
    await page.locator('[data-testid="restore-replace"]').click();
    await expect(page.locator('.toast-text').filter({ hasText: /Restauração concluída: 2 livros restaurados/ })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.locator('.restore-dialog')).toHaveCount(0);
    await page.getByRole('button', { name: 'Fechar dados e configurações' }).click();
    await expect(card(page, '')).toHaveCount(2);
    await expect(card(page, '[data-format="pdf"]')).toContainText('Estante: Guia de Leitura');
    await expect(card(page, '[data-format="epub"]')).toContainText('As Crônicas da Estante');
    await expect(card(page, '[data-format="pdf"] .book-card-progress-label')).toContainText('25%');
    await waitForImageLoaded(card(page, '[data-format="pdf"] .book-card-cover img'), 'capa restaurada do PDF');

    // O PDF restaurado abre e retoma da página 2.
    await card(page, '[data-format="pdf"] .book-card-open').click();
    await expect(page.locator('[data-testid="pdf-canvas"]')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-testid="pdf-page-label"]')).toHaveText(/Página 2 de 8/);
    await page.locator('[data-testid="pdf-next"]').click();
    await page.locator('[data-testid="pdf-next"]').click();
    await expect(page.locator('[data-testid="pdf-page-label"]')).toHaveText(/Página 4 de 8/);
    await page.waitForTimeout(700);
    await page.getByRole('button', { name: 'Voltar à biblioteca' }).click();
    await expect(page.locator('[data-testid="pdf-reader"]')).toHaveCount(0);
    await expect(card(page, '[data-format="pdf"] .book-card-progress-label')).toContainText('50%');

    // ---------------------------------------------------------------- restaurar somente progresso (volta a 25%)
    await page.locator('[data-testid="open-data"]').click();
    await expect(page.locator('[data-testid="restore-button"]')).toBeEnabled();
    await page.locator('[data-testid="restore-input"]').setInputFiles(progressPath);
    await expect(page.getByRole('heading', { name: 'Aplicar backup de progresso' })).toBeVisible({ timeout: 15_000 });
    await page.locator('[data-testid="restore-progress"]').click();
    await expect(page.locator('.toast-text').filter({ hasText: /Restauração concluída: 2 progressos atualizados/ })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.locator('.restore-dialog')).toHaveCount(0);
    await page.getByRole('button', { name: 'Fechar dados e configurações' }).click();
    await expect(card(page, '[data-format="pdf"] .book-card-progress-label')).toContainText('25%');

    // ---------------------------------------------------------------- "Substituir" remove livros que não estão no backup
    await page.locator('[data-testid="file-input"]').setInputFiles([fixture('cbz/estante-quadrinhos.cbz')]);
    await expect(page.getByRole('heading', { name: 'Livro adicionado à estante' })).toBeVisible({ timeout: 45_000 });
    await page.getByRole('button', { name: 'Concluir' }).click();
    await expect(card(page, '')).toHaveCount(3);
    await expect(card(page, '[data-format="cbz"]')).toHaveCount(1);

    await page.locator('[data-testid="open-data"]').click();
    await expect(page.locator('[data-testid="restore-button"]')).toBeEnabled();
    await page.locator('[data-testid="restore-input"]').setInputFiles(fullPath);
    await expect(page.getByRole('heading', { name: 'Restaurar backup completo' })).toBeVisible({ timeout: 15_000 });
    await page.locator('[data-testid="restore-replace"]').click();
    await expect(page.locator('.toast-text').filter({ hasText: /Restauração concluída: 2 livros restaurados/ }).last()).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.locator('.restore-dialog')).toHaveCount(0);
    await page.getByRole('button', { name: 'Fechar dados e configurações' }).click();
    await expect(card(page, '')).toHaveCount(2);
    await expect(card(page, '[data-format="cbz"]')).toHaveCount(0);
  });

  test('PWA: manifesto, ícones, service worker e recursos offline', async ({ page, request }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/Estante/);

    const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(manifestHref).toBeTruthy();
    const manifestUrl = new URL(manifestHref!, page.url()).toString();
    const response = await request.get(manifestUrl);
    expect(response.ok()).toBe(true);
    const manifest = await response.json();
    expect(manifest).toMatchObject({
      name: 'Estante — Biblioteca Digital',
      short_name: 'Estante',
      display: 'standalone',
      start_url: './',
      scope: './',
      theme_color: '#1f5a4a',
      background_color: '#f4f1ea',
    });
    expect(manifest.icons.length).toBeGreaterThanOrEqual(3);
    for (const icon of manifest.icons as Array<{ src: string; sizes: string; purpose?: string }>) {
      const iconResponse = await request.get(new URL(icon.src, manifestUrl).toString());
      expect(iconResponse.ok(), `ícone ${icon.src}`).toBe(true);
      expect((await iconResponse.body()).length, `ícone ${icon.src}`).toBeGreaterThan(500);
    }
    expect((manifest.icons as Array<{ purpose?: string }>).some((icon) => icon.purpose === 'maskable')).toBe(true);

    await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute('content', 'yes');
    await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute('content', 'Estante');
    await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute('content', '#f4f1ea');
    const appleIcon = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href');
    expect(appleIcon).toMatch(/apple-touch-icon\.png$/);
    expect((await request.get(new URL(appleIcon!, page.url()).toString())).ok()).toBe(true);

    const swResponse = await request.get(new URL('sw.js', page.url()).toString());
    expect(swResponse.ok()).toBe(true);
    const swText = await swResponse.text();
    expect(swText).toContain('precacheAndRoute');
    expect(swText).toMatch(/unrar\.wasm/);
    expect(swText).not.toMatch(/https?:\/\/(?!127\.0\.0\.1|localhost)/);

    const wasmResponse = await request.get(new URL('unrar.wasm', page.url()).toString());
    expect(wasmResponse.ok()).toBe(true);
    expect((await wasmResponse.body()).length).toBeGreaterThan(100_000);

    await expect
      .poll(async () => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.active)), {
        timeout: 20_000,
      })
      .toBe(true);
  });
});
