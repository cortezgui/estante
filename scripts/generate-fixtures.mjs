#!/usr/bin/env node
/**
 * Gera os arquivos de teste reais usados pelos testes unitários e E2E.
 *
 * Todos os fixtures são arquivos de verdade, criados com bibliotecas de
 * verdade (pdf-lib, sharp, JSZip e o RAR oficial da RARLAB):
 *   - PDF de 8 páginas com metadados e capa renderizada pelo PDF.js;
 *   - EPUB 3 com capa, ilustração, sumário e 4 capítulos;
 *   - EPUB "malicioso" com script, iframe, eventos e URLs remotas;
 *   - CBZ com 10 páginas e ComicInfo.xml;
 *   - CBR (RAR5) com 8 páginas, criado pelo Rar.exe oficial;
 *   - arquivos inválidos/corrompidos/protegidos por senha.
 *
 * Uso: npm run fixtures
 * Para regenerar o CBR é necessário o Rar.exe (RARLAB). Informe o caminho em
 * RAR_EXE ou tenha `rar` no PATH. Os demais fixtures não dependem dele.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { createExtractorFromData } from 'node-unrar-js';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const FIXTURES = path.join(ROOT, 'fixtures');

const RAR_CANDIDATES = [
  process.env.RAR_EXE,
  'C:\\Users\\guigui\\AppData\\Local\\Temp\\opencode\\rar-tools\\extracted\\Rar.exe',
  'rar',
].filter(Boolean);

function findRar() {
  for (const candidate of RAR_CANDIDATES) {
    if (candidate === 'rar') {
      try {
        execFileSync('rar', ['-?'], { stdio: 'ignore' });
        return 'rar';
      } catch {
        continue;
      }
    }
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function wrapTitle(title, maxChars) {
  const words = title.split(' ');
  const lines = [];
  let current = '';
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length > maxChars && current) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 4);
}

async function writeFixture(relativePath, data) {
  const target = path.join(FIXTURES, relativePath);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, data);
  return target;
}

/* -------------------------------------------------------------------------- */
/* Imagens                                                                     */
/* -------------------------------------------------------------------------- */

async function svgToJpeg(svg, width, height, quality = 78) {
  return sharp(Buffer.from(svg)).resize(width, height).jpeg({ quality, mozjpeg: true }).toBuffer();
}

const PALETTES = [
  ['#1f5a4a', '#0f2f28', '#f3b562'],
  ['#7b3f2e', '#3f1d14', '#f2d09b'],
  ['#274472', '#101f3a', '#f0b67f'],
  ['#5b3a72', '#251633', '#f4c27a'],
  ['#356859', '#17352c', '#ffd166'],
  ['#8a4b2a', '#3c1e10', '#f5d7a1'],
];

async function makeComicPage(number, total, title, size = { width: 900, height: 1350 }) {
  const [primary, dark, accent] = PALETTES[(number - 1) % PALETTES.length];
  const { width, height } = size;
  const panels = [
    { x: 60, y: 250, w: 780, h: 420 },
    { x: 60, y: 700, w: 370, h: 360 },
    { x: 470, y: 700, w: 370, h: 360 },
    { x: 60, y: 1090, w: 780, h: 190 },
  ];
  const panelSvg = panels
    .map((panel, index) => {
      const inner = index === 0
        ? `<circle cx="${panel.x + 220}" cy="${panel.y + 210}" r="130" fill="${accent}" opacity="0.9"/>
           <path d="M ${panel.x + 20} ${panel.y + panel.h - 20} L ${panel.x + 240} ${panel.y + 200} L ${panel.x + 420} ${panel.y + panel.h - 20} Z" fill="${dark}" opacity="0.75"/>
           <path d="M ${panel.x + 300} ${panel.y + panel.h - 20} L ${panel.x + 560} ${panel.y + 130} L ${panel.x + 760} ${panel.y + panel.h - 20} Z" fill="${primary}"/>`
        : index === 1
          ? `<rect x="${panel.x + 70}" y="${panel.y + 80}" width="230" height="200" rx="18" fill="${accent}" opacity="0.85"/>
             <circle cx="${panel.x + 185}" cy="${panel.y + 180}" r="54" fill="${dark}"/>`
          : index === 2
            ? `<polygon points="${panel.x + 185},${panel.y + 50} ${panel.x + 320},${panel.y + 300} ${panel.x + 50},${panel.y + 300}" fill="${accent}" opacity="0.85"/>
               <circle cx="${panel.x + 185}" cy="${panel.y + 170}" r="40" fill="${dark}"/>`
            : `<rect x="${panel.x + 30}" y="${panel.y + 40}" width="${panel.w - 60}" height="26" rx="13" fill="${accent}" opacity="0.8"/>
               <rect x="${panel.x + 30}" y="${panel.y + 90}" width="${panel.w - 220}" height="22" rx="11" fill="${accent}" opacity="0.55"/>
               <rect x="${panel.x + 30}" y="${panel.y + 132}" width="${panel.w - 120}" height="22" rx="11" fill="${accent}" opacity="0.4"/>`;
      return `<g>
        <rect x="${panel.x}" y="${panel.y}" width="${panel.w}" height="${panel.h}" rx="20" fill="#fffdf8" stroke="#161616" stroke-width="8"/>
        ${inner}
      </g>`;
    })
    .join('\n');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${primary}"/>
        <stop offset="1" stop-color="${dark}"/>
      </linearGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#bg)"/>
    <rect x="0" y="0" width="${width}" height="190" fill="${dark}" opacity="0.55"/>
    <text x="60" y="95" font-family="Georgia, 'Times New Roman', serif" font-size="62" font-weight="700" fill="#fff8ec">${escapeXml(title)}</text>
    <text x="60" y="150" font-family="Arial, Helvetica, sans-serif" font-size="34" font-weight="700" fill="${accent}" letter-spacing="4">PÁGINA ${number} DE ${total}</text>
    ${panelSvg}
    <circle cx="${width - 110}" cy="105" r="52" fill="${accent}"/>
    <text x="${width - 110}" y="128" text-anchor="middle" font-family="Georgia, serif" font-size="62" font-weight="700" fill="${dark}">${number}</text>
  </svg>`;
  return svgToJpeg(svg, width, height);
}

async function makeCoverImage(title, author, { width = 800, height = 1200 } = {}) {
  const lines = wrapTitle(title, 14);
  const titleSvg = lines
    .map(
      (line, index) =>
        `<text x="70" y="${330 + index * 92}" font-family="Georgia, 'Times New Roman', serif" font-size="82" font-weight="700" fill="#fff8ec">${escapeXml(line)}</text>`,
    )
    .join('\n');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#2a6d5b"/>
        <stop offset="0.55" stop-color="#1b4f41"/>
        <stop offset="1" stop-color="#0e2a23"/>
      </linearGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#g)"/>
    <circle cx="640" cy="160" r="150" fill="#f0b562" opacity="0.9"/>
    <circle cx="640" cy="160" r="100" fill="#1b4f41" opacity="0.35"/>
    <rect x="70" y="230" width="110" height="8" rx="4" fill="#f0b562"/>
    <text x="70" y="160" font-family="Arial, Helvetica, sans-serif" font-size="30" font-weight="700" letter-spacing="7" fill="#f0b562">ESTANTE</text>
    ${titleSvg}
    <text x="72" y="${330 + lines.length * 92 + 30}" font-family="Arial, Helvetica, sans-serif" font-size="38" font-weight="600" fill="#e8dcc6">${escapeXml(author)}</text>
    <g opacity="0.92">
      <rect x="70" y="900" width="300" height="44" rx="10" fill="#f0b562" opacity="0.9"/>
      <rect x="70" y="962" width="240" height="34" rx="10" fill="#fff8ec" opacity="0.35"/>
      <rect x="70" y="1014" width="330" height="34" rx="10" fill="#fff8ec" opacity="0.22"/>
      <rect x="70" y="1066" width="210" height="34" rx="10" fill="#fff8ec" opacity="0.22"/>
    </g>
    <text x="70" y="1150" font-family="Georgia, serif" font-size="32" font-style="italic" fill="#e8dcc6">Edição de teste</text>
  </svg>`;
  return svgToJpeg(svg, width, height, 82);
}

async function makeIllustration() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
    <rect width="640" height="360" rx="18" fill="#f7ead4"/>
    <rect x="40" y="250" width="560" height="18" rx="9" fill="#b5915e"/>
    <rect x="70" y="120" width="72" height="130" rx="8" fill="#1f5a4a"/>
    <rect x="152" y="80" width="72" height="170" rx="8" fill="#8a5a1c"/>
    <rect x="234" y="140" width="72" height="110" rx="8" fill="#274472"/>
    <circle cx="430" cy="130" r="60" fill="#f0b562"/>
    <path d="M 370 250 Q 430 150 490 250 Z" fill="#1f5a4a" opacity="0.75"/>
    <text x="320" y="322" text-anchor="middle" font-family="Georgia, serif" font-size="24" fill="#5b5449">Ilustração do capítulo</text>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/* -------------------------------------------------------------------------- */
/* PDF                                                                         */
/* -------------------------------------------------------------------------- */

async function makePdf(fileName, pagesCount = 8) {
  const doc = await PDFDocument.create();
  doc.setTitle('Estante: Guia de Leitura');
  doc.setAuthor('Projeto Estante');
  doc.setSubject('Guia de teste para importação e leitura de PDF');
  doc.setKeywords(['estante', 'teste', 'pdf', 'leitura']);
  doc.setCreator('Estante — gerador de fixtures');
  doc.setProducer('pdf-lib');
  doc.setLanguage('pt-BR');

  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontItalic = await doc.embedFont(StandardFonts.HelveticaOblique);

  const paragraphs = [
    'Este arquivo faz parte da suíte de testes da Estante. Ele existe para comprovar que a importação, a renderização, a navegação e o salvamento de progresso funcionam de verdade.',
    'Cada página traz um número visível e um trecho diferente de texto, permitindo conferir se o leitor exibe a página correta depois de avançar, voltar ou reabrir o livro.',
    'O progresso é salvo automaticamente enquanto você lê e também ao sair do leitor. Ao reabrir o PDF, a Estante retoma exatamente a página em que você parou.',
    'Use os botões de ampliação para aumentar ou reduzir o tamanho da página, ou alterne entre ajustar à largura e ajustar à página inteira conforme a sua preferência.',
    'Os botões de página anterior e próxima, a barra deslizante e o indicador de página ficam sempre acessíveis na barra inferior, pensada para telas pequenas de celular.',
    'Nenhum dado deste documento é enviado para a internet. O arquivo fica guardado no IndexedDB do próprio navegador, junto com a capa gerada e os seus metadados.',
    'Se você quiser guardar uma cópia, use a opção de backup na tela de dados. O backup completo inclui os arquivos dos livros, as capas, os metadados e o progresso de leitura.',
    'Esta é a última página do guia de teste. Se você chegou até aqui, a navegação do leitor de PDF percorreu todas as páginas e o percentual deve indicar cem por cento.',
  ];

  const { width, height } = { width: 595.28, height: 841.89 };

  for (let index = 0; index < pagesCount; index += 1) {
    const page = doc.addPage([width, height]);
    const pageNumber = index + 1;
    const isCover = index === 0;

    page.drawRectangle({ x: 0, y: height - 190, width, height: 190, color: rgb(0.122, 0.353, 0.29) });
    page.drawRectangle({ x: 0, y: height - 198, width, height: 8, color: rgb(0.941, 0.71, 0.384) });
    page.drawText('ESTANTE', {
      x: 50,
      y: height - 70,
      size: 15,
      font: fontBold,
      color: rgb(0.941, 0.71, 0.384),
    });
    page.drawText(isCover ? 'Guia de Leitura' : `Capítulo ${pageNumber - 1}`, {
      x: 50,
      y: height - 135,
      size: isCover ? 40 : 32,
      font: fontBold,
      color: rgb(1, 0.973, 0.925),
    });

    if (isCover) {
      page.drawText('Um guia de teste para o leitor de PDF da Estante', {
        x: 50,
        y: height - 270,
        size: 16,
        font: fontItalic,
        color: rgb(0.35, 0.33, 0.29),
      });

      page.drawRectangle({ x: 50, y: 360, width: 150, height: 6, color: rgb(0.941, 0.71, 0.384), opacity: 0.95 });

      const coverLines = [
        'Oito páginas com texto, números e metadados',
        'para verificar importação, capa, navegação,',
        'zoom, salvamento de progresso e retomada.',
      ];
      coverLines.forEach((line, i) => {
        page.drawText(line, {
          x: 50,
          y: 320 - i * 24,
          size: 13,
          font: fontRegular,
          color: rgb(0.25, 0.23, 0.2),
        });
      });

      page.drawText('Projeto Estante · Edição de teste', {
        x: 50,
        y: 90,
        size: 12,
        font: fontBold,
        color: rgb(0.122, 0.353, 0.29),
      });
    } else {
      page.drawText(`Página ${pageNumber} de ${pagesCount}`, {
        x: 50,
        y: height - 250,
        size: 20,
        font: fontBold,
        color: rgb(0.122, 0.353, 0.29),
      });

      if (pageNumber === 1) {
        page.drawRectangle({ x: 50, y: 150, width: width - 100, height: 420, color: rgb(0.953, 0.937, 0.898), borderColor: rgb(0.855, 0.82, 0.75), borderWidth: 1 });
        page.drawText('Bem-vindo à Estante', { x: 72, y: 520, size: 22, font: fontBold, color: rgb(0.125, 0.114, 0.098) });
        const lines = [
          'Sua biblioteca pessoal, offline e privada.',
          '',
          'Importe arquivos PDF, EPUB, CBZ e CBR direto',
          'do app Arquivos do iPhone ou do computador.',
          '',
          'O progresso é salvo sozinho. Ao voltar, você',
          'continua exatamente de onde parou.',
          '',
          'Use os controles abaixo para navegar,',
          'ajustar o zoom e acompanhar a página.',
        ];
        lines.forEach((line, i) => {
          page.drawText(line, {
            x: 72,
            y: 478 - i * 24,
            size: 13,
            font: i === 0 ? fontBold : fontRegular,
            color: rgb(0.25, 0.23, 0.2),
          });
        });
      } else {
        const body = paragraphs[(pageNumber - 1) % paragraphs.length];
        const words = body.split(' ');
        const bodyLines = [];
        let currentLine = '';
        for (const word of words) {
          const next = currentLine ? `${currentLine} ${word}` : word;
          if (next.length > 72) {
            bodyLines.push(currentLine);
            currentLine = word;
          } else {
            currentLine = next;
          }
        }
        if (currentLine) bodyLines.push(currentLine);

        let y = height - 300;
        page.drawText(`Seção ${pageNumber - 1}`, {
          x: 50,
          y,
          size: 16,
          font: fontBold,
          color: rgb(0.125, 0.114, 0.098),
        });
        y -= 30;
        for (const line of bodyLines) {
          page.drawText(line, { x: 50, y, size: 13, font: fontRegular, color: rgb(0.22, 0.2, 0.17) });
          y -= 23;
        }

        // Cartão decorativo com o número da página, útil para conferir visualmente a página atual.
        page.drawRectangle({ x: 50, y: 130, width: 120, height: 120, color: rgb(0.886, 0.933, 0.91), borderColor: rgb(0.122, 0.353, 0.29), borderWidth: 1.5 });
        page.drawText(String(pageNumber), {
          x: 110,
          y: 168,
          size: 54,
          font: fontBold,
          color: rgb(0.122, 0.353, 0.29),
        });
        page.drawText('Número desta página', { x: 190, y: 205, size: 13, font: fontBold, color: rgb(0.35, 0.33, 0.29) });
        page.drawText('Confira se o indicador do leitor mostra o mesmo valor.', {
          x: 190,
          y: 185,
          size: 11,
          font: fontRegular,
          color: rgb(0.42, 0.4, 0.36),
        });
      }
    }

    page.drawText(`Estante · Guia de Leitura · ${pageNumber}/${pagesCount}`, {
      x: 50,
      y: 40,
      size: 9,
      font: fontRegular,
      color: rgb(0.52, 0.49, 0.43),
    });
  }

  const bytes = await doc.save();
  await writeFixture(`pdf/${fileName}`, Buffer.from(bytes));
  const check = await PDFDocument.load(bytes);
  if (check.getPageCount() !== pagesCount) throw new Error('PDF gerado com contagem de páginas inesperada.');
  console.log(`  pdf/${fileName} — ${pagesCount} páginas, ${bytes.length} bytes`);
}

/* -------------------------------------------------------------------------- */
/* EPUB                                                                        */
/* -------------------------------------------------------------------------- */

const EPUB_CSS = `@charset "UTF-8";
html, body { margin: 0; padding: 0; }
body {
  font-family: Georgia, "Times New Roman", serif;
  line-height: 1.6;
  color: #2b2620;
}
h1 {
  font-size: 1.6em;
  line-height: 1.2;
  margin: 0 0 0.9em;
  color: #1f5a4a;
}
h2 { font-size: 1.15em; color: #5b5449; margin: 1.4em 0 0.6em; }
p { margin: 0 0 0.9em; text-align: justify; text-indent: 1.4em; }
p.first { text-indent: 0; }
blockquote {
  margin: 1.2em 1.4em;
  padding-left: 0.9em;
  border-left: 3px solid #b5915e;
  font-style: italic;
  color: #5b5449;
}
figure { margin: 1em 0; text-align: center; }
figure img { max-width: 100%; height: auto; border-radius: 6px; }
figcaption { font-size: 0.8em; color: #857c6e; margin-top: 0.4em; }
.aviso { padding: 0.8em 1em; background: #f7ead4; border-radius: 8px; font-size: 0.9em; }
`;

function xhtmlDocument(title, body) {
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="pt-BR" lang="pt-BR">
<head>
  <meta charset="utf-8"/>
  <title>${escapeXml(title)}</title>
  <link rel="stylesheet" type="text/css" href="../styles/leitura.css"/>
</head>
<body>
${body}
</body>
</html>
`;
}

function makeChapter(number, title, extra = '') {
  const openings = [
    'Naquela manhã, o cheiro de papel antigo tomou conta da sala e trouxe de volta uma lembrança que parecia adormecida.',
    'A chuva batia leve na janela quando a chave enferrujada finalmente cedeu, revelando o que havia atrás da porta.',
    'Ninguém na vila acreditava que a velha estante ainda guardasse histórias capazes de mudar o rumo de uma tarde inteira.',
    'O relógio da torre marcou três badaladas, e foi então que o mapa começou a fazer sentido.',
  ];
  const middles = [
    'Cada livro parecia observar em silêncio, como se conhecesse de cor o nome de quem o abriria.',
    'Ela passou os dedos pela lombada gasta e sentiu o relevo das letras douradas, quase apagadas pelo tempo.',
    'Do lado de fora, as folhas secas arrastavam-se pelo pátio, desenhando círculos que iam e voltavam.',
    'Havia anotações a lápis nas margens, pequenas pistas deixadas por alguém que também já estivera ali.',
    'O aroma de café misturava-se ao de madeira úmida, e o tempo parecia andar mais devagar entre as prateleiras.',
    'A cada página virada, uma nova pergunta surgia, e nenhuma delas tinha pressa de ser respondida.',
  ];
  const closings = [
    'Foi preciso coragem para continuar, mas ela já sabia que não conseguiria parar naquele ponto.',
    'Quando ergueu os olhos, a luz do fim da tarde pintava o chão de um tom dourado que parecia um convite.',
    'Então fechou o volume com cuidado, guardando na memória o trecho que acabara de ler.',
    'O silêncio que se seguiu não era vazio: estava cheio de possibilidades.',
  ];

  const paragraphs = [];
  for (let i = 0; i < 14; i += 1) {
    const sentencePool = [middles[(i + number) % middles.length], middles[(i + number + 2) % middles.length], middles[(i + number + 4) % middles.length]];
    const text = `${i === 0 ? openings[(number - 1) % openings.length] + ' ' : ''}${sentencePool.join(' ')} ${closings[(i + number) % closings.length]}`;
    paragraphs.push(`<p${i === 0 ? ' class="first"' : ''}>${escapeXml(text)}</p>`);
  }

  const body = `<h1 id="titulo">${escapeXml(title)}</h1>
${number === 1 ? extra : ''}
${paragraphs.slice(0, 5).join('\n')}
<blockquote>“Ler é encontrar um lugar onde o tempo não precisa ter pressa.”</blockquote>
${paragraphs.slice(5).join('\n')}`;

  return xhtmlDocument(title, body);
}

async function makeEpub(fileName, { title, author, description, chapters, unsafe = false }) {
  const zip = new JSZip();
  const identifier = `urn:uuid:${createHash('sha1').update(fileName + title).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5')}`;

  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
`,
  );

  const coverJpeg = await makeCoverImage(title, author);
  const illustrationPng = await makeIllustration();
  zip.file('OEBPS/images/capa.jpg', coverJpeg);
  zip.file('OEBPS/images/ilustracao.png', illustrationPng);
  zip.file('OEBPS/styles/leitura.css', EPUB_CSS);

  const chapterFiles = chapters.map((chapter, index) => ({
    id: `cap${index + 1}`,
    href: `text/cap${index + 1}.xhtml`,
    title: chapter.title,
  }));

  chapters.forEach((chapter, index) => {
    const extra =
      index === 0 && !unsafe
        ? `<figure>
    <img src="../images/ilustracao.png" alt="Ilustração de uma estante com livros coloridos"/>
    <figcaption>Figura 1 — A estante que dá nome ao projeto.</figcaption>
  </figure>`
        : '';
    const content = unsafe ? chapter.body : makeChapter(index + 1, chapter.title, extra);
    zip.file(`OEBPS/text/cap${index + 1}.xhtml`, content);
  });

  const navItems = chapterFiles
    .map((chapter) => `        <li><a href="${chapter.href}">${escapeXml(chapter.title)}</a></li>`)
    .join('\n');

  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="pt-BR" lang="pt-BR">
<head><meta charset="utf-8"/><title>Sumário</title></head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Sumário</h1>
    <ol>
${navItems}
    </ol>
  </nav>
</body>
</html>
`,
  );

  const navPoints = chapterFiles
    .map(
      (chapter, index) => `    <navPoint id="navPoint-${index + 1}" playOrder="${index + 1}">
      <navLabel><text>${escapeXml(chapter.title)}</text></navLabel>
      <content src="${chapter.href}"/>
    </navPoint>`,
    )
    .join('\n');

  zip.file(
    'OEBPS/toc.ncx',
    `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="pt-BR">
  <head>
    <meta name="dtb:uid" content="${identifier}"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>${escapeXml(title)}</text></docTitle>
  <navMap>
${navPoints}
  </navMap>
</ncx>
`,
  );

  const manifestItems = chapterFiles
    .map((chapter) => `    <item id="${chapter.id}" href="${chapter.href}" media-type="application/xhtml+xml"/>`)
    .join('\n');
  const spineItems = chapterFiles.map((chapter) => `    <itemref idref="${chapter.id}"/>`).join('\n');

  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="pt-BR">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="pub-id">${identifier}</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:creator>${escapeXml(author)}</dc:creator>
    <dc:language>pt-BR</dc:language>
    <dc:publisher>Editora Estante</dc:publisher>
    <dc:date>2026-12-01</dc:date>
    <dc:description>${escapeXml(description)}</dc:description>
    <meta property="dcterms:modified">2026-12-01T12:00:00Z</meta>
    <meta name="cover" content="capa-img"/>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="css" href="styles/leitura.css" media-type="text/css"/>
    <item id="capa-img" href="images/capa.jpg" media-type="image/jpeg" properties="cover-image"/>
    <item id="ilustracao" href="images/ilustracao.png" media-type="image/png"/>
${manifestItems}
  </manifest>
  <spine toc="ncx">
${spineItems}
  </spine>
</package>
`,
  );

  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  await writeFixture(`epub/${fileName}`, bytes);

  const check = await JSZip.loadAsync(bytes);
  const first = Object.keys(check.files)[0];
  if (first !== 'mimetype') throw new Error('mimetype precisa ser a primeira entrada do EPUB.');
  console.log(`  epub/${fileName} — ${chapters.length} capítulos, ${bytes.length} bytes`);
}

async function makeEpubs() {
  const longDescription =
    'Quatro capítulos de teste com texto longo, capa, ilustração, sumário e metadados em português para exercitar todo o leitor de EPUB da Estante.';

  await makeEpub('estante-cronicas.epub', {
    title: 'As Crônicas da Estante',
    author: 'Clara Mendes',
    description: longDescription,
    chapters: [
      { title: 'Capítulo 1 — A Biblioteca Escondida' },
      { title: 'Capítulo 2 — O Caderno de Anotações' },
      { title: 'Capítulo 3 — A Chave Enferrujada' },
      { title: 'Capítulo 4 — O Último Volume' },
    ],
  });

  const maliciousChapter1 = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="pt-BR" lang="pt-BR">
<head>
  <meta charset="utf-8"/>
  <title>Capítulo com conteúdo ativo</title>
  <meta http-equiv="refresh" content="0;url=https://example.com/redirect"/>
  <base href="https://example.com/"/>
  <link rel="stylesheet" href="https://example.com/remoto.css"/>
  <link rel="stylesheet" type="text/css" href="../styles/leitura.css"/>
  <style>
    @import url("https://example.com/importado.css");
    body { background-image: url("https://example.com/fundo.png"); color: #2b2620; }
  </style>
  <script>window.top.__epubPwned = true; window.parent.__epubPwned = true;</script>
  <script src="https://example.com/evil.js"></script>
</head>
<body>
  <h1 id="titulo">Capítulo seguro</h1>
  <p class="first" onclick="window.top.__epubPwned = true">Este é o capítulo seguro. O texto precisa continuar legível mesmo depois da higienização.</p>
  <img src="https://example.com/tracker.png" onerror="window.top.__epubPwned = true" alt="Imagem remota de rastreamento"/>
  <img src="x" onerror="window.top.__epubPwned = true" alt="Imagem com manipulador de erro"/>
  <iframe src="https://example.com/quadro" title="Quadro externo"></iframe>
  <object data="https://example.com/objeto.swf" type="application/x-shockwave-flash"></object>
  <embed src="https://example.com/embutido.swf"/>
  <form action="https://example.com/coletar" method="post">
    <input type="text" name="segredo" value="valor"/>
    <button type="submit">Enviar</button>
  </form>
  <p><a id="link-perigoso" href="javascript:window.top.__epubPwned = true">Link com JavaScript</a></p>
  <p><a id="link-externo" href="https://example.com/externo">Link externo</a></p>
  <svg xmlns="http://www.w3.org/2000/svg" width="120" height="40" onload="window.top.__epubPwned = true">
    <rect width="120" height="40" fill="#1f5a4a"/>
    <text x="12" y="26" fill="#fff8ec" font-size="14">SVG seguro</text>
  </svg>
  <div id="caixa-externa" style="background-image: url('https://example.com/caixa.png'); padding: 8px;">Caixa com estilo externo</div>
  <p>Parágrafo final do capítulo seguro, com acentuação: coração, pássaro, úmido.</p>
</body>
</html>
`;

  const maliciousChapter2 = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="pt-BR" lang="pt-BR">
<head>
  <meta charset="utf-8"/>
  <title>Segundo capítulo</title>
  <link rel="stylesheet" type="text/css" href="../styles/leitura.css"/>
</head>
<body>
  <h1>Segundo capítulo</h1>
  <p class="first">O segundo capítulo não contém conteúdo ativo e serve para confirmar que o livro continua navegável após a limpeza.</p>
  <p>Se você está lendo isto, a higienização removeu apenas o que era perigoso.</p>
</body>
</html>
`;

  // O CSS deste EPUB também contém regras maliciosas para testar sanitizeCss.
  const originalCss = EPUB_CSS;
  await makeEpub('unsafe.epub', {
    title: 'EPUB com Conteúdo Ativo',
    author: 'Teste de Segurança',
    description: 'Fixture propositalmente insegura para validar a higienização de EPUB.',
    unsafe: true,
    chapters: [
      { title: 'Capítulo seguro', body: maliciousChapter1 },
      { title: 'Segundo capítulo', body: maliciousChapter2 },
    ],
  });
  const unsafePath = path.join(FIXTURES, 'epub', 'unsafe.epub');
  const unsafeZip = await JSZip.loadAsync(await readFile(unsafePath));
  const extraCss = `/* CSS malicioso de teste */
@import url("https://example.com/css-importado.css");
@import "https://example.com/outro.css";
body { background-image: url(https://example.com/fundo-css.png); behavior: url(xss.htc); }
p { color: #2b2620; }
`;
  unsafeZip.file('OEBPS/styles/avancado.css', extraCss + originalCss, { compression: 'DEFLATE' });
  const opf = await unsafeZip.file('OEBPS/content.opf').async('string');
  unsafeZip.file(
    'OEBPS/content.opf',
    opf.replace(
      '<item id="css" href="styles/leitura.css" media-type="text/css"/>',
      '<item id="css" href="styles/leitura.css" media-type="text/css"/>\n    <item id="css-avancado" href="styles/avancado.css" media-type="text/css"/>',
    ),
    { compression: 'DEFLATE' },
  );
  const cap1 = await unsafeZip.file('OEBPS/text/cap1.xhtml').async('string');
  unsafeZip.file(
    'OEBPS/text/cap1.xhtml',
    cap1.replace(
      '<link rel="stylesheet" type="text/css" href="../styles/leitura.css"/>',
      '<link rel="stylesheet" type="text/css" href="../styles/leitura.css"/>\n  <link rel="stylesheet" type="text/css" href="../styles/avancado.css"/>',
    ),
    { compression: 'DEFLATE' },
  );
  await writeFile(
    unsafePath,
    await unsafeZip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } }),
  );
  console.log('  epub/unsafe.epub — CSS malicioso adicionado');
}

/* -------------------------------------------------------------------------- */
/* Quadrinhos (CBZ e CBR)                                                      */
/* -------------------------------------------------------------------------- */

const COMIC_TITLE = 'Estante em Quadrinhos';

async function makeComicPages(total) {
  const pages = [];
  for (let i = 1; i <= total; i += 1) {
    pages.push(await makeComicPage(i, total, COMIC_TITLE));
  }
  return pages;
}

const COMIC_INFO = `<?xml version="1.0" encoding="utf-8"?>
<ComicInfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <Title>Estante em Quadrinhos</Title>
  <Series>Estante em Quadrinhos</Series>
  <Number>1</Number>
  <Writer>Equipe Estante</Writer>
  <Publisher>Editora Estante</Publisher>
  <PageCount>10</PageCount>
  <Summary>Páginas de teste geradas para validar a leitura de CBZ e CBR.</Summary>
  <LanguageISO>pt-BR</LanguageISO>
</ComicInfo>
`;

async function makeCbz() {
  const pages = await makeComicPages(10);
  const zip = new JSZip();
  zip.file('ComicInfo.xml', COMIC_INFO);
  zip.file('leia-me.txt', 'Arquivo de teste da Estante. As imagens estão em paginas/.');
  pages.forEach((buffer, index) => {
    zip.file(`paginas/pagina-${index + 1}.jpg`, buffer);
  });
  // Lixo que deve ser ignorado pela importação.
  zip.file('__MACOSX/paginas/._pagina-1.jpg', Buffer.from([0, 5, 22, 7]));
  zip.file('paginas/.DS_Store', Buffer.from([0, 0, 0, 1]));
  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  await writeFixture('cbz/estante-quadrinhos.cbz', bytes);
  console.log(`  cbz/estante-quadrinhos.cbz — 10 páginas (+ lixo ignorado), ${bytes.length} bytes`);
  return bytes;
}

async function makeCbr(rarExe) {
  const target = path.join(FIXTURES, 'cbr', 'estante-quadrinhos.cbr');
  if (!rarExe) {
    if (existsSync(target)) {
      console.warn('  [aviso] Rar.exe não encontrado; mantendo o CBR existente em fixtures/cbr/.');
      return;
    }
    throw new Error(
      'Rar.exe não encontrado. Defina a variável RAR_EXE com o caminho do Rar.exe da RARLAB para gerar fixtures/cbr/estante-quadrinhos.cbr.',
    );
  }

  const work = path.join(os.tmpdir(), `estante-cbr-${process.pid}`);
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });

  const pages = await makeComicPages(8);
  await writeFile(path.join(work, 'ComicInfo.xml'), COMIC_INFO);
  const names = ['ComicInfo.xml'];
  for (let i = 0; i < pages.length; i += 1) {
    const name = `pagina-${i + 1}.jpg`;
    await writeFile(path.join(work, name), pages[i]);
    names.push(name);
  }

  const build = (archiveName, extraArgs) => {
    const archivePath = path.join(work, archiveName);
    execFileSync(rarExe, ['a', '-ma5', '-ep1', '-idq', '-m3', ...extraArgs, archivePath, ...names], {
      cwd: work,
      stdio: 'pipe',
    });
    return readFile(archivePath);
  };

  const cbrBytes = await build('estante.rar', []);
  await writeFixture('cbr/estante-quadrinhos.cbr', cbrBytes);

  // CBR protegido por senha (usado para validar a mensagem de erro).
  const senhaBytes = await build('senha.rar', ['-pEstante123']);
  await writeFixture('invalid/senha.cbr', senhaBytes);

  await rm(work, { recursive: true, force: true });

  // Confere que o WASM usado no navegador consegue ler o CBR gerado.
  const data = cbrBytes.buffer.slice(cbrBytes.byteOffset, cbrBytes.byteOffset + cbrBytes.byteLength);
  const wasmBinary = await readFile(path.join(ROOT, 'public', 'unrar.wasm'));
  const extractor = await createExtractorFromData({
    data,
    wasmBinary: wasmBinary.buffer.slice(wasmBinary.byteOffset, wasmBinary.byteOffset + wasmBinary.byteLength),
  });
  const list = extractor.getFileList();
  const headers = Array.from(list.fileHeaders);
  const imageHeaders = headers.filter((header) => /\.jpe?g$/i.test(header.name));
  if (headers.length !== 9 || imageHeaders.length !== 8) {
    throw new Error(
      `CBR gerado com ${imageHeaders.length} páginas e ${headers.length} entradas; esperado 8 páginas + ComicInfo.xml.`,
    );
  }
  const extracted = extractor.extract();
  let count = 0;
  let sawInfo = false;
  for (const file of extracted.files) {
    if (!file.extraction || file.extraction.length === 0) throw new Error(`Falha ao extrair ${file.fileHeader.name}`);
    if (file.fileHeader.name === 'ComicInfo.xml') sawInfo = true;
    else count += 1;
  }
  if (count !== 8 || !sawInfo) {
    throw new Error('Extração de verificação do CBR retornou menos páginas que o esperado.');
  }
  console.log(`  cbr/estante-quadrinhos.cbr — 8 páginas RAR5 reais, ${cbrBytes.length} bytes (verificado com node-unrar-js)`);
  console.log(`  invalid/senha.cbr — CBR protegido por senha, ${senhaBytes.length} bytes`);
}

/* -------------------------------------------------------------------------- */
/* Inválidos                                                                   */
/* -------------------------------------------------------------------------- */

async function makeInvalid(cbzBytes, cbrBytes) {
  // 1. PDF com assinatura correta e conteúdo destruído.
  const brokenPdf = Buffer.concat([
    Buffer.from('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n'),
    Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'),
    Buffer.from('lixo corrompido sem xref ou trailer '.repeat(40)),
  ]);
  await writeFixture('invalid/corrompido.pdf', brokenPdf);

  // 2. CBZ truncado: assinatura ZIP válida, arquivo cortado ao meio.
  await writeFixture('invalid/cbz-truncado.cbz', cbzBytes.subarray(0, Math.floor(cbzBytes.length / 2)));

  // 3. Extensão trocada: bytes de RAR com nome .cbz e bytes de ZIP com nome .cbr.
  await writeFixture('invalid/rar-como-cbz.cbz', cbrBytes);
  await writeFixture('invalid/zip-como-cbr.cbr', cbzBytes);

  // 4. CBZ sem imagens.
  const zip = new JSZip();
  zip.file('leiame.txt', 'Este pacote não contém imagens.');
  zip.file('capa.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
  await writeFixture(
    'invalid/cbz-sem-imagens.cbz',
    await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
  );

  // 5. EPUB com extensão .epub mas conteúdo que não é ZIP.
  await writeFixture('invalid/epub-falso.epub', Buffer.from('Isto não é um EPUB nem um ZIP.\n'));

  // 6. EPUB truncado.
  const epubBytes = await readFile(path.join(FIXTURES, 'epub', 'estante-cronicas.epub'));
  await writeFixture('invalid/epub-truncado.epub', epubBytes.subarray(0, Math.floor(epubBytes.length / 3)));

  // 7. Extensão não suportada.
  await writeFixture('invalid/nota.txt', Buffer.from('Formato não suportado pela Estante.\n'));

  // 8. Arquivo vazio.
  await writeFixture('invalid/vazio.pdf', Buffer.alloc(0));

  console.log('  invalid/* — PDF corrompido, CBZ/EPUB truncados, extensões trocadas, sem imagens, falso EPUB, txt e vazio');
}

/* -------------------------------------------------------------------------- */
/* Manifesto                                                                   */
/* -------------------------------------------------------------------------- */

const DESCRIPTIONS = {
  'pdf/estante-guia.pdf': {
    kind: 'pdf',
    description: 'PDF válido de 8 páginas com metadados, capa e texto em português.',
    expected: { ok: true, title: 'Estante: Guia de Leitura', author: 'Projeto Estante', pageCount: 8 },
  },
  'epub/estante-cronicas.epub': {
    kind: 'epub',
    description: 'EPUB 3 válido com capa, ilustração, 4 capítulos e sumário.',
    expected: { ok: true, title: 'As Crônicas da Estante', author: 'Clara Mendes', chapterCount: 4 },
  },
  'epub/unsafe.epub': {
    kind: 'epub',
    description: 'EPUB com script, iframe, eventos, URLs remotas e CSS malicioso para validar a higienização.',
    expected: { ok: true, title: 'EPUB com Conteúdo Ativo', author: 'Teste de Segurança', unsafe: true },
  },
  'cbz/estante-quadrinhos.cbz': {
    kind: 'cbz',
    description: 'CBZ válido com 10 páginas JPEG, ComicInfo.xml e arquivos que devem ser ignorados.',
    expected: { ok: true, title: 'Estante em Quadrinhos', author: 'Equipe Estante', pageCount: 10 },
  },
  'cbr/estante-quadrinhos.cbr': {
    kind: 'cbr',
    description: 'CBR real (RAR5) com 8 páginas JPEG e ComicInfo.xml, criado com o Rar.exe oficial da RARLAB.',
    expected: { ok: true, title: 'Estante em Quadrinhos', author: 'Equipe Estante', pageCount: 8 },
  },
  'invalid/corrompido.pdf': {
    kind: 'pdf',
    description: 'PDF com assinatura correta e estrutura destruída.',
    expected: { ok: false, errorIncludes: 'corrompido' },
  },
  'invalid/cbz-truncado.cbz': {
    kind: 'cbz',
    description: 'CBZ cortado ao meio; assinatura ZIP válida, pacote inválido.',
    expected: { ok: false, errorIncludes: 'corrompido' },
  },
  'invalid/rar-como-cbz.cbz': {
    kind: 'cbz',
    description: 'Arquivo RAR renomeado como .cbz (extensão não combina com o conteúdo).',
    expected: { ok: false, errorIncludes: 'ZIP válido' },
  },
  'invalid/zip-como-cbr.cbr': {
    kind: 'cbr',
    description: 'Arquivo ZIP renomeado como .cbr (extensão não combina com o conteúdo).',
    expected: { ok: false, errorIncludes: 'RAR válido' },
  },
  'invalid/cbz-sem-imagens.cbz': {
    kind: 'cbz',
    description: 'ZIP válido sem imagens de página.',
    expected: { ok: false, errorIncludes: 'não contém imagens' },
  },
  'invalid/senha.cbr': {
    kind: 'cbr',
    description: 'CBR protegido por senha (senha de teste: Estante123).',
    expected: { ok: false, errorIncludes: 'senha' },
  },
  'invalid/epub-falso.epub': {
    kind: 'epub',
    description: 'Arquivo de texto com extensão .epub.',
    expected: { ok: false, errorIncludes: 'EPUB válido' },
  },
  'invalid/epub-truncado.epub': {
    kind: 'epub',
    description: 'EPUB cortado em um terço.',
    expected: { ok: false, errorIncludes: 'EPUB' },
  },
  'invalid/nota.txt': {
    kind: 'outro',
    description: 'Extensão não suportada.',
    expected: { ok: false, errorIncludes: 'Formato não reconhecido' },
  },
  'invalid/vazio.pdf': {
    kind: 'pdf',
    description: 'Arquivo com zero bytes.',
    expected: { ok: false, errorIncludes: 'vazio' },
  },
};

async function writeManifest() {
  const entries = [];
  for (const [relativePath, info] of Object.entries(DESCRIPTIONS)) {
    const full = path.join(FIXTURES, relativePath);
    const bytes = await readFile(full);
    entries.push({
      path: relativePath,
      ...info,
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
  }
  entries.sort((a, b) => a.path.localeCompare(b.path));
  await writeFile(path.join(FIXTURES, 'manifest.json'), JSON.stringify({ generatedAt: '2026-12-24', fixtures: entries }, null, 2) + '\n');
  console.log(`  manifest.json — ${entries.length} fixtures catalogados`);
}

async function main() {
  await mkdir(FIXTURES, { recursive: true });
  console.log('Gerando fixtures reais da Estante...');

  console.log('PDF:');
  await makePdf('estante-guia.pdf');

  console.log('EPUB:');
  await makeEpubs();

  console.log('Quadrinhos:');
  const cbzBytes = await makeCbz();
  const rarExe = findRar();
  await makeCbr(rarExe);
  const cbrBytes = await readFile(path.join(FIXTURES, 'cbr', 'estante-quadrinhos.cbr'));

  console.log('Arquivos inválidos:');
  await makeInvalid(cbzBytes, cbrBytes);

  console.log('Manifesto:');
  await writeManifest();
  console.log('Fixtures gerados com sucesso em fixtures/.');
}

main().catch((error) => {
  console.error('\nFalha ao gerar fixtures:', error);
  process.exit(1);
});
