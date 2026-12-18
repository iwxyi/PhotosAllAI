"""Shared develop framing for the image, mask overlay, and generated-image snapshot."""
from math import cos, radians, sin

import numpy as np
from PIL import Image


class Framing:
    def __init__(self, width, height, geometry, edit_crop):
        self.source_width, self.source_height = width, height
        turns = geometry['turns']
        upright_width, upright_height = (height, width) if turns % 2 else (width, height)
        pose = np.array((
            ((1, 0, 0), (0, 1, 0), (0, 0, 1)),
            ((0, -1, height), (1, 0, 0), (0, 0, 1)),
            ((-1, 0, width), (0, -1, height), (0, 0, 1)),
            ((0, 1, 0), (-1, 0, width), (0, 0, 1))
        )[turns], dtype=np.float64)
        if geometry['flipX']:
            pose[0] = np.array([0, 0, upright_width]) - pose[0]
        if geometry['flipY']:
            pose[1] = np.array([0, 0, upright_height]) - pose[1]

        angle = radians(geometry['angle'])
        if angle:
            c, s = cos(angle), sin(angle)
            # Fill the oriented canvas even at its corners, before selecting the crop.
            scale = max(abs(c) + abs(s) * upright_height / upright_width,
                        abs(c) + abs(s) * upright_width / upright_height)
            rotation = scale * np.array(((c, -s), (s, c)))
            center = np.array((upright_width / 2, upright_height / 2))
            transform = np.eye(3)
            transform[:2, :2] = rotation
            transform[:2, 2] = center - rotation @ center
            pose = transform @ pose

        self.size = (upright_width, upright_height)
        if not edit_crop:
            crop = geometry['crop']
            # Use the same edge convention for the visible frame and matte.
            left = min(upright_width - 1, round(crop['x'] * upright_width))
            top = min(upright_height - 1, round(crop['y'] * upright_height))
            right = min(upright_width, max(left + 1, round((crop['x'] + crop['width']) * upright_width)))
            bottom = min(upright_height, max(top + 1, round((crop['y'] + crop['height']) * upright_height)))
            pose[:2, 2] -= [left, top]
            self.size = (right - left, bottom - top)
        self.pose = pose
        self.inverse = tuple(np.linalg.inv(pose)[:2].ravel())
        self.exact = not angle

    def transform(self, image, matte=False):
        sampling = (Image.Resampling.NEAREST if self.exact else
                    Image.Resampling.BILINEAR if matte else Image.Resampling.BICUBIC)
        return image.transform(self.size, Image.Transform.AFFINE, self.inverse, sampling)

    def frame(self):
        return {
            'sourceWidth': self.source_width, 'sourceHeight': self.source_height,
            'matrix': self.pose[:2].T.ravel().tolist()
        }
