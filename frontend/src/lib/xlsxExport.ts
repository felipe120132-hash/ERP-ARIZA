/**
 * Generador ligero y sin dependencias externas de archivos Microsoft Excel (.xlsx)
 * estándar OpenXML con múltiples hojas, encabezados fijos, autofiltros, anchos
 * automáticos de columna y formato numérico real.
 */

export type CeldaExcel = string | number | boolean | Date | null | undefined;

export interface ColumnaExcel {
  header: string;
  width?: number;
  isCurrency?: boolean;
  isInteger?: boolean;
}

export interface HojaExcel {
  name: string;
  columns: ColumnaExcel[];
  rows: CeldaExcel[][];
}

function escapeXml(value: string): string {
  return value
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function colLetter(indexZeroBased: number): string {
  let n = indexZeroBased + 1;
  let result = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function sanitizeSheetName(name: string, index: number): string {
  const cleaned = name
    .replace(/[\\/?*:[\]]/g, " ")
    .trim()
    .slice(0, 31);
  return cleaned || `Hoja_${index + 1}`;
}

function buildWorksheetXml(sheet: HojaExcel): string {
  const colCount = Math.max(1, sheet.columns.length);
  const lastCol = colLetter(colCount - 1);
  const totalRows = sheet.rows.length + 1;

  // Calcular anchos de columna legibles
  const colsXml = sheet.columns
    .map((col, cIdx) => {
      let maxLen = col.header.length + 3;
      for (let r = 0; r < Math.min(sheet.rows.length, 200); r++) {
        const val = sheet.rows[r]?.[cIdx];
        if (val === null || val === undefined) continue;
        const len =
          typeof val === "number"
            ? val.toLocaleString("es-CO").length + 3
            : String(val).length;
        if (len > maxLen) maxLen = len;
      }
      const width = col.width ?? Math.min(48, Math.max(12, maxLen + 2));
      return `<col min="${cIdx + 1}" max="${cIdx + 1}" width="${width}" customWidth="1"/>`;
    })
    .join("");

  // Fila 1: encabezados (style s="1")
  const headerCells = sheet.columns
    .map((col, cIdx) => {
      const ref = `${colLetter(cIdx)}1`;
      return `<c r="${ref}" s="1" t="inlineStr"><is><t>${escapeXml(col.header)}</t></is></c>`;
    })
    .join("");

  const dataRowsXml = sheet.rows
    .map((row, rIdx) => {
      const rowNum = rIdx + 2;
      const cellsXml = sheet.columns
        .map((col, cIdx) => {
          const raw = row[cIdx];
          if (raw === null || raw === undefined || raw === "") return "";
          const ref = `${colLetter(cIdx)}${rowNum}`;

          if (typeof raw === "number" && Number.isFinite(raw)) {
            const styleId = col.isCurrency ? 2 : col.isInteger ? 3 : 0;
            return `<c r="${ref}"${styleId ? ` s="${styleId}"` : ""} t="n"><v>${raw}</v></c>`;
          }

          const textVal =
            raw instanceof Date
              ? raw.toLocaleString("es-CO", { timeZone: "America/Bogota" })
              : typeof raw === "boolean"
                ? raw
                  ? "Sí"
                  : "No"
                : String(raw);

          return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(textVal)}</t></is></c>`;
        })
        .join("");

      return `<row r="${rowNum}">${cellsXml}</row>`;
    })
    .join("");

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<cols>${colsXml}</cols>` +
    `<sheetData><row r="1" ht="22" customHeight="1">${headerCells}</row>${dataRowsXml}</sheetData>` +
    `<autoFilter ref="A1:${lastCol}${totalRows}"/>` +
    `</worksheet>`
  );
}

function buildStylesXml(): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<fonts count="2">` +
    `<font><sz val="11"/><color rgb="FF1F2937"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>` +
    `</fonts>` +
    `<fills count="3">` +
    `<fill><patternFill patternType="none"/></fill>` +
    `<fill><patternFill patternType="gray125"/></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FF0B4370"/><bgColor indexed="64"/></patternFill></fill>` +
    `</fills>` +
    `<borders count="2">` +
    `<border><left/><right/><top/><bottom/><diagonal/></border>` +
    `<border><left style="thin"><color rgb="FFD0D7DE"/></left><right style="thin"><color rgb="FFD0D7DE"/></right><top style="thin"><color rgb="FFD0D7DE"/></top><bottom style="thin"><color rgb="FFD0D7DE"/></bottom><diagonal/></border>` +
    `</borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="4">` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>` +
    `<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
    `<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
    `</cellXfs>` +
    `</styleSheet>`
  );
}

// Tabla CRC-32 estándar para empaquetado ZIP (método STORE)
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZipStore(files: Array<{ path: string; content: string }>): Uint8Array {
  const encoder = new TextEncoder();
  const entries = files.map((f) => {
    const nameBytes = encoder.encode(f.path);
    const dataBytes = encoder.encode(f.content);
    return {
      nameBytes,
      dataBytes,
      crc: crc32(dataBytes),
      offset: 0,
    };
  });

  let localSize = 0;
  let centralSize = 0;
  for (const e of entries) {
    e.offset = localSize;
    localSize += 30 + e.nameBytes.length + e.dataBytes.length;
    centralSize += 46 + e.nameBytes.length;
  }

  const totalSize = localSize + centralSize + 22;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);
  let pos = 0;

  // Local file headers + data
  for (const e of entries) {
    view.setUint32(pos, 0x04034b50, true); // Local file header signature
    view.setUint16(pos + 4, 20, true); // Version needed (2.0)
    view.setUint16(pos + 6, 0x0800, true); // UTF-8 flag
    view.setUint16(pos + 8, 0, true); // Compression: 0 = STORE
    view.setUint16(pos + 10, 0, true); // Mod time
    view.setUint16(pos + 12, 0x5421, true); // Mod date
    view.setUint32(pos + 14, e.crc, true);
    view.setUint32(pos + 18, e.dataBytes.length, true);
    view.setUint32(pos + 22, e.dataBytes.length, true);
    view.setUint16(pos + 26, e.nameBytes.length, true);
    view.setUint16(pos + 28, 0, true);
    pos += 30;
    out.set(e.nameBytes, pos);
    pos += e.nameBytes.length;
    out.set(e.dataBytes, pos);
    pos += e.dataBytes.length;
  }

  const centralStart = pos;

  // Central directory headers
  for (const e of entries) {
    view.setUint32(pos, 0x02014b50, true); // Central file header signature
    view.setUint16(pos + 4, 20, true); // Version made by
    view.setUint16(pos + 6, 20, true); // Version needed
    view.setUint16(pos + 8, 0x0800, true); // UTF-8 flag
    view.setUint16(pos + 10, 0, true); // Compression: STORE
    view.setUint16(pos + 12, 0, true);
    view.setUint16(pos + 14, 0x5421, true);
    view.setUint32(pos + 16, e.crc, true);
    view.setUint32(pos + 20, e.dataBytes.length, true);
    view.setUint32(pos + 24, e.dataBytes.length, true);
    view.setUint16(pos + 28, e.nameBytes.length, true);
    view.setUint16(pos + 30, 0, true);
    view.setUint16(pos + 32, 0, true);
    view.setUint16(pos + 34, 0, true);
    view.setUint16(pos + 36, 0, true);
    view.setUint32(pos + 38, 0, true);
    view.setUint32(pos + 42, e.offset, true);
    pos += 46;
    out.set(e.nameBytes, pos);
    pos += e.nameBytes.length;
  }

  // End of central directory record
  view.setUint32(pos, 0x06054b50, true);
  view.setUint16(pos + 4, 0, true);
  view.setUint16(pos + 6, 0, true);
  view.setUint16(pos + 8, entries.length, true);
  view.setUint16(pos + 10, entries.length, true);
  view.setUint32(pos + 12, centralSize, true);
  view.setUint32(pos + 16, centralStart, true);
  view.setUint16(pos + 20, 0, true);

  return out;
}

export function generarLibroExcelBytes(sheets: HojaExcel[]): Uint8Array {
  const safeNames = new Set<string>();
  const normalizedSheets = sheets.map((s, idx) => {
    let base = sanitizeSheetName(s.name, idx);
    let candidate = base;
    let suffix = 2;
    while (safeNames.has(candidate.toLowerCase())) {
      const tag = `_${suffix++}`;
      candidate = `${base.slice(0, 31 - tag.length)}${tag}`;
    }
    safeNames.add(candidate.toLowerCase());
    return { ...s, safeName: candidate };
  });

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    normalizedSheets
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join("") +
    `</Types>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>` +
    normalizedSheets
      .map(
        (s, i) =>
          `<sheet name="${escapeXml(s.safeName)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
      )
      .join("") +
    `</sheets>` +
    `</workbook>`;

  const stylesRelId = normalizedSheets.length + 1;
  const workbookRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    normalizedSheets
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join("") +
    `<Relationship Id="rId${stylesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  const files: Array<{ path: string; content: string }> = [
    { path: "[Content_Types].xml", content: contentTypesXml },
    { path: "_rels/.rels", content: rootRelsXml },
    { path: "xl/workbook.xml", content: workbookXml },
    { path: "xl/_rels/workbook.xml.rels", content: workbookRelsXml },
    { path: "xl/styles.xml", content: buildStylesXml() },
  ];

  normalizedSheets.forEach((s, i) => {
    files.push({
      path: `xl/worksheets/sheet${i + 1}.xml`,
      content: buildWorksheetXml(s),
    });
  });

  return createZipStore(files);
}

export function descargarLibroExcel(nombreArchivo: string, sheets: HojaExcel[]): void {
  const bytes = generarLibroExcelBytes(sheets);
  const blob = new Blob([bytes as unknown as BlobPart], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = nombreArchivo.endsWith(".xlsx")
    ? nombreArchivo
    : `${nombreArchivo}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}
