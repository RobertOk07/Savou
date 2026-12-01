import asyncio
import logging
import os
from io import BytesIO
from time import monotonic

import oci
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image, UnidentifiedImageError
from oci._vendor.requests.exceptions import RequestException, Timeout

from .catalogue import enrich_scan
from .recognition import OraclePageError, RecognitionUnavailable, oracle_client, scan_image
from .scan_limits import ScanLimits
from .visual_search import add_visual_candidates, resolve_candidate

monitor = logging.getLogger("uvicorn.error")

production = os.environ.get("SAVOU_ENV") == "production"
app = FastAPI(title="Savou API", version="0.3.0",
              docs_url=None if production else "/docs",
              redoc_url=None if production else "/redoc",
              openapi_url=None if production else "/openapi.json")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin.strip() for origin in os.environ.get("SAVOU_WEB_ORIGINS", "").split(",") if origin.strip()],
    allow_origin_regex=None if production else r"http://(?:localhost|127\.0\.0\.1)(?::\d+)?",
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "X-Savou-Visual", "X-Savou-Price"],
    expose_headers=["Retry-After"],
)

VEHICLES_ENABLED = os.environ.get("SAVOU_VEHICLES_ENABLED") == "1"

MAX_UPLOAD = 5 * 1024 * 1024
limits = ScanLimits(
    per_minute=max(1, int(os.environ.get("SAVOU_SCAN_PER_MINUTE", "6"))),
    per_day=max(1, int(os.environ.get("SAVOU_SCAN_PER_DAY", "100"))),
    concurrent=max(1, int(os.environ.get("SAVOU_SCAN_CONCURRENT", "2"))),
)
FORMATS = {"image/jpeg": "JPEG", "image/png": "PNG"}


def fail(status, code, message):
    raise HTTPException(status_code=status, detail={"code": code, "message": message})


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/v1/scan/status")
def scan_status():
    try:
        oracle_client()
    except RecognitionUnavailable:
        return {"provider": "oracle_document_understanding", "configured": False}
    return {"provider": "oracle_document_understanding", "configured": True}


@app.post("/api/v1/scan", openapi_extra={"requestBody": {
    "required": True,
    "content": {mime: {"schema": {"type": "string", "format": "binary"}} for mime in FORMATS},
}})
async def scan(request: Request):
    started = monotonic()
    outcome = "internal_error"
    try:
        result = await process_scan(request)
        fields = result.get("fields", {})
        outcome = ("price" if fields.get("price") and request.headers.get("x-savou-price") == "1"
                   else "direct" if fields.get("energy") and not fields["energy"]["needs_review"]
                   else "catalogue" if result.get("catalogue")
                   else "visual" if result.get("visual_candidates")
                   else "review" if fields else "no_reading")
        return result
    except HTTPException as exc:
        outcome = exc.detail["code"] if isinstance(exc.detail, dict) else "http_error"
        raise
    finally:
        if production:
            upload_ms, received, processing_ms = getattr(request.state, "scan_timings", (0, 0, 0))
            monitor.info("savou_scan outcome=%s elapsed_ms=%d upload_ms=%d bytes=%d processing_ms=%d",
                         outcome, round((monotonic() - started) * 1000), upload_ms, received, processing_ms)


async def process_scan(request: Request):
    mime = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if mime not in FORMATS:
        fail(415, "unsupported_image", "Choose a JPEG or PNG photograph.")
    size = request.headers.get("content-length")
    if size is not None:
        if not size.isascii() or not size.isdecimal():
            fail(400, "invalid_image", "The request did not contain a valid photograph.")
        digits = size.lstrip("0")
        if len(digits) > len(str(MAX_UPLOAD)) or int(digits or "0") > MAX_UPLOAD:
            fail(413, "image_too_large", "The photograph must be under 5 MB.")
    retry_after = limits.acquire(request.client.host if request.client else "unknown") if production else None
    if retry_after is not None:
        raise HTTPException(429, detail={"code": "scan_limit", "message": "Scanning is busy. Try again later."},
                            headers={"Retry-After": str(retry_after)})
    try:
        return await read_and_scan(request, mime)
    finally:
        if production:
            limits.release()


async def collect_image(request):
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_UPLOAD:
            fail(413, "image_too_large", "The photograph must be under 5 MB.")
        data.extend(chunk)
        request.state.scan_bytes = len(data)
    return bytes(data)


@app.get("/api/v1/catalogue/confirm")
def confirm_candidate(brand: str = Query(max_length=80), model: str = Query(max_length=80),
                      code: str = Query(max_length=80)):
    product = resolve_candidate(brand, model, code)
    if product is None or (not VEHICLES_ENABLED and product.get("category") in {"motorcycle", "scooter"}):
        fail(404, "catalogue_not_confirmed", "Check the full model code or scan the label.")
    return product


async def read_and_scan(request, mime):
    started = monotonic()
    try:
        data = await asyncio.wait_for(collect_image(request), timeout=10)
    except asyncio.TimeoutError:
        request.state.scan_timings = (round((monotonic() - started) * 1000), getattr(request.state, "scan_bytes", 0), 0)
        fail(408, "upload_timeout", "The photo took too long to upload.")
    received = monotonic()
    try:
        return await run_in_threadpool(validate_and_scan, data, mime,
                                       request.headers.get("x-savou-visual") == "1",
                                       request.headers.get("x-savou-price") == "1")
    except OraclePageError:
        fail(422, "ocr_unsupported", "Oracle could not read this label format or language. Try another photograph or enter details.")
    except RecognitionUnavailable:
        fail(503, "not_configured", "Oracle scanning is not configured on this server. You can enter details manually.")
    except (Timeout, oci.exceptions.RequestException) as exc:
        if isinstance(getattr(exc, "original_exception", exc), Timeout):
            fail(504, "oracle_timeout", "Oracle took too long to respond. Try again or enter details manually.")
        fail(502, "oracle_unreachable", "Savou could not reach Oracle. Try again or enter details manually.")
    except oci.exceptions.ServiceError as exc:
        if exc.status in (401, 403, 404):
            fail(503, "oracle_access", "Oracle rejected the server credentials or compartment access.")
        if exc.status in (408, 504):
            fail(504, "oracle_timeout", "Oracle took too long to respond. Try again or enter details manually.")
        if exc.status == 429:
            fail(503, "oracle_busy", "Oracle is receiving too many requests. Try again shortly.")
        fail(502, "oracle_error", "Oracle could not analyse this photograph. Try another image or enter details manually.")
    except RequestException:
        fail(502, "oracle_unreachable", "Savou could not reach Oracle. Try again or enter details manually.")
    finally:
        request.state.scan_timings = (round((received - started) * 1000), len(data),
                                      round((monotonic() - received) * 1000))


def validate_and_scan(data, mime, visual=False, price_only=False):
    try:
        with Image.open(BytesIO(data)) as image:
            if (image.format != FORMATS[mime] or image.width * image.height > 25_000_000
                    or getattr(image, "n_frames", 1) != 1):
                fail(422, "invalid_image", "Choose a valid JPEG or PNG photograph under 25 megapixels.")
            image.verify()
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError, Image.DecompressionBombError):
        fail(422, "invalid_image", "The photograph could not be read. Try another image.")
    started = monotonic()
    scan = scan_image(data, vehicles=VEHICLES_ENABLED)
    if price_only:
        price = scan["fields"].get("price")
        return {key: scan[key] for key in ("provider", "label_id", "oracle_request_id")} | {
            "status": "complete" if price else "no_supported_fields", "category": None,
            "fields": {"price": price} if price else {},
        }
    scan = enrich_scan(scan, vehicles=VEHICLES_ENABLED)
    return add_visual_candidates(scan, data, vehicles=VEHICLES_ENABLED) if visual and monotonic() - started < 33 else scan
