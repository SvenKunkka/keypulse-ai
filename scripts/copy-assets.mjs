import * as fs from 'node:fs';
import * as path from 'node:path';
const src=path.resolve('src/ui');
const dst=path.resolve('dist/ui');
fs.mkdirSync(dst,{recursive:true});
for(const name of ['index.html','app.js','styles.css']) fs.copyFileSync(path.join(src,name),path.join(dst,name));
console.log('UI assets copied to dist/ui');
