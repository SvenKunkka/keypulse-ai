# KeyPulse AI

A clean-room QMK/ZMK keyboard plugin and local desktop bridge for showing
multiple AI coding conversations on independent per-key RGB LEDs.

Unlike frame-streaming designs, KeyPulse sends one compact slot command when a
conversation changes. The keyboard firmware owns solid/blink/breathe timing,
so animations continue smoothly without continuous USB traffic.

## Components

- `firmware/qmk/keypulse` — QMK Raw HID + RGB Matrix plugin.
- `firmware/zmk/keypulse` — ZMK module using dedicated USB CDC ACM + Zephyr LED strip.
- `src/` — cross-platform Node.js bridge, local authenticated event API and browser control panel.
- `docs/PROTOCOL.md` — independent fixed-size wire protocol.
- `docs/INTEGRATIONS.md` — hook/CLI contract for Codex, Claude Code and IDEs.

## Run the simulator

```sh
npm install
npm run check
npm run dev
```

Open `http://127.0.0.1:47125`. The normal runtime automatically scans the QMK
Raw HID usage page/interface and USB CDC ports, performs a KeyPulse handshake,
and connects only after the firmware identity is verified. No VID, PID, HID
path or serial path is entered by the user.

To add a binding, choose an AI application, select an observed conversation or
paste its conversation URL, then click a key in the layout returned by the
keyboard firmware. The real key flashes briefly to confirm the physical LED.

## Connect an AI tool

POST to `http://127.0.0.1:47125/v1/events` with the displayed bearer token:

```json
{
  "eventId": "codex-42-7",
  "providerId": "codex",
  "sessionId": "task-42",
  "state": "waiting-approval",
  "softwareId": "codex",
  "conversationUrl": "https://chatgpt.com/codex/tasks/task-42",
  "timestamp": 1788163200000
}
```

States: `idle`, `thinking`, `tool-running`, `waiting-approval`, `waiting-user`,
`done`, `error`, `offline`.

## Physical keyboard configuration

Follow [QMK integration](firmware/qmk/README.md) or [ZMK integration](firmware/zmk/README.md).
The host discovers the resulting interface automatically. The firmware also
reports LED positions, matrix coordinates and keycodes so the UI can show keys
instead of exposing internal LED indexes.

Do not flash a keyboard until its exact MCU, bootloader, LED driver, RGB index
map and recovery procedure are confirmed. See [verification boundaries](docs/VERIFICATION.md).
