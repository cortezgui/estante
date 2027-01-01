import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';

const fixture = (relative: string) => path.resolve(process.cwd(), 'fixtures', relative);
const card = (page: Page, selector: string) => page.locator(`[data-testid="book-card"]${selector}`);

test.describe('Estante — backup estendido', () => {
  test('exporta e restaura marcadores, destaques, notas, coleções, estatísticas e configurações', async ({ page }) => {
    test.setTimeout(180_000);
    const project = test.info().project.name;
    const errors: string[] = [];
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const text = message.text();
      if (
        /Permissions policy violation: unload is not allowed/i.test(text) ||
        /Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed/i.test(text) ||
        (/Content Security Policy/i.test(text) && /OEBPS\/text\/x|img-src/i.test(text))
      ) {
        return;
      }
      errors.push(`${text} (${message.location().url || 'sem url'})`);
    });
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));

    await page.goto('/');
    await page.locator('[data-testid="file-input"]').setInputFiles([fixture('epub/estante-cronicas.epub')]);
    await expect(page.getByRole('heading', { name: 'Livro adicionado à estante' })).toBeVisible({
      timeout: 60_000,
    });
    await page.getByRole('button', { name: 'Concluir' }).click();
    await expect(card(page, '')).toHaveCount(1);

    await card(page, '[data-format="epub"]').locator('.book-card-open').click();
    await expect(page.locator('[data-testid="epub-chapter"]')).toContainText('Capítulo 1', { timeout: 30_000 });

    // Configuração por livro + padrão global.
    await page.locator('[data-testid="epub-appearance-button"]').click();
    const sheet = page.locator('.appearance-sheet');
    await page.locator('[data-testid="epub-theme-escuro"]').click();
    await sheet.getByRole('button', { name: 'Salvar como padrão global', exact: true }).click();
    await page.getByRole('button', { name: 'Fechar aparência' }).click();

    // Marcador.
    await page.locator('[data-testid="epub-notes-button"]').click();
    await page.locator('[data-testid="bookmark-label-input"]').fill('Antes do backup');
    await page.locator('[data-testid="add-bookmark"]').click();
    await expect(page.locator('.notes-item', { hasText: 'Antes do backup' })).toBeVisible();
    await page.getByRole('button', { name: 'Fechar marcadores e notas' }).click();

    // Destaque e anotação vinculada.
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
    await page.locator('[data-testid="epub-highlight-save"]').click();
    await expect(page.getByRole('heading', { name: 'Marcadores e notas' })).toBeVisible({ timeout: 10_000 });
    await page.getByLabel('Nova anotação').fill('Nota de backup');
    await page.getByRole('button', { name: 'Adicionar nota', exact: true }).click();
    await expect(page.locator('.annotation-item')).toContainText('Nota de backup');
    await page.getByRole('button', { name: 'Fechar marcadores e notas' }).click();

    // Sessão de leitura com pelo menos 1 segundo.
    await page.waitForTimeout(1400);
    await page.getByRole('button', { name: 'Voltar à biblioteca' }).click();
    await expect(page.locator('[data-testid="epub-reader"]')).toHaveCount(0);

    // Favorito e coleção com o livro.
    await card(page, '[data-format="epub"]').locator('[data-testid="favorite-toggle"]').click();
    await expect(card(page, '[data-format="epub"]').locator('[data-testid="favorite-toggle"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.locator('[data-testid="new-collection-button"]').click();
    await page.locator('[data-testid="collection-name-input"]').fill('Para backup');
    await page.getByRole('button', { name: 'Criar', exact: true }).click();
    await expect(page.locator('.collection-chip', { hasText: 'Para backup' })).toBeVisible();
    await card(page, '[data-format="epub"]').locator('.book-menu-btn').click();
    const detailsDialog = page.getByRole('dialog');
    await expect(detailsDialog.getByRole('heading', { name: 'As Crônicas da Estante', exact: true })).toBeVisible();
    const collectionCheck = page.locator('.details-collection-item', { hasText: 'Para backup' });
    await collectionCheck.click();
    await expect(collectionCheck.locator('input')).toBeChecked();
    await page.getByRole('button', { name: 'Fechar detalhes' }).click();
    await expect(detailsDialog).toHaveCount(0);

    // Exporta backup completo e confere o manifesto estendido.
    await page.locator('[data-testid="open-data"]').click();
    await expect(page.locator('[data-testid="export-full"]')).toBeEnabled();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('[data-testid="export-full"]').click(),
    ]);
    const backupPath = path.resolve('test-results', `e2e-${project}-backup-avancado.zip`);
    await download.saveAs(backupPath);
    const zip = await JSZip.loadAsync(await fs.readFile(backupPath));
    const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
    expect(manifest).toMatchObject({ app: 'estante', version: 1, kind: 'full' });
    expect(manifest.books).toHaveLength(1);
    const book = manifest.books[0];
    expect(book.preferences.epub.theme).toBe('escuro');
    expect(manifest.bookmarks).toHaveLength(1);
    expect(manifest.bookmarks[0]).toMatchObject({ bookId: book.id, label: 'Antes do backup' });
    expect(manifest.highlights).toHaveLength(1);
    expect(manifest.highlights[0]).toMatchObject({ bookId: book.id });
    expect(typeof manifest.highlights[0].cfi).toBe('string');
    expect(manifest.annotations).toHaveLength(1);
    expect(manifest.annotations[0]).toMatchObject({
      bookId: book.id,
      highlightId: manifest.highlights[0].id,
      text: 'Nota de backup',
    });
    expect(manifest.collections).toHaveLength(1);
    expect(manifest.collections[0]).toMatchObject({ name: 'Para backup', bookIds: [book.id] });
    expect(manifest.sessions.length).toBeGreaterThanOrEqual(1);
    expect(manifest.sessions[0].bookId).toBe(book.id);
    expect(manifest.sessions[0].durationMs).toBeGreaterThan(0);
    expect(manifest.settings.epub.theme).toBe('escuro');

    // Apaga tudo e restaura do backup.
    await page.locator('[data-testid="clear-all"]').click();
    await page.locator('[data-testid="confirm-action"]').click();
    await expect(card(page, '')).toHaveCount(0);
    await expect(page.locator('[data-testid="restore-button"]')).toBeEnabled();
    await page.locator('[data-testid="restore-input"]').setInputFiles(backupPath);
    await expect(page.getByRole('heading', { name: 'Restaurar backup completo' })).toBeVisible({ timeout: 15_000 });
    await page.locator('[data-testid="restore-replace"]').click();
    await expect(
      page.locator('.toast-text').filter({ hasText: /Restauração concluída: 1 livro restaurado/ }),
    ).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Fechar dados e configurações' }).click();

    await expect(card(page, '')).toHaveCount(1);
    await expect(card(page, '[data-format="epub"]').locator('[data-testid="favorite-toggle"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.locator('.collection-chip', { hasText: 'Para backup' })).toBeVisible();
    await card(page, '[data-format="epub"]').locator('.book-menu-btn').click();
    await expect(page.locator('.details-collection-item', { hasText: 'Para backup' }).locator('input')).toBeChecked();
    await expect
      .poll(async () => Number(await page.locator('[data-testid="details-session-count"]').textContent()))
      .toBeGreaterThanOrEqual(1);
    await expect(page.locator('[data-testid="details-total-time"]')).not.toHaveText('0 s');
    await page.getByRole('button', { name: 'Fechar detalhes' }).click();

    const globalTheme = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('estante-db');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const tx = db.transaction('settings', 'readonly');
        const request = tx.objectStore('settings').get('global');
        const value = await new Promise<{ epub?: { theme?: string } } | undefined>((resolve, reject) => {
          request.onsuccess = () => resolve(request.result as { epub?: { theme?: string } } | undefined);
          request.onerror = () => reject(request.error);
        });
        return value?.epub?.theme ?? null;
      } finally {
        db.close();
      }
    });
    expect(globalTheme).toBe('escuro');

    // Reabre o EPUB e confere tema, marcador, destaque e anotação restaurados.
    await card(page, '[data-format="epub"]').locator('.book-card-open').click();
    await expect(page.locator('[data-testid="epub-chapter"]')).toContainText('Capítulo 1', { timeout: 30_000 });
    await expect
      .poll(async () =>
        page
          .locator('[data-testid="epub-reader"]')
          .evaluate((element) => getComputedStyle(element).getPropertyValue('--epub-bg').trim().toLowerCase()),
      )
      .toBe('#151b19');
    await page.locator('[data-testid="epub-notes-button"]').click();
    await expect(page.locator('.notes-item', { hasText: 'Antes do backup' })).toBeVisible();
    await page.locator('[data-testid="notes-tab-highlights"]').click();
    await expect(page.locator('.notes-sheet .highlight-item')).toHaveCount(1);
    await page.locator('[data-testid="notes-tab-notes"]').click();
    await expect(page.locator('.annotation-item')).toContainText('Nota de backup');
    await page.getByRole('button', { name: 'Fechar marcadores e notas' }).click();

    expect(errors, 'nenhum erro de console/página').toEqual([]);
  });
});
