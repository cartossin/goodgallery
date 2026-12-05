// The image map: the list of a build's photos, in gallery order, with each
// photo's size, written next to its atlas (atlas_<id>/_imagemap.bin). The
// viewer lays out the grid and the photo view from it, and finds a photo's
// cell in the atlas sheets by its index and shape.
//
// Format, little-endian (public/gallery.js loadImagemap reads it):
//   'GGMP'                  magic, 4 bytes
//   version     u16         2 (1 until 2.0.0-rc.4, below)
//   reserved    u16         0
//   count       u32         number of photos
//   widths      u16 x count the photo's width in pixels, as displayed (after its
//   heights     u16 x count EXIF orientation); 0 and 0 when a side is over
//                           65535: the size is then in the exception list
//   exceptions  u32         number of photos in the exception list
//               (u32 index, u32 width, u32 height) x exceptions
//   names                   count NUL-terminated UTF-8 names
// The size is exact, so a photo is drawn at its true aspect ratio; it costs
// 4 bytes a photo (12 more for the rare photo wider or taller than 65535).
// Version 1 had one u16 column instead of the two: the width the photo has
// at a height of 200, made from its 50 px high tile, so 1-4 % off.

import fsp from 'fs/promises';

const MAGIC = 'GGMP';
export const IMAGEMAP_VERSION = 2;
const HEADER_BYTES = 12;
const LARGEST_U16 = 65535;
const EXCEPTION_BYTES = 12;

export const IMAGEMAP_FILE = '_imagemap.bin';

// shapes[i]: { width, height } of images[i], whole pixels, at least 1.
export function encodeImagemap(images, shapes) {
  const count = images.length;
  const nameBytes = images.map(name => Buffer.from(name, 'utf8'));
  const exceptions = [];
  shapes.forEach((shape, index) => {
    if (shape.width > LARGEST_U16 || shape.height > LARGEST_U16) exceptions.push(index);
  });
  const namesStart = HEADER_BYTES + 4 * count + 4 + EXCEPTION_BYTES * exceptions.length;
  const buffer = Buffer.alloc(namesStart + nameBytes.reduce((sum, bytes) => sum + bytes.length + 1, 0));
  buffer.write(MAGIC, 0, 'ascii');
  buffer.writeUInt16LE(IMAGEMAP_VERSION, 4);
  buffer.writeUInt32LE(count, 8);
  const widthsStart = HEADER_BYTES, heightsStart = HEADER_BYTES + 2 * count;
  const exceptionSet = new Set(exceptions);
  shapes.forEach((shape, index) => {
    if (exceptionSet.has(index)) return;  // 0 x 0: see the exception list
    buffer.writeUInt16LE(shape.width, widthsStart + 2 * index);
    buffer.writeUInt16LE(shape.height, heightsStart + 2 * index);
  });
  let pos = HEADER_BYTES + 4 * count;
  buffer.writeUInt32LE(exceptions.length, pos);
  pos += 4;
  for (const index of exceptions) {
    buffer.writeUInt32LE(index, pos);
    buffer.writeUInt32LE(shapes[index].width, pos + 4);
    buffer.writeUInt32LE(shapes[index].height, pos + 8);
    pos += EXCEPTION_BYTES;
  }
  for (const bytes of nameBytes) {
    buffer.set(bytes, pos);
    pos += bytes.length + 1;  // and the NUL, already 0
  }
  return buffer;
}

export async function writeImagemap(file, images, shapes) {
  await fsp.writeFile(file + '.tmp', encodeImagemap(images, shapes));
  await fsp.rename(file + '.tmp', file);
}

// The exact sizes an image map records, as a Map name -> { width, height };
// null for a missing or unreadable file, and for version 1, whose widths are
// not exact.
export async function readImagemapShapes(file) {
  let buffer;
  try { buffer = await fsp.readFile(file); } catch { return null; }
  try { return decodeImagemapShapes(buffer); } catch { return null; }
}

function decodeImagemapShapes(buffer) {
  if (buffer.toString('ascii', 0, 4) !== MAGIC || buffer.readUInt16LE(4) !== IMAGEMAP_VERSION) return null;
  const count = buffer.readUInt32LE(8);
  const widthsStart = HEADER_BYTES, heightsStart = HEADER_BYTES + 2 * count;
  const shapes = new Array(count);
  for (let i = 0; i < count; i++) {
    shapes[i] = { width: buffer.readUInt16LE(widthsStart + 2 * i), height: buffer.readUInt16LE(heightsStart + 2 * i) };
  }
  let pos = HEADER_BYTES + 4 * count;
  const exceptionCount = buffer.readUInt32LE(pos);
  pos += 4;
  for (let e = 0; e < exceptionCount; e++, pos += EXCEPTION_BYTES) {
    shapes[buffer.readUInt32LE(pos)] = { width: buffer.readUInt32LE(pos + 4), height: buffer.readUInt32LE(pos + 8) };
  }
  const byName = new Map();
  for (let i = 0; i < count; i++) {
    const end = buffer.indexOf(0, pos);
    if (end < 0) return null;  // truncated
    byName.set(buffer.toString('utf8', pos, end), shapes[i]);
    pos = end + 1;
  }
  return byName;
}
