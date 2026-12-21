import convert from 'heic-convert';
import { extractRawText } from 'mammoth';
import { PDFDocument } from 'pdf-lib';

const pdfChunkPages = 8;
const pdfMaxPages = 24;

export async function heicToJpeg(data: Buffer) {
  const jpeg = await convert({ buffer: new Uint8Array(data), format: 'JPEG', quality: 0.85 });
  return Buffer.from(jpeg);
}

export async function readWord(data: Buffer) {
  const parsed = await extractRawText({ buffer: data });
  return parsed.value.trim().slice(0, 20_000);
}

export async function pdfParts(data: Buffer) {
  const source = await PDFDocument.load(data);
  const pageCount = source.getPageCount();
  const limit = Math.min(pageCount, pdfMaxPages);
  const parts: { data: Buffer; name: string }[] = [];
  for (let start = 0; start < limit; start += pdfChunkPages) {
    const end = Math.min(limit, start + pdfChunkPages);
    if (!start && end === pageCount) return { parts: [{ data, name: '' }], pageCount, limit };
    const chunk = await PDFDocument.create();
    const pages = await chunk.copyPages(source, Array.from({ length: end - start }, (_, index) => start + index));
    for (const page of pages) chunk.addPage(page);
    parts.push({ data: Buffer.from(await chunk.save()), name: `trang ${start + 1}–${end}` });
  }
  return { parts, pageCount, limit };
}
