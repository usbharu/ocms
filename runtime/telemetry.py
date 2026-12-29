"""OTLP instrumentation with an explicit safe attribute allowlist."""
from contextlib import asynccontextmanager
import json
import logging
import os
import socket
import threading
import time
from opentelemetry import trace
from opentelemetry.context import get_current
from opentelemetry.logs import LogRecord, SeverityNumber, get_logger
from opentelemetry.propagate import extract
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
from opentelemetry.sdk.logs import LoggerProvider
from opentelemetry.sdk.logs.export import BatchLogRecordProcessor
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.exporter.otlp.proto.http.metric_exporter import OTLPMetricExporter
from opentelemetry.exporter.otlp.proto.http.log_exporter import OTLPLogExporter


# How often the process exports its own uptime. A runtime that only answers
# /healthz records nothing else, so without this an idle service exports an
# empty payload and looks identical to a dead one in Mimir.
HEARTBEAT_INTERVAL_SECONDS = 10.0


def _severity(level):
    if level >= logging.CRITICAL:
        return 'FATAL', SeverityNumber.FATAL
    if level >= logging.ERROR:
        return 'ERROR', SeverityNumber.ERROR
    if level >= logging.WARNING:
        return 'WARN', SeverityNumber.WARN
    if level >= logging.INFO:
        return 'INFO', SeverityNumber.INFO
    return 'DEBUG', SeverityNumber.DEBUG


class LoggingHandler(logging.Handler):
    """Bridge stdlib log records to the SDK using the stable logs API."""

    def __init__(self, logger_provider):
        super().__init__()
        self._logger_provider = logger_provider

    def emit(self, record):
        severity_text, severity_number = _severity(record.levelno)
        logger = get_logger(record.name, logger_provider=self._logger_provider)
        logger.emit(LogRecord(
            timestamp=int(record.created * 1e9),
            context=get_current(),
            severity_text=severity_text,
            severity_number=severity_number,
            body=record.getMessage(),
        ))


def instrument(app, service_name='embedding-runtime'):
    instance_id = os.environ.get('SERVICE_INSTANCE_ID') or f'{socket.gethostname()}:{os.getpid()}'
    resource = Resource.create({'service.name': service_name, 'service.version': '0.2.0',
        'service.instance.id': instance_id,
        'deployment.environment.name': os.environ.get('DEPLOYMENT_ENVIRONMENT', 'development')})
    tp, lp = TracerProvider(resource=resource), LoggerProvider(resource=resource)
    readers = []
    enabled = bool(os.environ.get('OTEL_EXPORTER_OTLP_ENDPOINT'))
    if enabled:
        tp.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(), schedule_delay_millis=1000))
        lp.add_log_record_processor(BatchLogRecordProcessor(OTLPLogExporter(), schedule_delay_millis=1000))
        readers.append(PeriodicExportingMetricReader(OTLPMetricExporter(), export_interval_millis=3000))
    mp = MeterProvider(resource=resource, metric_readers=readers)
    # Each app owns its providers, including when both entrypoints are imported.
    tracer = tp.get_tracer('ocms.runtime')
    meter = mp.get_meter('ocms.runtime')
    duration = meter.create_histogram('media.embedding.duration', unit='s')
    request_duration = meter.create_histogram('http.server.request.duration', unit='s')
    requests = meter.create_counter('runtime.requests')
    uptime = meter.create_gauge('service.uptime', unit='s',
        description='Seconds since the process started; exported continuously so '
                    'an absent series means the service is not running.')
    logger = logging.getLogger('ocms.' + service_name)
    logger.setLevel(logging.INFO); logger.propagate = False
    handlers = []
    if enabled:
        handlers.append(LoggingHandler(logger_provider=lp))
    class SafeJSON(logging.Handler):
        def emit(self, record):
            sc = trace.get_current_span().get_span_context()
            print(json.dumps({'service.name': service_name, 'event': record.getMessage(),
                'level': record.levelname,
                'trace_id': format(sc.trace_id, '032x'), 'span_id': format(sc.span_id, '016x')}), flush=True)
    handlers.append(SafeJSON())
    for handler in handlers:
        logger.addHandler(handler)
    @app.middleware('http')
    async def telemetry(request, call_next):
        if request.url.path == '/healthz':
            return await call_next(request)
        operation = {'/encode': 'embedding.encode', '/transcribe': 'media.transcribe', '/tag': 'media.tag', '/faces': 'media.faces', '/recommend': 'recommendation.rank'}.get(request.url.path, 'inference.request')
        with tracer.start_as_current_span(operation, context=extract(dict(request.headers)), kind=trace.SpanKind.SERVER, record_exception=False, set_status_on_exception=False) as span:
            started = time.monotonic()
            status = 500
            try:
                response = await call_next(request)
                status = response.status_code
                return response
            finally:
                span.set_attribute('http.response.status_code', status)
                if status >= 500:
                    span.set_status(trace.Status(trace.StatusCode.ERROR, 'Inference failed'))
                attributes = {'operation': operation, 'outcome': 'success' if status < 400 else 'error'}
                elapsed = time.monotonic() - started
                requests.add(1, attributes)
                request_duration.record(elapsed, attributes)
                if operation == 'embedding.encode':
                    duration.record(elapsed, attributes)
                level = logging.ERROR if status >= 500 else logging.WARNING if status >= 400 else logging.INFO
                logger.log(level, operation + ('.completed' if status < 400 else '.failed'))
    def shutdown():
        lp.shutdown(); mp.shutdown(); tp.shutdown()
        for handler in handlers:
            logger.removeHandler(handler)
            handler.close()
    def heartbeat(stop):
        started = time.monotonic()
        while True:
            uptime.set(time.monotonic() - started)
            if stop.wait(HEARTBEAT_INTERVAL_SECONDS):
                return
    previous_lifespan = app.router.lifespan_context
    @asynccontextmanager
    async def lifespan(instance):
        async with previous_lifespan(instance):
            # The heartbeat runs only when an exporter is configured, because a
            # provider without readers has nothing to publish.
            stop = threading.Event()
            thread = None
            if enabled:
                thread = threading.Thread(target=heartbeat, args=(stop,),
                                          name='ocms-telemetry-heartbeat', daemon=True)
                thread.start()
            try:
                yield
            finally:
                stop.set()
                if thread is not None:
                    thread.join(timeout=HEARTBEAT_INTERVAL_SECONDS + 1)
                shutdown()
    app.router.lifespan_context = lifespan
