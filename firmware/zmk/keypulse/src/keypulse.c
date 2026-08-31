#include <zephyr/device.h>
#include <zephyr/drivers/led_strip.h>
#include <zephyr/drivers/uart.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <keypulse_protocol.h>
#include <keypulse.h>
LOG_MODULE_REGISTER(keypulse_ai, CONFIG_ZMK_LOG_LEVEL);

#define KP_UART_NODE DT_ALIAS(keypulse_uart)
#define KP_LED_NODE DT_ALIAS(keypulse_led_strip)
static const struct device *const kp_uart=DEVICE_DT_GET(KP_UART_NODE);
static const struct device *const kp_leds=DEVICE_DT_GET(KP_LED_NODE);

typedef struct { bool active; uint16_t led; uint8_t effect,r,g,b,brightness,state; uint16_t period; int64_t received; uint32_t ttl; } slot_t;
static slot_t slots[CONFIG_KEYPULSE_MAX_SLOTS];
static struct led_rgb pixels[CONFIG_KEYPULSE_LED_COUNT];
static uint8_t rx[KP_REPORT_SIZE]; static uint8_t rx_len;

static uint8_t phase(const slot_t *s,uint32_t now){if(s->effect==KP_EFFECT_OFF)return 0;if(s->effect==KP_EFFECT_SOLID)return 255;uint16_t p=s->period<100?100:s->period,pos=now%p;if(s->effect==KP_EFFECT_BLINK)return pos<p/2?255:0;uint16_t h=p/2;return pos<h?(uint8_t)((uint32_t)pos*255/h):(uint8_t)((uint32_t)(p-pos)*255/h);}
static uint8_t scale(uint8_t v,uint8_t b,uint8_t p){return (uint8_t)(((uint32_t)v*b*p)/(100u*255u));}
static void send_bytes(const uint8_t *p){for(uint8_t i=0;i<KP_REPORT_SIZE;i++)uart_poll_out(kp_uart,p[i]);}
__weak bool keypulse_get_led_info(uint16_t led,struct keypulse_led_info*info){if(led>=CONFIG_KEYPULSE_LED_COUNT)return false;info->row=led/18;info->col=led%18;info->x=(uint8_t)((uint32_t)info->col*224/17);uint8_t rows=(CONFIG_KEYPULSE_LED_COUNT+17)/18;info->y=rows>1?(uint8_t)((uint32_t)info->row*64/(rows-1)):0;info->keycode=0;info->flags=1;return true;}
static void hello_reply(uint16_t seq){uint8_t p[32];kp_packet_begin(p,KP_CMD_HELLO_REPLY,seq);p[6]=CONFIG_KEYPULSE_MAX_SLOTS;kp_put_u16(&p[7],CONFIG_KEYPULSE_LED_COUNT);kp_put_u16(&p[9],KP_FEATURE_AUTONOMOUS_EFFECTS|KP_FEATURE_LED_INFO);kp_packet_finish(p);send_bytes(p);}
static void led_info_reply(uint16_t seq,uint16_t led){struct keypulse_led_info info;if(!keypulse_get_led_info(led,&info))return;uint8_t p[32];kp_packet_begin(p,KP_CMD_LED_INFO_REPLY,seq);kp_put_u16(&p[6],led);p[8]=info.row;p[9]=info.col;p[10]=info.x;p[11]=info.y;kp_put_u16(&p[12],info.keycode);p[14]=info.flags;kp_packet_finish(p);send_bytes(p);}

static void handle(const uint8_t *p){if(!kp_packet_valid(p,32))return;uint8_t cmd=p[3],id=p[6];if(cmd==KP_CMD_HELLO){hello_reply(kp_u16(&p[4]));return;}if(cmd==KP_CMD_GET_LED_INFO){led_info_reply(kp_u16(&p[4]),kp_u16(&p[6]));return;}if(cmd==KP_CMD_CLEAR_ALL){memset(slots,0,sizeof(slots));return;}if(id>=CONFIG_KEYPULSE_MAX_SLOTS)return;if(cmd==KP_CMD_CLEAR_SLOT){memset(&slots[id],0,sizeof(slots[id]));return;}if(cmd==KP_CMD_SET_SLOT){slot_t*s=&slots[id];s->active=true;s->led=kp_u16(&p[7]);s->effect=p[9];s->r=p[10];s->g=p[11];s->b=p[12];s->brightness=p[13]>100?100:p[13];s->period=kp_u16(&p[14]);s->state=p[16];s->ttl=kp_u32(&p[17]);s->received=k_uptime_get();}}

static void poll_work_fn(struct k_work *work); K_WORK_DELAYABLE_DEFINE(poll_work,poll_work_fn);
static void poll_work_fn(struct k_work *work){uint8_t b;while(uart_poll_in(kp_uart,&b)==0){if(rx_len==0&&b!=0x4b)continue;if(rx_len==1&&b!=0x50){rx_len=0;continue;}rx[rx_len++]=b;if(rx_len==32){handle(rx);rx_len=0;}}k_work_schedule(&poll_work,K_MSEC(5));}
static void render_work_fn(struct k_work *work); K_WORK_DELAYABLE_DEFINE(render_work,render_work_fn);
static void render_work_fn(struct k_work *work){memset(pixels,0,sizeof(pixels));uint32_t now=k_uptime_get_32();for(uint8_t i=0;i<CONFIG_KEYPULSE_MAX_SLOTS;i++){slot_t*s=&slots[i];if(!s->active)continue;if(s->ttl&&(k_uptime_get()-s->received)>s->ttl){s->active=false;continue;}if(s->led>=CONFIG_KEYPULSE_LED_COUNT)continue;uint8_t p=phase(s,now);pixels[s->led].r=scale(s->r,s->brightness,p);pixels[s->led].g=scale(s->g,s->brightness,p);pixels[s->led].b=scale(s->b,s->brightness,p);}led_strip_update_rgb(kp_leds,pixels,CONFIG_KEYPULSE_LED_COUNT);k_work_schedule(&render_work,K_MSEC(CONFIG_KEYPULSE_RENDER_INTERVAL_MS));}
static int keypulse_init(void){if(!device_is_ready(kp_uart)||!device_is_ready(kp_leds))return -ENODEV;memset(slots,0,sizeof(slots));k_work_schedule(&poll_work,K_MSEC(100));k_work_schedule(&render_work,K_MSEC(100));return 0;}
SYS_INIT(keypulse_init,APPLICATION,CONFIG_APPLICATION_INIT_PRIORITY+5);
