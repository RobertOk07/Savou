import json
from pathlib import Path
from unittest import TestCase

from .appliances import category
from .catalogue import find_matches, snapshot
from .recognition import extract_fields, label_category
from .test_recognition import row


class ApplianceRecognitionTest(TestCase):
    def fields(self, *lines):
        return extract_fields([row(value, index) for index, value in enumerate(lines)])

    def test_retail_previews_preserve_modes_and_reject_uncertain_energy(self):
        fixtures = Path(__file__).parent / "test_fixtures" / "retail"
        def parse(name):
            return extract_fields(json.loads((fixtures / f"{name}-ocr.json").read_text()), vehicles=False)

        tv = parse("tv")
        self.assertEqual((tv["energy"]["normalized"], tv["energy"]["unit"], tv["energy"]["needs_review"]),
                         ("162", "thousand_hours", False))
        self.assertEqual(tv["energy_profile"]["normalized"], "sdr")
        self.assertEqual(tv["hdr_energy"]["normalized"], "279")
        self.assertEqual(tv["model"]["normalized"], "TQ85Q7FAAU")

        first, second = parse("washer-a"), parse("washer-b")
        for washer in (first, second):
            self.assertTrue(washer["energy"]["needs_review"])
            self.assertNotIn("capacity", washer)
            self.assertNotIn("water", washer)
            self.assertEqual(washer["wash_and_dry_water"]["normalized"], "80")
        self.assertTrue(first["wash_and_dry_energy"]["needs_review"])
        self.assertEqual(first["wash_and_dry_capacity"]["normalized"], "5.0")
        self.assertEqual(first["wash_only_capacity"]["normalized"], "9.0")
        self.assertEqual(second["wash_only_water"]["normalized"], "50")

    def test_dual_cycle_readings_are_never_a_default_estimate(self):
        lines = [
            row("ENERG", 0), row("371 kWh/100 cycles", 1, rect=(.19,.42,.35,.46)),
            row("49 kWh/100 cycles", 2, rect=(.60,.43,.76,.47)),
            row("6 kg", 3, rect=(.22,.52,.31,.56)), row("10 kg", 4, rect=(.63,.53,.71,.57)),
            row("84 L", 5, rect=(.21,.60,.31,.64)), row("52 L", 6, rect=(.64,.61,.72,.65)),
            row("8:35", 7, rect=(.21,.67,.31,.71)), row("3:50", 8, rect=(.64,.68,.74,.72)),
            row("Rs 22 990", 9),
        ]
        found = extract_fields(lines, vehicles=False)
        self.assertEqual(found["wash_and_dry_energy"]["normalized"], "371")
        self.assertEqual(found["wash_only_energy"]["normalized"], "49")
        self.assertFalse(found["wash_only_energy"]["needs_review"])
        self.assertTrue(found["energy"]["needs_review"])
        self.assertEqual(found["price"]["normalized"], "22990")

    def test_washer_basis_and_specs(self):
        evidence = self.fields("Washing machine", "47 kWh / 100 cycles", "8 kg", "48 L", "Model WW80CGC04DAE")
        self.assertEqual(evidence["energy"]["unit"], "hundred_cycles")
        self.assertEqual(evidence["capacity"]["normalized"], "8")
        self.assertEqual(evidence["water"]["unit"], "L/cycle")
        self.assertEqual(evidence["model"]["normalized"], "WW80CGC04DAE")
        self.assertEqual(self.fields("Lave-linge", "0,473 kWh par cycle")["energy"]["normalized"], "0.473")

    def test_vehicle_text_does_not_override_appliance_recognition_when_disabled(self):
        rows = [row(text, index) for index, text in enumerate((
            "Scooter 2.1 L/100 km", "Washing machine", "51 kWh/100 cycles", "50 L", "10 kg",
        ))]
        self.assertEqual(label_category(rows, vehicles=False), "washer")
        self.assertEqual(extract_fields(rows, vehicles=False)["energy"]["unit"], "hundred_cycles")
        self.assertNotIn("energy", extract_fields(rows[:1], vehicles=False))
        self.assertEqual(extract_fields(rows[:1])["energy"]["unit"], "litres_per_100km")

    def test_modern_washer_pictogram_in_separate_box(self):
        rows = [
            row("ENERG'", 0),
            row("51 kWh", 1, rect=(.21, .56, .57, .63)),
            row("10 kg", 2, rect=(.09, .77, .35, .82)),
            row("3:50", 3, rect=(.41, .78, .58, .82)),
            row("50 L", 4, rect=(.70, .78, .86, .82)),
            row("(100)", 5, rect=(.68, .57, .83, .62)),
        ]
        self.assertEqual(label_category(rows), "washer")
        result = extract_fields(rows)
        self.assertEqual((result["energy"]["normalized"], result["energy"]["unit"]), ("51", "hundred_cycles"))
        self.assertEqual(result["water"]["normalized"], "50")
        self.assertNotIn("refrigerator_capacity", result)
        self.assertTrue(extract_fields(rows[:-1])["energy"]["needs_review"])

    def test_legacy_footer_year_needs_corroborating_layout(self):
        rows = [
            row("ENERG", 0), row("EXAMPLE FR12345", 1, rect=(.2, .2, .67, .24)),
            row("252 kWh/annum", 2), row("188 L", 3, rect=(.3, .90, .40, .94)),
            row("98 L", 4, rect=(.46, .90, .53, .94)), row("39 dB", 5, rect=(.59, .89, .68, .93)),
            row("2018/1060", 6, confidence=.84),
        ]
        self.assertEqual(label_category(rows), "refrigerator")
        fields = extract_fields(rows)
        self.assertEqual(fields["refrigerator_capacity"]["normalized"], "188")
        self.assertEqual(fields["freezer_capacity"]["normalized"], "98")
        self.assertTrue(fields["model"]["needs_review"])
        self.assertIsNone(label_category(rows[:3] + rows[-1:]))

    def test_modern_refrigerator_without_readable_regulation_footer(self):
        rows = [
            row("158 kWh/annum", 0), row("74 L", 1, rect=(.21, .72, .35, .76)),
            row("224 L", 2, rect=(.55, .72, .69, .76)), row("35dB", 3, rect=(.42, .82, .55, .86)),
            row("ABCD", 4, rect=(.40, .87, .53, .91)),
        ]
        # Below the volume strip, the dB marker is centered on modern labels.
        self.assertEqual(label_category(rows), "refrigerator")
        fields = extract_fields(rows)
        self.assertEqual(fields["refrigerator_capacity"]["normalized"], "224")
        self.assertEqual(fields["freezer_capacity"]["normalized"], "74")
        self.assertIsNone(label_category([row("158 kWh/annum", 0), rows[3], rows[4]]))

    def test_display_keeps_modes_when_ocr_order_differs(self):
        rows = [
            row("2019/2013", 0),
            row("HDR", 1, rect=(.45, .49, .55, .52)),
            row("63", 2, rect=(.39, .39, .47, .43)),
            row("126", 3, rect=(.41, .53, .48, .56)),
            row("kWh/1000h", 4, rect=(.48, .40, .64, .43)),
            row("kWh/1000h", 5, rect=(.49, .54, .59, .56)),
        ]
        fields = extract_fields(rows)
        self.assertEqual((fields["energy"]["normalized"], fields["energy_profile"]["normalized"]), ("63", "sdr"))
        self.assertEqual(fields["hdr_energy"]["normalized"], "126")

    def test_operating_hours_and_explicit_power(self):
        self.assertEqual(self.fields("50 kWh/1 000 h")["energy"]["unit"], "thousand_hours")
        self.assertEqual(self.fields("Kettle 230 V 50 Hz 2200 W")["energy"]["normalized"], "2200")
        self.assertEqual(self.fields("Air fryer", "Rated input power 1500 W")["energy"]["unit"], "watts")
        self.assertEqual(category("Bouilloire"), "kettle")

    def test_rated_power_range_does_not_become_a_single_wattage(self):
        for text in ("Power: 1850-2200 W", "Input power 1200 W – 1500 W", "Puissance nominale 1,8 à 2,2 kW"):
            self.assertNotIn("energy", self.fields("Kettle", text))
        fields = self.fields("Kettle", "220-240 V 50-60 Hz 2000 W")
        self.assertEqual(fields["energy"]["normalized"], "2000")

    def test_microwave_never_uses_output_as_input(self):
        self.assertNotIn("energy", self.fields("Microwave", "Cooking power 800 W", "230 V 800 W"))
        fields = self.fields("Microwave", "Input power 1250 W, output 800 W")
        self.assertEqual(fields["energy"]["normalized"], "1250")
        self.assertEqual(self.fields("Microwave", "Output 800 W, input 1250 W")["energy"]["normalized"], "1250")

    def test_exact_catalogue_washer(self):
        result = find_matches({"lines": [row("WW80CGC04DAE", 0)]}, snapshot(), "verified_snapshot")
        self.assertEqual(result["match"], "exact")
        self.assertEqual(result["candidates"][0]["energy_value"], 0.473)

    def test_washer_explicit_abbreviated_and_split_consumption(self):
        for lines in [
            ("Washing machine", "48 kWh/100"),
            ("Washing machine", "48 kWh", "100"),
            ("Lave-linge", "48", "kWh", "100"),
        ]:
            with self.subTest(lines=lines):
                energy = self.fields(*lines)["energy"]
                self.assertEqual((energy["normalized"], energy["unit"], energy["needs_review"]), ("48", "hundred_cycles", False))
        self.assertTrue(self.fields("Washing machine", "48 kWh")["energy"]["needs_review"])

    def test_dim_washer_keeps_energy_when_water_is_uncertain(self):
        fixture = Path(__file__).parent / "test_fixtures" / "washer-dim-ocr.json"
        lines = json.loads(fixture.read_text())
        fields = extract_fields(lines, vehicles=False)
        self.assertEqual(label_category(lines, vehicles=False), "washer")
        self.assertEqual((fields["energy"]["normalized"], fields["energy"]["unit"], fields["energy"]["needs_review"]),
                         ("51", "hundred_cycles", False))
        self.assertEqual(fields["capacity"]["unit"], "kg")
        self.assertTrue(fields["water"]["needs_review"])
        without_noise = [line for line in lines if line["text"] != "74dB"]
        self.assertTrue(extract_fields(without_noise, vehicles=False)["energy"]["needs_review"])

    def test_washer_spatially_pairs_a_split_energy_reading(self):
        rows = [
            row("ENERG", 0, rect=(.18, .03, .62, .09)),
            row("44", 1, rect=(.25, .55, .36, .60)),
            row("kWh /", 2, rect=(.38, .55, .50, .60)),
            row("7 kg", 3, rect=(.12, .76, .25, .81)),
            row("3:21", 4, rect=(.42, .76, .56, .81)),
            row("42 L", 5, rect=(.64, .76, .78, .81)),
        ]
        energy = extract_fields(rows, vehicles=False)["energy"]
        self.assertEqual((energy["normalized"], energy["unit"], energy["needs_review"]), ("44", "hundred_cycles", False))
        self.assertNotIn("energy", extract_fields(rows + [row("40", 6, rect=(.29, .55, .37, .60))]))

    def test_legacy_washer_leaves_annual_water_out_of_cycle_fields(self):
        fields = self.fields("2010/1061", "195 kWh/annum", "11659 L / annum", "9,0 kg")
        self.assertEqual(category("2010/1061"), "washer")
        self.assertEqual(fields["energy"]["unit"], "year")
        self.assertEqual(fields["capacity"]["unit"], "kg")
        self.assertNotIn("water", fields)
        split = extract_fields([
            row("2010/1061", 0), row("195", 1, rect=(.46, .50, .57, .55)),
            row("kWh/annum", 2, rect=(.44, .56, .60, .59)),
            row("11659 L / annum", 3, rect=(.16, .76, .35, .80)),
        ])
        self.assertEqual((split["energy"]["normalized"], split["energy"]["unit"]), ("195", "year"))
        self.assertNotIn("water", split)

    def test_washer_recovers_uncertain_unit_from_complete_cycle_panel(self):
        fixture = Path(__file__).parent / "test_fixtures" / "washer-split-unit-ocr.json"
        for lines in json.loads(fixture.read_text()):
            self.assertEqual(label_category(lines, vehicles=False), "washer")
            energy = extract_fields(lines, vehicles=False)["energy"]
            self.assertEqual((energy["normalized"], energy["unit"], energy["needs_review"]),
                             ("47", "hundred_cycles", False))
            for removed in ("100", "47", "8,0 kg"):
                incomplete = [line for line in lines if line["text"] != removed]
                self.assertTrue(extract_fields(incomplete, vehicles=False).get("energy", {}).get("needs_review", True))

    def test_washer_compact_unit_and_equivalent_capacity_readings(self):
        fields = self.fields("ENERGY", "WasherSeries 8kg", "47kWh", "100", "8,0 kg", "3:21", "42 L")
        self.assertEqual(fields["energy"]["unit"], "hundred_cycles")
        self.assertFalse(fields["energy"]["needs_review"])
        self.assertFalse(fields["capacity"]["needs_review"])
        self.assertTrue(self.fields("Washing machine", "8 kg", "9 kg")["capacity"]["needs_review"])

    def test_dishwasher_safe_parts_do_not_override_appliance_category(self):
        lines = ("Digital Airfryer", "Power: 1425 W", "Dishwasher\nIncluded: double layer\nsafe basket")
        self.assertEqual(category("\n".join(lines)), "air_fryer")
        self.assertEqual(self.fields(*lines)["energy"]["normalized"], "1425")
        self.assertEqual(category("Dishwasher\nScale from A to G"), "appliance")

    def test_air_fryer_recovers_input_from_rating_plate_layouts(self):
        for lines, watts in [
            (("AIR-FRYER", "Rated power 1500 W"), "1500"),
            (("TOWER", "MODEL", "T17021", "220-240V~ 50/60Hz", "CEUK", "1500W"), "1500"),
            (("Friteuse à air", "220–240 V ~ 50/60 Hz", "1400W"), "1400"),
            (("Air fryer", "Input power", "1.5 kW"), "1500"),
        ]:
            with self.subTest(lines=lines):
                energy = self.fields(*lines)["energy"]
                self.assertEqual((energy["normalized"], energy["unit"]), (watts, "watts"))
        self.assertNotIn("energy", self.fields("Air fryer", "USB output 15W"))
        self.assertNotIn("energy", self.fields("MODEL", "220-240V ~ 50Hz", "1500W", "Output power 900W"))
        self.assertNotIn("energy", self.fields("MODEL", "220-240V ~ 50Hz", "1500W", "900W"))

    def test_tv_defaults_to_sdr_and_keeps_hdr_separate(self):
        for lines in [
            ("Television", "SDR 105 kWh/1000h", "HDR 160 kWh/1 000 h"),
            ("2019/2013", "105 kWh/1000h", "HDR", "160", "kWh/1000h"),
            ("ENERG", "105 kWh/1000h", "HDR", "160 kWh/1,000h"),
        ]:
            with self.subTest(lines=lines):
                fields = self.fields(*lines)
                self.assertEqual((fields["energy"]["normalized"], fields["energy"]["unit"]), ("105", "thousand_hours"))
                self.assertFalse(fields["energy"]["needs_review"])
                self.assertEqual(fields["energy_profile"]["normalized"], "sdr")
                self.assertEqual(fields["hdr_energy"]["normalized"], "160")
        hdr_only = self.fields("HDR 160 kWh/1000h")
        self.assertEqual(hdr_only["energy_profile"]["normalized"], "hdr")
        self.assertEqual(hdr_only["energy"]["normalized"], "160")
        self.assertTrue(self.fields("Television", "105 kWh/1000h", "160 kWh/1000h")["energy"]["needs_review"])

    def test_mandine_rating_plate_reported_text(self):
        # Transcribed from the acceptance report. This is not an Oracle replay.
        for rating in ("230V~50Hz 1500W", "230V50Hz1500W", "230V~50Hz 1 500 W"):
            with self.subTest(rating=rating):
                evidence = self.fields("Mandine", "MAF1350-21", rating)["energy"]
                self.assertEqual((evidence["normalized"], evidence["unit"], evidence["needs_review"]), ("1500", "watts", False))
        self.assertIsNone(category("Mandine MAF1350-21"))

    def test_uncertain_compact_wattage_prompts_confirmation(self):
        evidence = self.fields("Mandine", "230V~50Hz 15OOW")["energy"]
        self.assertEqual((evidence["raw"], evidence["normalized"], evidence["unit"]), ("15OO", "1500", "watts"))
        self.assertTrue(evidence["needs_review"])
        self.assertNotIn("energy", self.fields("230V~50Hz 1500W", "Output 900W"))
        self.assertNotIn("energy", self.fields("230V~50Hz 1500W 900W"))

    def test_mandine_screenshot_oracle_replay(self):
        path = Path(__file__).with_name("test_fixtures") / "mandine-maf1350-21.oracle.json"
        captured = json.loads(path.read_text(encoding="utf-8"))
        evidence = extract_fields(captured["lines"])["energy"]
        self.assertEqual(evidence["normalized"], "1500")
        self.assertEqual(evidence["unit"], "watts")
        self.assertFalse(evidence["needs_review"])

    def test_motorcycle_fuel_units_and_manufacturer_dual_print(self):
        direct = self.fields("Motorcycle", "Manufacturer:Suzuki", "Model SV650A", "Fuel consumption 4.1 L/100 km [24.3 km/L]")
        self.assertEqual(direct["energy"]["unit"], "litres_per_100km")
        self.assertEqual(direct["energy"]["normalized"], "4.1")
        self.assertFalse(direct["energy"]["needs_review"])
        self.assertEqual(direct["brand"]["normalized"], "Suzuki")
        self.assertEqual(category("SPORTYSCOOTER\nMOTORCYCLES"), "scooter")
        self.assertEqual(self.fields("Scooter", "52,6 km/L")["energy"]["unit"], "km_per_litre")
        self.assertEqual(self.fields("Moto", "52.6", "km/L")["energy"]["normalized"], "52.6")
        self.assertTrue(self.fields("Scooter", "1.9 L/100 km", "25 km/L")["energy"]["needs_review"])
        self.assertNotIn("energy", self.fields("Motorcycle", "Tank capacity 14 L", "Top speed 130 km/h"))

    def test_verified_suzuki_catalogue_keeps_exact_variant_and_fuel_basis(self):
        match = find_matches({"lines": [row("UN125", 0)]}, snapshot(), "verified_snapshot")
        self.assertEqual(match["match"], "exact")
        product = match["candidates"][0]
        self.assertEqual((product["category"], product["energy_value"], product["energy_unit"]), ("scooter", 1.9, "litres_per_100km"))
        # The specific model can refine a generic motorcycle heading on a dealer card.
        self.assertEqual(find_matches({"category": "motorcycle", "lines": [row("UN125", 0)]},
                                      snapshot(), "verified_snapshot")["candidates"][0]["category"], "scooter")
        self.assertIsNone(find_matches({"category": "refrigerator", "lines": [row("UN125", 0)]}, snapshot(), "verified_snapshot"))
