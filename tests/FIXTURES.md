# Fixture provenance

The core tests use source fixtures, transcribed OCR evidence, and `backend/test_fixtures/synthetic-upload.png`, an original test image used only with mocked API responses.

Private acceptance photos and third-party raster labels with unverified redistribution terms were excluded. Live OCR cases with omitted local assets were removed from the export's runner manifest. The remaining live cases point to the original providers and pin the PDF hashes. Run these only on your own authorised backend.

The optional Swift readiness regression uses two PNGs in `tests/camera-guidance/fixtures/`. If permitted, obtain the EPREL electronic-display labels 2571818 and 1469047 and rasterise the first page with Poppler, naming the results `2571818.png` and `1469047.png`. The acquisition suite also needs the source rasters named in its manifest. Cached private sources are unavailable in this handoff.
