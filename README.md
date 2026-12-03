# Savou

Savou is an Oracle powered app that helps people make a more informed purchasing decision by showing them a clear long term cost of any electrical appliance and allowing them to compare these costs side by side. Scan an energy label for an electricity estimate in rupees, then add a second appliance and both prices to compare the total cost over time.

## Tech stack

Expo, React Native and TypeScript for iOS, Android and web. Python and FastAPI for the backend.

## How Savou uses Oracle

OCI Compute hosts the backend. Oracle Document Understanding reads energy labels, and Oracle Autonomous Database stores verified appliance specs that Savou can look up by model number.

## Run it locally

Clone the repo, install Node.js 26 and run `npm ci` in the project folder. For a quick look in your browser, run `npm run web`.

- **iPhone.** Install Xcode and CocoaPods on your Mac. Sign in to Xcode and set `ios.bundleIdentifier` in `app.json` to an ID your team can sign. Connect your iPhone over USB, trust the Mac and enable Developer Mode. Run `npx expo run:ios --device --configuration Release` and select your phone.
- **Android.** Set up Android Studio with JDK 17 and SDK Platform 37. Enable USB debugging, connect your phone and approve the prompt. Run `npx expo run:android --device` and select your phone.

Manual entry works as soon as the app opens. For live label scanning, set `EXPO_PUBLIC_SAVOU_API_URL` to your Savou backend’s HTTPS URL before starting or building the app. [Backend setup](deploy/README.md)
