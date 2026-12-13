/* LHTM: MQTT 3.1.1 request/reply over broker WebSocket. No browser secrets.
 * AES-256-CBC + HMAC-SHA256 (encrypt-then-MAC, independently derived keys).
 * Direction-specific messages and a fresh request + device challenge prevent
 * stale/retained MQTT messages from executing a physical command. */
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', {fatal:true});
const B64 = bytes => btoa(String.fromCharCode(...bytes));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2,'0')).join('');
const fromHex = s => Uint8Array.from(s.match(/../g) || [], b => parseInt(b,16));
export const randomId = () => hex(crypto.getRandomValues(new Uint8Array(16)));
const MAX_PACKET = 16384;
const MAX_JSON = 6500;
const USER = 'lophocthongminh7a10';
const BROKER = 'https://mqtt.ohstem.vn:8084/mqtt';
const prefix = 'LHTM2';
function validToken(secret) { return typeof secret === 'string' && secret.length >= 32 && !secret.includes('NHAP_') && !secret.includes('DAN_CUNG_'); }
export function mqttConfigured(env) { return validToken(env.DEVICE_TOKEN); }
async function keys(secret) {
  if (!validToken(secret)) throw new Error('MQTT device key must have at least 32 characters');
  const digest = label => crypto.subtle.digest('SHA-256', enc.encode(`${prefix}|${label}|${secret}`));
  const [a,b] = await Promise.all([digest('aes'), digest('hmac')]);
  return { aes:await crypto.subtle.importKey('raw',a,{name:'AES-CBC'},false,['encrypt','decrypt']), mac:await crypto.subtle.importKey('raw',b,{name:'HMAC',hash:'SHA-256'},false,['sign','verify']) };
}
export async function seal(secret, kind, payload, iv = crypto.getRandomValues(new Uint8Array(16))) {
  if (!['poll','snapshot','commit'].includes(kind)) throw new Error('MQTT kind');
  const plain=enc.encode(JSON.stringify(payload));
  if (plain.length>MAX_JSON) throw new Error('MQTT payload too large');
  const k=await keys(secret);
  const cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-CBC',iv},k.aes,plain));
  const body=`${prefix}.${kind}.${hex(iv)}.${B64(cipher)}`;
  const tag=hex(new Uint8Array(await crypto.subtle.sign('HMAC',k.mac,enc.encode(body))));
  return `${body}.${tag}`;
}
export async function unseal(secret, kind, wire) {
  if (typeof wire !== 'string' || wire.length>MAX_PACKET) throw new Error('MQTT envelope size');
  const p=wire.split('.');
  if (p.length!==5 || p[0]!==prefix || p[1]!==kind || !/^[0-9a-f]{32}$/.test(p[2]) || !/^[A-Za-z0-9+/]+={0,2}$/.test(p[3]) || !/^[0-9a-f]{64}$/.test(p[4])) throw new Error('MQTT envelope format');
  const k=await keys(secret);
  if (!await crypto.subtle.verify('HMAC',k.mac,fromHex(p[4]),enc.encode(p.slice(0,4).join('.')))) throw new Error('MQTT authentication failed');
  const plain=await crypto.subtle.decrypt({name:'AES-CBC',iv:fromHex(p[2])},k.aes,unb64(p[3]));
  if (plain.byteLength>MAX_JSON) throw new Error('MQTT plaintext size');
  const value=JSON.parse(dec.decode(plain));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('MQTT payload format');
  return value;
}
const join = (...arrays) => {
  const out=new Uint8Array(arrays.reduce((n,a)=>n+a.length,0)); let at=0;
  for (const a of arrays) {out.set(a,at); at+=a.length;} return out;
};
function str(s) { const b=enc.encode(s); if (b.length>65535) throw Error('MQTT string size'); return join(Uint8Array.of(b.length>>8,b.length&255),b); }
function packet(type,payload) {
  if(payload.length>MAX_PACKET) throw Error('MQTT packet size');
  let n=payload.length; const len=[]; do {let b=n%128;n=Math.floor(n/128);if(n)b|=128;len.push(b);}while(n);
  return join(Uint8Array.of(type,...len),payload);
}
export function connectPacket(id,user,password) { return packet(0x10,join(str('MQTT'),Uint8Array.of(4,0xc2,0,20),str(id),str(user),str(password))); }
export function subscribePacket(topic) { return packet(0x82,join(Uint8Array.of(0,1),str(topic),Uint8Array.of(0))); }
export function publishPacket(topic,wire,qos1=false) { return packet(qos1?0x32:0x30,join(str(topic),qos1?Uint8Array.of(0,2):new Uint8Array(0),enc.encode(wire))); }
export class Decoder {
  constructor(){this.buffer=new Uint8Array(0);}
  push(chunk){
    if(this.buffer.length+chunk.length>MAX_PACKET*2)throw Error('MQTT input too large');
    this.buffer=join(this.buffer,chunk);const out=[];
    while(this.buffer.length>=2){let size=0,m=1,i=1,b=0;do{if(i>=this.buffer.length)return out;if(i>4)throw Error('MQTT invalid length');b=this.buffer[i++];size+=(b&127)*m;m*=128;}while(b&128);
      if(size>MAX_PACKET)throw Error('MQTT packet too large');
      if(this.buffer.length<i+size)return out;
      out.push({type:this.buffer[0],body:this.buffer.slice(i,i+size)});this.buffer=this.buffer.slice(i+size);
    }return out;
  }
}
export function parsePublish(p) {
  const b=p.body;
  // We subscribe at QoS0. Reject retained messages and unexpected packet types.
  if((p.type>>4)!==3 || (p.type&7)!==0 || b.length<2)return null;
  const n=b[0]*256+b[1];if(!n||n+2>b.length)return null;
  return {topic:dec.decode(b.slice(2,n+2)),wire:dec.decode(b.slice(n+2))};
}
function topic(user,channel){return `${user}/feeds/${channel}`;}
// A short-lived client is deliberately used: no always-on socket/Durable Object.
// Every exchange is initiated by a Worker request or cron and ends after commit.
export async function exchange(env, onSnapshot, openSocket = null){
  if(!mqttConfigured(env))throw Error('MQTT device token missing/short');
  const user=String(env.MQTT_USERNAME||USER),password=String(env.MQTT_PASSWORD||'');
  if(!/^[A-Za-z0-9_-]{1,80}$/.test(user))throw Error('Invalid MQTT username');
  const challenge=randomId(),poll=await seal(env.DEVICE_TOKEN,'poll',{request:challenge});
  const deadline=Date.now()+8500;
  let ws, timer;
  try{
    if(openSocket){ws=await openSocket();}
    else{
      const abort=new AbortController();timer=setTimeout(()=>abort.abort(),4000);
      const r=await fetch(BROKER,{headers:{Upgrade:'websocket','Sec-WebSocket-Protocol':'mqtt'},signal:abort.signal});
      clearTimeout(timer);timer=null;
      if(r.status!==101||!r.webSocket)throw Error(`MQTT WebSocket upgrade: ${r.status}`);
      ws=r.webSocket;
    }
    ws.binaryType='arraybuffer';
    const parser=new Decoder();
    // Register listeners before accept/send. Serialize async message handling.
    return await new Promise((resolve,reject)=>{
      let phase='connect',done=false,chain=Promise.resolve();
      const finish=(err,value)=>{if(done)return;done=true;clearTimeout(timer);err?reject(err):resolve(value);};
      timer=setTimeout(()=>finish(Error('MQTT exchange timeout')),Math.max(1,deadline-Date.now()));
      ws.addEventListener('error',()=>finish(Error('MQTT socket error')));
      ws.addEventListener('close',()=>finish(Error('MQTT socket closed')));
      ws.addEventListener('message',event=>{
        chain=chain.then(async()=>{
          if(done)return;
          const data=event.data;
          if(typeof data==='string')throw Error('Unexpected MQTT text frame');
          const bytes=data instanceof ArrayBuffer?new Uint8Array(data):data instanceof Uint8Array?data:new Uint8Array(await data.arrayBuffer());
          for(const p of parser.push(bytes)){
            if(done)return;
            if(phase==='connect'&&p.type===0x20){
              if(p.body.length!==2||p.body[1]!==0)throw Error('MQTT CONNACK refused');
              phase='subscribe';ws.send(subscribePacket(topic(user,'V7')));
            }else if(phase==='subscribe'&&p.type===0x90){
              if(p.body.length!==3||p.body[0]!==0||p.body[1]!==1||p.body[2]!==0)throw Error('MQTT SUBACK refused');
              phase='snapshot';ws.send(publishPacket(topic(user,'V6'),poll));
            }else if(phase==='snapshot'){
              const m=parsePublish(p);if(!m||m.topic!==topic(user,'V7'))continue;
              let payload;try{payload=await unseal(env.DEVICE_TOKEN,'snapshot',m.wire);}catch{continue;}
              if(payload.request!==challenge||!(/^[0-9a-f]{32}$/).test(payload.challenge||'')||!payload.data)continue;
              phase='commit';
              const reply=await onSnapshot(payload.data);
              if(done||Date.now()>=deadline)throw Error('MQTT snapshot deadline');
              const wire=await seal(env.DEVICE_TOKEN,'commit',{request:challenge,challenge:payload.challenge,...reply});
              phase='puback';ws.send(publishPacket(topic(user,'V8'),wire,true));
            }else if(phase==='puback'&&p.type===0x40){
              if(p.body.length!==2||p.body[0]!==0||p.body[1]!==2)throw Error('MQTT invalid PUBACK');
              // Broker ACK is not execution ACK: D1 waits for board result.
              finish(null,true);
            }
          }
        }).catch(e=>finish(e));
      });
      try{ws.accept();ws.send(connectPacket('lhtm_'+randomId().slice(0,16),user,password));}catch(e){finish(e);}
    });
  }finally{
    clearTimeout(timer);
    if(ws){try{ws.close(1000,'LHTM sync end');}catch{}}
  }
}
