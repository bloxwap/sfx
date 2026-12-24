import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { constants, crc32, deflate, inflate } from 'node:zlib';
import { readOgFont } from '@bloxwap/hig/og-fonts/node';
import { tokens } from '@bloxwap/hig/tokens';
import { ImageResponse } from 'next/og';
import { socialImageSize } from './social';

const inflateAsync = promisify(inflate);
const deflateAsync = promisify(deflate);
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// The glass artwork and wordmark are baked once. Each route supplies its own copy at build time.
const assets = Promise.all([
  readOgFont('BloxwapSans-Bold.ttf'),
  readOgFont('BloxwapSans-Black.ttf'),
  readFile(join(process.cwd(), 'assets', 'og', 'glass.jpg')).then(
    (bytes) => 'data:image/jpeg;base64,' + bytes.toString('base64'),
  ),
]);

function clamp(text: string, max: number) {
  const points = [...text.trim()];
  return points.length > max
    ? points
        .slice(0, max - 1)
        .join('')
        .trimEnd() + '…'
    : text.trim();
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const buf = Buffer.allocUnsafe(12 + data.length);
  buf.writeUInt32BE(data.length, 0);
  buf.write(type, 4, 4, 'ascii');
  data.copy(buf, 8);
  buf.writeUInt32BE(crc32(buf.subarray(4, 8 + data.length)) >>> 0, 8 + data.length);
  return buf;
}

/** Losslessly strips a constant opaque alpha channel (RGBA32 -> RGB24) and recompresses IDAT with Paeth + zlib Z_FILTERED. */
async function optimizeOpaquePng(png: Buffer): Promise<Buffer> {
  if (png.length < 33 || !png.subarray(0, 8).equals(PNG_SIGNATURE)) return png;
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let compression = 0;
  let filterMethod = 0;
  let interlace = 0;
  const idats: Buffer[] = [];
  while (pos + 12 <= png.length) {
    const len = png.readUInt32BE(pos);
    if (pos + 12 + len > png.length) return png;
    const type = png.toString('ascii', pos + 4, pos + 8);
    const data = png.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === 'IHDR' && len === 13) {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8]!;
      colorType = data[9]!;
      compression = data[10]!;
      filterMethod = data[11]!;
      interlace = data[12]!;
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }
  if (!width || !height || bitDepth !== 8 || colorType !== 6 || compression !== 0 || filterMethod !== 0 || interlace !== 0 || !idats.length) {
    return png;
  }
  const rgbaStride = width * 4;
  const rgbStride = width * 3;
  const raw = await inflateAsync(Buffer.concat(idats));
  if (raw.length !== height * (1 + rgbaStride)) return png;

  const prevRgba = new Uint8Array(rgbaStride);
  const currRgba = new Uint8Array(rgbaStride);
  const prevRgb = new Uint8Array(rgbStride);
  const currRgb = new Uint8Array(rgbStride);
  const filtered = Buffer.allocUnsafe(height * (1 + rgbStride));

  for (let y = 0; y < height; y++) {
    const rowOff = y * (1 + rgbaStride);
    const filter = raw[rowOff]!;
    if (filter > 4) return png;
    for (let x = 0; x < rgbaStride; x++) {
      const byte = raw[rowOff + 1 + x]!;
      const a = x >= 4 ? currRgba[x - 4]! : 0;
      const b = prevRgba[x]!;
      const c = x >= 4 ? prevRgba[x - 4]! : 0;
      let val = byte;
      if (filter === 1) val = (byte + a) & 0xff;
      else if (filter === 2) val = (byte + b) & 0xff;
      else if (filter === 3) val = (byte + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (byte + paeth(a, b, c)) & 0xff;
      currRgba[x] = val;
    }
    for (let i = 0, j = 0; i < rgbaStride; i += 4, j += 3) {
      if (currRgba[i + 3] !== 255) return png;
      currRgb[j] = currRgba[i]!;
      currRgb[j + 1] = currRgba[i + 1]!;
      currRgb[j + 2] = currRgba[i + 2]!;
    }
    const outOff = y * (1 + rgbStride);
    filtered[outOff] = 4;
    for (let x = 0; x < rgbStride; x++) {
      const a = x >= 3 ? currRgb[x - 3]! : 0;
      const b = prevRgb[x]!;
      const c = x >= 3 ? prevRgb[x - 3]! : 0;
      filtered[outOff + 1 + x] = (currRgb[x]! - paeth(a, b, c)) & 0xff;
    }
    prevRgba.set(currRgba);
    prevRgb.set(currRgb);
  }

  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = await deflateAsync(filtered, { level: 6, strategy: constants.Z_FILTERED });
  const optimized = Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  return optimized.length < png.length ? optimized : png;
}

export async function renderSocialCard(options: {
  title: string;
  description: string;
  category: string;
  home?: boolean;
}): Promise<Response> {
  const [bold, black, image] = await assets;
  const title = clamp(options.title, 66);
  const accent = '#45c9ff';
  const longest = Math.max(...title.split(/\s+/).map((word) => word.length));
  const size = Math.min(
    title.length <= 14 ? 108 : title.length <= 33 ? 81 : title.length <= 46 ? 68 : 57,
    Math.max(42, Math.floor(1040 / longest)),
  );
  const description = clamp(options.description, 130);
  const response = new ImageResponse(
    <div
      style={{
        display: 'flex',
        width: '100%',
        height: '100%',
        color: tokens.colors.text.srgb,
        fontFamily: 'Bloxwap Sans',
        background: tokens.colors.background.srgb,
      }}
    >
      <img alt="" src={image} width={1200} height={630} style={{ position: 'absolute', top: 0, left: 0 }} />
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          position: 'absolute',
          top: 128,
          left: 60,
          width: 598,
          height: 460,
          justifyContent: 'center',
        }}
      >
        {!options.home && (
          <div style={{ color: accent, fontSize: 23, fontWeight: 700, letterSpacing: 2, marginBottom: 18 }}>
            {options.category.toUpperCase()}
          </div>
        )}
        <div
          style={{
            fontSize: size,
            lineHeight: 1.04,
            letterSpacing: -1.5,
            fontWeight: 900,
            lineClamp: 3,
            wordBreak: 'break-word',
          }}
        >
          {title}
        </div>
        <div style={{ marginTop: 24, color: '#c5c6c8', fontSize: 28, fontWeight: 700, lineHeight: 1.24, lineClamp: 4 }}>
          {description}
        </div>
      </div>
    </div>,
    {
      ...socialImageSize,
      fonts: [
        { name: 'Bloxwap Sans', data: bold, weight: 700 },
        { name: 'Bloxwap Sans', data: black, weight: 900 },
      ],
    },
  );
  const rawPng = Buffer.from(await response.arrayBuffer());
  const optimized = await optimizeOpaquePng(rawPng);
  return new Response(new Uint8Array(optimized), { headers: { 'Content-Type': 'image/png' } });
}
