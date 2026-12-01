"""Create reproducible stress images from verified label rasters.

These are controlled transformations, separate from independent captures.
Pass a source directory containing each case ID as a JPEG, and a new output directory.
"""
import argparse
from pathlib import Path

from PIL import Image, ImageEnhance, ImageFilter, ImageOps


def variants(image):
    yield "distance", ImageOps.expand(image, border=image.width // 3, fill="#ccc"), 1800, 78
    width, height = image.size
    angled = image.transform(image.size, Image.Transform.QUAD,
                             (0, 0, width * .04, height, width, height * .96, width * .94, 0),
                             Image.Resampling.BICUBIC, fillcolor="#ccc")
    yield "angle", angled, 1600, 78
    yield "dim", ImageEnhance.Brightness(image).enhance(.65), 1400, 78
    yield "soft-compressed", image.filter(ImageFilter.GaussianBlur(1.4)), 1050, 56


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sources", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("ids", nargs="+")
    args = parser.parse_args()
    args.output.mkdir()
    for case in args.ids:
        with Image.open(args.sources / f"{case}.jpg") as source:
            for suffix, image, edge, quality in variants(source.convert("RGB")):
                image.thumbnail((edge, edge), Image.Resampling.LANCZOS)
                image.save(args.output / f"{case}--{suffix}.jpg", quality=quality)


if __name__ == "__main__":
    main()
