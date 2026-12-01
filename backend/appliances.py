"""Evidence patterns for appliance labels and electrical rating plates."""
import re

LEGACY_WASHER = r"\b2010\s*/\s*1061\b"
CATEGORIES = {
    "scooter": r"\b(?:(?:sporty|urban|city|maxi)[ -]*)?(?:scoot[eé]rs?|mopeds?|cyclomoteurs?)\b",
    "motorcycle": r"\b(?:motorcycles?|motorbikes?|motocyclette|moto)\b",
    "television": r"\b(?:television|t[eé]l[eé]viseur|smart tv|TV|SDR|HDR)\b|2019\s*/\s*2013",
    "washer": rf"washing machine|lave[- ]linge|eco\s*40\s*[-–]\s*60|2019\s*/\s*2014|{LEGACY_WASHER}",
    "air_fryer": r"air[ -]*fryer|friteuse (?:sans huile|[àa] air)|hot air fryer",
    "toaster": r"toaster|grille[- ]pain",
    "kettle": r"kettle|bouilloire",
    "heater": r"heater|radiateur",
    "fan": r"\bfan\b|ventilateur",
    "microwave": r"microwave|micro[- ]ondes?",
}
CYCLE = r"cycles?|lavages?|washes"
UNITS = re.compile(
    rf"(?P<value>\d+(?:[.,]\d+)?)\s*k\s*w\s*h\s*(?:[/⁄∕:]\s*|per\s+|par\s+|\s+)"
    rf"(?P<basis>100\s*(?:{CYCLE})|{CYCLE}|1[ .,]?000\s*(?:hours?|heures?|h)\b)", re.I)
WATTS = re.compile(r"(?<![\w.,])(?P<value>(?:[1-9]\d?[ \u00a0\u202f]\d{3}|\d{1,5})(?:[.,]\d+)?)\s*(?P<unit>k?W|watts?)\b", re.I)
POWER_RANGE = re.compile(
    r"(?<![\w.,])\d+(?:[.,]\d+)?\s*(?:k?W\s*)?(?:[-–—]|to|à)\s*"
    r"\d+(?:[.,]\d+)?\s*(?:k?W|watts?)\b", re.I)
# OCR can read zero as O on a small rating plate. Only so tagged readings require review.
UNCERTAIN_WATTS = re.compile(r"(?<![\w.,])(?P<value>(?=[\dOo]*[Oo])[1-9][\dOo]{1,4})\s*(?P<unit>W)\b", re.I)
MAINS_VOLTAGE = re.compile(r"\b\d{2,3}\s*V\b", re.I)
MAINS_FREQUENCY = re.compile(r"(?:\b|(?<=V))(?:50|60)(?:\s*[/–-]\s*(?:50|60))?\s*Hz\b", re.I)
INPUT = re.compile(r"\b(?:input(?:\s+(?:power|rating))?|power consumption|rated consumption|puissance (?:absorb[eé]e|d['’]entr[eé]e)|consommation [eé]lectrique)\b", re.I)
OUTPUT = re.compile(r"\b(?:output|sortie|restitu[eé]e|cooking power)\b", re.I)
RATING_POWER = re.compile(r"\b(?:rated power|power rating|power|puissance nominale|puissance)\b", re.I)
MODE = re.compile(r"\b(SDR|HDR)\b", re.I)
ELECTRICAL = re.compile(r"\d\s*(?:V|Hz)\b", re.I)
WASHER_ENERGY = re.compile(r"^\s*(\d+(?:[.,]\d+)?)\s*k\s*w\s*h\s*[/⁄∕:]?\s*(?:100(?:\s*cycles?)?)?\s*$", re.I)
KWH_MARKER = re.compile(r"(?<![a-z])k\s*w\s*h\b", re.I)
WEIGHT = re.compile(r"(\d+(?:[.,]\d+)?)\s*kg\b", re.I)
CYCLE_BADGE = re.compile(r"^[/(⁄∕]?[ ]*100(?:\s*cycles?)?[ ]*\)?$", re.I)
ENERGY_HEADER = re.compile(r"^ENERG(?:[YI]|['’])?\b|^ENERG['’]?$", re.I)
PROGRAMME_TIME = re.compile(r"^\s*[0-5]:[0-5]\d\s*$")
WATER = re.compile(r"(\d+(?:[.,]\d+)?)\s*(?:L|litres?|liters?)\b", re.I)
WATER_PERIOD = re.compile(r"^\s*(?:(?:[/⁄∕]|per\b|par\b)\s*)?(?:annum|ann[eé]e|annual|year|an|month|mois)\b", re.I)

FUEL = re.compile(
    r"(?<![\w.,])(?P<value>\d+(?:[.,]\d+)?)\s*"
    r"(?:(?P<litres>[lℓ])\s*(?:/|per\s+|par\s+)\s*100\s*km|km\s*(?:/|per\s+|par\s+)\s*(?:l(?:it(?:re|er)s?)?|ℓ))\b",
    re.I,
)
FUEL_CATEGORIES = {"motorcycle", "scooter"}


def fuel_fields(lines, add, join_source):
    for index, line in enumerate(lines):
        row = line["text"]
        previous = lines[index - 1] if index else None
        if previous and previous["page"] == line["page"] and re.fullmatch(r"\d+(?:[.,]\d+)?", previous["text"].strip()):
            joined = FUEL.fullmatch(previous["text"].strip() + " " + row.strip())
            if joined:
                add("energy", joined["value"], join_source(previous, line),
                    "litres_per_100km" if joined["litres"] else "km_per_litre", numeric=True)
        for match in FUEL.finditer(row):
            add("energy", match["value"], line,
                "litres_per_100km" if match["litres"] else "km_per_litre", numeric=True)




def category(text, vehicles=True):
    # A clear product title is stronger than surrounding marketing text,
    # which OCR can interleave across columns on a specification sheet.
    headings = [row.strip() for row in text.splitlines() if row.strip()][:3]
    if any(re.match(r"^(?:(?:digital|compact|hot|connected)\s+)?air[ -]*fryer\b", row, re.I) for row in headings):
        return "air_fryer"
    # A dishwasher-safe basket or filter describes maintenance, not the product.
    product_text = re.sub(r"\bdishwasher[\s-]+safe\b", " ", text, flags=re.I)
    if re.search(r"\b(?:dryers?|s[eé]choir|dishwashers?|lave[- ]vaisselle)\b|2019\s*/\s*2017", product_text, re.I):
        return "appliance"
    if re.search(CATEGORIES["microwave"], text, re.I):
        return "microwave"
    for name, pattern in CATEGORIES.items():
        if (vehicles or name not in FUEL_CATEGORIES) and re.search(pattern, text, re.I):
            return name
    rows = text.splitlines()
    washer_context = (any(CYCLE_BADGE.fullmatch(row.strip()) for row in rows)
                      or (any(ENERGY_HEADER.search(row.strip()) for row in rows)
                          and any(PROGRAMME_TIME.fullmatch(row) for row in rows)))
    if washer_context and WEIGHT.search(text) and WATER.search(text) and KWH_MARKER.search(text):
        return "washer"
    return None


def display_readings(lines, bounds, join_source):
    """Recover detached numbers from the matching kWh/1000 h panel."""
    readings = []
    located = [(line, box) for line in lines if (box := bounds(line)) is not None]
    for unit, (x, y, right, bottom) in located:
        if not re.fullmatch(r"k\s*w\s*h\s*[/⁄∕:]?\s*1[ .,]?000\s*h", unit["text"].strip(), re.I):
            continue
        matches = []
        for line, (lx, ly, lr, lb) in located:
            if line["page"] != unit["page"] or not re.fullmatch(r"\d+(?:[.,]\d+)?", line["text"].strip()):
                continue
            same_row = 0 <= x - lr <= .07 and min(lb, bottom) > max(y, ly)
            above = -.008 <= y - lb <= .045 and min(lr, right) > max(x, lx)
            if same_row or above:
                matches.append((line, ly, lx, lr, lb))
        if len(matches) != 1:
            continue
        value, top, left, value_right, value_bottom = matches[0]
        modes = []
        for heading, (hx, hy, hr, hb) in located:
            mode = MODE.fullmatch(heading["text"].strip(" :-()"))
            if heading["page"] != value["page"] or not mode:
                continue
            near_above = -.005 <= top - hb <= .055 and min(hr, max(right, value_right)) > max(hx, left)
            near_left = 0 <= left - hr <= .06 and min(value_bottom, hb) > max(top, hy)
            if near_above or near_left:
                modes.append((mode[1].upper(), heading))
        if len(modes) <= 1:
            source = join_source(value, unit)
            if modes:
                source = join_source(source, modes[0][1])
            readings.append((value["text"].strip(), "thousand_hours", source, modes[0][0] if modes else None))
    return readings


def washer_dryer_columns(lines, bounds):
    """Identify the paired capacity/water and duration rows of a dual label."""
    if not any(ENERGY_HEADER.search(line["text"]) and (line["confidence"] or 0) >= .85 for line in lines):
        return None
    located = [(line, box) for line in lines if (box := bounds(line))]
    duration = [(line, box) for line, box in located if (line["confidence"] or 0) >= .85
                and re.fullmatch(r"\d{1,2}:[0-5]\d", line["text"].strip())]

    def paired(left, right):
        return (left[0]["page"] == right[0]["page"] and .08 < right[1][0] - left[1][0] < .50
                and min(left[1][3], right[1][3]) > max(left[1][1], right[1][1]))

    def select(axis, above, pattern, window):
        matches = [(line, box, match[1]) for line, box in located
                   if line["page"] == axis[0]["page"] and 0 < above - box[1] <= window
                   and abs((box[0] + box[2] - axis[1][0] - axis[1][2]) / 2) < .11
                   and (match := pattern.search(line["text"].strip()))]
        return min(matches, key=lambda item: above - item[1][1]) if matches else None

    arrangements = []
    for left in duration:
        for right in duration:
            if not paired(left, right):
                continue
            rows = [{key: select(axis, axis[1][1], pattern, .32) for key, pattern in
                     (("capacity", WEIGHT), ("water", WATER),
                      ("energy", re.compile(r"(?<![\d.])(\d+(?:[.,]\d+)?)\s*k\s*w\s*h\b", re.I)))}
                    for axis in (left, right)]
            # Two explicit measurements on the same row establish the dual layout.
            if any(rows[0][key] and rows[1][key] and paired(rows[0][key], rows[1][key])
                   and min(rows[0][key][0]["confidence"] or 0, rows[1][key][0]["confidence"] or 0) >= .85
                   for key in ("capacity", "water")):
                arrangements.append((left[0], rows))
    return arrangements[0] if len(arrangements) == 1 else None


def assign_display_modes(readings, lines, bounds, join_source):
    # Retail signage can be interleaved in OCR order. Resolve an unlabelled
    # pair only when both readings and the HDR badge share one label column.
    tv = [item for item in readings if item[1] == "thousand_hours"]
    if len(tv) != 2 or any(item[3] for item in tv):
        return readings
    boxes = [(item, bounds(item[2])) for item in tv]
    if any(box is None for _, box in boxes):
        return readings
    (first, upper), (last, lower) = sorted(boxes, key=lambda item: item[1][1])
    if first[2]["page"] != last[2]["page"] or not upper[3] < lower[1]:
        return readings

    def overlaps(a, b):
        return min(a[2], b[2]) - max(a[0], b[0]) >= .5 * min(a[2] - a[0], b[2] - b[0])

    positioned = [(line, box) for line in lines if line["page"] == first[2]["page"]
                  and (line["confidence"] or 0) >= .85 and (box := bounds(line))]
    headers = [line for line, box in positioned if box[3] < upper[1] and overlaps(box, upper)
               and ENERGY_HEADER.search(line["text"])]
    hdr_badges = [line for line, box in positioned if upper[3] <= box[1]
                  and -.005 <= lower[1] - box[3] <= .06 and overlaps(box, lower)
                  and re.fullmatch(r"HDR", line["text"].strip(), re.I)]
    intervening_header = any(upper[3] <= box[1] <= lower[1] and overlaps(box, lower)
                             and ENERGY_HEADER.search(line["text"]) for line, box in positioned)
    if len(headers) != 1 or len(hdr_badges) != 1 or intervening_header or not overlaps(upper, lower):
        return readings
    return [item for item in readings if item not in tv] + [
        (first[0], first[1], first[2], "SDR"),
        (last[0], last[1], join_source(last[2], hdr_badges[0]), "HDR"),
    ]


def usage_fields(lines, add, appliance, join_source, bounds=lambda line: None):
    energy = False
    spatial = display_readings(lines, bounds, join_source) if appliance == "television" else []
    readings = list(spatial)
    legacy_washer = appliance == "washer" and any(re.search(LEGACY_WASHER, line["text"]) for line in lines)
    spatial_sources = {reading[2]["id"].split("+")[0] for reading in spatial}
    for index, line in enumerate(lines):
        row = line["text"].strip()
        adjacent = lines[index + 1:index + 3]
        adjacent = [item for item in adjacent if item["page"] == line["page"]]
        for match in UNITS.finditer(row):
            basis = match["basis"]
            unit = ("hundred_cycles" if re.fullmatch(rf"100\s*(?:{CYCLE})", basis, re.I)
                    else "thousand_hours" if basis.startswith("1") else "cycle")
            before = list(MODE.finditer(row[:match.start()]))
            after = MODE.match(row[match.end():].lstrip(" :-("))
            previous = lines[index - 1] if index else None
            heading = (MODE.fullmatch(previous["text"].strip(" :-()"))
                       if previous and previous["page"] == line["page"] else None)
            mode = before[-1][1] if before else (after or heading)[1] if after or heading else None
            readings.append((match["value"], unit, line, mode.upper() if mode else None))
        # Handle stacked label typography without requiring an explicit slash.
        if re.fullmatch(r"\d+(?:[.,]\d+)?", row) and adjacent:
            unit_row = adjacent[0]["text"].strip()
            combined = UNITS.fullmatch(f"{row} {unit_row}")
            if combined and combined["basis"].startswith("1") and line["id"] not in spatial_sources:
                heading = MODE.fullmatch(lines[index - 1]["text"].strip(" :-()")) if index and lines[index - 1]["page"] == line["page"] else None
                readings.append((row, "thousand_hours", join_source(line, adjacent[0]), heading[1].upper() if heading else None))
        if appliance != "washer":
            continue
        for pattern, key, unit in ((WEIGHT, "capacity", "kg"), (WATER, "water", "L/cycle")):
            for match in pattern.finditer(row):
                if key == "water" and (legacy_washer or WATER_PERIOD.match(row[match.end():])):
                    continue
                add(key, match[1], line, unit, numeric=True)
        match = WASHER_ENERGY.fullmatch(row)
        if match:
            if re.search(r"\b100\b", row):
                readings.append((match[1], "hundred_cycles", line, None))
            elif adjacent and CYCLE_BADGE.fullmatch(adjacent[0]["text"].strip()):
                readings.append((match[1], "hundred_cycles", join_source(line, adjacent[0]), None))
        elif re.fullmatch(r"\d+(?:[.,]\d+)?", row) and len(adjacent) == 2:
            if re.fullmatch(r"k\s*w\s*h", adjacent[0]["text"].strip(), re.I) and CYCLE_BADGE.fullmatch(adjacent[1]["text"].strip()):
                readings.append((row, "hundred_cycles", join_source(join_source(line, adjacent[0]), adjacent[1]), None))

    if appliance == "television":
        readings = assign_display_modes(readings, lines, bounds, join_source)

    # Keep display modes distinct. SDR is the default whenever it is available.
    tv = [reading for reading in readings if reading[1] == "thousand_hours" and appliance == "television"]
    sdr = [reading for reading in tv if reading[3] == "SDR"]
    hdr = [reading for reading in tv if reading[3] == "HDR"]
    unmarked = [reading for reading in tv if reading[3] is None]
    if hdr:
        for value, unit, line, _ in hdr:
            add("hdr_energy", value, line, unit, numeric=True)
    # An EU display label may omit the SDR caption on the main figure.
    use_unmarked_as_sdr = hdr and not sdr and unmarked and any(
        re.search(r"2019\s*/\s*2013|^ENERG", line["text"], re.I) for line in lines)
    primary = sdr or (unmarked if use_unmarked_as_sdr else []) or (hdr if not unmarked else unmarked + hdr)
    for value, unit, line, mode in readings:
        if (value, unit, line, mode) in tv and (value, unit, line, mode) not in primary:
            continue
        add("energy", value, line, unit, numeric=True)
        energy = True
        if mode == "HDR" and not sdr and not unmarked:
            add("energy_profile", "hdr", line)
        elif mode == "SDR" or (use_unmarked_as_sdr and mode is None):
            add("energy_profile", "sdr", line)
    if energy:
        return

    strict_input = appliance in (None, "appliance", "microwave", "washer", "television")
    explicit = []
    fallback = []
    unmarked_plate = []

    def electrical_text(text):
        # Preserve the boundaries when OCR joins the voltage, frequency and power.
        return re.sub(r"(?<=\dV)(?=\d)|(?<=Hz)(?=\d)", " ", text, flags=re.I)

    voltage_pages = {line["page"] for line in lines if MAINS_VOLTAGE.search(electrical_text(line["text"]))}
    frequency_pages = {line["page"] for line in lines if MAINS_FREQUENCY.search(electrical_text(line["text"]))}
    mains_pages = voltage_pages & frequency_pages
    model_pages = {line["page"] for line in lines
                   if re.match(r"^\s*(?:model|mod[eè]le)\b", line["text"], re.I)}
    has_output = any(OUTPUT.search(line["text"]) for line in lines)
    for index, line in enumerate(lines):
        row = electrical_text(line["text"])
        matches = [(match, False) for match in WATTS.finditer(row)]
        matches.extend((match, True) for match in UNCERTAIN_WATTS.finditer(row))
        ranges = list(POWER_RANGE.finditer(row))
        for match, uncertain in matches:
            if any(bounds.start() <= match.start() < bounds.end() for bounds in ranges):
                continue  # A voltage-dependent range is not one measured or rated value.
            start = row[:match.start()]
            inputs = list(INPUT.finditer(start))
            outputs = list(OUTPUT.finditer(start))
            if outputs and (not inputs or outputs[-1].start() > inputs[-1].start()):
                continue
            previous = lines[index - 1] if index else None
            standalone = bool((UNCERTAIN_WATTS if uncertain else WATTS).fullmatch(row.strip()))
            if standalone and previous and previous["page"] == line["page"] and OUTPUT.search(previous["text"]):
                continue
            input_heading = (previous and previous["page"] == line["page"]
                             and INPUT.fullmatch(previous["text"].strip(" :-"))
                             and standalone)
            compact_mains = bool(MAINS_VOLTAGE.search(start) and MAINS_FREQUENCY.search(start))
            if inputs or input_heading:
                explicit.append((match, join_source(previous, line) if input_heading and not inputs else line, uncertain))
            elif not strict_input and (RATING_POWER.search(start) or ELECTRICAL.search(row)
                                       or (line["page"] in mains_pages and standalone)):
                fallback.append((match, line, uncertain))
            elif appliance is None and not has_output and (
                compact_mains or line["page"] in mains_pages & model_pages and (standalone or ELECTRICAL.search(row))
            ):
                unmarked_plate.append((match, line, uncertain))
    plate_reading = unmarked_plate if len(unmarked_plate) == 1 else []
    for match, line, uncertain in explicit or fallback or plate_reading:
        value = match["value"]
        if uncertain:
            add("energy", value, line, "watts", normalized=re.sub("[Oo]", "0", value), review=True)
            continue
        if match["unit"].lower() == "kw":
            value = format(float("".join(value.split()).replace(",", ".")) * 1000, ".12g")
        add("energy", value, line, "watts", numeric=True)
