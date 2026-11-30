import sharp from 'sharp';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const projectRoot = path.resolve(import.meta.dirname, '..');
const svgPath = path.join(projectRoot, 'logo.svg');
const buildDir = path.join(projectRoot, 'build');
const sizes = [16, 24, 32, 48, 64, 128, 256];

const pngs = [];
for (const size of sizes) {
  const inner = Math.round(size * 0.86);
  const logo = await sharp(svgPath, { density: 384 })
    .resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .negate({ alpha: false })
    .png()
    .toBuffer();
  const radius = Math.round(size * 0.22);
  const background = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${radius}" ry="${radius}" fill="#00A1D6"/></svg>`,
  );
  const buffer = await sharp(background)
    .composite([{ input: logo, gravity: 'center' }])
    .png({ compressionLevel: 9 })
    .toBuffer();
  pngs.push({ size, buffer });
  console.log(`rendered ${size}x${size} ${buffer.length} bytes`);
}

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(pngs.length, 4);

const directory = Buffer.alloc(16 * pngs.length);
let offset = header.length + directory.length;
pngs.forEach((entry, index) => {
  const base = index * 16;
  directory.writeUInt8(entry.size >= 256 ? 0 : entry.size, base);
  directory.writeUInt8(entry.size >= 256 ? 0 : entry.size, base + 1);
  directory.writeUInt8(0, base + 2);
  directory.writeUInt8(0, base + 3);
  directory.writeUInt16LE(1, base + 4);
  directory.writeUInt16LE(32, base + 6);
  directory.writeUInt32LE(entry.buffer.length, base + 8);
  directory.writeUInt32LE(offset, base + 12);
  offset += entry.buffer.length;
});

await mkdir(buildDir, { recursive: true });
const icoPath = path.join(buildDir, 'icon.ico');
await writeFile(icoPath, Buffer.concat([header, directory, ...pngs.map((entry) => entry.buffer)]));
await writeFile(path.join(buildDir, 'icon-256.png'), pngs[pngs.length - 1].buffer);
console.log(`wrote ${icoPath}`);
