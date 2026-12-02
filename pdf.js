// Tiny dependency-free PDF writer: one page, one full-bleed JPEG image.
// The page keeps the image's aspect ratio; its long side is A4's long side (842pt).
(() => {
  function jpegInfo(b) {
    if (b[0] !== 0xff || b[1] !== 0xd8) throw new Error('Not a JPEG image');
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker === 0xff) { i++; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      const len = (b[i + 2] << 8) | b[i + 3];
      const isSOF = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSOF) {
        return {
          height: (b[i + 5] << 8) | b[i + 6],
          width: (b[i + 7] << 8) | b[i + 8],
          components: b[i + 9],
        };
      }
      i += 2 + len;
    }
    throw new Error('Could not read JPEG size');
  }

  // PDF text string as UTF-16BE hex, so any characters are safe.
  function pdfText(s) {
    let hex = 'FEFF';
    for (const ch of String(s)) {
      const cp = ch.codePointAt(0);
      const units = cp > 0xffff
        ? [0xd800 + ((cp - 0x10000) >> 10), 0xdc00 + ((cp - 0x10000) & 0x3ff)]
        : [cp];
      for (const u of units) hex += u.toString(16).padStart(4, '0').toUpperCase();
    }
    return `<${hex}>`;
  }

  function pdfDate(d = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `D:${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  }

  function ascii(s) {
    const u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 0xff;
    return u;
  }

  function fromJpeg(jpeg, opts = {}) {
    const { width, height, components } = jpegInfo(jpeg);
    const longSide = opts.longSidePt || 842;
    const k = longSide / Math.max(width, height);
    const pw = +(width * k).toFixed(2);
    const ph = +(height * k).toFixed(2);
    const colorSpace = components === 1 ? '/DeviceGray' : components === 4 ? '/DeviceCMYK' : '/DeviceRGB';
    const decode = components === 4 ? ' /Decode [1 0 1 0 1 0 1 0]' : '';

    const chunks = [];
    const offsets = [];
    let length = 0;
    const push = (x) => {
      const u = typeof x === 'string' ? ascii(x) : x;
      chunks.push(u);
      length += u.length;
    };
    const obj = (n, parts) => {
      offsets[n] = length;
      push(`${n} 0 obj\n`);
      for (const p of [].concat(parts)) push(p);
      push('\nendobj\n');
    };

    push('%PDF-1.4\n');
    push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
    obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] ` +
      '/Resources << /XObject << /Im0 4 0 R >> /ProcSet [/PDF /ImageC] >> /Contents 5 0 R >>');
    obj(4, [
      `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace ${colorSpace}` +
      `${decode} /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
      jpeg,
      '\nendstream',
    ]);
    const content = `q\n${pw} 0 0 ${ph} 0 0 cm\n/Im0 Do\nQ`;
    obj(5, [`<< /Length ${content.length} >>\nstream\n`, content, '\nendstream']);
    obj(6, `<< /Title ${pdfText(opts.title || 'Certificate')} /Producer (GSA Certificate to PDF) /CreationDate (${pdfDate()}) >>`);

    const xref = length;
    let table = 'xref\n0 7\n0000000000 65535 f \n';
    for (let n = 1; n <= 6; n++) table += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
    push(table);
    push(`trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

    const out = new Uint8Array(length);
    let pos = 0;
    for (const c of chunks) { out.set(c, pos); pos += c.length; }
    return out;
  }

  globalThis.GsaPdf = { fromJpeg, jpegInfo };
})();
