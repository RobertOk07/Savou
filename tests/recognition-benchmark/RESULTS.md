# Milestone 11.8 recognition results

Results from 30 November 2026. The production endpoint returned 85 genuine Oracle Document Understanding responses across baseline, validation and repeat runs. Every measured response used one OCR pass. No request limit was raised. The Avenis preview request opted into visual search but lacked sufficient category evidence to invoke it.

| Partition | Cases measured | Correct category, value and unit | Direct | Median HTTPS | p95 HTTPS |
| --- | ---: | ---: | ---: | ---: | ---: |
| Independent EU labels | 28 | 28 | 28 | 1.92 s | 3.32 s |
| Independent fuel specification pages | 7 | 0 | 0 | 4.85 s | 5.98 s |
| Independent cases combined | 35 | 28 | 28 | 2.03 s | 5.78 s |
| Development cases with live scans | 15 | 14 | 15 | 2.00 s | 5.47 s |
| Camera-preview crops | 2 | 2 | 2 | 2.50 s | 3.03 s |
| Power-range safeguards | 3 | 3 safely withheld | 0 | 3.80 s | 4.25 s |

The final counts cover 55 distinct manifest entries measured live. Twelve additional development entries used archived Oracle geometry with the final semantic parser, which recovered the correct category, value and unit in all twelve. Those replays are excluded from the timing and live accuracy figures. The 35 independent cases are distinct from tuning examples. Seven initial refrigerator validation cases moved to development after they exposed missing-footer handling. Fresh live repeats recovered all seven.

The independent set produced zero wrong automatic numeric or unit estimates. The seven Honda brochure pages remained in recovery because OCR omitted or distorted the fuel unit. Mandine's plate gave the correct wattage, but supplied insufficient category evidence to distinguish an air fryer from a generic appliance. Some optional rating and identity fields were withheld. Low-confidence model text on the supplied refrigerator preview crops did not become a confirmed identity. The Avenis preview crop did not produce a candidate, while the previously archived dealer image returned one catalogue candidate for the correct Avenis 125 scooter.

## Named acceptance cases

| Source | Confirmed consumption | Confirmed additional readings | First / repeat HTTPS |
| --- | --- | --- | --- |
| Samsung RB29FEJNCSS official label | 252 kWh/year | 188 L fridge, 98 L freezer, model. A++ on repeat | 5.47 / 3.63 s |
| Samsung RB31HER2BSA official label | 172 kWh/year | 206 L fridge, 98 L freezer, model. A+++ withheld | 4.04 / 3.83 s |
| Bosch WGG254ZHGR official label | 51 kWh/100 cycles | 50 L/cycle, 10 kg | 1.86 / 1.88 s |
| Samsung TQ55Q60DAU official label | 63 SDR and 126 HDR kWh/1,000 h | Model and independent SDR/HDR fields | 4.72 / 2.74 s |
| Mandine MAF1350-21 plate crop | 1,500 W | Generic appliance category | 1.77 / 1.01 s |

The five cases used production OCR and the client reduction and routing rules. All had sufficient confirmed consumption for a direct estimate. Repeats reused the source with a different JPEG encoding. Two additional Samsung preview crops also recovered the correct capacities. Official Bosch and TV documents substituted for the original shutter captures, which were unavailable.

## Connectivity

Production logged upload deadlines of 10.001 s at 09:35:49 and 10.002 s at 09:36:07 Mauritius time. These requests timed out reading the body before OCR. The available records did not show admission-limit or Oracle timeout errors in the reported window. The older logs did not distinguish the cause of the separate client-side unreachable error or record the original upload sizes.

An offline JPEG preparation comparison on existing photographs measured 300,121 → 208,253 bytes for the microwave and 209,976 → 156,685 bytes for the washer. The production endpoint read the prepared microwave correctly. The 156,685-byte washer photo completed in 7.26 s over a 40 KiB/s capped test, with no unsupported consumption inferred from a control-panel image. This was a throttled HTTPS test, not an iPhone radio measurement.

The combined recognition and direct-estimate targets remain unmet, and physical 4G acceptance is pending. Median and p95 here start after image preparation. They exclude camera capture and interaction rendering.

### Label resilience follow-up

Live Oracle Document Understanding processed the supplied Bosch WGG254ZHGR acceptance image
(234,307 bytes, 2.25 seconds). The response included 51 kWh, 10.0 kg and 50 L, but no 100-cycle
symbol. Production correctly marked the unit unresolved. Replaying the same OCR lines through the
corrected parser recovered 51 kWh/100 cycles from the EU label layout without a second OCR call.

The same live session covered 16 controlled variants of the verified Bosch, Samsung refrigerator
and Samsung television rasters. Across the 17 images, the existing pipeline produced 14 correct
direct estimates. Replaying those live responses through the corrected parser produced 15 correct
direct estimates and two focused recaptures, with zero observed incorrect automatic estimates.
The dim Bosch variant left category and unit uncertain. The distant RB31 image put the visible
energy number below the OCR confidence threshold. Median HTTPS request time was 2.68 seconds
and p95 was 3.57 seconds. These are request timings from the Mac. They exclude iPhone image
preparation and automatic upload retry. Controlled variants are not independent camera captures,
and this sample did not meet the 95% direct-or-recovered target.

### Retail previews from 361

The original iPhone uploads were unavailable. The supplied preview crops and tighter
label crops were scanned through live Oracle before changes. On the TV, OCR read
162 and 279 with good confidence while neighbouring signage interrupted the order
between the HDR badge and its figure. Spatial pairing recovered both on the first
pass through the deployed API. The exact printed model code was recovered. The
OCR brand was clipped and an exact verified catalogue entry was unavailable.

The washer-dryer previews showed repeatable paired columns, but Oracle misread
units and returned energy rows below the confidence threshold. Tighter crops did
not resolve that. The parser now extracts programme-specific fields where
supported and withholds a default electricity estimate. The bounded OCR retry
and existing confidence threshold were retained.

Replay across 48 existing appliance benchmark cases left all scored outcomes
unchanged: 45 correct direct estimates, three intentional safety fallbacks and
zero incorrect automatic readings. Median local parser time was approximately
0.27 ms before and 0.29 ms after. The spatial recovery adds no OCR request.

### Three-category first-attempt check

The deployed API received 66 public label images on 1 December 2026, including
three controlled image variants per category. Each image got one request for
the first-attempt score. A pass required a direct estimate with the expected
category, electricity value and unit in the existing consumer scorer.

| Category | Deployed API | Candidate replay |
| --- | ---: | ---: |
| Washing machine | 21/24 | 24/24 |
| Television | 14/14 | 14/14 |
| Refrigerator | 26/28 | 26/28 |

Oracle read the number on three washer labels but returned a low-confidence
`kWh` or dropped its initial letter. The candidate requires a confident number,
the nearby 100-cycle badge and the complete modern washer programme row to
recover the basis. Nine additional washer labels passed on both parsers after
the candidate was frozen. No incorrect automatic estimates were observed.

One refrigerator upload timed out before Oracle and passed with the same image
on retry. The RB31 distance variant returned a reading below the existing
confidence threshold and passed with a tighter crop. Both remain misses in the
first-attempt score. The candidate figures come from replaying genuine live
OCR responses and checking consumer routing. These tests do not measure camera
capture on physical devices.
