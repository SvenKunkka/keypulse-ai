#include <assert.h>
#include <stdio.h>
#include "keypulse_protocol.h"
int main(void){
  uint8_t vector[]={0x4b,0x50,2,0x12,1,0};
  assert(kp_crc8(vector,sizeof(vector))==0xf5);
  uint8_t p[32];kp_packet_begin(p,KP_CMD_SET_SLOT,42);p[6]=3;kp_put_u16(&p[7],87);p[9]=KP_EFFECT_BREATHE;p[10]=1;p[11]=2;p[12]=255;p[13]=73;kp_put_u16(&p[14],1400);kp_put_u32(&p[17],120000);kp_packet_finish(p);
  assert(kp_packet_valid(p,32));assert(kp_u16(&p[7])==87);assert(kp_u32(&p[17])==120000);
  p[10]^=0xff;assert(!kp_packet_valid(p,32));
  kp_packet_begin(p,KP_CMD_LED_INFO_REPLY,7);kp_put_u16(&p[6],42);p[8]=3;p[9]=5;p[10]=120;p[11]=32;kp_put_u16(&p[12],0x04);kp_packet_finish(p);
  assert(kp_packet_valid(p,32));assert(kp_u16(&p[6])==42);assert(kp_u16(&p[12])==0x04);
  puts("KeyPulse firmware protocol tests passed");return 0;
}
