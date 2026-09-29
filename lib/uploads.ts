import sharp from 'sharp';
import { ApiError } from './server';
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export async function validateImage(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new ApiError(415, 'Use a JPEG, PNG or WebP photograph.');
  if (!file.size || file.size > MAX_IMAGE_BYTES) throw new ApiError(413, 'Photo must be smaller than 4 MB.');
  const original = Buffer.from(await file.arrayBuffer());
  try {
    const decoder = sharp(original, { limitInputPixels: 24000000, failOn: 'warning', animated: false });
    const metadata = await decoder.metadata();
    if (!metadata.format || !['jpeg', 'png', 'webp'].includes(metadata.format) || (metadata.pages ?? 1) > 1) throw new Error('Unsupported image');
    if (metadata.width! < 320 || metadata.height! < 320) throw new ApiError(400, 'Photo is too small to read the bottle and scale.');
    const normalized = await decoder.rotate().resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
    return { original, normalized, contentType: `image/${metadata.format}`, extension: metadata.format };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(415, 'This file is not a supported, readable photograph.');
  }
}
