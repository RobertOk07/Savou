# Whole-product visual recognition feasibility

Decision for Milestone 9.1 on 29 November 2026: keep the production scanner on the verified Milestone 9 path. The CPU benchmark was fast, but cosine similarity put unrelated refrigerator models ahead of confirmed matches. Enabling the suggestions would risk sending customers towards the wrong specifications.

## Method and reproducibility

The [ONNX Model Zoo MobileNetV2 checkpoint](https://huggingface.co/onnxmodelzoo/mobilenetv2-12/tree/23a2a25) is distributed under Apache 2.0. Its 13.3 MB checkpoint has SHA-256 `c0c3f76d93fa3fd6580652a45618618a220fced18babf65774ed169de0432ad5`. Expose the 1,280-dimensional global average pooling output, apply ImageNet normalisation, and precompute and normalise one float32 vector per reference. A matrix dot product searches the three candidates. This scales to 20–30 catalogue entries without a vector database. At 30 entries, one embedding each is 153,600 bytes before file metadata. Neither model weights nor images are distributed in this repository.

Run `benchmark.py <image-directory>` with Python 3.12, onnxruntime 1.23.2, onnx 1.20.1 and Pillow 11.3.0 in an isolated environment. Use the Model Zoo checkpoint as `model.onnx`. File prefixes `ref-`, `query-` and `unknown-` select their roles. Use an empty directory for a new model, or remove the generated `embedding.onnx` to regenerate the graph after replacing the checkpoint. The script writes vectors to `vectors.npz`. It passes no text, model ID or OCR output to the image encoder.

Reference images used Samsung product-gallery assets for the three verified models. The tests included a customer photograph, two other gallery views excluded from the index, two verified out-of-catalogue models, and an unrelated energy-label image. The customer image is independent of the manufacturer gallery. The two gallery views are distinct images from the reference publisher. They are weaker evidence than in-store photographs. The sample has no controlled lighting study.

| Input | Evidence | Best candidate and cosine | Correct score |
| --- | --- | --- | --- |
| RF59C701EB1/EF | [Independent retailer customer photo](https://www.leroymerlin.fr/produits/refrigerateur-americain-91cm-649l-froid-ventile-samsung-rf59c701eb1-90979989.html), linked Bazaarvoice asset e0e0c0ca | RF65DB970E22EF, 0.614 | 0.601, rank 2 |
| RF48A401EB4/EF | [Samsung gallery](https://www.samsung.com/fr/business/refrigerators/french-door/rf4000tm-488l-black-rf48a401eb4-ef/), query 550273806 and reference 555307473 | RF48A401EB4/EF, 0.761 | 0.761, rank 1 |
| RF65DB970E22EF | [Samsung gallery](https://www.samsung.com/de/business/refrigerators/french-door/rf9000d-rf9000dc-t-style-french-door-see-thru-door-645l-clean-black-rf65db970e22ef/), query 541757047 and reference 541757050 | RF65DB970E22EF, 0.985 | 0.985, rank 1 |
| RF59C70TES9/ES | [Out-of-catalogue Samsung](https://www.samsung.com/es/refrigerators/french-door/rf7000cc-french-door-twist-ice-maker-649l-silver-rf59c70tes9-es/), gallery 554298575 | RF59C701EB1/EF, 0.950 | — |
| RF65A967ESR/EF | [Out-of-catalogue Samsung](https://www.samsung.com/fr/business/refrigerators/multi-door/rf9000ac-bsc-french-door-refrigerator-with-beverage-center-rf65a967esr-ef/), gallery 422923896 | RF59C701EB1/EF, 0.913 | — |
| Energy label | [EPREL 2084860](https://eprel.ec.europa.eu/labels/refrigeratingappliances2019/Label_2084860.pdf), rendered label | RF48A401EB4/EF, 0.609 | — |

The RF59C701EB1/EF reference was [Samsung gallery image 551839941](https://www.samsung.com/fr/refrigerators/multi-door/rf7000cc-french-door-autofill-water-pitcher-649l-black-rf59c701eb1-ef/). The independent photo was available only as a 75 × 100 thumbnail in this run, which limits interpretation. Overall raw top-1 recall was 2/3 and top-2 recall was 3/3 against three indexed entries. The independent photo was 0/1 at rank 1. At a cosine cutoff of 0.80, correct top-2 retrieval drops to 1/3 and out-of-catalogue refrigerator rejection is 0/2. Raising the cutoff to 0.96 rejects both unknown fridges at the cost of retaining only 1/3 known cases. Returning every candidate merely includes all three entries and provides no meaningful rejection. These counts do not estimate field accuracy.

## Runtime and production

On the existing Frankfurt VM, the isolated benchmark used one ARM CPU thread at low process priority. For 36 warm queries, including image decoding, pre-processing, embedding and cosine search, median latency was 38.9 ms and p95 was 48.9 ms. Median CPU time was 38.7 ms per query, with 131 MiB peak process RSS including experiment dependencies. Session initialisation took 37.7 ms. The VM reported 5,334 MiB available memory immediately before the trial. The 1-vCPU VM could run this workload, but sustained scans would compete for that CPU, so latency testing under concurrent OCR would still be required before a rollout.

No production API code, packages, IAM, database records or client screens were changed. Two genuine HTTPS regression calls verified the existing 165 kWh/year energy-label result and the exact-code match from Oracle Autonomous Database. They took 2.58 s and 1.07 s with Oracle request IDs. These smoke checks verify the existing paths, not sustained performance under concurrent inference.

[OCI Vision pretrained models](https://docs.oracle.com/en-us/iaas/Content/vision/using/pretrained_models_using.htm) can supply general image labels or object boxes. Those outputs cannot distinguish these refrigerator SKUs. OCI publishes a no-charge tier for initial Image Analysis transactions, while a custom model would require a labelled dataset. [Oracle price list](https://www.oracle.com/cloud/price-list/) · [Custom Vision training](https://docs.oracle.com/en-us/iaas/Content/vision/using/custom_model_build.htm)

A future visual evaluation needs matched photos across independent lighting and viewpoints, substantially more near-neighbour negatives, permission to use reference images in production, and a separate holdout to measure rejection. If it passes, the image index should return only candidate IDs. Oracle Autonomous Database remains the source of specifications, which are applied after exact model evidence or confirmation of the complete code. No new paid resources or Oracle inference services were used in this experiment.
