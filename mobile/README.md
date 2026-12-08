# Lampada — Android app

The Figma Make design (`src/components/LampController.tsx`) packaged as a native
Android app with [Capacitor](https://capacitorjs.com/). The phone talks to the
Tuya bulb **directly over Wi-Fi** using the Tuya local protocol (3.3, 3.4 or 3.5),
so no server or Tuya cloud is needed.

## Get the APK

Every push that touches `mobile/` runs **Actions → Build Android APK**.
Open the latest run and download the `Lampada-debug-apk` artifact (a zip
containing `app-debug.apk`). Copy it to the phone and install it (allow
"install unknown apps" for your file manager or browser).

You can also start a build manually: **Actions → Build Android APK → Run workflow**.

## First run

Open **Settings** in the app and enter:

| Field      | Where to find it |
|------------|------------------|
| Device ID  | Tuya IoT Platform → your project → Devices, or `tinytuya wizard` |
| Local key  | Same place (16 characters). Changes if you re-pair the bulb in the Tuya/Smart Life app. |
| IP address | Your router's device list (a DHCP reservation keeps it from changing) |
| Protocol   | Usually 3.5 for recent bulbs; try 3.4 or 3.3 if it doesn't connect. `tinytuya scan` shows it. |

The phone must be on the same Wi-Fi network as the bulb.
The settings, including the local key, are stored only in the app's private storage on the phone.

## Using the app

- **Home**: tap the power button (with optional haptic feedback, see Settings).
- **Customize → White / Color**: drag the wheel or the sliders; the lamp follows live, no Apply button.
- **Back button**: from Customize or Settings returns home; on home, press twice within 2 seconds to exit.

## Project layout

```
mobile/
  src/LampController.tsx     UI from Figma Make (fetch calls replaced by the native bridge,
                             Settings screen turned into a setup form)
  src/lamp/commands.ts       UI action -> Tuya data points (ported from src/app/api/tuya/route.ts)
  src/lamp/tuya.ts           Bridge to the native plugin, live sender (+ simulated lamp for browser preview)
  src/lamp/colors.ts         On-screen color previews
  src/components/Dials.tsx   White temperature dial, color wheel, sliders
  native/android/java/       Native code copied into the generated Android project:
    TuyaLocalClient.java       Tuya LAN protocol 3.3/3.4/3.5 (TCP 6668, AES, session key);
                               keeps the connection open between commands for live controls
    TuyaLocalPlugin.java       Capacitor plugin "TuyaLocal" (closes the connection after 5 s idle)
    MainActivity.java          Registers the plugin
  native/android/debug.keystore  Fixed debug key so updates install over old builds
  scripts/prepare-android.mjs    Generates android/ and copies the native code into it
```

`android/` is generated, not committed.

## Develop locally

Requires Node 24+, and Android Studio for building on your PC.

```bash
cd mobile
npm install
npm run dev               # browser preview with a simulated lamp
npm run android:prepare   # build the web app and create/sync android/
npm run android:open      # open in Android Studio
```

## Data points

Power 20, mode 21, brightness 22, color temperature 23, color 24, scene 25 —
the same mapping as the web version. Change them in `src/lamp/commands.ts`
if your bulb uses different ones (for example, older bulbs use 1–5).
