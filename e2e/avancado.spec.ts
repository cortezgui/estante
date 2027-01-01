import { expect, test, type Locator, type Page } from '@playwright/test';
import path from 'node:path';

const fixture = (relative: string) => path.resolve(process.cwd(), 'fixtures', relative);
const card = (page: Page, selector: string) => page.locator(`[data-testid="book-card"]${selector}`);

function isExpectedConsoleNoise(text: string): boolean {
  return (
    /Permissions policy violation: unload is not allowed/i.test(text) ||
    /Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed/i.test(text) ||
    (/Content Security Policy/i.test(text) && /OEBPS\/text\/x|img-src/i.test(text))
  );
}

async function setInputValue(locator: Locator, value: string | number) {
  await locator.evaluate((element, next) => {
    const input = element as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, String(next));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

async function setSlider(page: Page, name: string, value: number) {
  await setInputValue(page.locator('.appearance-sheet').getByRole('slider', { name }), value);
}

async function touchTap(page: Page, selector: string, x: number, y: number) {
  await page.evaluate(
    ({ targetSelector, clientX, clientY }) => {
      const el = document.querySelector(targetSelector);
      if (!el) throw new Error(`Elemento não encontrado: ${targetSelector}`);
      const fire = (type: string, touches: unknown[], changed: unknown[]) => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'touches', { value: touches });
        Object.defineProperty(event, 'changedTouches', { value: changed });
        el.dispatchEvent(event);
      };
      const point = { clientX, clientY, pageX: clientX, pageY: clientY, target: el };
      fire('touchstart', [point], [point]);
      fire('touchend', [], [point]);
    },
    { targetSelector: selector, clientX: x, clientY: y },
  );
}

async function doubleTap(page: Page, selector: string, x: number, y: number) {
  await touchTap(page, selector, x, y);
  await page.waitForTimeout(70);
  await touchTap(page, selector, x, y);
}

async function pinch(page: Page, selector: string, x: number, y: number, startGap: number, endGap: number) {
  await page.evaluate(
    ({ targetSelector, centerX, centerY, start, end }) => {
      const el = document.querySelector(targetSelector);
      if (!el) throw new Error(`Elemento não encontrado: ${targetSelector}`);
      const fire = (type: string, touches: unknown[], changed: unknown[]) => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'touches', { value: touches });
        Object.defineProperty(event, 'changedTouches', { value: changed });
        el.dispatchEvent(event);
      };
      const point = (clientX: number) => ({ clientX, clientY: centerY, pageX: clientX, pageY: centerY, target: el });
      const a1 = point(centerX - start / 2);
      const b1 = point(centerX + start / 2);
      fire('touchstart', [a1, b1], [a1, b1]);
      const a2 = point(centerX - end / 2);
      const b2 = point(centerX + end / 2);
      fire('touchmove', [a2, b2], [a2, b2]);
      fire('touchend', [], [a2, b2]);
    },
    { targetSelector: selector, centerX: x, centerY: y, start: startGap, end: endGap },
  );
}

async function dragTouch(page: Page, selector: string, fromX: number, toX: number, y: number) {
  await page.evaluate(
    ({ targetSelector, x1, x2, clientY }) => {
      const el = document.querySelector(targetSelector);
      if (!el) throw new Error(`Elemento não encontrado: ${targetSelector}`);
      const fire = (type: string, touches: unknown[], changed: unknown[]) => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'touches', { value: touches });
        Object.defineProperty(event, 'changedTouches', { value: changed });
        el.dispatchEvent(event);
      };
      const a = { clientX: x1, clientY, pageX: x1, pageY: clientY, target: el };
      const b = { clientX: x2, clientY, pageX: x2, pageY: clientY, target: el };
      fire('touchstart', [a], [a]);
      fire('touchmove', [b], [b]);
      fire('touchend', [], [b]);
    },
    { targetSelector: selector, x1: fromX, x2: toX, clientY: y },
  );
}

async function appointmentBox(page: Page, selector: string) {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`Sem caixa para ${selector}`);
  return box;
}

test.describe('Estante — recursos avançados de leitura', () => {
  test('personalização, destaques, marcadores, notas, estatísticas, gestos, favoritos, coleções e persistência', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    const external: string[] = [];
    const base = new URL('/', 'http://127.0.0.1:4173').origin;
    page.on('console', (message) => {
      if (message.type() === 'error' && !isExpectedConsoleNoise(message.text())) errors.push(message.text());
    });
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('request', (request) => {
      const url = request.url();
      if (!url.startsWith(base) && !url.startsWith('blob:') && !url.startsWith('data:')) external.push(url);
    });

    await page.goto('/');
    await page.locator('[data-testid="file-input"]').setInputFiles([
      fixture('pdf/estante-guia.pdf'),
      fixture('epub/estante-cronicas.epub'),
      fixture('cbz/estante-quadrinhos.cbz'),
    ]);
    await expect(page.getByRole('heading', { name: 'Livros adicionados à estante' })).toBeVisible({ timeout: 90_000 });
    await page.getByRole('button', { name: 'Concluir' }).click();
    await expect(card(page, '')).toHaveCount(3);

    // ================================================================ EPUB
    await card(page, '[data-format="epub"]').locator('.book-card-open').click();
    await expect(page.locator('[data-testid="epub-chapter"]')).toContainText('Capítulo 1', { timeout: 30_000 });
    await page.locator('[data-testid="epub-appearance-button"]').click();
    const sheet = page.locator('.appearance-sheet');
    await expect(sheet).toBeVisible();

    // Tema personalizado, tipografia, espaçamentos e brilho em tempo real.
    await page.locator('[data-testid="epub-theme-personalizado"]').click();
    await setInputValue(sheet.getByLabel('Cor de fundo personalizada'), '#102030');
    await setInputValue(sheet.getByLabel('Cor do texto personalizada'), '#f1e9d8');
    await setInputValue(sheet.getByLabel('Cor dos links personalizada'), '#7ad1b8');
    await expect
      .poll(async () =>
        page
          .locator('[data-testid="epub-reader"]')
          .evaluate((element) => getComputedStyle(element).getPropertyValue('--epub-bg').trim().toLowerCase()),
      )
      .toBe('#102030');

    await sheet.getByRole('button', { name: 'Georgia', exact: true }).click();
    await expect(sheet.getByRole('button', { name: 'Georgia', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await sheet.getByRole('button', { name: 'Negrito', exact: true }).click();
    await expect(sheet.getByRole('button', { name: 'Negrito', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await sheet.getByRole('button', { name: 'Justificado', exact: true }).click();
    await expect(sheet.getByRole('button', { name: 'Justificado', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await sheet.getByRole('button', { name: 'Confortável', exact: true }).click();
    await expect(sheet.getByRole('button', { name: 'Confortável', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await setSlider(page, 'Espaçamento entre letras', 0.05);
    await setSlider(page, 'Recuo da primeira linha', 1.2);
    await setSlider(page, 'Espaçamento entre parágrafos', 0.5);
    await expect(sheet).toContainText('0.05 em');
    await expect(sheet).toContainText('1.2 em');
    await expect(sheet).toContainText('0.5 em');
    await setInputValue(page.locator('[data-testid="epub-brightness"]'), 0.6);
    await expect(sheet).toContainText('60%');
    await expect
      .poll(async () =>
        page.locator('.reader-brightness-layer').evaluate((element) => Number(getComputedStyle(element).opacity)),
      )
      .toBeCloseTo(0.4, 2);
    const toggleReduce = sheet.locator('.setting-toggle', { hasText: 'Reduzir elementos visuais' });
    await toggleReduce.click();
    await expect(toggleReduce.locator('input')).toBeChecked();

    // Restaurar estilo original e voltar a aplicar tipografia.
    await sheet.getByRole('button', { name: 'Restaurar estilo original do livro' }).click();
    await expect(sheet).toContainText('Estilo original do livro preservado');
    await sheet.getByRole('button', { name: 'Monoespaçada', exact: true }).click();
    await expect(sheet.getByRole('button', { name: 'Monoespaçada', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(sheet).not.toContainText('Estilo original do livro preservado');

    // Duas páginas não são forçadas em tela de iPhone.
    await sheet.getByRole('tab', { name: 'Layout' }).click();
    await expect(sheet.getByRole('button', { name: 'Duas páginas', exact: true })).toBeDisabled();
    await sheet.getByRole('tab', { name: 'Gestos' }).click();
    await expect(sheet.locator('.setting-toggle', { hasText: 'Ativar gestos de leitura' })).toBeVisible();
    const motionToggle = sheet.locator('.setting-toggle', { hasText: 'Animações e transições' });
    await motionToggle.click();
    await expect(motionToggle.locator('input')).not.toBeChecked();
    await expect
      .poll(async () => page.evaluate(() => document.documentElement.classList.contains('reduce-motion')))
      .toBe(true);
    await motionToggle.click();
    await expect(motionToggle.locator('input')).toBeChecked();
    await expect
      .poll(async () => page.evaluate(() => document.documentElement.classList.contains('reduce-motion')))
      .toBe(false);
    await page.getByRole('button', { name: 'Fechar aparência' }).click();
    await expect(sheet).toHaveCount(0);

    await expect
      .poll(async () =>
        page.evaluate(() => {
          const iframe = document.querySelector('[data-testid="epub-stage"] iframe') as HTMLIFrameElement | null;
          const doc = iframe?.contentDocument;
          const body = doc?.body;
          const paragraph = doc?.querySelector('p') as HTMLElement | null;
          if (!doc || !body || !paragraph) return null;
          const bodyStyle = getComputedStyle(body);
          const pStyle = getComputedStyle(paragraph);
          return {
            background: bodyStyle.backgroundColor,
            family: pStyle.fontFamily.toLowerCase(),
            weight: pStyle.fontWeight,
            align: pStyle.textAlign,
            lineHeight: parseFloat(pStyle.lineHeight),
            letterSpacing: parseFloat(bodyStyle.letterSpacing),
            indent: parseFloat(pStyle.textIndent),
            paragraphSpacing: parseFloat(pStyle.marginBottom),
          };
        }),
      )
      .toMatchObject({
        background: 'rgb(16, 32, 48)',
        weight: '700',
        align: 'justify',
      });
    const epubStyle = await page.evaluate(() => {
      const iframe = document.querySelector('[data-testid="epub-stage"] iframe') as HTMLIFrameElement | null;
      const doc = iframe?.contentDocument;
      const body = doc?.body;
      const paragraph = doc?.querySelector('p') as HTMLElement | null;
      const bodyStyle = body ? getComputedStyle(body) : null;
      const pStyle = paragraph ? getComputedStyle(paragraph) : null;
      return {
        family: pStyle?.fontFamily.toLowerCase() ?? '',
        letterSpacing: bodyStyle ? parseFloat(bodyStyle.letterSpacing) : 0,
        indent: pStyle ? parseFloat(pStyle.textIndent) : 0,
        lineHeight: pStyle ? parseFloat(pStyle.lineHeight) : 0,
        paragraphSpacing: pStyle ? parseFloat(pStyle.marginBottom) : 0,
      };
    });
    expect(epubStyle.family).toContain('mono');
    expect(epubStyle.letterSpacing).toBeGreaterThan(0);
    expect(epubStyle.indent).toBeGreaterThan(0);
    expect(epubStyle.lineHeight).toBeGreaterThan(25);
    expect(epubStyle.paragraphSpacing).toBeGreaterThan(0);

    // Seleção de texto no iframe → destaque salvo → anotação vinculada.
    await page.evaluate(() => {
      const iframe = document.querySelector('[data-testid="epub-stage"] iframe') as HTMLIFrameElement | null;
      const doc = iframe?.contentDocument;
      const paragraph = doc?.querySelector('p');
      if (!doc || !paragraph) throw new Error('Parágrafo do EPUB não encontrado');
      const range = doc.createRange();
      range.selectNodeContents(paragraph);
      const selection = doc.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      doc.dispatchEvent(new Event('selectionchange', { bubbles: true }));
    });
    await expect(page.locator('[data-testid="epub-selection-toolbar"]')).toBeVisible({ timeout: 5_000 });
    await page.getByRole('button', { name: 'Cor Azul', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Cor Azul', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.locator('[data-testid="epub-highlight-save"]').click();
    await expect(page.getByRole('heading', { name: 'Marcadores e notas' })).toBeVisible({ timeout: 10_000 });
    await page.getByLabel('Nova anotação').fill('Minha anotação no EPUB');
    await page.getByRole('button', { name: 'Adicionar nota', exact: true }).click();
    await expect(page.locator('.annotation-item')).toContainText('Minha anotação no EPUB');
    await page.getByRole('button', { name: 'Fechar marcadores e notas' }).click();
    await expect(page.getByRole('heading', { name: 'Marcadores e notas' })).toHaveCount(0);

    // Marcadores: criar, listar, excluir com confirmação.
    await page.locator('[data-testid="epub-notes-button"]').click();
    await page.locator('[data-testid="bookmark-label-input"]').fill('Trecho inicial');
    await page.locator('.notes-sheet textarea').first().fill('Guardar para revisão');
    await page.locator('[data-testid="add-bookmark"]').click();
    await expect(page.locator('.notes-item', { hasText: 'Trecho inicial' })).toContainText('Guardar para revisão');
    await page.locator('[data-testid="bookmark-label-input"]').fill('Temporário');
    await page.locator('[data-testid="add-bookmark"]').click();
    await expect(page.locator('.notes-item', { hasText: 'Temporário' })).toHaveCount(1);
    await page.getByRole('button', { name: 'Excluir marcador Temporário', exact: true }).click();
    await page.locator('.notes-sheet').getByRole('button', { name: 'Confirmar exclusão', exact: true }).click();
    await expect(page.locator('.notes-item', { hasText: 'Temporário' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Fechar marcadores e notas' }).click();

    // Sumário → Capítulo 2; histórico guarda a posição anterior e o marcador volta ao capítulo 1.
    await page.locator('[data-testid="epub-toc-button"]').click();
    await expect(page.locator('[data-testid="toc-item"]')).toHaveCount(4);
    await page.locator('[data-testid="toc-item"]').nth(1).click();
    await expect(page.locator('[data-testid="epub-chapter"]')).toContainText('Capítulo 2', { timeout: 15_000 });
    await page.locator('[data-testid="epub-notes-button"]').click();
    await page.locator('[data-testid="notes-tab-history"]').click();
    await expect(page.locator('.history-item').first()).toBeVisible();
    await expect(page.locator('.history-item').first()).toContainText(/Capítulo/);
    await page.locator('[data-testid="notes-tab-bookmarks"]').click();
    await page
      .locator('.notes-item', { hasText: 'Trecho inicial' })
      .getByRole('button', { name: 'Ir para o marcador', exact: true })
      .click();
    await expect(page.getByRole('heading', { name: 'Marcadores e notas' })).toHaveCount(0);
    await expect(page.locator('[data-testid="epub-chapter"]')).toContainText('Capítulo 1', { timeout: 15_000 });

    // Estatísticas da sessão atual e histórico.
    await page.locator('[data-testid="epub-notes-button"]').click();
    await page.locator('[data-testid="notes-tab-stats"]').click();
    await expect(page.locator('[data-testid="stat-current-session"]')).not.toHaveText('0 s');
    await expect(page.locator('.notes-sheet')).toContainText('Tempo total de leitura');
    await expect(page.locator('.notes-sheet')).toContainText('Tempo restante estimado');
    await expect(page.locator('.notes-sheet')).toContainText('Histórico de sessões');
    await page.getByRole('button', { name: 'Fechar marcadores e notas' }).click();

    await page.waitForTimeout(1200);
    await page.getByRole('button', { name: 'Voltar à biblioteca' }).click();
    await expect(page.locator('[data-testid="epub-reader"]')).toHaveCount(0);
    await expect(card(page, '[data-format="epub"] .book-card-progress-label')).not.toContainText('Não iniciado');

    // ================================================================ Biblioteca: favoritos, coleções e estatísticas
    await card(page, '[data-format="epub"]').locator('[data-testid="favorite-toggle"]').click();
    await expect(card(page, '[data-format="epub"]').locator('[data-testid="favorite-toggle"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const statusChips = page.locator('.status-chips');
    await statusChips.getByRole('button', { name: /Favoritos/ }).click();
    await expect(card(page, '')).toHaveCount(1);
    await expect(card(page, '[data-format="epub"]')).toHaveCount(1);
    await statusChips.getByRole('button', { name: 'Todos', exact: true }).click();
    await expect(card(page, '')).toHaveCount(3);

    await page.locator('[data-testid="new-collection-button"]').click();
    await page.locator('[data-testid="collection-name-input"]').fill('Clássicos');
    await page.getByRole('button', { name: 'Criar', exact: true }).click();
    await expect(page.locator('.collection-chip', { hasText: 'Clássicos' })).toBeVisible();

    await card(page, '[data-format="epub"]').locator('.book-menu-btn').click();
    const detailsDialog = page.getByRole('dialog');
    await expect(detailsDialog.getByRole('heading', { name: 'As Crônicas da Estante', exact: true })).toBeVisible();
    await expect(page.locator('[data-testid="details-total-time"]')).not.toHaveText('0 s');
    const sessionCount = Number(await page.locator('[data-testid="details-session-count"]').textContent());
    expect(sessionCount).toBeGreaterThanOrEqual(1);
    const collectionCheck = page.locator('.details-collection-item', { hasText: 'Clássicos' });
    await collectionCheck.click();
    await expect(collectionCheck.locator('input')).toBeChecked();
    await page.getByRole('button', { name: 'Fechar detalhes' }).click();
    await expect(detailsDialog).toHaveCount(0);

    const collectionChip = page.locator('.collection-chip', { hasText: 'Clássicos' });
    await collectionChip.click();
    await expect(card(page, '')).toHaveCount(1);
    await expect(card(page, '[data-format="epub"]')).toHaveCount(1);
    await collectionChip.click();
    await expect(card(page, '')).toHaveCount(3);

    // ================================================================ PDF: gestos, zoom, modos, destaque e anotação
    await card(page, '[data-format="pdf"]').locator('.book-card-open').click();
    await expect(page.locator('[data-testid="pdf-canvas"]')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-testid="pdf-page-label"]')).toHaveText(/Página 1 de 8/);
    const pdfScroll = page.locator('[data-testid="pdf-scroll"]');
    const pdfBox = await appointmentBox(page, '[data-testid="pdf-scroll"]');
    const pdfMidX = pdfBox.x + pdfBox.width / 2;
    const pdfMidY = pdfBox.y + pdfBox.height / 2;

    // Toque lateral: direita avança, esquerda volta.
    await touchTap(page, '[data-testid="pdf-scroll"]', pdfBox.x + pdfBox.width - 24, pdfMidY);
    await expect(page.locator('[data-testid="pdf-page-label"]')).toHaveText(/Página 2 de 8/, { timeout: 5_000 });
    await page.waitForTimeout(380);
    await touchTap(page, '[data-testid="pdf-scroll"]', pdfBox.x + 24, pdfMidY);
    await expect(page.locator('[data-testid="pdf-page-label"]')).toHaveText(/Página 1 de 8/, { timeout: 5_000 });
    await page.waitForTimeout(380);

    // Toque central oculta controles; botão traz de volta.
    await touchTap(page, '[data-testid="pdf-scroll"]', pdfMidX, pdfMidY);
    await expect(page.locator('[data-testid="pdf-reader"] .reader-topbar')).toHaveCount(0, { timeout: 4_000 });
    await expect(page.getByRole('button', { name: 'Mostrar controles' })).toBeVisible();
    await page.getByRole('button', { name: 'Mostrar controles' }).click();
    await expect(page.locator('[data-testid="pdf-reader"] .reader-topbar')).toBeVisible();

    // Toque duplo alterna 100% ↔ 200%.
    await doubleTap(page, '[data-testid="pdf-scroll"]', pdfMidX, pdfMidY);
    await expect(page.locator('.pdf-reader .zoom-value')).toHaveText('200%');
    await page.waitForTimeout(360);
    await doubleTap(page, '[data-testid="pdf-scroll"]', pdfMidX, pdfMidY);
    await expect(page.locator('.pdf-reader .zoom-value')).toHaveText('100%');
    await page.waitForTimeout(360);

    // Pinça ajusta o zoom e arrastar move a página ampliada sem trocar de página.
    await pinch(page, '[data-testid="pdf-scroll"]', pdfMidX, pdfMidY, 80, 120);
    await expect(page.locator('.pdf-reader .zoom-value')).toHaveText('150%');
    await expect(page.locator('[data-testid="pdf-page-label"]')).toHaveText(/Página 1 de 8/);
    await expect
      .poll(async () => pdfScroll.evaluate((element) => element.scrollWidth > element.clientWidth + 1))
      .toBe(true);
    await dragTouch(page, '[data-testid="pdf-scroll"]', pdfBox.x + 300, pdfBox.x + 170, pdfMidY);
    await expect.poll(async () => pdfScroll.evaluate((element) => element.scrollLeft)).toBeGreaterThan(20);
    await expect(page.locator('[data-testid="pdf-page-label"]')).toHaveText(/Página 1 de 8/);

    // Ajustes do PDF: duas páginas indisponível no iPhone, modo texto experimental.
    await page.locator('[data-testid="pdf-settings-button"]').click();
    await expect(sheet).toBeVisible();
    await sheet.getByRole('tab', { name: 'Layout' }).click();
    await expect(sheet.getByRole('button', { name: 'Duas páginas', exact: true })).toBeDisabled();
    await sheet.getByRole('tab', { name: 'Página e zoom' }).click();
    const textModeToggle = sheet.locator('.setting-toggle', { hasText: 'Modo texto (experimental)' });
    await textModeToggle.click();
    await expect(textModeToggle.locator('input')).toBeChecked();
    await page.getByRole('button', { name: 'Fechar aparência' }).click();
    await expect(page.locator('.pdf-text-warning')).toBeVisible();
    await expect(page.locator('.pdf-text-content p').first()).toBeVisible();

    await page.evaluate(() => {
      const paragraph = document.querySelector('.pdf-text-content p');
      if (!paragraph) throw new Error('Texto do PDF não encontrado');
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    });
    await expect(page.locator('.pdf-reader .selection-toolbar')).toBeVisible();
    await page.locator('.pdf-reader .selection-toolbar').getByRole('button', { name: 'Cor Verde', exact: true }).click();
    await page.locator('.pdf-reader .selection-toolbar').getByRole('button', { name: 'Destacar seleção' }).click();
    await expect(page.getByRole('heading', { name: 'Marcadores e notas' })).toBeVisible({ timeout: 10_000 });
    await page.locator('[data-testid="notes-tab-highlights"]').click();
    await expect(page.locator('.notes-sheet .highlight-item')).toHaveCount(1);
    await page.locator('[data-testid="notes-tab-notes"]').click();
    await page.getByLabel('Nova anotação').fill('Nota no PDF');
    await page.getByRole('button', { name: 'Adicionar nota', exact: true }).click();
    await expect(page.locator('.annotation-item')).toContainText('Nota no PDF');
    await page.getByRole('button', { name: 'Fechar marcadores e notas' }).click();

    // Desliga modo texto e ativa rolagem vertical persistente.
    await page.locator('[data-testid="pdf-settings-button"]').click();
    await sheet.locator('.setting-toggle', { hasText: 'Modo texto (experimental)' }).click();
    await expect(
      sheet.locator('.setting-toggle', { hasText: 'Modo texto (experimental)' }).locator('input'),
    ).not.toBeChecked();
    await sheet.getByRole('tab', { name: 'Layout' }).click();
    await sheet.getByRole('group', { name: 'Layout do PDF' }).getByRole('button', { name: 'Rolagem vertical' }).click();
    await expect(
      sheet.getByRole('group', { name: 'Layout do PDF' }).getByRole('button', { name: 'Rolagem vertical' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Fechar aparência' }).click();
    await expect(page.locator('.pdf-vertical-stage')).toBeVisible();
    await expect(page.locator('.pdf-vertical-stage .pdf-canvas-wrap')).toHaveCount(8);
    await page.waitForTimeout(400);
    // As páginas verticais são renderizadas sob demanda e ganham altura real ao entrar na tela;
    // rola novamente até o fim até a altura estabilizar para que a página detectada seja a final.
    await expect
      .poll(
        async () => {
          await page.evaluate(() => {
            const scroll = document.querySelector('[data-testid="pdf-scroll"]');
            if (scroll) scroll.scrollTop = scroll.scrollHeight;
          });
          await page.waitForTimeout(200);
          return (await page.locator('[data-testid="pdf-page-label"]').textContent())?.trim() ?? '';
        },
        { timeout: 10_000 },
      )
      .toMatch(/^Página [6-8] de 8$/);
    const pdfVerticalPage = (await page.locator('[data-testid="pdf-page-label"]').textContent())?.trim() ?? '';
    expect(pdfVerticalPage).toMatch(/^Página [6-8] de 8$/);
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: 'Voltar à biblioteca' }).click();
    await expect(page.locator('[data-testid="pdf-reader"]')).toHaveCount(0);

    // ================================================================ Quadrinhos: marcadores e ajustes
    await card(page, '[data-format="cbz"]').locator('.book-card-open').click();
    await expect(page.locator('[data-testid="comic-page-label"]')).toHaveText(/Página 1 de 10/, { timeout: 30_000 });
    await page.locator('[data-testid="comic-notes-button"]').click();
    await expect(page.locator('[data-testid="notes-tab-highlights"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="notes-tab-notes"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="notes-tab-bookmarks"]')).toBeVisible();
    await page.locator('[data-testid="bookmark-label-input"]').fill('Primeira página');
    await page.locator('[data-testid="add-bookmark"]').click();
    await expect(page.locator('.notes-item', { hasText: 'Primeira página' })).toBeVisible();
    await page.getByRole('button', { name: 'Fechar marcadores e notas' }).click();

    await page.locator('[data-testid="comic-settings-button"]').click();
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Duas páginas', exact: true })).toBeDisabled();
    await sheet
      .getByRole('group', { name: 'Ajuste da página' })
      .getByRole('button', { name: 'Altura', exact: true })
      .click();
    await page.getByRole('button', { name: 'Fechar aparência' }).click();
    await page.locator('[data-testid="comic-settings-button"]').click();
    await expect(
      sheet.getByRole('group', { name: 'Ajuste da página' }).getByRole('button', { name: 'Altura', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Fechar aparência' }).click();
    await page.waitForTimeout(700);
    await page.getByRole('button', { name: 'Voltar à biblioteca' }).click();
    await expect(page.locator('[data-testid="comic-reader"]')).toHaveCount(0);

    // ================================================================ Recarga: persistência completa
    await page.waitForTimeout(800);
    await page.reload();
    await expect(card(page, '')).toHaveCount(3);
    await expect(card(page, '[data-format="epub"]').locator('[data-testid="favorite-toggle"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.locator('.collection-chip', { hasText: 'Clássicos' })).toBeVisible();

    await card(page, '[data-format="epub"]').locator('.book-card-open').click();
    await expect(page.locator('[data-testid="epub-chapter"]')).toContainText('Capítulo 1', { timeout: 30_000 });
    await expect
      .poll(async () =>
        page
          .locator('[data-testid="epub-reader"]')
          .evaluate((element) => getComputedStyle(element).getPropertyValue('--epub-bg').trim().toLowerCase()),
      )
      .toBe('#102030');
    await page.locator('[data-testid="epub-notes-button"]').click();
    await page.locator('[data-testid="notes-tab-highlights"]').click();
    await expect(page.locator('.notes-sheet .highlight-item')).toHaveCount(1);
    await page.locator('[data-testid="notes-tab-notes"]').click();
    await expect(page.locator('.annotation-item')).toContainText('Minha anotação no EPUB');
    await page.locator('[data-testid="notes-tab-bookmarks"]').click();
    await expect(page.locator('.notes-item', { hasText: 'Trecho inicial' })).toContainText('Guardar para revisão');
    await page.getByRole('button', { name: 'Fechar marcadores e notas' }).click();
    const epubStyleAfterReload = await page.evaluate(() => {
      const iframe = document.querySelector('[data-testid="epub-stage"] iframe') as HTMLIFrameElement | null;
      const doc = iframe?.contentDocument;
      const body = doc?.body;
      const paragraph = doc?.querySelector('p') as HTMLElement | null;
      return {
        background: body ? getComputedStyle(body).backgroundColor : '',
        family: paragraph ? getComputedStyle(paragraph).fontFamily.toLowerCase() : '',
        weight: paragraph ? getComputedStyle(paragraph).fontWeight : '',
      };
    });
    expect(epubStyleAfterReload.background).toBe('rgb(16, 32, 48)');
    expect(epubStyleAfterReload.family).toContain('mono');
    expect(epubStyleAfterReload.weight).toBe('700');
    await page.getByRole('button', { name: 'Voltar à biblioteca' }).click();
    await expect(page.locator('[data-testid="epub-reader"]')).toHaveCount(0);

    // Ciclo de vida da coleção após recarregar: renomear e excluir.
    await page.locator('.collection-chip', { hasText: 'Clássicos' }).click();
    await page.getByRole('button', { name: 'Renomear', exact: true }).click();
    await page.getByLabel('Novo nome da coleção').fill('Favoritos do ano');
    await page.getByRole('button', { name: 'Salvar', exact: true }).click();
    await expect(page.locator('.collection-chip', { hasText: 'Favoritos do ano' })).toBeVisible();
    await page.getByRole('button', { name: 'Excluir coleção', exact: true }).click();
    await page.locator('.collection-confirm').getByRole('button', { name: 'Excluir coleção', exact: true }).click();
    await expect(page.locator('.collection-chip', { hasText: 'Favoritos do ano' })).toHaveCount(0);
    await expect(card(page, '')).toHaveCount(3);

    // PDF após recarregar mantém layout vertical e zoom.
    await card(page, '[data-format="pdf"]').locator('.book-card-open').click();
    await expect(page.locator('.pdf-vertical-stage')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.pdf-reader .zoom-value')).toHaveText('150%');
    await expect(page.locator('[data-testid="pdf-page-label"]')).toHaveText(pdfVerticalPage);
    await page.getByRole('button', { name: 'Marcadores e notas', exact: true }).click();
    await page.locator('[data-testid="notes-tab-highlights"]').click();
    await expect(page.locator('.notes-sheet .highlight-item')).toHaveCount(1);
    await page.locator('[data-testid="notes-tab-notes"]').click();
    await expect(page.locator('.annotation-item')).toContainText('Nota no PDF');
    await page.getByRole('button', { name: 'Fechar marcadores e notas' }).click();
    await page.getByRole('button', { name: 'Voltar à biblioteca' }).click();
    await expect(page.locator('[data-testid="pdf-reader"]')).toHaveCount(0);

    // Quadrinhos após recarregar mantêm ajuste e marcador.
    await card(page, '[data-format="cbz"]').locator('.book-card-open').click();
    await expect(page.locator('[data-testid="comic-page-label"]')).toHaveText(/Página 1 de 10/, { timeout: 30_000 });
    await page.locator('[data-testid="comic-settings-button"]').click();
    await expect(
      sheet.getByRole('group', { name: 'Ajuste da página' }).getByRole('button', { name: 'Altura', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Fechar aparência' }).click();
    await page.locator('[data-testid="comic-notes-button"]').click();
    await expect(page.locator('.notes-item', { hasText: 'Primeira página' })).toBeVisible();
    await page.getByRole('button', { name: 'Fechar marcadores e notas' }).click();
    await page.getByRole('button', { name: 'Voltar à biblioteca' }).click();
    await expect(page.locator('[data-testid="comic-reader"]')).toHaveCount(0);

    // Sem rolagem horizontal a 320 px.
    const originalViewport = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 700 });
    await expect
      .poll(async () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
      .toBeLessThanOrEqual(1);
    if (originalViewport) await page.setViewportSize(originalViewport);

    expect(external, 'nenhuma requisição externa').toEqual([]);
    expect(errors, 'nenhum erro de console/página').toEqual([]);
  });
});
