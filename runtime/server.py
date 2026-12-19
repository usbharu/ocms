"""Local inference: native multimodal EmbeddingGemma 2 and timestamped Whisper ASR.
No filenames, content, tokens or exceptions containing content enter logs.
"""
import base64
import gc
import ctypes
import io
import json
import logging
import os
import secrets
import threading
from contextlib import ExitStack, contextmanager

from fastapi import FastAPI, Header, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from embedding_onnx import EmbeddingModel, MODEL_ID, REVISION, ARTIFACT_REVISION
from whisper_onnx import WhisperModel

# Keep telemetry under our allowlist: native validation/exception logs can contain input.
app = FastAPI(telemetry={'tracing': False, 'metrics': False, 'logs': False,
    'operation_spans': False, 'auto_configure': False})
from telemetry import instrument
instrument(app)
logger = logging.getLogger('ocms.embedding-runtime')
embedding_lock = threading.Lock()
whisper_lock = threading.Lock()
face_lock = threading.Lock()
tag_lock = threading.Lock()
model = None
whisper = None
INFERENCE_DTYPE = os.environ.get('INFERENCE_DTYPE', 'float32')
if INFERENCE_DTYPE != 'float32':
    raise ValueError('ONNX Runtime requires INFERENCE_DTYPE=float32')
INFERENCE_THREADS = int(os.environ.get('INFERENCE_THREADS', '4'))
if not 1 <= INFERENCE_THREADS <= 32:
    raise ValueError('Invalid INFERENCE_THREADS')
if os.environ.get('ASR_MODEL', 'tiny') != 'tiny':
    raise ValueError('ONNX ASR currently requires ASR_MODEL=tiny')


MAX_IMAGE_PIXELS = 16_777_216


@app.exception_handler(RequestValidationError)
async def invalid_request(request, exc):
    # FastAPI's default validation response includes private input values.
    return JSONResponse(status_code=422, content={'error': 'INVALID_REQUEST'})


# glibc otherwise retains large CPU inference allocations across differently sized pages.
# The runtime image is Debian/glibc; trimming happens while holding the inference lock.
def release_memory():
    gc.collect()
    ctypes.CDLL(None).malloc_trim(0)


def tokenValid(token):
    expected = os.environ.get('INTERNAL_TOKEN', '')
    return len(expected) >= 32 and secrets.compare_digest(token or '', expected)


def authorize(token):
    if not tokenValid(token):
        raise HTTPException(401, 'AUTH_REQUIRED')


def maxBodyBytes():
    try:
        value = int(os.environ.get('RUNTIME_MAX_BODY_BYTES', ''))
    except ValueError:
        value = 0
    return value if value > 0 else 64 << 20


@contextmanager
def inference_slot(lock, busy_code):
    if not lock.acquire(blocking=False):
        raise HTTPException(503, busy_code)
    try:
        yield
    finally:
        lock.release()


class PayloadTooLarge(Exception):
    pass


class RuntimeSecurity:
    """Reject unauthenticated or oversized inference bodies before JSON parsing."""

    protected = {'/encode', '/transcribe', '/faces', '/tag'}

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get('type') != 'http' or scope.get('path') not in self.protected:
            return await self.app(scope, receive, send)
        headers = {key.decode('latin-1').lower(): value.decode('latin-1')
                   for key, value in scope.get('headers', [])}
        if not tokenValid(headers.get('x-service-token')):
            body = json.dumps({'detail': 'AUTH_REQUIRED'}).encode()
            await send({'type': 'http.response.start', 'status': 401,
                        'headers': [(b'content-type', b'application/json'),
                                    (b'content-length', str(len(body)).encode())]})
            await send({'type': 'http.response.body', 'body': body})
            return
        limit = maxBodyBytes()
        length = headers.get('content-length')
        if length is not None:
            try:
                declared = int(length)
            except ValueError:
                declared = -1
            if declared > limit:
                return await self.reject(scope, receive, send, 413, 'PAYLOAD_TOO_LARGE')
        received = 0

        async def limitedReceive():
            nonlocal received
            message = await receive()
            if message.get('type') == 'http.request':
                received += len(message.get('body', b''))
                if received > limit:
                    raise PayloadTooLarge()
            return message

        try:
            return await self.app(scope, limitedReceive, send)
        except PayloadTooLarge:
            return await self.reject(scope, receive, send, 413, 'PAYLOAD_TOO_LARGE')

    async def reject(self, scope, receive, send, status, code):
        body = json.dumps({'error': code}).encode()
        await send({'type': 'http.response.start', 'status': status,
                    'headers': [(b'content-type', b'application/json'),
                                (b'content-length', str(len(body)).encode())]})
        await send({'type': 'http.response.body', 'body': body})


app.add_middleware(RuntimeSecurity)


class Input(BaseModel):
    kind: str
    text: str = Field(default='', max_length=24000)
    data: str = Field(default='', max_length=48_000_000)
    frames: list[str] = Field(default_factory=list, max_length=8)
    query: bool = False


def decode_image(encoded):
    from PIL import Image
    with Image.open(io.BytesIO(base64.b64decode(encoded, validate=True))) as image:
        if image.width <= 0 or image.height <= 0 or image.width * image.height > MAX_IMAGE_PIXELS:
            raise ValueError('image dimensions exceeded')
        return image.convert('RGB')


@app.get('/healthz')
async def health():
    return {'status': 'ok', 'model_id': MODEL_ID, 'revision': REVISION, 'loaded': model is not None,
            'inference_dtype': INFERENCE_DTYPE, 'inference_threads': INFERENCE_THREADS,
            'inference_backend': 'onnxruntime', 'artifact_revision': ARTIFACT_REVISION}


@app.post('/encode')
def encode(item: Input, x_service_token: str | None = Header(default=None)):
    authorize(x_service_token)
    global model
    try:
        with inference_slot(embedding_lock, 'EMBEDDING_BUSY'), ExitStack() as resources:
            import soundfile
            images = []
            if item.kind == 'text':
                value = ('task: search result | query: ' if item.query else 'title: none | text: ') + item.text
            elif item.kind == 'image':
                images = [resources.enter_context(decode_image(item.data))]
                value = images
            elif item.kind == 'video':
                images = [resources.enter_context(decode_image(frame)) for frame in item.frames]
                value = images
            elif item.kind == 'audio':
                samples, rate = soundfile.read(io.BytesIO(base64.b64decode(item.data, validate=True)), dtype='float32')
                if rate != 16000:
                    raise ValueError('audio must be 16 kHz')
                value = samples
            else:
                raise HTTPException(400, 'INVALID_MODALITY')
            try:
                if model is None:
                    model = EmbeddingModel(INFERENCE_THREADS)
                vector = model.encode(item.kind, value)
            finally:
                release_memory()
            if len(vector) != 768 or not all(__import__('math').isfinite(v) for v in vector):
                raise ValueError('invalid output')
            return {'embedding': vector, 'model_id': MODEL_ID, 'model_revision': REVISION}
    except HTTPException:
        raise
    except Exception as error:
        logger.warning('embedding_failed exception_type=%s', type(error).__name__)
        raise HTTPException(503, 'EMBEDDING_FAILED') from None


@app.post('/transcribe')
def transcribe(item: Input, x_service_token: str | None = Header(default=None)):
    authorize(x_service_token)
    global whisper
    try:
        with inference_slot(whisper_lock, 'TRANSCRIPTION_BUSY'):
            if whisper is None:
                whisper = WhisperModel(INFERENCE_THREADS)
            import soundfile
            samples, rate = soundfile.read(io.BytesIO(base64.b64decode(item.data, validate=True)), dtype='float32')
            if rate != 16000:
                raise ValueError('audio must be 16 kHz')
            try:
                return {'passages': whisper.transcribe(samples)}
            finally:
                release_memory()
    except HTTPException:
        raise
    except Exception as error:
        logger.warning('transcription_failed exception_type=%s', type(error).__name__)
        raise HTTPException(503, 'TRANSCRIPTION_FAILED') from None


face_detector = None


@app.post('/faces')
def faces(item: Input, x_service_token: str | None = Header(default=None)):
    authorize(x_service_token)
    if item.kind != 'image':
        raise HTTPException(400, 'INVALID_MODALITY')
    global face_detector
    try:
        from PIL import Image
        from face import FaceDetector, MODEL_ID as FACE_MODEL, REVISION as FACE_REVISION
        with inference_slot(face_lock, 'FACE_DETECTION_BUSY'):
            try:
                if face_detector is None:
                    face_detector = FaceDetector(INFERENCE_THREADS)
                with Image.open(io.BytesIO(base64.b64decode(item.data, validate=True))) as image:
                    if image.width * image.height > MAX_IMAGE_PIXELS:
                        raise ValueError('image dimensions exceeded')
                    batches = face_detector.predict(image)
                return {'faces': batches, 'model_id': FACE_MODEL, 'model_revision': FACE_REVISION}
            finally:
                release_memory()
    except HTTPException:
        raise
    except Exception as error:
        logger.warning('face_detection_failed exception_type=%s', type(error).__name__)
        raise HTTPException(503, 'FACE_DETECTION_FAILED') from None


tagger = None


@app.post('/tag')
def tag(item: Input, x_service_token: str | None = Header(default=None)):
    authorize(x_service_token)
    if item.kind != 'image':
        raise HTTPException(400, 'INVALID_MODALITY')
    global tagger
    try:
        from PIL import Image
        from tagger import Tagger, MODEL_ID as TAG_MODEL, REVISION as TAG_REVISION
        with inference_slot(tag_lock, 'TAGGING_BUSY'):
            try:
                if tagger is None:
                    tagger = Tagger(INFERENCE_THREADS)
                with Image.open(io.BytesIO(base64.b64decode(item.data, validate=True))) as image:
                    if image.width * image.height > MAX_IMAGE_PIXELS:
                        raise ValueError('image dimensions exceeded')
                    tags = tagger.predict(image)
                return {**tags, 'model_id': TAG_MODEL, 'model_revision': TAG_REVISION}
            finally:
                release_memory()
    except HTTPException:
        raise
    except Exception as error:
        logger.warning('tagging_failed exception_type=%s', type(error).__name__)
        raise HTTPException(503, 'TAGGING_FAILED') from None
