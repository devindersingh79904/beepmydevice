# BeepMyDevice — Frontend

React Native app in TypeScript.

iOS and Android are scaffolded and configured. macOS and Windows are targets
the code already understands -- `detectDeviceType()` handles all four and the
API accepts them -- but neither has a native project yet, so the `run-macos`
and `run-windows` scripts cannot succeed today.

## Quick Start

```bash
cd frontend
npm install

cp .env.example .env
# Set API_BASE_URL. On a physical device, localhost points at the device
# itself — use your machine's LAN IP, e.g. http://192.168.1.20:8000

npm run ios          # or: npm run android
```

For iOS you also need the pods:

```bash
cd ios && pod install && cd ..
```

### Assets

Fonts, icons and the alert sound are already linked into both native projects.
After adding a new one to `assets/`, re-run the linker:

```bash
npx react-native-asset
```

It reads `react-native.config.js`. The bundled Archivo faces are static
instances generated from Google's variable font — React Native cannot vary
weight from a variable font, so a face per weight is the only thing that
renders as designed.

## Checks

```bash
npm run typecheck    # tsc --noEmit
npm run lint         # 0 errors, 0 warnings (max-lines-per-function 60 is a warning)
npm test             # 581 tests in 20 suites
npm run test:coverage
```

Native modules are mocked in `jest.setup.js`, so no test touches a real device
API, push provider or network.

## Prerequisites

- Node.js 22.11+ (`engines` in `package.json`)
- Android Studio with the SDK `android/build.gradle` targets, and a JDK that
  runs Gradle 9 — Android builds (the only platform run so far)
- A Mac with Xcode and CocoaPods — iOS builds (never run; see `PENDING.md`)
- A running backend (see [`../backend/README.md`](../backend/README.md))

## Structure

```
src/
├── App.tsx          Root component; provider composition
├── types/           Shared types — several mirror the backend
├── screens/
│   ├── AuthStack/   Splash, Login, Register, ForgotPassword, JoinNetwork
│   ├── Consent/     LocationDisclosure, TermsAccept
│   └── AppStack/    Dashboard, DeviceDetail, Discovered, Settings (+ settings/
│                    sections), NotificationSettings, Profile, Invite, Members,
│                    Legal, DeleteAccount, Help
├── components/      Presentational only
├── services/        API, WebSocket and push clients
├── hooks/           State and side effects — the only place useEffect appears
├── context/         Auth, Device, Error, Consent, Connectivity, Registration providers
├── navigation/      Root / Auth / App navigators
├── utils/           api-client, constants, storage, logger, helpers
└── styles/          theme, colors, spacing, typography
```

Dependency direction: `screens/` → `hooks/` → `services/` → `api-client`. A
screen never imports axios. See [`docs/CODING_STYLE.md`](docs/CODING_STYLE.md).

## Design

Every screen is built from the canvas in [`docs/design/`](docs/design/), which
is checked in and is the authority for what the UI looks like. The system is
"Modernist": one neutral ramp plus a single accent, zero corner radius, and two
border weights that mean different things — 2pt separates sections, 1pt
separates rows. `styles/` is that canvas translated into React Native; when the
two disagree, the canvas is right.

## Technologies

| Concern | Choice |
|---|---|
| Framework | React Native 0.88 (New Architecture), React 19 |
| Language | TypeScript 5, `strict` |
| Navigation | React Navigation v7 (native stack) |
| State | React Context API |
| HTTP | axios — one shared instance |
| Storage | Session tokens in the Android Keystore via `react-native-keychain`; other settings in AsyncStorage, behind a typed wrapper |
| Push | `@react-native-firebase/messaging` |
| Device info | `react-native-device-info`, `react-native-network-info` |
| Tests | Jest + `@testing-library/react-native` |

## Environment Variables

| Variable | Purpose |
|---|---|
| `API_BASE_URL` | Backend origin |
| `WS_BASE_URL` | WebSocket origin — `wss://` in production |
| `API_TIMEOUT` | Request timeout in ms |
| `FIREBASE_CONFIG_ANDROID` | Client Firebase config (public) |
| `APPLE_TEAM_ID` | iOS configuration |
| `ENVIRONMENT`, `LOG_LEVEL`, `DEBUG_MODE` | App behaviour |
| `HEARTBEAT_INTERVAL_MS`, `ERROR_AUTO_CLOSE_MS` | Timings |

Everything here ships inside the app bundle and is readable by anyone who
downloads it. **Only client-safe values belong in this file.** The database
URL, JWT signing key, Firebase private key and APNs `.p8` live in
`backend/.env` and must never appear here.

## Screens

| Screen | Purpose |
|---|---|
| Splash | Restores the persisted session so a returning user skips login |
| Login / Register | Credentials; `VAL_*` errors highlight fields inline |
| **Dashboard** | The main screen — device list, live status, send alerts |
| DeviceDetail | OS version, last seen, battery, alert history; Remove for the network's admin only |
| Discovered | "Devices on your WiFi": what scans found (TVs, printers…), with Ignore and the note that discovery is partial; never a Send alert (FEAT-007) |
| Settings | Account; the network (name, SSID, router BSSIDs, members) with Rename for its admin (`settings/NetworkSection.tsx`, FEAT-009); device management; logout |
| Profile | Email and password change |

## Components

`DeviceCard` (one list row, alert button disabled unless `ONLINE`),
`StatusBadge` (colour *and* label), `BatteryIndicator` (hidden when null),
`ErrorAlert` (renders every error, auto-closes after 5s), `AlertModal`
(confirmation), `LoadingSpinner`.

## Services and Hooks

| Service | Responsibility |
|---|---|
| `api.ts` | Unwraps the envelope; callers never see `data.content` |
| `auth.ts` | Login, register, logout, token persistence |
| `device.ts` | Device CRUD, heartbeat, WiFi MAC and battery reads |
| `alert.ts` | Send alerts, read history |
| `notification.ts` | Permission, push token, playing the alert |
| `websocket.ts` | Live status with exponential-backoff reconnect |

| Hook | Responsibility |
|---|---|
| `useAuth` | Session state and actions |
| `useDevices` | Device list, updated in place from the socket |
| `useWebSocket` | Socket lifecycle for a screen |
| `useErrors` | Banner errors and per-field errors |
| `usePushNotifications` | Permission and token rotation |

## Testing

```bash
npm test
npm test -- hooks.test.ts
npm test -- --coverage
npm run typecheck
npm run lint
```

Coverage floor is 70%, enforced in `package.json`. The axios instance is mocked;
no test performs a real network call.

CI is currently disabled; run the checks locally. See the root
[`README.md`](../README.md#testing).

## Building

```bash
# Android
npm run build:android      # android/app/build/outputs/apk/release/

# iOS
npm run build:ios          # then archive and upload via Xcode
```

### Release build (Google Play)

Release tasks (`bundleRelease`, `assembleRelease`, `installRelease`, …) refuse
to start until all of the following hold; debug builds need none of it.

**Upload key.** Set these four in `~/.gradle/gradle.properties` (outside the
repo, never in git) or as environment variables of the same names; a Gradle
property wins over the environment:

```properties
BMD_UPLOAD_STORE_FILE=C:/keys/beepmydevice-upload.jks
BMD_UPLOAD_STORE_PASSWORD=...
BMD_UPLOAD_KEY_ALIAS=...
BMD_UPLOAD_KEY_PASSWORD=...
```

Never put them in `.env` or `.env.example`: those are compiled into the app.

**Version.** `versionName` comes from `"version"` in `package.json`, and so
does `APP_VERSION` in `src/utils/constants.ts`: set it there only. `versionCode` defaults
to 1 and must go up with every upload Play accepts: pass `-PversionCode=N` or
set `VERSION_CODE=N`.

**Production `.env`.** `API_BASE_URL` must start with `https://` and
`WS_BASE_URL` with `wss://`, in `frontend/.env` or the file `ENVFILE` names.

```bash
VERSION_CODE=2 npm run bundle:android
# -> android/app/build/outputs/bundle/release/app-release.aab
```

The npm scripts call `./gradlew`, which `cmd.exe` cannot run. On Windows, run
`cd android && ./gradlew bundleRelease -PversionCode=2` from Git Bash, or
`.\gradlew bundleRelease -PversionCode=2` from PowerShell.

**R8.** Release builds are shrunk and obfuscated (`minifyEnabled` and
`shrinkResources` in `android/app/build.gradle`). Keep rules for code reached
by name — reflection, JNI — go in `android/app/proguard-rules.pro`, with the
reason beside each. A class missing at runtime shows up only in a release
build, as a `ClassNotFoundException` or a module that is silently undefined,
so smoke-test the release build on a device after adding a native library.
Upload `android/app/build/outputs/mapping/release/mapping.txt` with each AAB
(Play Console → the release → App bundle explorer → Downloads → ReTrace
mapping file); without it crash traces in Android vitals are unreadable.

### Windows: path length

With the New Architecture every Android build compiles C++ (the app's
`appmodules` and the codegen of react-native-screens and
safe-area-context), and CMake embeds the absolute source path in each object
file's path. From a deep checkout, `assembleDebug` fails with ninja's
`Filename longer than 260 characters`. Any one of these fixes it:

- **Check out at a short path**, e.g. `C:\src\beepmydevice`.
- **Map a short drive for the build** — `subst B: C:\path\to\beepmydevice`,
  build from `B:\frontend\android`, then `subst B: /d`. Good for
  `assembleDebug`; for `bundleRelease` build from the real path, since Metro
  resolves the subst drive back to the real path and the release bundle step
  can fail (PLAY-052).
- **Enable long paths** — set
  `HKLM\SYSTEM\CurrentControlSet\Control\FileSystem\LongPathsEnabled` to `1`
  (admin, then reboot) and run `git config --global core.longpaths true`.

### Debug builds and "Nearby devices" (testers)

On Android 17, a **debug** build asks for *Nearby devices*
(`ACCESS_LOCAL_NETWORK`) as soon as it starts — before the app's own terms and
disclosures. That request is React Native's, not the app's: the dev-support
layer needs local-network access to reach Metro on your machine. It is
declared only in react-android's debug manifest and gated on
`ReactBuildConfig.DEBUG`, so a release build never asks (PLAY-053).

- Tap **Allow** for a debug build that loads its bundle from Metro over WiFi.
- Or deny it and use USB: `adb reverse tcp:8081 tcp:8081`, or grant it up
  front with `adb shell pm grant com.beepmydevice android.permission.ACCESS_LOCAL_NETWORK`.
- Do not report the prompt as a consent-order bug; test consent order on a
  release build.

The app's own LAN discovery does not ask for it at targetSdk 36. Before
`targetSdkVersion` goes to 37, declare `ACCESS_LOCAL_NETWORK`, request it only
when the user starts a scan, and add it to the privacy policy and Data safety.

### Native modules and the New Architecture

The app runs with `newArchEnabled=true`. These native modules are still
written for the old bridge and reach JavaScript through React Native's interop
layer (REL-023):

| Module | Version | Used for |
|---|---|---|
| `react-native-device-info` | 10.14 | install ID, device name, OS version |
| `react-native-network-info` | 5.2.2 | the WiFi BSSID and SSID |
| `react-native-zeroconf` | 0.14.0 | mDNS discovery |
| `react-native-get-random-values` | 1.11 | `crypto.getRandomValues` for `uuid` |
| `AlertAlarm`, `NotificationStatus` (this app, `android/app/src/main/java/com/beepmydevice/`) | — | ringing alerts; OS notification, DND and hibernation state |
| `AlertMessagingService`, `AlertRingLedger`, `AlertPayload` (this app) | — | native ring fallback (REL-027): replaces RNFB's messaging service in the manifest, and rings an alert the JS handler has not claimed within 5 s; the ledger keeps one alert from ringing twice. Unit-tested (`android/app/src/test/`), not yet seen on a phone |

The rest (Firebase, async-storage, react-native-config, screens,
safe-area-context, vector-icons) ship TurboModule or Fabric code. The interop
layer works today, but a future React Native release may drop it, and the
compiler already flags `onCatalystInstanceDestroy` in device-info and zeroconf
as marked for removal. The plan, at the next React Native upgrade: move to
maintained versions (device-info 15, zeroconf 0.17, `@react-native-vector-icons/*`
for the deprecated vector-icons 10), and convert the app's two modules to
TurboModules — a typed `NativeAlertAlarm.ts` / `NativeNotificationStatus.ts`
spec, `codegenConfig` in `package.json`, and Kotlin classes extending the
generated specs. They were not converted yet because the change spans codegen,
JS services and native code, and the ringing path can only be proven on a
device.

### Build settings to revisit at the next React Native upgrade

These build today and are deliberate, but each has a date on it (REL-024):

- **compileSdk 36.** React Native 0.88 compiles itself against 37 and its
  template uses 37; this app compiles and targets 36, which is what Play
  requires (`android/build.gradle`). Raise both together, with the
  `ACCESS_LOCAL_NETWORK` work above.
- **AGP 9 opt-outs.** `android.builtInKotlin=false` and `android.newDsl=false`
  in `android/gradle.properties` come from the template, are deprecated, and
  stop working in AGP 10.
- **Firebase BoM.** `android/app/build.gradle` pins `firebase-bom` beside the
  one `@react-native-firebase` brings; take RNFB's instead.
- **FCM token API.** RNFB 27 deprecates `getToken` / `onTokenRefresh` in favour
  of Firebase Installation ID registration; plan the move with the backend,
  which stores the token.

## Coding Standards

[`docs/CODING_STYLE.md`](docs/CODING_STYLE.md) is binding for this directory.
The rules most easily broken:

1. **One axios instance** — a second one, or a bare `fetch`, bypasses the
   interceptors and sends requests with no auth token and no correlation ID.
2. **Routes in constants** — every path comes from `API_ROUTES`.
3. **Render every error** in the array, not just the first.

## Platform Notes

The WiFi BSSID is treated as location data on both iOS and Android, so the app
needs location permission before it can identify the network at all. Denying it
is not a degraded mode — the app cannot function — so prompt clearly rather than
failing silently.
