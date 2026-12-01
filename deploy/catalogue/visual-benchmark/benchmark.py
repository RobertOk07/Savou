"""Offline CPU visual retrieval. No OCR, network calls or product assignment."""
import argparse
from pathlib import Path
import resource
import statistics
from time import perf_counter, process_time

import numpy as np
import onnx
import onnxruntime as ort
from PIL import Image, ImageOps


def embedding_graph(source, output):
    model = onnx.load(source)
    pool = [node for node in model.graph.node if node.op_type == "GlobalAveragePool"][-1]
    del model.graph.output[:]
    model.graph.output.append(onnx.helper.make_tensor_value_info(
        pool.output[0], onnx.TensorProto.FLOAT, [1, 1280, 1, 1]))
    onnx.save(model, output)


def preprocess(path):
    with Image.open(path) as original:
        image = ImageOps.exif_transpose(original).convert("RGBA")
        rgb = Image.new("RGB", image.size, "white")
        rgb.paste(image, mask=image.getchannel("A"))
        rgb = ImageOps.fit(rgb, (224, 224), method=Image.Resampling.BILINEAR)
        pixels = np.asarray(rgb, dtype=np.float32) / 255
    return ((pixels - np.float32([.485, .456, .406])) /
            np.float32([.229, .224, .225])).transpose(2, 0, 1)[None]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--passes", type=int, default=6)
    args = parser.parse_args()
    directory = args.directory
    model = directory / "embedding.onnx"
    if not model.exists():
        embedding_graph(directory / "model.onnx", model)
    options = ort.SessionOptions()
    options.intra_op_num_threads = options.inter_op_num_threads = 1
    options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    start = perf_counter()
    session = ort.InferenceSession(str(model), sess_options=options, providers=["CPUExecutionProvider"])
    print(f"Session load ms: {(perf_counter()-start)*1000:.1f}")
    inputs = session.get_inputs()[0].name

    def embed(path):
        feature = session.run(None, {inputs: preprocess(path)})[0].reshape(-1)
        return feature / np.linalg.norm(feature)

    refs = sorted(directory.glob("ref-*"))
    names = [ref.stem.removeprefix("ref-") for ref in refs]
    vectors = np.stack([embed(ref) for ref in refs])
    np.savez(directory / "vectors.npz", names=names, vectors=vectors)
    timings, cpu_timings = [], []
    for image in sorted([*directory.glob("query-*"), *directory.glob("unknown-*")]):
        for _ in range(args.passes):
            start, cpu = perf_counter(), process_time()
            scores = vectors @ embed(image)
            timings.append((perf_counter() - start) * 1000)
            cpu_timings.append((process_time() - cpu) * 1000)
        order = np.argsort(-scores)
        print(image.name, " ".join(f"{names[i]}={scores[i]:.4f}" for i in order))
    print(f"Query median / p95 ms: {statistics.median(timings):.1f} / {np.percentile(timings, 95):.1f}")
    print(f"CPU median / p95 ms: {statistics.median(cpu_timings):.1f} / {np.percentile(cpu_timings, 95):.1f}")
    print(f"Peak RSS KiB: {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss}")
    print(f"Raw indexed vector bytes: {vectors.nbytes}")


if __name__ == "__main__":
    main()
