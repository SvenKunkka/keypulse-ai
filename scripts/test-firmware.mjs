import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
const root=path.resolve('.');
const qmk=path.join(root,'firmware/qmk/keypulse/keypulse_protocol.h');
const zmk=path.join(root,'firmware/zmk/keypulse/include/keypulse_protocol.h');
if(fs.readFileSync(qmk,'utf8')!==fs.readFileSync(zmk,'utf8')) throw new Error('QMK/ZMK protocol headers differ');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'keypulse-fw-'));
const bin=path.join(dir,'protocol_test');
execFileSync('cc',['-std=c99','-Wall','-Wextra','-Werror','-I',path.dirname(qmk),path.join(root,'firmware/test/protocol_test.c'),'-o',bin],{stdio:'inherit'});
execFileSync(bin,[],{stdio:'inherit'});
fs.rmSync(dir,{recursive:true,force:true});
for(const [file,needles] of [
  ['firmware/qmk/keypulse/keypulse.c',['keypulse_receive','keypulse_render','rgb_matrix_set_color','KP_CMD_GET_LED_INFO','g_led_config.matrix_co']],
  ['firmware/zmk/keypulse/src/keypulse.c',['uart_poll_in','led_strip_update_rgb','KP_CMD_SET_SLOT','keypulse_get_led_info']],
]){const text=fs.readFileSync(path.join(root,file),'utf8');for(const n of needles)if(!text.includes(n))throw new Error(`${file} missing ${n}`)}
console.log('Firmware structure checks passed');
