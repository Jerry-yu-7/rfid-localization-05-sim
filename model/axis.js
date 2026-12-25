'use strict';
const $=id=>document.getElementById(id), all=q=>Array.from(document.querySelectorAll(q));
const icons={
activity:'M2 12h5l3-9 4 18 3-9h5',out:'M6 18 18 6M7 6h11v11',down:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
database:'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0',
right:'m9 5 7 7-7 7',refresh:'M3 4v6h6M3 10A9 9 0 0 1 20 8m1 12v-6h-6m6 0A9 9 0 0 1 4 16',
file:'M14 3H5v18h14V8l-5-5v5h5M8 13h8m-8 4h6',target:'M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0M12 2v5m0 10v5M2 12h5m10 0h5M11 12h2',
arrow:'M3 12h18m-7-7 7 7-7 7',map:'M3 17V4h13m-8 4h13v13H8ZM3 21h1M3 8h2m-2 4h2m3-8v1m4-1v1m0 11 2-3 2 2 2-4',
flow:'M3 9h5v6H3zM16 3h5v6h-5zM16 15h5v6h-5zM8 12h4m4-6h-4v12h4',
full:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6'};
all('[data-icon]').forEach(i=>i.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[i.dataset.icon]+'"/></svg>');
let reader=null,sourceName="",timer,showRaw=false;
let sample=null,current=null,result=null,positions=[],manual=false,busy=false,editorReady=false,edited=false;
const fmt=n=>Number(n).toFixed(2),xy=p=>p.map(fmt).join(', '),dist=()=>Math.hypot(...result.xy.map((v,i)=>v-current.truth[i]));
const status=(s,ok=true)=>{$('status').textContent=s;$('status').classList.toggle('ok',ok)};
async function post(url,body){
 let r;try{r=await fetch('/xy/'+url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})}catch{throw Error('请先启动本机定位服务，再重新预测。')}
 let j=await r.json();if(!r.ok)throw Error(j.error||'无法读取信号');return j
}
function error(s=''){$('error').textContent=s;$('error').hidden=!s}
function lock(b){
 busy=b;all('.signal button,.signal select,.signal input,.signal textarea').forEach(x=>x.disabled=b);
 $('run').disabled=b||!current;$('saveSignal').disabled=b||!current;
 $('duration').disabled=b||!!reader;
 $('saveResult').disabled=b||!(reader?reader.groups.some(g=>g.result):result);
 $('fill').disabled=b||!sample;
}
function blank(s=null){
 clearTimeout(timer);reader=null;showRaw=false;current=s;result=null;error();render();lock(busy)}
function read(){
 const lines=$('data').value.trim().replace(/^\uFEFF/,'').split(/\r?\n/);
 const rows=[],duration=Number($('duration').value);
 if(!lines[0])throw Error('请粘贴仿真信号，或点击「填入样例」。');
 if(duration<40||duration>50)throw Error('扫描时长须为 40 至 50 秒。');
 for (let i=0;i<lines.length;i++){
   const raw=lines[i].trim();if(!raw)continue;
   const v=(/[,，;；\t]/.test(raw)?raw.split(/[,，;；\t]/):raw.split(/\s+/)).map(x=>x.trim().replace(/^"|"$/g,''));
   const fail=msg=>{throw Error('第 '+(i+1)+' 行：'+msg)};
   if(v.length!==3)fail('每行需三列，依次为秒、RSSI、相位角。');
   if(!i && /time|时间|^t$|^秒/i.test(v[0]) && /rssi|强度/i.test(v[1]) && /phase|相位/i.test(v[2]))continue;
   if(v.some(t=>t===''||!Number.isFinite(Number(t))))fail('存在空值或非数字。');
   const [t,r,p]=v.map(Number);
   if(t<0||t>duration+1e-6||rows.length&&t<=rows[rows.length-1][0])fail('请按时间递增排列，使用扫描开始后的秒数。');
   if(r>0||r< -120)fail('RSSI 须在 −120 到 0 dBm 内。');
   if(Math.abs(p)>2*Math.PI+.001)fail('相位请填弧度，绝对值不超过 2π。');
   rows.push([t,r,p]);
 }
 if(rows.length<16||rows.length>5000) throw Error('请提供 16 至 5,000 条单标签读数。');
 if(rows.at(-1)[0]-rows[0][0]<duration/2)throw Error('读数覆盖不足一半行程，请补充完整扫描。');
 return {duration,samples:rows};
}
function showReader(){
 $('reader').hidden=!reader;$('editor').hidden=!!reader&&!showRaw;
 $('edit').textContent=showRaw?'收起原文':'查看原文';
 $('runLabel').textContent=reader?'预测全部 '+reader.groups.length+' 个标签':'预测坐标';
 $('metric').textContent=reader?'当前 EPC 尾码':'平面误差';
 $('metricUnit').hidden=!!reader;
 $('others').hidden=!reader||reader.groups.length<2;
 $('pointLegend').textContent=reader?'当前标签':'预测位置';
 $('tags').replaceChildren();
 if(!reader)return;
 const {groups,duration,skipped,count,ignored}=reader;
 $('filename').textContent=sourceName||'读写器仿真数据';
 $('readerMeta').textContent=groups.length+' 个标签　·　'+count.toLocaleString('en-US')+' 条读数　·　'+duration.toFixed(3)+' s';
 $('ignored').textContent=ignored?'已排除 '+ignored+' 条记录。'+skipped.map(g=>g.epc.slice(-6)+'（'+g.count+' 条）'+g.reason).join('；'):'';
 $('ignored').hidden=!ignored;
 for(const g of groups){
   const b=document.createElement('button');
   b.className='tagline';b.title=g.epc;b.setAttribute('aria-pressed',g===current);
   for(const v of [g.epc,g.samples.length,...(g.result?g.result.xy.map(fmt):[g.fail?'失败':'—','—'])]){
      const el=document.createElement('span');el.textContent=v;b.append(el)
   }
   b.onclick=()=>{if(!busy){current=g;result=g.result||null;render();lock(false)}};
   $('tags').append(b)
 }
}
async function preview(auto=false){
 blank();
 const csv=$('data').value.trim();
 if(!csv)return;
 if(!/^(?:\/\/|"?Timestamp"?\s*,)|Timestamp.*PhaseAngle/im.test(csv)){
    try{blank(read())}catch(e){error(e.message)}
    return
 }
 lock(true);status('读取仿真信号',false);
 try{
    reader=await post('parse',{csv});
    for(const g of reader.groups)g.duration=reader.duration;
    current=reader.groups[0];render();status('本地模型已就绪')
 }catch(e){blank();error(e.message);status('请核对扫描文件',false)}
 finally{lock(false)}
 if(auto&&reader)await predict()
}
const signalCSV=s=>'time_s,rssi_dbm,phase_rad\n'+s.samples.map(a=>a.join(',')).join('\n');
function fill(){if(!sample)return;sourceName='';$('duration').value=sample.duration;$('data').value=signalCSV(sample);editorReady=true;edited=false;preview()}
function mode(m){
 if(busy||manual===m)return;
 manual=m;$('manualPane').hidden=!m;$('simPane').hidden=m;
 $('sampleBtn').setAttribute('aria-pressed',!m);$('manualBtn').setAttribute('aria-pressed',m);
 if(m){if(!editorReady&&sample)fill();else preview(true)}else if(sample){blank(sample);status('本地模型已就绪')}else generate()
}
$('manualBtn').onclick=()=>mode(true);$('sampleBtn').onclick=()=>mode(false);
$('fill').onclick=fill;$('clear').onclick=()=>{$('data').value='';sourceName='';editorReady=edited=true;blank();$('data').focus()};
$('edit').onclick=()=>{showRaw=!showRaw;showReader()};
$('data').oninput=()=>{sourceName='';editorReady=edited=true;blank();timer=setTimeout(()=>preview(true),350)};
$('duration').oninput=()=>{editorReady=edited=true;preview()};
$('load').onclick=()=>$('upload').click();
$('upload').onchange=async e=>{
 const file=e.target.files[0];if(!file)return;e.target.value='';
 blank();lock(true);editorReady=edited=true;$('data').value='';sourceName=file.name;
 try{
   if(file.size>3*1024*1024)throw Error('请导入不超过 3 MB 的单趟扫描文件。');
   $('data').value=await file.text();
 }catch(e){error(e.message);return}finally{lock(false)}
 await preview(true)
};
async function generate(auto=false){
 if(busy)return;
 blank();sample=null;editorReady=edited;
 const opt={x:+$('sx').value,y:+$('sy').value,seed:+$('seed').value,condition:$('condition').value};
 $('explain').textContent='采用直达波、地面反射及随机散射合成标签回波。选择不同信道，比较相位和信号强度变化。';
 if(!$('seed').value){error('请输入随机种子。');return}
 lock(true);status('生成仿真信号',false);
 try{
   sample=await post('simulate',opt);blank(sample);status('本地模型已就绪');
 }catch(e){error(e.message);status('请检查输入或服务',false)}
 finally{lock(false)}
 if(sample&&auto)await predict()
}
async function predict(){
 if(busy||!current)return;
 const mobileRun=window.innerWidth<=860 && document.activeElement===$('run');
 const list=reader?reader.groups:[current],failures=[];
 for(const g of list){g.result=null;g.fail=null}
 result=null;render();error();lock(true);
 try{
   for(const [i,g] of list.entries()){
     status('模型推理中 '+(i+1)+' / '+list.length,false);
     const {samples,duration}=g;
     try{g.result=await post('predict',{samples,duration})}
     catch(e){g.fail=e.message;failures.push((g.epc?g.epc.slice(-6)+' · ':'')+g.fail)}
   }
   if(!current.result)current=list.find(g=>g.result)||current;
   result=current.result;
   if(failures.length)error(failures.join('；'));
   status(failures.length?'部分或全部预测失败':'本地模型已就绪',!failures.length);
   render();
   if(mobileRun)document.querySelector('.result').scrollIntoView({behavior:'smooth'});
 }finally{lock(false)}
}
$('run').onclick=predict;
$('generate').onclick=$('condition').onchange=()=>generate();
for(const id of ['sx','sy','seed'])$(id).oninput=()=>{sample=null;blank();error(id==='seed'?'按回车生成信号，或在仿真参数中点击「生成信号」。':'请点击「生成信号」应用新的坐标。')};
for(const id of ['sx','sy','seed'])$(id).onkeydown=e=>{if(e.key==='Enter')generate()};
$('seed').onchange=()=>generate();
$('random').onclick=()=>{
 const rand=()=>Math.floor(Math.random()*151)+25;
 $('sx').value=rand();$('sy').value=rand();$('seed').value=Math.floor(Math.random()*1000000);generate();
};
function save(name,s){
 const url=URL.createObjectURL(new Blob(['\uFEFF'+s],{type:'text/csv;charset=utf-8'}));
 const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1500)
}
$('saveSignal').onclick=()=>current&&save(reader?'RFID_'+current.epc.slice(-6)+'_信号.csv':manual?'RFID_单标签信号.csv':'RFID_单次仿真信号.csv',signalCSV(current));
$('saveResult').onclick=()=>{
 if(reader){
   const rows=['EPC,有效读数,时长_s,X_cm,Y_cm,神经X,神经Y,全局X,全局Y,粗X,粗Y,局部X,局部Y,融合X,融合Y,Y轴补偿'];
   for(const g of reader.groups){
      const r=g.result;
      const epc='"'+g.epc.replace(/^[=+@-]/,"'$&").replace(/"/g,'""')+'"';
      rows.push([epc,g.samples.length,g.duration,...(r?[...r.xy,...r.neural,...r.globalXY,...r.coarse,...r.local,...r.fused,r.gate?'已补偿':'已跳过'] : [...Array(12),'预测失败'])].join(','))
   }
   return save('RFID_仿真分轴预测.csv',rows.join('\n'))
 }
 if(!result)return;
 const rows=['阶段,X_cm,Y_cm'];
 for (const [k,n] of Object.entries({neural:'神经分支',globalXY:'全局核岭',coarse:'粗坐标',local:'分轴局部坐标',fused:'融合坐标',xy:'最终预测'}))rows.push(n+','+result[k].join(','));
 if(current.truth)rows.push('仿真真值,'+current.truth.join(','),'平面误差_cm,'+dist()+',');
 rows.push('Y轴门控,'+(result.gate?'已补偿':'已跳过')+',','有效读数,'+current.samples.length+',','时长_s,'+current.duration+',','仿真来源,'+(manual?'外部输入':$('condition').selectedOptions[0].textContent)+',');
 save('RFID_分轴预测结果.csv',rows.join('\n'))
};
function chart(id){
 const c=$(id),w=c.clientWidth,h=c.clientHeight,d=Math.min(devicePixelRatio||1,2);
 if(!w||!h)return;
 c.width=Math.round(w*d);c.height=Math.round(h*d);
 const ctx=c.getContext('2d');ctx.scale(d,d);ctx.font='11px Consolas, monospace';ctx.lineJoin='round';
 const line=(x,y,a,b,color,width=1,dash=[])=>{ctx.beginPath();ctx.setLineDash(dash);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.moveTo(x,y);ctx.lineTo(a,b);ctx.stroke();ctx.setLineDash([])};
 const text=(msg,x,y,align='left',col='#607887')=>{ctx.textAlign=align;ctx.fillStyle=col;ctx.fillText(msg,x,y)};
 return {ctx,w,h,line,text}
}
function wave(id,key,color){
 const panel=chart(id);if(!panel)return;
 const {ctx,w,h,line,text}=panel;
 const data=current?.samples||[],vals=data.map(r=>r[key]);
 const low=vals.length?Math.floor(Math.min(...vals)):0,high=vals.length?Math.ceil(Math.max(...vals)):1;
 const dur=current?.duration||42,L=35,R=w-15,B=h-18,T=8;
 const x=t=>L+(R-L)*t/dur,y=v=>B-(v-low)/Math.max(high-low,.01)*(B-T);
 for(let i=0;i<3;i++){const v=low+(high-low)*i/2;line(L,y(v),R,y(v),'#e0e9ed',1,[3,3]);if(vals.length)text(String(+v.toFixed(1)),L-8,y(v)+4,'right')}
 for(let i=0;i<=4;i++){let t=dur*i/4;text((+t.toFixed(1))+'s',x(t),h-2,'center')}
 if(!vals.length)return;
 ctx.beginPath();data.forEach((a,i)=>{if(i===0||a[0]-data[i-1][0]>2)ctx.moveTo(x(a[0]),y(a[key]));else ctx.lineTo(x(a[0]),y(a[key]))});
 ctx.strokeStyle=color;ctx.lineWidth=1.3;ctx.stroke();
}
function map(){
 const panel=chart('plane');if(!panel)return;
 const {ctx,w,h,line,text}=panel;
 const p=result?.xy,t=current?.truth;
 const vals=reader?reader.groups.flatMap(g=>g.result?.xy||[]):p||[0];
 const min=Math.min(0,Math.floor(Math.min(...vals)/25)*25),max=Math.max(200,Math.ceil(Math.max(...vals)/25)*25);
 const size=Math.min(w-73,h-58),left=(w-size)/2+4,top=23;
 const x=v=>left+(v-min)*size/(max-min),y=v=>top+size-(v-min)*size/(max-min);
 const dot=(u,v,r,fill,stroke,sw=1)=>{ctx.beginPath();ctx.arc(u,v,r,0,Math.PI*2);ctx.fillStyle=fill;ctx.fill();if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=sw;ctx.stroke()}};
 ctx.fillStyle='#fff';ctx.fillRect(left,top,size,size);
 for(let i=min;i<=max;i+=10){
  let c=i%50?'#ebf1f3':'#d3dfe5';line(x(i),y(min),x(i),y(max),c);line(x(min),y(i),x(max),y(i),c)
  if(!(i%50)){text(i,x(i),y(min)+17,'center');text(i,x(min)-9,y(i)+4,'right')}
 }
 text('Y / cm',left-16,14,'left','#425e71');text('X / cm',x(max)+19,y(min)+30,'right','#425e71');
 if($('points').checked)for(const [a,b] of positions)dot(x(a),y(b),2.35,'#9eb6c6aa');
 if(reader){
   ctx.font='bold 12px Consolas,monospace';
   for(const g of reader.groups){
     if(g===current||!g.result)continue;
     const [a,b]=g.result.xy,u=x(a),v=y(b);
     dot(u,v,10,'#4868cd20');dot(u,v,5.5,'#4868cd','white',1.5);
     text(g.epc.slice(-4),u,v-12,'center','#3452ad')
   }
 }
 if(t){if(p)line(x(t[0]),y(t[1]),x(p[0]),y(p[1]),'#d88937',1.4,[3,2]);dot(x(t[0]),y(t[1]),6,'#fff6e9','#de7b19',2.5)}
 if(p){
   const u=x(p[0]),v=y(p[1]),col='#008476';
   line(x(min),v,u,v,col,1.2,[4,4]);line(u,y(min),u,v,col,1.2,[4,4]);
   dot(u,v,14,'#00a89226');dot(u,v,6,col,'white',2);
   ctx.font='bold 12px Consolas, monospace';
   const tag=(reader?current.epc.slice(-4)+'  ':'')+'('+xy(p)+')',tw=ctx.measureText(tag).width+18;
   const near=t&&y(t[1])<v,ty=(near&&v<h-62)||v<45?v+17:v-42;
   const tx=Math.max(4,Math.min(w-tw-4,u-tw/2));
   ctx.fillStyle='#0e3443';ctx.beginPath();ctx.roundRect(tx,ty,tw,25,5);ctx.fill();text(tag,tx+tw/2,ty+17,'center','white')
 }
 if(left>131 && p && t){
  const dx=p[0]-t[0],dy=p[1]-t[1],mid=(x(max)+w)/2+6;
  const side=Math.min(98,w-x(max)-34),scale=(side*.38)/Math.max(Math.abs(dx),Math.abs(dy),2);
  const my=h/2-5;
  ctx.font='12px "Microsoft YaHei",sans-serif';text('局部偏差',mid,my-side/2-15,'center','#456374');
  ctx.fillStyle='white';ctx.fillRect(mid-side/2,my-side/2,side,side);
  ctx.strokeStyle='#d3dfe5';ctx.strokeRect(mid-side/2,my-side/2,side,side);
  line(mid-side/2,my,mid+side/2,my,'#cddcde',1,[3,3]);line(mid,my-side/2,mid,my+side/2,'#cddcde',1,[3,3]);
  line(mid,my,mid+dx*scale,my-dy*scale,'#228977',1.7);
  dot(mid,my,5,'#fff7ef','#de7b19',2);dot(mid+dx*scale,my-dy*scale,5,'#008476','white',1.5);
  ctx.font='12px Consolas,monospace';
  for(const [i,v] of [dx,dy].entries())text((i?'ΔY ':'ΔX ')+(v>=0?'+':'')+fmt(v)+' cm',mid,my+side/2+18+i*17,'center','#3a596b')
 }
 if(left>94){
  ctx.font='12px "Microsoft YaHei",sans-serif';text('扫描平面',15,26);ctx.font='12px Consolas';text('2 × 2 m',15,44);
  if($('points').checked){dot(19,h-24,3,'#9eb6c6');text(positions.length+' 个点',28,h-20)}
 }
}
$('points').onchange=map;
function draw(){wave('rssi',1,'#008f80');wave('phase',2,'#7856ca');map()}
new ResizeObserver(draw).observe($('map'));
function render(){
 showReader();
 $('x').textContent=result?fmt(result.xy[0]):'—';$('y').textContent=result?fmt(result.xy[1]):'—';
 $('err').textContent=reader?current.epc.slice(-4):result&&current.truth?fmt(dist()):'—';
 $('refLegend').hidden=!current?.truth;
 $('ref').textContent=reader?'EPC  '+current.epc:current?.truth?'仿真真值　('+xy(current.truth)+') cm':manual?'未输入真值，仅显示预测坐标':'等待生成仿真信号';
 $('gate').textContent=result?(result.gate?'Y 轴已补偿':'长段缺读，跳过 Y 补偿'):'';
 $('pending').hidden=!!result||!!reader?.groups.some(g=>g.result);
 $('pending').textContent=reader?'等待标签定位结果':'输入信号后点击「预测坐标」';
 $('npoints').textContent=current?current.samples.length+' 条读数':'—';
 $('time').textContent=current?+current.duration.toFixed(3)+' s':'—';draw();stages()
}
function detail(title,body){
 $('detailTitle').textContent=title;$('detailBody').innerHTML=body;
 $('detailBody').querySelectorAll('a').forEach(a=>a.onclick=()=>$('detail').close());
 $('detail').showModal()
}
$('info').onclick=()=>detail('二维模型的仿真训练数据',`<p>200 个独立场景，每个场景布置 4 个虚拟标签。160 个场景用于训练，40 个场景留作测试。浅蓝点表示仿真训练位置。</p>
<p>每种信道各测试 40 条。预测接口只接收扫描时长与信号。</p>
<table><tr><th>信道</th><th>平均误差</th><th>P90</th></tr><tr><td>直达</td><td>5.22 cm</td><td>10.33 cm</td></tr><tr><td>常规</td><td>8.08 cm</td><td>16.99 cm</td></tr><tr><td>强噪声</td><td>12.08 cm</td><td>27.97 cm</td></tr><tr><td>强多径</td><td>12.65 cm</td><td>24.50 cm</td></tr></table>
<a href="#compare">查看模型结构对比 →</a>`);
function stages(){
 const f=k=>result?xy(result[k])+' cm':'待预测';
 const records=[
 ['信号预处理',current?current.samples.length+' → 64 × 8':'等待输入','按时间排列单个标签的读数，进行双角相位展开、中点对齐、插值和平滑。统一为 64 个采样点，每点 8 个通道。神经分支把双角正余弦通道置零。'],
 ['双分支预测',result?'神经网络 + 核岭':'并行计算','三组神经网络分别推理后取均值。每组使用逐通道卷积、4 点池化、两层 Transformer 和相位几何旁路。另一分支从 108 维轮廓及统计特征预测全局坐标。', [['神经分支 A','neural'],['全局核岭 B','globalXY']]],
 ['粗坐标 P',f('coarse'),'将神经分支与全局核岭的预测等权平均。根据粗坐标相对 X、Y 分界线的位置选择局部回归模型。', [['粗坐标 P','coarse']]],
 ['局部分轴校准',result?'区域 '+result.region+' · 65% / 35%':'按区域选择模型','局部 X 结合稀疏轮廓和独立统计量，局部 Y 结合稀疏轮廓和曲线形状。两轴均按 65% 粗坐标与 35% 局部坐标融合。',[['局部坐标','local'],['融合坐标','fused']]],
 ['输出 X、Y',f('xy'),'信号覆盖满足要求时，Y 坐标与距离校准器输出各占 50%。连续缺读时跳过补偿，X 保持不变。最终输出单位为厘米。',[['门控前','fused'],['最终坐标','xy']]]
 ];
 $('stages').replaceChildren();
 records.forEach(([name,value,desc,pairs],i)=>{
  const btn=document.createElement('button');btn.innerHTML='<strong><em>0'+(i+1)+'</em>'+name+'</strong><small>'+value+'</small>';
  btn.onclick=()=>detail(name,'<p>'+desc+'</p>'+(result&&pairs?'<table><tr><th>当前样本</th><th>X (cm)</th><th>Y (cm)</th></tr>'+pairs.map(([lab,k])=>'<tr><td>'+lab+'</td><td>'+fmt(result[k][0])+'</td><td>'+fmt(result[k][1])+'</td></tr>').join('')+'</table>':'')+'<p>'+value+'</p><a href="#flow">查看完整流程图 →</a>');
  $('stages').append(btn)
 })
}
let zoom=1, drag=null;
const frame=$('frame'),fig=$('fig'),box=document.querySelector('.diagram');
function fit(z=1,where=null){
 if(!fig.naturalWidth||!frame.clientWidth)return;
 const base=Math.min(frame.clientWidth-12,(frame.clientHeight-12)*fig.naturalWidth/fig.naturalHeight);
 const px=where?.[0]??frame.clientWidth/2,py=where?.[1]??frame.clientHeight/2;
 const ux=(frame.scrollLeft+px-fig.offsetLeft+frame.offsetLeft)/(fig.clientWidth||1),uy=(frame.scrollTop+py-fig.offsetTop+frame.offsetTop)/(fig.clientHeight||1);
 zoom=Math.min(5,Math.max(1,z));
 fig.style.width=(base*zoom)+'px';
 fig.style.marginTop=Math.max(0,(frame.clientHeight-fig.clientHeight)/2)+'px';
 frame.classList.toggle('big',zoom>1);$('fit').textContent=zoom===1?'适应窗口':Math.round(zoom*100)+'% · 还原';
 $('minus').disabled=zoom===1;$('plus').disabled=zoom===5;
 frame.scrollLeft=zoom===1?0:Math.max(0,ux*fig.clientWidth-px);frame.scrollTop=zoom===1?0:Math.max(0,uy*fig.clientHeight-py);
}
fig.onload=()=>fit();$('fit').onclick=()=>fit();$('plus').onclick=()=>fit(zoom*1.4);$('minus').onclick=()=>fit(zoom/1.4);
fig.onclick=e=>{if(drag?.moved)return;const r=frame.getBoundingClientRect();fit(zoom===1?2:1,[e.clientX-r.left,e.clientY-r.top])};
frame.onpointerdown=e=>{drag=null;if(zoom===1||e.pointerType!=='mouse'||e.target!==fig)return;drag={x:e.clientX,y:e.clientY,l:frame.scrollLeft,t:frame.scrollTop};fig.setPointerCapture(e.pointerId)};
frame.onpointermove=e=>{if(!drag||!e.buttons)return;let dx=drag.x-e.clientX,dy=drag.y-e.clientY;if(Math.abs(dx)+Math.abs(dy)>3)drag.moved=true;frame.scrollLeft=drag.l+dx;frame.scrollTop=drag.t+dy};
$('full').onclick=async()=>{if(document.fullscreenElement)await document.exitFullscreen();else if(box.classList.contains('expanded'))box.classList.remove('expanded');else try{await box.requestFullscreen()}catch{box.classList.add('expanded')}};
window.addEventListener('keydown',e=>{if(e.key==='Escape')box.classList.remove('expanded')});
new ResizeObserver(()=>fit(zoom)).observe(frame);
$('showFlow').onclick=()=>location.hash='flow';$('showCompare').onclick=()=>location.hash='compare';
function view(){
 const page=['#flow','#compare'].includes(location.hash)?location.hash.slice(1):'predict';
 const doc=page!=='predict',cmp=page==='compare';
 $('predict').hidden=doc;$('docs').hidden=!doc;
 all('nav a').forEach(a=>a.classList.toggle('active',a.dataset.view===page));
 if(!doc){draw();window.scrollTo(0,0);return}
 $('docTitle').textContent=cmp?'Transformer 结构对比':'单天线 RFID 分轴定位流程';
 $('intro').textContent=cmp?'对照原始 Transformer、项目标准基线与定制 RFID 神经分支。点击图中任意位置放大。':'从单标签扫描到连续坐标。红框标出 Transformer 编码器，点击图片可放大查看。';
 $('showCompare').classList.toggle('active',cmp);$('showFlow').classList.toggle('active',!cmp);
 const path=cmp?'compare.png':'axis.png';
 $('saveFig').href=path;$('saveFig').download=cmp?'Transformer结构对比.png':'RFID分轴定位流程.png';
 zoom=1;fig.alt=$('docTitle').textContent;fig.src=path;
 $('readout').innerHTML=cmp?`<section><h2>仿真测试集上的预测误差</h2>
<table><tr><th>方法</th><th>平均误差</th><th>P90</th></tr>
<tr><td>标准 Transformer</td><td>13.35 cm</td><td>27.11 cm</td></tr>
<tr><td>定制神经分支</td><td>12.39 cm</td><td>29.15 cm</td></tr>
<tr><td>全局核岭</td><td>9.11 cm</td><td>19.36 cm</td></tr>
<tr><td>完整分轴模型</td><td>9.51 cm</td><td>21.29 cm</td></tr></table>
<p>同一组 160 条仿真测试序列。完整模型较标准 Transformer 平均误差低 3.84 cm，全局核岭单独使用时平均误差最低。</p></section>`:
 `<section class="text"><div><h3>01　从仿真数据学习</h3><p>160 个训练场景、640 条仿真标签扫描。训练目标是箱底中心的 X、Y 坐标。</p></div><div><h3>02　同一信号，两条分支</h3><p>定制 Transformer 提取局部时序和相位几何信息，全局核岭拟合整趟扫描轮廓。两路等权产生粗坐标。</p></div><div><h3>03　分轴校准后输出</h3><p>按粗坐标选择区域，独立修正横向与纵深方向。信号有长段缺失时跳过 Y 轴补偿。</p></div></section>`;
 window.scrollTo(0,0)
}
window.addEventListener('hashchange',()=>{if(location.hash==='#predict'){box.classList.remove('expanded');if(document.fullscreenElement)document.exitFullscreen()}view()});view();
fetch('/positions').then(r=>r.json()).then(j=>{positions=j;map()}).catch(()=>{$('points').checked=false;$('points').disabled=true});
generate(true);

