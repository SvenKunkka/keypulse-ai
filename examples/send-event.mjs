const [,,port='47125',token,provider='codex',session='demo',state='thinking']=process.argv;
if(!token){console.error('usage: node examples/send-event.mjs <port> <token> [provider] [session] [state]');process.exit(2)}
const response=await fetch(`http://127.0.0.1:${port}/v1/events`,{method:'POST',headers:{'Content-Type':'application/json','Authorization':`Bearer ${token}`},body:JSON.stringify({eventId:`cli-${Date.now()}`,providerId:provider,sessionId:session,state,timestamp:Date.now()})});
console.log(response.status,await response.text());
