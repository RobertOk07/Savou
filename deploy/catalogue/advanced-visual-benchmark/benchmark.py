"""Evaluate SigLIP 2 image retrieval without production code or inference APIs."""
import argparse
from pathlib import Path
import resource
import sys
from time import perf_counter

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps


def pixels(path):
    with Image.open(path) as photo:
        rgba = ImageOps.exif_transpose(photo).convert("RGBA")
        rgb = Image.new("RGB", rgba.size, "white")
        rgb.paste(rgba, mask=rgba.getchannel("A"))
        image = rgb.resize((224, 224), Image.Resampling.BICUBIC)
    return (np.asarray(image, dtype=np.float32) / 127.5 - 1).transpose(2, 0, 1)[None]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--passes", type=int, default=5)
    args = parser.parse_args()
    options = ort.SessionOptions()
    options.intra_op_num_threads = options.inter_op_num_threads = 1
    start = perf_counter()
    session = ort.InferenceSession(str(args.directory / "siglip.onnx"),
                                   sess_options=options, providers=["CPUExecutionProvider"])
    print(f"Session load {(perf_counter() - start)*1000:.1f} ms", flush=True)

    def encode(path):
        feature = session.run(["pooler_output"], {"pixel_values": pixels(path)})[0].reshape(-1)
        return feature / np.linalg.norm(feature)

    files = sorted(args.directory.glob("ref-*"))
    names = [file.stem.removeprefix("ref-") for file in files]
    refs = np.stack([encode(file) for file in files])
    elapsed = []
    queries = sorted([*args.directory.glob("query-*"), *args.directory.glob("unknown-*")])
    for file in queries:
        for _ in range(args.passes):
            start = perf_counter()
            scores = refs @ encode(file)
            elapsed.append((perf_counter() - start) * 1000)
        print(file.name, " ".join(f"{names[i]}={scores[i]:.4f}" for i in np.argsort(-scores)), flush=True)
    print(f"Median {np.median(elapsed):.1f} ms, p95 {np.percentile(elapsed,95):.1f} ms")
    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    print(f"Peak RSS {rss / (1024**2 if sys.platform == 'darwin' else 1024):.1f} MiB")


if __name__ == "__main__":
    main()
