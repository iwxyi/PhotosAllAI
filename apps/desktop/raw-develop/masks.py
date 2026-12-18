"""Rasterize saved mask geometry in the same coordinates for preview and export."""
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import binary_dilation, label, map_coordinates

SEMANTIC_CHANNEL = {'hair': 1, 'body': 2, 'face': 3, 'clothes': 4}
SCENE_LABELS = {
    'sky': (2,),
    'grass': (9,),
    'ground': (3, 11, 13, 46, 52),
    'road': (6,),
    'water': (21, 26, 60, 113),
    'trees': (4,)
}


@lru_cache(maxsize=1)
def scene_engine(path):
    from onnxruntime import InferenceSession, SessionOptions
    options = SessionOptions()
    options.intra_op_num_threads = 3
    options.inter_op_num_threads = 1
    return InferenceSession(path, sess_options=options, providers=['CPUExecutionProvider'])


def scene_prediction(image, path):
    if not path or not Path(path).is_file():
        raise RuntimeError('本地场景蒙版模型未配置。')
    try:
        engine = scene_engine(path)
    except ImportError as error:
        raise RuntimeError('本地场景蒙版的 ONNX 运行库未安装。') from error
    picture = image.resize((512, 512), Image.Resampling.BILINEAR)
    rgb = np.asarray(picture, dtype=np.float32) / 255
    rgb -= np.array([.485, .456, .406], dtype=np.float32)
    rgb /= np.array([.229, .224, .225], dtype=np.float32)
    logits = engine.run(None, {engine.get_inputs()[0].name: np.moveaxis(rgb, -1, 0)[None]})[0][0]
    probs = np.exp(logits - logits.max(axis=0, keepdims=True))
    probs /= probs.sum(axis=0, keepdims=True)
    regions = {region: probs[list(labels)].sum(axis=0) for region, labels in SCENE_LABELS.items()}
    regions['_person_evidence'] = probs[12].copy()
    return regions


def available_regions(person, scene):
    result = []
    if person is not None:
        coverage = (person[..., 0] < .35).mean()
        scene_says_person = scene is None or (scene['_person_evidence'] > .45).mean() > .004
        face_evidence = (person[..., SEMANTIC_CHANNEL['face']] > .75).mean() > .003
        if coverage > .004 and (scene_says_person or face_evidence):
            result.append('person')
            if coverage < .98:
                result.append('background')
            for name, index in SEMANTIC_CHANNEL.items():
                if (person[..., index] > .55).mean() > .0015:
                    result.append(name)
    if scene is not None:
        result.extend(name for name in SCENE_LABELS if (scene[name] > .55).mean() > .012)
    return result


@lru_cache(maxsize=1)
def semantic_engine(path):
    from ai_edge_litert.interpreter import Interpreter
    engine = Interpreter(model_path=str(path), num_threads=2)
    engine.allocate_tensors()
    return engine


def semantic_prediction(image, path):
    if not path or not Path(path).is_file():
        raise RuntimeError('本地人物蒙版模型未安装。')
    try:
        engine = semantic_engine(path)
    except ImportError as error:
        raise RuntimeError('本地人物蒙版的 LiteRT 运行库未安装。') from error
    sample = image.resize((256, 256), Image.Resampling.BILINEAR)
    values = np.asarray(sample, dtype=np.float32)[None] / 127.5 - 1
    engine.set_tensor(engine.get_input_details()[0]['index'], values)
    engine.invoke()
    logits = engine.get_tensor(engine.get_output_details()[0]['index'])[0]
    probabilities = np.exp(logits - np.max(logits, axis=-1, keepdims=True))
    probabilities /= probabilities.sum(axis=-1, keepdims=True)
    return probabilities


def semantic_regions(mask):
    shapes = [mask, *(component['shape'] for component in mask.get('components', []))]
    return {shape['region'] for shape in shapes if shape['kind'] == 'semantic'}


def pixel(point, width, height):
    return point['x'] * width, point['y'] * height


def stroke_weight(shape, width, height, start, rows):
    radius = shape['radius'] * min(width, height)
    plume = radius * shape['feather']
    points = [pixel(point, width, height) for point in shape['points']]
    out = np.zeros((rows, width), dtype=np.float32)
    pairs = zip(points, points[1:]) if len(points) > 1 else [(points[0], points[0])]
    for (ax, ay), (bx, by) in pairs:
        x0 = max(0, int(np.floor(min(ax, bx) - radius)))
        x1 = min(width, int(np.ceil(max(ax, bx) + radius)))
        y0 = max(start, int(np.floor(min(ay, by) - radius)))
        y1 = min(start + rows, int(np.ceil(max(ay, by) + radius)))
        if x1 <= x0 or y1 <= y0:
            continue
        x = np.arange(x0, x1, dtype=np.float32)[None, :] + 0.5 - ax
        y = np.arange(y0, y1, dtype=np.float32)[:, None] + 0.5 - ay
        dx, dy = bx - ax, by - ay
        length = dx * dx + dy * dy
        along = np.clip((x * dx + y * dy) / length, 0, 1) if length else 0
        distance = np.hypot(x - along * dx, y - along * dy)
        target = out[y0 - start:y1 - start, x0:x1]
        np.maximum(target, np.clip((radius - distance) / plume, 0, 1), out=target)
    return out


class MaskRaster:
    def __init__(self, linear, luminance_weights, semantic=None, scene=None):
        self.linear = linear
        self.height, self.width = linear.shape[:2]
        self.weights = luminance_weights
        self.semantic = semantic
        self.scene = scene
        self.sample_cache = {}
        self.instance_cache = {}
        self.brush_bounds = {}

    def person_island(self, anchor):
        key = (anchor['x'], anchor['y'])
        if key not in self.instance_cache:
            people, _ = label(self.semantic[..., 0] < 0.5)
            height, width = people.shape
            x, y = min(width - 1, int(key[0] * width)), min(height - 1, int(key[1] * height))
            instance = people[y, x]
            self.instance_cache[key] = binary_dilation(people == instance) if instance else np.zeros_like(people, dtype=bool)
        return self.instance_cache[key]

    def area(self, shape, start, rows):
        kind = shape['kind']
        width, height = self.width, self.height
        if kind == 'brush':
            return stroke_weight(shape, width, height, start, rows)
        if kind == 'semantic':
            region = shape['region']
            if region in SCENE_LABELS:
                confidence = self.scene[region]
            else:
                confidence = self.semantic[..., 0] if region == 'background' else (
                    1 - self.semantic[..., 0] if region == 'person' else self.semantic[..., SEMANTIC_CHANNEL[region]])
                if region != 'background' and shape.get('anchor'):
                    confidence = confidence * self.person_island(shape['anchor'])
            y = (np.arange(start, start + rows, dtype=np.float32) + 0.5) * confidence.shape[0] / height - 0.5
            x = (np.arange(width, dtype=np.float32) + 0.5) * confidence.shape[1] / width - 0.5
            coords = np.meshgrid(y, x, indexing='ij')
            value = map_coordinates(confidence, coords, order=1, mode='nearest', prefilter=False)
            return np.clip((value - 0.35) / 0.4, 0, 1)
        if kind in ('color', 'luminance'):
            return self.range_weight(shape, start, rows)

        x = (np.arange(width, dtype=np.float32)[None, :] + 0.5) / width
        y = (np.arange(start, start + rows, dtype=np.float32)[:, None] + 0.5) / height
        ax, ay = shape['start']['x'], shape['start']['y']
        bx, by = shape['end']['x'], shape['end']['y']
        dx, dy = bx - ax, by - ay
        if kind == 'linear':
            aspect2 = (width / height)**2
            return 1 - np.clip(((x - ax) * dx * aspect2 + (y - ay) * dy) / (dx**2 * aspect2 + dy**2), 0, 1)
        distance = np.hypot((2 * x - ax - bx) / dx, (2 * y - ay - by) / dy)
        return np.clip((1 - distance) / shape['feather'], 0, 1)

    def range_weight(self, shape, start, rows):
        x, y = shape['sample']['x'], shape['sample']['y']
        key = (x, y)
        if key not in self.sample_cache:
            sx = min(self.width - 1, int(x * self.width))
            sy = min(self.height - 1, int(y * self.height))
            dx, dy = max(1, round(self.width * .002)), max(1, round(self.height * .002))
            box = self.linear[max(0, sy - dy):sy + dy + 1, max(0, sx - dx):sx + dx + 1]
            self.sample_cache[key] = np.median(box.reshape(-1, 3), axis=0)
        sample = self.sample_cache[key]
        band = self.linear[start:start + rows]
        if shape['kind'] == 'luminance':
            distance = np.abs(np.sqrt(np.maximum(band @ self.weights, 0)) - np.sqrt(max(sample @ self.weights, 0)))
        else:
            # Chromaticity limits the effect of shading on a color pick.
            chroma = band / np.maximum(band.sum(axis=-1, keepdims=True), 0.02)
            target = sample / max(sample.sum(), 0.02)
            distance = np.linalg.norm(chroma - target, axis=-1)
        radius = shape['tolerance']
        return np.clip((radius - distance) / (0.65 * radius), 0, 1)

    def weight(self, mask, start, rows):
        weight = self.area(mask, start, rows)
        if mask['inverted']:
            weight = 1 - weight
        for component in mask.get('components', []):
            shape = component['shape']
            operation = component['operation']
            if shape['kind'] == 'brush':
                key = id(shape)
                if key not in self.brush_bounds:
                    radius = shape['radius'] * min(self.width, self.height)
                    ys = [point['y'] * self.height for point in shape['points']]
                    self.brush_bounds[key] = (min(ys) - radius, max(ys) + radius)
                lo, hi = self.brush_bounds[key]
                if hi < start or lo >= start + rows:
                    if operation == 'intersect':
                        weight.fill(0)
                    continue
            other = self.area(shape, start, rows)
            if operation == 'add':
                np.maximum(weight, other, out=weight)
            elif operation == 'subtract':
                weight *= 1 - other
            else:
                np.minimum(weight, other, out=weight)
        return weight
