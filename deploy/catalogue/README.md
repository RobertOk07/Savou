# Verified refrigerator catalogue

Savou sends a photo to Document Understanding through the existing Frankfurt Compute instance and its scoped instance principal. Energy readings follow the original label and ambiguity checks. With no energy reading, exact model codes read by OCR are checked against the verified catalogue. A high-confidence, unambiguous identifier can open an estimate. Other supported candidates require the customer to confirm the complete model code, including its suffix. If there is no supported evidence, the scanner offers another photo or manual entry. A price observed at a retailer is never applied to an estimate automatically.

The catalogue is on Frankfurt Always Free Autonomous Transaction Processing (Oracle Database 19c). It contains 20 verified electricity specifications. Three have dated Mauritius retailer price observations, one has a historical Galaxy listing, four are from the historical Mauritius registered-appliances list, and 12 are backed by EU EPREL labels. Current stock is unverified. Source links, regional SKU variants, rating standards, compartment capacities and photographs are stored only where the sources support them. The 19c schema uses category and verification columns plus a JSON-validated CLOB to accommodate future categories and eventual APEX management.

## Operations

- The database allows mTLS connections only from the existing Compute VM's fixed public IP. Its app account has only CREATE SESSION and table SELECT. Use the admin account solely for maintenance.
- On the VM, use a temporary directory with mode 0700 containing wallet files `tnsnames.ora` and `ewallet.pem` and the files `adb-wallet-password`, `adb-admin`, and `reader-password` with mode 0600. From the deployment source root run `python -m deploy.catalogue.seed /protected/bootstrap-directory` using the backend environment. This merges reviewed records. Any removal of previously published records requires an explicit database update and a matching snapshot update. Keep the existing reader password on subsequent imports. Remove the bootstrap copy from the VM afterwards.
- Production uses `SAVOU_CATALOGUE_DSN`, `SAVOU_CATALOGUE_USER`, `SAVOU_CATALOGUE_PASSWORD`, `SAVOU_CATALOGUE_WALLET` and `SAVOU_CATALOGUE_WALLET_PASSWORD` in a root-only environment file referenced by the existing systemd unit. The service can read the wallet directory via its own group. Keep secrets out of Git and the frontend.
- The read-through cache refreshes every five minutes. If the database cannot be read, the API tries again after 60 seconds and uses the checked-in copy in the interim. Responses identify whether catalogue data came from Oracle Database or the verified snapshot. A normal OCR energy match skips catalogue lookup. Catalogue specs always go through the existing offline CEB calculations.
- Watch the Always Free quota and Oracle inactivity rules. This deployment created one verified Always Free database alongside the existing VM. It adds no configured paid resources or visual-model calls. The existing Document Understanding quota and controls still apply. Confirm actual posted charges in OCI Console usage reporting.

## Visual recognition limits

Oracle Vision's pretrained classifier supplies category-level results. Exact refrigerator models require training data or strong catalogue evidence. Frankfurt lists image-capable Command A Vision and Cohere Embed 4, but their availability on a commercial endpoint gives no assurance of free inference in this tenancy. The Frankfurt Always Free 19c database lacks native AI Vector Search. No Vision, Generative AI or vector-search calls are deployed. There is currently no appearance-based candidate retrieval. A photo with no visible usable model code or energy reading falls back to a label or manual input.

Official references: [Always Free Autonomous Database](https://docs.oracle.com/en/cloud/paas/autonomous-database/serverless/adbsb/autonomous-always-free.html), [OCI Vision pretrained capabilities](https://docs.oracle.com/en-us/iaas/Content/vision/using/pretrained_image_analysis_models.htm), [OCI Generative AI model regions](https://docs.oracle.com/en-us/iaas/Content/generative-ai/model-endpoint-regions.htm), [OCI price list](https://www.oracle.com/cloud/price-list/).

## Production verification on 29 November 2026

Six genuine Document Understanding calls to the public HTTPS API returned Oracle request IDs with the MacBook's FastAPI server stopped. The catalogue responses identified Autonomous Database as their data source. Latency below includes the upload, Oracle and client round trip.

| Published input | Result | Time |
| --- | --- | ---: |
| Hisense RB3K330SAIC model identifier cropped from the EPREL label | Exact match, 165 kWh/year from Autonomous Database | 1.89 s |
| Two different Hisense model identifiers, combined from published label crops | Both returned for confirmation, no automatic match | 1.43 s |
| Samsung RF59C701EB1 manufacturer fiche with no retail suffix in view | RF59C701EB1/EF offered for confirmation only | 1.14 s |
| Samsung manufacturer appliance photo without an exact identifier in view | No catalogue identification, label or manual fallback | 2.63 s |
| Full Hisense EPREL energy label | OCR directly recognised 165 kWh/year | 2.05 s |
| Older French energy label | OCR directly recognised 274 kWh/year | 2.62 s |

The exact-code case was 1/1 correct. Both confirmation cases included the expected candidate set. No incorrect automatic match was observed across these six inputs. These are small deterministic smoke checks, not accuracy estimates for retail photography. There was no visual-only recognition, store lighting, or viewing-angle accuracy measurement. The French label was read by the configured ENG pass in this run. UI support for English, French and Kreol Morisien is separate from Oracle OCR language support.

Replaying the genuine API responses at 390 × 844 in all three UI languages verified photo-only fallback, explicit model confirmation, a second scan, and comparison. The verified Hisense catalogue match produced Rs 1,331.55/year (approximately Rs 111/month) through the existing CEB engine at tariff 120 and a 200 kWh/month background assumption. The browser used recorded responses so the locale checks consumed no extra OCR calls.
