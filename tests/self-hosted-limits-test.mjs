import assert from 'node:assert/strict';
const base = process.env.CUBE_TTS_TEST_BASE_URL;
const token = process.env.CUBE_TTS_TEST_TOKEN;
if (!base || !token) throw new Error('Missing test instance configuration');
const hdr = { authorization: 'Bearer ' + token, 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
const send = (body, headers=hdr) => fetch(base+'/mcp', {method:'POST',headers,body:JSON.stringify(body)});
const init = {jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'limits-test',version:'1.0'}}};
const large = await send({...init, padding:'x'.repeat(140*1024)});
assert.equal(large.status, 413, 'oversized body must be rejected');
await large.arrayBuffer();
const unknown = await fetch(base+'/jobs/not-found/example.wav');
assert.equal(unknown.status,401);
const bad = await fetch(base+'/jobs/not-found/private.txt');
assert.equal(bad.status,400);
const first = await send(init);
assert.equal(first.status,200);
const sid = first.headers.get('mcp-session-id');
assert(sid);
await first.arrayBuffer();
const publicHeaders = { 'content-type':'application/json',accept:'application/json, text/event-stream','mcp-session-id':sid,'mcp-protocol-version':'2025-06-18' };
const cross = await send({jsonrpc:'2.0',id:2,method:'tools/list'},publicHeaders);
assert.equal(cross.status,403,'authenticated session must not be reusable anonymously');
await cross.arrayBuffer();
let capped=false;
for(let i=0;i<40;i++){
  const res=await send({...init,id:i+10});
  if(res.status===429){capped=true;await res.arrayBuffer();break;}
  assert.equal(res.status,200);
  await res.arrayBuffer();
}
assert(capped,'session capacity not enforced');
console.log('HTTP body, signed-artifact and session capacity negative checks passed');
