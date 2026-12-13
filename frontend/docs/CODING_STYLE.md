# Frontend Coding Style

Binding rules for everything under `frontend/src/`. The project-wide contract
(response envelope, error codes, correlation IDs) lives in
[`docs/CODING_STANDARDS.md`](../../docs/CODING_STANDARDS.md); this file covers
the React Native and TypeScript decisions on top of it.

---

## 1. Layering

```
screens/      Compose components. Own navigation. No direct API calls.
  ↓
hooks/        State and side effects. The only place useEffect appears.
  ↓
services/     API calls. Return typed domain objects.
  ↓
utils/api-client.ts   The single axios instance. Nothing else creates one.
```

A screen never imports `axios`, and never calls a service directly — it uses a
hook. This is what keeps a screen renderable in a test without a network mock,
and what stops the same fetch being reimplemented on three screens.

Components are presentational: they take props and render. A component that
fetches is a screen wearing the wrong name.

---

## 2. One axios instance, one place

`utils/api-client.ts` exports exactly one configured instance. Every request in
the app goes through it. Creating a second instance, or calling `fetch`
directly, silently bypasses both interceptors and produces requests with no
auth token and no correlation ID.

The interceptors carry everything cross-cutting:

- **Request** — attaches `Authorization: Bearer …` and `X-Correlation-ID`.
- **Response** — unwraps `data.content`. On `AUTH_002` it refreshes the session
  once through `POST /auth/refresh` and replays the request; when the refresh
  is refused, or on `AUTH_003`, it clears the stored tokens and signals a
  logout, so a dead session can never leave the app half-authenticated (D4).
  `AUTH_001`/`AUTH_004`, and an `AUTH_*` that names a `field`, are banners.
  Tokens are read and written only in `utils/credentials.ts`.

Because unwrapping happens once here, no call site ever writes
`response.data.data.content`.

---

## 3. Routes live in constants

Every path is in `API_ROUTES` in `utils/constants.ts`. No URL string is ever
written at a call site.

```typescript
// Wrong
await get(`/devices/${deviceId}`);

// Right
await get(API_ROUTES.DEVICE_DETAIL(deviceId));
```

Parameterised routes are typed functions, so a missing argument is a compile
error rather than a request to `/devices/undefined`.

---

## 4. TypeScript

`strict` is on, plus `noUnusedLocals`, `noImplicitReturns` and
`noUnusedParameters`. `any` is an ESLint error — use `unknown` and narrow it.

Every function has an explicit return type, including components
(`React.JSX.Element`). Inference is fine inside a function; the signature is the
contract and must be written down.

Types that mirror the backend live in `types/` and say so in a comment.
`DeviceStatus`, `DeviceType` and the error codes have counterparts in
`backend/src/utils/constants.py` and must be changed together.

Model states as unions, not booleans. `DeviceStatus` is
`'ONLINE' | 'OFFLINE' | 'UNKNOWN'`, so adding a fourth state makes every
`switch` fail to compile until it is handled — which is exactly what you want.

---

## 5. Constants

No magic numbers: `no-magic-numbers` is an ESLint error. Everything lives in
`utils/constants.ts`, including storage keys, timings, and thresholds.

Values shared with the backend are marked. `HEARTBEAT_INTERVAL_MS` must match
`HEARTBEAT_INTERVAL_SECONDS`; `DEFAULT_PAGE_SIZE` and `MAX_PAGE_SIZE` must match
their Python counterparts.

Storage keys are namespaced (`@beepmydevice/auth_token`) so this app's keys can
never collide with a library's.

---

## 6. Styling

Import `theme` from `styles/theme.ts`. No component contains a hex value or a
raw pixel number — spacing, sizes, borders and type all come from named tokens.

The tokens are a translation of the design canvas in `frontend/docs/design/`,
which is the authority for what the UI looks like. Read it before changing a
screen; when it and the token files disagree, the canvas is right.

The system is "Modernist": one neutral ramp plus **one** accent, zero corner
radius, and two border weights that mean different things — 2pt separates
sections, 1pt separates rows. Spacing is named by value (`spacing.s12` is 12pt)
because the canvas is not on a strict 4pt grid; a t-shirt scale would have to
lie about which value it maps to.

Status is never conveyed by colour alone. `StatusBadge` pairs its colour with a
text label, so the dashboard stays readable for colour-blind users.

---

## 7. Errors

Services throw `ApiError[]`. Screens do not catch them individually — the error
context renders them.

The prefix decides the treatment:

| Prefix | Treatment |
|---|---|
| `AUTH_002`, `AUTH_003` | End the session and return to login (`AUTH_002` after one refresh) |
| `VAL_*` | Highlight the named field inline |
| everything else | Banner, auto-dismissing after `ERROR_AUTO_CLOSE_MS` |

Render every entry in the array, not just the first. A registration with a bad
email *and* a weak password must show both at once — otherwise the user fixes
one, resubmits, and discovers the second.

An async action started from a press handler goes through `useRunSafely`
(`hooks/useRunSafely.ts`): `onPress={() => runSafely(onSubmit)}`. It sends an
`ApiError[]` to the banner and logs anything else behind the generic SYS_001
banner. Never `void promise` or `.catch(() => undefined)`: in a release build
the rejection vanishes and the tap does nothing (PLAY-022). Lint enforces this
with type-aware `@typescript-eslint/no-floating-promises` (`ignoreVoid: false`)
and `no-misused-promises`. Errors nothing caught reach the global handler
(`utils/globalErrors.ts`): non-fatal ones show the same banner, fatal ones the
ErrorBoundary fallback. There is no crash-reporting SDK (FEAT-020).

---

## 8. Hooks

`useEffect` appears in hooks, not in screens. Every effect returns its cleanup:
an uncancelled heartbeat timer or an unclosed socket outlives the screen and
leaks.

Context hooks throw when used outside their provider. A clear
"useAuth must be used within an AuthProvider" beats a confusing undefined three
frames later.

---

## 9. Real-world conditions

The app runs on phones that change networks, sleep, and lose permissions. Treat
these as normal, not exceptional:

- **The socket will drop.** Reconnect with exponential backoff. Do not show the
  user an error for a routine reconnect.
- **Location permission may be denied.** The WiFi BSSID is location data on both
  platforms. `getWifiMacAddress` returns null; surface a setup prompt rather
  than failing silently — without it the app cannot work at all.
- **Notification permission may be denied.** The device still registers and
  appears on the dashboard, but cannot be alerted, and the UI must say so.
- **Push tokens rotate.** Re-register on refresh or alerts stop arriving with
  no visible symptom.
- **Battery may be null.** Desktops do not report one. Render nothing, not `0%`.

---

## 10. Testing

Test behaviour through the rendered output, not implementation details.
`@testing-library/react-native` queries by what the user sees.

Mock the axios instance, never the network. The highest-value cases are the
guard rails: that an OFFLINE or UNKNOWN device cannot be alerted, and that every
error in the array is rendered.

Target 70% coverage; `package.json` enforces it.
