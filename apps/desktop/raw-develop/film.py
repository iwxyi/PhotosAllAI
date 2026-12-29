"""Optional local SpektraLab engine adapter for the RAW develop worker."""
import atexit
import ctypes as c
from functools import lru_cache
import json
from pathlib import Path
import sys

import numpy as np


# Public spk_engine.h ABI from SpektraLab 2.5.0 (engine 2.0.0).
class Image(c.Structure):
    _fields_ = [
        ('data', c.POINTER(c.c_float)), ('width', c.c_uint32),
        ('height', c.c_uint32), ('channels', c.c_uint32)
    ]


class Result(c.Structure):
    _fields_ = [
        ('pixels', c.POINTER(c.c_uint16)), ('texture', c.c_void_p),
        ('width', c.c_uint32), ('height', c.c_uint32), ('row_stride', c.c_uint32),
        ('elapsed_ms', c.c_double), ('reprint', c.c_int32),
        ('negative_was_cached', c.c_int32), ('progress_id', c.c_char * 40)
    ]


@lru_cache(maxsize=1)
def load_engine(directory):
    root = Path(directory)
    library = c.CDLL(str(root / 'libspektralab_engine.dylib'))
    signatures = {
        'spk_build_info': (c.c_char_p, []),
        'spk_engine_create': (c.c_void_p, [c.c_char_p, c.c_void_p]),
        'spk_engine_destroy': (None, [c.c_void_p]),
        'spk_last_error': (c.c_char_p, [c.c_void_p]),
        'spk_open': (c.c_void_p, [c.c_void_p, c.POINTER(Image), c.c_char_p, c.c_void_p]),
        'spk_render': (c.c_int32, [c.c_void_p, c.c_char_p, c.POINTER(Result)]),
        'spk_result_free': (None, [c.POINTER(Result)]),
        'spk_session_release': (None, [c.c_void_p])
    }
    for name, (result, args) in signatures.items():
        function = getattr(library, name)
        function.restype, function.argtypes = result, args
    if not library.spk_build_info().startswith(b'spektralab-engine 2.0.0 '):
        raise RuntimeError('胶片引擎版本不匹配，请使用 SpektraLab 2.5.0。')
    engine = library.spk_engine_create(str(root / 'EngineResources').encode(), None)
    if not engine:
        raise engine_error(library, engine)
    atexit.register(library.spk_engine_destroy, engine)
    return library, engine


def engine_error(library, engine):
    message = library.spk_last_error(engine)
    return RuntimeError('胶片模拟失败：' + (message.decode() if message else '渲染引擎未返回错误详情。'))


def render_film(linear, film, directory, gains, source_exposure):
    if not directory:
        raise RuntimeError('当前未配置 SpektraLab 胶片引擎。可以关闭胶片模拟后继续修图。')
    library, engine = load_engine(directory)
    source = linear if np.all(gains == 1) else linear * gains
    source = np.ascontiguousarray(source, dtype=np.float32)
    height, width, channels = source.shape
    image = Image(source.ctypes.data_as(c.POINTER(c.c_float)), width, height, channels)
    params = {
        'film_stock': film['stock'], 'print_stock': film['paper'],
        'grain_active': film['grain'], 'halation_active': film['halation'],
        'film_format_mm': 36, 'auto_exposure': False, 'product_defaults': True,
        'exposure_compensation_ev': source_exposure,
        'input_color_space': 'sRGB', 'input_cctf_decoding': False,
        'output_color_space': 'sRGB', 'output_cctf_encoding': True
    }
    session = library.spk_open(engine, c.byref(image), json.dumps(params).encode(), None)
    if not session:
        raise engine_error(library, engine)
    result = Result()
    try:
        if library.spk_render(session, b'full', c.byref(result)):
            raise engine_error(library, engine)
        if (result.width != width or result.height != height or result.row_stride < width or not result.pixels):
            raise RuntimeError('胶片引擎返回了无效的图像尺寸。')
        rows = np.ctypeslib.as_array(result.pixels, shape=(height, result.row_stride, 4))
        return rows[:, :width, :3].copy()
    finally:
        library.spk_result_free(c.byref(result))
        library.spk_session_release(session)


def write_video_lut(directory, size):
    # A single SDR color transform for the entire clip. Red is the fast axis
    # for both .cube files and the WebGL volume texture.
    blue, green, red = np.indices((size, size, size), dtype=np.float32)
    rgb = np.stack((red, green, blue), axis=-1).reshape(size * size, size, 3) / (size - 1)
    linear = np.where(rgb <= .04045, rgb / 12.92, ((rgb + .055) / 1.055) ** 2.4)
    film = {'stock': 'kodak_portra_400', 'paper': 'kodak_portra_endura', 'grain': False, 'halation': False}
    pixels = render_film(linear, film, directory, np.ones(3, dtype=np.float32), 0)
    sys.stdout.buffer.write(pixels.astype('<u2', copy=False).tobytes())


if __name__ == '__main__':
    write_video_lut(sys.argv[1], int(sys.argv[2]))
