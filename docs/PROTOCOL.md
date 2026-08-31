# KeyPulse wire protocol v2

Every command is one 32-byte frame on either QMK Raw HID or ZMK CDC ACM.
Bytes 0–1 are `KP`, byte 2 is version 2, byte 3 the command, bytes 4–5 a
little-endian sequence, and byte 31 CRC-8/ATM over bytes 0–30.

`SET_SLOT` stores one autonomous conversation indicator in firmware:

| Offset | Value |
|---:|---|
| 6 | slot id |
| 7–8 | RGB LED index, LE |
| 9 | effect: 0 off, 1 solid, 2 blink, 3 breathe |
| 10–12 | R, G, B |
| 13 | brightness 0–100 |
| 14–15 | full animation period ms, LE |
| 16 | canonical state id |
| 17–20 | TTL ms, LE; zero disables expiry |

The host sends `HELLO`; firmware replies with `HELLO_REPLY` containing maximum
slots, LED count and feature bits. Values outside those negotiated limits are
rejected by the host before writing.

Feature bit `0x0002` advertises physical key discovery. The host requests each
LED with `GET_LED_INFO (0x30)` and firmware replies with
`LED_INFO_REPLY (0x31)`:

Host liveness uses `PING (0x20)` / `PONG (0x21)`; the host sends a PING every
30 s and the firmware echoes a PONG carrying its uptime (bytes 6-9, LE). The
PING stream is what keeps the firmware's inactivity watchdog (QMK
`KEYPULSE_HOST_TIMEOUT_MS`, ZMK `CONFIG_KEYPULSE_HOST_TIMEOUT_MS`, default
150 s) from clearing slots on an otherwise healthy but quiet link.

| Offset | Value |
|---:|---|
| 6–7 | RGB LED index, LE |
| 8–9 | matrix row and column |
| 10–11 | normalized physical x and y |
| 12–13 | base-layer keycode, LE |
| 14 | firmware LED flags |

USB discovery never trusts descriptors alone. Candidate QMK Raw HID
`0xFF60/0x61` or USB CDC endpoints must decode a version-matched `HELLO_REPLY` with valid magic,
sequence and CRC before the application marks the keyboard connected.
