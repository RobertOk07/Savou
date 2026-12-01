# Savou Lab camera experiment

Baseline: `27a99ba`. This branch's iOS view can sample frames from the existing Expo Camera session. Photo capture and upload still use the regular path. Vision uses rectangle and text-region geometry without transcribing text. A luma sample estimates brightness and spatial detail, and rectangle movement is checked across samples. Reflections are not classified.

Run `node scripts/patch-expo-camera.cjs` after installing dependencies. Build the iOS Release with `EXPO_PUBLIC_SAVOU_CAMERA_GUIDANCE=1` and `PRODUCT_BUNDLE_IDENTIFIER=app.savou.mobile.experimental`. Keep `EXPO_PUBLIC_SAVOU_API_URL` pointed at the existing API. Give this binary the display name **Savou Lab** in the generated iOS project and verify its bundle ID before installing. The guidance switch is independent and persists within Savou Lab. Web and Android use the existing camera view without the additional output.

Physical comparison checklist: launch both apps, compare the first preview and autofocus, switch wide and ultra-wide, rotate the phone, and compare photo dimensions and time to estimate using the same labels. Include a close label, a distant label, motion blur, a tilted or reflective label, and a small rating plate. Check that the shutter works in every advisory state, and that switching guidance off and reopening the scanner keeps it off.

## Guide-aligned analysis

The diagnostic build (`EXPO_PUBLIC_SAVOU_CAMERA_DIAGNOSTICS=1`) draws the selected
rectangle in preview coordinates and reports Vision confidence, appliance-text
anchors, the candidate and displayed guidance states, thresholds, and processing
time. The overlay is off unless the diagnostics flag is set. The extra video
output follows preview orientation and maps the visible guide through AVFoundation.
Only short-lived local text evidence is used to choose likely appliance labels.
No preview text or frames are stored or sent to the recognition service.

A matched local run tested 32 variants from four fixture views (including two
views of one TV). The dim Bosch changed from Ready to Improve lighting, the
moving Bosch changed from generic positioning to Hold steady, and two off-centre
TV views stopped suggesting Move closer. Many difficult views and both distant
Bosch views fell back to positioning because Vision could not confirm the label
boundary and text together. Ready appeared at 750 ms in the clear Bosch replay
versus 1,000 ms previously. These are scripted sample times. They do not establish
physical preview latency or live alignment on all lenses.

## Physical Gorenje diagnostic follow-up

In the Lab build the preview keeps the same height when recognition recovery
appears. Ready requires strict guide containment, including after projecting the
boundary into the on-screen preview. Recovery replaces the normal instruction
with one compatible hint. When a likely light paper face can be isolated inside a
detected quadrilateral, the detector trims surrounding chrome. Diagnostics show
Vision geometry confidence separately from label anchors, text lines and light
surface coverage.

Local checks of the supplied previews and controlled viewer variants confirmed
that dark viewer chrome can be excluded and a right-edge crossing prompts the
shopper to bring the label left. Strict containment, an oversized box, and
vertical repositioning were also checked. The overlaid preview screenshots do
not reproduce the live camera frames exactly. In live Oracle replay, one preview
returned 33 kWh/100 cycles, 8 kg and 41 L/cycle. Two other crops returned 33 kWh
with no resolved period, which still requires recapture. No recognition logic
was changed.
