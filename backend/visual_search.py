"""Optional, capped Embed 4 candidate retrieval. Results contain no specifications."""
import base64
from datetime import datetime, timezone
from functools import lru_cache
from io import BytesIO
import json
import logging
import math
import os
from pathlib import Path
import sqlite3

import oci
from PIL import Image, ImageOps

from .catalogue import identifier, records
from .recognition import instance_principal_client

MODEL = "cohere.embed-v4.0"
INDEX = Path(__file__).with_name("data") / "visual_references.json"
MAX_CALLS = 500
MAX_BYTES = 16_384
log = logging.getLogger(__name__)


def unit_vector(values):
    if len(values) != 256 or not all(math.isfinite(value) for value in values):
        raise ValueError("Invalid embedding")
    magnitude = math.sqrt(sum(value ** 2 for value in values))
    if magnitude == 0:
        raise ValueError("Empty embedding")
    return tuple(value / magnitude for value in values)


@lru_cache(maxsize=1)
def reference_index():
    data = json.loads(INDEX.read_text(encoding="utf-8"))
    if data["model"] != MODEL:
        raise ValueError("Incompatible reference index")
    return tuple((row, unit_vector(row["embedding"])) for row in data["references"])


def verified_references():
    products, source = records()
    if source != "oracle_autonomous_database":
        return ()
    verified = {(row["brand"], row.get("variant", row["model"])): row for row in products}
    return tuple((ref, vector, verified[(ref["brand"], ref["model"])])
                 for ref, vector in reference_index()
                 if (ref["brand"], ref["model"]) in verified)


def reserve_call(ledger, limit):
    # SQLite serializes the counter across workers and persists it across restarts.
    with sqlite3.connect(ledger, timeout=1) as db:
        db.execute("CREATE TABLE IF NOT EXISTS budget (id INTEGER PRIMARY KEY, calls INTEGER NOT NULL)")
        db.execute("INSERT OR IGNORE INTO budget VALUES (1, 0)")
        return db.execute("UPDATE budget SET calls = calls + 1 WHERE id = 1 AND calls < ?",
                          (min(limit, MAX_CALLS),)).rowcount == 1


def jpeg_uri(data):
    with Image.open(BytesIO(data)) as image:
        oriented = ImageOps.exif_transpose(image)
        oriented.thumbnail((512, 512), Image.Resampling.LANCZOS)
        rgba = oriented.convert("RGBA")
        rgb = Image.new("RGB", rgba.size, "white")
        rgb.paste(rgba, mask=rgba.getchannel("A"))
        for size, quality in ((512, 68), (448, 60), (384, 54), (320, 48)):
            rgb.thumbnail((size, size), Image.Resampling.LANCZOS)
            with BytesIO() as output:
                rgb.save(output, format="JPEG", quality=quality, optimize=True)
                jpeg = output.getvalue()
            if len(jpeg) <= MAX_BYTES:
                return "data:image/jpeg;base64," + base64.b64encode(jpeg).decode("ascii")
    raise ValueError("Image exceeds visual search payload cap")


@lru_cache(maxsize=1)
def embedding_client(region, compartment):
    document, _ = instance_principal_client(region, compartment)
    return oci.generative_ai_inference.GenerativeAiInferenceClient(
        {"region": region}, signer=document.base_client.signer, timeout=(2, 4),
        retry_strategy=oci.retry.NoneRetryStrategy())


def embed(url, input_type="SEARCH_QUERY"):
    from oci.generative_ai_inference import models as m

    region = os.environ.get("OCI_REGION", "eu-frankfurt-1")
    if region != "eu-frankfurt-1" or os.environ.get("OCI_AUTH_MODE") != "instance_principal":
        raise ValueError("Visual search requires the Frankfurt instance principal")
    compartment = os.environ["OCI_COMPARTMENT_ID"]
    response = embedding_client(region, compartment).embed_text(m.EmbedTextDetails(
        compartment_id=compartment, serving_mode=m.OnDemandServingMode(model_id=MODEL),
        embed_contents=[m.EmbedImageContent(image_url=m.ImageUrl(url=url))],
        output_dimensions=256, input_type=input_type,
    ), retry_strategy=oci.retry.NoneRetryStrategy())
    return unit_vector(response.data.embeddings[0])


def visible_brand(scan, refs):
    brands = {ref["brand"] for ref, _, _ in refs}
    lines = {line["text"].strip().casefold() for line in scan.get("lines", [])
             if (line.get("confidence") or 0) >= .92}
    field = scan.get("fields", {}).get("brand", {})
    if not field.get("needs_review") and (field.get("confidence") or 0) >= .92:
        lines.add((field.get("normalized") or "").strip().casefold())
    hits = {brand for brand in brands if brand.casefold() in lines}
    return next(iter(hits)) if len(hits) == 1 else None


def specification_bonus(scan, product):
    fields = scan.get("fields", {})
    capacity = "capacity_kg" if product.get("category") == "washer" else "total_l"
    checks = (("refrigerator_capacity", "refrigerator_l"), ("freezer_capacity", "freezer_l"),
              ("capacity", capacity), ("water", "water_l_cycle"))
    compatible = 0
    for field, key in checks:
        evidence = fields.get(field, {})
        expected = product.get(key)
        if key == "total_l" and expected is None and product.get("refrigerator_l") and product.get("freezer_l"):
            expected = product["refrigerator_l"] + product["freezer_l"]
        if not expected or evidence.get("needs_review") or (evidence.get("confidence") or 0) < .92:
            continue
        try:
            measured = float(evidence.get("normalized"))
        except (TypeError, ValueError):
            continue
        if abs(measured - expected) <= max(1, expected * .02):
            compatible += 1
    return min(compatible, 2) * .02


def rank_candidates(query, refs, scan):
    brand = visible_brand(scan, refs)
    best = {}
    for ref, vector, row in refs:
        # OCR evidence can change ordering, but never confers a verified identity.
        score = sum(left * right for left, right in zip(query, vector))
        score += (.04 if ref["brand"] == brand else 0) + specification_bonus(scan, row)
        key = (ref["brand"], ref["model"])
        if key not in best or score > best[key][0]:
            best[key] = (score, ref, row)
    ranked = sorted(best.values(), key=lambda item: item[0], reverse=True)
    candidates = []
    for _, ref, row in ranked[:3]:
        candidate = {key: ref[key] for key in ("brand", "model", "image_url")}
        if row.get("category"):
            candidate["category"] = row["category"]
        if row.get("aliases"):
            candidate["commercial_name"] = row["model"]
            candidate["aliases"] = [alias["name"] for alias in row["aliases"] if alias["exact"]]
        for field in ("capacity_kg", "refrigerator_l", "freezer_l", "rating"):
            if row.get(field) is not None:
                candidate[field] = row[field]
        candidates.append(candidate)
    return candidates


def add_visual_candidates(scan, data, vehicles=True):
    # Keep labelled ambiguity and identifier-based confirmation on the established path.
    fields = scan.get("fields", {})
    catalogue = scan.get("catalogue")
    ambiguous = catalogue and catalogue["match"] == "confirm" and len(catalogue.get("candidates", ())) > 1
    if fields.get("energy") or fields.get("price") or (catalogue or fields.get("model")) and not ambiguous:
        return scan
    category = scan.get("category")
    if not category or category == "appliance" or (not vehicles and category in {"motorcycle", "scooter"}):
        return scan
    try:
        ledger = os.environ.get("SAVOU_VISUAL_LEDGER")
        limit = int(os.environ.get("SAVOU_VISUAL_CALL_LIMIT", "0"))
        expires = os.environ.get("SAVOU_VISUAL_EXPIRES")
        if not ledger or limit < 1 or not expires:
            return scan
        if datetime.fromisoformat(expires) <= datetime.now(timezone.utc):
            return scan
        refs = verified_references()
        # "Motorcycle" can be generic road-vehicle wording on a dealer card.
        # An explicit scooter cue remains scooter-only, and visual matches still require confirmation.
        categories = {"motorcycle", "scooter"} if vehicles and category == "motorcycle" else {category}
        refs = tuple(item for item in refs if item[2]["category"] in categories
                     and (ambiguous or not item[0].get("requires_specification") or specification_bonus(scan, item[2]) > 0))
        if ambiguous:
            keys = {(item["brand"], item.get("variant", item["model"])) for item in catalogue["candidates"]}
            refs = tuple(item for item in refs if (item[0]["brand"], item[0]["model"]) in keys)
            if len({(ref["brand"], ref["model"]) for ref, _, _ in refs}) < 2:
                return scan
        if not refs:
            return scan
        url = jpeg_uri(data)
        if reserve_call(ledger, limit):
            candidates = rank_candidates(embed(url), refs, scan)
            if ambiguous:
                order = {(item["brand"], item["model"]): i for i, item in enumerate(candidates)}
                prior = catalogue["candidates"]
                sorted_candidates = sorted(prior, key=lambda item: order.get((item["brand"], item.get("variant", item["model"])), len(order)))
                return {**scan, "catalogue": {**catalogue, "candidates": sorted_candidates}}
            return {**scan, "visual_candidates": candidates}
    except (KeyError, OSError, TypeError, ValueError, sqlite3.Error,
            oci.exceptions.ClientError, oci.exceptions.ServiceError, oci.exceptions.RequestException):
        log.warning("Visual search unavailable; using the usual scan fallback.")
    return scan


def resolve_candidate(brand, model, entered_code):
    if not entered_code.strip():
        return None
    return next(({**row, "image_url": ref["image_url"]} for ref, _, row in verified_references()
                 if ref["brand"] == brand and ref["model"] == model
                 and identifier(entered_code) in {identifier(model), *(identifier(alias["name"])
                     for alias in row.get("aliases", ()) if alias["exact"])}), None)
