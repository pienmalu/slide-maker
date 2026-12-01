// pdf — write a PDF whose pages are full-page PNG images. Node's standard library only.
// A PNG's pixel data is already in the form PDF calls "Flate with PNG predictors", so an opaque 8-bit RGB PNG
// (what Chrome's screenshots are) goes in as it is. A PNG with an alpha channel is flattened onto white first.
import fs from 'node:fs';
import zlib from 'node:zlib';

/* { width, height, data }: data is a zlib stream of PNG-filtered 8-bit RGB rows */
export function pngToRgbStream(png) {
  if (png.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let width, height, depth, type, interlace;
  const idat = [];
  for (let p = 8; p < png.length; ) {
    const len = png.readUInt32BE(p), kind = png.toString('latin1', p + 4, p + 8), body = png.subarray(p + 8, p + 8 + len);
    if (kind === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); depth = body[8]; type = body[9]; interlace = body[12]; }
    else if (kind === 'IDAT') idat.push(body);
    else if (kind === 'IEND') break;
    p += 12 + len;
  }
  if (depth !== 8 || interlace || (type !== 2 && type !== 6)) throw new Error(`unsupported PNG (bit depth ${depth}, color type ${type}, interlace ${interlace})`);
  const stream = Buffer.concat(idat);
  if (type === 2) return { width, height, data: stream };

  // RGBA: undo the PNG filters, flatten onto white, and filter again as RGB
  const raw = zlib.inflateSync(stream), stride = width * 4;
  const px = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? px[dst + x - 4] : 0, b = y ? px[dst + x - stride] : 0, c = x >= 4 && y ? px[dst + x - stride - 4] : 0;
      let pred = 0;
      if (f === 1) pred = a; else if (f === 2) pred = b; else if (f === 3) pred = (a + b) >> 1;
      else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[dst + x] = (raw[src + x] + pred) & 255;
    }
  }
  const rgb = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0, o = 0; y < height; y++) {
    rgb[o++] = 2;   // filter "Up": each byte minus the one above it
    for (let x = 0; x < width; x++) for (let ch = 0; ch < 3; ch++) {
      const at = (yy) => { const i = yy * stride + x * 4, al = px[i + 3]; return Math.round((px[i + ch] * al + 255 * (255 - al)) / 255); };
      rgb[o++] = (at(y) - (y ? at(y - 1) : 0)) & 255;
    }
  }
  return { width, height, data: zlib.deflateSync(rgb) };
}

const text = s => '<FEFF' + Buffer.from(s, 'utf16le').swap16().toString('hex').toUpperCase() + '>';   // a PDF text string, UTF-16BE

/* Write `file` with one page per PNG. Every page is pageWidth x pageHeight points and the image covers it. */
export function writeImagePdf(file, pngs, { pageWidth, pageHeight, title = '' }) {
  const fd = fs.openSync(file, 'w');
  try {
    let pos = 0;
    const offsets = [];   // offsets[n]: where object n starts
    const put = chunk => { const b = typeof chunk === 'string' ? Buffer.from(chunk, 'latin1') : chunk; fs.writeSync(fd, b); pos += b.length; };
    const obj = (n, body, stream) => {
      offsets[n] = pos;
      put(`${n} 0 obj\n${body}\n`);
      if (stream) { put('stream\n'); put(stream); put('\nendstream\n'); }
      put('endobj\n');
    };
    put('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
    const w = +pageWidth.toFixed(2), h = +pageHeight.toFixed(2);
    // 1 catalog, 2 page tree, 3 info, then for page i (from 0): 4+3i page, 5+3i contents, 6+3i image
    pngs.forEach((png, i) => {
      const page = 4 + 3 * i, img = pngToRgbStream(png);
      const draw = Buffer.from(`q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`, 'latin1');
      obj(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${page + 2} 0 R >> >> /Contents ${page + 1} 0 R >>`);
      obj(page + 1, `<< /Length ${draw.length} >>`, draw);
      obj(page + 2, `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8`
        + ` /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns ${img.width} >> /Length ${img.data.length} >>`, img.data);
    });
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, `<< /Type /Pages /Count ${pngs.length} /Kids [${pngs.map((_, i) => `${4 + 3 * i} 0 R`).join(' ')}] >>`);
    obj(3, `<< /Title ${text(title)} /Producer ${text('slide-maker')} >>`);
    const count = 4 + 3 * pngs.length, xref = pos;
    put(`xref\n0 ${count}\n0000000000 65535 f \n`);
    for (let n = 1; n < count; n++) put(String(offsets[n]).padStart(10, '0') + ' 00000 n \n');
    put(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  } finally { fs.closeSync(fd); }
}
