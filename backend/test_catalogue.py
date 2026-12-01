import unittest
from unittest.mock import patch

from .catalogue import enrich_scan, find_matches, matching_energy, records, snapshot
from .test_recognition import row


class CatalogueTests(unittest.TestCase):
    def match(self, *lines):
        return find_matches({"lines": list(lines)}, snapshot(), "verified_snapshot")

    def test_exact_catalogue_consumption_corroborates_only_compatible_readings(self):
        rated = {"energy_unit": "hundred_cycles", "energy_value": 51}
        self.assertTrue(matching_energy({"normalized": "51", "unit": None}, rated))
        self.assertTrue(matching_energy({"normalized": "0.51", "unit": "cycle"}, rated))
        self.assertFalse(matching_energy({"normalized": "51", "unit": "year"}, rated))
        self.assertFalse(matching_energy({"normalized": "50", "unit": None}, rated))
        self.assertFalse(matching_energy({"normalized": "51", "alternatives": [{"normalized": "57"}]}, rated))

    def test_exact_variant_and_distinct_models(self):
        exact = self.match(row("Model No.: RF59C701EB1/EF", 0))
        self.assertEqual(exact["match"], "exact")
        self.assertEqual(exact["candidates"][0]["annual_kwh"], 362)
        candidates = self.match(row("RF59C701EB1 / EF", 0), row("RF65DB970E22EF", 1))
        self.assertEqual(candidates["match"], "confirm")
        self.assertEqual(len(candidates["candidates"]), 2)

    def test_variantless_and_uncertain_matches_require_confirmation(self):
        self.assertEqual(self.match(row("RF59C701EB1", 0))["match"], "confirm")
        self.assertEqual(self.match(row("RF59C701EB1/EF", 0, 0.85))["match"], "confirm")
        self.assertEqual(self.match(row("RF59C701EB1/EF", 0), row("Model: ABC123456", 1))["match"], "confirm")

    def test_known_full_code_corroborates_only_a_matching_uncertain_reading(self):
        scan = {"lines": [row("Model:RF59C701EB1/EF", 0)],
                "fields": {"energy": {"normalized": "362", "needs_review": True}}}
        self.assertEqual(find_matches(scan, snapshot(), "verified_snapshot")["match"], "exact")
        scan["fields"]["energy"]["normalized"] = "365"
        self.assertIsNone(find_matches(scan, snapshot(), "verified_snapshot"))
        scan["fields"]["energy"]["normalized"] = "362"
        scan["fields"]["energy"]["alternatives"] = [{"normalized": "365"}]
        self.assertIsNone(find_matches(scan, snapshot(), "verified_snapshot"))

    def test_unlisted_and_unreliable_identifiers_do_not_match(self):
        for line in [row("RF59C701EB1/EZ", 0), row("RF59C701EB1/EF", 0, 0.5), row("IDENTIFIER", 0)]:
            with self.subTest(line=line["text"]):
                self.assertIsNone(self.match(line))

    def test_verified_avenis_alias_matches_branded_and_split_model_names(self):
        for lines in [(row("Suzuki Avenis 125", 0),), (row("SUZUKI", 0), row("Avenis", 1), row("125", 2))]:
            with self.subTest(lines=lines):
                result = self.match(*lines)
                self.assertEqual(result["match"], "exact")
                self.assertEqual(result["candidates"][0]["variant"], "UN125")
        self.assertEqual(self.match(row("Avenis 125", 0))["match"], "confirm")
        self.assertEqual(self.match(row("Suzuki Avenis 125", 0, .82))["match"], "confirm")
        self.assertEqual(self.match(row("Suzuki", 0), row("Model: Avenis 125", 1), row("Model: XY125Z", 2))["match"], "confirm")
        self.assertEqual(self.match(row("Suzuki GSX-8R", 0))["match"], "confirm")
        self.assertEqual(self.match(row("GSX-800RQ", 0))["match"], "exact")
        self.assertIsNone(self.match(row("Suzuki GSX-8S", 0)))


    @patch("backend.catalogue.records", return_value=(snapshot(), "verified_snapshot"))
    def test_consumer_catalogue_does_not_return_vehicle_records(self, _):
        scan = {"lines": [row("Model:UN125", 0)], "text": "Model:UN125", "fields": {}}
        self.assertNotIn("catalogue", enrich_scan(scan, vehicles=False))
        self.assertEqual(enrich_scan(scan)["catalogue"]["match"], "exact")

    @patch("backend.catalogue.records", return_value=(snapshot(), "verified_snapshot"))
    def test_valid_fuel_evidence_can_gain_exact_identity_without_replacing_reading(self, _):
        reading = {"normalized": "54", "unit": "km_per_litre", "needs_review": False}
        scan = {"lines": [row("Model:UN125", 0)], "text": "Model:UN125", "fields": {"energy": reading}}
        result = enrich_scan(scan)
        self.assertEqual(result["catalogue"]["match"], "exact")
        self.assertEqual(result["catalogue"]["candidates"][0]["category"], "scooter")
        self.assertIs(result["fields"]["energy"], reading)

    @patch("backend.catalogue.records", return_value=(snapshot(), "verified_snapshot"))
    def test_exact_model_enriches_readable_electricity_without_an_intermediate_review(self, _):
        energy = {"normalized": "360", "unit": "year", "needs_review": False}
        fields = {"energy": energy, "model": {"normalized": "RF59C701EB1/EF", "needs_review": False}}
        scan = {"lines": [row("RF59C701EB1/EF", 0)], "text": "RF59C701EB1/EF",
                "fields": fields, "category": "refrigerator"}
        exact = enrich_scan(scan)
        self.assertEqual(exact["catalogue"]["match"], "exact")
        self.assertIs(exact["fields"]["energy"], energy)
        partial = {**scan, "lines": [row("RF59C701EB1", 0)], "text": "RF59C701EB1"}
        self.assertNotIn("catalogue", enrich_scan(partial))

    @patch("backend.catalogue.records")
    def test_existing_energy_path_does_not_query_catalogue(self, load):
        scan = {"fields": {"energy": {"normalized": "362"}}}
        self.assertIs(enrich_scan(scan), scan)
        load.assert_not_called()

    @patch("backend.catalogue._CACHE", ())
    @patch("backend.catalogue.oracle_rows", side_effect=OSError)
    @patch.dict("os.environ", {"SAVOU_CATALOGUE_DSN": "test"})
    def test_oracle_outage_uses_explicit_snapshot(self, _):
        with self.assertLogs("backend.catalogue", level="WARNING"):
            catalogue, source = records()
        self.assertEqual(source, "verified_snapshot")
        self.assertEqual(len(catalogue), len(snapshot()))


if __name__ == "__main__":
    unittest.main()
