import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const fixture = (relative: string) => path.resolve(process.cwd(), 'fixtures', relative);

function isExpectedConsoleNoise(text: string): boolean {
  return (
    /Permissions policy violation: unload is not allowed/i.test(text) ||
    /Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed/i.test(text) ||
    (/Content Security Policy/i.test(text) && /OEBPS\/text\/x|img-src/i.test(text))
  );
}

async function openEpub(page: Page) {
  await page.goto('/');
  await page.locator('[data-testid="file-input"]').setInputFiles(fixture('epub/estante-cronicas.epub'));
  await expect(page.getByRole('heading', { name: /Livros? adicionados? à estante/ })).toBeVisible({ timeout: 90_000 });
  await page.getByRole('button', { name: 'Concluir' }).click();
  await page.locator('[data-testid="book-card"] .book-card-open').click();
  await expect(page.locator('[data-testid="epub-chapter"]')).toContainText('Capítulo 1', { timeout: 30_000 });
}

/** Dispara um toque de dois dedos no documento do EPUB (sem zoom nativo da página). */
async function dispatchIframePinch(
  page: Page,
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  gap: number,
) {
  await page.evaluate(
    ({ eventType, distance }) => {
      const iframe = document.querySelector('[data-testid="epub-stage"] iframe') as HTMLIFrameElement | null;
      const doc = iframe?.contentDocument;
      const win = iframe?.contentWindow;
      const target = doc?.querySelector('p') ?? doc?.body;
      if (!doc || !win || !target) throw new Error('Documento do EPUB não encontrado');
      const EventCtor = (win as unknown as { Event: typeof Event }).Event;
      const fire = (kind: string, touches: unknown[], changed: unknown[]) => {
        const event = new EventCtor(kind, { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'touches', { value: touches });
        Object.defineProperty(event, 'changedTouches', { value: changed });
        target.dispatchEvent(event);
      };
      const centerX = win.innerWidth / 2;
      const centerY = win.innerHeight / 2;
      const point = (clientX: number) => ({
        clientX,
        clientY: centerY,
        pageX: clientX,
        pageY: centerY,
        target,
      });
      const a = point(centerX - distance / 2);
      const b = point(centerX + distance / 2);
      if (eventType === 'touchstart') fire('touchstart', [a, b], [a, b]);
      else if (eventType === 'touchmove') fire('touchmove', [a, b], [a, b]);
      else if (eventType === 'touchend') fire('touchend', [], [a, b]);
      else fire('touchcancel', [], [a, b]);
    },
    { eventType: type, distance: gap },
  );
}

async function iframeFontSize(page: Page): Promise<number> {
  return page.evaluate(() => {
    const iframe = document.querySelector('[data-testid="epub-stage"] iframe') as HTMLIFrameElement | null;
    const doc = iframe?.contentDocument;
    if (!doc?.body) throw new Error('Documento do EPUB não encontrado');
    return parseFloat(getComputedStyle(doc.body).fontSize);
  });
}

test.describe('Estante — pinça ao vivo no EPUB', () => {
  test('reflui o texto durante o gesto, confirma ao soltar e restaura estilo original ao voltar', async ({ page }) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error' && !isExpectedConsoleNoise(message.text())) errors.push(message.text());
    });
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));

    await openEpub(page);
    const baseline = await iframeFontSize(page);

    // Pinça para aumentar: o texto já reflui antes de soltar os dedos.
    await dispatchIframePinch(page, 'touchstart', 80);
    await dispatchIframePinch(page, 'touchmove', 120); // 1,5x → 150%
    await expect.poll(() => iframeFontSize(page)).toBeGreaterThan(baseline);
    const firstStep = await iframeFontSize(page);

    // Continuar a pinça sem soltar reflui novamente, de forma contínua.
    await dispatchIframePinch(page, 'touchmove', 130); // 1,625x → 165%
    await expect.poll(() => iframeFontSize(page)).toBeGreaterThan(firstStep);

    // Somente ao soltar o tamanho final é confirmado nas preferências.
    await dispatchIframePinch(page, 'touchend', 130);
    await page.locator('[data-testid="epub-appearance-button"]').click();
    const sheet = page.locator('.appearance-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('.appearance-value')).toHaveText('165%');

    // Restaurar o estilo original: a pinça faz prévia ao vivo, mas voltar ao
    // tamanho inicial restaura o estilo original sem gravar alterações.
    await sheet.getByRole('button', { name: 'Restaurar estilo original do livro' }).click();
    await expect(sheet).toContainText('Estilo original do livro preservado');
    await page.getByRole('button', { name: 'Fechar aparência' }).click();
    await page.waitForTimeout(260);
    const originalStyleFontSize = await iframeFontSize(page);
    expect(originalStyleFontSize).not.toBeCloseTo(firstStep, 0);

    await dispatchIframePinch(page, 'touchstart', 80);
    await dispatchIframePinch(page, 'touchmove', 120);
    await expect.poll(() => iframeFontSize(page)).not.toBeCloseTo(originalStyleFontSize, 1);
    await dispatchIframePinch(page, 'touchmove', 80);
    await expect.poll(() => iframeFontSize(page)).not.toBeCloseTo(originalStyleFontSize, 1);
    await dispatchIframePinch(page, 'touchend', 80);
    await expect.poll(() => iframeFontSize(page)).toBeCloseTo(originalStyleFontSize, 1);

    await page.locator('[data-testid="epub-appearance-button"]').click();
    await expect(sheet).toContainText('Estilo original do livro preservado');
    await expect(sheet.locator('.appearance-value')).toHaveText('165%');

    // Cancelamento (touchcancel) também descarta a prévia sem gravar.
    await page.getByRole('button', { name: 'Fechar aparência' }).click();
    await page.waitForTimeout(260);
    await dispatchIframePinch(page, 'touchstart', 80);
    await dispatchIframePinch(page, 'touchmove', 130);
    await expect.poll(() => iframeFontSize(page)).not.toBeCloseTo(originalStyleFontSize, 1);
    await dispatchIframePinch(page, 'touchcancel', 130);
    await expect.poll(() => iframeFontSize(page)).toBeCloseTo(originalStyleFontSize, 1);
    await page.locator('[data-testid="epub-appearance-button"]').click();
    await expect(sheet).toContainText('Estilo original do livro preservado');
    await expect(sheet.locator('.appearance-value')).toHaveText('165%');

    expect(errors, 'nenhum erro de console/página').toEqual([]);
  });
});
