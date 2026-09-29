import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { validateImage } from '../lib/uploads';
test('rejects MIME spoofing and unsupported files', async () => {
  await assert.rejects(validateImage(new File(['not an image'], 'fake.jpg', { type: 'image/jpeg' })));
  await assert.rejects(validateImage(new File(['<svg/>'], 'test.svg', { type: 'image/svg+xml' })));
});
test('rejects empty, oversized and unreadably small images', async () => {
  await assert.rejects(validateImage(new File([], 'empty.jpg', { type: 'image/jpeg' })));
  await assert.rejects(validateImage(new File([new Uint8Array(4 * 1024 * 1024 + 1)], 'large.jpg', { type: 'image/jpeg' })));
  const tiny = await sharp({ create: { width: 100, height: 100, channels: 3, background: 'white' } }).jpeg().toBuffer();
  await assert.rejects(validateImage(new File([new Uint8Array(tiny)], 'tiny.jpg', { type: 'image/jpeg' })));
});
test('preserves original bytes and normalizes a valid photo without inventing a reading', async () => {
  const bytes = await sharp({ create: { width: 600, height: 400, channels: 3, background: 'white' } }).png().toBuffer();
  const image = await validateImage(new File([new Uint8Array(bytes)], 'valid.png', { type: 'image/png' }));
  assert.deepEqual(image.original, bytes);
  assert.equal(image.contentType, 'image/png');
  assert.equal((await sharp(image.normalized).metadata()).format, 'jpeg');
});
