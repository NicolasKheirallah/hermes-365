#!/usr/bin/env node
// Generates the Hermes 365 emblem (indigo rounded square + geometric "H")
// as raw RGBA PNGs without external dependencies.
import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function createEmblemPng(size) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const BRAND = [0x5b, 0x5f, 0xc7, 0xff];
  const WHITE = [255, 255, 255, 255];
  const radius = Math.floor(size / 4);
  const barW = Math.max(2, Math.floor(size / 6));
  const gap = Math.floor(size / 4);
  const x0 = Math.floor((size - (2 * barW + gap)) / 2);
  const top = Math.floor(size / 5);
  const bottom = size - top;
  const midY = Math.floor(size / 2);
  const barH = Math.max(2, Math.floor(size / 12));
  const rowLen = 1 + size * 4;
  const raw = Buffer.alloc(rowLen * size);
  const inRounded = (x, y) => {
    const cx = Math.min(Math.max(x, radius), size - 1 - radius);
    const cy = Math.min(Math.max(y, radius), size - 1 - radius);
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy <= radius * radius || (x >= radius && x < size - radius) || (y >= radius && y < size - radius);
  };
  const inH = (x, y) =>
    (x >= x0 && x < x0 + barW && y >= top && y < bottom) ||
    (x >= x0 + barW + gap && x < x0 + 2 * barW + gap && y >= top && y < bottom) ||
    (x >= x0 && x < x0 + 2 * barW + gap && y >= midY - Math.floor(barH / 2) && y <= midY + Math.floor(barH / 2));
  for (let y = 0; y < size; y++) {
    const rowStart = y * rowLen;
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      const color = !inRounded(x, y) ? [0, 0, 0, 0] : inH(x, y) ? WHITE : BRAND;
      raw[px] = color[0];
      raw[px + 1] = color[1];
      raw[px + 2] = color[2];
      raw[px + 3] = color[3];
    }
  }
  return Buffer.concat([sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", deflateSync(raw)), pngChunk("IEND", Buffer.alloc(0))]);
}

mkdirSync(resolve(root, "apps/web/public"), { recursive: true });
writeFileSync(resolve(root, "apps/teams/color.png"), createEmblemPng(192));
writeFileSync(resolve(root, "apps/teams/outline.png"), createEmblemPng(32));
writeFileSync(resolve(root, "apps/web/public/favicon.png"), createEmblemPng(64));
console.log("Generated apps/teams/color.png (192x192), apps/teams/outline.png (32x32), apps/web/public/favicon.png (64x64).");
