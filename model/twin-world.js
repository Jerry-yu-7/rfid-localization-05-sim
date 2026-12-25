import * as T from './three.module.min.js';
const V=(x,y,z)=>new T.Vector3(x,y,z),P=([x,y,z])=>V((110-x)/100,z/100,(90-y)/100);
export function initWorld(host,pins,select){
 const renderer=new T.WebGLRenderer({alpha:true,antialias:true,powerPreference:'high-performance'});
 renderer.setPixelRatio(Math.min(1.6,devicePixelRatio));host.append(renderer.domElement);
 const scene=new T.Scene(),camera=new T.PerspectiveCamera(39,1,.03,32);
 scene.fog=new T.FogExp2(0x0a1030,.134);
 const unit=new T.BoxGeometry(),materials=new Map(),ray=new T.Raycaster(),pointer=new T.Vector2();
 const neon=c=>new T.MeshBasicMaterial({color:c,toneMapped:false});
 function mat(c){if(!materials.has(c))materials.set(c,new T.MeshStandardMaterial({color:c,roughness:.43,metalness:.48}));return materials.get(c)}
 const cyan=neon(0x45fffd),blue=neon(0x458cff),pink=neon(0xff53bb),purple=neon(0xba72ff),white=neon(0xe1efff),amber=neon(0xffb057);
 const steel=mat(0x57789c),dark=mat(0x141f38),black=mat(0x080e1c),silver=mat(0x94adcc);
 const mesh=(parent,geometry,material,pos)=>{const o=new T.Mesh(geometry,material);o.position.copy(pos);parent.add(o);return o};
 function box(parent,m,x,y,z,w,h,d){const o=mesh(parent,unit,m,V(x,y,z));o.scale.set(w,h,d);return o}
 function group(parent,x=0,y=0,z=0){const o=new T.Group();o.position.set(x,y,z);parent.add(o);return o}
 function line(parent,c,v,opacity=.7){
  const l=new T.Line(new T.BufferGeometry().setFromPoints(v),new T.LineBasicMaterial({color:c,opacity,transparent:true}));
  parent.add(l);return l;
 }
 const canvas=document.createElement('canvas');canvas.width=canvas.height=96;
 const ctx=canvas.getContext('2d'),grad=ctx.createRadialGradient(48,48,0,48,48,48);
 for(const [r,a] of [[0,1],[.15,.65],[.4,.18],[1,0]])grad.addColorStop(r,'rgba(255,255,255,'+a+')');
 ctx.fillStyle=grad;ctx.fillRect(0,0,96,96);const tex=new T.CanvasTexture(canvas);
 function glow(parent,c,x,y,z,w,h,opacity=.66){
  const s=new T.Sprite(new T.SpriteMaterial({map:tex,color:c,transparent:true,depthWrite:false,blending:T.AdditiveBlending,opacity}));
  s.position.set(x,y,z);s.scale.set(w,h,1);parent.add(s);return s;
 }
 function strip(parent,c,x,y,z,w,h,d=.006){
  box(parent,c,x,y,z,w,h,d);
  if(w>=h)glow(parent,c.color,x,y,z+.008,w*1.36,h*13,.47);
  else glow(parent,c.color,x,y,z+.008,w*12,h*1.32,.46);
 }
 function textPlate(parent,s,x,y,z,w,h,color='#b8eaff'){
  const t=document.createElement('canvas');t.width=320;t.height=80;const a=t.getContext('2d');
  a.fillStyle='#09182d';a.fillRect(0,0,320,80);a.fillStyle=color;a.font='bold 53px Consolas,monospace';a.textBaseline='middle';a.textAlign='center';a.fillText(s,160,42);
  const map=new T.CanvasTexture(t);map.colorSpace=T.SRGBColorSpace;
  mesh(parent,new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({map}),V(x,y,z));
 }
 function mergeBoxes(parent){
  parent.updateWorldMatrix(true,true);const inv=parent.matrixWorld.clone().invert(),buckets=new Map();
  parent.traverse(o=>{if(o.geometry!==unit||o.isInstancedMesh)return;if(!buckets.has(o.material))buckets.set(o.material,[]);buckets.get(o.material).push(o)});
  for(const [material,parts] of buckets){
   if(parts.length<2)continue;
   const g=new T.InstancedMesh(unit,material,parts.length);
   parts.forEach((o,i)=>{g.setMatrixAt(i,new T.Matrix4().multiplyMatrices(inv,o.matrixWorld));o.removeFromParent()});parent.add(g)
  }
 }
 function clear(g){
  g.traverse(o=>{
   if(o.isInstancedMesh)o.dispose();
   if(o.geometry&&o.geometry!==unit&&!o.isSprite)o.geometry.dispose();
   if(o.isSprite||o.isLine||o.material?.map&&o.material.map!==tex||o.material?.isShaderMaterial){
    if(o.material.map&&o.material.map!==tex)o.material.map.dispose();
    o.material.dispose()
   }
  });g.clear()
 }
 scene.add(new T.HemisphereLight(0xb8e0ff,0x384579,2.4));
 const key=new T.DirectionalLight(0xbbddff,2.3);key.position.set(3,5,3);scene.add(key);
 function point(c,x,y,z,p){const l=new T.PointLight(c,p,5);l.position.set(x,y,z);scene.add(l);return l}
 point(0x2abeff,-1.5,1.7,1,3.9);point(0xac47ff,1.8,1.7,.1,4);point(0x256eff,0,1.6,-.65,3.3);
 const env=group(scene);
 box(env,mat(0x081128),0,-.145,0,30,.10,24);
 const grid=new T.GridHelper(18,90,0x3764a6,0x194372);grid.material.transparent=true;grid.material.opacity=.5;grid.position.y=-.089;env.add(grid);
 for(let i=-5;i<=5;i++){
  const unit=group(env,i*1.2,0,-2.8);
  box(unit,dark,0,1,0,1.187,3,.10);
  for(let k=0;k<6;k++){
   const h=.11+k*.36;
   box(unit,black,0,h,.1,1.17,.26,.23);
   box(unit,steel,0,h-.145,.2,1.17,.02,.018);
   box(unit,i%2?blue:purple,0,h-.125,.22,1.13,.006,.013);
   for(let j=0;j<5;j++){
    box(unit,mat(0x253955),-.462+j*.23,h,.226,.19,.19,.03);
    box(unit,j%3?blue:pink,-.46+j*.23,h,.242,.047,.007,.01);
   }
  }
 }
 for(const s of [-1,1]){
  for(let j=0;j<4;j++){
   const x=s*(2.0+j*.86),z=-1.3+j*.1;
   box(env,steel,x,.8,z,.09,2.1,.1);
   strip(env,j%2?purple:blue,x,.9,z+.057,.015,1.8);
   box(env,dark,x,-.055,.15,.36,.05,5);
   box(env,blue,x,-.022,.15,.01,.006,4.95);
  }
 }
 box(env,black,0,-.055,0,2.72,.08,2.41);
 box(env,mat(0x233654),0,-.024,0,2.6,.05,2.30);
 for(let i=-11;i<=11;i++){
  line(env,0x497fac,[V(-1.272,.003,i*.1),V(1.272,.003,i*.1)],.34);
  line(env,0x497fac,[V(i*.1,.003,-1.1),V(i*.1,.003,1.1)],.34);
 }
 for(const s of [-1,1]){
  strip(env,s>0?cyan:purple,0,-.012,s*1.154,2.59,.009);
  box(env,cyan,s*1.28,.001,0,.007,.007,2.29);
  for(let k=0;k<10;k++){
   const o=box(env,amber,s*(.39+k*.056),.009,1.065,.025,.005,.09);o.rotation.y=-.45
  }
 }
 mergeBoxes(env);
 // A single motorized antenna rides the horizontal rail. Both end lifts move together.
 const shelves=group(scene),gantry=group(scene),bridge=group(scene),car=group(scene),markers=group(scene);
 const beamMat=new T.ShaderMaterial({transparent:true,depthWrite:false,side:T.DoubleSide,blending:T.AdditiveBlending,
 uniforms:{u:{value:0}},vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
 fragmentShader:'varying vec2 v;uniform float u;void main(){float z=1.-v.y;float ring=pow(max(0.,cos(z*33.-u*7.)),18.);float a=(.1+.68*ring)*pow(v.y,.65);gl_FragColor=vec4(.05,.8,1.,a);}'});
 const beam=mesh(car,new T.ConeGeometry(.65,1.27,52,1,true),beamMat,V(0,0,-.69));beam.rotation.x=Math.PI/2;beam.scale.z=.6;
 const antennaLight=point(0x00ffe8,0,0,0,.85);
 box(car,dark,0,0,.032,.195,.21,.14);box(car,silver,0,0,-.05,.197,.19,.035);
 box(car,black,0,0,.11,.154,.157,.035);box(car,steel,0,0,.133,.12,.097,.018);
 for(let i=-1;i<=1;i++)strip(car,cyan,0,i*.024,.15,.082,.007);
 for(const s of [-1,1]){
  box(car,steel,s*.097,0,.06,.035,.172,.154);
  strip(car,cyan,s*.098,0,.14,.012,.132);
  box(car,dark,0,s*.113,.01,.24,.034,.101);
 }
 glow(car,0x27faff,0,0,.15,.45,.38,.55);
 const focus=group(scene),dot=glow(scene,0x33ffff,0,0,0,.17,.17,1);
 const link=line(scene,0x4afefe,[V(0,0,0),V(1,1,1)],.68);
 const selectedBox=new T.Box3Helper(new T.Box3(),0x57fffb);scene.add(selectedBox);
 const label=document.createElement('div');label.className='pin';pins.append(label);
 let bins=[],cfg={},picked=0, currentView='persp',layerH=1,mid=.65;
 const state={a:.42,b:.29,r:4.04,o:V(0,.68,.20)},target={...state,o:state.o.clone()};
 function camMode(k){
  currentView=k;target.a=k==='persp'?.39:0;target.b=k==='aerial'?1.546:k==='straight'?.017:.30;
  target.r=(k==='aerial'?4.36:k==='straight'?3.82:4.02)+Math.max(0,layerH-1.34)*1.74;
  target.o.set(0,Math.max(.69,mid),k==='aerial'?.12:.18);
 }
 function center(){
  if(!bins[picked])return;
  target.o.copy(bins[picked].position);target.a=.26;target.b=.16;target.r=1.8;
 }
 function rebuild(tags,config){
  for(const b of bins)b.hit.material.dispose();
  transition=0;prevProgress=0;
  clear(shelves);clear(gantry);clear(bridge);bins=[];cfg=config;
  const rackWidth=2.10/cfg.racks, shelfHeight=cfg.gap/100;
  layerH=.27+cfg.levels*shelfHeight;mid=layerH*.47;
  for(let r=0;r<cfg.racks;r++){
   const all=tags.filter(t=>t.rack===r);
   const z=P([0,all.reduce((s,t)=>s+t.truth[1],0)/all.length,0]).z;
   const rack=group(shelves,(r+.5)*rackWidth-1.05,0,z);
   const railHue=r%2?purple:blue;
   for(const a of [-1,1])for(const b of [-1,1]){
    const x=a*(rackWidth/2-.023),d=b*.219;
    box(rack,steel,x,layerH*.5,d,.029,layerH,.035);
    box(rack,dark,x,layerH*.5,d+.021,.013,layerH,.012);
    box(rack,silver,x,.033,d,.063,.064,.07);
    if(b===1)strip(rack,railHue,x,layerH/2,d+.029,.006,layerH-.035);
   }
   for(let l=0;l<=cfg.levels;l++){
    const y=l===cfg.levels?layerH:.174+l*shelfHeight;
    box(rack,steel,0,y,0,rackWidth-.034,.034,.453);
    box(rack,black,0,y,.225,rackWidth-.035,.031,.025);
    strip(rack,railHue,0,y,.246,rackWidth-.066,.012);
    glow(rack,railHue.color,0,y,.254,rackWidth*1.35,.16,.82);
    for(let k=0;k<7;k++)box(rack,dark,0,y+.017,-.174+.054*k,rackWidth-.069,.004,.011);
   }
   const name=String.fromCharCode(65+r);
   textPlate(rack,'RACK '+name,0,layerH+.053,.204,.286,.068);
   for(const a of [-1,1])glow(rack,railHue.color,a*(rackWidth/2-.024),layerH,.26,.18,.18,.77);
  }
  const rail=cfg.rail/100;
  for(const s of [-1,1]){
   const x=s*(rail/2+.13);
   box(gantry,black,x,.045,.9,.19,.1,.22);box(gantry,steel,x,.095,.9,.152,.05,.17);
   box(gantry,dark,x,.87,.9,.068,1.58,.083);
   box(gantry,silver,x,.892,.946,.046,1.56,.016);
   strip(gantry,cyan,x,.88,.959,.013,1.51);
   glow(gantry,0x06edff,x,.88,.974,.108,1.76,.8);
   for(let i=0;i<=37;i++)box(gantry,i%5?dark:white,x-.022,.15+i*.04,.961,i%5?.009:.02,.005,.005);
   box(gantry,steel,x,1.70,.9,.12,.09,.14);
   box(gantry,black,x,1.75,.9,.11,.024,.10);
   strip(gantry,pink,x,1.726,.974,.08,.011);
   glow(gantry,0xf944fc,x,1.735,.978,.2,.16,.7);
   box(bridge,steel,x,0,0,.105,.14,.14);box(bridge,black,x,0,.084,.084,.104,.031);
   strip(bridge,purple,x,0,.103,.056,.012);
  }
  box(bridge,dark,0,0,0,rail+.26,.091,.08);
  for(const s of [-1,1]){
   box(bridge,silver,0,s*.046,0,rail+.23,.017,.106);
   strip(bridge,cyan,0,s*.045,.057,rail+.19,.005);
  }
  for(let i=0;i<cfg.rail/2;i++)box(bridge,i%5?steel:white,-rail/2+i*.02,.003,.047,.004,i%5?.012:.028,.008);
  mergeBoxes(bridge);mergeBoxes(shelves);mergeBoxes(gantry);
  for(const [id,t] of tags.entries()){
   const g=group(shelves);g.position.copy(P(t.truth));g.userData.id=id;
   const w=Math.min(.34,(rackWidth-.09)/cfg.per*.79),h=.207,d=.26;
   box(g,mat([0x256579,0x475789,0x324d80,0x326c88][(t.rack+t.level)%4]),0,0,0,w,h,d);
   for(const s of [-1,1]){
    box(g,steel,0,s*.091,0,w*1.03,.024,d*1.035);
    box(g,black,s*w*.455,-.004,.132,w*.064,.15,.014);
    box(g,dark,s*w*.39,0,0,w*.035,h*1.018,d*1.09);
    box(g,black,s*w*.5,0,0,.006,.05,.093);
   }
    box(g,black,0,.033,.138,w*.52,.046,.009);
    box(g,t.rack%2?pink:cyan,0,.084,.139,w*.91,.006,.004);
   box(g,silver,0,.045,.145,w*.36,.009,.004);
   box(g,white,0,-.035,.14,w*.51,.047,.006);
   for(let k=0;k<11;k++)box(g,black,(k-5)*w*.04,-.034,.145,w*(k%3?.013:.026),.031,.003);
   box(g,cyan,w*.31,.045,.144,.011,.011,.008);
    const hit=box(g,new T.MeshBasicMaterial({visible:false}),0,0,0,w+.018,h,d+.04);
   hit.userData.id=id;
   bins.push({position:g.position,hit,w,t});
  }
  mergeBoxes(shelves);
  camMode('persp');drawResults(tags);
 }
 function drawResults(tags){
  clear(markers);
  for(const [i,t] of tags.entries()){
   if(!t.xyz)continue;
   const a=P(t.truth),b=P(t.xyz),c=t.error>=10?amber:pink;
   a.z+=.165;b.z+=.165;
   const ref=mesh(markers,new T.SphereGeometry(.012,10,8),cyan,a);ref.userData.id=i;
   line(markers,c.color,[a,b],.86);
   const d=mesh(markers,new T.OctahedronGeometry(.024),c,b);
   glow(markers,c.color,b.x,b.y,b.z,.115,.115,.9);
   markers.children.slice(-3).forEach(o=>o.userData.id=i)
  }
 }
 // Project a marker over the selected box; hit targets remain the individual volumes.
 const dom=renderer.domElement;
 const resize=()=>{let w=host.clientWidth,h=host.clientHeight;if(!w||!h)return;renderer.setSize(w,h,false);camera.aspect=w/h;camera.fov=w/h<1.29?Math.min(69,43*1.26/(w/h)):39;camera.updateProjectionMatrix()};
 new ResizeObserver(resize).observe(host);resize();
 let drag,transition=0,prevProgress=0;
 function find(e){
  const r=dom.getBoundingClientRect();
  pointer.set(2*(e.clientX-r.left)/r.width-1,1-2*(e.clientY-r.top)/r.height);
  ray.setFromCamera(pointer,camera);
  return ray.intersectObjects(bins.map(b=>b.hit),false)[0]?.object.userData.id;
 }
 dom.onpointerdown=e=>{dom.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY,0]};
 dom.onpointermove=e=>{
  if(!drag){dom.style.cursor=find(e)!=null?'pointer':'grab';return}
  const dx=e.clientX-drag[0],dy=e.clientY-drag[1];drag=[e.clientX,e.clientY,drag[2]+Math.abs(dx)+Math.abs(dy)];
  if(drag[2]>5){target.a-=dx*.005;target.b=Math.max(.015,Math.min(1.56,target.b+dy*.005))}
 };
 dom.onpointerup=e=>{if(drag?.[2]<7){const i=find(e);if(i!=null)select(i)}drag=null};
 dom.onpointercancel=()=>drag=null;
 dom.addEventListener('wheel',e=>{e.preventDefault();target.r=Math.max(1.27,Math.min(8.5,target.r*Math.exp(e.deltaY*.001)))},{passive:false});
 function update(now,progress,i,running){
  picked=i;const b=bins[i];if(!b)return;
  for(const k of ['a','b','r'])state[k]+=(target[k]-state[k])*.16;
  state.o.lerp(target.o,.16);const {a,b:angle,r,o}=state;
  camera.position.set(o.x+r*Math.cos(angle)*Math.sin(a),o.y+r*Math.sin(angle),o.z+r*Math.cos(angle)*Math.cos(a));camera.lookAt(o);camera.updateMatrixWorld();
  const high=progress>=.5;
  const u=2*progress-(high?1:0);
  let x=cfg.rail/100*(u-.5),y=high?1.55:.45;
  if(running&&prevProgress<.5&&prevProgress>.46&&high)transition=now;
  prevProgress=progress;
  if(running&&transition&&now-transition<920&&high){
   const v=(now-transition)/920,s=v*v*(3-2*v);
   x=cfg.rail/200*(1-s)+x*s;y=.45+1.10*s;
   beam.visible=false;link.visible=false;
  }else{beam.visible=true;link.visible=true}
  bridge.position.set(0,y,.9);car.position.set(x,y,.9);antennaLight.position.set(x,y,.7);
  beamMat.uniforms.u.value=now/1000;
  dot.visible=running&&beam.visible&&gantry.visible;
  link.visible=link.visible&&gantry.visible;
  const prev=b.position.clone();prev.z+=.158;
  dot.position.lerpVectors(prev,car.position,(now/570)%1);
  link.geometry.setFromPoints([prev,car.position]);link.geometry.computeBoundingSphere();
  const d=V(b.w/2+.018,.116,.152);
  selectedBox.box.min.copy(b.position).sub(d);selectedBox.box.max.copy(b.position).add(d);
  const tag=b.position.clone();tag.y+=.20;tag.z+=.145;tag.project(camera);
  label.textContent=b.t.name;label.style.left=(tag.x*.5+.5)*100+'%';label.style.top=(.5-tag.y*.5)*100+'%';
  label.hidden=tag.z>1||Math.abs(tag.x)>.94||Math.abs(tag.y)>.89;
  for(const child of markers.children)child.visible=child.userData.id===picked||tagsBad(child.userData.id);
  renderer.render(scene,camera);
 }
 function tagsBad(i){return bins[i]?.t.error>=10}
 function toggleRail(v){gantry.visible=bridge.visible=car.visible=antennaLight.visible=v}
 return {update,rebuild,drawResults,camMode,center,toggleRail};
}
