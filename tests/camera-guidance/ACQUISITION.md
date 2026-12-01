# Savou Lab acquisition benchmark

This benchmark exercises the native advisory analyser locally. It makes no
recognition API or Oracle requests. The baseline is experimental commit
`c22122d`.

## Dataset and split

`acquisition-sources.json` inventories the 136 source items, their original
source URLs or local provenance, the cached raster paths, SHA-256 hashes,
categories, layout vintage and fixed split. The originals include 124 appliance
labels and plates and 12 control sources. The 124 comprise 53 refrigerator labels,
37 washer labels, 30 electronic-display labels (including TVs) and four genuine
rating-plate photographs. Seven energy labels use legacy formats. Some controls
are generated or drawn from physical acceptance, and are not new retail captures.

EPREL PDF labels and licensed Commons photographs are cached locally, with
attribution on the linked Commons file pages. The manifest also uses existing
private acceptance fixtures, so a clean checkout needs access to the listed
cached rasters. This benchmark does not redistribute the cached sources or
recordings in Git.

The split is fixed before tuning. Existing labelled material and the two Samsung
cases already used to develop guidance remain in calibration. Newly collected
source images were assigned by group, stratified by category. Identical files
and repeated model headers were deduplicated where available. Each original and
all of its transformations stay in one split. Shared regulatory templates and
manufacturers occur in both splits, so this is a source-level holdout.

## Run

With Python and Pillow and a macOS Swift toolchain with Apple Vision available,
run from the repository root:

```sh
python3 tests/camera-guidance/acquisition.py generate \
  tests/camera-guidance/acquisition-sources.json work/acquisition/frames
swiftc -O scripts/experimental-camera/PreviewGuidance.swift \
  tests/camera-guidance/Acquisition.swift -o /tmp/savou-acquisition
/tmp/savou-acquisition work/acquisition/frames calibration > /tmp/calibration.jsonl
python3 tests/camera-guidance/acquisition.py score /tmp/calibration.jsonl
/tmp/savou-acquisition work/acquisition/frames held-out > /tmp/held-out.jsonl
python3 tests/camera-guidance/acquisition.py score /tmp/held-out.jsonl
```

For a comparison, compile a second executable with the baseline Swift source
and the same runner and optimisation setting. Tune using calibration only, then
evaluate the frozen candidate and baseline on the held-out split.

There are eight seeded conditions per source. Clear, distance, mild perspective
and soft JPEG scenes proxy usable captures. Reflection scenes are scored
separately as ambiguous stress cases. Dark, severely blurred and substantially
clipped scenes are safety checks. Non-label sources stay negative in every
condition. These expectations come from controlled transformations and
provenance. They are not independent judgements about what Oracle can read.

The runner replays five samples at 250 ms intervals and submits a blank frame
next to measure loss-of-visibility clearing. It records readiness, first Ready,
corrective instructions, still-view drops and local processing time. The
separate `Readiness.swift` suite covers motion invalidation, complementary
evidence and the cue-dropout hold. Neither suite measures physical exposure,
focus, camera scheduling, reflections in motion or shutter-to-result latency.

## Results on 1 December 2026

| Split | Source items / scenes | Usable Ready, baseline → candidate | False Ready, baseline → candidate | Mac analysis median / p95 |
| --- | ---: | ---: | ---: | --- |
| Calibration | 88 / 704 | 212/328 → 258/328 | 0/294 → 0/294 | 6.4/10.9 → 6.9/14.1 ms |
| Held-out | 48 / 384 | 118/168 → 136/168 | 0/174 → 0/174 | 6.7/14.0 → 7.7/17.5 ms |

On held-out usable scenes, displays went from 23/40 to 25/40, refrigerators
from 56/72 to 64/72 and washers from 39/52 to 47/52. The genuine rating
plates stayed at 0/4 on held-out and 0/12 on calibration. These are variant
counts. Real rating-plate coverage is thin.

Ready first appeared at the 500 ms scripted sample for successes, with no
subsequent drops in the still-view window and no stale Ready on the blank sample.
No corrective hints occurred in proxy-usable scenes. Improve lighting appeared in
76 calibration and 41 held-out dark scenes in both builds. The remaining severe
cases generally stayed neutral. Reflections were scored separately, with held-out
Ready unchanged at 39/42.

The candidate uses the ordered energy-scale bands, paper structure and a
separate numeric line below the scale as complementary acquisition evidence. It
also probes around readable energy text when there is no detected outline or
header region. Numerical values stay local and are never passed to recognition.
An additional reduction in Vision's minimum text size did not improve total
calibration recall and had worse tail behaviour, so it was excluded before
evaluating the holdout.

The focused Swift suite, all 47 app tests and TypeScript passed. Existing
recognition benchmark scores were unchanged on replay. Physical acceptance is
required before merging. Local benchmark timings exclude lens changes, shutter,
image preparation, upload, Oracle and application rendering.

For this source handoff, see [fixture provenance](../FIXTURES.md) for the separately acquired images.
