import {initWorld} from './twin-world.js';
const $=id=>document.getElementById(id);
const icons={
 tune:'M3 6h6m4 0h8M9 3v6h4V3zM3 17h12m4 0h2m-6-3v6h4v-6z',
 pulse:'M1 12h4l3-9 5 18 3-13 2 4h5',
 cube:'M12 2 3 7v10l9 5 9-5V7L12 2M3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5',
 target:'M3 8V3h5m8 0h5v5m0 8v5h-5M8 21H3v-5M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 11v2',
 expand:'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
 play:'M6 4 20 12 6 20Z',pause:'M6 4h3v16H6zm9 0h3v16h-3z',
 save:'M12 3v13m-5-5 5 5 5-5M3 15v6h18v-6',
 reset:'M3 3v7h7M4 9a9 9 0 1 1 0 7'};
const icon=k=>'<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[k]+'"/></svg>';
document.querySelectorAll('[data-i]').forEach(el=>el.innerHTML=icon(el.dataset.i));
let world=null,data=null,config=null,selected=0,busy=false,complete=false,playing=false,time=0,lastFrame=0,lastDraw=0;
const n=(x,d=2)=>Number.isFinite(x)?x.toFixed(d):'—';
const triple=x=>x?x.map(v=>n(v)).join(' , '):'—';
const avg=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
const quantile=(values,q)=>{
 if(!values.length)return null;
 const a=values.slice().sort((x,y)=>x-y),i=(a.length-1)*q,j=Math.floor(i);
 return a[j]+(a[Math.ceil(i)]-a[j])*(i-j)
};
const form=$('form');
const cfg=()=>Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,Number(v)]));
function count(){
 const c=cfg();$('total').textContent=(c.racks*c.levels*c.per)+' 箱 · 两趟共 '+n(c.rail*20/c.speed,1)+' 秒'
}
function error(message){
 $('msg').hidden=!message;$('msg').textContent=message||'';
}
function status(){
 $('make').disabled=$('settings').disabled=busy;
 $('predict').disabled=busy||!data;
 $('raw').disabled=busy||!data;$('export').disabled=busy||!complete;
 $('state').textContent=busy?(data&&$('predict').dataset.active?'后端正在预测':'生成 RSSI 和相位中'):complete?'三维预测完成':data?'信号已生成 · 请点击预测 XYZ':'等待生成';
 $('health').innerHTML='<i></i>'+(busy?'正在计算':data?'本机服务已连接':'等待连接');
}
async function post(path,body){
 const r=await fetch('/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const j=await r.json();if(!r.ok)throw Error(j.error||'服务不可用');return j;
}
function run(v){
 playing=v&&!!data;lastFrame=performance.now();$('play').innerHTML=icon(playing?'pause':'play');
 $('play').title=playing?'暂停回放':'播放两趟扫描';
}
async function generate(c,auto=false){
 if(busy)return;
 busy=true;error('');run(false);status();
 try{
  const result=await post('simulate',c);
  data=result;config=c;selected=0;complete=false;time=0;
  $('tag').replaceChildren(...data.tags.map((t,i)=>new Option(t.name,i)));
  $('setup').textContent=c.racks+' 座货架 · '+c.levels+' 层 / 架 · 共 '+data.tags.length+' 箱　｜　单天线双高度 · 920.625 MHz';
  $('meta').textContent=c.rail+' cm  /  '+c.speed+' mm/s  /  SEED '+c.seed;
  $('search').value=$('sort').value=$('filter').value='';
  world?.rebuild(data.tags,c);view('persp');
  select(Math.min(data.tags.length-1,Math.floor(data.tags.length/2)));renderSummary();
  run(true);timeline();
 }catch(e){error('生成失败，请确认 start.cmd 已启动并检查参数。'+e.message);auto=false}
 finally{busy=false;status()}
 if(auto)await predict();
}
async function predict(){
 if(!data||busy)return;
 busy=true;error('');$('predict').dataset.active='1';status();
 try{
  // No truth, names, rows, per-item height, simulation seed or other layout data cross this boundary.
  const j=await post('predict',{rail:config.rail,profiles:data.tags.map(t=>t.tracks)});
  if(j.results.length!==data.tags.length)throw Error('模型返回箱数不匹配');
  data.tags.forEach((t,i)=>{
   Object.assign(t,j.results[i]);
   t.axis=t.xyz?.map((v,k)=>Math.abs(v-t.truth[k]))??null;
   t.error=t.axis?Math.hypot(...t.axis):null;
  });
  complete=true;world?.drawResults(data.tags);renderSummary();renderTable();detail();
 }catch(e){error('预测失败。'+e.message)}
 finally{busy=false;delete $('predict').dataset.active;status()}
}
function select(i){
 if(!data)return;
 selected=(i+data.tags.length)%data.tags.length;$('tag').value=selected;
 detail();renderTable();plot();
}
function detail(){
 if(!data)return;
 const t=data.tags[selected];
 $('loc').textContent=String.fromCharCode(65+t.rack)+' 号架 · 第 '+(t.level+1)+' 层 · 第 '+(Number(t.name.slice(-2)))+' 箱';
 $('diff').innerHTML='<table><thead><tr><th>轴</th><th>仿真真值</th><th>预测值</th><th>绝对误差</th></tr></thead><tbody>'+
 ['X','Y','Z'].map((s,k)=>`<tr><td>${s}</td><td>${n(t.truth[k])}</td><td>${n(t.xyz?.[k])}</td><td>${n(t.axis?.[k])}</td></tr>`).join('')+'</tbody></table>';
 $('d3').classList.toggle('bad',t.error>=10||!!t.reason);
 $('d3').innerHTML='<div class="row"><span>三维定位误差</span><strong>'+n(t.error)+' <small style="display:inline">cm</small></strong></div>'+
  (t.reason?'<small>无法定位 · '+t.reason+'</small>':!complete?'<small>信号就绪，点击上方「预测 XYZ」查看结果</small>':'');
 $('reading').textContent='共 '+(t.tracks[0].length+t.tracks[1].length)+' 条';
}
function renderSummary(){
 const good=data.tags.filter(t=>t.xyz),all=good.map(t=>t.error);
 const metrics=[['成功定位',complete?good.length+' / '+data.tags.length:'—',''],['平均三维误差',n(avg(all)),'cm'],
  ...['X','Y','Z'].map((k,i)=>[k+' 轴平均绝对误差',n(avg(good.map(t=>t.axis[i]))),'cm']),['三维误差 P90',n(quantile(all,.9)),'cm']];
 $('summary').innerHTML=metrics.map(([k,v,u])=>'<div class="stat"><small>'+k+'</small><b>'+v+'<small>'+u+'</small></b></div>').join('');
}
function renderTable(){
 if(!data)return;
 const s=$('search').value.trim().toUpperCase(),f=$('filter').value;
 const indices=data.tags.map((_,i)=>i).filter(i=>{
  const t=data.tags[i];return t.name.includes(s)&&(!f||f==='bad'&&t.error>=10||f==='fail'&&complete&&!t.xyz)
 });
 if($('sort').value)indices.sort((i,j)=>(data.tags[j].error??-1)-(data.tags[i].error??-1));
 $('num').textContent=indices.length+' / '+data.tags.length+' 箱';
 $('rows').innerHTML=indices.map(i=>{
  const t=data.tags[i];
  return `<tr class="${i===selected?'sel':''}"><td><button class="link" data-item="${i}">${t.name}</button></td><td>${t.tracks.map(a=>a.length).join(' / ')}</td><td>${triple(t.truth)}</td><td>${triple(t.xyz)}</td>${[0,1,2].map(k=>'<td>'+n(t.axis?.[k])+'</td>').join('')}<td class="${t.error>=10||t.reason?'bad':''}">${t.reason?'无法定位':n(t.error)}</td></tr>`;
 }).join('')||'<tr><td colspan="8">暂无符合筛选条件的结果</td></tr>';
}
function plot(){
 if(!data)return;
 const D=data.duration,pass=time>=D?1:0,t=data.tags[selected];
 const points=t.tracks[pass],s=time-pass*D;
 let ix=points.length-1;while(ix>=0&&points[ix][0]>s)ix--;
 const read=ix>=0?points[ix]:null;
 $('vRSSI').textContent=n(read?.[2],1)+' dBm';$('vPhase').textContent=n(read?.[3])+' rad';
 for(const [id,k,clr] of [['rssi',2,'#39f2ed'],['phase',3,'#ac94ff']]){
  const cv=$(id),w=cv.clientWidth,h=cv.clientHeight,d=devicePixelRatio||1;
  if(!w)continue;
  if(cv.width!==Math.round(w*d)||cv.height!==Math.round(h*d)){cv.width=w*d;cv.height=h*d}
  const a=cv.getContext('2d');a.setTransform(d,0,0,d,0,0);a.clearRect(0,0,w,h);
  const vals=t.tracks.flat().map(p=>p[k]);
  const lo=k===2?Math.floor(Math.min(-55,...vals)/5)*5:0,hi=k===2?Math.ceil(Math.max(-35,...vals)/5)*5:2*Math.PI;
  const X=x=>31+(w-48)*x/(2*D),Y=y=>h-19-(h-28)*(y-lo)/(hi-lo);
  a.font='10px Consolas,monospace';a.fillStyle='#91a3bf';a.strokeStyle='#263955';a.lineWidth=1;
  for(let j=0;j<3;j++){
   const q=lo+(hi-lo)*j/2;
   a.textAlign='right';a.fillText(k===2?String(q):['0','π','2π'][j],26,Y(q)+3);
   a.beginPath();a.moveTo(31,Y(q));a.lineTo(w-17,Y(q));a.stroke();
   a.textAlign='center';a.fillText((j*D)+'s',X(j*D),h-4)
  }
  a.setLineDash([2,3]);a.strokeStyle='#607495';a.beginPath();a.moveTo(X(D),4);a.lineTo(X(D),h-18);a.stroke();a.setLineDash([]);
  a.lineWidth=1.22;a.strokeStyle=clr;
  t.tracks.forEach((set,pass)=>{
   a.beginPath();
   set.forEach(([v,...rest],i)=>{const x=X(v+pass*D),y=Y(rest[k-1]);
    if(i&&v-set[i-1][0]<.95)a.lineTo(x,y);else{a.moveTo(x,y);a.lineTo(x+.7,y)}
   });a.stroke()
  });
  a.strokeStyle='#eafaffb0';a.beginPath();a.moveTo(X(time),3);a.lineTo(X(time),h-17);a.stroke();
  if(read){a.fillStyle=clr;a.beginPath();a.arc(X(read[0]+pass*D),Y(read[k]),3,0,2*Math.PI);a.fill()}
 }
}
function timeline(){
 const d=data.duration,p=time/(2*d);
 $('seek').value=Math.round(10000*p);$('seek').style.setProperty('--pos',p*100+'%');
 $('clock').textContent=n(time,1)+' / '+n(d*2,1)+' s';$('now').textContent=time<d?'低轨 · 45 cm':'高轨 · 155 cm';
 plot()
}
function frame(ms){
 if(data){
  if(playing){
   time+=Math.min(1,Math.max(0,ms-lastFrame)/1000)*parseInt($('speed').value);
   if(time>=2*data.duration){time=2*data.duration;run(false);timeline()}
  }
  if(ms-lastDraw>65){lastDraw=ms;if(playing)timeline()}
  world?.update(ms,time/(data.duration*2),selected,playing)
 }
 lastFrame=ms;requestAnimationFrame(frame)
}
function view(k){for(const v of ['persp','straight','aerial'])$(v).classList.toggle('on',v===k);world?.camMode(k)}
function save(name,rows){
 const a=document.createElement('a');a.download=name+'_seed'+config.seed+'.csv';
 a.href=URL.createObjectURL(new Blob(['\ufeff',rows.map(row=>row.join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
 a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)
}
function report(){
 const rows=[['箱号','真值X_cm','真值Y_cm','真值Z_cm','预测X_cm','预测Y_cm','预测Z_cm','X绝对误差_cm','Y绝对误差_cm','Z绝对误差_cm','三维误差_cm','低轨读数','高轨读数','未定位原因','物理拟合X','物理拟合Y','物理拟合Z',...Object.keys(config)]];
 for(const t of data.tags)rows.push([t.name,...t.truth,...(t.xyz||['','','']),...(t.axis||['','','']),t.error,...t.tracks.map(v=>v.length),t.reason,...(t.base||['','','']),...Object.values(config)]);
 save('三维定位结果',rows)
}
function raw(){
 const rows=[['箱号','趟次','相对时间_s','天线X_cm','天线Y_cm','天线Z_cm','频率_MHz','RSSI_dBm','相位_rad']];
 for(const t of data.tags)t.tracks.forEach((a,k)=>a.forEach(([s,x,r,p])=>rows.push([t.name,k+1,s,x,0,data.heights[k],920.625,r,p])));
 save('模拟RFID信号',rows)
}
$('raw').onclick=raw;$('export').onclick=report;
$('home').onclick=()=>window.scrollTo({top:0,behavior:'smooth'});
$('results').onclick=()=>$('list').scrollIntoView({behavior:'smooth'});
$('help').onclick=()=>$('method').showModal();
function configure(){
 if(config)for(const k in config)form.elements[k].value=config[k];
 const options={normal:[1.2,.25,10],echo:[1.2,.8,10],noise:[4,.25,15],both:[4,.8,20]};
 const c=cfg();
 $('preset').value=Object.keys(options).find(k=>options[k].join()===[c.noise,c.echo,c.loss].join())||'custom';
 count();$('params').showModal()
}
$('settings').onclick=configure;
$('make').onclick=()=>{
 const c=config?{...config}:cfg();c.seed=(c.seed+1)%1000000;generate(c);
};
$('make').title='沿用当前参数并更换随机种子，生成新布局与读数';
$('predict').onclick=predict;
$('random').onclick=()=>{form.elements.seed.value=Math.floor(Math.random()*1000000)};
$('preset').onchange=e=>{
 const z={normal:[1.2,.25,10],echo:[1.2,.8,10],noise:[4,.25,15],both:[4,.8,20]}[e.target.value];
 if(z)['noise','echo','loss'].forEach((k,i)=>form.elements[k].value=z[i])
};
form.oninput=e=>{if(['noise','echo','loss'].includes(e.target.name))$('preset').value='custom';count()};
form.onsubmit=e=>{e.preventDefault();$('params').close('ok');generate(cfg())};
document.querySelectorAll('.close').forEach(b=>b.onclick=()=>b.closest('dialog').close());
$('tag').onchange=e=>select(+e.target.value);
$('next').onclick=()=>select(selected+1);$('prev').onclick=()=>select(selected-1);
$('focus').onclick=()=>world?.center();
$('rows').onclick=e=>{const b=e.target.closest('[data-item]');if(b){select(+b.dataset.item);view('persp');$('work').scrollIntoView({behavior:'smooth'})}};
for(const id of ['filter','search','sort'])$(id).oninput=renderTable;
$('play').onclick=()=>{if(data&&time>=data.duration*2)time=0;run(!playing)};
$('rewind').onclick=()=>{if(data){time=0;run(true);timeline()}};
$('seek').oninput=()=>{if(data){run(false);time=data.duration*2*$('seek').value/10000;timeline()}};
for(const id of ['rssi','phase'])$(id).onclick=e=>{if(data){run(false);time=2*data.duration*Math.max(0,Math.min(1,(e.offsetX-31)/($(id).clientWidth-48)));timeline()}};
for(const k of ['persp','straight','aerial'])$(k).onclick=()=>view(k);
$('full').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await $('stage').requestFullscreen()}catch{error('此窗口不支持全屏，请使用 Edge 或 Chrome。')}};
$('hideRail').onclick=()=>{
 const visible=$('hideRail').getAttribute('aria-pressed')!=='true';
 $('hideRail').setAttribute('aria-pressed',String(visible));
 $('hideRail').textContent=visible?'显示滑轨':'隐藏滑轨';world?.toggleRail(!visible);
};
try{world=initWorld($('world'),$('tags'),select)}catch(e){$('noGL').hidden=false;$('noGL').textContent='当前浏览器没有启用 WebGL 2。请启用图形加速。仍可从右侧切换箱子查看结果。';console.error(e)}
window.addEventListener('resize',plot);
fetch('/validation.json').then(r=>r.json()).then(v=>{$('validation').textContent='独立合成测试 '+v.valid_counts[2]+' 个有效点，平均三维误差 '+n(v.hybrid.mean)+' cm，P90 '+n(v.hybrid.p90)+' cm。'}).catch(()=>{});
requestAnimationFrame(frame);generate(cfg(),true);
