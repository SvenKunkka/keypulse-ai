#include "keypulse.h"
#include "keypulse_protocol.h"
#include "quantum.h"
#include "raw_hid.h"
#include "rgb_matrix.h"

#ifndef KEYPULSE_MAX_SLOTS
#define KEYPULSE_MAX_SLOTS 12
#endif
#ifndef KEYPULSE_HOST_TIMEOUT_MS
#define KEYPULSE_HOST_TIMEOUT_MS 150000
#endif
/* When 1, every frame starts by clearing every LED in the rendered range and
   only KeyPulse slots are lit: the keyboard's own RGB animation (rainbow etc.)
   cannot produce a mixed, confusing picture on the unbound keys. Default 0
   keeps the original behaviour (unbound LEDs follow the board's RGB mode). */
#ifndef KEYPULSE_EXCLUSIVE_RENDER
#define KEYPULSE_EXCLUSIVE_RENDER 0
#endif

typedef struct {
    bool active;
    uint16_t led;
    uint8_t effect,r,g,b,brightness,state;
    uint16_t period_ms;
    uint32_t received_at,ttl_ms;
} kp_slot_t;

static kp_slot_t slots[KEYPULSE_MAX_SLOTS];
static uint32_t last_host_packet;

static uint8_t scale(uint8_t value,uint8_t brightness,uint8_t phase) {
    return (uint8_t)(((uint32_t)value*brightness*phase)/(100u*255u));
}

static uint8_t phase_for(const kp_slot_t *slot,uint32_t now) {
    if(slot->effect==KP_EFFECT_OFF) return 0;
    if(slot->effect==KP_EFFECT_SOLID) return 255;
    uint16_t period=slot->period_ms<100?100:slot->period_ms;
    uint16_t pos=(uint16_t)(now%period);
    if(slot->effect==KP_EFFECT_BLINK) return pos<(period/2)?255:0;
    uint16_t half=period/2;
    return pos<half?(uint8_t)((uint32_t)pos*255u/half):(uint8_t)((uint32_t)(period-pos)*255u/half);
}

static void reply_pong(uint16_t seq) {
    uint8_t out[KP_REPORT_SIZE]; kp_packet_begin(out,KP_CMD_PONG,seq);
    kp_put_u32(&out[6],timer_read32()); kp_packet_finish(out); raw_hid_send(out,32);
}

static void reply_hello(uint16_t seq) {
    uint8_t out[KP_REPORT_SIZE]; kp_packet_begin(out,KP_CMD_HELLO_REPLY,seq);
    out[6]=KEYPULSE_MAX_SLOTS; kp_put_u16(&out[7],RGB_MATRIX_LED_COUNT); kp_put_u16(&out[9],KP_FEATURE_AUTONOMOUS_EFFECTS|KP_FEATURE_LED_INFO); kp_packet_finish(out); raw_hid_send(out,32);
}

static void reply_led_info(uint16_t seq,uint16_t led) {
    if(led>=RGB_MATRIX_LED_COUNT) return;
    uint8_t row=255,col=255;
    for(uint8_t r=0;r<MATRIX_ROWS;r++) for(uint8_t c=0;c<MATRIX_COLS;c++) if(g_led_config.matrix_co[r][c]==led) { row=r; col=c; goto found; }
found:
    uint16_t keycode=0;
    if(row!=255 && col!=255) keycode=keymap_key_to_keycode(0,MAKE_KEYPOS(row,col));
    uint8_t out[KP_REPORT_SIZE]; kp_packet_begin(out,KP_CMD_LED_INFO_REPLY,seq);
    kp_put_u16(&out[6],led); out[8]=row; out[9]=col; out[10]=g_led_config.point[led].x; out[11]=g_led_config.point[led].y;
    kp_put_u16(&out[12],keycode); out[14]=g_led_config.flags[led]; kp_packet_finish(out); raw_hid_send(out,32);
}

void keypulse_receive(uint8_t *data,uint8_t length) {
    /* Tolerate padded Raw HID reports (length > 32): the KeyPulse frame and
       its CRC always occupy the first 32 bytes of the report. */
    if(length<KP_REPORT_SIZE || !kp_packet_valid(data,KP_REPORT_SIZE)) return;
    last_host_packet=timer_read32();
    uint8_t command=data[3],slot_id=data[6];
    if(command==KP_CMD_HELLO) { reply_hello(kp_u16(&data[4])); return; }
    if(command==KP_CMD_GET_LED_INFO) { reply_led_info(kp_u16(&data[4]),kp_u16(&data[6])); return; }
    if(command==KP_CMD_PING) { reply_pong(kp_u16(&data[4])); return; }
    if(command==KP_CMD_CLEAR_ALL) { memset(slots,0,sizeof(slots)); return; }
    if(slot_id>=KEYPULSE_MAX_SLOTS) return;
    if(command==KP_CMD_CLEAR_SLOT) { memset(&slots[slot_id],0,sizeof(slots[slot_id])); return; }
    if(command==KP_CMD_SET_SLOT) {
        uint16_t led=kp_u16(&data[7]);
        if(led>=RGB_MATRIX_LED_COUNT) return;   /* negotiated range, enforced here too */
        if(data[9]>KP_EFFECT_BREATHE) return;   /* unknown effects are rejected */
        /* One physical LED belongs to exactly one slot: drop any other slot
           that already claims this LED so the rendered colour is defined. */
        for(uint8_t i=0;i<KEYPULSE_MAX_SLOTS;i++) if(i!=slot_id && slots[i].active && slots[i].led==led) memset(&slots[i],0,sizeof(slots[i]));
        kp_slot_t *s=&slots[slot_id];
        s->active=true; s->led=led; s->effect=data[9]; s->r=data[10]; s->g=data[11]; s->b=data[12];
        s->brightness=data[13]>100?100:data[13]; s->period_ms=kp_u16(&data[14]); s->state=data[16]; s->ttl_ms=kp_u32(&data[17]); s->received_at=timer_read32();
    }
}

void keypulse_init(void) { memset(slots,0,sizeof(slots)); last_host_packet=timer_read32(); }

void keypulse_task(void) {
    uint32_t now=timer_read32();
    /* Host liveness watchdog: cleared only by a missing host heartbeat. */
    if(timer_elapsed32(last_host_packet)>KEYPULSE_HOST_TIMEOUT_MS) memset(slots,0,sizeof(slots));
    for(uint8_t i=0;i<KEYPULSE_MAX_SLOTS;i++) if(slots[i].active && slots[i].ttl_ms && now-slots[i].received_at>slots[i].ttl_ms) slots[i].active=false;
}

void keypulse_render(uint8_t led_min,uint8_t led_max) {
    uint32_t now=timer_read32();
#if KEYPULSE_EXCLUSIVE_RENDER
    for(uint8_t i=led_min;i<led_max;i++) rgb_matrix_set_color(i,0,0,0);
#endif
    for(uint8_t i=0;i<KEYPULSE_MAX_SLOTS;i++) {
        kp_slot_t *s=&slots[i]; if(!s->active || s->led<led_min || s->led>=led_max || s->led>=RGB_MATRIX_LED_COUNT) continue;
        uint8_t phase=phase_for(s,now);
        rgb_matrix_set_color((uint8_t)s->led,scale(s->r,s->brightness,phase),scale(s->g,s->brightness,phase),scale(s->b,s->brightness,phase));
    }
}
