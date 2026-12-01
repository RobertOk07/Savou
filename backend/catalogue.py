"""Verified catalogue and conservative matching of identifiers read by Oracle OCR."""
from functools import lru_cache
import json
import logging
import os
from pathlib import Path
import re
from threading import Lock
from time import monotonic
from urllib.parse import urlparse

log = logging.getLogger(__name__)
SNAPSHOT = Path(__file__).with_name("data") / "refrigerators.json"
TOKEN = re.compile(r"[A-Z0-9][A-Z0-9._/()-]*", re.I)
MODEL_LINE = re.compile(r"^(?:model(?:\s+(?:no\.?|number|identifier))?|mod[eè]le|r[eé]f[eé]rence)(?:\s*[:#-]\s*|\s+)", re.I)
ROAD_CATEGORIES = {"motorcycle", "scooter"}
_CACHE = ()
_CACHE_LOCK = Lock()


def identifier(value):
    return re.sub(r"[^A-Z0-9]", "", value.upper())


def record_names(record):
    return {identifier(record["model"]), identifier(record.get("variant", record["model"])),
            *(identifier(alias["name"]) for alias in record.get("aliases", ()))}


def verified_rows(rows):
    for row in rows:
        code = identifier(row.get("model", ""))
        source = urlparse(row.get("source_url", ""))
        energy = row.get("energy_value", row.get("annual_kwh"))
        unit = row.get("energy_unit", "year")
        aliases = row.get("aliases", [])
        if (not isinstance(aliases, list) or any(not isinstance(alias, dict) or not isinstance(alias.get("name"), str)
                or len(identifier(alias["name"])) < 5 or not isinstance(alias.get("exact"), bool) for alias in aliases)):
            raise ValueError("Invalid verified model alias")
        if (row.get("verification") != "verified" or not row.get("category")
                or unit not in {"year", "month", "cycle", "hundred_cycles", "watts", "thousand_hours", "litres_per_100km", "km_per_litre"}
                or not row.get("brand") or len(code) < 5 or not any(c.isdigit() for c in code)
                or not isinstance(energy, (int, float)) or not 0 < energy < 100_000
                or source.scheme != "https" or not source.hostname):
            raise ValueError("Invalid verified appliance record")
    return tuple(rows)


@lru_cache(maxsize=1)
def snapshot():
    return verified_rows([row for filename in (SNAPSHOT, SNAPSHOT.with_name("appliances.json"), SNAPSHOT.with_name("motorcycles.json"))
                          for row in json.loads(filename.read_text(encoding="utf-8"))])


def oracle_rows():
    import oracledb

    with oracledb.connect(
        user=os.environ["SAVOU_CATALOGUE_USER"], password=os.environ["SAVOU_CATALOGUE_PASSWORD"],
        dsn=os.environ["SAVOU_CATALOGUE_DSN"], config_dir=os.environ["SAVOU_CATALOGUE_WALLET"],
        wallet_location=os.environ["SAVOU_CATALOGUE_WALLET"],
        wallet_password=os.environ["SAVOU_CATALOGUE_WALLET_PASSWORD"],
        tcp_connect_timeout=2, retry_count=0,
    ) as connection:
        connection.call_timeout = 2000
        with connection.cursor() as cursor:
            cursor.execute("SELECT payload FROM admin.savou_catalogue WHERE status = :status",
                           status="verified", fetch_lobs=False)
            return verified_rows([payload if isinstance(payload, dict) else json.loads(payload) for (payload,) in cursor])


def records():
    # A database outage cannot interrupt normal energy-label recognition or manual entry.
    if not os.environ.get("SAVOU_CATALOGUE_DSN"):
        return snapshot(), "verified_snapshot"
    global _CACHE
    with _CACHE_LOCK:
        if _CACHE and _CACHE[0] > monotonic():
            return _CACHE[1:]
        try:
            rows = oracle_rows()
            _CACHE = (monotonic() + 300, rows, "oracle_autonomous_database")
        except Exception:
            log.warning("Catalogue database unavailable; using the bundled verified snapshot.")
            _CACHE = (monotonic() + 60, snapshot(), "verified_snapshot")
        return _CACHE[1:]


def matching_energy(energy, record):
    # A verified full model can corroborate a single reading with a missing unit
    # or weak OCR confidence. Never discard conflicting or multiple readings.
    if not energy or energy.get("alternatives") or not energy.get("normalized"):
        return False
    value = float(energy["normalized"])
    unit = energy.get("unit")
    basis = record.get("energy_unit") or "year"
    verified = record.get("energy_value")
    if verified is None:
        verified = record.get("annual_kwh")
    if verified is None:
        return False
    if unit is None or unit == basis:
        return value == verified
    if unit == "month" and basis == "year":
        return value * 12 == verified
    if unit == "cycle" and basis == "hundred_cycles":
        return abs(value * 100 - verified) < 1e-8
    return False


def find_matches(scan, catalogue, source):
    energy = scan.get("fields", {}).get("energy")
    if energy and not energy.get("needs_review"):
        return None
    index = {}
    aliases = []
    category = scan.get("category")
    for record in catalogue:
        if category and category != "appliance" and record["category"] != category:
            if not (category == "motorcycle" and record["category"] == "scooter"):
                continue
        for code in {identifier(record["model"]), identifier(record.get("variant", record["model"]))}:
            index.setdefault(code, []).append(record)
        for alias in record.get("aliases", ()):
            pieces = re.findall(r"[A-Z0-9]+", alias["name"].upper())
            pattern = r"(?<![\w/])" + r"[ -]*".join(map(re.escape, pieces)) + r"(?![\w/-])"
            aliases.append((re.compile(pattern, re.I), alias, record))
    matches = {}
    explicit_codes = set()
    lines = scan.get("lines", [])
    visible = {identifier(line["text"]) for line in lines if (line.get("confidence") or 0) >= .92}
    for position, line in enumerate(lines):
        confidence = line.get("confidence")
        if confidence is None or confidence < 0.70:
            continue
        text = line["text"].strip()
        explicitly_model = MODEL_LINE.match(text)
        model_text = text[explicitly_model.end():] if explicitly_model else text
        full = identifier(model_text)
        if explicitly_model and re.search(r"[A-Z]", full) and re.search(r"[0-9]", full):
            explicit_codes.add(full)
        codes = {full, *(identifier(token) for token in TOKEN.findall(model_text))}
        for code in codes:
            for row in index.get(code, ()):
                label = row.get("variant", row["model"])
                key = (row["brand"], label)
                brand = identifier(row["brand"])
                supported_context = full == code or full == brand + code
                reliable = (confidence >= 0.92 and supported_context
                            and code == identifier(label) and len(index[code]) == 1)
                prior = matches.get(key)
                if not prior or (reliable, confidence) > prior[:2]:
                    matches[key] = (reliable, confidence, row)
        next_line = lines[position + 1] if position + 1 < len(lines) else None
        candidates = [(model_text, confidence)]
        if next_line and line.get("page") == next_line.get("page") and re.fullmatch(r"\d{2,4}", next_line["text"].strip()):
            candidates.append((f'{model_text} {next_line["text"].strip()}', min(confidence, next_line.get("confidence") or 0)))
        for pattern, alias, row in aliases:
            brand = identifier(row["brand"])
            spelling = identifier(alias["name"])
            key = (row["brand"], row.get("variant", row["model"]))
            for candidate, score in candidates:
                full_alias = identifier(candidate)
                if score < .70 or not (full_alias in (spelling, brand + spelling) or pattern.search(candidate)):
                    continue
                anchored = full_alias in (spelling, brand + spelling)
                brand_verified = brand in visible or full_alias == brand + spelling or explicitly_model
                unique = sum(identifier(item["name"]) == spelling for _, item, _ in aliases) == 1
                reliable = bool(score >= .92 and anchored and brand_verified and alias["exact"] and unique)
                prior = matches.get(key)
                if not prior or (reliable, score) > prior[:2]:
                    matches[key] = (reliable, score, row)
    if not matches or len(matches) > 3:
        return None
    ranked = sorted(matches.values(), key=lambda option: option[:2], reverse=True)
    found = ranked[0][2]
    accepted_ids = record_names(found)
    exact = len(ranked) == 1 and ranked[0][0] and explicit_codes <= accepted_ids
    if energy and not (exact and matching_energy(energy, found)):
        return None
    return {"match": "exact" if exact else "confirm", "source": source,
            "candidates": [row for _, _, row in ranked]}


def enrich_scan(scan, vehicles=True):
    if "washer_dryer" in scan.get("fields", {}):
        return scan
    energy = scan.get("fields", {}).get("energy")
    direct = energy and not energy.get("needs_review")
    direct_electric = direct and energy.get("unit") not in {"litres_per_100km", "km_per_litre"}
    fields = scan.get("fields", {})
    model = fields.get("model")
    if direct_electric and (not model or model.get("needs_review") or
                            all(fields.get(key, {}).get("normalized") and not fields[key].get("needs_review")
                                for key in ("brand", "rating", "refrigerator_capacity", "freezer_capacity"))):
        return scan
    if not any(c.isdigit() for c in scan.get("text", "")) and scan.get("category") not in ROAD_CATEGORIES:
        return scan
    try:
        lookup = {**scan, "fields": {}} if direct else scan
        products, source = records()
        if not vehicles:
            products = tuple(row for row in products if row["category"] not in ROAD_CATEGORIES)
        match = find_matches(lookup, products, source)
        if direct and (not match or match["match"] != "exact"):
            return scan
    except (OSError, ValueError):
        log.warning("Verified catalogue snapshot could not be loaded.")
        return scan
    return {**scan, "catalogue": match} if match else scan
