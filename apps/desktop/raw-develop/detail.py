"""Conventional, scene-independent detail processing with bounded band memory."""
import numpy as np
from scipy.ndimage import gaussian_filter


def sharpening_gate(luma, mask):
    if not mask:
        return np.ones_like(luma)
    strength = np.abs(gaussian_filter(luma, .5) - gaussian_filter(luma, 1.6))
    return np.clip((strength - .045 * mask) / (.035 * mask), 0, 1)


def apply_detail(frame, settings, weights, preview_mask=False):
    strength = settings['sharpening'] / 150
    luminance = settings['luminance'] / 100
    color = settings['color'] / 100
    if not (strength or luminance or color or preview_mask):
        return
    radius = settings['radius']
    mask = settings['masking'] / 100
    detail = settings['sharpDetail'] / 100
    luma_detail = settings['luminanceDetail'] / 100
    contrast = settings['luminanceContrast'] / 100
    color_detail = settings['colorDetail'] / 100
    sigma_color = .55 + .02 * settings['colorSmoothness']
    # All filter neighborhoods, including both sequential luminance passes, fit in this halo.
    halo = 32
    previous = None
    for start in range(0, len(frame), 256):
        end = min(start + 256, len(frame))
        lo, hi = max(0, start - halo), min(len(frame), end + halo)
        pixels = frame[lo:hi].copy()
        if previous is not None:
            pixels[:start - lo] = previous
        previous = pixels[end - halo - lo:end - lo].copy() if end - lo >= halo else pixels[:end - lo].copy()
        rgb = pixels.astype(np.float32) / 255
        y = rgb @ weights
        if color and not preview_mask:
            chroma = rgb - y[..., None]
            smooth = gaussian_filter(chroma, (sigma_color, sigma_color, 0))
            edges = np.max(np.abs(chroma - smooth), axis=-1)
            mix = color / (1 + (3 + 35 * color_detail) * edges)
            rgb += (smooth - chroma) * mix[..., None]
        original = y
        if luminance:
            low = gaussian_filter(y, .65 + 1.35 * luminance)
            residual = y - low
            edge = 1 / (1 + (10 + 50 * luma_detail) * np.abs(residual))
            y = low + residual * (1 - luminance * edge * (1 - .65 * contrast))
        if preview_mask:
            matte = sharpening_gate(y, mask)
            frame[start:end] = np.rint(matte[start-lo:end-lo, :, None] * 255).astype(np.uint8)
            continue
        if strength:
            band = y - gaussian_filter(y, radius)
            gate = sharpening_gate(y, mask) if mask else 1
            y = y + band * (2 * strength) * gate * (.65 + .65 * detail)
        output = np.clip(rgb + (y - original)[..., None], 0, 1)
        frame[start:end] = np.rint(output[start-lo:end-lo] * 255).astype(np.uint8)
