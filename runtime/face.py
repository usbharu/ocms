"""Anime face detection used for representative-image crops."""
import math
import os

MODEL_ID = 'deepghs/anime_face_detection'
REVISION = '784dc4c0bb692351ddcdbe6131a050b17d3025d5'
MODEL_DIR = 'face_detect_v1.4_n'
INPUT_SIZE = 640
THRESHOLD = 0.278
NMS_IOU = 0.7
MAX_FACES = 100


def prepare_face_image(image, size=INPUT_SIZE):
    import numpy as np
    from PIL import Image
    image = image.convert('RGBA')
    canvas = Image.new('RGBA', image.size, 'white')
    canvas.alpha_composite(image)
    image = canvas.convert('RGB')
    if image.width <= 0 or image.height <= 0:
        raise ValueError('invalid image dimensions')
    resized = image.resize((size, size), Image.Resampling.BILINEAR)
    value = np.asarray(resized, dtype=np.float32) / 255.0
    return np.ascontiguousarray(value.transpose(2, 0, 1)[None, ...])


def _iou(a, b):
    left = max(a['x'], b['x'])
    top = max(a['y'], b['y'])
    right = min(a['x'] + a['w'], b['x'] + b['w'])
    bottom = min(a['y'] + a['h'], b['y'] + b['h'])
    if right <= left or bottom <= top:
        return 0.0
    intersection = (right - left) * (bottom - top)
    union = a['w'] * a['h'] + b['w'] * b['h'] - intersection
    return intersection / union if union > 0 else 0.0


def nms(faces, threshold=NMS_IOU):
    kept = []
    for face in sorted(faces, key=lambda item: item['score'], reverse=True):
        if all(_iou(face, other) <= threshold for other in kept):
            kept.append(face)
    return kept[:MAX_FACES]


def decode_face_output(output, width, height, size=INPUT_SIZE, threshold=THRESHOLD):
    import numpy as np
    value = np.asarray(output)
    if value.ndim != 3 or value.shape[0] != 1 or value.shape[1] != 5 or value.shape[2] < 1:
        raise ValueError('invalid face detector output')
    if not np.isfinite(value).all() or size <= 0 or width <= 0 or height <= 0:
        raise ValueError('invalid face detector output')
    faces = []
    for index in range(value.shape[2]):
        score = float(value[0, 4, index])
        if not math.isfinite(score) or not 0 <= score <= 1 or score < threshold:
            continue
        center_x, center_y, box_w, box_h = (float(v) for v in value[0, 0:4, index])
        if not all(math.isfinite(v) for v in (center_x, center_y, box_w, box_h)) or box_w <= 0 or box_h <= 0:
            continue
        x0 = (center_x - box_w / 2) / size * width
        y0 = (center_y - box_h / 2) / size * height
        x1 = (center_x + box_w / 2) / size * width
        y1 = (center_y + box_h / 2) / size * height
        x0 = min(max(x0, 0.0), width)
        y0 = min(max(y0, 0.0), height)
        x1 = min(max(x1, 0.0), width)
        y1 = min(max(y1, 0.0), height)
        if x1 <= x0 or y1 <= y0:
            continue
        faces.append({'x': x0 / width, 'y': y0 / height,
                      'w': (x1 - x0) / width, 'h': (y1 - y0) / height,
                      'score': score})
    return nms(faces)


class FaceDetector:
    def __init__(self, threads):
        from huggingface_hub import hf_hub_download
        from ort_support import session
        token = os.environ.get('HF_TOKEN') or None
        path = hf_hub_download(MODEL_ID, MODEL_DIR + '/model.onnx', revision=REVISION, token=token)
        self.session = session(path, threads)
        self.input = self.session.get_inputs()[0]
        shape = self.input.shape
        if len(shape) != 4 or shape[1] != 3:
            raise ValueError('invalid face detector input')
        if isinstance(shape[2], int) and isinstance(shape[3], int) and shape[2] != shape[3]:
            raise ValueError('invalid face detector input')
        self.size = shape[2] if isinstance(shape[2], int) else INPUT_SIZE

    def predict(self, image):
        value = prepare_face_image(image, self.size)
        result = self.session.run(None, {self.input.name: value})[0]
        return decode_face_output(result, image.width, image.height, self.size)
