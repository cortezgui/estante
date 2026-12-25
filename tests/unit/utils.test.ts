import { describe, expect, it } from 'vitest';
import { clamp, formatBytes, formatFromExtension, formatPercent, naturalCompare, normalizeSearch, safeFileName, stripExtension, titleFromFileName } from '../../src/lib/utils';

describe('utilitários', () => {
  it('formata bytes em pt-BR', () => {
    expect(formatBytes(0)).toBe('0 KB');
    expect(formatBytes(-5)).toBe('0 KB');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1024)).toBe('1 KB');
    expect(formatBytes(1536)).toBe('1,5 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5 MB');
    expect(formatBytes(2.5 * 1024 ** 3)).toBe('2,5 GB');
  });

  it('limita e formata porcentagens', () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
    expect(formatPercent(0.256)).toBe('26%');
    expect(formatPercent(1.7)).toBe('100%');
    expect(formatPercent(-0.2)).toBe('0%');
  });

  it('identifica extensões suportadas sem diferenciar maiúsculas', () => {
    expect(formatFromExtension('LIVRO.PDF')).toBe('pdf');
    expect(formatFromExtension('historia.Epub')).toBe('epub');
    expect(formatFromExtension('edicao.cbz')).toBe('cbz');
    expect(formatFromExtension('edicao.CBR')).toBe('cbr');
    expect(formatFromExtension('nota.txt')).toBeNull();
    expect(formatFromExtension('sem_extensao')).toBeNull();
  });

  it('deriva títulos legíveis do nome do arquivo', () => {
    expect(titleFromFileName('O_Pequeno_Principe.pdf')).toBe('O Pequeno Principe');
    expect(titleFromFileName('C:\\livros\\Dom Casmurro.epub')).toBe('Dom Casmurro');
    expect(titleFromFileName('  ')).toBe('Livro sem título');
  });

  it('remove extensão e normaliza nomes de arquivo', () => {
    expect(stripExtension('pasta/livro.pdf')).toBe('livro');
    expect(stripExtension('pasta\\livro.epub')).toBe('livro');
    expect(stripExtension('sem_ponto')).toBe('sem_ponto');
    expect(safeFileName('a/b:c*d?"e"<f>|g')).toBe('a-b-c-d--e--f--g');
    expect(safeFileName('   ')).toBe('estante');
  });

  it('ordena naturalmente páginas 2 antes de 10', () => {
    const sorted = ['pagina-10.jpg', 'pagina-2.jpg', 'pagina-1.jpg'].sort(naturalCompare);
    expect(sorted).toEqual(['pagina-1.jpg', 'pagina-2.jpg', 'pagina-10.jpg']);
  });

  it('normaliza a busca sem acentos e sem caixa', () => {
    expect(normalizeSearch('  As Crônicas da Estante ')).toBe('as cronicas da estante');
    expect(normalizeSearch('CORAÇÃO')).toBe('coracao');
  });
});
