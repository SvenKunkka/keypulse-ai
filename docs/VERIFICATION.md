# Verification status

## Verified locally

- TypeScript production build and strict type checking.
- Protocol encode/decode, CRC corruption, mapping, pasted-link recognition,
  automatic protocol-probed discovery, slot dispatch and device limits.
- The C99 protocol header compiles with warnings-as-errors and shares the same
  CRC vector as TypeScript.
- QMK/ZMK source structure checks and browser UI asset build.
- Simulator handshake, automatic 87-key layout retrieval, physical-key
  selection payload and slot-command loop.

## Not yet hardware-verified

- Automatic discovery against a real physical QMK/ZMK keyboard.
- LED index order and maximum LED current on a target PCB.
- A full QMK compile against a named keyboard and real Raw HID exchange.
- A full ZMK/west build against a named board/shield and real CDC ACM exchange.
- Windows/Linux permissions and signed desktop packaging.

These require the exact keyboard, MCU, board revision and firmware tree. A
simulator pass is not evidence that a physical keyboard is safe to flash.
