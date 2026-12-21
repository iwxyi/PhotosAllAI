import { z } from 'zod';

export const artworkPresets = {
  sticker: [{ id: 'sparkle', label: '星光' }, { id: 'heart', label: '爱心' }, { id: 'arrow', label: '箭头' }],
  effect: [{ id: 'vignette', label: '暗角' }, { id: 'leak', label: '暖光' }, { id: 'frame', label: '胶片边框' }]
} as const;

const position = {
  x: z.number().min(0).max(1), y: z.number().min(0).max(1),
  size: z.number().min(.03).max(.6)
};
const appearance = { id: z.uuid(), opacity: z.number().min(.05).max(1) };

export const artworkLayerSchema = z.discriminatedUnion('kind', [
  z.object({ ...appearance, ...position, kind: z.literal('text'),
    text: z.string().max(180), color: z.string().regex(/^#[0-9a-f]{6}$/i) }),
  z.object({ ...appearance, ...position, kind: z.literal('sticker'), preset: z.enum(['sparkle', 'heart', 'arrow']) }),
  z.object({ ...appearance, kind: z.literal('effect'), preset: z.enum(['vignette', 'leak', 'frame']) })
]);
export const artworkLayerLimit = 16;
export const artworkLayersSchema = z.array(artworkLayerSchema).max(artworkLayerLimit)
  .refine((layers) => new Set(layers.map(({ id }) => id)).size === layers.length);
export type ArtworkLayer = z.infer<typeof artworkLayerSchema>;
