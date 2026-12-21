import type { ArtworkLayer } from '@photoallisai/contracts';

const stickerShapes = {
  sparkle: '<path fill="#ffd36c" stroke="#fff3bc" stroke-width="3" d="M50 4Q56 38 92 50Q56 59 50 96Q42 60 8 50Q42 43 50 4Z"/><path fill="#fff2bf" d="M82 4q3 10 13 13-10 3-13 13-3-10-13-13Q79 14 82 4Z"/>',
  heart: '<path fill="#f46988" stroke="#ffe0e7" stroke-width="4" d="M50 87C39 77 6 57 6 33C6 10 35 6 50 25C65 6 94 10 94 33C94 57 61 77 50 87Z"/>',
  arrow: '<path fill="none" stroke="#fff2b1" stroke-width="9" stroke-linecap="round" stroke-linejoin="round" d="M10 76Q38 20 85 32M64 11L88 31L68 53"/>'
};

function escapeXml(value: string): string {
  const validXml = [...value].filter((character) => {
    const point = character.codePointAt(0)!;
    return point === 9 || point === 10 || point === 13 || (point >= 0x20 && point <= 0xd7ff)
      || (point >= 0xe000 && point <= 0xfffd) || point >= 0x10000;
  }).join('');
  return validXml.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]!);
}

export function artworkSvg(layers: readonly ArtworkLayer[], width: number, height: number): string {
  const unit = Math.min(width, height);
  const content = layers.map((layer, index) => {
    if (layer.kind === 'effect') {
      const id = `effect-${index}`;
      const fill = layer.preset === 'vignette'
        ? `<defs><radialGradient id="${id}" r="68%"><stop offset="42%" stop-color="#101017" stop-opacity="0"/><stop offset="100%" stop-color="#101017" stop-opacity=".92"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#${id})"/>`
        : layer.preset === 'leak'
          ? `<defs><linearGradient id="${id}" x1="0%" x2="100%" y1="0%" y2="80%"><stop stop-color="#ffc071" stop-opacity=".9"/><stop offset="32%" stop-color="#fa783f" stop-opacity=".5"/><stop offset="72%" stop-color="#ffb065" stop-opacity="0"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#${id})"/>`
          : `<path fill="none" stroke="#191616" stroke-width="${unit * .065}" d="M0 0H${width}V${height}H0Z"/><path fill="none" stroke="#fff4d2" stroke-opacity=".7" stroke-width="${unit * .003}" d="M${unit * .038} ${unit * .038}H${width - unit * .038}V${height - unit * .038}H${unit * .038}Z"/>`;
      return `<g opacity="${layer.opacity}">${fill}</g>`;
    }
    const x = layer.x * width;
    const y = layer.y * height;
    const size = layer.size * unit;
    if (layer.kind === 'sticker') {
      return `<svg x="${x - size / 2}" y="${y - size / 2}" width="${size}" height="${size}" viewBox="0 0 100 100" opacity="${layer.opacity}">${stickerShapes[layer.preset]}</svg>`;
    }
    const lines = layer.text.split(/\r?\n/);
    return `<g opacity="${layer.opacity}" fill="${layer.color}" font-family="Arial, PingFang SC, Microsoft YaHei, Noto Sans CJK SC, sans-serif" font-size="${size}" font-weight="bold" text-anchor="middle" xml:space="preserve">${lines.map((line, row) =>
      `<text x="${x}" y="${y + size * (.34 + (row - (lines.length - 1) / 2) * 1.18)}">${escapeXml(line)}</text>`).join('')}</g>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${content}</svg>`;
}
