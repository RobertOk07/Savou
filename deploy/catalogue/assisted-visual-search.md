# Assisted visual search prototype

The unified scanner first uses its existing Document Understanding and catalogue checks. Readable consumption, price and exact model matches stay on their direct paths. A shortlist of multiple OCR candidates may use visual ranking. A verified exact code can corroborate a single matching energy reading with a missing unit, while conflicting readings stay in review. Label-only rescans and standalone price scans never send an embedding request. Aimed at shortlisting products, the optional visual path uses one Cohere Embed 4 query against verified reference images. It returns up to three photos with manufacturer and full model codes. It returns no specifications or similarity percentages.

The customer checks the model code on the actual unit. Selecting a visual candidate offers a model-code scan or checks the full printed code, including its suffix. Only exact curated aliases can also pass that check. A differing or partial code cannot obtain candidate specifications. The server then returns the verified record from Autonomous Database. This path does not use the file snapshot if the database source is unavailable. Choosing “None of these” returns to the same scanner for an energy label or model code without running the visual fallback again on that attempt. Existing drafts and costs remain unchanged until confirmation succeeds.

## Limited trial operation

- Production uses the existing Frankfurt VM instance principal. The separate `savou-embed4-prototype` IAM policy grants only the EmbedText resource type for `cohere.embed-v4.0` in the existing OCR compartment. It grants no chat, model-management or cluster permissions. The model is specified explicitly by the backend.
- A request opts into visual search with `X-Savou-Visual: 1`. The existing production upload, per-IP, global daily and concurrency limits apply. The embedding API has a two-second connection timeout, four-second read timeout and zero automatic retries. It is skipped when the OCR path has already used 33 seconds.
- The deployed systemd drop-in sets `SAVOU_VISUAL_LEDGER=/var/lib/savou-visual/prototype.sqlite`, `SAVOU_VISUAL_CALL_LIMIT=500` and `SAVOU_VISUAL_EXPIRES=2026-12-08T00:00:00+04:00`. The SQLite counter is atomic and persistent across restarts, and failed requests also consume a slot. Do not reset it. The systemd `StateDirectory=savou-visual` and mode 0700 give the app a writable directory under the otherwise read-only filesystem. Remove `visual.conf` and restart the API to switch off new visual requests. The expiry and disabled-default configuration fall back to the existing scanner. Caddy must route `/api/v1/catalogue/confirm` to the backend.
- Query JPEGs are limited to 512 pixels on the longest side and 16 KiB. A conservative €0.006 per call reserve covers the existing benchmark formula at the subscription's €0.00093 per 10,000 transactions. The 500-attempt lifetime ceiling reserves €3.00, including existing reservations. The cumulative estimate including the 9.2 experiment is €4.296, about US$4.71 at the 27 November 2026 ECB rate. This is a conservative estimate, not Oracle's posted credit deduction. No image, embedding query or user identity is retained in the SQLite budget. Catalogue image URLs are public manufacturer or retailer assets and are loaded by the client.
- A small ranking boost uses only a sole exact brand read by OCR at high confidence. It is not an identity check. The new live photo set produced no such brand cue, so this benchmark shows no measured lift from the boost. The 9.2 Command A Vision reference-assisted test retrieved fewer correct candidates and falsely suggested matches for lookalikes. There is no production chat call.

## Verification on 29 November 2026

| Published independent query | Production result |
| --- | --- |
| Samsung RF48A401EB4/EF | Correct candidate ranked first |
| Samsung RF59C701EB1/EF | Correct candidate ranked third |
| Samsung RF65DB970E22EF | Correct candidate ranked first |
| Samsung RF65DG9H0EB1 | Correct base model ranked second. The pictured regional suffix is unverified |
| Hisense RB3K330SAIC | Correct candidate ranked second |
| Samsung RF48A401EB4/EF alternate customer view | Correct candidate ranked second |
| Samsung RF59C701ES9, outside the catalogue | Three lookalikes suggested, no specifications before exact confirmation |
| Samsung RF65A967ESR, outside the catalogue | Three lookalikes suggested, no specifications before exact confirmation |

The expanded set yielded **6/6 top-three** and **2/6 top-one** at the model-family level. It includes two photographs of one model, so these are photo counts rather than distinct model counts. Retrieval round-trip latency including OCR ranged from **0.98 to 3.09 seconds**. Both unknown photos produced suggestions. Unknown-product detection is not implemented. Separate live regression checks read **165 kWh/year** from an energy label and resolved an existing exact printed model code without the visual call. A partial code sent to the live confirmation endpoint returned HTTP 404. A full RF48A401EB4/EF code returned 298 kWh/year from Autonomous Database and produced **Rs 2,404.86/year** under the default CEB assumptions.

Browser interaction at 390 × 844 passed in English, French and Kreol Morisien using replayed recognition responses. The checks include selecting a candidate, rejecting a missing suffix before a lookup, calculating after a complete code, and returning to a label-only scan on “None of these”. The standalone Release was installed in place and launched on the iPhone 12 Pro. Manual physical-camera acceptance for this new flow remains pending.

[Prior references and benchmark sources](advanced-visual-benchmark/README.md) · [RF48 alternate customer photo](https://www.leroymerlin.fr/produits/refrigerateur-multi-portes-samsung-rf48a401eb4-88878376.html), asset 7885d8c7 · [Unknown RF59C701ES9 customer photo](https://www.leroymerlin.fr/produits/refrigerateur-multi-portes-samsung-rf59c701es9-90869545.html), asset f69c897a · [Unknown RF65A967ESR customer photo](https://www.leroymerlin.fr/produits/refrigerateur-multi-portes-samsung-rf65a967esr-89840005.html), asset 8848a8d1

## Milestone 11.6 validation

The catalogue has 41 records and the index has 31 reference embeddings. Multiple views now share one candidate slot. Reliable OCR brand and verified measurements can influence ranking. Exact matches and readable consumption stay on the direct path. For multiple OCR candidates, Embed 4 can reorder the existing list without adding a candidate or confirming the identity.

A paired test reused one Embed 4 query per photo across the existing and expanded indices. Of six independent known refrigerator photos, the existing index returned the true model in the top three for six and first for two. Ungated expansion returned the true model in the top three for two and first for one. Neither unknown photo was automatically identified. The embedding step took 53–90 ms from the VM, excluding OCR and client upload. The production filter retains the baseline refrigerator candidate set when OCR supplies no qualifying evidence, as in all eight test cases. New refrigerator references remain eligible when a verified measurement supports them or multiple OCR model candidates already exist. This is a safeguard against the observed regression, with no accuracy improvement claimed for those eight photos. The report has no coverage claim for untested catalogue products.
