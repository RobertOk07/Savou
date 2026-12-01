# Savou

Savou is a Mauritius-first appliance shopping companion. A shopper can scan an energy label or electrical rating plate, estimate the electricity bill impact in rupees, and optionally compare two appliances. Manual entry and local estimates work without an account or an Oracle connection.

## Features and status

| Status | Scope |
| --- | --- |
| Implemented | iOS, Android and responsive web. One scanner, manual entry, standalone estimates, optional purchase prices, intentional comparisons, saved local history, and English, French and Kreol Morisien. |
| Implemented | Electricity from annual or monthly kWh, per-cycle or per-100-cycle readings, kWh per 1,000 hours and rated electrical input power. Editable usage and ownership assumptions, versioned CEB residential tariffs, replacement scenarios, payback, and physical water consumption where supported. |
| Implemented | Savou Assist with advisory on-device guidance, a manual shutter and captured-photo feedback. iOS uses Expo Camera with Apple Vision preview analysis. Android uses CameraX and bundled ML Kit Latin text recognition. Android camera behaviour and guidance have limited physical-device validation. Web uses the standard Expo scanner or photo upload. |
| Experimental or optional | Assisted whole-product similarity search with OCI Cohere Embed 4. Results are candidates and must be confirmed before specifications are used. Vehicle recognition and fuel calculation code are retained behind disabled release flags. Savou Lab as a separate experimental app is outside this export. |
| Planned | Retailer workflows and Savou Business on Oracle APEX. This source includes the catalogue schema and seed tool. The retailer application is still planned. |

## Architecture

- **Client:** Expo SDK 58, React Native, Expo Router, TypeScript, React Native Web, Reanimated, AsyncStorage, Inter. Routes are in `app/`, shared screens and localisation in `src/`, and assets in `assets/` and `public/`. `app.json` and the Expo Camera patches are the source of truth for generated native projects.
- **Recognition:** FastAPI and Uvicorn in `backend/`. A camera photo is prepared on the client and sent as a JPEG or PNG to `POST /api/v1/scan`. The OCI Python SDK sends it to Document Understanding for OCR. Savou validates evidence, units and layout before returning a reading or asking for a recapture. Preview frames are analysed locally and do not go to Oracle.
- **Catalogue:** Oracle Autonomous Database holds verified model records and their source provenance. The API connects as a read-only account. It falls back to the bundled verified snapshot when the database is unavailable. Exact matching and optional visual suggestions are separate from OCR parsing.
- **Costs:** `src/consumption.ts`, `src/electricity.ts` and the comparison engine compute estimates locally. Rated power assumes full power for the selected usage time. Tariff and household assumptions can be edited. Water usage is shown in litres, and purchase-plus-electricity totals exclude other ownership expenses.
- **Deployment:** OCI Compute, Caddy HTTPS, one systemd-managed Uvicorn worker on loopback, instance-principal authentication and server-side scan admission limits. See [deployment](deploy/README.md).

## Install and run locally

Use Node.js 26 with npm and Python 3.12. Install native platform tools only if building for a device.

```sh
npm ci
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
cp .env.example .env
```

In a backend terminal, from the repository root:

```sh
set -a
. ./.env
set +a
.venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

Check `http://127.0.0.1:8000/health`. In another terminal run `npm run web` and open the URL Expo prints. Run `npm start` for the local development server. Local web and the iOS Simulator can use a loopback API. A physical device needs an accessible API address. The Android emulator uses `10.0.2.2` to reach a server on the build machine, so set `EXPO_PUBLIC_SAVOU_API_URL=http://10.0.2.2:8000` for that development session. Release scanning requires a publicly trusted HTTPS origin. Manual estimates work without one.

To generate a static website, set `EXPO_PUBLIC_SAVOU_API_URL` to your team's HTTPS API origin and run `npx expo export --platform web`. Serve `dist/` using a static host and add its exact origin to the backend CORS allowlist.

## Oracle setup and environment

- **Development OCR:** Use an authorised OCI CLI profile or session for a compartment with Document Understanding access. Set `OCI_AUTH_MODE=profile`, `OCI_CONFIG_FILE`, `OCI_PROFILE`, `OCI_COMPARTMENT_ID` and `OCI_REGION`. Keep profiles and private keys outside the repository. `OCI_OCR_LANGUAGE` defaults to `ENG`.
- **Production OCR:** Use `OCI_AUTH_MODE=instance_principal`. Bind a dynamic group to the Compute instance and grant only `AnalyzeDocument` in the intended compartment. See the [OCI runbook](deploy/README.md).
- **Database:** The schema and read-only grants are in [seed.py](deploy/catalogue/seed.py). Follow the [catalogue setup](deploy/catalogue/README.md) to bootstrap a database the team controls. Set `SAVOU_CATALOGUE_DSN`, `SAVOU_CATALOGUE_USER`, `SAVOU_CATALOGUE_PASSWORD`, `SAVOU_CATALOGUE_WALLET` and `SAVOU_CATALOGUE_WALLET_PASSWORD` privately on the backend. A blank DSN selects the snapshot.
- **Visual search:** Leave `SAVOU_VISUAL_CALL_LIMIT=0` unless expressly authorised. The existing path requires an eligible Frankfurt instance principal, vetted reference embeddings and a private ledger and expiry. See [assisted visual search](deploy/catalogue/assisted-visual-search.md).
- **Configuration:** [.env.example](.env.example) lists local settings. [deploy/savou.env.example](deploy/savou.env.example) is the systemd template. Set CORS origins and your HTTPS host explicitly. Every `EXPO_PUBLIC_` value is bundled into the client. Put only public settings there.

## Tests

```sh
npm run typecheck
npm test
.venv/bin/python -m unittest backend.test_appliances backend.test_catalogue backend.test_recognition backend.test_scan_limits backend.test_visual_search
```

For browser smoke tests:

```sh
npm install --prefix work/browser --no-audit --no-fund playwright@1.65.1
work/browser/node_modules/.bin/playwright install chromium
SAVOU_PLAYWRIGHT_MODULE="$PWD/work/browser/node_modules/playwright/index.mjs" bash scripts/check-consumer-web.sh
```

The browser tests intercept requests locally. [Recognition benchmark](tests/recognition-benchmark/README.md) and [camera guidance checks](tests/camera-guidance/ACQUISITION.md) describe opt-in evaluation. Live OCR benchmarks require your own authorised HTTPS endpoint and can consume Oracle requests.

## Build iOS and Android

**iOS.** Install Xcode, an iOS SDK and CocoaPods. Set `EXPO_PUBLIC_SAVOU_API_URL` to your HTTPS origin, run `npx expo prebuild --platform ios`, and open the generated workspace in Xcode. Select your Apple signing team and a bundle identifier the team can sign. Build the Release configuration for the device or distribution. The archived project does not carry a certificate or provisioning profile. A new development build is required for the patched native camera.

**Android.** Install JDK 17, Android SDK Platform 37, Build Tools 36.0.0 and 37.0.0, NDK 27.1.12297006, CMake 3.22.1 and platform-tools. Set `JAVA_HOME`, `ANDROID_HOME` and the public HTTPS API URL, then run `bash scripts/build-android-release.sh`. This generates the native project, builds an ARM64 Release and verifies the signed APK. It can create a new local Android key or use your own signing directory. Use the original signing key only through an authorised private transfer if updating an existing install. A clean source handoff does not convey that ability. Both builds bundle JavaScript and assets.

## Deploy the backend

Follow [deploy/README.md](deploy/README.md) for Ubuntu OCI Compute, Caddy and systemd. Use a team-owned compartment, VM, hostname and TLS configuration. Install the server environment file outside the checkout with restricted permissions. Check external HTTPS health before pointing any release build at the new endpoint. The included configuration is a template for an independent deployment.

## Limitations and sharing

Recognition can still require recapture on glare, small text, competing thumbnails, and some washer labels or rating plates. An uncertain unit or model remains unconfirmed. Financial outputs are estimates and local tariff assumptions can change. Catalogue coverage is limited and overseas records do not establish Mauritius availability. Kreol wording merits native-speaker review. The consumer application is frozen for the competition.

The archive contains source, Expo configuration, branding assets, catalogue records, sanitised OCR fixtures and a synthetic browser-upload image. Private captures and externally sourced label images with unclear redistribution terms were omitted. Retrieve permitted reference images separately for the optional native and live benchmarks. See [fixture provenance](tests/FIXTURES.md). Dependencies and bundled Inter fonts are installed through their published packages and retain their upstream licences. This handoff grants no additional public redistribution licence for Savou branding or source. Use a private repository unless the project owner authorises public release.

**Source baseline:** Stable consumer backend `c8896bc`, including the approved iOS Assist integration from `975ced4`. The export also includes the checked local Android release source, approved usage defaults and reliability workflow. Those local additions did not have a Git commit at export time. Export-only changes cover documentation, environment templates, ignore rules and fixture sharing.
