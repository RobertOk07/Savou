# Savou recognition benchmark

The manifest stores the expected printed readings, units and categories, along with verified optional values where recorded. Expected values were read from the genuine labels or supplied rating plate independently of OCI output. Official PDF sources are pinned by SHA-256. A changed PDF needs re-verification before it is used.

The manifest contains 65 distinct cases and two robustness repeats. Validation covers EU energy labels and independent manufacturer specification pages. Development contains earlier fixtures and any validation example used to diagnose a change. The safety partition includes three manufacturer sheets that specify a voltage-dependent power range instead of one rated value. The robustness partition contains camera-preview crops of already represented labels. Neither repeat counts as another model.

The initial set spans older and newer refrigerator labels, washers, electronic displays, air fryers, kettles and scooters. More independent retail camera captures and rating plates are needed for microwaves, fans, toasters, heaters and conventional motorcycles. ISO units on multilingual EU labels do not establish broad language coverage.

The scanner accepts an image rather than a PDF, so the runner renders the official PDF with Poppler. It checks each source before making any OCR requests. It uses at most 35 explicitly selected one-page images per run, paces requests and stops on throttling. It does not request visual inference. Each image can consume a second OCR transaction if the French fallback activates.

```sh
node tests/recognition-benchmark/run.mjs https://api.example.invalid work/recognition-run rb29 bosch tv 2035600 2179756
node tests/recognition-benchmark/score.mjs work/recognition-run
```

The scorer applies production client reducers and the current fresh-scan direct-estimate rule to the returned OCI response. It records OCR fields, confirmed values, route, optional fields, bytes and end-to-end HTTPS timing. Its latency starts after image preparation and excludes camera capture and UI rendering. Use the mobile browser suite and a fresh physical run to verify those separately. Keep output under an ignored work directory. Responses may contain OCR text and should only be kept for approved test images.

Release gates are approximately 70 independently verified examples with coverage across supported categories and layouts, at least 98% correct category/value/unit, at least 95% direct estimates, zero incorrect automatic estimates, median below 3 seconds and p95 below 6 seconds on stable connectivity. Report each partition separately, retain errors in the denominator, and record automatic category mismatches separately from wrong numeric or unit estimates. A passing small sample does not clear the milestone.


## Release scope

The default runner and scorer select household appliance cases. Historical scooter records and results remain in this directory. Use `SAVOU_BENCHMARK_SCOPE=vehicles` for historical scoring or against a development backend explicitly configured for vehicles. The public consumer endpoint disables vehicle recognition.

### Repeated label conditions

`python tests/recognition-benchmark/variants.py SOURCE_DIRECTORY OUTPUT_DIRECTORY bosch rb29 rb31 tv`
generates four reproducible stress variants per verified source raster. Submit those JPEGs individually to
the same live OCR endpoint and name the saved response and timing entry after the image stem
(for example, `bosch--angle`). The scorer uses the parent case's verified expectations and reports
the variants under robustness. Keep independent captures in the manifest as distinct cases with
their own source provenance. A transformed raster does not count as a new camera capture.
