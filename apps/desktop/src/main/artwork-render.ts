import sharp from 'sharp';
import type { ArtworkLayer } from '@photoallisai/contracts';
import { artworkSvg } from '../shared/artwork-svg';

export async function rasterArtwork(layers: readonly ArtworkLayer[], width: number, height: number): Promise<Buffer> {
  return sharp(Buffer.from(artworkSvg(layers, width, height))).png().toBuffer();
}

export async function renderPhotoArtwork(file: string, layers: readonly ArtworkLayer[]): Promise<Buffer> {
  const photo = sharp(file);
  const { width, height } = await photo.metadata();
  if (!width || !height) throw new Error('无法读取画面尺寸');
  const overlay = await rasterArtwork(layers, width, height);
  return photo.composite([{ input: overlay }]).keepMetadata().jpeg({ quality: 95 }).toBuffer();
}
