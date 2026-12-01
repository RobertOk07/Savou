import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import oci

from . import visual_search as visual
from .catalogue import snapshot


class VisualSearchTests(unittest.TestCase):
    def setUp(self):
        catalogue = {(row["brand"], row.get("variant", row["model"])) for row in snapshot()}
        self.assertTrue(all((row["brand"], row["model"]) in catalogue
                            for row, _ in visual.reference_index()))

    def test_counter_survives_independent_calls_and_caps_concurrency(self):
        with tempfile.TemporaryDirectory() as tmp, ThreadPoolExecutor(max_workers=8) as pool:
            db = Path(tmp) / "ledger"
            self.assertEqual(sum(pool.map(lambda _: visual.reserve_call(db, 3), range(12))), 3)
            self.assertFalse(visual.reserve_call(db, 3))

    @patch.object(visual, "embed")
    def test_label_and_code_paths_never_call_embedding(self, provider):
        for scan in ({"fields": {"energy": {"needs_review": True}}}, {"catalogue": {"match": "exact"}},
                     {"catalogue": {"match": "confirm"}}, {"fields": {"model": {"raw": "AB1234"}}},
                     {"fields": {"price": {"normalized": "20000"}}}):
            self.assertIs(visual.add_visual_candidates(scan, b""), scan)
        provider.assert_not_called()

    @patch.object(visual, "records")
    def test_confirmation_requires_exact_full_code_and_oracle(self, catalogue):
        catalogue.return_value = snapshot(), "oracle_autonomous_database"
        self.assertIsNone(visual.resolve_candidate("Samsung", "RF59C701EB1/EF", "RF59C701EB1"))
        self.assertIsNone(visual.resolve_candidate("Samsung", "RF59C701EB1/EF", "RF59C701EB1/EU"))
        product = visual.resolve_candidate("Samsung", "RF59C701EB1/EF", "rf59c701eb1 / ef")
        self.assertEqual(product["annual_kwh"], 362)
        self.assertEqual(visual.resolve_candidate("Suzuki", "UN125", "Avenis 125")["variant"], "UN125")
        self.assertIsNone(visual.resolve_candidate("Suzuki", "GSX-800RQ", "GSX-8R"))
        self.assertEqual(visual.resolve_candidate("Suzuki", "GSX-800RQ", "GSX-800RQ")["model"], "GSX-8R")
        catalogue.return_value = snapshot(), "verified_snapshot"
        self.assertIsNone(visual.resolve_candidate("Samsung", "RF59C701EB1/EF", "RF59C701EB1/EF"))

    def test_brand_only_reranks_and_results_never_include_specifications(self):
        refs = [(row, (0.8, 0.6), {}) for row, _ in visual.reference_index()]
        scan = {"lines": [{"text": "Hisense", "confidence": .99}]}
        result = visual.rank_candidates((1, 0), refs, scan)
        self.assertEqual(len(result), 3)
        self.assertEqual(result[0]["brand"], "Hisense")
        self.assertTrue(all(set(row) == {"brand", "model", "image_url"} for row in result))

    @patch.object(visual, "reserve_call", return_value=True)
    @patch.object(visual, "jpeg_uri", return_value="uri")
    @patch.object(visual, "embed", return_value=(1.0, 0.0))
    def test_generic_road_hint_keeps_scooter_candidates(self, _embed, _jpeg, _reserve):
        motorcycle = {"brand": "Example", "model": "MOTOR1", "image_url": "road"}
        scooter = {"brand": "Example", "model": "SCOOT1", "image_url": "step-through"}
        refs = ((motorcycle, (.7, .3), {"category": "motorcycle"}),
                (scooter, (.8, .2), {"category": "scooter"}))
        with patch.object(visual, "verified_references", return_value=refs), patch.dict("os.environ", {
            "SAVOU_VISUAL_LEDGER": "stub", "SAVOU_VISUAL_CALL_LIMIT": "1",
            "SAVOU_VISUAL_EXPIRES": "2099-01-01T00:00:00+00:00",
        }):
            generic = visual.add_visual_candidates({"category": "motorcycle", "fields": {}}, b"")
            explicit = visual.add_visual_candidates({"category": "scooter", "fields": {}}, b"")
        self.assertEqual([row["model"] for row in generic["visual_candidates"]], ["SCOOT1", "MOTOR1"])
        self.assertEqual([row["model"] for row in explicit["visual_candidates"]], ["SCOOT1"])

    @patch.object(visual, "jpeg_uri", return_value="uri")
    @patch.object(visual, "records", return_value=(snapshot(), "oracle_autonomous_database"))
    @patch.object(visual, "embed")
    def test_failed_provider_consumes_reservation_and_preserves_ocr(self, embed, _records, _jpeg):
        embed.side_effect = oci.exceptions.ServiceError(403, "NotAuthorized", {}, "Denied")
        with tempfile.TemporaryDirectory() as tmp, patch.dict("os.environ", {
            "SAVOU_VISUAL_LEDGER": str(Path(tmp) / "ledger"), "SAVOU_VISUAL_CALL_LIMIT": "1",
            "SAVOU_VISUAL_EXPIRES": "2099-01-01T00:00:00+00:00",
        }):
            scan = {"fields": {}, "status": "no_supported_fields", "category": "washer"}
            self.assertIs(visual.add_visual_candidates(scan, b""), scan)
            self.assertIs(visual.add_visual_candidates(scan, b""), scan)
            embed.assert_called_once()

    @patch.object(visual, "jpeg_uri", return_value="uri")
    @patch.object(visual, "records", return_value=(snapshot(), "oracle_autonomous_database"))
    @patch.object(visual, "embed", return_value=(1,) + (0,) * 255)
    def test_visual_search_requires_compatible_category(self, embed, _records, _jpeg):
        with tempfile.TemporaryDirectory() as tmp, patch.dict("os.environ", {
            "SAVOU_VISUAL_LEDGER": str(Path(tmp) / "ledger"), "SAVOU_VISUAL_CALL_LIMIT": "5",
            "SAVOU_VISUAL_EXPIRES": "2099-01-01T00:00:00+00:00",
        }):
            for category in (None, "appliance", "fan", "microwave", "television"):
                scan = {"fields": {}, "category": category}
                self.assertIs(visual.add_visual_candidates(scan, b""), scan)
            embed.assert_not_called()
            candidates = visual.add_visual_candidates({"fields": {}, "category": "washer"}, b"")["visual_candidates"]
            models = {item["model"] for item in candidates}
            self.assertEqual(len(models), 3)
            self.assertLessEqual(models, {row.get("variant", row["model"]) for row in snapshot() if row["category"] == "washer"})
            embed.assert_called_once()

    def test_multiple_photos_rank_one_candidate_and_consider_verified_specs(self):
        refs = [
            ({"brand": "Samsung", "model": "TEST1", "image_url": "front"}, (.8, .6), {"category": "washer", "capacity_kg": 8}),
            ({"brand": "Samsung", "model": "TEST1", "image_url": "side"}, (.83, .6), {"category": "washer", "capacity_kg": 8}),
            ({"brand": "Samsung", "model": "TEST2", "image_url": "another"}, (.82, .6), {"category": "washer", "capacity_kg": 11}),
        ]
        scan = {"fields": {"capacity": {"normalized": "11", "confidence": .99, "needs_review": False}}}
        candidates = visual.rank_candidates((1, 0), refs, scan)
        self.assertEqual([item["model"] for item in candidates], ["TEST2", "TEST1"])
        self.assertEqual(candidates[1]["image_url"], "side")
        self.assertEqual([item["capacity_kg"] for item in candidates], [11, 8])
        self.assertTrue(all("energy_value" not in item for item in candidates))

    @patch.object(visual, "jpeg_uri", return_value="uri")
    @patch.object(visual, "embed", return_value=(1,) + (0,) * 255)
    @patch.object(visual, "verified_references")
    def test_new_refrigerator_views_require_distinguishing_evidence(self, refs, _embed, _jpeg):
        vector = (1,) + (0,) * 255
        refs.return_value = [
            ({"brand": "A", "model": "OLD1", "image_url": "old"}, vector, {"category": "refrigerator"}),
            ({"brand": "A", "model": "NEW1", "image_url": "new", "requires_specification": True}, vector,
             {"category": "refrigerator", "freezer_l": 100}),
        ]
        with tempfile.TemporaryDirectory() as tmp, patch.dict("os.environ", {
            "SAVOU_VISUAL_LEDGER": str(Path(tmp) / "ledger"), "SAVOU_VISUAL_CALL_LIMIT": "5",
            "SAVOU_VISUAL_EXPIRES": "2099-01-01T00:00:00+00:00",
        }):
            scan = {"category": "refrigerator", "fields": {}}
            candidates = visual.add_visual_candidates(scan, b"")["visual_candidates"]
            self.assertEqual([item["model"] for item in candidates], ["OLD1"])
            scan["fields"]["freezer_capacity"] = {"normalized": "100", "confidence": .99, "needs_review": False}
            candidates = visual.add_visual_candidates(scan, b"")["visual_candidates"]
            self.assertEqual([item["model"] for item in candidates], ["NEW1", "OLD1"])
