#pragma once
#include <stdbool.h>
#include <stdint.h>
#include <string.h>

#define KP_REPORT_SIZE 32u
#define KP_VERSION 2u
#define KP_CMD_HELLO 0x01u
#define KP_CMD_HELLO_REPLY 0x02u
#define KP_CMD_SET_SLOT 0x10u
#define KP_CMD_CLEAR_SLOT 0x11u
#define KP_CMD_CLEAR_ALL 0x12u
#define KP_CMD_PING 0x20u
#define KP_CMD_PONG 0x21u
#define KP_CMD_GET_LED_INFO 0x30u
#define KP_CMD_LED_INFO_REPLY 0x31u
#define KP_FEATURE_AUTONOMOUS_EFFECTS 0x0001u
#define KP_FEATURE_LED_INFO 0x0002u
#define KP_EFFECT_OFF 0u
#define KP_EFFECT_SOLID 1u
#define KP_EFFECT_BLINK 2u
#define KP_EFFECT_BREATHE 3u

static inline uint16_t kp_u16(const uint8_t *p) { return (uint16_t)(p[0] | ((uint16_t)p[1] << 8)); }
static inline uint32_t kp_u32(const uint8_t *p) { return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24); }
static inline void kp_put_u16(uint8_t *p, uint16_t v) { p[0]=(uint8_t)v; p[1]=(uint8_t)(v>>8); }
static inline void kp_put_u32(uint8_t *p, uint32_t v) { p[0]=(uint8_t)v; p[1]=(uint8_t)(v>>8); p[2]=(uint8_t)(v>>16); p[3]=(uint8_t)(v>>24); }

static inline uint8_t kp_crc8(const uint8_t *data, uint8_t len) {
    uint8_t crc=0;
    for(uint8_t i=0;i<len;i++) { crc^=data[i]; for(uint8_t b=0;b<8;b++) crc=(crc&0x80u)?(uint8_t)((crc<<1)^0x07u):(uint8_t)(crc<<1); }
    return crc;
}

static inline bool kp_packet_valid(const uint8_t *p, uint8_t len) {
    /* Accept padded reports (len >= 32); the KeyPulse frame and its CRC-8
       always occupy the first 32 bytes. */
    return len>=KP_REPORT_SIZE && p[0]==0x4bu && p[1]==0x50u && p[2]==KP_VERSION && kp_crc8(p,31)==p[31];
}

static inline void kp_packet_begin(uint8_t *p, uint8_t command, uint16_t seq) {
    memset(p,0,KP_REPORT_SIZE); p[0]=0x4b; p[1]=0x50; p[2]=KP_VERSION; p[3]=command; kp_put_u16(&p[4],seq);
}

static inline void kp_packet_finish(uint8_t *p) { p[31]=kp_crc8(p,31); }
