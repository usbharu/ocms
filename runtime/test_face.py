import unittest

import numpy as np
from PIL import Image

from face import decode_face_output, nms, prepare_face_image


class FaceImageTest(unittest.TestCase):
    def test_image_is_resized_to_the_model_input(self):
        value = prepare_face_image(Image.new('RGB', (100, 50), 'red'))
        self.assertEqual(value.shape, (1, 3, 640, 640))
        self.assertAlmostEqual(float(value[0, 0, 0, 0]), 1.0, places=5)
        self.assertAlmostEqual(float(value[0, 0, 320, 320]), 1.0, places=5)

    def test_alpha_is_composited_on_white(self):
        image = Image.new('RGBA', (20, 20), (0, 0, 0, 0))
        value = prepare_face_image(image, size=20)
        self.assertAlmostEqual(float(value[0, 0, 0, 0]), 1.0, places=5)


class FaceDecodeTest(unittest.TestCase):
    def output(self, boxes):
        value = np.zeros((1, 5, len(boxes)), dtype=np.float32)
        for index, (cx, cy, w, h, score) in enumerate(boxes):
            value[0, :, index] = (cx, cy, w, h, score)
        return value

    def test_decodes_and_normalizes_boxes(self):
        faces = decode_face_output(self.output([(320, 320, 100, 80, 0.9)]), 640, 640)
        self.assertEqual(len(faces), 1)
        self.assertAlmostEqual(faces[0]['x'], 270 / 640)
        self.assertAlmostEqual(faces[0]['y'], 280 / 640)
        self.assertAlmostEqual(faces[0]['w'], 100 / 640)
        self.assertAlmostEqual(faces[0]['h'], 80 / 640)
        self.assertAlmostEqual(faces[0]['score'], 0.9)

    def test_decodes_against_non_square_original(self):
        faces = decode_face_output(self.output([(320, 320, 100, 80, 0.9)]), 500, 250)
        self.assertEqual(len(faces), 1)
        self.assertAlmostEqual(faces[0]['x'], 270 / 640 * 500 / 500)
        self.assertAlmostEqual(faces[0]['w'], 100 / 640)
        self.assertAlmostEqual(faces[0]['y'], 280 / 640 * 250 / 250)

    def test_threshold_filters_scores(self):
        self.assertEqual(decode_face_output(self.output([(320, 320, 100, 100, 0.27)]), 640, 640), [])

    def test_nms_keeps_one_overlapping_face(self):
        faces = decode_face_output(self.output([
            (320, 320, 100, 100, 0.9),
            (325, 325, 100, 100, 0.8),
        ]), 640, 640)
        self.assertEqual(len(faces), 1)
        self.assertAlmostEqual(faces[0]['score'], 0.9)

    def test_disjoint_faces_survive(self):
        faces = nms([
            {'x': 0.1, 'y': 0.1, 'w': 0.1, 'h': 0.1, 'score': 0.9},
            {'x': 0.7, 'y': 0.7, 'w': 0.1, 'h': 0.1, 'score': 0.8},
        ])
        self.assertEqual(len(faces), 2)

    def test_boxes_are_clamped_to_the_image(self):
        faces = decode_face_output(self.output([(10, 10, 100, 100, 0.9)]), 640, 640)
        self.assertEqual(len(faces), 1)
        self.assertAlmostEqual(faces[0]['x'], 0)
        self.assertAlmostEqual(faces[0]['y'], 0)

    def test_invalid_output_is_rejected(self):
        with self.assertRaises(ValueError):
            decode_face_output(np.zeros((1, 4, 1)), 640, 640)
        malformed = self.output([(320, 320, 100, 100, 0.9)])
        malformed[0, 0, 0] = np.nan
        with self.assertRaises(ValueError):
            decode_face_output(malformed, 640, 640)


if __name__ == '__main__':
    unittest.main()
