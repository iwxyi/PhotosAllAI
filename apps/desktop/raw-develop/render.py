"""Local photo editor worker. The desktop process supplies catalog paths and validated settings."""
from collections import OrderedDict
import io
import json
import re
import sys
from pathlib import Path

import lensfunpy as lf
import numpy as np
import rawpy
from PIL import Image, ImageCms, ImageOps
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter, map_coordinates
from skimage.color import hsv2rgb, lab2rgb, rgb2hsv, rgb2lab

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from detail import apply_detail
from film import render_film
from geometry import Framing
from masks import MaskRaster, SCENE_LABELS, available_regions, scene_prediction, semantic_prediction, semantic_regions

PROFILE = ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB'))
CALIBRATION = json.loads((ROOT / 'eos-r6-mark-ii.json').read_text())
PARAMS = np.array(CALIBRATION['parameters'], dtype=np.float32)
CURVE = PchipInterpolator(CALIBRATION['curve_nodes'], np.r_[0, PARAMS[:6], 100])
CHROMA = PARAMS[6:].reshape(4, 2)
WEIGHTS = np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
RAW_EXPOSURE_OFFSET = 0.65
LENS_DB = lf.Database(paths=[str(ROOT / 'canon-rf.xml')], load_bundled=False, load_common=False)
PREVIEW_EDGE = 1500
DRAFT_EDGE = 900
COMPLEX_DRAFT_EDGE = 640
PREVIEW_CACHE_SIZE = 4
TONE_LEVELS = np.linspace(0, 1, 4097, dtype=np.float32)
CURVE_LEVELS = np.linspace(0, 1, 256, dtype=np.float32)
HSL_COLORS = ('red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta')
HSL_HUES = np.array([0, 30, 60, 120, 180, 240, 275, 315, 360], dtype=np.float32) / 360
HSL_KEYS = ('hue', 'saturation', 'lightness')


def normalized(name):
    return re.sub(r'[^a-z0-9]', '', name.lower().removeprefix('canon '))


def resize_linear(image, edge=PREVIEW_EDGE):
    height, width = image.shape[:2]
    if max(height, width) <= edge:
        return image
    size = tuple(round(length * edge / max(width, height)) for length in (width, height))
    return np.stack([np.asarray(Image.fromarray(image[..., channel]).resize(size, Image.Resampling.BOX))
                     for channel in range(3)], axis=-1)


def denoise_band(linear, amount):
    y = linear @ WEIGHTS
    smooth = gaussian_filter(y, 0.72)
    scale = 0.0013 + 0.033 * np.sqrt(np.maximum(y, 0.001))
    edge = np.exp(-0.5 * ((y - smooth) / scale)**2)
    result = linear + (0.38 * amount * edge * (smooth - y))[..., None]
    for channel in (0, 2):
        color = linear[..., channel] - linear[..., 1]
        result[..., channel] += 0.86 * amount * edge * (gaussian_filter(color, 1.15) - color)
    return np.maximum(result, 0)


def denoise(linear, iso):
    amount = np.clip(np.log2(max(iso, 1) / 1600) / 3.3, 0, 1)
    if amount == 0:
        return
    # Ten pixels of overlap preserve the filter's neighborhood between bands.
    previous = None
    for start in range(0, len(linear), 256):
        lo = max(0, start - 10)
        hi = min(len(linear), start + 266)
        end = min(len(linear), start + 256)
        band = linear[lo:hi].copy()
        if previous is not None:
            band[:start - lo] = previous
        previous = linear[max(lo, end - 10):end].copy()
        linear[start:end] = denoise_band(band, amount)[start - lo:end - lo]


def optics(linear, info):
    camera, lens = info.get('cameraModel', ''), info.get('lensModel', '')
    focal, aperture = info.get('focalLength'), info.get('aperture')
    if not camera or not lens or not focal or not aperture:
        return linear, False
    cameras = LENS_DB.find_cameras('Canon', camera)
    if len(cameras) != 1 or normalized(cameras[0].model) != normalized(camera):
        return linear, False
    matches = [candidate for candidate in LENS_DB.find_lenses(cameras[0], None, lens)
               if normalized(candidate.model) == normalized(lens)]
    if len(matches) != 1:
        return linear, False
    height, width = linear.shape[:2]
    modifier = lf.Modifier(matches[0], cameras[0].crop_factor, width, height)
    flags = lf.ModifyFlags
    modifier.initialize(focal, aperture, info.get('focusDistance', 10), pixel_format=np.float32,
                        flags=flags.DISTORTION | flags.SCALE | flags.TCA | flags.VIGNETTING)
    corrected = modifier.apply_color_modification(linear)
    output = np.empty_like(linear)
    for y in range(0, height, 128):
        count = min(128, height - y)
        coords = modifier.apply_subpixel_geometry_distortion(yu=y, width=width, height=count)
        if coords is None:
            return linear, bool(corrected)
        for channel in range(3):
            sx, sy = np.moveaxis(coords[..., channel, :], -1, 0)
            output[y:y + count, :, channel] = map_coordinates(
                linear[..., channel], [sy, sx], order=1, mode='nearest', prefilter=False)
    return output, True


def source_pixels(request, edge=None):
    draft = bool(request.get('draft') and not request.get('exportPath'))
    edge = edge or (DRAFT_EDGE if draft else PREVIEW_EDGE)
    if request['raw']:
        with rawpy.imread(request['path']) as raw:
            flip = raw.sizes.flip
            pixels = raw.postprocess(gamma=(1, 1), use_camera_wb=True, output_bps=16,
                                     no_auto_bright=True, user_flip=0,
                                     highlight_mode=rawpy.HighlightMode.Blend, half_size=draft)
        linear = pixels.astype(np.float32)
        del pixels
        linear /= 65535
        denoise(linear, request['info'].get('iso', 100))
        if not request.get('exportPath'):
            linear = resize_linear(linear, edge)
        linear, calibrated = optics(linear, request['info'])
        turns = {3: 2, 5: 1, 6: -1}.get(flip, 0)
        return np.rot90(linear, turns), calibrated
    if Path(request['path']).suffix.lower() in ('.heic', '.heif'):
        from pillow_heif import register_heif_opener
        register_heif_opener()
    with Image.open(request['path']) as source:
        if draft and source.format == 'JPEG':
            source.draft('RGB', (edge, edge))
        image = read_rgb_image(source)
        if not request.get('exportPath'):
            image.thumbnail((edge, edge), Image.Resampling.LANCZOS)
        rgb = np.asarray(image, dtype=np.float32) / 255
    return srgb_to_linear(rgb), False


def read_rgb_image(source):
    oriented = ImageOps.exif_transpose(source)
    alpha = oriented.convert('RGBA').getchannel('A') if 'A' in oriented.getbands() or 'transparency' in oriented.info else None
    image = oriented
    if icc := oriented.info.get('icc_profile'):
        if image.mode not in ('RGB', 'CMYK', 'L'):
            image = image.convert('RGB')
        image = ImageCms.profileToProfile(image, io.BytesIO(icc), PROFILE, outputMode='RGB')
    else:
        image = image.convert('RGB')
    if alpha is not None:
        image = Image.composite(image, Image.new('RGB', image.size, 'white'), alpha)
    return image


def srgb_to_linear(rgb):
    return np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055)**2.4)


def linear_to_srgb(linear):
    return np.where(linear <= 0.0031308, linear * 12.92,
                    1.055 * linear**(1 / 2.4) - 0.055)


def smoothstep(level, start, end):
    position = np.clip((level - start) / (end - start), 0, 1)
    return position**2 * (3 - 2 * position)


def region(level, start, end):
    position = np.clip((level - start) / (end - start), 0, 1)
    return np.sin(np.pi * position)**2


def lighting_curve(edit):
    contrast, highlights, shadows, whites, blacks = (
        edit[key] / 100 for key in ('contrast', 'highlights', 'shadows', 'whites', 'blacks')
    )
    if not any((contrast, highlights, shadows, whites, blacks)):
        return None
    # Each stage preserves tone order. Compose on equally spaced perceptual levels, once per render.
    level = TONE_LEVELS - 0.7 * contrast * np.sin(2 * np.pi * TONE_LEVELS) / (2 * np.pi)
    level += 0.12 * shadows * region(level, 0, 0.58)
    level += 0.13 * highlights * region(level, 0.42, 1)
    level += 0.18 * whites * smoothstep(level, 0.63, 1)
    level += 0.13 * blacks * (1 - smoothstep(level, 0, 0.38))
    return level


def apply_lighting(linear, curve):
    luminance = linear @ WEIGHTS
    level = linear_to_srgb(luminance)
    # Extend above display white before the final clamp, so reducing whites can use available headroom.
    adjusted = np.interp(level, TONE_LEVELS, curve).astype(np.float32)
    adjusted += np.maximum(level - 1, 0)
    target = srgb_to_linear(np.maximum(adjusted, 0))
    # Scale in linear RGB, with a small neutral lift for black inputs.
    divisor = np.maximum(luminance, 1e-6)
    scale = target / divisor
    lift = (divisor - luminance) * scale
    return linear * scale[..., None] + lift[..., None]


def camera_grade(rgb):
    lab = rgb2lab(rgb)
    level = lab[..., 0] / 100
    lab[..., 1:] = np.stack((lab[..., 1], lab[..., 2], level, level * (1 - level)), axis=-1) @ CHROMA
    lab[..., 0] = CURVE(lab[..., 0])
    return lab2rgb(lab)


def style(rgb, adjustment, raw):
    preset = adjustment['preset']
    if preset == 'none':
        return rgb
    lab = rgb2lab(rgb)
    light, a, b = np.moveaxis(lab, -1, 0)
    aim = lab.copy()
    if preset == 'warm':
        curve = [7, 19, 51, 80, 99] if raw else [5, 22, 49, 75, 98]
        warmth = np.clip((light - 15) / 65, 0, 1)
        aim[..., 0] = np.interp(light, [0, 25, 50, 75, 100], curve)
        aim[..., 1] = a * (0.90 if raw else 0.94) + (1.5 if raw else 0.7)
        aim[..., 2] = b * (0.89 if raw else 0.90) + warmth * (7 if raw else 3.5)
    else:
        aim[..., 1:] = 0
        aim[..., 0] = np.interp(light, [0, 25, 50, 75, 100], [0, 20, 50, 81, 100])
    return lab2rgb(lab + adjustment['strength'] * (aim - lab))


def apply_curves(rgb, luts):
    return np.stack([np.interp(rgb[..., channel], CURVE_LEVELS, lut).astype(np.float32)
                     for channel, lut in enumerate(luts)], axis=-1)


def apply_basic_color(rgb, settings):
    saturation, vibrance = settings['saturation'] / 100, settings['vibrance'] / 100
    gray = (rgb @ WEIGHTS)[..., None]
    strength = 1 + saturation
    if vibrance:
        peak = rgb.max(axis=2)
        chroma = (peak - rgb.min(axis=2)) / np.maximum(peak, 1e-6)
        red, green, blue = np.moveaxis(rgb, -1, 0)
        # Reduce the change on warm, already colorful pixels.
        warm = (red > green) & (green > blue) & ((red - green) < 2.5 * (green - blue))
        bias = (1 - .65 * chroma) * np.where(warm, .55, 1)
        strength = strength * (1 + vibrance * bias[..., None])
    return np.clip(gray + (rgb - gray) * strength, 0, 1)


def hsl_offsets(hsl):
    if not hsl:
        return None
    offsets = np.array([[hsl.get(color, {}).get(key, 0) for key in HSL_KEYS]
                        for color in HSL_COLORS], dtype=np.float32) / 100
    return np.concatenate((offsets, offsets[:1]), axis=0) if offsets.any() else None


def apply_hsl(rgb, offsets):
    # Interpolate the eight ranges on the hue circle; red wraps across 360°.
    hsv = rgb2hsv(rgb)
    hue, sat, value = np.moveaxis(hsv, -1, 0)
    segment = np.searchsorted(HSL_HUES, hue, side='right') - 1
    segment = np.clip(segment, 0, len(HSL_HUES) - 2)
    fraction = (hue - HSL_HUES[segment]) / (HSL_HUES[segment + 1] - HSL_HUES[segment])
    mixed = fraction**2 * (3 - 2 * fraction)
    chroma = value * sat
    weight = smoothstep(chroma, 0.004, 0.08)

    def adjust(index):
        amount = offsets[segment, index]
        return (amount + (offsets[segment + 1, index] - amount) * mixed) * weight

    light = value - chroma / 2
    extent = 1 - np.abs(2 * light - 1)
    saturation = np.divide(chroma, extent, out=np.zeros_like(chroma), where=extent > 0)
    shift, saturation_change, light_change = (adjust(i) for i in range(3))
    saturation = np.clip(saturation + saturation_change * np.where(saturation_change > 0, 1 - saturation, saturation), 0, 1)
    light = np.clip(light + 0.70 * light_change * np.where(light_change > 0, 1 - light, light), 0, 1)
    chroma = (1 - np.abs(2 * light - 1)) * saturation
    value = light + chroma / 2
    new_hsv = np.stack(((hue + shift / 6) % 1,
                         np.divide(chroma, value, out=np.zeros_like(chroma), where=value > 0),
                         value), axis=-1)
    result = hsv2rgb(new_hsv)
    return np.where(((shift != 0) | (saturation_change != 0) | (light_change != 0))[..., None], result, rgb)


def clipping_preview(pixels, diagnostic):
    if diagnostic == 'whites':
        return (pixels == 255).astype(np.uint8) * 255
    if diagnostic == 'blacks':
        return (pixels != 0).astype(np.uint8) * 255
    highlights = (pixels == 255).any(axis=-1)
    shadows = (pixels == 0).any(axis=-1)
    warning = np.stack((highlights, np.zeros_like(highlights), shadows), axis=-1).astype(np.uint8) * 255
    return np.where((highlights | shadows)[..., None], warning, pixels)


def composite_mask(frame, matte, candidate, protect):
    # Protection retains every pixel touched by the selection, including soft edges.
    linear_lut = None if protect else srgb_to_linear(CURVE_LEVELS)
    for start in range(0, len(frame), 256):
        base = frame[start:start + 256]
        replacement = candidate[start:start + 256]
        selection = matte[start:start + 256]
        if protect:
            np.copyto(base, replacement, where=(selection == 0)[..., None])
        else:
            alpha = selection[..., None] / np.float32(255)
            mixed = linear_lut[base] * (1 - alpha) + linear_lut[replacement] * alpha
            wide = np.rint(np.clip(linear_to_srgb(mixed), 0, 1) * 255).astype(np.uint8)
            np.copyto(base, wide, where=(alpha > 0) & (alpha < 1))
            np.copyto(base, replacement, where=alpha == 1)
    return frame


def has_local_edit(mask):
    return mask['enabled'] and (mask['exposure'] or any(mask.get('local', {}).values()))


def prepare_generation_images(image, matte, files, protect):
    if not np.any(matte) or np.all(matte):
        raise RuntimeError('GENERATION_MASK_REQUIRES_FOREGROUND_AND_BACKGROUND')
    image = Image.fromarray(image)
    image.thumbnail((1536, 1536), Image.Resampling.LANCZOS)
    image.save(files['input'], 'JPEG', quality=93, subsampling=0, icc_profile=PROFILE.tobytes())
    selection = Image.fromarray(np.where(matte > 0, 255, 0).astype(np.uint8))
    scaled = selection.resize(image.size, Image.Resampling.BOX).point(lambda value: 255 if value else 0)
    alpha = scaled if protect else ImageOps.invert(scaled)
    if alpha.getextrema() != (0, 255):
        raise RuntimeError('GENERATION_MASK_REQUIRES_FOREGROUND_AND_BACKGROUND')
    native_mask = Image.new('RGBA', image.size)
    native_mask.putalpha(alpha)
    native_mask.save(files['nativeMask'], compress_level=1)
    ImageOps.invert(alpha).convert('RGB').save(files['guide'], compress_level=1)


def develop_candidate(path, size, tolerate_rounding=False):
    with Image.open(path) as candidate:
        if 'A' in candidate.getbands() or 'transparency' in candidate.info:
            alpha = candidate.convert('RGBA').getchannel('A')
            if alpha.getextrema() != (255, 255):
                raise RuntimeError('候选图需为不透明的照片。')
        candidate = read_rgb_image(candidate)
        width, height = size
        mismatch = abs(candidate.width * height - candidate.height * width)
        if mismatch > (width * candidate.height * .01 if tolerate_rounding else 0):
            raise RuntimeError('GENERATION_MASK_ASPECT_MISMATCH' if tolerate_rounding else '候选图的宽高比需与当前显影一致。')
        if candidate.size != size:
            candidate = candidate.resize(size, Image.Resampling.LANCZOS)
        return np.asarray(candidate)


def composite_generation_snapshot(request):
    with Image.open(request['path']) as source, Image.open(request['overlayPath']) as overlay:
        frame = np.array(source.convert('RGB'))
        matte = np.asarray(overlay.getchannel('A'))
    candidate = develop_candidate(request['candidatePath'], (frame.shape[1], frame.shape[0]), tolerate_rounding=True)
    for start in range(0, len(frame), 256):
        end = start + 256
        base = frame[start:end]
        selection = matte[start:end]
        protect_mask = request['protectMask']
        protected = selection > 0 if protect_mask else selection == 0
        original_pixels = base[protected]
        composite_mask(base, selection, candidate[start:end], protect_mask)
        if not np.array_equal(base[protected], original_pixels):
            raise RuntimeError('GENERATION_MASK_PROTECTION_FAILED')
    output = Image.fromarray(frame)
    output.save(request['exportPath'], 'PNG', compress_level=1, icc_profile=PROFILE.tobytes())
    return {'width': output.width, 'height': output.height, 'optics': False}


def render(linear, request, prediction=None, scene=None):
    edit = request['adjustments']
    raw = request['raw']
    tuned = raw and normalized(request['info'].get('cameraModel', '')) in ('eosr6m2', 'eosr6markii')
    warmth, tint = edit['temperature'], edit['tint']
    gains = 2**np.array([edit['exposure'] + .32 * warmth + .12 * tint,
                         edit['exposure'] - .13 * tint,
                         edit['exposure'] - .32 * warmth + .12 * tint], dtype=np.float32)
    film = edit.get('film')
    print_rgb = (render_film(linear, film, request.get('filmDirectory'), gains, RAW_EXPOSURE_OFFSET if raw else 0)
                 if film else None)
    curve = lighting_curve(edit)
    curve_luts = request.get('curveLuts')
    hsl = hsl_offsets(edit.get('hsl'))
    basic_color = edit.get('color')
    masks = []
    for mask in edit.get('masks', []):
        if not has_local_edit(mask):
            continue
        local = mask.get('local', {})
        warmth = local.get('temperature', 0) / 100
        tint = local.get('tint', 0) / 100
        white_balance = None if not (warmth or tint) else np.array(
            [.32 * warmth + .12 * tint, -.13 * tint, -.32 * warmth + .12 * tint], dtype=np.float32)
        tone = lighting_curve({key: local.get(key, 0) for key in ('contrast', 'highlights', 'shadows', 'whites', 'blacks')})
        masks.append((mask, white_balance, tone, local.get('saturation', 0) / 100))
    overlay = next((mask for mask in edit.get('masks', []) if mask['id'] == request.get('overlayMaskId')), None)
    raster = MaskRaster(linear, WEIGHTS, prediction, scene)
    matte = np.empty(linear.shape[:2], dtype=np.uint8) if overlay is not None else None
    diagnostic = request.get('diagnostic')
    frame = np.empty(linear.shape, dtype=np.uint8)
    for start in range(0, len(linear), 256):
        band = (np.maximum(linear[start:start + 256] * gains, 0) if print_rgb is None
                else srgb_to_linear(print_rgb[start:start + 256].astype(np.float32) / 65535))
        local_tone = []
        if masks or overlay is not None:
            local_ev = np.zeros(band.shape[:2], dtype=np.float32)
            local_wb = None
            for mask, white_balance, tone, saturation in masks:
                weight = raster.weight(mask, start, len(band))
                local_ev += mask['exposure'] * weight
                if white_balance is not None:
                    if local_wb is None:
                        local_wb = np.zeros_like(band)
                    local_wb += weight[..., None] * white_balance
                if tone is not None or saturation:
                    local_tone.append((weight[..., None], tone, saturation))
                if mask is overlay:
                    matte[start:start + len(band)] = np.rint(weight * 255).astype(np.uint8)
            if overlay is not None and not has_local_edit(overlay):
                weight = raster.weight(overlay, start, len(band))
                matte[start:start + len(band)] = np.rint(weight * 255).astype(np.uint8)
            if masks:
                ev = local_ev[..., None]
                if local_wb is not None:
                    ev = ev + local_wb
                band *= np.exp2(np.clip(ev, -8, 8))
        if raw and print_rgb is None:
            band *= 2**RAW_EXPOSURE_OFFSET
            band = band / (1 + .55 * band)
        if curve is not None:
            band = apply_lighting(band, curve)
        for weight, tone, _ in local_tone:
            if tone is not None:
                band += weight * (apply_lighting(band, tone) - band)
        rgb = np.clip(linear_to_srgb(band), 0, 1)
        if tuned and print_rgb is None:
            rgb = camera_grade(rgb)
        for weight, _, saturation in local_tone:
            if saturation:
                neutral = (rgb @ WEIGHTS)[..., None]
                rgb = np.clip(rgb + (rgb - neutral) * (weight * saturation), 0, 1)
        if hsl is not None:
            rgb = apply_hsl(rgb, hsl)
        if curve_luts is not None:
            rgb = apply_curves(rgb, curve_luts)
        rgb = style(rgb, edit, raw)
        if basic_color and any(basic_color.values()):
            rgb = apply_basic_color(rgb, basic_color)
        pixels = np.rint(rgb * 255).astype(np.uint8)
        frame[start:start + 256] = pixels
    if edit.get('detail'):
        apply_detail(frame, edit['detail'], WEIGHTS, preview_mask=diagnostic == 'sharpMask')
    elif diagnostic == 'sharpMask':
        frame.fill(255)
    if diagnostic and diagnostic != 'sharpMask':
        for start in range(0, len(frame), 256):
            frame[start:start + 256] = clipping_preview(frame[start:start + 256], diagnostic)
    geometry = edit.get('geometry')
    if geometry and (geometry['turns'] or geometry['angle'] or geometry['flipX'] or geometry['flipY']
                     or geometry['crop']['width'] < 1 or geometry['crop']['height'] < 1):
        framing = Framing(frame.shape[1], frame.shape[0], geometry, request.get('editCrop', False))
        request['_frame'] = framing.frame()
        frame = np.array(framing.transform(Image.fromarray(frame)))
        if matte is not None:
            matte = np.asarray(framing.transform(Image.fromarray(matte), matte=True))
    if request.get('candidatePath'):
        if matte is None:
            raise RuntimeError('要用于合成的蒙版不存在。')
        if not np.any(matte):
            raise RuntimeError('所选蒙版为空，请检查选区后重试。')
        candidate = develop_candidate(request['candidatePath'], (frame.shape[1], frame.shape[0]))
        return Image.fromarray(composite_mask(frame, matte, candidate, request['protectMask']))
    if matte is not None:
        if request.get('generationInputs'):
            prepare_generation_images(frame, matte, request['generationInputs'], request['protectMask'])
        overlay_image = Image.new('RGBA', (frame.shape[1], frame.shape[0]))
        overlay_image.putalpha(Image.fromarray(matte))
        overlay_image.save(request['overlayPath'], compress_level=1)
    return Image.fromarray(frame)


def main():
    # Export always decodes from the source at full size. Keep a small LRU for interactive proxies.
    proxies = OrderedDict()
    for message in sys.stdin:
        request = json.loads(message)
        try:
            if request.get('composeSnapshot'):
                print(json.dumps(composite_generation_snapshot(request)), flush=True)
                continue
            request['info'] = {key: value for key, value in (request.get('info') or {}).items() if value is not None}
            version = (request['path'], request['modifiedAt'], request['sizeBytes'], request.get('changeTime'))
            export = request.get('exportPath')
            draft = bool(request.get('draft') and not export)
            saved_masks = request['adjustments'].get('masks', [])
            if draft:
                edge = COMPLEX_DRAFT_EDGE if sum(map(has_local_edit, saved_masks)) >= 3 else DRAFT_EDGE
            else:
                edge = PREVIEW_EDGE
            key = (version, edge)
            full_key = (version, PREVIEW_EDGE)
            if draft and not export and (request.get('detectRegions') or request.get('overlayMaskId')) and full_key not in proxies:
                # Keep the geometry and semantic model input of the quality preview during a mask drag.
                source, calibrated = source_pixels({**request, 'draft': False})
                proxies[full_key] = (source, calibrated, {})
                del source
                if len(proxies) > PREVIEW_CACHE_SIZE:
                    proxies.popitem(last=False)
            if export:
                linear, calibrated = source_pixels(request)
                predictions = {}
            elif key in proxies:
                linear, calibrated, predictions = proxies[key]
                proxies.move_to_end(key)
            else:
                if draft and full_key in proxies:
                    source, calibrated, predictions = proxies[full_key]
                    proxies.move_to_end(full_key)
                    linear = resize_linear(source, edge)
                    del source
                else:
                    linear, calibrated = source_pixels(request, edge)
                    predictions = {}
                proxies[key] = (linear, calibrated, predictions)
                if len(proxies) > PREVIEW_CACHE_SIZE:
                    proxies.popitem(last=False)
            if request.get('warm'):
                print(json.dumps({'width': linear.shape[1], 'height': linear.shape[0], 'optics': calibrated}), flush=True)
                del linear
                continue
            failed_regions = set()
            warnings = []
            selected_regions = set().union(*(semantic_regions(mask) for mask in saved_masks
                if mask['id'] == request.get('overlayMaskId') or has_local_edit(mask)))
            scene_regions = set(SCENE_LABELS)
            person_regions = {'person', 'background', 'face', 'body', 'hair', 'clothes'}
            prediction_frame = None
            # Warm previews reuse the prediction when only sliders or selected regions change.
            models = (('person', person_regions, semantic_prediction, request.get('semanticModel')),
                      ('scene', scene_regions, scene_prediction, request.get('sceneModel')))
            for model, model_regions, predict, path in models:
                required = bool(selected_regions & model_regions)
                discover = request.get('detectRegions') and path and Path(path).is_file()
                if model in predictions or not (required or discover):
                    continue
                try:
                    if prediction_frame is None:
                        full_proxy = proxies.get(full_key) if draft and not export else None
                        proxy = resize_linear(full_proxy[0] if full_proxy is not None else linear)
                        srgb = np.rint(np.clip(linear_to_srgb(proxy), 0, 1) * 255).astype(np.uint8)
                        prediction_frame = Image.fromarray(srgb)
                    predictions[model] = predict(prediction_frame, path)
                except Exception as error:
                    if export and required:
                        raise
                    failed_regions |= model_regions
                    warnings.append(str(error))
            if failed_regions:
                request['adjustments']['masks'] = [mask for mask in saved_masks if not semantic_regions(mask) & failed_regions]
            image = render(linear, request, predictions.get('person'), predictions.get('scene'))
            destination = export or request['previewPath']
            if request.get('diagnostic') or request.get('candidatePath') or request.get('generationInputs'):
                image.save(destination, format='PNG', compress_level=1, icc_profile=PROFILE.tobytes())
            else:
                image.save(destination, format='JPEG', quality=95 if export else 88, subsampling=0,
                           icc_profile=PROFILE.tobytes())
            result = {'width': image.width, 'height': image.height, 'optics': calibrated}
            if '_frame' in request:
                result['frame'] = request['_frame']
            if warnings:
                result['maskWarning'] = warnings[0]
            if request.get('detectRegions'):
                result['maskRegions'] = available_regions(predictions.get('person'), predictions.get('scene'))
            if request.get('overlayMaskId') and any(mask['id'] == request['overlayMaskId']
                                                   for mask in request['adjustments'].get('masks', [])):
                result['hasMask'] = True
            print(json.dumps(result), flush=True)
            del linear, image
        except Exception as error:
            print(json.dumps({'error': str(error)}), flush=True)


if __name__ == '__main__':
    main()
