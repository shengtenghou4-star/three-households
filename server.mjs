// Node.js 20+. No third-party dependencies or external services.
import http from 'node:http';
import {readFileSync,writeFileSync,renameSync,existsSync,mkdirSync,unlinkSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
const file=name=>readFileSync(new URL('./'+name,import.meta.url),'utf8');
const config=JSON.parse(file('apps.json'));
const appPage=file('docs/index.html').replace('false/*trial-host*/','true/*trial-host*/');
const pages={'/':appPage,'/index.html':appPage};
const ui=file('dashboard.html'),ip='127.0.0.1';
const port=Number(process.env.TRIAL_PORT||4281),admin=Number(process.env.TRIAL_ADMIN||4282);
if(port===admin||![port,admin].every(v=>Number.isInteger(v)&&v>=1024&&v<65536))throw Error('Invalid ports');
const local=p=>'http://'+ip+':'+p, allowed=new Set([local(port),'http://localhost:'+port]);
const external=process.env.TRIAL_ORIGIN;
if(external){
 const u=new URL(external);
 if(u.protocol!=='https:'||u.origin!==external||['localhost',ip].includes(u.hostname))throw Error('Expected one HTTPS origin with no trailing slash');
 allowed.add(external)
}
const dir=resolve(process.env.TRIAL_DATA||fileURLToPath(new URL('./runtime/',import.meta.url)));
mkdirSync(dir,{recursive:true,mode:0o700});
const db=join(dir,'daily-v1.json'),days=existsSync(db)?JSON.parse(readFileSync(db,'utf8')):{};
function save(){writeFileSync(db+'.tmp',JSON.stringify(days),{mode:0o600});renameSync(db+'.tmp',db)}
function prune(){
 const cutoff=new Date(Date.now()-29*864e5).toISOString().slice(0,10);
 let dirty=false;
 for(const d of Object.keys(days))if(d<cutoff){delete days[d];dirty=true}
 if(dirty)save()
}
prune();setInterval(prune,60000).unref();
function send(res,code,data='',mime='text/plain'){
 res.writeHead(code,{'Content-Type':mime+'; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Permissions-Policy':'camera=(), microphone=(), geolocation=()','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; media-src blob: data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"});
 res.end(data)
}
let sec=0,num=0;
const app=http.createServer({requestTimeout:8000,headersTimeout:7000},async(req,res)=>{
 const origin=Array.from(allowed).find(o=>new URL(o).host===req.headers.host);
 if(!origin)return send(res,403);
 if(req.method==='GET'&&Object.hasOwn(pages,req.url))return send(res,200,pages[req.url],'text/html');
 if(req.url==='/favicon.ico')return send(res,204);
 if(req.method!=='POST'||req.url!=='/v1/count')return send(res,404);
 if(req.headers.origin!==origin||req.headers['content-type']!=='application/json')return send(res,403);
 const t=Math.floor(Date.now()/1000);if(t!==sec){num=0;sec=t}
 if(++num>150)return send(res,429);
 if(+req.headers['content-length']>96)return send(res,413);
 let raw='',obj;
 try{
  for await(const chunk of req){raw+=chunk;if(raw.length>96)return send(res,413)}
  obj=JSON.parse(raw);
 }catch{return send(res,400)}
 if(!obj||Object.keys(obj).sort().join(',')!=='event,product'||typeof obj.product!=='string'||typeof obj.event!=='string'||!Object.hasOwn(config,obj.product)||!Object.hasOwn(config[obj.product].labels,obj.event))return send(res,400);
 const day=new Date().toISOString().slice(0,10);
 const counter=(days[day]??={})[obj.product]??={};
 counter[obj.event]=(counter[obj.event]||0)+1;
 try{save()}catch{counter[obj.event]--;return send(res,503)}
 send(res,204)
});
const report=http.createServer((req,res)=>{
 if(req.headers.host!==ip+':'+admin||req.method!=='GET'||(req.headers.origin&&req.headers.origin!==local(admin))||['cross-site','same-site'].includes(req.headers['sec-fetch-site']))return send(res,403);
 if(req.url==='/')return send(res,200,ui,'text/html');
 if(req.url==='/summary'&&req.headers['x-trial-view']==='1'){prune();return send(res,200,JSON.stringify({config,days}),'application/json')}
 send(res,404)
});
app.listen(port,ip,()=>console.log('Products  '+local(port)));
report.listen(admin,ip,()=>console.log('Dashboard '+local(admin)));
const stopFlag=join(dir,'stop.request');
if(existsSync(stopFlag))unlinkSync(stopFlag);
const poll=setInterval(()=>{
 if(!existsSync(stopFlag))return;
 unlinkSync(stopFlag);clearInterval(poll);app.close();report.close()
},1000);
poll.unref();
