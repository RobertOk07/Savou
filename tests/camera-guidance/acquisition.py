"""Generate and score the local Lab acquisition benchmark (Pillow required)."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import random
from statistics import median

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageOps

SIZE = (480, 640)
CONDITIONS = {
    "clear": "usable", "distance": "usable", "angle": "usable", "soft": "usable",
    "reflection": "stress", "dark": "unusable", "blur": "unusable", "clipped": "unusable",
}


def frame(source, scenario, rng):
    width, height = SIZE
    # Ordinary preview clutter stays behind the source document.
    level = rng.randint(47, 100)
    canvas = Image.new("RGB", SIZE, (level, level, level))
    draw = ImageDraw.Draw(canvas)
    for _ in range(5):
        x, y = rng.randrange(width), rng.randrange(height)
        shade = rng.randrange(58, 126)
        draw.rectangle((x, y, x + rng.randrange(25, 140), y + rng.randrange(15, 100)), fill=(shade,) * 3)
    extent = 0.69 if scenario != "distance" else 0.46
    image = ImageOps.contain(source, (round(width * extent), round(height * extent)), Image.Resampling.LANCZOS)
    if scenario == "angle":
        w, h = image.size
        image = image.transform(image.size, Image.Transform.QUAD,
                                (w*.06, 0, 0, h*.96, w*.97, h, w, h*.08),
                                resample=Image.Resampling.BICUBIC, fillcolor=(level,) * 3)
    x = (width - image.width) // 2 + rng.randint(-22, 22)
    y = (height - image.height) // 2 + rng.randint(-24, 24)
    if scenario == "clipped":
        y = -round(image.height * .48)
    canvas.paste(image, (x, y))
    if scenario == "soft":
        return canvas.filter(ImageFilter.GaussianBlur(0.85))
    if scenario == "blur":
        return canvas.filter(ImageFilter.GaussianBlur(5))
    if scenario == "dark":
        return ImageEnhance.Brightness(canvas).enhance(0.22)
    if scenario == "reflection":
        mask = Image.new("L", SIZE)
        ImageDraw.Draw(mask).polygon([(x, y + 30), (x + 32, y), (x + 165, y + 155), (x + 125, y + 185)], fill=180)
        return Image.composite(Image.new("RGB", SIZE, (255, 255, 255)), canvas, mask.filter(ImageFilter.GaussianBlur(13)))
    return canvas


def generate(manifest, output):
    sources = json.loads(manifest.read_text())
    groups, digests = {}, {}
    output.mkdir(parents=True, exist_ok=True)
    cases = []
    for row in sources:
        path = Path(row["path"])
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if digest != row["sha256"]:
            raise ValueError(f"Source differs from the manifest: {path}")
        group = row["group"]
        if groups.setdefault(group, row["split"]) != row["split"]:
            raise ValueError(f"Source group crosses data splits: {group}")
        if digest in digests:
            raise ValueError(f"Identical raster in {digests[digest]} and {path}")
        digests[digest] = path
        source = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
        for scenario, truth in CONDITIONS.items():
            rng = random.Random(f"savou-acquisition-v1/{row['id']}/{scenario}")
            filename = f"{row['id']}--{scenario}.jpg"
            frame(source, scenario, rng).save(output / filename, quality=72 if scenario == "soft" else 86)
            cases.append({"id": row["id"], "file": filename, "category": row["category"],
                          "split": row["split"], "condition": scenario,
                          "expected": "negative" if row["category"] == "negative" else truth})
    (output / "cases.json").write_text(json.dumps(cases, indent=2) + "\n")


def score(file):
    rows = [json.loads(line) for line in file.read_text().splitlines()]
    for split in ("calibration", "held-out"):
        batch = [r for r in rows if r["split"] == split]
        if not batch:
            continue
        usable = [r for r in batch if r["expected"] == "usable"]
        unsafe = [r for r in batch if r["expected"] in ("negative", "unusable")]
        stress = [r for r in batch if r["expected"] == "stress"]
        successes = [r for r in usable if r["last"] == "ready"]
        timings = sorted(t for r in batch for t in r["processingMs"])
        categories = Counter(r["category"] for r in usable)
        ready = Counter(r["category"] for r in successes)
        print(split, "originals", len({r['id'] for r in batch}), "scenes", len(batch))
        print(" usable ready", len(successes), "/", len(usable), dict((c, (ready[c], n)) for c, n in sorted(categories.items())))
        print(" false ready", sum(r["firstReadyMs"] is not None for r in unsafe), "/", len(unsafe),
              "by condition", Counter(r["condition"] if r["expected"] != "negative" else "negative"
                                      for r in unsafe if r["firstReadyMs"] is not None))
        print(" reflection ready", sum(r["last"] == "ready" for r in stress), "/", len(stress),
              "miss reasons", Counter(r["reason"] for r in usable if r["last"] != "ready"))
        print(" usable corrective prompts", Counter(hint for r in usable for hint in set(r["statuses"])
                                                  if hint not in ("position", "ready")),
              "hard-case prompts", Counter((r["condition"], hint) for r in unsafe for hint in set(r["statuses"])
                                           if hint not in ("position", "ready")))
        print(" processing median/p95 ms", round(median(timings), 1), round(timings[int(.95*(len(timings)-1))], 1),
              "acquisition ms", Counter(r["firstReadyMs"] for r in successes),
              "ready losses on still views", sum(r["readyDrops"] for r in usable),
              "ready survives blank", sum(r["blankReady"] for r in batch))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    commands = cli.add_subparsers(dest="command", required=True)
    prepare = commands.add_parser("generate")
    prepare.add_argument("manifest", type=Path)
    prepare.add_argument("output", type=Path)
    report = commands.add_parser("score")
    report.add_argument("replay", type=Path)
    args = cli.parse_args()
    if args.command == "generate":
        generate(args.manifest, args.output)
    else:
        score(args.replay)
