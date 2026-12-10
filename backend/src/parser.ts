import fs from 'node:fs/promises';
import path from 'node:path';

export interface ParsedPage {
  pageNumber: number;
  text: string;
}

export interface TextChunk {
  chunkIndex: number;
  pageNumber: number;
  content: string;
}

interface PdfTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
}

// Reconstructs lines from (x, y) coordinates so PDF tables stay aligned row-by-row.
export function reconstructPageLines(items: PdfTextItem[]): string {
  const clean = items.filter((item) => item.str.trim().length > 0);
  if (clean.length === 0) return '';

  // PDF y-axis grows upward, so sort descending to read top-to-bottom.
  clean.sort((a, b) => {
    if (Math.abs(b.y - a.y) > 3) return b.y - a.y;
    return a.x - b.x;
  });

  const rows: PdfTextItem[][] = [];
  for (const item of clean) {
    const lastRow = rows[rows.length - 1];
    if (!lastRow || Math.abs(lastRow[0].y - item.y) > 3) {
      rows.push([item]);
    } else {
      lastRow.push(item);
    }
  }

  const lines: string[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    let line = '';
    let prevEnd = row[0].x;

    for (let i = 0; i < row.length; i++) {
      const cell = row[i];
      const text = cell.str.trim();
      if (!text) continue;

      if (i === 0) {
        line = text;
      } else {
        const gap = cell.x - prevEnd;
        // Large horizontal gaps usually mean separate table columns.
        if (gap > 16) {
          line += ' | ' + text;
        } else if (gap > 1.5) {
          line += ' ' + text;
        } else {
          line += text;
        }
      }
      prevEnd = cell.x + (cell.width || text.length * 4);
    }

    if (line.trim()) {
      lines.push(line.trim());
    }
  }

  return lines.join('\n');
}

async function parsePdf(filePath: string): Promise<ParsedPage[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const buffer = await fs.readFile(filePath);
  const data = new Uint8Array(buffer);

  const loadingTask = pdfjs.getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
  });

  const pdf = await loadingTask.promise;
  const pages: ParsedPage[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();

    const items: PdfTextItem[] = [];
    for (const raw of content.items) {
      if ('str' in raw && Array.isArray(raw.transform)) {
        items.push({
          str: raw.str,
          x: Number(raw.transform[4] ?? 0),
          y: Number(raw.transform[5] ?? 0),
          width: Number(raw.width ?? 0),
        });
      }
    }

    const text = reconstructPageLines(items);
    if (text.trim()) {
      pages.push({ pageNumber: pageNum, text });
    }
  }

  return pages;
}

function formatCsv(raw: string): string {
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  return lines
    .map((line) => {
      // Basic CSV split handling quoted commas.
      const cells: string[] = [];
      let current = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          inQuotes = !inQuotes;
        } else if (ch === ',' && !inQuotes) {
          cells.push(current.trim());
          current = '';
        } else {
          current += ch;
        }
      }
      cells.push(current.trim());
      return cells.join(' | ');
    })
    .join('\n');
}

export async function parseDocument(filePath: string, originalName: string): Promise<ParsedPage[]> {
  const ext = path.extname(originalName).toLowerCase();

  if (ext === '.pdf') {
    return parsePdf(filePath);
  }

  const raw = await fs.readFile(filePath, 'utf-8');
  if (ext === '.csv') {
    const formatted = formatCsv(raw);
    return formatted.trim() ? [{ pageNumber: 1, text: formatted }] : [];
  }

  // .txt, .md, and plain text files
  return raw.trim() ? [{ pageNumber: 1, text: raw.trim() }] : [];
}

export function chunkPages(pages: ParsedPage[], targetSize = 900, overlapLines = 2): TextChunk[] {
  const chunks: TextChunk[] = [];
  let chunkIndex = 0;

  for (const page of pages) {
    const lines = page.text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    if (lines.length === 0) continue;

    let start = 0;
    while (start < lines.length) {
      let currentLen = 0;
      let end = start;

      while (end < lines.length) {
        const nextLen = lines[end].length + 1;
        if (end > start && currentLen + nextLen > targetSize) {
          break;
        }
        currentLen += nextLen;
        end++;
      }

      const content = lines.slice(start, end).join('\n').trim();
      if (content) {
        chunks.push({
          chunkIndex: chunkIndex++,
          pageNumber: page.pageNumber,
          content,
        });
      }

      if (end >= lines.length) break;

      // Step back a couple of lines for overlap so context isn't lost across boundaries.
      const nextStart = Math.max(start + 1, end - overlapLines);
      start = nextStart;
    }
  }

  return chunks;
}
