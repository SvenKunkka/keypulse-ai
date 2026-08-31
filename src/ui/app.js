const stateNames=['idle','thinking','tool-running','waiting-approval','waiting-user','done','error','offline'];
const stateLabels={idle:'空闲',thinking:'思考中','tool-running':'运行工具','waiting-approval':'等待批准','waiting-user':'等待用户',done:'完成',error:'错误',offline:'离线'};
let config,token,device,software=[],conversations=[],events=[];
let selectedConversation=null,selectedKey=null;
const $=selector=>document.querySelector(selector);
const esc=value=>String(value??'').replace(/[&<>'"]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[char]));
const hex=color=>`#${[color.r,color.g,color.b].map(value=>Math.max(0,Math.min(255,value)).toString(16).padStart(2,'0')).join('')}`;
const rgb=value=>{const clean=value.slice(1);return{r:parseInt(clean.slice(0,2),16),g:parseInt(clean.slice(2,4),16),b:parseInt(clean.slice(4,6),16)}};

async function boot(){
  const data=await api('/api/bootstrap');
  ({config,token,device,software,conversations,events}=data);
  renderAll();
  setInterval(poll,1000);
}

async function poll(){
  try{
    const status=await api('/api/status');
    device=status.device;events=status.events;
    renderDevice();renderMappings();renderEvents();
    if($('#binding-dialog').open)renderKeyboard();
    const catalog=await api('/api/conversations');
    conversations=catalog.conversations;
    if($('#binding-dialog').open)renderConversationOptions();
  }catch{/* keep last visible state */}
}

function renderAll(){
  $('#endpoint').textContent=`http://127.0.0.1:${config.port}/v1/events`;
  $('#token').textContent=token;
  $('#writes').checked=Boolean(config.writesEnabled);
  renderDevice();renderMappings();renderStyles();renderEvents();
}

function renderDevice(){
  const connected=device?.connected;
  const identity=device?.device;
  const writesOn=Boolean(config.writesEnabled);
  $('#device').textContent=connected?`已连接 · ${identity?.name||device.transport}`:(writesOn?'正在自动扫描键盘':'写入已禁用（只读模式）');
  $('#device').classList.toggle('offline',!connected);
  $('#scan-state').textContent=connected?'协议验证通过':(writesOn?'扫描中':'已停用');
  $('#scan-state').classList.toggle('connected',connected);
  $('#gate-note').textContent=writesOn?'写入已开启：正在探测并控制键盘灯。':'默认关闭：开启前不会向任何键盘写入数据（ZMK 串口探测也默认关闭）。';
  $('#test').disabled=!(writesOn&&connected);
  $('#device-detail').innerHTML=connected
    ?`<b>${esc(identity?.name||'KeyPulse Keyboard')}</b><span>${identity?.kind==='hid'?'QMK Raw HID':identity?.kind==='serial'?'ZMK CDC':'模拟器'} · ${device.ledCount} 颗灯 · 已读取 ${device.keys?.length||0} 个键位</span>`
    :`<b>${writesOn?'正在扫描兼容键盘…':'写入已禁用'}</b><span>${esc(device?.lastError||(writesOn?'插入刷有 KeyPulse 固件的键盘后会自动连接，无需输入 VID/PID。':'开启“启用写入”后才会探测并连接键盘。'))}</span>`;
}

function renderMappings(){
  const root=$('#mappings');
  if(!config.mappings.length){root.innerHTML='<div class="empty-state"><b>还没有对话绑定</b><span>点击“添加对话绑定”，选择软件、对话和实体按键。</span></div>';return;}
  root.innerHTML=config.mappings.map(mapping=>{
    const key=device?.keys?.find(item=>item.ledIndex===mapping.ledIndex);
    const app=software.find(item=>item.id===(mapping.softwareId||mapping.provider));
    const event=events.find(item=>item.providerId===mapping.provider&&item.sessionId===mapping.session);
    return `<article class="binding-card" data-id="${esc(mapping.id)}"><div class="binding-main"><span class="software-mark">${esc(app?.name||mapping.provider)}</span><div><b>${esc(mapping.label)}</b><small>${event?`当前：${stateLabels[event.state]||event.state}`:'等待该软件发送状态'}</small></div></div><div class="arrow">→</div><div class="bound-key"><span class="keycap">${esc(key?.label||`灯 ${mapping.ledIndex+1}`)}</span><div><b>${esc(key?.label||`灯 ${mapping.ledIndex+1}`)}</b><small>第 ${mapping.ledIndex+1} 颗 RGB 灯</small></div></div><button class="remove" aria-label="删除">×</button></article>`;
  }).join('');
  root.querySelectorAll('.binding-card').forEach(card=>card.querySelector('.remove').onclick=()=>{config.mappings=config.mappings.filter(item=>item.id!==card.dataset.id);renderMappings()});
}

function renderStyles(){
  const root=$('#styles');
  root.innerHTML=`<div class="style head"><span>状态</span><span>颜色</span><span>效果</span><span>亮度</span><span>周期 ms</span></div>`+stateNames.map(name=>{const style=config.styles[name];return`<div class="style" data-state="${name}"><b>${stateLabels[name]}</b><input data-k="color" type="color" value="${hex(style.color)}"><select data-k="effect"><option value="0" ${style.effect===0?'selected':''}>关闭</option><option value="1" ${style.effect===1?'selected':''}>常亮</option><option value="2" ${style.effect===2?'selected':''}>闪烁</option><option value="3" ${style.effect===3?'selected':''}>呼吸</option></select><input data-k="brightness" type="number" min="0" max="100" value="${style.brightness}"><input data-k="periodMs" type="number" min="100" max="60000" value="${style.periodMs}"></div>`}).join('');
  root.querySelectorAll('.style[data-state]').forEach(row=>{const style=config.styles[row.dataset.state];row.querySelectorAll('[data-k]').forEach(input=>input.onchange=()=>{style[input.dataset.k]=input.dataset.k==='color'?rgb(input.value):Number(input.value)})});
}

function renderEvents(){
  $('#events').textContent=events.length?events.slice(0,12).map(event=>`${new Date(event.timestamp).toLocaleTimeString()}  ${event.title||event.sessionId}  ${stateLabels[event.state]||event.state}`).join('\n'):'尚未从 AI 软件收到对话状态';
}

function openBindingDialog(){
  selectedConversation=null;selectedKey=null;
  $('#conversation-url').value='';$('#dialog-message').textContent='';
  $('#software-select').innerHTML=software.map(item=>`<option value="${esc(item.id)}">${esc(item.name)}</option>`).join('');
  renderConversationOptions();renderConversationChoice();renderKeyboard();updateConfirm();
  $('#binding-dialog').showModal();
}

function renderConversationOptions(){
  const softwareId=$('#software-select').value;
  const list=conversations.filter(item=>item.softwareId===softwareId);
  $('#conversation-select').innerHTML='<option value="">请选择已检测到的对话</option>'+list.map(item=>`<option value="${esc(item.id)}">${esc(item.title)} · ${esc(stateLabels[item.state]||item.state||'等待状态')}</option>`).join('');
}

function renderConversationChoice(){
  const root=$('#conversation-choice');
  if(!selectedConversation){root.className='choice-card empty';root.textContent='尚未选择对话';return;}
  root.className='choice-card';
  root.innerHTML=`<div><span class="software-mark">${esc(selectedConversation.softwareName)}</span><b>${esc(selectedConversation.title)}</b></div><small>${selectedConversation.observed?'已检测到实时状态':'链接已识别；等待对应软件适配器上报实时状态'}</small>`;
}

function renderKeyboard(){
  const root=$('#keyboard');
  const keys=device?.keys||[];
  $('#keyboard-message').textContent=!device?.connected?'请先连接兼容键盘':keys.length<device.ledCount?`正在读取键位 ${keys.length}/${device.ledCount}…`:'';
  if(!keys.length){root.innerHTML='<div class="keyboard-empty">连接键盘后，这里会自动显示它的实体按键布局。</div>';return;}
  root.innerHTML=keys.map(key=>`<button type="button" class="keyboard-key ${selectedKey?.ledIndex===key.ledIndex?'selected':''}" data-led="${key.ledIndex}" style="left:${2+key.x/224*92}%;top:${8+key.y/64*76}%" title="${esc(key.label)} · LED ${key.ledIndex}">${esc(key.label)}</button>`).join('');
  root.querySelectorAll('.keyboard-key').forEach(button=>button.onclick=async()=>{
    selectedKey=keys.find(key=>key.ledIndex===Number(button.dataset.led));
    renderKeyboard();renderKeyChoice();updateConfirm();
    try{await api('/api/keys/preview',{method:'POST',body:{ledIndex:selectedKey.ledIndex}})}catch(error){$('#dialog-message').textContent=error.message}
  });
}

function renderKeyChoice(){
  const root=$('#key-choice');
  if(!selectedKey){root.className='choice-card empty';root.textContent='尚未选择按键';return;}
  root.className='choice-card';root.innerHTML=`<div><span class="keycap">${esc(selectedKey.label)}</span><b>${esc(selectedKey.label)} 键</b></div><small>已确认绑定该键下方的第 ${selectedKey.ledIndex+1} 颗 RGB 灯</small>`;
}

function updateConfirm(){$('#confirm-binding').disabled=!(selectedConversation&&selectedKey)}

async function resolveUrl(){
  $('#dialog-message').textContent='正在识别链接…';
  try{
    selectedConversation=await api('/api/conversations/resolve',{method:'POST',body:{url:$('#conversation-url').value}});
    $('#software-select').value=selectedConversation.softwareId;
    renderConversationOptions();renderConversationChoice();updateConfirm();$('#dialog-message').textContent='链接识别成功';
  }catch(error){selectedConversation=null;renderConversationChoice();updateConfirm();$('#dialog-message').textContent=error.message}
}

async function addBinding(){
  if(!selectedConversation||!selectedKey)return;
  try{
    const slot=nextSlot();
    config.mappings.push({id:`binding-${Date.now()}`,label:selectedConversation.title,provider:selectedConversation.providerId,session:selectedConversation.sessionId,softwareId:selectedConversation.softwareId,conversationUrl:selectedConversation.url,slot,ledIndex:selectedKey.ledIndex,enabled:true});
    await persistConfig();
    $('#binding-dialog').close();renderMappings();showMessage('绑定已添加并保存');
  }catch(error){$('#dialog-message').textContent=error.message}
}

function nextSlot(){
  const used=new Set(config.mappings.map(item=>item.slot));
  const limit=device?.maxSlots?Math.max(1,device.maxSlots-1):32;
  for(let slot=0;slot<limit;slot++)if(!used.has(slot))return slot;
  throw new Error('键盘的可用对话灯位已经用完');
}

async function persistConfig(){
  const saved=await api('/api/config',{method:'PUT',body:config});config=saved;return saved;
}

async function api(url,options={}){
  const init={...options,headers:{...(options.body?{'Content-Type':'application/json'}:{}),...(options.headers||{})}};
  if(options.body&&typeof options.body!=='string')init.body=JSON.stringify(options.body);
  const response=await fetch(url,init);const body=await response.json();
  if(!response.ok)throw new Error(body.error||`请求失败 ${response.status}`);return body;
}

function showMessage(message){$('#message').textContent=message;setTimeout(()=>$('#message').textContent='',2600)}

$('#add').onclick=openBindingDialog;
$('#software-select').onchange=()=>{selectedConversation=null;renderConversationOptions();renderConversationChoice();updateConfirm()};
$('#conversation-select').onchange=()=>{selectedConversation=conversations.find(item=>item.id===$('#conversation-select').value)||null;renderConversationChoice();updateConfirm()};
$('#resolve-url').onclick=resolveUrl;
$('#conversation-url').onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();void resolveUrl()}};
$('#confirm-binding').onclick=addBinding;
$('#writes').onchange=async()=>{
  const enabling=$('#writes').checked;
  if(enabling&&!window.confirm('开启写入后，本程序将向通过握手验证的键盘发送命令并点亮灯。确定开启？')){$('#writes').checked=false;return;}
  config.writesEnabled=enabling;
  try{await persistConfig();renderDevice();showMessage(enabling?'写入已开启，正在探测键盘…':'写入已禁用（只读模式）')}
  catch(error){$('#writes').checked=!enabling;showMessage(error.message)}
};
$('#rotate-token').onclick=async()=>{
  try{
    const result=await api('/api/token/rotate',{method:'POST',headers:{Authorization:`Bearer ${token}`}});
    token=result.token;$('#token').textContent=token;showMessage('Token 已轮换，旧 Token 立即失效');
  }catch(error){showMessage(error.message)}
};
$('#save').onclick=async()=>{try{await persistConfig();showMessage('配置已保存')}catch(error){showMessage(error.message)}};
$('#clear').onclick=async()=>{await api('/api/clear',{method:'POST'});showMessage('所有指示灯已清空')};
$('#test').onclick=async()=>{
  const mapping=config.mappings[0];if(!mapping)return showMessage('请先添加一个对话绑定');
  try{await api('/v1/events',{method:'POST',headers:{Authorization:`Bearer ${token}`},body:{eventId:`ui-${Date.now()}`,providerId:mapping.provider,sessionId:mapping.session,softwareId:mapping.softwareId,state:'thinking',title:mapping.label,timestamp:Date.now()}});showMessage('测试状态已发送')}catch(error){showMessage(error.message)}
};

boot().catch(error=>showMessage(error.message));
