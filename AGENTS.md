# Savou

Savou (savou.app) is a Mauritius-first purchasing intelligence app for the Oracle sustainability competition due 2 December 2026. “Savoir avant d’acheter.” The consumer flow starts with one product estimate and adds a second product for comparison. Keep the consumer experience free and usable without registration.

## Architecture

- Expo SDK 58, Expo Router and strict TypeScript share routes and React Native components across native and web. Keep generated native projects out of Git. Use Expo Camera and Image Picker when scanning is added.
- FastAPI in `backend/` is the server boundary. Keep the comparison engine deterministic and separate from OCR. Use the official OCI Python SDK for Document Understanding in Frankfurt (`eu-frankfurt-1`). Validate extracted text by category and ask users to confirm the fields.
- Plan for Oracle Autonomous AI Database to store specifications, model IDs, sources, local prices, versioned rates and comparisons. Keep frontend development independent of database availability. Use clearly labelled fixtures and manual entry when credentials are unavailable.

## Product and delivery constraints

- The initial consumer release specialises in household appliances. Motorcycles and scooters are disabled. Consider air conditioners only with sufficient time and reliable data. Prioritise the consumer flow before bulk comparison and a retailer demo. Galaxy and 361 are prospects.
- Use verified Mauritian rates (current CEB tariff source: https://mokouran.ceb.mu/tariffs) and dated fuel prices for live calculations. Support adjustable assumptions, disclose differences in capacity or functionality and test projected costs, payback and resource savings. Label results as projected purchase plus operating costs and identify excluded costs. Never invent specifications or present projected resource savings as verified impact.
- Use the approved Obsidian identity across mobile and web. The palette is #101110, #1D201D, #F4F5EF, #BAFD54, #969B92 and #30332E. Reserve electric lime for actions, active states and savings. Use Inter, tabular financial figures and the lowercase savou. wordmark. Keep screens focused, with multilingual access in mind. Skip accounts, payments, subscriptions, social features and notifications for the competition.
- Keep Oracle credentials server-side and out of Git. Obtain approval for paid commitments. Use simulator and browser until core functionality is ready for the physical iPhone. The eventual device and web builds need a public HTTPS API.
- Work in small, descriptive Git commits. Keep this file current and preserve reproducible launch instructions in the README.

## Milestones

1. Foundation: shared Expo route, temporary home, FastAPI health endpoint, simulator and browser smoke checks.
2.5. The approved Obsidian home leads directly into one refrigerator. Annual or monthly kWh alone yields estimated running costs. Purchase prices are optional and required for a combined-cost comparison. Adding a second reviewed product immediately shows the available comparison. Category selection returns when a second category is supported.
3. Savou scans refrigerator labels through the FastAPI OCR endpoint and Oracle Document Understanding in Frankfurt. Reliable kWh and period go straight to an estimate. Keep price confirmation, manual fallback, and the distinction between adding a label to a product and comparing another product. Preserve confirmed values and draft state on failed scans. Temporary scanner files are cleaned after processing. Keep deployment, physical-device testing and full localisation as separate work.

4. Use the versioned CEB residential schedules in `src/electricity.ts` for offline incremental appliance costs. Keep the same household baseline across both products and remove old appliance use from a bill-derived baseline when supplied. Keep tariff settings out of the scan path.

5. Production deployment uses one OCI VM, HTTPS via Caddy, systemd and instance principal authentication. Keep profiles local only, set the release API base URL explicitly, and follow `deploy/README.md`. Verify tenancy costs before creating resources. The Frankfurt Free Tier deployment passed public HTTPS, genuine OCR, CEB estimate, and reboot recovery checks. The current temporary endpoint and verification are recorded in the deployment runbook.

## Consumer experience refinement

- The approved home opens a full-screen native scanner. Keep photo upload and manual entry available when the camera or recognition fails. Results reveal charts and methodology on demand and guide users through missing prices one product at a time. A total capacity can be derived only when both compartment values are confirmed and no confirmed explicit total is available.

## Consumer draft decisions

- Persist separate standalone and comparison drafts, unfinished edits, and saved results in SDK-compatible AsyncStorage. Home scanning produces a standalone estimate. Compare starts explicitly and finishing saves the comparison. Confirm individual product removal. Keep superseded results and preserve the previous estimate until a replacement is saved.
- Defaults are 10 years, CEB tariff 120 and an assumed 200 kWh/month excluding the appliance. Preserve explicit legacy custom rates and migrate illustrative rates to the CEB default. Keep assumption provenance explicit, including when the user enters the same value. The capacity warning starts at a 20% difference relative to the larger volume. Compare purchase price, combined cost and energy use separately.
- Confirm ambiguous grouping such as 17,990 and preview the normalized price before calculating. Treat watts as power, never as energy. Run `npm test` for the original reference calculation and the product, draft and parsing cases.

## Localisation

- English, French and Mauritian Creole must share the same feature set. Treat UI locale, label/OCR language, and the pricing currency as separate settings. Use stable provider, error, field and unit identifiers. Map errors to client copy (see `src/scanCopy.ts`) instead of using English API text for control flow. Keep canonical values in persisted drafts and calculation code. Localise display and input at the UI boundary while keeping ambiguity review. Avoid using English strings as keys or building separate language-specific workflows.
- Implement English, French and Kreol Morisien together in every subsequent feature, including product identification, new categories, business workflows and public web. Add typed keys to all three local catalogs, use the shared locale formatters and run the catalog coverage test. Keep OCR output and draft values independent of UI locale. The [Kreol review file](docs/kreol-translation-review.md) includes the full catalog and iOS permission wording.

## Recognition reliability

- Refrigerator recognition pairs values with an explicit kWh period and label layout. Conflicts, missing periods and uncertain numbers require review. Only confirmed values reach the CEB calculation engine.
- Keep English as the default OCR language. Allow one bounded French retry for unresolved energy fields on labels with French cues. Keep photo language separate from interface language. Use [the benchmark](deploy/recognition-benchmark.md) to verify parser changes against published labels and real Oracle output.

## Motion

- Reuse the shared Reanimated timings and press feedback in `src/motion.tsx`. Screen changes apply immediately and animate the destination. Keep the camera preview and controls in a stable layout while recognition runs. Respect system Reduce Motion and keep haptics tied to meaningful actions.

## Verified product catalogue

- The same scanner checks high-confidence complete model codes from Oracle OCR against the refrigerator catalogue, with explicit confirmation for ambiguous matches. Label energy takes precedence. Keep the retailer’s observed price separate from the price used in calculations, and never use a lookalike model's energy. The Frankfurt Always Free 19c database is read-only from the API and has a verified snapshot fallback. See `deploy/catalogue/README.md` for operating and verification details.

- The competition's assisted visual search is opt-in per scan and capped on the server. Keep Embed 4 results as identity hints only. Apply visual-match specifications only after checking the full user-entered model code against a verified Oracle-backed entry. Keep the no-match label/model fallback free of embedding calls. See `deploy/catalogue/assisted-visual-search.md`.

## Household appliances

- Normalize label energy and rated input power in `src/consumption.ts` before applying CEB tariffs. Use the illustrative category defaults in `src/consumption.ts` when the category is established. Unclassified appliances use a generic 30-minute daily assumption. Preserve user-entered usage and share it between products of the same category. Label rated power as a full-power estimate. Show water in litres, with no water bill estimate.
- Keep direct label recognition first in `backend/recognition.py`. Extract new bases and input ratings in `backend/appliances.py`. Treat microwave output as unusable for running costs. Keep catalogue identification and visual suggestions separate from the financial engine.
- Seed verified appliance records with `deploy/catalogue/seed.py`. Image embeddings can suggest catalogue candidates only. A verified model code or explicit model confirmation is required before applying specifications. Do not infer prices or Mauritian availability from overseas reference listings.

## Dormant motorcycle and scooter support

- Keep the client flag `EXPO_PUBLIC_SAVOU_VEHICLES` and server flag `SAVOU_VEHICLES_ENABLED` disabled in production. Preserve vehicle records and historical benchmarks.
- Use `src/fuel.ts` for unit conversion and the dated STC petrol price. Share distance and petrol assumptions across the comparison and keep fuel completely separate from CEB calculations. Catalogue fuel economy refers to the sourced manufacturer test. Exclude maintenance, insurance, financing and other ownership expenses.
