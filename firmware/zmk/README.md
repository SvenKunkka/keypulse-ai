# KeyPulse AI ZMK module

This implementation deliberately uses a dedicated USB CDC ACM UART, avoiding
collisions with ZMK keyboard HID reports. It drives a Zephyr LED strip directly.

The board overlay must expose:

```dts
/ {
  aliases {
    keypulse-uart = &cdc_acm_uart0;
    keypulse-led-strip = &led_strip;
  };
};
```

Enable:

```conf
CONFIG_KEYPULSE_AI=y
CONFIG_KEYPULSE_MAX_SLOTS=12
CONFIG_KEYPULSE_LED_COUNT=60
CONFIG_USB_DEVICE_STACK=y
CONFIG_SERIAL=y
CONFIG_UART_LINE_CTRL=y
```

Do not run another animation engine against the same LED strip. The exact CDC
node and LED strip label depend on the target board/shield and must be verified
in that keyboard's devicetree.

The host enumerates USB CDC devices and keeps only one that completes the
KeyPulse handshake, so no serial path or VID/PID is entered. The module exposes
a weak `keypulse_get_led_info()` hook. Its fallback draws LEDs in an 18-column
grid; a production shield should override the hook with the exact LED-to-key
row, column, position and keycode table. Clicking a key in the UI flashes its
actual LED, providing a final physical confirmation.
