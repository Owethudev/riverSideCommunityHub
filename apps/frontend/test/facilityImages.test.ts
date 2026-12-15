import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { facilityImages } from '../src/lib/facilityImages.ts';

test('each facility photo has a smaller WebP and an unchanged-format JPEG fallback', () => {
  assert.equal(facilityImages.size, 5);
  for (const [name, image] of facilityImages) {
    const webp = readFileSync(new URL(`../public${image.webp}`, import.meta.url));
    const jpeg = readFileSync(new URL(`../public${image.jpeg}`, import.meta.url));
    assert.equal(webp.toString('ascii', 0, 4), 'RIFF', name);
    assert.equal(webp.toString('ascii', 8, 12), 'WEBP', name);
    assert.equal(jpeg.readUInt16BE(0), 0xffd8, name);
    assert.ok(webp.length <= jpeg.length * 0.35, `${name}: photo should be at least 65% smaller`);
  }
});
