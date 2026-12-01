import io
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import HTTPException
from PIL import Image

from . import main, recognition
from .scan_limits import ScanLimits


class Request:
    def __init__(self, chunks, headers=None):
        self.chunks = chunks
        self.headers = headers or {"content-type": "image/jpeg"}
        self.client = None
        self.state = SimpleNamespace()

    async def stream(self):
        for chunk in self.chunks:
            yield chunk


class ScanDeploymentTests(unittest.IsolatedAsyncioTestCase):
    def test_rate_concurrency_and_shared_budget(self):
        clock = [100]
        limits = ScanLimits(1, 2, 1, clock=lambda: clock[0])
        self.assertIsNone(limits.acquire("a"))
        self.assertEqual(limits.acquire("b"), 5)
        limits.release()
        self.assertEqual(limits.acquire("a"), 61)
        self.assertIsNone(limits.acquire("b"))
        limits.release()
        self.assertGreater(limits.acquire("c"), 60)
        clock[0] += 86400
        self.assertIsNone(limits.acquire("a"))

    async def test_upload_limits_do_not_call_ocr(self):
        too_large = Request([], {"content-type": "image/jpeg", "content-length": str(main.MAX_UPLOAD + 1)})
        chunked = Request([b"a" * main.MAX_UPLOAD, b"b"])
        with patch.object(main, "scan_image") as ocr:
            for request in (too_large, chunked):
                with self.assertRaises(HTTPException) as error:
                    await main.scan(request)
                self.assertEqual(error.exception.status_code, 413)
            ocr.assert_not_called()

    async def test_valid_image_and_stable_throttle_response(self):
        photo = io.BytesIO()
        Image.new("RGB", (16, 16)).save(photo, "JPEG")
        limits = ScanLimits(1, 5, 2)
        with patch.object(main, "production", True), patch.object(main, "limits", limits):
            with patch.object(main, "scan_image", return_value={"status": "complete"}) as ocr:
                self.assertEqual(await main.scan(Request([photo.getvalue()])), {"status": "complete"})
                ocr.assert_called_once_with(photo.getvalue(), vehicles=main.VEHICLES_ENABLED)
                with self.assertRaises(HTTPException) as error:
                    await main.scan(Request([photo.getvalue()]))
                self.assertEqual(error.exception.status_code, 429)
                self.assertIn("Retry-After", error.exception.headers)
        self.assertEqual(limits.active, 0)

    async def test_price_only_strips_other_fields_and_skips_matching(self):
        photo = io.BytesIO()
        Image.new("RGB", (16, 16)).save(photo, "JPEG")
        price = {"normalized": "95000", "unit": "MUR", "needs_review": True}
        result = {"provider": "oracle_document_understanding", "label_id": "label",
                  "oracle_request_id": "oracle", "fields": {"price": price, "energy": {"normalized": "180"}},
                  "category": "refrigerator", "text": "unrelated"}
        with patch.object(main, "scan_image", return_value=result), patch.object(main, "enrich_scan") as catalogue:
            response = await main.scan(Request([photo.getvalue()], {"content-type": "image/jpeg", "x-savou-price": "1"}))
        catalogue.assert_not_called()
        self.assertEqual(response["fields"], {"price": price})
        self.assertIsNone(response["category"])
        self.assertNotIn("text", response)

    def test_production_auth_never_loads_personal_profiles(self):
        with patch.dict(recognition.os.environ, {"SAVOU_ENV": "production", "OCI_AUTH_MODE": "profile"}):
            with self.assertRaises(recognition.RecognitionUnavailable):
                recognition.oracle_client()
        settings = {"SAVOU_ENV": "production", "OCI_AUTH_MODE": "instance_principal", "OCI_COMPARTMENT_ID": "compartment"}
        with patch.dict(recognition.os.environ, settings, clear=True):
            with patch.object(recognition, "instance_principal_client") as client:
                recognition.oracle_client()
                client.assert_called_once_with("eu-frankfurt-1", "compartment")
