"""Synchronous Oracle Document Understanding OCR and conservative label extraction."""

import base64
import os
import re
from functools import lru_cache
from hashlib import sha256
from pathlib import Path
from time import monotonic

import oci
from oci._vendor.requests.exceptions import RequestException
from oci.ai_document import AIServiceDocumentClient
from oci.ai_document.models import AnalyzeDocumentDetails, DocumentTextExtractionFeature, InlineDocumentDetails


class RecognitionUnavailable(Exception):
    pass


class OraclePageError(Exception):
    pass


@lru_cache(maxsize=1)
def instance_principal_client(region, compartment):
    no_retry = oci.retry.NoneRetryStrategy()
    signer = oci.auth.signers.InstancePrincipalsSecurityTokenSigner(
        retry_strategy=no_retry, federation_client_retry_strategy=no_retry,
    )
    return AIServiceDocumentClient(
        {"region": region}, signer=signer, timeout=(5, 22), retry_strategy=oci.retry.NoneRetryStrategy()
    ), compartment


def oracle_client():
    try:
        region = os.environ.get("OCI_REGION", "eu-frankfurt-1")
        mode = os.environ.get("OCI_AUTH_MODE", "profile")
        if mode == "instance_principal":
            return instance_principal_client(region, os.environ["OCI_COMPARTMENT_ID"])
        if mode != "profile" or os.environ.get("SAVOU_ENV") == "production":
            raise RecognitionUnavailable()
        config = oci.config.from_file(
            os.environ.get("OCI_CONFIG_FILE", oci.config.DEFAULT_LOCATION),
            os.environ.get("OCI_PROFILE", oci.config.DEFAULT_PROFILE),
        )
        config["region"] = region
        signer = None
        if config.get("security_token_file"):
            token = Path(config["security_token_file"]).expanduser().read_text().strip()
            key = oci.signer.load_private_key_from_file(config["key_file"], config.get("pass_phrase"))
            signer = oci.auth.signers.SecurityTokenSigner(token, key)
        compartment = os.environ.get("OCI_COMPARTMENT_ID") or config["tenancy"]
        return AIServiceDocumentClient(
            config, signer=signer, timeout=(5, 22), retry_strategy=oci.retry.NoneRetryStrategy()
        ), compartment
    except (OSError, KeyError, ValueError, oci.exceptions.ClientError) as exc:
        raise RecognitionUnavailable() from exc


def polygon(item):
    shape = getattr(item, "bounding_polygon", None)
    vertices = getattr(shape, "normalized_vertices", None) or []
    return [{"x": vertex.x, "y": vertex.y} for vertex in vertices]


def source_rows(pages):
    lines = []
    words = []
    for page in pages:
        for index, line in enumerate(page.lines or []):
            lines.append({
                "id": f"{page.page_number}:{index}",
                "page": page.page_number,
                "text": line.text,
                "confidence": line.confidence,
                "polygon": polygon(line),
            })
        for word in page.words or []:
            words.append({
                "page": page.page_number,
                "text": word.text,
                "confidence": word.confidence,
                "polygon": polygon(word),
            })
    return lines, words


NUMBER = r"[0-9]+(?:[ .,'’\u00a0\u202f][0-9]+)*"
ENERGY_PERIOD = (
    r"k\s*w\s*h\s*(?:[/ ]\s*|per\s+|par\s+|[-–]\s*)?"
    r"(?P<unit>years?|yrs?|annual|annum|ann(?:ée|ee)s?|ans?|a|months?|mois|mo)\b"
)
ENERGY = re.compile(rf"(?<![\w.,])(?P<value>{NUMBER})\s*{ENERGY_PERIOD}", re.I)
PERIOD = re.compile(ENERGY_PERIOD, re.I)
ENERGY_HEADING = re.compile(r"consommation|consumption|annual energy use|monthly energy use", re.I)
ANNUAL_HEADING = re.compile(r"\b(?:annual(?:ly)?|annuel(?:le)?|yearly|par an)\b", re.I)
MONTHLY_HEADING = re.compile(r"\b(?:monthly|mensuel(?:le)?|par mois)\b", re.I)
FRENCH_LABEL = re.compile(r"consommation|fabricant|cong[eé]lat|kwh\s*/\s*(?:an|mois)\b", re.I)
ENERGY_WITHOUT_PERIOD = re.compile(rf"(?<![\w.,])({NUMBER})\s*k\s*w\s*h\b", re.IGNORECASE)
CURRENCY = r"(?:MUR\b|Rs\.?\b|₨)"
PRICE_PREFIX = re.compile(rf"(?<!\w){CURRENCY}\.?\s*[:=]?\s*(?P<value>{NUMBER})(?![\w.,])", re.I)
PRICE_SUFFIX = re.compile(rf"(?<![\w.,])(?P<value>{NUMBER})\s*{CURRENCY}(?!\.?\s*[:=]?\s*\d)", re.I)
PRICE_CONTEXT = re.compile(rf"\b(?:price|prix|tarif de vente)\s*[:=–-]\s*(?P<value>{NUMBER})(?![\w.,])", re.I)
NON_PRICE = re.compile(r"^\s*(?:serial|model|mod[eè]le|reference|r[eé]f[eé]rence|part no\.?|barcode)\b|\b(?:protocol|interface)\b", re.I)
NON_PURCHASE = re.compile(r"\b(?:deposit|acompte|install?ments?|mensualit[eé]s?|per month|par mois|down payment|monthly|financ(?:e|ing|ement)|credit|cr[eé]dit|insurance|assurance|delivery|livraison|shipping|trade[- ]in|remise|discount|savings|[eé]conomie)\b|/\s*(?:mo|mois)\b", re.I)

RATING = re.compile(r"(?:energy\s+(?:class|rating)|classe\s+(?:énergétique|energetique))\s*[:\-]?\s*([A-G](?:\+{1,3})?)(?![\w+])", re.IGNORECASE)
BRAND = re.compile(r"^(?:manufacturer|brand|fabricant|marque)(?:\s*[:\-]\s*|\s+)(.+)$", re.IGNORECASE)
MODEL = re.compile(r"^(?:model(?:\s+(?:no\.?|number))?|modèle|modele|référence)\s*[:\-]?\s+([\w./-]+)$", re.IGNORECASE)
CAPACITY = re.compile(rf"(?<![\w.,])({NUMBER})\s*(?:l|litres?|liters?)\b", re.IGNORECASE)
LEGACY_EU = r"2010\s*/\s*1060|1060\s*/\s*2010"
MODERN_EU = r"2019\s*/\s*2016"
REFRIGERATOR = re.compile(rf"{LEGACY_EU}|{MODERN_EU}|refrigerator|fridge|freezer|réfrigérateur|refrigerateur|congélateur|congelateur", re.IGNORECASE)


def normalize_number(raw):
    """Return a decimal string or None when a single separator is ambiguous."""
    text = raw.replace("\u00a0", " ").replace("\u202f", " ").replace("’", "'").strip()
    if re.fullmatch(r"\d+", text):
        return text
    if re.fullmatch(r"[1-9]\d{0,2}([ '])\d{3}(?:\1\d{3})*(?:[.,]\d{1,2})?", text):
        return text.replace(" ", "").replace("'", "").replace(",", ".")
    if re.fullmatch(r"[1-9]\d{0,2}(?:,\d{3})+\.\d{1,2}", text):
        return text.replace(",", "")
    if re.fullmatch(r"[1-9]\d{0,2}(?:\.\d{3})+,\d{1,2}", text):
        return text.replace(".", "").replace(",", ".")
    if re.fullmatch(r"(?:\d+[.,]\d{1,2}|0[.,]\d{3,6})", text):
        return text.replace(",", ".")
    return None


def refrigerator_volume_row(lines, modern=False):
    positioned = [(line, box) for line in lines if (box := bounds(line)) is not None]
    for noise, (noise_x, noise_y, noise_right, noise_bottom) in positioned:
        if not re.fullmatch(r"\d{2}\s*d\s*b", noise["text"].strip(), re.I):
            continue
        volumes = []
        for line, (x, y, right, bottom) in positioned:
            match = CAPACITY.fullmatch(line["text"].strip())
            beside = right < noise_x and min(bottom, noise_bottom) > max(y, noise_y) and abs(y - noise_y) < .026
            above = .015 <= noise_y - bottom <= .14
            if match and line["page"] == noise["page"] and (above if modern else beside):
                volumes.append((x, line, match[1]))
        noise_scale = any(
            line["page"] == noise["page"] and re.fullmatch(r"A *B *C *D", line["text"].strip(), re.I)
            and (line.get("confidence") or 0) >= .85 and -.008 <= y - noise_bottom <= .07
            and min(right, noise_right) > max(x, noise_x)
            for line, (x, y, right, _) in positioned
        ) if modern else False
        if modern and len(volumes) == 2 and abs(bounds(volumes[0][1])[1] - bounds(volumes[1][1])[1]) > .035:
            continue
        if (modern and noise_scale and 1 <= len(volumes) <= 2) or (not modern and len(volumes) == 2):
            return sorted(volumes, key=lambda volume: volume[0])
    return []


def corroborated_legacy_layout(lines):
    # A photographed footer may have a misread year. Its directive number,
    # nearby two-volume/noise row and annual figure must agree on the same page.
    footer = re.compile(r"^20\d{2}\s*/\s*1060$|^1060\s*/\s*20\d{2}$")
    for page in {line["page"] for line in lines if footer.fullmatch(line["text"].strip())}:
        page_lines = [line for line in lines if line["page"] == page]
        volumes = refrigerator_volume_row(page_lines)
        if (volumes and any(re.fullmatch(r"ENERG[’']?", line["text"].strip(), re.I) and (line.get("confidence") or 0) >= .85
                for line in page_lines)
                and any((match := PERIOD.search(line["text"])) is not None and not match["unit"].lower().startswith("m")
                        and (line.get("confidence") or 0) >= .85 for line in page_lines)
                and all((line.get("confidence") or 0) >= .85 for _, line, _ in volumes)):
            return True
    return False


def corroborated_modern_layout(lines):
    """The post-2021 refrigeration label puts the A–D sound scale under its dB figure."""
    for page in {line["page"] for line in lines}:
        reliable = [line for line in lines if line["page"] == page and (line.get("confidence") or 0) >= .85]
        annual = any((match := PERIOD.search(line["text"])) is not None
                     and not match["unit"].lower().startswith("m") for line in reliable)
        if annual and refrigerator_volume_row(reliable, modern=True):
            return True
    return False


def label_category(lines, vehicles=True):
    from . import appliances

    reliable = "\n".join(line["text"] for line in lines if (line.get("confidence") or 0) >= .85)
    category = appliances.category(reliable, vehicles=vehicles)
    if category is not None:
        return category
    if REFRIGERATOR.search(reliable):
        return "refrigerator"
    located = [(line, box) for line in lines if (box := bounds(line)) is not None]
    if washer_programme_layout(lines, located):
        return "washer"
    if corroborated_legacy_layout(lines) or corroborated_modern_layout(lines):
        return "refrigerator"
    return None


def extract_fields(lines, vehicles=True):
    from . import appliances

    candidates = {}
    appliance = label_category(lines, vehicles=vehicles)


    def add(key, raw, source, unit=None, normalized=None, numeric=False, review=False):
        normalized = normalize_number(raw) if numeric else raw.strip() if normalized is None else normalized
        confidence = source["confidence"]
        invalid_energy = key == "energy" and normalized is not None and float(normalized) <= 0
        if invalid_energy or (key in {"capacity", "refrigerator_capacity", "freezer_capacity", "water", "hdr_energy"}
                              and normalized is not None and float(normalized) <= 0):
            return
        candidate = {
            "raw": raw.strip(), "normalized": normalized, "unit": unit,
            "confidence": confidence, "source_ids": source["id"].split("+"),
            "needs_review": review or normalized is None or confidence is None or confidence < 0.85,
        }
        candidates.setdefault(key, []).append(candidate)

    dual = appliances.washer_dryer_columns(lines, bounds)
    if dual:
        source, columns = dual
        add("washer_dryer", "washer_dryer", source)
        # Keep the two programmes separate. Neither is a default for costing.
        for mode, column in zip(("wash_and_dry", "wash_only"), columns):
            for field, unit in (("energy", "hundred_cycles"), ("capacity", "kg"), ("water", "L/cycle")):
                if measurement := column[field]:
                    line, _, value = measurement
                    numeric = normalize_number(value)
                    if numeric is not None and float(numeric) > 0:
                        add(f"{mode}_{field}", value, line, unit, numeric=True)
        add("energy", "", source, numeric=True, review=True)

    for position, line in enumerate(lines):
        text = line["text"]
        previous = lines[position - 1] if position else None
        incidental_context = previous and previous["page"] == line["page"] and NON_PURCHASE.search(previous["text"])
        unrelated = re.match(r"^(?:model|mod[eè]le|noise|bruit|capacity|capacit[eé])\b", text.strip(), re.I)
        energy_matches = [] if unrelated or dual else list(ENERGY.finditer(text))
        for match in energy_matches:
            unit = "month" if match["unit"].lower().startswith("m") else "year"
            add("energy", match["value"], line, unit, numeric=True)
        if not dual and not unrelated and not energy_matches:
            for match in ENERGY_WITHOUT_PERIOD.finditer(text):
                annual = ENERGY_HEADING.search(text) and ANNUAL_HEADING.search(text)
                monthly = ENERGY_HEADING.search(text) and MONTHLY_HEADING.search(text)
                unit = ("year" if annual else "month") if bool(annual) != bool(monthly) else None
                add("energy", match[1], line, unit, numeric=True, review=unit is None)
        if not incidental_context and not NON_PRICE.search(text) and not NON_PURCHASE.search(text):
            amounts = list(PRICE_PREFIX.finditer(text)) + list(PRICE_SUFFIX.finditer(text))
            if not amounts:
                amounts = list(PRICE_CONTEXT.finditer(text))
            for match in amounts:
                if re.match(r"\s*(?:kWh|km|rpm|cc|kg|W|V|Hz)\b", text[match.end():], re.I):
                    continue
                add("price", match["value"], line, "MUR", numeric=True, review=True)
        if dual:
            continue
        for pattern, key in [(BRAND, "brand"), (MODEL, "model"), (RATING, "rating")]:
            match = pattern.search(text)
            if match:
                add(key, match[1], line)
        noise = re.fullmatch(r"(?:noise|bruit)?\s*[:\-]?\s*(\d{2})\s*d\s*b(?:\s*\(A\))?", text.strip(), re.I)
        if noise:
            add("noise", noise[1], line, "dB", numeric=True)
        for match in (CAPACITY.finditer(text) if appliance in (None, "refrigerator") else ()):
            prefix = text[:match.start()].lower()
            if re.search(r"freezer|cong[eé]lat", prefix):
                key = "freezer_capacity"
            elif re.search(r"fridge|refrigerator|r[eé]frig[eé]rat", prefix):
                key = "refrigerator_capacity"
            else:
                key = "capacity"
            add(key, match[1], line, "L", numeric=True,
                review=key == "capacity" and not re.search(r"capacity|capacit[eé]|volume|total", prefix))

    if dual:
        appliance = "washer"
    if not dual and appliance in (None, "refrigerator"):
        add_energy_layout_fields(lines, add)
        add_layout_fields(lines, add)
    if appliance == "television":
        add_layout_fields(lines, add, appliance_label=True)
    if not dual and appliance == "washer":
        if any(re.search(appliances.LEGACY_WASHER, line["text"]) for line in lines):
            add_energy_layout_fields(lines, add)
        add_layout_fields(lines, add, appliance_label=True)
        washer_cycle_layout(lines, add)
    if not dual and appliance not in appliances.FUEL_CATEGORIES and appliance != "refrigerator":
        appliances.usage_fields(lines, add, appliance, join_source, bounds)
    if vehicles and (appliance in appliances.FUEL_CATEGORIES or appliance is None):
        appliances.fuel_fields(lines, add, join_source)
    fuel_readings = [value for value in candidates.get("energy", ()) if value["unit"] in {"litres_per_100km", "km_per_litre"}]
    if fuel_readings:
        metric = [value for value in fuel_readings if value["unit"] == "litres_per_100km"]
        inverse = [value for value in fuel_readings if value["unit"] == "km_per_litre"]
        # Manufacturer sheets often print the same test result in both units.
        if len(metric) == len(inverse) == 1 and all(reading["normalized"] for reading in (metric[0], inverse[0])):
            litres = float(metric[0]["normalized"])
            km = float(inverse[0]["normalized"])
            same_line = set(metric[0]["source_ids"]) & set(inverse[0]["source_ids"])
            if same_line and abs(litres * km - 100) <= 2:
                fuel_readings = metric
        candidates["energy"] = fuel_readings
    if any(value["unit"] and value["unit"] != "watts" for value in candidates.get("energy", ())):
        candidates["energy"] = [value for value in candidates["energy"] if value["unit"] != "watts"]

    fields = {}
    for key, values in candidates.items():
        if key == "energy" and any(value["unit"] for value in values):
            values = [value for value in values if value["unit"]]
        unique = {}
        for value in values:
            signature = (value["normalized"] or value["raw"], value["unit"])
            if appliance == "washer" and key == "capacity" and value["unit"] == "kg" and value["normalized"] is not None:
                signature = (float(value["normalized"]), "kg")
            previous = unique.get(signature)
            if previous is None or (previous["needs_review"] and not value["needs_review"]):
                unique[signature] = value
        options = list(unique.values())
        fields[key] = options[0] if len(options) == 1 else {
            "raw": "", "normalized": None, "unit": None, "confidence": None,
            "source_ids": [source for option in options for source in option["source_ids"]],
            "needs_review": True, "alternatives": options,
        }
    if "refrigerator_capacity" in fields and "freezer_capacity" in fields and fields.get("capacity", {}).get("alternatives"):
        fields.pop("capacity")
    return fields


def bounds(line):
    points = line["polygon"]
    if not points:
        return None
    return (min(p["x"] for p in points), min(p["y"] for p in points),
            max(p["x"] for p in points), max(p["y"] for p in points))


def join_source(first, second):
    scores = [first["confidence"], second["confidence"]]
    return {**first, "id": first["id"] + "+" + second["id"],
            "confidence": min(scores) if None not in scores else None}


def add_energy_layout_fields(lines, add):
    positioned = [(line, box) for line in lines if (box := bounds(line)) is not None]
    for anchor, (left, top, right, bottom) in positioned:
        text = anchor["text"].strip()
        bare_unit = PERIOD.fullmatch(text)
        row_unit = PERIOD.search(text) if ENERGY_HEADING.search(text) and not ENERGY.search(text) else None
        unit_match = bare_unit or row_unit
        if not unit_match:
            continue
        unit = "month" if unit_match["unit"].lower().startswith("m") else "year"
        matches = []
        for line, (x1, y1, x2, y2) in positioned:
            if line["page"] != anchor["page"] or not re.fullmatch(NUMBER, line["text"].strip()):
                continue
            if bare_unit:
                overlap = min(right, x2) - max(left, x1)
                gap = top - y2
                # OCR boxes for large print may include part of the unit below them.
                overlap_limit = min(0.02, (y2 - y1) * 0.3)
                if overlap < min(right - left, x2 - x1) * 0.5 or not -overlap_limit <= gap <= 0.05 or y1 >= top:
                    continue
            else:
                # Older printed tables put the value in a separate right-hand cell.
                vertical = min(bottom, y2) - max(top, y1)
                if x1 < right or x1 - right > 0.22 or vertical < min(bottom - top, y2 - y1) * 0.45:
                    continue
            matches.append(line)
        for line in matches:
            add("energy", line["text"], join_source(line, anchor), unit, numeric=True, review=len(matches) > 1)


def washer_cycle_layout(lines, add):
    from .appliances import CYCLE_BADGE, WASHER_ENERGY

    located = [(line, box) for line in lines if (box := bounds(line)) is not None]
    layout = washer_programme_layout(lines, located)
    if layout:
        value, source = layout
        add("energy", value, source, "hundred_cycles", numeric=True)
    for reading, (_, top, right, bottom) in located:
        match = WASHER_ENERGY.fullmatch(reading["text"].strip())
        if not match:
            continue
        badges = [badge for badge, (x, y, _, y2) in located
                  if badge["page"] == reading["page"] and CYCLE_BADGE.fullmatch(badge["text"].strip())
                  and 0 <= x - right <= .18 and min(bottom, y2) > max(top, y)]
        if len(badges) == 1:
            add("energy", match[1], join_source(reading, badges[0]), "hundred_cycles", numeric=True)


def washer_programme_layout(lines, located):
    from .appliances import CYCLE_BADGE, ENERGY_HEADER, KWH_MARKER, PROGRAMME_TIME, WASHER_ENERGY, WATER, WEIGHT

    reliable = [(line, box) for line, box in located if (line["confidence"] or 0) >= .85]
    partial_unit = re.compile(r"w\s*h\s*[/⁄∕:]?", re.I)
    readings = [line for line in lines if KWH_MARKER.search(line["text"])
                or partial_unit.fullmatch(line["text"].strip())]
    if len(readings) != 1:
        return None
    reading = readings[0]
    box = bounds(reading)
    if box is None:
        return None
    left, top, right, bottom = box
    unit_text = reading["text"].strip()
    match = WASHER_ENERGY.fullmatch(unit_text)
    inferred_unit = False
    if match:
        value, source = match[1], reading
    elif re.fullmatch(r"k?\s*w\s*h\s*[/⁄∕:]?", unit_text, re.I):
        numbers = [line for line, (x, y, x2, y2) in reliable
                   if line["page"] == reading["page"] and x < left
                   and -min(.05, (x2 - x) * .30) <= left - x2 <= .10
                   and min(bottom, y2) > max(top, y)
                   and re.fullmatch(r"\d+(?:[.,]\d+)?", line["text"].strip())]
        if len(numbers) != 1:
            return None
        value = numbers[0]["text"].strip()
        inferred_unit = bool(partial_unit.fullmatch(unit_text)) or (reading["confidence"] or 0) < .85
        if inferred_unit:
            # Recover the printed basis from the standard panel, not from the
            # uncertain unit token. Never use this path without the cycle badge.
            badges = [line for line, (x, y, _, y2) in reliable
                      if line["page"] == reading["page"] and 0 <= x - right <= .18
                      and min(bottom, y2) > max(top, y)
                      and CYCLE_BADGE.fullmatch(line["text"].strip())]
            if (reading["confidence"] or 0) < .60 or len(badges) != 1:
                return None
            source = join_source(numbers[0], badges[0])
        else:
            source = join_source(numbers[0], reading)
    else:
        return None
    if (source["confidence"] or 0) < .85:
        return None
    page = [(line, box) for line, box in reliable if line["page"] == reading["page"]]
    if not any(y2 < top and min(x2, right) > max(x, left)
               and ENERGY_HEADER.search(line["text"]) for line, (x, _, x2, y2) in page):
        return None
    # On the EU washer label the programme duration separates the load and water
    # badges on the same row below the single energy panel.
    for duration, (time_x, time_y, time_right, time_bottom) in page:
        if not PROGRAMME_TIME.fullmatch(duration["text"]) or not 0 <= time_y - bottom <= .27:
            continue
        row = [(line, box) for line, box in page
               if min(box[3], time_bottom) > max(box[1], time_y)]
        loads = [line for line, (_, _, right, _) in row
                 if right <= time_x and WEIGHT.fullmatch(line["text"].strip())]
        water = [(line, x2) for line, (x, y, x2, y2) in located
                 if line["page"] == reading["page"] and x >= time_right
                 and min(y2, time_bottom) > max(y, time_y)
                 and WATER.fullmatch(line["text"].strip())]
        if len(loads) == len(water) == 1:
            water_line, water_right = water[0]
            evidence = join_source(join_source(source, loads[0]), duration)
            if (water_line["confidence"] or 0) >= .85:
                return value, join_source(evidence, water_line)
            # Water may be too uncertain to display. A clear noise badge below
            # the programme row independently corroborates the standard layout.
            if not inferred_unit and .75 <= (water_line["confidence"] or 0) < .85:
                noise = [line for line, (x, y, x2, _) in page
                         if 0 < y - time_bottom <= .20 and time_x <= x < x2 <= water_right
                         and re.fullmatch(r"\d{2}\s*d\s*b", line["text"].strip(), re.I)]
                if len(noise) == 1:
                    return value, join_source(evidence, noise[0])
    return None


def add_layout_fields(lines, add, appliance_label=False):
    positioned = [(line, box) for line in lines if (box := bounds(line)) is not None]
    legacy = any(re.search(LEGACY_EU, line["text"]) for line in lines)
    modern = any(re.search(MODERN_EU, line["text"]) for line in lines)
    missing_standard = not legacy and not modern and not appliance_label
    inferred_legacy = missing_standard and corroborated_legacy_layout(lines)
    inferred_modern = missing_standard and corroborated_modern_layout(lines)
    if not appliance_label and legacy == modern and inferred_legacy == inferred_modern:
        return

    model_pattern = r"[A-Z]{2,}[0-9][A-Z0-9./-]{4,}"
    for model, (model_x, model_y, model_right, _) in positioned:
        model_text = model["text"].strip()
        joined = re.fullmatch(rf"([A-Z][A-Z &.-]{{2,30}})\s+({model_pattern})", model_text)
        if joined:
            brand = model
            brand_text, model_text = joined.groups()
            rating_left = (model_x + model_right) / 2
        elif re.fullmatch(model_pattern, model_text, re.I):
            matches = [brand for brand, (_, y, right, _) in positioned
                       if brand["page"] == model["page"] and right < model_x and abs(y - model_y) < 0.035
                       and re.fullmatch(r"[A-Z][A-Z &.-]{2,30}", brand["text"].strip(), re.I)]
            if len(matches) != 1:
                continue
            brand = matches[0]
            brand_text = brand["text"]
            rating_left = model_x
        else:
            continue

        add("brand", brand_text, brand)
        add("model", model_text, model, review=inferred_legacy or inferred_modern)
        ratings = [(line, (x, y, right, bottom)) for line, (x, y, right, bottom) in positioned
                   if line["page"] == model["page"] and x > rating_left and model_y < y < model_y + 0.25
                   and re.fullmatch(r"[A-G](?:\+{1,3})?", line["text"].strip())]
        if len(ratings) == 1:
            rating, (rating_x, rating_y, rating_right, _) = ratings[0]
            value = rating["text"].strip()
            source = rating
            if len(value) == 1:
                pluses = [line for line, (x, y, _, _) in positioned
                          if line["page"] == rating["page"] and rating_x < x < rating_right + 0.05
                          and abs(y - rating_y) < 0.025 and re.fullmatch(r"\+{1,3}", line["text"].strip())]
                if len(pluses) == 1:
                    value += pluses[0]["text"].strip()
                    source = join_source(rating, pluses[0])
            add("rating", value, source)
        break

    if appliance_label:
        return

    # The regulation identifies which compartment appears first.
    volumes = refrigerator_volume_row(lines, modern=modern or inferred_modern)
    if modern and not volumes:
        volumes = refrigerator_volume_row(lines)
    if len(volumes) == 2:
        freezer, fridge = volumes if modern or inferred_modern else reversed(volumes)
        add("refrigerator_capacity", fridge[2], fridge[1], "L", numeric=True)
        add("freezer_capacity", freezer[2], freezer[1], "L", numeric=True)


def scan_image(image, vehicles=True):
    from . import appliances

    client, compartment = oracle_client()
    started = monotonic()
    encoded = base64.b64encode(image).decode("ascii")
    primary = os.environ.get("OCI_OCR_LANGUAGE", "ENG")

    def read(language):
        response = client.analyze_document(AnalyzeDocumentDetails(
            compartment_id=compartment, language=language,
            document=InlineDocumentDetails(data=encoded),
            features=[DocumentTextExtractionFeature()],
        ))
        lines, words = source_rows(response.data.pages or [])
        return response, lines, words

    response, lines, words = read(primary)
    if not lines and response.data.errors:
        raise OraclePageError(response.data.errors[0].code)
    fields = extract_fields(lines, vehicles=vehicles)
    text = "\n".join(line["text"] for line in lines)
    languages = [primary]
    energy = fields.get("energy")
    if (primary.lower() not in ("fr", "fra") and not (energy and not energy["needs_review"])
            and "washer_dryer" not in fields and FRENCH_LABEL.search(text) and monotonic() - started < 8):
        languages.append("fr")
        try:
            _, french_lines, french_words = read("fr")
        except (oci.exceptions.ServiceError, oci.exceptions.RequestException, RequestException):
            pass  # Keep the initial OCR result if the optional language pass fails.
        else:
            for line in french_lines:
                line["id"] = "fr:" + line["id"]
            french_fields = extract_fields(french_lines, vehicles=vehicles)
            for key, value in french_fields.items():
                if key not in fields:
                    fields[key] = value
                elif key == "energy":
                    original = fields[key]
                    options = (original.get("alternatives") or [original]) + (value.get("alternatives") or [value])
                    unique = {}
                    for option in options:
                        signature = (option["normalized"] or option["raw"], option["unit"])
                        if signature not in unique or not option["needs_review"]:
                            unique[signature] = option
                    if len(unique) == 1:
                        fields[key] = next(iter(unique.values()))
                    else:
                        fields[key] = {**original, "raw": "", "normalized": None, "unit": None,
                                       "needs_review": True, "alternatives": list(unique.values()),
                                       "source_ids": [source for option in unique.values() for source in option["source_ids"]]}
            if french_lines:
                lines.extend(french_lines)
                words.extend(french_words)
                text += "\n" + "\n".join(line["text"] for line in french_lines)
    category = "washer" if "washer_dryer" in fields else label_category(lines, vehicles=vehicles)
    return {
        "provider": "oracle_document_understanding",
        "status": "complete" if fields else "no_supported_fields",
        "category": category or ("appliance" if fields.get("energy", {}).get("unit") in {"watts", "thousand_hours", "cycle", "hundred_cycles"} else None),
        "label_id": sha256(image).hexdigest()[:24],
        "fields": fields,
        "missing": [key for key in ("energy", "price", "brand", "model", "capacity", "rating")
                    if key not in fields and not (key == "capacity" and
                        ("refrigerator_capacity" in fields or "freezer_capacity" in fields))],
        "text": text,
        "ocr_languages_attempted": languages,
        "oracle_request_id": response.headers.get("opc-request-id"),
        "lines": lines,
        "words": words,
    }
