(function(global){
  const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const xml = value => String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').slice(0, 32767).replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;'
  })[c]);
  const col = n => {
    let name = '';
    for (n++; n; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name;
    return name;
  };
  function workbookXml(report) {
    const last = col(report.columns.length - 1),
      end = 6 + report.rows.length;
    const numeric = value => {
      if (!Number.isFinite(value)) throw Error('The report contains an invalid number. Refresh and try again.');
      return value;
    };
    const cell = (value, r, c, style) => value == null ? `<c r="${col(c)}${r}" s="${style}"/>` : typeof value === 'number' ? `<c r="${col(c)}${r}" s="${style}" t="n"><v>${numeric(value)}</v></c>` : `<c r="${col(c)}${r}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
    const notes = report.notes.map((n, i) => `<row r="${i + 1}" ht="${i === 3 ? 80 : 28}" customHeight="1">${cell(n, i + 1, 0, i === 0 ? 1 : 2)}</row>`).join('');
    const headers = `<row r="6" ht="38" customHeight="1">${report.columns.map((c, i) => cell(c.label, 6, i, 3)).join('')}</row>`;
    const body = report.rows.map((row, i) => `<row r="${i + 7}" ht="${Math.max(23, ...row.map((v, j) => typeof v === 'string' ? Math.ceil(v.length / (report.columns[j].width - 2)) * 16 + 7 : 23))}" customHeight="1">${row.map((v, j) => cell(v, i + 7, j, report.rowKinds?.[i] === 'group' || report.rowKinds?.[i] === 'subtotal' ? report.columns[j].money ? 5 : 6 : report.columns[j].money ? 4 : 0)).join('')}</row>`).join('');
    const total = `<row r="${end + 1}" ht="27" customHeight="1">${report.totals.map((v, j) => cell(v, end + 1, j, report.columns[j].money ? 5 : 6)).join('')}</row>`;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${NS}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${last}${end + 1}"/><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="6" topLeftCell="A7" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="23"/><cols>${report.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1"/>`).join('')}</cols><sheetData>${notes}${headers}${body}${total}</sheetData>${report.rows.length && report.name !== 'By agent' ? `<autoFilter ref="A6:${last}${end}"/>` : ''}<mergeCells count="4">${report.notes.map((_, i) => `<mergeCell ref="A${i + 1}:${last}${i + 1}"/>`).join('')}</mergeCells><pageMargins left="0.25" right="0.25" top="0.3" bottom="0.3" header="0.1" footer="0.1"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
  }
  const styles = `<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="${NS}"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00;[Red]-#,##0.00"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="18"/><color rgb="FF123C46"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD5EFE9"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="center" horizontal="left" indent="1"/></xf><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="center" horizontal="left" indent="1"/></xf><xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyAlignment="1" applyFill="1" applyFont="1"><alignment wrapText="1" vertical="center" horizontal="left" indent="1"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center" horizontal="right" indent="1"/></xf><xf numFmtId="164" fontId="2" fillId="2" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1" applyFont="1" applyAlignment="1"><alignment vertical="center" horizontal="right" indent="1"/></xf><xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1" applyAlignment="1"><alignment wrapText="1" vertical="center" horizontal="left" indent="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

  // ZIP STORE avoids a network dependency and works offline in mobile browsers.
  // Standard local headers, CRC-32 and central directory, with UTF-8 filenames.
  function zip(files) {
    const encoder = new global.TextEncoder(),
      parts = [],
      directory = [];
    let offset = 0;
    const crcTable = Array.from({
      length: 256
    }, (_, n) => {
      for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1;
      return n >>> 0;
    });
    const header = n => {
      const bytes = new Uint8Array(n);
      return {
        bytes,
        view: new DataView(bytes.buffer)
      };
    };
    for (const [path, content] of Object.entries(files)) {
      const name = encoder.encode(path),
        data = encoder.encode(content);
      let crc = 0xffffffff;
      for (const byte of data) crc = crcTable[(crc ^ byte) & 255] ^ crc >>> 8;
      crc = (crc ^ 0xffffffff) >>> 0;
      const local = header(30),
        central = header(46),
        l = local.view,
        c = central.view;
      l.setUint32(0, 0x04034b50, true);
      l.setUint16(4, 20, true);
      l.setUint16(6, 0x800, true);
      l.setUint16(12, 33, true);
      l.setUint32(14, crc, true);
      l.setUint32(18, data.length, true);
      l.setUint32(22, data.length, true);
      l.setUint16(26, name.length, true);
      c.setUint32(0, 0x02014b50, true);
      c.setUint16(4, 20, true);
      c.setUint16(6, 20, true);
      c.setUint16(8, 0x800, true);
      c.setUint16(14, 33, true);
      c.setUint32(16, crc, true);
      c.setUint32(20, data.length, true);
      c.setUint32(24, data.length, true);
      c.setUint16(28, name.length, true);
      c.setUint32(42, offset, true);
      parts.push(local.bytes, name, data);
      directory.push(central.bytes, name);
      offset += 30 + name.length + data.length;
    }
    const size = directory.reduce((n, p) => n + p.length, 0),
      end = header(22),
      e = end.view;
    e.setUint32(0, 0x06054b50, true);
    e.setUint16(8, directory.length / 2, true);
    e.setUint16(10, directory.length / 2, true);
    e.setUint32(12, size, true);
    e.setUint32(16, offset, true);
    return new global.Blob([...parts, ...directory, end.bytes], {
      type: MIME
    });
  }
  function createFile(report){
    const files = {
      '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${report.sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
      '_rels/.rels': `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${NS}" xmlns:r="${REL}"><sheets>${report.sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
      'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${report.sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="styles" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
      'xl/styles.xml': styles
    };
    report.sheets.forEach((sheet, i) => {
      files[`xl/worksheets/sheet${i + 1}.xml`] = workbookXml(sheet);
    });
    return {
      blob: zip(files),
      filename: report.filename
    };
  }
global.rkWorkbook=createFile;
})(window);
