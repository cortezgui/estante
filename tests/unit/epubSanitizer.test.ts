import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  inspectEpub,
  normalizeZipPath,
  sanitizeCss,
  sanitizeEpubBuffer,
  sanitizeEpubMarkup,
} from '../../src/features/import/epub';
import { fixtureBuffer } from './fixtures';

const findEntryIndex = (zip: JSZip, name: string) => Object.keys(zip.files).indexOf(name);

describe('higienização de marcação EPUB', () => {
  it('remove scripts, iframes, objetos, formulários e manipuladores de evento', () => {
    const dirty = `
      <html><head><title>T</title>
        <script>alert(1)</script>
        <script src="https://evil.example/x.js"></script>
        <link rel="stylesheet" href="https://evil.example/a.css" />
        <link rel="stylesheet" href="../styles/ok.css" />
      </head><body>
        <p onclick="alert(1)" onmouseover='x()'>Texto <b>legível</b></p>
        <img src="../img/foto.png" onerror="alert(2)" alt="foto" />
        <img src="https://evil.example/t.png" alt="remota" />
        <iframe src="https://evil.example/f"></iframe>
        <iframe srcdoc="<script>alert(3)</script>"></iframe>
        <object data="x.swf"></object>
        <embed src="x.swf" />
        <form action="https://evil.example/post"><input name="x" /></form>
        <base href="https://evil.example/" />
      </body></html>`;

    const clean = sanitizeEpubMarkup(dirty, 'html');

    expect(clean).not.toMatch(/<script/i);
    expect(clean).not.toMatch(/<iframe/i);
    expect(clean).not.toMatch(/<object/i);
    expect(clean).not.toMatch(/<embed/i);
    expect(clean).not.toMatch(/<form/i);
    expect(clean).not.toMatch(/<input/i);
    expect(clean).not.toMatch(/<base/i);
    expect(clean).not.toMatch(/\son[a-z]+\s*=/i);
    expect(clean).not.toMatch(/srcdoc/i);
    expect(clean).not.toMatch(/https?:\/\//i);
    // Conteúdo legítimo e recursos locais continuam intactos.
    expect(clean).toContain('<p>Texto <b>legível</b></p>');
    expect(clean).toContain('src="../img/foto.png"');
    expect(clean).toContain('href="../styles/ok.css"');
    expect(clean).toContain('alt="remota"');
  });

  it('neutraliza URLs perigosas, inclusive com entidades e espaços', () => {
    const dirty = `
      <html><head></head><body>
        <a id="a" href="javascript:alert(1)">a</a>
        <a id="b" href="JaVaScRiPt:alert(1)">b</a>
        <a id="c" href="java&#115;cript&#58;alert(1)">c</a>
        <a id="d" href="&#106;avascript&colon;alert(1)">d</a>
        <a id="e" href="  javascript:alert(1)">e</a>
        <a id="f" href="vbscript:msgbox(1)">f</a>
        <a id="g" href="data:text/html,<script>alert(1)</script>">g</a>
        <a id="h" href="//evil.example/x">h</a>
        <a id="i" href="https://evil.example/x">i</a>
        <a id="j" href="cap2.xhtml#nota">j</a>
        <img src="data:image/png;base64,AAAA" alt="ok" />
        <img srcset="https://evil.example/a.png 2x" src="../img/a.png" alt="com variantes" />
        <a id="k" href="mailto:autor@example.com">k</a>
      </body></html>`;

    const clean = sanitizeEpubMarkup(dirty, 'html');

    expect(clean).not.toMatch(/javascript:/i);
    expect(clean).not.toMatch(/vbscript:/i);
    expect(clean).not.toMatch(/data:text\/html/i);
    expect(clean).not.toMatch(/evil\.example/);
    expect(clean).not.toMatch(/srcset/i);
    expect(clean).toContain('href="cap2.xhtml#nota"');
    expect(clean).toContain('src="data:image/png;base64,AAAA"');
    expect(clean).toContain('href="mailto:autor@example.com"');
    expect(clean).toContain('id="a"');
    expect(clean).toContain('>a</a>');
  });

  it('injeta a política de segurança no <head> e remove metadados perigosos', () => {
    const dirty = `<html><head>
      <meta http-equiv="refresh" content="0;url=https://evil.example/" />
      <meta http-equiv="Content-Security-Policy" content="script-src *" />
      <title>Capítulo</title></head><body><p>Oi</p></body></html>`;
    const clean = sanitizeEpubMarkup(dirty, 'html');
    const head = clean.slice(clean.indexOf('<head'), clean.indexOf('</head>'));
    expect(head.match(/Content-Security-Policy/g)).toHaveLength(1);
    expect(head).toContain("default-src 'none'");
    expect(head).toContain("script-src 'none'");
    expect(head).toContain("connect-src 'none'");
    expect(head).toContain("img-src data: blob:");
    expect(head).not.toMatch(/refresh/i);
    expect(head).not.toContain('script-src *');
  });

  it('cria <head> com a política quando o documento não tem cabeçalho', () => {
    const clean = sanitizeEpubMarkup('<html><body><p>Só corpo</p></body></html>', 'html');
    expect(clean).toMatch(/<html[^>]*><head><meta http-equiv="Content-Security-Policy"/);
    expect(clean).toContain('<p>Só corpo</p>');
  });

  it('não injeta política em documentos XML auxiliares (OPF, NCX)', () => {
    const clean = sanitizeEpubMarkup('<package><metadata><dc:title>Livro</dc:title></metadata></package>', 'xml');
    expect(clean).not.toContain('Content-Security-Policy');
    expect(clean).toContain('<dc:title>Livro</dc:title>');
  });

  it('higieniza CSS inline e blocos <style>', () => {
    const dirty = `<html><head><style>@import "https://evil.example/a.css"; p { color: red; background: url(https://evil.example/b.png); }</style></head>
      <body><div style="background-image: url('https://evil.example/c.png'); color: blue">x</div></body></html>`;
    const clean = sanitizeEpubMarkup(dirty, 'html');
    expect(clean).not.toContain('@import');
    expect(clean).not.toContain('evil.example');
    expect(clean).toContain('color: red');
    expect(clean).toContain('color: blue');
    expect(clean).toContain('background-image: none');
  });

  it('trata manifestações de HTML malformado sem deixar tags ativas para trás', () => {
    const dirty = `<html><head></head><body>
      <scr<script>ipt>alert(1)</script>
      <img src=x onerror=alert(1)>
      <a href = "javascript:alert(1)">x</a>
      <svg onload=alert(1)><circle /></svg>
      <body onload="alert(1)">
    </body></html>`;
    const clean = sanitizeEpubMarkup(dirty, 'html');
    expect(clean).not.toMatch(/<script/i);
    expect(clean).not.toMatch(/\son[a-z]+\s*=/i);
    expect(clean).not.toMatch(/javascript:/i);
  });
});

describe('higienização de CSS', () => {
  it('remove @import, expressões, javascript: e url() remoto', () => {
    const css = `
      @import url("https://evil.example/a.css");
      @import 'https://evil.example/b.css';
      @import "https://evil.example/c.css";
      div { width: expression(alert(1)); background: url(https://evil.example/x.png); }
      p { background: url('//evil.example/y.png'); color: #333; }
      span { background: url("../img/local.png"); behavior: url(x.htc); -moz-binding: url(x.xml); }
      a { color: green; }`;
    const clean = sanitizeCss(css);
    expect(clean).not.toMatch(/@import/i);
    expect(clean).not.toMatch(/https?:|evil\.example/i);
    expect(clean).not.toMatch(/expression\s*\(/i);
    expect(clean).not.toMatch(/javascript:/i);
    expect(clean).not.toMatch(/behavior\s*:/i);
    expect(clean).not.toMatch(/-moz-binding/i);
    expect(clean).toContain('color: #333');
    expect(clean).toContain('url("../img/local.png")');
    expect(clean).toContain('color: green');
  });
});

describe('normalização de caminhos do ZIP', () => {
  it('resolve ., .. e barras invertidas sem permitir escapar da raiz', () => {
    expect(normalizeZipPath('OEBPS/../META-INF/container.xml')).toBe('META-INF/container.xml');
    expect(normalizeZipPath('../../etc/passwd')).toBe('etc/passwd');
    expect(normalizeZipPath('/OEBPS\\text\\cap1.xhtml')).toBe('OEBPS/text/cap1.xhtml');
    expect(normalizeZipPath('./a/./b/../c.png')).toBe('a/c.png');
  });
});

describe('sanitizeEpubBuffer e inspeção do EPUB inseguro', () => {
  it('recria o pacote sem conteúdo ativo e mantém o mimetype como primeira entrada', async () => {
    const input = fixtureBuffer('epub/unsafe.epub');
    const sanitized = await sanitizeEpubBuffer(input);
    const zip = await JSZip.loadAsync(sanitized);

    const names = Object.keys(zip.files).filter((name) => !zip.files[name].dir);
    expect(names[0]).toBe('mimetype');
    expect(await zip.file('mimetype')!.async('string')).toBe('application/epub+zip');

    const cap1 = await zip.file('OEBPS/text/cap1.xhtml')!.async('string');
    expect(cap1).toContain("Content-Security-Policy");
    expect(cap1).toContain("default-src 'none'");
    expect(cap1).not.toMatch(/<script/i);
    expect(cap1).not.toMatch(/<iframe/i);
    expect(cap1).not.toMatch(/<object/i);
    expect(cap1).not.toMatch(/<embed/i);
    expect(cap1).not.toMatch(/<form/i);
    expect(cap1).not.toMatch(/\son[a-z]+\s*=/i);
    expect(cap1).not.toMatch(/javascript:/i);
    // As únicas URLs restantes podem ser namespaces XML (xmlns), que não carregam nada.
    const leftoverUrls = cap1.match(/https?:\/\/[^\s"'<>]+/gi) ?? [];
    expect(leftoverUrls.every((url) => url.startsWith('http://www.w3.org/'))).toBe(true);
    expect(cap1).not.toMatch(/example\.com/i);
    expect(cap1).not.toMatch(/@import/i);
    expect(cap1).not.toMatch(/http-equiv="refresh"/i);
    // O texto do capítulo continua legível.
    expect(cap1).toContain('Este é o capítulo seguro');
    expect(cap1).toContain('Parágrafo final do capítulo seguro');
    expect(cap1).toContain('href="../styles/leitura.css"');

    const avancado = await zip.file('OEBPS/styles/avancado.css')!.async('string');
    expect(avancado).not.toMatch(/@import/i);
    expect(avancado).not.toMatch(/https?:/i);
    expect(avancado).not.toMatch(/behavior\s*:/i);
    expect(avancado).toContain('color: #2b2620');

    const leitura = await zip.file('OEBPS/styles/leitura.css')!.async('string');
    expect(leitura).toContain('font-family: Georgia');

    // Imagens binárias permanecem idênticas.
    const [originalZip, originalCover, cleanCover] = await Promise.all([
      JSZip.loadAsync(input),
      JSZip.loadAsync(input).then((z) => z.file('OEBPS/images/capa.jpg')!.async('uint8array')),
      zip.file('OEBPS/images/capa.jpg')!.async('uint8array'),
    ]);
    expect(Array.from(cleanCover)).toEqual(Array.from(originalCover));
    expect(originalZip.file('OEBPS/images/ilustracao.png')).toBeTruthy();
    expect(zip.file('OEBPS/images/ilustracao.png')).toBeTruthy();
  });

  it('inspeciona metadados, capa e contagem de capítulos do EPUB inseguro', async () => {
    const result = await inspectEpub('unsafe.epub', fixtureBuffer('epub/unsafe.epub'), () => undefined);
    expect(result.format).toBe('epub');
    expect(result.title).toBe('EPUB com Conteúdo Ativo');
    expect(result.author).toBe('Teste de Segurança');
    expect(result.metadata).toMatchObject({
      chapterCount: 2,
      language: 'pt-BR',
      publisher: 'Editora Estante',
    });
    // A miniatura depende de <canvas>/Image (indisponíveis no jsdom); a geração
    // real da capa é verificada nos testes E2E em navegador.
    expect(result.cover === null || result.cover instanceof Blob).toBe(true);
    expect(result.size).toBe(result.storedData.byteLength);

    const stored = await JSZip.loadAsync(result.storedData);
    const raw = await stored.file('OEBPS/text/cap1.xhtml')!.async('string');
    expect(raw).not.toMatch(/<script/i);
  });

  it('inspeciona o EPUB normal com título, autor, 4 capítulos e capa', async () => {
    const result = await inspectEpub('estante-cronicas.epub', fixtureBuffer('epub/estante-cronicas.epub'), () => undefined);
    expect(result.title).toBe('As Crônicas da Estante');
    expect(result.author).toBe('Clara Mendes');
    expect(result.metadata.chapterCount).toBe(4);
    expect(result.cover === null || result.cover instanceof Blob).toBe(true);

    const zip = await JSZip.loadAsync(result.storedData);
    const first = findEntryIndex(zip, 'mimetype');
    expect(first).toBe(0);
  });
});
