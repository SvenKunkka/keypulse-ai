# KeyPulse AI QMK plugin

Requirements: `RAW_ENABLE = yes` and `RGB_MATRIX_ENABLE = yes`.

QMK Raw HID already uses its vendor-defined usage page (`0xFF60`) and 32-byte
reports. The desktop host scans those interfaces and accepts this keyboard only
after a valid KeyPulse `HELLO_REPLY`; the user never enters the keyboard VID or
PID.

Copy `keypulse/` into the keyboard folder, then add:

```make
SRC += keypulse/keypulse.c
```

Wire the four hooks in the keyboard/keymap code:

```c
#include "keypulse/keypulse.h"

void keyboard_post_init_user(void) { keypulse_init(); }
void housekeeping_task_user(void) { keypulse_task(); }
void raw_hid_receive(uint8_t *data, uint8_t length) { keypulse_receive(data, length); }
bool rgb_matrix_indicators_advanced_user(uint8_t led_min, uint8_t led_max) {
    keypulse_render(led_min, led_max);
    return false;
}
```

`KEYPULSE_MAX_SLOTS` defaults to 12. Each slot uses about 20 bytes of RAM.
The plugin reports `g_led_config` coordinates, matrix row/column and the base
layer keycode for every RGB LED. The control panel uses that information to
draw a clickable physical layout and sends a temporary locator blink after a
key is selected.

Optional compile-time options:

```make
CFLAGS += -DKEYPULSE_EXCLUSIVE_RENDER=1   # KeyPulse owns every LED: unbound keys are off
CFLAGS += -DKEYPULSE_HOST_TIMEOUT_MS=150000
```

- `KEYPULSE_EXCLUSIVE_RENDER=1` clears every LED in the rendered range before
  applying slots, so the keyboard's own RGB animation (rainbow etc.) cannot
  produce a mixed picture on unbound keys. Default `0` leaves unbound LEDs
  following the board's RGB mode.
- A `SET_SLOT` for an LED that another slot already claims drops the older
  slot first; one physical LED always renders exactly one conversation.

Keep the QMK default `RAW_HID_BUFFER_SIZE = 32`: the desktop host writes
32-byte payloads, and the firmware validates the first 32 bytes of every
report. Keyboards compiled with `RAW_HID_BUFFER_SIZE > 32` also work — the
host strips the leading report-id byte and decodes the first 32 payload bytes
of any report length. The firmware also answers `PING` with `PONG` so the host
heartbeat keeps the 150 s inactivity watchdog from clearing live indicators.
