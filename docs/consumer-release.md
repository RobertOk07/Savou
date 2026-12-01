# Savou consumer Release

iOS build 2 integrates the scanner experience approved in Savou Assist
(`46ad538`). Its corner feedback is advisory, and the shutter remains
independent of label detection. The recognition screen reuses the prepared JPEG
while the existing request runs. No scanner profiling, diagnostic overlay,
or development toggle is present in the consumer build.

The native scanner uses the existing camera session and photo capture. The
independent preview output pauses while switching lenses, choosing a photo,
capturing or recognising, and when the app is outside the foreground.
The scanner regression and acquisition benchmark remain available under
`tests/camera-guidance`. The optional `EXPO_PUBLIC_SAVOU_CAMERA_GUIDANCE=0`
build setting switches off assistance without changing label recognition.

## Known limitation

The Bifinett microwave reported during testing did not produce a successful automatic
recognition in physical acceptance. The exact OCR failure has not been
established. A shopper can photograph the electrical rating plate again or
enter the rated **electrical input** manually. Microwave cooking-output wattage
is not a valid substitute for electrical input. This release does not change
recognition rules or catalogue coverage for this appliance.

## Rollback and scope

Previous stable source: `27a99ba`, also retained as
`codex/rollback-consumer-27a99ba`. Keep the same `app.savou.mobile` bundle
identifier and Apple development team for a rollback install so the data
container is retained. An older signed artifact requires a valid profile.
If the profile is expired, rebuild and sign that source before installing it.
Savou Lab and Savou Assist remain separate apps.
