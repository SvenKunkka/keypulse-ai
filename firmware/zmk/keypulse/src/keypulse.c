#include <zephyr/device.h>
#include <zephyr/devicetree.h>
#include <zephyr/drivers/led_strip.h>
#include <zephyr/drivers/uart.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <keypulse_protocol.h>
#include <keypulse.h>
LOG_MODULE_REGISTER(keypulse_ai, CONFIG_ZMK_LOG_LEVEL);

#define KP_UART_NODE DT_ALIAS(keypulse_uart)
#define KP_LED_NODE DT_ALIAS(keypulse_led_strip)
/* Missing aliases must not break the build; init() reports -ENODEV instead. */
#if DT_NODE_EXISTS(KP_UART_NODE) && DT_NODE_EXISTS(KP_LED_NODE)
static const struct device *const kp_uart=DEVICE_DT_GET(KP_UART_NODE);
static const struct device *const kp_leds=DEVICE_DT_GET(KP_LED_NODE);
#else
static const struct device *const kp_uart=NULL;
static const struct device *const kp_leds=NULL;
#endif

typedef struct { bool active; uint16_t led; uint8_t effect,r,g,b,brightness,state; uint16_t period; int64_t received; uint32_t ttl; } slot_t;
static slot_t slots[CONFIG_KEYPULSE_MAX_SLOTS];
static struct led_rgb pixels[CONFIG_KEYPULSE_LED_COUNT];
static uint8_t rx[KP_REPORT_SIZE]; static uint8_t rx_len;
static int64_t last_host_packet; static bool host_timed_out;

static uint8_t phase(const slot_t *s,uint32_t now){if(s->effect==KP_EFFECT_OFF)return 0;if(s->effect==KP_EFFECT_SOLID)return 255;uint16_t p=s->period<100?100:s->period,pos=now%p;if(s->effect==KP_EFFECT_BLINK)return pos<p/2?255:0;uint16_t h=p/2;return pos<h?(uint8_t)((uint32_t)pos*255/h):(uint8_t)((uint32_t)(p-pos)*255/h);}
static uint8_t scale(uint8_t v,uint8_t b,uint8_t p){return (uint8_t)(((uint32_t)v*b*p)/(100u*255u));}
/* Non-blocking, bounded reply writer: never stalls the work queue when the
   host is not draining the CDC ACM pipe. Drops the reply if the FIFO stays
   full, which the host tolerates (CRC/framing resync). */
static void send_bytes(const uint8_t *p){uint8_t sent=0,tries=0;while(sent<KP_REPORT_SIZE&&tries++<32){int n=uart_fifo_fill(kp_uart,&p[sent],KP_REPORT_SIZE-sent);if(n<=0)break;sent+=(uint8_t)n;}if(sent<KP_REPORT_SIZE)LOG_WRN("keypulse: reply dropped (UART busy), %u/%u bytes sent",(unsigned)sent,(unsigned)KP_REPORT_SIZE);}
__weak bool keypulse_get_led_info(uint16_t led,struct keypulse_led_info*info){if(led>=CONFIG_KEYPULSE_LED_COUNT)return false;info->row=led/18;info->col=led%18;info->x=(uint8_t)((uint32_t)info->col*224/17);uint8_t rows=(CONFIG_KEYPULSE_LED_COUNT+17)/18;info->y=rows>1?(uint8_t)((uint32_t)info->row*64/(rows-1)):0;info->keycode=0;info->flags=1;return true;}
static void hello_reply(uint16_t seq){uint8_t p[32];kp_packet_begin(p,KP_CMD_HELLO_REPLY,seq);p[6]=CONFIG_KEYPULSE_MAX_SLOTS;kp_put_u16(&p[7],CONFIG_KEYPULSE_LED_COUNT);kp_put_u16(&p[9],KP_FEATURE_AUTONOMOUS_EFFECTS|KP_FEATURE_LED_INFO);kp_packet_finish(p);send_bytes(p);}
static void pong_reply(uint16_t seq){uint8_t p[32];kp_packet_begin(p,KP_CMD_PONG,seq);kp_put_u32(&p[6],k_uptime_get_32());kp_packet_finish(p);send_bytes(p);}
static void led_info_reply(uint16_t seq,uint16_t led){struct keypulse_led_info info;if(!keypulse_get_led_info(led,&info))return;uint8_t p[32];kp_packet_begin(p,KP_CMD_LED_INFO_REPLY,seq);kp_put_u16(&p[6],led);p[8]=info.row;p[9]=info.col;p[10]=info.x;p[11]=info.y;kp_put_u16(&p[12],info.keycode);p[14]=info.flags;kp_packet_finish(p);send_bytes(p);}

static void handle(const uint8_t *p){
    if(!kp_packet_valid(p,KP_REPORT_SIZE))return;
    last_host_packet=k_uptime_get();host_timed_out=false;
    uint8_t cmd=p[3],id=p[6];
    if(cmd==KP_CMD_HELLO){hello_reply(kp_u16(&p[4]));return;}
    if(cmd==KP_CMD_GET_LED_INFO){led_info_reply(kp_u16(&p[4]),kp_u16(&p[6]));return;}
    if(cmd==KP_CMD_PING){pong_reply(kp_u16(&p[4]));return;}
    if(cmd==KP_CMD_CLEAR_ALL){memset(slots,0,sizeof(slots));return;}
    if(id>=CONFIG_KEYPULSE_MAX_SLOTS)return;
    if(cmd==KP_CMD_CLEAR_SLOT){memset(&slots[id],0,sizeof(slots[id]));return;}
    if(cmd==KP_CMD_SET_SLOT){
        uint16_t led=kp_u16(&p[7]);
        if(led>=CONFIG_KEYPULSE_LED_COUNT)return; /* negotiated range, enforced here too */
        if(p[9]>KP_EFFECT_BREATHE)return;         /* unknown effects are rejected */
        /* One physical LED belongs to exactly one slot: drop any other slot
           that already claims this LED so the rendered colour is defined. */
        for(uint8_t i=0;i<CONFIG_KEYPULSE_MAX_SLOTS;i++) if(i!=id&&slots[i].active&&slots[i].led==led) memset(&slots[i],0,sizeof(slots[i]));
        slot_t*s=&slots[id];s->active=true;s->led=led;s->effect=p[9];s->r=p[10];s->g=p[11];s->b=p[12];s->brightness=p[13]>100?100:p[13];s->period=kp_u16(&p[14]);s->state=p[16];s->ttl=kp_u32(&p[17]);s->received=k_uptime_get();}}

static void poll_work_fn(struct k_work *work); K_WORK_DELAYABLE_DEFINE(poll_work,poll_work_fn);
static void poll_work_fn(struct k_work *work){
    /* Bounded per-cycle read budget keeps the render work item from being
       starved on the shared system work queue. */
    uint8_t b;uint8_t budget=64;
    while(budget--&&uart_poll_in(kp_uart,&b)==0){
        rx[rx_len++]=b;
        /* Sliding window: keep only a buffer that starts with the KP magic
           prefix so a stale byte can never swallow the next frame header. */
        while(rx_len>0){if(rx[0]==0x4b&&(rx_len==1||rx[1]==0x50))break;memmove(rx,rx+1,--rx_len);}
        if(rx_len==KP_REPORT_SIZE){handle(rx);rx_len=0;}
    }
    k_work_schedule(&poll_work,K_MSEC(5));
}
static void render_work_fn(struct k_work *work); K_WORK_DELAYABLE_DEFINE(render_work,render_work_fn);
static void render_work_fn(struct k_work *work){
    /* Host liveness watchdog (QMK parity): no valid packet for
       CONFIG_KEYPULSE_HOST_TIMEOUT_MS clears every slot. The host's PING
       heartbeat keeps this from firing on a healthy link. */
    if(!host_timed_out&&(k_uptime_get()-last_host_packet)>CONFIG_KEYPULSE_HOST_TIMEOUT_MS){memset(slots,0,sizeof(slots));host_timed_out=true;}
    memset(pixels,0,sizeof(pixels));uint32_t now=k_uptime_get_32();for(uint8_t i=0;i<CONFIG_KEYPULSE_MAX_SLOTS;i++){slot_t*s=&slots[i];if(!s->active)continue;if(s->ttl&&(k_uptime_get()-s->received)>s->ttl){s->active=false;continue;}if(s->led>=CONFIG_KEYPULSE_LED_COUNT)continue;uint8_t p=phase(s,now);pixels[s->led].r=scale(s->r,s->brightness,p);pixels[s->led].g=scale(s->g,s->brightness,p);pixels[s->led].b=scale(s->b,s->brightness,p);}led_strip_update_rgb(kp_leds,pixels,CONFIG_KEYPULSE_LED_COUNT);k_work_schedule(&render_work,K_MSEC(CONFIG_KEYPULSE_RENDER_INTERVAL_MS));}
static int keypulse_init(void){if(!kp_uart||!kp_leds){LOG_ERR("keypulse: board aliases keypulse-uart/keypulse-led-strip are missing");return -ENODEV;}if(!device_is_ready(kp_uart)||!device_is_ready(kp_leds))return -ENODEV;memset(slots,0,sizeof(slots));last_host_packet=k_uptime_get();host_timed_out=false;k_work_schedule(&poll_work,K_MSEC(100));k_work_schedule(&render_work,K_MSEC(100));return 0;}
SYS_INIT(keypulse_init,APPLICATION,CONFIG_APPLICATION_INIT_PRIORITY+5);
