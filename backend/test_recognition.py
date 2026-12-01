import unittest
from io import BytesIO
from unittest.mock import Mock, patch

from fastapi import HTTPException
from PIL import Image
from starlette.requests import Request

from .main import health, scan
from .recognition import RecognitionUnavailable, extract_fields, scan_image


def row(text, index, confidence=0.98, rect=None):
    polygon = [] if rect is None else [
        {"x": x, "y": y}
        for x, y in [(rect[0], rect[1]), (rect[2], rect[3])]
    ]
    return {"id": f"1:{index}", "page": 1, "text": text, "confidence": confidence, "polygon": polygon}


class RecognitionTests(unittest.TestCase):
    def test_full_consumption_heading_supplies_unambiguous_period(self):
        for heading, unit in [("Annual energy consumption 165 kWh", "year"),
                              ("Consommation mensuelle 18 kWh", "month")]:
            field = extract_fields([row(heading, 0)])["energy"]
            self.assertEqual(field["unit"], unit)
            self.assertFalse(field["needs_review"])
        self.assertTrue(extract_fields([row("165 kWh", 0)])["energy"]["needs_review"])

    def test_modern_washer_panel_recovers_missing_cycle_badge(self):
        label = [
            row("ENERG'", 0, rect=(.3, .05, .8, .12)),
            row("51 kWh", 1, rect=(.2, .55, .58, .62)),
            row("10 kg", 2, rect=(.1, .77, .35, .81)),
            row("3:50", 3, rect=(.41, .78, .58, .82)),
            row("50 L", 4, rect=(.7, .78, .86, .82)),
        ]
        field = extract_fields(label)["energy"]
        self.assertEqual((field["normalized"], field["unit"], field["needs_review"]),
                         ("51", "hundred_cycles", False))
        self.assertEqual(extract_fields(label)["water"]["normalized"], "50")
        weak_reading = {**label[1], "confidence": .80}
        self.assertTrue(extract_fields([label[0], weak_reading, *label[2:]])["energy"]["needs_review"])
        self.assertTrue(extract_fields(label[:-1])["energy"]["needs_review"])
        self.assertTrue(extract_fields([*label, row("59 kWh", 5)])["energy"]["needs_review"])
        self.assertTrue(extract_fields([*label, row("Washer dryers", 5)])["energy"]["needs_review"])

    def test_price_requires_currency_or_purchase_context(self):
        for value in ("Suzuki Avenis 125", "Model: RS 485", "Fuel tank 5.2 L", "Price: 105 km/h",
                      "Deposit MUR 5000", "Monthly instalment Rs 1999", "Installment Rs 1999", "Shipping Rs 500", "Model number 125 and RS 485"):
            self.assertNotIn("price", extract_fields([row(value, 0)]), value)
        for value, expected in [("Avenis 125 Rs 95 000", "95000"), ("Price: 95000", "95000"),
                                ("95000 MUR", "95000"), ("₨ 95 000", "95000")]:
            found = extract_fields([row(value, 0)])["price"]
            self.assertEqual(found["normalized"], expected, value)
            self.assertTrue(found["needs_review"])

    def test_zero_optional_capacity_is_discarded(self):
        fields = extract_fields([row("185 kWh/year", 0), row("Total capacity 0 L", 1)])
        self.assertNotIn("capacity", fields)
        self.assertEqual(fields["energy"]["normalized"], "185")

    def test_aligned_energy_and_price_tag(self):
        fields = extract_fields([
            row("252", 0, rect=(0.55, 0.58, 0.65, 0.62)),
            row("188", 1, rect=(0.30, 0.59, 0.38, 0.62)),
            row("kWh/annum", 2, rect=(0.53, 0.63, 0.69, 0.66)),
            row("Rs 17,990", 3),
        ])
        self.assertEqual(fields["energy"]["normalized"], "252")
        self.assertEqual(fields["energy"]["source_ids"], ["1:0", "1:2"])
        self.assertFalse(fields["energy"]["needs_review"])
        self.assertIsNone(fields["price"]["normalized"])
        self.assertTrue(fields["price"]["needs_review"])

    def test_french_period_and_conflicting_candidates(self):
        self.assertEqual(extract_fields([row("185 kWh par an", 0)])["energy"]["unit"], "year")
        field = extract_fields([row("10,2 kWh/mois", 0), row("12 kWh/mois", 1)])["energy"]
        self.assertTrue(field["needs_review"])
        self.assertEqual([item["normalized"] for item in field["alternatives"]], ["10.2", "12"])
        self.assertNotIn("energy", extract_fields([row("240 W", 0), row("39 dB", 1)]))
        self.assertTrue(extract_fields([row("185 kWh", 0)])["energy"]["needs_review"])

    def test_french_table_and_legacy_overlap_do_not_mix_labels(self):
        french = [
            row("Consommation d'nergie kWh/an", 0, rect=(.038, .579, .603, .601)),
            row("274", 1, rect=(.724, .589, .901, .639)),
            row("110", 2, rect=(.884, .650, .971, .670)),
        ]
        legacy = [
            row("280", 3, rect=(.56, .613, .837, .690)),
            row("kWh/annum", 4, rect=(.558, .675, .864, .714)),
        ]
        for lines, expected in [(french, "274"), (legacy, "280")]:
            energy = extract_fields(lines)["energy"]
            self.assertEqual(energy["normalized"], expected)
            self.assertFalse(energy["needs_review"])
        composite = extract_fields(french + legacy)["energy"]
        self.assertTrue(composite["needs_review"])
        self.assertEqual({item["normalized"] for item in composite["alternatives"]}, {"274", "280"})

    def test_unrelated_numbers_and_rating(self):
        fields = extract_fields([row("Model 110 kWh/year", 0), row("Bruit 38 dB", 1),
                                 row("Classe énergétique A++ (ancienne échelle)", 2)])
        self.assertNotIn("energy", fields)
        self.assertEqual(fields["noise"]["normalized"], "38")
        self.assertEqual(fields["rating"]["normalized"], "A++")

    def test_layout_version_controls_compartment_order(self):
        volumes = [row("120 L", 0, rect=(.15, .78, .37, .81)),
                   row("289 L", 1, rect=(.41, .78, .61, .81)),
                   row("35dB", 2, rect=(.69, .78, .87, .81))]
        self.assertNotIn("freezer_capacity", extract_fields(volumes))
        for regulation, expected_freezer in [("2019/2016", "120"), ("2010/1060", "289")]:
            fields = extract_fields(volumes + [row(regulation, 3)])
            self.assertEqual(fields["freezer_capacity"]["normalized"], expected_freezer)

    def test_french_fallback_preserves_other_fields_and_requires_review_on_conflict(self):
        client = Mock()
        client.analyze_document.return_value.headers = {}
        english = [row("Fabricant Example", 0), row("110 kWh/an", 1, 0.8)]
        french = [row("274 kWh/an", 0)]
        with patch.dict("os.environ", {"OCI_OCR_LANGUAGE": "ENG"}), \
                patch("backend.recognition.oracle_client", return_value=(client, "test")), \
                patch("backend.recognition.source_rows", side_effect=[(english, []), (french, [])]):
            scan = scan_image(b"fixture")
        self.assertEqual([call.args[0].language for call in client.analyze_document.call_args_list], ["ENG", "fr"])
        self.assertEqual(scan["fields"]["brand"]["normalized"], "Example")
        energy = scan["fields"]["energy"]
        self.assertTrue(energy["needs_review"])
        self.assertEqual([item["normalized"] for item in energy["alternatives"]], ["110", "274"])
        self.assertEqual(energy["alternatives"][1]["source_ids"], ["fr:1:0"])


def upload(content, mime):
    async def receive():
        return {"type": "http.request", "body": content, "more_body": False}

    return Request({"type": "http", "headers": [(b"content-type", mime.encode())]}, receive)


class ScanApiTests(unittest.IsolatedAsyncioTestCase):
    async def test_health_and_bad_inputs(self):
        self.assertEqual(health(), {"status": "ok"})
        for content, mime, status in [
            (b"text", "text/plain", 415),
            (b"text", "image/jpeg", 422),
            (b"0" * (5 * 1024 * 1024 + 1), "image/jpeg", 413),
        ]:
            with self.assertRaises(HTTPException) as failure:
                await scan(upload(content, mime))
            self.assertEqual(failure.exception.status_code, status)

    async def test_unavailable_provider_reports_failure(self):
        file = BytesIO()
        Image.new("RGB", (20, 20)).save(file, format="JPEG")
        with patch("backend.main.scan_image", side_effect=RecognitionUnavailable()):
            with self.assertRaises(HTTPException) as failure:
                await scan(upload(file.getvalue(), "image/jpeg"))
        self.assertEqual(failure.exception.detail["code"], "not_configured")
