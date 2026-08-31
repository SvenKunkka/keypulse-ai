#pragma once
#include <stdbool.h>
#include <stdint.h>

struct keypulse_led_info {
    uint8_t row;
    uint8_t col;
    uint8_t x;
    uint8_t y;
    uint16_t keycode;
    uint8_t flags;
};

/* A board/shield may override this weak function with its exact LED-to-key map. */
bool keypulse_get_led_info(uint16_t led, struct keypulse_led_info *info);
