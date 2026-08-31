#pragma once
#include <stdint.h>

void keypulse_init(void);
void keypulse_task(void);
void keypulse_receive(uint8_t *data, uint8_t length);
void keypulse_render(uint8_t led_min, uint8_t led_max);
