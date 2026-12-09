/**
 * 小琉球 3D 互動旅遊手冊：主程式（Three.js 場景、圖層、路線、UI）
 * 資料在 ./data.js；章節編號與 CLAUDE.md 的架構說明對應。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';

import { CONFIG, COASTLINE, DAY_COLORS, SPOTS, ITINERARY, ROADS } from './data.js';

/* =====================================================================
 * 2. 工具
 * ===================================================================== */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clamp = (v,a,b) => Math.max(a, Math.min(b, v));
const sstep = (a,b,x) => { const t = clamp((x-a)/(b-a),0,1); return t*t*(3-2*t); };
const M_LAT = 110574, M_LON = 111320 * Math.cos(CONFIG.ORIGIN.lat * Math.PI / 180);
const toLocal = (lat,lon) => ({ x:(lon-CONFIG.ORIGIN.lon)*M_LON/CONFIG.UNIT_M, z:-(lat-CONFIG.ORIGIN.lat)*M_LAT/CONFIG.UNIT_M });
const toLatLon = (x,z) => ({ lat: CONFIG.ORIGIN.lat - z*CONFIG.UNIT_M/M_LAT, lon: CONFIG.ORIGIN.lon + x*CONFIG.UNIT_M/M_LON });
const toMainland = (lat,lon) => { const c=CONFIG.MAINLAND_CENTER, k=CONFIG.MAINLAND_SCALE;
  return { x: CONFIG.MAINLAND_ANCHOR.x + (lon-c.lon)*M_LON/CONFIG.UNIT_M*k, z: CONFIG.MAINLAND_ANCHOR.z - (lat-c.lat)*M_LAT/CONFIG.UNIT_M*k }; };
function hash(x,y){ const s=Math.sin(x*127.1+y*311.7)*43758.5453; return s-Math.floor(s); }
function vnoise(x,y){ const xi=Math.floor(x),yi=Math.floor(y),xf=x-xi,yf=y-yi,u=xf*xf*(3-2*xf),v=yf*yf*(3-2*yf);
  const a=hash(xi,yi),b=hash(xi+1,yi),c=hash(xi,yi+1),d=hash(xi+1,yi+1); return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v; }
function fbm(x,y){ let s=0,a=.5,f=1; for(let i=0;i<4;i++){ s+=a*vnoise(x*f,y*f); f*=2; a*=.5; } return s; }
const commonsUrl = n => 'https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(n) + '?width=1280';
const commonsPage = n => 'https://commons.wikimedia.org/wiki/File:' + encodeURIComponent(n.replace(/ /g,'_'));
function toast(msg){ const t=$('#toast'); t.textContent=msg; t.classList.add('show'); clearTimeout(toast._t); toast._t=setTimeout(()=>t.classList.remove('show'),2800); }
function placeholder(spot,i,caption){
  const pal=[['#0b2a4a','#36c5c9'],['#ff7a59','#ffd29e'],['#173f6b','#f3e9d7']][i%3];
  let holes=''; for(let x=20;x<1200;x+=60) holes+=`<rect x="${x}" y="22" width="28" height="26" rx="5" fill="#2b2b2b"/><rect x="${x}" y="752" width="28" height="26" rx="5" fill="#2b2b2b"/>`;
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${pal[0]}"/><stop offset="1" stop-color="${pal[1]}"/></linearGradient></defs><rect width="1200" height="800" fill="#111"/>${holes}<rect x="0" y="70" width="1200" height="660" fill="url(#g)"/><text x="600" y="385" text-anchor="middle" font-family="sans-serif" font-size="64" font-weight="700" fill="#fff">${esc(spot.name)}</text><text x="600" y="450" text-anchor="middle" font-family="sans-serif" font-size="28" fill="rgba(255,255,255,.85)">${esc(caption||'還沒有授權照片，按「更多照片」看網路圖片')}</text></svg>`;
  return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
}

/* =====================================================================
 * 3. 狀態
 * ===================================================================== */
const spotById = Object.fromEntries(SPOTS.map(s=>[s.id,s]));
const clone = o => JSON.parse(JSON.stringify(o));
function loadDays(){
  try { const raw=localStorage.getItem(CONFIG.STORAGE_KEY); if(raw){ const d=JSON.parse(raw);
    if(Array.isArray(d)&&d.length===ITINERARY.length&&d.every(x=>Array.isArray(x.stops)&&x.stops.every(st=>spotById[st.s]))) return d; } } catch(e){}
  return clone(ITINERARY);
}
const state = { days: loadDays(), active: -1, cursor: 0, hovered: null, mode: 'art', layer: 'art', vex: CONFIG.V_EXAG, sculpt: true };   // active -1 = 地圖總覽
function save(){ try{ localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify(state.days)); }catch(e){} }
const day = () => state.days[state.active];
const isOverview = () => state.active < 0;
const usedAnywhere = () => new Set(state.days.flatMap(d=>d.stops.map(st=>st.s)));

/* =====================================================================
 * 4. 場景
 * ===================================================================== */
const canvas=$('#scene');
const renderer=new THREE.WebGLRenderer({ canvas, antialias:true });
renderer.setPixelRatio(Math.min(devicePixelRatio,2)); renderer.setSize(innerWidth,innerHeight);
renderer.shadowMap.enabled=true; renderer.shadowMap.type=THREE.PCFSoftShadowMap;
renderer.toneMapping=THREE.ACESFilmicToneMapping; renderer.toneMappingExposure=1.05;
const labelRenderer=new CSS2DRenderer({ element:$('#labels') }); labelRenderer.setSize(innerWidth,innerHeight);
const scene=new THREE.Scene(); const FOG=new THREE.Color(0xcfe6ee); scene.fog=new THREE.Fog(FOG,900,3400);
const camera=new THREE.PerspectiveCamera(45,innerWidth/innerHeight,.5,9000); camera.position.set(-60,320,400);
const controls=new OrbitControls(camera,canvas);
controls.enableDamping=true; controls.dampingFactor=.08; controls.maxPolarAngle=1.38; controls.minDistance=12; controls.maxDistance=1600;
controls.screenSpacePanning=false; controls.touches={ ONE:THREE.TOUCH.ROTATE, TWO:THREE.TOUCH.DOLLY_PAN };
const SUN_DIR=new THREE.Vector3(-.62,.55,.56).normalize();
const hemi=new THREE.HemisphereLight(0xdff3ff,0x2b4a3a,.9); scene.add(hemi);
const sun=new THREE.DirectionalLight(0xfff1dc,2.1); sun.position.copy(SUN_DIR).multiplyScalar(500); sun.castShadow=true; sun.shadow.mapSize.set(2048,2048);
Object.assign(sun.shadow.camera,{left:-260,right:260,top:260,bottom:-260,near:50,far:1300}); sun.shadow.bias=-.0005; scene.add(sun);
scene.add(new THREE.Mesh(new THREE.SphereGeometry(4200,32,16), new THREE.ShaderMaterial({ side:THREE.BackSide, depthWrite:false, fog:false,
  uniforms:{ top:{value:new THREE.Color(0x2f6fb8)}, mid:{value:new THREE.Color(0x9fd0e6)}, bot:{value:FOG} },
  vertexShader:`varying vec3 vP; void main(){ vP=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader:`uniform vec3 top,mid,bot; varying vec3 vP; void main(){ float h=vP.y; vec3 c=h>.08?mix(mid,top,smoothstep(.08,.65,h)):mix(bot,mid,smoothstep(-.05,.08,h)); gl_FragColor=vec4(c,1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }` })));

/* ---------- 4-1 海岸線、距離場（插畫與衛星模式共用，可重算） ---------- */
let POLY=[], coastSmooth=[], cen=new THREE.Vector3();
function setCoastFromLatLon(list){
  const raw=list.map(([la,lo])=>{ const p=toLocal(la,lo); return new THREE.Vector3(p.x,0,p.z); });
  const c=new THREE.CatmullRomCurve3(raw,true,'centripetal'); coastSmooth=c.getSpacedPoints(240); coastSmooth.pop();
  cen=coastSmooth.reduce((a,p)=>a.add(p),new THREE.Vector3()).multiplyScalar(1/coastSmooth.length);
  POLY=coastSmooth.map(p=>{ const d=p.clone().sub(cen).setY(0).normalize(), j=(fbm(p.x*.06+7,p.z*.06-3)-.47)*6; return { x:p.x+d.x*j, z:p.z+d.z*j }; });
}
function setCoastFromLocal(pts){ coastSmooth=pts.map(p=>new THREE.Vector3(p.x,0,p.z)); cen=coastSmooth.reduce((a,p)=>a.add(p),new THREE.Vector3()).multiplyScalar(1/coastSmooth.length); POLY=pts.map(p=>({x:p.x,z:p.z})); }
function polySDF(x,z){ let inside=false, md=Infinity; const n=POLY.length;
  for(let i=0,j=n-1;i<n;j=i++){ const a=POLY[i], b=POLY[j];
    if(((a.z>z)!==(b.z>z)) && (x<(b.x-a.x)*(z-a.z)/(b.z-a.z)+a.x)) inside=!inside;
    const dx=b.x-a.x, dz=b.z-a.z, t=clamp(((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz),0,1), ex=a.x+dx*t-x, ez=a.z+dz*t-z, d=ex*ex+ez*ez; if(d<md) md=d; }
  return inside?Math.sqrt(md):-Math.sqrt(md); }
const G_MIN=-260, G_SIZE=520, G_N=261, G_STEP=G_SIZE/(G_N-1);
const SDF=new Float32Array(G_N*G_N);
const sdfTexData=new Uint8Array(G_N*G_N*4);
const sdfTex=new THREE.DataTexture(sdfTexData,G_N,G_N,THREE.RGBAFormat); sdfTex.magFilter=sdfTex.minFilter=THREE.LinearFilter;
function computeSDF(){
  for(let j=0;j<G_N;j++) for(let i=0;i<G_N;i++) SDF[j*G_N+i]=polySDF(G_MIN+i*G_STEP, G_MIN+j*G_STEP);
  for(let k=0;k<G_N*G_N;k++){ const v=Math.round(clamp(-SDF[k]/45,0,1)*255); sdfTexData[k*4]=sdfTexData[k*4+1]=sdfTexData[k*4+2]=v; sdfTexData[k*4+3]=255; }
  sdfTex.needsUpdate=true;
}
function sdfAt(x,z){ const fx=(x-G_MIN)/G_STEP, fz=(z-G_MIN)/G_STEP; if(fx<0||fz<0||fx>=G_N-1||fz>=G_N-1) return -999;
  const i=Math.floor(fx), j=Math.floor(fz), tx=fx-i, tz=fz-j, k=j*G_N+i;
  return (SDF[k]*(1-tx)+SDF[k+1]*tx)*(1-tz)+(SDF[k+G_N]*(1-tx)+SDF[k+G_N+1]*tx)*tz; }

/* ---------- 4-2 高度：插畫（程序化）或衛星（真實 DEM） ---------- */
let DEM=null; let modelRoot=null; const downRay=new THREE.Raycaster();
function procHeight(x,z){ const d=sdfAt(x,z), n=fbm(x*.018+3.1,z*.018-1.7);
  if(d>=0){ const cliff=sstep(0,2.5,d), plat=sstep(4,70,d); return .6+cliff*1.6+plat*(8+n*7)+n*1.2*cliff; }
  const t=sstep(0,40,-d); return -.5-t*7+(n-.45)*1.2*(1-t); }
function demMeters(lat,lon){ const D=DEM, fx=(lon2tx(lon,D.z)-D.x0)*256, fy=(lat2ty(lat,D.z)-D.y0)*256;
  if(fx<0||fy<0||fx>=D.w-1||fy>=D.h-1) return -20; const i=Math.floor(fx), j=Math.floor(fy), tx=fx-i, ty=fy-j, k=j*D.w+i, h=D.h_;
  return (h[k]*(1-tx)+h[k+1]*tx)*(1-ty)+(h[k+D.w]*(1-tx)+h[k+D.w+1]*tx)*ty; }
function heightAt(x,z){
  if(modelRoot){ downRay.set(new THREE.Vector3(x,500,z),new THREE.Vector3(0,-1,0)); const h=downRay.intersectObject(modelRoot,true)[0]; return h?h.point.y:0; }
  if(state.mode!=='art' && DEM){ const ll=toLatLon(x,z), m=demMeters(ll.lat,ll.lon), ex=state.mode==='g3d'?1:state.vex; return m>.6 ? .35+m*ex/CONFIG.UNIT_M : -.9; }
  return procHeight(x,z);
}

/* ---------- 4-3 插畫地形 ---------- */
const terrainGeo=new THREE.PlaneGeometry(480,480,240,240); terrainGeo.rotateX(-Math.PI/2);
const terrain=new THREE.Mesh(terrainGeo,new THREE.MeshStandardMaterial({ vertexColors:true, roughness:.95 })); terrain.receiveShadow=terrain.castShadow=true; scene.add(terrain);
function buildArtTerrain(){
  const pos=terrainGeo.attributes.position, col=new Float32Array(pos.count*3);
  const cSand=new THREE.Color(0xefe3c4),cDry=new THREE.Color(0xc9bd8a),cGreen=new THREE.Color(0x6f9a4e),cDeepG=new THREE.Color(0x4a7a3c),cShelf=new THREE.Color(0xe2d3a8),cReef=new THREE.Color(0xc98a6b),cDeep=new THREE.Color(0x245e6e),tmp=new THREE.Color();
  for(let i=0;i<pos.count;i++){ const x=pos.getX(i), z=pos.getZ(i), h=procHeight(x,z), n=fbm(x*.05,z*.05); pos.setY(i,h);
    if(h<0){ const t=clamp(-h/7,0,1); tmp.copy(cShelf).lerp(cDeep,t); if(n>.56&&t<.6) tmp.lerp(cReef,.45); }
    else if(h<1.7) tmp.copy(cSand); else { tmp.copy(cDry).lerp(cGreen,sstep(1.7,6,h)).lerp(cDeepG,sstep(8,16,h)*.7); tmp.offsetHSL(0,0,(n-.5)*.08); }
    col[i*3]=tmp.r; col[i*3+1]=tmp.g; col[i*3+2]=tmp.b; }
  terrainGeo.setAttribute('color',new THREE.BufferAttribute(col,3)); pos.needsUpdate=true; terrainGeo.computeVertexNormals();
}

/* ---------- 4-4 海洋著色器 ---------- */
const waterMat=new THREE.ShaderMaterial({ transparent:true, depthWrite:false, fog:false,
  uniforms:{ uTime:{value:0}, uSdf:{value:sdfTex}, uSun:{value:SUN_DIR}, uDeep:{value:new THREE.Color(0x0b3d6b)}, uShallow:{value:new THREE.Color(0x3fd3c8)},
    uSky:{value:new THREE.Color(0xbfe3f2)}, uFog:{value:FOG}, uB:{value:new THREE.Vector2(G_MIN,G_SIZE)}, uSat:{value:0}, uSatA:{value:.18}, uSatB:{value:new THREE.Vector4()} },
  vertexShader:`varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
  fragmentShader:`uniform float uTime,uSat,uSatA; uniform sampler2D uSdf; uniform vec3 uSun,uDeep,uShallow,uSky,uFog; uniform vec2 uB; uniform vec4 uSatB; varying vec3 vW;
    float wav(vec2 p){ return sin(p.x*.09+uTime*.9)*.5+sin(p.y*.12-uTime*.7)*.35+sin((p.x-p.y)*.21+uTime*1.6)*.15+sin((p.x+p.y)*.37-uTime*2.1)*.08; }
    void main(){
      vec2 uv=(vW.xz-uB.x)/uB.y; float d=1.0; if(uv.x>0.0&&uv.y>0.0&&uv.x<1.0&&uv.y<1.0) d=texture2D(uSdf,uv).r;
      float e=.6,h0=wav(vW.xz); vec3 n=normalize(vec3(-(wav(vW.xz+vec2(e,0.))-h0)/e*.55,1.0,-(wav(vW.xz+vec2(0.,e))-h0)/e*.55));
      vec3 v=normalize(cameraPosition-vW); float sh=1.0-smoothstep(0.0,.55,d);
      vec3 c=mix(uDeep,uShallow,sh); float fr=pow(1.0-max(dot(n,v),0.0),3.0); c=mix(c,uSky,fr*.5);
      float sp=pow(max(dot(reflect(-uSun,n),v),0.0),90.0);
      float foam=smoothstep(.05,0.0,abs(d-.02-.012*sin(uTime*1.5+vW.x*.25+vW.z*.2)))*step(.001,d);
      c=mix(c,vec3(1.0),foam*.75); float a=max(mix(1.0,.5,sh),foam*.85);
      if(uSat>.5){ float ex=min(min(vW.x-uSatB.x,uSatB.z-vW.x),min(vW.z-uSatB.y,uSatB.w-vW.z)); float inner=smoothstep(0.0,60.0,ex);
        a=mix(a,uSatA+(fr*.35+foam*.35)*step(.01,uSatA),inner); c=mix(c,mix(uSky,vec3(1.0),.2),inner*.35); }
      c+=vec3(1.0,.93,.8)*sp*.9;
      float f=smoothstep(900.0,3400.0,length(cameraPosition-vW)); c=mix(c,uFog,f); a=mix(a,1.0,f);
      gl_FragColor=vec4(c,a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }` });
const water=new THREE.Mesh(new THREE.PlaneGeometry(9000,9000),waterMat); water.rotation.x=-Math.PI/2; water.renderOrder=1; scene.add(water);

/* ---------- 4-5 東港縮圖平台 ---------- */
const MLC=new THREE.Vector3(CONFIG.MAINLAND_ANCHOR.x,0,CONFIG.MAINLAND_ANCHOR.z);
const plat=new THREE.Mesh(new THREE.CylinderGeometry(CONFIG.MAINLAND_R+4,CONFIG.MAINLAND_R+10,6,72),new THREE.MeshStandardMaterial({color:0xd8d0b0,roughness:.95}));
plat.position.set(MLC.x,-1,MLC.z); plat.receiveShadow=true; scene.add(plat);
const platTopMat=new THREE.MeshStandardMaterial({color:0x8fb07a,roughness:1});
const platTop=new THREE.Mesh(new THREE.CircleGeometry(CONFIG.MAINLAND_R+3,72),platTopMat); platTop.rotation.x=-Math.PI/2; platTop.position.set(MLC.x,2.05,MLC.z); platTop.receiveShadow=true; scene.add(platTop);
{ const el=document.createElement('div'); el.className='area'; el.textContent='東港（本島縮圖・非等比例）'; const o=new CSS2DObject(el); o.position.set(MLC.x,22,MLC.z-CONFIG.MAINLAND_R+6); scene.add(o); }

/* =====================================================================
 * 5. 道路網與路徑
 * ===================================================================== */
const G={ nodes:[], adj:[], ringCount:0 };
const roadGroup=new THREE.Group(); scene.add(roadGroup);
const roadMat=new THREE.MeshStandardMaterial({ color:0xf5efe2, roughness:.8, emissive:0x2a2418 });
function addNode(v){ G.nodes.push(v); G.adj.push([]); return G.nodes.length-1; }
function addEdge(a,b){ if(a===b) return; const w=G.nodes[a].distanceTo(G.nodes[b]); G.adj[a].push([b,w]); G.adj[b].push([a,w]); }
function nearestNode(x,z,from=0,to=G.nodes.length){ let best=-1,bd=Infinity; for(let i=from;i<to;i++){ const p=G.nodes[i], d=(p.x-x)**2+(p.z-z)**2; if(d<bd){bd=d;best=i;} } return best; }
const ground=(x,z,lift)=>new THREE.Vector3(x,Math.max(heightAt(x,z),.3)+lift,z);
const pathCache=new Map();
function buildWorldData(){
  for(const s of SPOTS){
    if(s.mainland){ const p=toMainland(s.lat,s.lon); s.raw=new THREE.Vector3(p.x,2.1,p.z); s.pos=s.raw.clone(); continue; }
    const p=toLocal(s.lat,s.lon); s.raw=new THREE.Vector3(p.x,0,p.z); let x=p.x, z=p.z;
    for(let k=0;k<150&&sdfAt(x,z)<3;k++){ const d=new THREE.Vector2(cen.x-x,cen.z-z).normalize(); x+=d.x; z+=d.y; }
    s.pos=new THREE.Vector3(x,heightAt(x,z),z);
  }
  G.nodes.length=0; G.adj.length=0; roadGroup.traverse(o=>o.geometry&&o.geometry.dispose()); roadGroup.clear();
  const ring=coastSmooth.map((p,i,arr)=>{ const q=arr[(i+1)%arr.length], r=arr[(i-1+arr.length)%arr.length], t=q.clone().sub(r).normalize();
    let nx=t.z, nz=-t.x; if(sdfAt(p.x+nx*4,p.z+nz*4)<sdfAt(p.x-nx*4,p.z-nz*4)){ nx=-nx; nz=-nz; }
    let x=p.x+nx*12, z=p.z+nz*12; for(let k=0;k<20&&sdfAt(x,z)<6;k++){ x+=nx; z+=nz; } return ground(x,z,.35); });
  ring.forEach(v=>addNode(v)); G.ringCount=ring.length; for(let i=0;i<ring.length;i++) addEdge(i,(i+1)%ring.length);
  roadGroup.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ring,true),600,.45,5,true),roadMat));
  for(const road of ROADS){
    const way=road.map(id=>spotById[id].pos), samples=[];
    for(let k=0;k<way.length-1;k++){ const a=way[k], b=way[k+1], L=Math.hypot(b.x-a.x,b.z-a.z), n=Math.max(1,Math.ceil(L/5));
      for(let i=0;i<n;i++){ const t=i/n; samples.push(ground(a.x+(b.x-a.x)*t,a.z+(b.z-a.z)*t,.35)); } }
    const last=way[way.length-1]; samples.push(ground(last.x,last.z,.35));
    let prev=-1; const ids=[];
    for(const p of samples){ let id=-1; for(let i=G.ringCount;i<G.nodes.length;i++) if(G.nodes[i].distanceTo(p)<2.5){ id=i; break; }
      if(id<0) id=addNode(p); if(prev>=0) addEdge(prev,id); prev=id; ids.push(id); }
    addEdge(ids[0],nearestNode(samples[0].x,samples[0].z,0,G.ringCount)); addEdge(ids[ids.length-1],nearestNode(last.x,last.z,0,G.ringCount));
    roadGroup.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(samples),samples.length*3,.38,5,false),roadMat));
  }
  for(const s of SPOTS) if(!s.mainland) s.node=nearestNode(s.pos.x,s.pos.z);
  pathCache.clear(); roadGroup.visible = state.mode!=='sat';
}
function dijkstra(src,dst){ const key=src+'-'+dst; if(pathCache.has(key)) return pathCache.get(key);
  const n=G.nodes.length, dist=new Float64Array(n).fill(Infinity), prev=new Int32Array(n).fill(-1), done=new Uint8Array(n); dist[src]=0;
  for(let it=0;it<n;it++){ let u=-1,b=Infinity; for(let i=0;i<n;i++) if(!done[i]&&dist[i]<b){b=dist[i];u=i;} if(u<0||u===dst) break; done[u]=1;
    for(const [v,w] of G.adj[u]){ const nd=dist[u]+w; if(nd<dist[v]){ dist[v]=nd; prev[v]=u; } } }
  const path=[]; for(let v=dst;v!==-1;v=prev[v]) path.push(v); path.reverse(); const r={ d:dist[dst], path }; pathCache.set(key,r); return r; }
const LIFT=1.4;
function groundLine(a,b,out){ const L=Math.hypot(b.x-a.x,b.z-a.z), n=Math.max(1,Math.ceil(L/3)); for(let i=0;i<=n;i++){ const t=i/n; out.push(ground(a.x+(b.x-a.x)*t,a.z+(b.z-a.z)*t,LIFT)); } }
function islandPath(a,b){ if(a.id===b.id) return { pts:[], km:0 };
  const r=dijkstra(a.node,b.node), pts=[]; groundLine(a.pos,G.nodes[a.node],pts);
  for(const i of r.path) pts.push(G.nodes[i].clone().setY(G.nodes[i].y-.35+LIFT)); groundLine(G.nodes[b.node],b.pos,pts);
  return { pts, km:(a.pos.distanceTo(G.nodes[a.node])+r.d+b.pos.distanceTo(G.nodes[b.node]))*CONFIG.UNIT_M/1000 }; }
function mainlandPath(a,b){ if(a.id===b.id) return { pts:[], km:0 };
  const pts=[]; for(let i=0;i<=16;i++){ const t=i/16; pts.push(new THREE.Vector3().lerpVectors(a.pos,b.pos,t).setY(2.1+LIFT+Math.sin(Math.PI*t)*3)); }
  return { pts, km:a.pos.distanceTo(b.pos)*CONFIG.UNIT_M/CONFIG.MAINLAND_SCALE/1000 }; }
function ferryPath(from,to){ const a=from.pos.clone().setY(from.pos.y+LIFT), b=to.pos.clone().setY(to.pos.y+LIFT), c=a.clone().lerp(b,.5).setY(60);
  return new THREE.QuadraticBezierCurve3(a,c,b).getPoints(60); }
function segment(aId,bId){
  const a=spotById[aId], b=spotById[bId]; if(aId===bId) return null; const pier=spotById.pier, port=spotById.port;
  let pts=[], km=0, mkm=0, ferry=false; const add=r=>pts.push(...r.pts);
  if(!a.mainland&&!b.mainland){ const r=islandPath(a,b); add(r); km+=r.km; }
  else if(a.mainland&&b.mainland){ const r=mainlandPath(a,b); add(r); mkm+=r.km; }
  else if(a.mainland){ const r1=mainlandPath(a,pier); add(r1); mkm+=r1.km; pts.push(...ferryPath(pier,port)); ferry=true; const r2=islandPath(port,b); add(r2); km+=r2.km; }
  else { const r1=islandPath(a,port); add(r1); km+=r1.km; pts.push(...ferryPath(port,pier)); ferry=true; const r2=mainlandPath(pier,b); add(r2); mkm+=r2.km; }
  const clean=[]; for(const p of pts) if(!clean.length||clean[clean.length-1].distanceTo(p)>.3) clean.push(p);
  return clean.length>1?{ pts:clean, km, mkm, ferry }:null; }
const segCost=(a,b)=>{ const s=segment(a,b); return s?s.km+s.mkm+(s.ferry?15:0):0; };
function dayStats(d){ let km=0,mkm=0,f=0; for(let i=0;i<d.stops.length-1;i++){ const s=segment(d.stops[i].s,d.stops[i+1].s); if(s){ km+=s.km; mkm+=s.mkm; if(s.ferry) f++; } } return { km, mkm, f }; }

/* =====================================================================
 * 6. 路線（每天一個顏色，流動方向＝前進方向）
 * ===================================================================== */
const routeGroup=new THREE.Group(); scene.add(routeGroup);
const routeMatBase=new THREE.ShaderMaterial({ toneMapped:false, uniforms:{ uTime:{value:0}, uColor:{value:new THREE.Color()} },
  vertexShader:`varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader:`uniform float uTime; uniform vec3 uColor; varying vec2 vUv; void main(){ float s=fract(vUv.x/7.0-uTime*.55); float st=smoothstep(0.0,.08,s)*(1.0-smoothstep(.42,.5,s));
    gl_FragColor=vec4(mix(uColor*.85,vec3(1.0,.97,.9),st*.75),1.0);
    #include <colorspace_fragment>
  }` });
const routeMats=DAY_COLORS.map(c=>{ const m=routeMatBase.clone(); m.uniforms.uColor.value=new THREE.Color(c); return m; });
const glowMats=DAY_COLORS.map(c=>new THREE.MeshBasicMaterial({ color:c, transparent:true, opacity:.22, depthWrite:false, blending:THREE.AdditiveBlending, toneMapped:false }));
function addRoute(d,di,r){
  for(let i=0;i<d.stops.length-1;i++){ const seg=segment(d.stops[i].s,d.stops[i+1].s); if(!seg) continue;
    const curve=new THREE.CatmullRomCurve3(seg.pts,false,'centripetal'), len=curve.getLength(), tub=Math.round(clamp(len*1.4,24,1600));
    const g=new THREE.TubeGeometry(curve,tub,r,8,false), uv=g.attributes.uv; for(let k=0;k<uv.count;k++) uv.setX(k,uv.getX(k)*len);
    routeGroup.add(new THREE.Mesh(g,routeMats[di])); routeGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve,Math.round(tub/2),r*2.4,8,false),glowMats[di])); }
}
function rebuildRoute(){
  routeGroup.traverse(o=>o.geometry&&o.geometry.dispose()); routeGroup.clear();
  if(isOverview()) state.days.forEach((d,i)=>addRoute(d,i,.6)); else addRoute(day(),state.active,.85);
  renderStats();
}

/* =====================================================================
 * 7. 雕刻地標（程序化 3D 模型；尺寸為放大示意）
 * ===================================================================== */
const MAT={
  rock:new THREE.MeshStandardMaterial({color:0xbfae8c,roughness:1,flatShading:true}), rockD:new THREE.MeshStandardMaterial({color:0x7e6f58,roughness:1,flatShading:true}),
  white:new THREE.MeshStandardMaterial({color:0xf5f2ea,roughness:.7}), red:new THREE.MeshStandardMaterial({color:0xb4352a,roughness:.6}),
  tile:new THREE.MeshStandardMaterial({color:0xd8872c,roughness:.6}), gold:new THREE.MeshStandardMaterial({color:0xe2b13c,roughness:.35,metalness:.6,emissive:0x3a2500}),
  glass:new THREE.MeshStandardMaterial({color:0x8fd3ef,roughness:.1,metalness:.3,transparent:true,opacity:.6}), wood:new THREE.MeshStandardMaterial({color:0x7a5233,roughness:.9}),
  leaf:new THREE.MeshStandardMaterial({color:0x3f7a3a,roughness:1,flatShading:true}), leaf2:new THREE.MeshStandardMaterial({color:0x5c9c4a,roughness:1,flatShading:true}),
  dark:new THREE.MeshStandardMaterial({color:0x1f2a33,roughness:.6}), sand:new THREE.MeshStandardMaterial({color:0xefe0bb,roughness:1}),
  grey:new THREE.MeshStandardMaterial({color:0xa9a9a2,roughness:.9}), blue:new THREE.MeshStandardMaterial({color:0x2d6cb5,roughness:.5}),
  yellow:new THREE.MeshStandardMaterial({color:0xf3c13a,roughness:.5}), coral:new THREE.MeshStandardMaterial({color:0xff7a59,roughness:.5}),
  teal:new THREE.MeshStandardMaterial({color:0x2ec4c9,roughness:.5}), cream:new THREE.MeshStandardMaterial({color:0xf2e6cc,roughness:.8}),
  pool:new THREE.MeshStandardMaterial({color:0x48c6e6,roughness:.1,emissive:0x0b3f55}), cave:new THREE.MeshBasicMaterial({color:0x0b0b0b}),
  lamp:new THREE.MeshBasicMaterial({color:0xfff2a8}), turtle:new THREE.MeshStandardMaterial({color:0x6b6a3a,roughness:.8,flatShading:true}), skin:new THREE.MeshStandardMaterial({color:0x9a8f5a,roughness:.9}),
  deer:new THREE.MeshStandardMaterial({color:0xa86b3c,roughness:.9}), hull:new THREE.MeshStandardMaterial({color:0xf4f4f0,roughness:.5})
};
const sh=m=>{ m.traverse(o=>{ if(o.isMesh){ o.castShadow=true; o.receiveShadow=true; } }); return m; };
function box(w,h,d,mat,x=0,y=0,z=0){ const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat); m.position.set(x,y+h/2,z); return m; }
function cyl(rt,rb,h,mat,x=0,y=0,z=0,seg=14){ const m=new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,seg),mat); m.position.set(x,y+h/2,z); return m; }
function blob(r,mat,seed=1,detail=1,sy=1){ const g=new THREE.IcosahedronGeometry(r,detail), p=g.attributes.position, v=new THREE.Vector3();
  for(let i=0;i<p.count;i++){ v.fromBufferAttribute(p,i); const k=.72+.5*hash(v.x*3.1+seed,v.y*2.7+v.z*1.3); p.setXYZ(i,v.x*k,v.y*k*sy,v.z*k); } g.computeVertexNormals(); return new THREE.Mesh(g,mat); }
// 台式燕尾屋頂
function twRoof(w,d,h,mat,ridgeMat=MAT.red){ const g=new THREE.Group(), s=new THREE.Shape(), o=.5;
  s.moveTo(-d/2-o,.25); s.quadraticCurveTo(-d/4,.05,0,h); s.quadraticCurveTo(d/4,.05,d/2+o,.25); s.lineTo(d/2+o,0); s.quadraticCurveTo(d/4,-.2,0,h-.35); s.quadraticCurveTo(-d/4,-.2,-d/2-o,0); s.closePath();
  const geo=new THREE.ExtrudeGeometry(s,{depth:w,bevelEnabled:false}); geo.translate(0,0,-w/2); geo.rotateY(Math.PI/2); g.add(new THREE.Mesh(geo,mat));
  g.add(box(w*.92,.3,.3,ridgeMat,0,h-.1,0)); for(const sgn of [-1,1]){ const t=box(1.3,.22,.22,ridgeMat); t.position.set(sgn*(w*.46+.4),h+.35,0); t.rotation.z=sgn*.65; g.add(t); }
  return g; }
function tree(h=3.5,r=1.8,seed=1){ const g=new THREE.Group(); g.add(cyl(.28,.42,h,MAT.wood));
  for(let i=0;i<4;i++){ const a=i/4*Math.PI*2+seed, rt=cyl(.06,.06,h*.8,MAT.wood,Math.cos(a)*r*.6,0,Math.sin(a)*r*.6,5); g.add(rt); }
  for(let i=0;i<5;i++){ const a=i/5*Math.PI*2+seed, b=blob(r*(.6+.3*hash(i,seed)),i%2?MAT.leaf:MAT.leaf2,i+seed); b.position.set(Math.cos(a)*r*.6,h+.3+hash(seed,i)*.8,Math.sin(a)*r*.6); g.add(b); }
  const top=blob(r*.8,MAT.leaf,seed+9); top.position.y=h+1.1; g.add(top); return g; }
function boat(len,mat,cabin=MAT.white){ const g=new THREE.Group(), s=new THREE.Shape();
  s.moveTo(-len/2,0); s.lineTo(len*.32,0); s.quadraticCurveTo(len/2,0,len/2,.0001); s.lineTo(len*.32,len*.16); s.lineTo(-len/2,len*.16); s.closePath();
  const hullS=new THREE.Shape(); hullS.moveTo(-len/2,-len*.15); hullS.lineTo(len*.3,-len*.15); hullS.lineTo(len/2,0); hullS.lineTo(len*.3,len*.15); hullS.lineTo(-len/2,len*.15); hullS.closePath();
  const geo=new THREE.ExtrudeGeometry(hullS,{depth:len*.12,bevelEnabled:true,bevelSize:.08,bevelThickness:.08,bevelSegments:1}); geo.rotateX(-Math.PI/2);
  g.add(new THREE.Mesh(geo,mat)); g.add(box(len*.4,len*.12,len*.2,cabin,-len*.05,len*.12,0)); return g; }
// ---- 各類地標 ----
const BUILD={
  vase(){ const g=new THREE.Group(), pts=[[1.0,-1.5],[.95,0],[.7,.7],[.65,1.6],[.95,2.5],[1.7,3.5],[2.4,4.5],[2.6,5.5],[2.2,6.2],[0,6.5]].map(([r,y])=>new THREE.Vector2(r,y));
    const geo=new THREE.LatheGeometry(pts,20), p=geo.attributes.position, v=new THREE.Vector3();
    for(let i=0;i<p.count;i++){ v.fromBufferAttribute(p,i); const k=.82+.36*fbm(v.x*.9+v.y*.7,v.z*.9-v.y*.5); p.setXYZ(i,v.x*k,v.y,v.z*k); } geo.computeVertexNormals();
    g.add(new THREE.Mesh(geo,MAT.rock));
    for(let i=0;i<9;i++){ const a=i/9*Math.PI*2, b=blob(.9+hash(i,3)*.5,i%2?MAT.leaf:MAT.leaf2,i); b.position.set(Math.cos(a)*1.6,6.3+hash(i,1)*.5,Math.sin(a)*1.6); g.add(b); }
    const tb=blob(1.2,MAT.leaf2,11); tb.position.y=6.9; g.add(tb);
    for(let i=0;i<5;i++){ const b=blob(.7+hash(i,5)*.7,MAT.rockD,i+20,1,.6); const a=i*1.3; b.position.set(Math.cos(a)*3,-.3,Math.sin(a)*3); g.add(b); }
    return g; },
  lighthouse(){ const g=new THREE.Group(); g.add(box(4,.5,4,MAT.grey)); g.add(cyl(1.05,1.45,8.5,MAT.white,0,.5)); g.add(cyl(1.7,1.7,.25,MAT.dark,0,9));
    g.add(cyl(.95,.95,1.5,MAT.glass,0,9.25)); const lamp=new THREE.Mesh(new THREE.SphereGeometry(.55,12,8),MAT.lamp); lamp.position.y=10; g.add(lamp); g.userData.lamp=lamp;
    const dome=new THREE.Mesh(new THREE.SphereGeometry(1,14,8,0,Math.PI*2,0,Math.PI/2),MAT.dark); dome.position.y=10.75; g.add(dome); g.add(cyl(.05,.05,.8,MAT.dark,0,11.6));
    g.add(box(3.2,1.8,2.2,MAT.white,2.6,.5,0)); g.add(box(.7,1.1,.05,MAT.dark,2.6,.5,1.12)); return g; },
  temple(){ const g=new THREE.Group(); g.add(box(10,.6,8,MAT.grey)); g.add(box(7.4,2.8,4.6,MAT.red,0,.6,-.6));
    for(const x of [-2.8,-1,1,2.8]) g.add(cyl(.22,.22,2.8,MAT.red,x,.6,2));
    const r1=twRoof(8.6,6,2,MAT.tile); r1.position.y=3.4; g.add(r1); const r2=twRoof(5.2,3.4,1.4,MAT.tile); r2.position.set(0,5.1,-.6); g.add(r2);
    g.add(cyl(.5,.6,1.2,MAT.gold,0,.6,3.4)); for(const x of [-4,4]){ const l=new THREE.Mesh(new THREE.SphereGeometry(.35,10,8),MAT.coral); l.position.set(x,3.1,2.6); g.add(l); } return g; },
  gate(){ const g=new THREE.Group(); for(const x of [-5,-1.8,1.8,5]) g.add(cyl(.38,.42,6.2,MAT.gold,x,0,0));
    g.add(box(11,.7,1.2,MAT.red,0,5.1,0)); g.add(box(11,.4,1,MAT.gold,0,4.3,0));
    const r1=twRoof(4.4,2.6,1.4,MAT.gold); r1.position.y=6.4; g.add(r1); for(const x of [-3.4,3.4]){ const r=twRoof(3,2.2,1.1,MAT.gold); r.position.set(x,5.6,0); g.add(r); }
    const hall=new THREE.Group(); hall.add(box(7,2.6,4,MAT.red)); const hr=twRoof(8,5.2,1.8,MAT.gold); hr.position.y=2.6; hall.add(hr); hall.position.z=-7; g.add(hall); return g; },
  pavilion(){ const g=new THREE.Group(); g.add(cyl(2.8,3,.45,MAT.grey,0,0,0,6));
    for(let i=0;i<6;i++){ const a=i/6*Math.PI*2; g.add(cyl(.14,.14,2.6,MAT.red,Math.cos(a)*2.1,.45,Math.sin(a)*2.1,8)); }
    const roof=new THREE.Mesh(new THREE.ConeGeometry(3.4,1.9,6),MAT.tile); roof.position.y=3.95; g.add(roof); g.add(cyl(.12,.18,.8,MAT.gold,0,4.8)); g.add(box(2.4,.35,.5,MAT.wood,0,1)); return g; },
  cave(){ const g=new THREE.Group();
    for(let i=0;i<7;i++){ const a=i/7*Math.PI*2, b=blob(1.6+hash(i,7)*1.4,i%3?MAT.rock:MAT.rockD,i+3,1,.85); b.position.set(Math.cos(a)*3.2,.6+hash(i,2),Math.sin(a)*2.6); g.add(b); }
    const arc=new THREE.Mesh(new THREE.TorusGeometry(2.3,1.1,8,18,Math.PI),MAT.rock); arc.position.set(0,0,2.2); g.add(arc);
    const hole=new THREE.Mesh(new THREE.CircleGeometry(1.25,16,0,Math.PI),MAT.cave); hole.position.set(0,0,2.25); g.add(hole);
    const t=tree(2.4,1.3,4); t.position.set(-2,2.4,-1.5); t.scale.setScalar(.8); g.add(t); return g; },
  forest(){ const g=new THREE.Group(); for(let i=0;i<6;i++){ const t=tree(3+hash(i,1)*2,1.8+hash(i,2),i); const a=i/6*Math.PI*2; t.position.set(Math.cos(a)*4*hash(i,4)+Math.cos(a)*2,0,Math.sin(a)*4*hash(i,5)+Math.sin(a)*2); g.add(t); }
    for(let i=0;i<4;i++){ const b=blob(1+hash(i,8),MAT.rockD,i+30,1,.8); b.position.set((hash(i,9)-.5)*8,.4,(hash(i,10)-.5)*8); g.add(b); } return g; },
  banyan(){ const g=new THREE.Group(); const t=tree(4.5,3,7); t.scale.setScalar(1.3); g.add(t); for(let i=0;i<10;i++){ const a=i/10*Math.PI*2; g.add(cyl(.07,.07,5,MAT.wood,Math.cos(a)*2.8,0,Math.sin(a)*2.8,5)); } return g; },
  beach(){ const g=new THREE.Group(); const sand=new THREE.Mesh(new THREE.CircleGeometry(6,28),MAT.sand); sand.rotation.x=-Math.PI/2; sand.scale.set(1.4,1,1); sand.position.y=.08; g.add(sand);
    [[MAT.coral,-3,1],[MAT.teal,0,-1],[MAT.yellow,3.2,.8]].forEach(([m,x,z])=>{ g.add(cyl(.06,.06,2.4,MAT.white,x,0,z,6)); const c=new THREE.Mesh(new THREE.ConeGeometry(1.4,.7,10),m); c.position.set(x,2.5,z); g.add(c); });
    [[MAT.coral,-2,4.6],[MAT.yellow,1.5,5]].forEach(([m,x,z])=>{ const b=box(3,.12,.7,m,x,.05,z); b.rotation.y=.3; g.add(b); }); return g; },
  harbor(){ const g=new THREE.Group(); const a1=box(13,1,1.4,MAT.grey,0,-.5,5); const a2=box(1.4,1,8,MAT.grey,6,-.5,1.5); g.add(a1,a2);
    g.add(box(6,.6,2,MAT.grey,-3,-.2,0)); const f=boat(7,MAT.blue); f.position.set(1,-.1,2); g.add(f); const f2=boat(5,MAT.hull,MAT.blue); f2.position.set(-2,-.1,3.2); g.add(f2);
    g.add(box(3.4,2.2,2.6,MAT.white,-5,0,-2)); g.add(box(3.6,.3,2.8,MAT.blue,-5,2.2,-2)); return g; },
  fishport(){ const g=new THREE.Group(); g.add(box(10,1,1.2,MAT.grey,0,-.5,4)); g.add(box(1.2,1,7,MAT.grey,-5,-.5,.5));
    [[MAT.blue,2,1.5,.4],[MAT.coral,-1,2.4,-.3],[MAT.hull,1,-.5,.2]].forEach(([m,x,z,r])=>{ const b=boat(3.6,m); b.position.set(x,-.1,z); b.rotation.y=r; g.add(b); });
    for(let i=0;i<4;i++) g.add(box(1.6,1.4+hash(i,2),1.6,i%2?MAT.white:MAT.cream,-3+i*1.9,0,-3)); return g; },
  town(){ const g=new THREE.Group(), pal=[MAT.white,MAT.cream,MAT.white,MAT.teal,MAT.coral,MAT.cream];
    for(let i=0;i<14;i++){ const w=1.4+hash(i,1)*1.2, h=1.2+hash(i,2)*2.6, x=(hash(i,3)-.5)*11, z=(hash(i,4)-.5)*9; g.add(box(w,h,w*.9,pal[i%pal.length],x,0,z)); if(i%3===0) g.add(cyl(.3,.3,.5,MAT.white,x,h,z,8)); if(i%4===1) g.add(box(w*.9,.3,.06,MAT.coral,x,h*.6,z+w*.46)); }
    return g; },
  street(){ const g=BUILD.town(); for(let i=0;i<8;i++){ const l=new THREE.Mesh(new THREE.SphereGeometry(.25,8,6),MAT.coral); l.position.set(-5+i*1.4,3.2,0); g.add(l); } return g; },
  market(){ const g=new THREE.Group(), cols=[MAT.coral,MAT.blue,MAT.yellow,MAT.teal]; g.add(box(12,.2,7,MAT.grey));
    for(let r=0;r<2;r++) for(let i=0;i<5;i++){ const x=-4.8+i*2.4, z=-1.8+r*3.6; g.add(box(1.8,.9,1.4,MAT.white,x,.2,z)); const c=box(2.2,.12,1.9,cols[(i+r)%4],x,2.1,z); c.rotation.x=r?-.15:.15; g.add(c); g.add(cyl(.05,.05,1.9,MAT.dark,x-1,.2,z,5)); g.add(cyl(.05,.05,1.9,MAT.dark,x+1,.2,z,5)); }
    return g; },
  villa(){ const g=new THREE.Group(); g.add(box(8,2.4,4.6,MAT.white)); g.add(box(6,2.2,4,MAT.white,-.8,2.4,-.3)); g.add(box(7.6,2,.1,MAT.glass,0,.2,2.32)); g.add(box(5.6,1.8,.1,MAT.glass,-.8,2.6,1.72));
    const pool=box(5,.2,2.2,MAT.pool,0,0,4); g.add(pool); g.add(box(8.4,.2,5,MAT.cream,0,4.6,-.3)); return g; },
  hotel2(){ const g=new THREE.Group(); g.add(box(7,6,4.5,MAT.white)); for(let f=0;f<3;f++) g.add(box(6,1,.08,MAT.glass,0,1+f*1.8,2.27)); g.add(box(7.4,.3,4.9,MAT.dark,0,6)); g.add(box(3,.6,.1,MAT.dark,0,4.9,2.3)); return g; },
  ark(){ const g=new THREE.Group(), s=new THREE.Shape(); s.moveTo(-6,2.6); s.lineTo(6,2.6); s.quadraticCurveTo(5,0,3.5,0); s.lineTo(-3.5,0); s.quadraticCurveTo(-5,0,-6,2.6);
    const geo=new THREE.ExtrudeGeometry(s,{depth:4,bevelEnabled:false}); geo.translate(0,0,-2); g.add(new THREE.Mesh(geo,MAT.wood)); g.add(box(7,2,3,MAT.white,0,2.6,0)); g.add(box(7.4,.3,3.4,MAT.blue,0,4.6,0));
    for(let i=0;i<5;i++) g.add(box(.7,.6,.05,MAT.glass,-2.8+i*1.4,3.4,1.53)); return g; },
  cafe(){ const g=new THREE.Group(); g.add(box(4,2.4,3,MAT.cream)); g.add(box(3.6,1.8,.06,MAT.glass,0,.2,1.53)); g.add(box(4.6,.25,3.6,MAT.wood,0,2.4));
    [[-2,3],[0,3.4],[2,3]].forEach(([x,z],i)=>{ g.add(cyl(.05,.05,1.8,MAT.white,x,0,z,6)); const c=new THREE.Mesh(new THREE.ConeGeometry(1,.5,10),i%2?MAT.teal:MAT.coral); c.position.set(x,1.9,z); g.add(c); }); return g; },
  reef(){ const g=new THREE.Group(); for(let i=0;i<16;i++){ const r=.6+hash(i,1)*1.4, b=blob(r,i%3?MAT.rockD:MAT.rock,i+40,1,.35); b.position.set((hash(i,2)-.5)*13,.05,(hash(i,3)-.5)*9); g.add(b); }
    for(let i=0;i<4;i++){ const p=new THREE.Mesh(new THREE.CircleGeometry(.8+hash(i,6),12),MAT.pool); p.rotation.x=-Math.PI/2; p.position.set((hash(i,7)-.5)*10,.12,(hash(i,8)-.5)*7); g.add(p); } return g; },
  redrock(){ const g=new THREE.Group(); const head=blob(2.2,MAT.rock,5,2,1.6); head.position.y=2.6; head.scale.set(1,1,.8); g.add(head);
    const nose=blob(.8,MAT.rock,9); nose.position.set(0,2.8,1.8); g.add(nose);
    for(let i=0;i<10;i++){ const a=i/10*Math.PI*2, b=blob(.75,i%2?MAT.leaf:MAT.leaf2,i+50); b.position.set(Math.cos(a)*1.4,5.6+hash(i,3)*.4,Math.sin(a)*1.1); g.add(b); }
    const gy=blob(1.4,MAT.rockD,17,1,1.8); gy.position.set(5,1.8,1); g.add(gy); const gh=blob(.6,MAT.rockD,19); gh.position.set(5,4.3,1); g.add(gh); return g; },
  deer(){ const g=new THREE.Group(); for(let i=0;i<14;i++){ const a=i/14*Math.PI*2; g.add(cyl(.07,.07,1.1,MAT.wood,Math.cos(a)*5,0,Math.sin(a)*5,5)); }
    for(let i=0;i<4;i++){ const d=new THREE.Group(); d.add(box(1.5,.7,.55,MAT.deer,0,1)); d.add(box(.3,.9,.3,MAT.deer,.7,1.5)); d.add(box(.55,.35,.35,MAT.deer,.95,2.3));
      for(const [x,z] of [[-.55,-.2],[-.55,.2],[.55,-.2],[.55,.2]]) d.add(box(.14,1,.14,MAT.deer,x,0,z)); d.position.set((hash(i,1)-.5)*6,0,(hash(i,2)-.5)*6); d.rotation.y=hash(i,3)*6; g.add(d); }
    const t=tree(2.6,1.4,3); t.position.set(-2.5,0,-2.5); g.add(t); return g; },
  church(){ const g=new THREE.Group(); g.add(box(14,.5,2,MAT.grey,-7,-.3,0)); g.add(box(7,.6,6,MAT.grey,0,-.3,0)); g.add(box(5,3,3.6,MAT.white,0,.3,0));
    const s=new THREE.Shape(); s.moveTo(-2,0); s.lineTo(0,1.8); s.lineTo(2,0); s.closePath(); const r=new THREE.ExtrudeGeometry(s,{depth:5.4,bevelEnabled:false}); r.translate(0,0,-2.7); r.rotateY(Math.PI/2);
    const rm=new THREE.Mesh(r,MAT.blue); rm.position.y=3.3; g.add(rm); g.add(box(1.4,6,1.4,MAT.white,2.6,.3,0)); const sp=new THREE.Mesh(new THREE.ConeGeometry(1,2,4),MAT.blue); sp.position.set(2.6,7.3,0); sp.rotation.y=Math.PI/4; g.add(sp);
    g.add(box(.12,1,.12,MAT.gold,2.6,8.2,0)); g.add(box(.6,.12,.12,MAT.gold,2.6,8.8,0)); return g; },
  semisub(){ const g=new THREE.Group(); const b=boat(8,MAT.yellow,MAT.white); g.add(b); for(let i=0;i<4;i++) g.add(box(.8,.4,.05,MAT.glass,-2+i*1.3,.4,1.25)); return g; },
  snorkel(){ const g=new THREE.Group(); [[0,0],[4,2],[-3,3]].forEach(([x,z],i)=>{ const b=new THREE.Mesh(new THREE.SphereGeometry(.45,10,8),i%2?MAT.white:MAT.coral); b.position.set(x,.15,z); g.add(b); });
    const ring=new THREE.Mesh(new THREE.TorusGeometry(.6,.18,8,16),MAT.coral); ring.rotation.x=Math.PI/2; ring.position.set(2,.1,-1.5); g.add(ring); return g; }
};
function makeTurtle(){ const g=new THREE.Group(); const shell=new THREE.Mesh(new THREE.SphereGeometry(1,12,8),MAT.turtle); shell.scale.set(1.2,.38,1); g.add(shell);
  const head=new THREE.Mesh(new THREE.SphereGeometry(.32,8,6),MAT.skin); head.position.set(1.35,0,0); g.add(head);
  const fl=[]; for(const [x,z,s] of [[.5,.9,1.1],[.5,-.9,1.1],[-.8,.7,.6],[-.8,-.7,.6]]){ const f=box(.5*s,.08,1*s,MAT.skin); f.position.set(x,-.05,z*1.1); g.add(f); fl.push(f); } g.userData.fl=fl; return g; }
const modelGroup=new THREE.Group(); scene.add(modelGroup); const animated=[];
function rebuildModels(){
  modelGroup.traverse(o=>o.geometry&&o.geometry.dispose()); modelGroup.clear(); animated.length=0;
  for(const s of SPOTS){ s.top=state.mode==='g3d'?4:2; const fn=BUILD[s.model]; if(!fn||!state.sculpt) continue; const m=sh(fn()); const k=CONFIG.MODEL_SCALE*(s.mainland?.62:1); m.scale.setScalar(k);
    let p=s.water?s.raw.clone():s.pos.clone();
    if(s.water && !s.mainland){ const out=new THREE.Vector2(p.x-cen.x,p.z-cen.z).normalize(); if(['snorkel','semisub'].includes(s.model)){ p.x+=out.x*14; p.z+=out.y*14; } p.y=['reef'].includes(s.model)?-.2:0; if(s.model==='vase') p.y=Math.max(-.4,heightAt(p.x,p.z)-.4); }
    if(s.mainland) p.y=s.water?0:2.05;
    m.position.copy(p); const out=Math.atan2(p.x-(s.mainland?MLC.x:cen.x), p.z-(s.mainland?MLC.z:cen.z)); m.rotation.y=out;
    if(s.model==='church'&&s.mainland){ m.position.y=2.05; }
    modelGroup.add(m); s.modelObj=m; const bb=new THREE.Box3().setFromObject(m); s.top=Math.max(2,bb.max.y-s.pos.y);
    if(m.userData.lamp) animated.push({ type:'lamp', o:m.userData.lamp }); }
  // 海龜：在常見海龜出沒處繞圈
  [['zhongao',10],['snorkel',9],['vase',12],['gebanwan',9]].forEach(([id,r],i)=>{ const s=spotById[id]; const t=makeTurtle(); const out=new THREE.Vector2(s.raw.x-cen.x,s.raw.z-cen.z).normalize();
    const c=new THREE.Vector3(s.raw.x+out.x*16,-.35,s.raw.z+out.y*16); t.scale.setScalar(.9); modelGroup.add(t); animated.push({ type:'turtle', o:t, c, r, ph:i*1.7 }); });
  // 交通船：東港碼頭 ⇄ 白沙觀光港
  const f=sh(boat(9,MAT.blue)); f.scale.setScalar(1.1); modelGroup.add(f); animated.push({ type:'ferry', o:f, a:spotById.pier.pos.clone(), b:spotById.port.raw.clone() });
}

/* =====================================================================
 * 8. 標記（光柱＋標籤）
 * ===================================================================== */
const markerGroup=new THREE.Group(); scene.add(markerGroup);
const labels=[], hitMeshes=[], markerById=new Map(); const PILLAR_H=14;
const pillarGeo=new THREE.CylinderGeometry(.5,.5,PILLAR_H,12,1,true);
const pillarMats=DAY_COLORS.map(c=>new THREE.ShaderMaterial({ transparent:true, depthWrite:false, blending:THREE.AdditiveBlending, side:THREE.DoubleSide, toneMapped:false,
  uniforms:{ uColor:{value:new THREE.Color(c)}, uTime:{value:0} },
  vertexShader:`varying float vH; void main(){ vH=position.y/${PILLAR_H.toFixed(1)}+.5; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader:`uniform vec3 uColor; uniform float uTime; varying float vH; void main(){ gl_FragColor=vec4(uColor,(1.0-vH)*.85*(.75+.25*sin(uTime*3.0)));
    #include <colorspace_fragment>
  }` }));
const headGeo=new THREE.SphereGeometry(1.5,20,14);
const headMats=DAY_COLORS.map(c=>new THREE.MeshStandardMaterial({ color:c, emissive:c, emissiveIntensity:.55, roughness:.4 }));
const hitGeo=new THREE.SphereGeometry(6,8,6), hitMat=new THREE.MeshBasicMaterial({ transparent:true, opacity:0, depthWrite:false });
function rebuildMarkers(){
  labels.forEach(l=>l.removeFromParent()); labels.length=0; hitMeshes.length=0; markerById.clear(); markerGroup.clear();
  const info=new Map();   // spotId -> [{di, n}]
  const add=(di,d)=>d.stops.forEach((st,i)=>{ if(!info.has(st.s)) info.set(st.s,[]); info.get(st.s).push({ di, n:i+1 }); });
  if(isOverview()) state.days.forEach((d,i)=>add(i,d)); else add(state.active,day());
  const used=usedAnywhere();
  for(const s of SPOTS){
    const g=new THREE.Group(); g.position.copy(s.pos); markerGroup.add(g); markerById.set(s.id,g);
    const el=document.createElement('div'); const it=info.get(s.id); const base=(state.mode==='g3d'?4:(s.top||2))+.5; let top;
    if(it){ const di=it[0].di;
      const p=new THREE.Mesh(pillarGeo,pillarMats[di]); p.position.y=base+PILLAR_H/2; g.add(p);
      const h=new THREE.Mesh(headGeo,headMats[di]); h.position.y=base+PILLAR_H+1; g.add(h); g.userData.head=h; g.userData.hy=h.position.y;
      const badges = isOverview() ? [...new Set(it.map(x=>x.di))].map(k=>`<span class="n" style="background:${DAY_COLORS[k]}">${esc(state.days[k].md)}</span>`).join('')
                                  : `<span class="n" style="background:${DAY_COLORS[di]}">${it.map(x=>x.n).join('·')}</span>`;
      el.className='mk'; el.innerHTML=badges+esc(s.name); top=base+PILLAR_H+4;
    } else { el.className='dot'+(!used.has(s.id)?' cand':''); el.innerHTML=`<span>${esc(s.name)}</span>`; top=base+.5; }
    const hit=new THREE.Mesh(hitGeo,hitMat); hit.position.y=Math.min(top,8); hit.userData.id=s.id; g.add(hit); hitMeshes.push(hit);
    el.addEventListener('click',e=>{ e.stopPropagation(); selectSpot(s.id,true); });
    el.addEventListener('mouseenter',()=>setHover(s.id)); el.addEventListener('mouseleave',()=>setHover(null));
    const lab=new CSS2DObject(el); lab.position.set(0,top,0); lab.center.set(it?.5:0,1); g.add(lab); labels.push(lab); g.userData.el=el;
  }
}
function setHover(id){ if(state.hovered===id) return; const prev=markerById.get(state.hovered); if(prev) prev.userData.el.classList.remove('hl');
  state.hovered=id; const g=markerById.get(id); if(g) g.userData.el.classList.add('hl'); canvas.style.cursor=id?'pointer':''; }

/* =====================================================================
 * 9. 攝影機飛躍
 * ===================================================================== */
const panel=$('#panel');
function flyTo(target,dist=80,dur=1.4){ const dir=camera.position.clone().sub(controls.target); dir.y=0; if(dir.lengthSq()<1e-6) dir.set(0,0,1); dir.normalize();
  const el=.92, cp=target.clone().add(dir.multiplyScalar(Math.cos(el)*dist)); cp.y=target.y+Math.sin(el)*dist;
  gsap.to(controls.target,{x:target.x,y:target.y,z:target.z,duration:dur,ease:'power3.inOut'});
  gsap.to(camera.position,{x:cp.x,y:cp.y,z:cp.z,duration:dur,ease:'power3.inOut',onUpdate:()=>controls.update()}); }
function flyToPoints(pts){ if(!pts.length) return; const box=new THREE.Box3().setFromPoints(pts), c=box.getCenter(new THREE.Vector3()), sz=box.getSize(new THREE.Vector3());
  const mobile=innerWidth<=760, open=!panel.classList.contains('collapsed'), railW=mobile?70:104;
  const usableW=innerWidth-railW-(!mobile&&open?360:0), usableH=innerHeight-90-(mobile?(open?Math.min(innerHeight*.5,460):70):0);
  const vf=camera.fov*Math.PI/180, hf=2*Math.atan(Math.tan(vf/2)*usableW/innerHeight), fit=Math.min(vf*usableH/innerHeight,hf);
  const dist=(Math.max(sz.x,sz.z)*.5+25)/Math.tan(fit/2)*1.05;
  const dir=camera.position.clone().sub(controls.target); dir.y=0; if(dir.lengthSq()<1e-6) dir.set(0,0,1); dir.normalize();
  const right=new THREE.Vector3(dir.z,0,-dir.x), visW=2*dist*Math.tan(vf/2)*innerWidth/innerHeight, visH=2*dist*Math.tan(vf/2);
  const t=c.clone().setY(Math.max(0,c.y-4)); const leftPx=railW+(!mobile&&open?360:0);
  t.addScaledVector(right,-(leftPx/innerWidth)*visW*.5);
  if(mobile) t.addScaledVector(dir,((innerHeight-usableH-90)/innerHeight)*visH*.55);
  flyTo(t,dist,1.6); }
const flyToDay=()=>flyToPoints((isOverview()?state.days.flatMap(d=>d.stops):day().stops).map(st=>spotById[st.s].pos));

/* =====================================================================
 * 10. UI：左側日期 rail、面板
 * ===================================================================== */
function renderRail(){
  $('#rail').innerHTML=`<button class="ri map${isOverview()?' active':''}" data-i="-1" aria-label="地圖總覽"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z"/><path d="M9 4v14M15 6v14"/></svg><b style="font-size:13px">地圖</b><small>總覽</small></button><div class="rsep"></div>`
    + state.days.map((d,i)=>`<button class="ri${i===state.active?' active':''}" data-i="${i}" aria-label="${esc(d.md)}"><i style="background:${DAY_COLORS[i]}"></i><b>${esc(d.md)}</b><small>${esc(d.wd)}</small></button>`).join('');
  $('#rail').querySelectorAll('.ri').forEach(b=>b.onclick=()=>setDay(+b.dataset.i));
}
function renderStats(){
  if(isOverview()){ let km=0,f=0,n=0; state.days.forEach(d=>{ const s=dayStats(d); km+=s.km; f+=s.f; n+=d.stops.length; });
    $('#stats').innerHTML=`<span>6 天島上騎乘<br><b>${km.toFixed(1)} km</b></span><span>總站數<br><b>${n}</b></span><span>交通船<br><b>${f} 趟</b></span>`; return; }
  const s=dayStats(day()), min=Math.round(s.km/CONFIG.SCOOTER_KMH*60);
  $('#stats').innerHTML=(s.km>0?`<span>島上騎乘<br><b>${s.km.toFixed(1)} km</b></span><span>約<br><b>${min} 分鐘</b></span>`:'')+(s.mkm>0?`<span>東港移動<br><b>${s.mkm.toFixed(1)} km</b></span>`:'')+(s.f?`<span>交通船<br><b>${s.f} 趟</b></span>`:'');
}
let drag=null;
function renderPanel(){
  const ov=isOverview(); $('#optRow').style.display=ov?'none':'flex';
  if(ov){ $('#dayTitle').textContent='地圖總覽｜6 天行程'; $('#dayDate').textContent='1/29（五）– 2/3（三）・每天一個顏色';
    $('#stopList').innerHTML=''; $('#dayCards').innerHTML=state.days.map((d,i)=>{ const s=dayStats(d); return `<button class="dcard" data-i="${i}"><i style="background:${DAY_COLORS[i]}"></i><span><b>${esc(d.md)}（${esc(d.wd.slice(1))}）</b><span class="t">${esc(d.title)}</span><br><span class="k">${d.stops.length} 站${s.km>0?`・島上 ${s.km.toFixed(1)} km`:''}${s.f?'・搭船':''}</span></span></button>`; }).join('');
    $('#dayCards').querySelectorAll('.dcard').forEach(b=>b.onclick=()=>setDay(+b.dataset.i));
    $('#tip').textContent='點左側日期或上面的卡片，進入當天行程。地標模型是放大的示意造型；座標以官方資料為準，標註「估計」的請以 Google 地圖確認。';
    $('#legend').innerHTML=state.days.map((d,i)=>`<i style="background:${DAY_COLORS[i]}"></i>${esc(d.md)} ${esc(d.title.split('→')[0])}`).join('<br>');
  } else {
    const d=day(), n=d.stops.length; $('#dayCards').innerHTML='';
    $('#dayTitle').textContent=`${d.md}｜${d.title}`; $('#dayDate').textContent=`${d.wd}・${n} 站`;
    const ul=$('#stopList');
    ul.innerHTML=d.stops.map((st,i)=>{ const s=spotById[st.s]; return `<li class="stop${i===state.cursor?' cursor':''}" data-i="${i}"><span class="handle" aria-label="拖曳排序">⋮⋮</span><span class="badge" style="background:${s.mainland?'#4b8bd6':DAY_COLORS[state.active]}">${i+1}</span>
      <div class="info"><div class="time">${esc(st.t)}</div><div class="name">${esc(s.name)}</div><div class="note">${esc(st.n)}</div></div>
      <div class="ctrl"><button data-a="up" ${i===0?'disabled':''} aria-label="上移">▲</button><button data-a="down" ${i===n-1?'disabled':''} aria-label="下移">▼</button></div></li>`; }).join('');
    ul.querySelectorAll('.stop').forEach(li=>{ const i=+li.dataset.i;
      li.querySelector('.info').onclick=()=>{ state.cursor=i; renderPanel(); selectSpot(d.stops[i].s,true); };
      li.querySelector('[data-a=up]').onclick=()=>moveStop(i,i-1); li.querySelector('[data-a=down]').onclick=()=>moveStop(i,i+1);
      const h=li.querySelector('.handle');
      h.addEventListener('pointerdown',e=>{ e.preventDefault(); h.setPointerCapture(e.pointerId); drag={from:i,to:i}; li.classList.add('dragging'); });
      h.addEventListener('pointermove',e=>{ if(!drag) return; const items=[...ul.children]; items.forEach(x=>x.classList.remove('db','da')); let idx=items.length-1, before=false;
        for(let k=0;k<items.length;k++){ const r=items[k].getBoundingClientRect(); if(e.clientY<r.top+r.height/2){ idx=k; before=true; break; } }
        if(before){ items[idx].classList.add('db'); drag.to=idx>drag.from?idx-1:idx; } else { items[idx].classList.add('da'); drag.to=idx; }
        const bx=ul.parentElement.getBoundingClientRect(); if(e.clientY<bx.top+40) ul.parentElement.scrollTop-=8; else if(e.clientY>bx.bottom-40) ul.parentElement.scrollTop+=8; });
      const end=()=>{ if(!drag) return; const {from,to}=drag; drag=null; if(from!==to) moveStop(from,to); else renderPanel(); };
      h.addEventListener('pointerup',end); h.addEventListener('pointercancel',end); });
    $('#tip').textContent='拖曳 ⋮⋮ 或用 ▲▼ 調整順序，3D 路線會立刻重算。排序後時間不會自動改，記得自己調整。';
    $('#legend').innerHTML=`<i style="background:${DAY_COLORS[state.active]}"></i>${esc(d.md)} 路線（流動方向＝前進方向）<br><i style="background:#f3e9d7"></i>道路（示意）<br><i style="background:#36c5c9"></i>還沒排的候選景點`;
  }
  const used=usedAnywhere(), pool=SPOTS.filter(s=>!s.mainland&&!used.has(s.id));
  $('#pool').innerHTML=pool.length?pool.map(s=>`<button class="chip" data-id="${s.id}">${esc(s.name)}</button>`).join(''):'<span class="tip">都排進去了</span>';
  $('#pool').querySelectorAll('.chip').forEach(b=>b.onclick=()=>selectSpot(b.dataset.id,true));
}
function refresh(){ save(); renderPanel(); rebuildMarkers(); rebuildRoute(); }
function moveStop(from,to){ const a=day().stops; if(to<0||to>=a.length) return; const [it]=a.splice(from,1); a.splice(to,0,it); state.cursor=to; refresh(); }
function setDay(i){ state.active=i; state.cursor=0; document.body.classList.toggle('ov',i<0); renderRail(); refresh(); flyToDay(); closeModal(); }
function setNext(id){
  if(isOverview()){ toast('先從左側選一天，再把景點加進那一天'); return; }
  const a=day().stops, c=clamp(state.cursor,0,a.length-1); let j=a.findIndex((st,k)=>st.s===id&&k>c); if(j<0) j=a.findIndex(st=>st.s===id);
  if(j>=0&&j!==c){ const [it]=a.splice(j,1); const at=j<c?c:c+1; a.splice(at,0,it); state.cursor=at; }
  else if(j<0){ a.splice(c+1,0,{ s:id, t:'（自訂時間）', n:'新加入的景點' }); state.cursor=c+1; }
  refresh(); toast(`已把「${spotById[id].name}」排在第 ${state.cursor+1} 站`); }
function bearing(id){ const p=spotById[id].pos; return Math.atan2(p.x-cen.x,-(p.z-cen.z)); }
function optimize(mode){
  const a=day().stops, slots=a.map((st,i)=>i).filter(i=>!spotById[a[i].s].mainland); if(slots.length<3){ toast('島上的站太少，不需要最佳化'); return; }
  const sub=slots.map(i=>a[i]), first=sub[0]; let rest=sub.slice(1), ordered;
  if(mode==='short'){ const all=[first,...rest], n=all.length, D=all.map(x=>all.map(y=>segCost(x.s,y.s))); let route=[0], left=new Set(rest.map((_,k)=>k+1));
    while(left.size){ const last=route[route.length-1]; let best=-1,bd=Infinity; for(const k of left) if(D[last][k]<bd){bd=D[last][k];best=k;} route.push(best); left.delete(best); }
    const cost=r=>{ let s=0; for(let k=0;k<r.length-1;k++) s+=D[r[k]][r[k+1]]; return s; }; let imp=true;
    while(imp){ imp=false; for(let i=1;i<n-1;i++) for(let k=i+1;k<n;k++){ const r=[...route.slice(0,i),...route.slice(i,k+1).reverse(),...route.slice(k+1)]; if(cost(r)+1e-6<cost(route)){ route=r; imp=true; } } }
    ordered=route.map(k=>all[k]);
  } else { const b0=bearing(first.s), norm=v=>((v%(2*Math.PI))+2*Math.PI)%(2*Math.PI);
    rest.sort((p,q)=>{ const dp=norm(bearing(p.s)-b0), dq=norm(bearing(q.s)-b0); return mode==='cw'?dp-dq:dq-dp; }); ordered=[first,...rest]; }
  slots.forEach((slot,k)=>a[slot]=ordered[k]); state.cursor=0; refresh(); toast('已重新排序（第一站固定）。時間欄位沒有跟著改，記得自己調整'); }

/* =====================================================================
 * 11. 景點詳情視窗、照片輪播、燈箱
 * ===================================================================== */
function photoList(s){ const list=(s.photos||[]).map((p,i)=>({ src:p.commons?commonsUrl(p.commons):p.url, page:p.commons?commonsPage(p.commons):'', caption:p.caption||s.name, credit:p.credit||(p.commons?'Wikimedia Commons':''), i }));
  if(!list.length) list.push({ src:placeholder(s,0), caption:'還沒有授權照片', credit:'', page:'', i:0 }); return list; }
function selectSpot(id,open){ const s=spotById[id]; if(!isOverview()){ const k=day().stops.findIndex(st=>st.s===id); if(k>=0){ state.cursor=k; renderPanel(); } }
  setHover(id); flyTo(s.pos.clone().setY(s.pos.y+3),s.mainland?45:55); if(open) openModal(id); }
function openModal(id){
  const s=spotById[id], ph=photoList(s), inDay=!isOverview()&&day().stops.some(st=>st.s===id), days=state.days.map((d,i)=>d.stops.some(st=>st.s===id)?i:-1).filter(i=>i>=0);
  const gq=encodeURIComponent((s.mainland?'東港 ':'小琉球 ')+s.name.replace(/（.*?）/g,''));
  $('#card').innerHTML=`<div class="car"><button class="close" id="mClose" aria-label="關閉">×</button>
    <div class="slides" id="slides">${ph.map(p=>`<div class="slide"><img loading="lazy" alt="${esc(p.caption)}" src="${esc(p.src)}" data-i="${p.i}"><div class="cap">${esc(p.caption)}${p.credit?`<small>${esc(p.credit)}</small>`:''}</div></div>`).join('')}</div>
    ${ph.length>1?`<button class="navb p" id="pv" aria-label="上一張">‹</button><button class="navb nx" id="nx" aria-label="下一張">›</button><div class="dots" id="dots">${ph.map((_,i)=>`<i class="${i?'':'on'}"></i>`).join('')}</div>`:''}</div>
    <div class="cb"><h2>${esc(s.name)}</h2>
    <div class="tags">${days.map(i=>`<span style="background:${DAY_COLORS[i]};color:#fff">${esc(state.days[i].md)}</span>`).join('')}${s.mainland?'<span class="c">東港・本島</span>':''}${!days.length?'<span class="c">還沒排進行程</span>':''}${(s.tags||[]).map(t=>`<span>${esc(t)}</span>`).join('')}</div>
    <p class="intro">${esc(s.intro)}</p>
    <div class="grid"><div><b>建議停留</b>${esc(s.stay)}</div><div><b>最佳時段</b>${esc(s.best)}</div><div class="w"><b>潮汐／注意事項</b>${esc(s.tide)}</div><div class="w"><b>交通貼士</b>${esc(s.transport)}</div></div>
    <div class="acts"><button class="pri" id="mNext">${isOverview()?'先選一天再加入':(inDay?'設為下一站':'加入今天（下一站）')}</button><button id="mFocus">在 3D 地圖上聚焦</button>
      <a href="https://www.google.com/maps/search/?api=1&query=${gq}" target="_blank" rel="noopener">Google 地圖</a><a href="https://www.google.com/search?tbm=isch&q=${gq}" target="_blank" rel="noopener">更多照片</a></div>
    <div class="coord">座標${s.approx?'（估計）':'（官方／Wikipedia）'} ${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}${ph.some(p=>p.page)?'・照片來自 Wikimedia Commons，點開大圖可看授權':''}</div></div>`;
  $('#modal').classList.add('open'); $('#mClose').onclick=closeModal; $('#mNext').onclick=()=>{ setNext(id); if(!isOverview()) closeModal(); };
  $('#mFocus').onclick=()=>{ closeModal(); flyTo(s.pos.clone().setY(s.pos.y+3),32); };
  const sl=$('#slides');
  sl.querySelectorAll('img').forEach(img=>{ img.onerror=()=>{ img.onerror=null; img.src=placeholder(s,+img.dataset.i,'照片載入失敗（這個預覽環境擋外部圖片，用瀏覽器開檔案即可）'); };
    img.onclick=()=>{ const p=ph[+img.dataset.i]; $('#lbImg').src=img.src; $('#lbTxt').innerHTML=`${esc(p.caption)}<small>${esc(p.credit)}${p.page?` ・ <a href="${esc(p.page)}" target="_blank" rel="noopener">來源與授權</a>`:''}</small>`; $('#lb').classList.add('open'); }; });
  if(ph.length>1){ const go=d=>sl.scrollBy({left:d*sl.clientWidth,behavior:'smooth'}); $('#pv').onclick=()=>go(-1); $('#nx').onclick=()=>go(1);
    sl.onscroll=()=>{ const i=Math.round(sl.scrollLeft/sl.clientWidth); $('#dots').querySelectorAll('i').forEach((d,k)=>d.classList.toggle('on',k===i)); }; }
}
function closeModal(){ $('#modal').classList.remove('open'); }
$('#modal').addEventListener('click',e=>{ if(e.target.id==='modal') closeModal(); });
$('#lbClose').onclick=()=>$('#lb').classList.remove('open'); $('#lb').addEventListener('click',e=>{ if(e.target.id==='lb') $('#lb').classList.remove('open'); });
addEventListener('keydown',e=>{ if(e.key==='Escape'){ $('#lb').classList.remove('open'); closeModal(); }
  if($('#modal').classList.contains('open')&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){ const sl=$('#slides'); sl&&sl.scrollBy({left:(e.key==='ArrowLeft'?-1:1)*sl.clientWidth,behavior:'smooth'}); } });

/* =====================================================================
 * 12. 點擊與懸停
 * ===================================================================== */
const ray=new THREE.Raycaster(), ptr=new THREE.Vector2(); let down=null;
function pick(e){ const r=canvas.getBoundingClientRect(); ptr.set(((e.clientX-r.left)/r.width)*2-1,-((e.clientY-r.top)/r.height)*2+1); ray.setFromCamera(ptr,camera); const h=ray.intersectObjects(hitMeshes,false)[0]; return h?h.object.userData.id:null; }
canvas.addEventListener('pointerdown',e=>{ down={x:e.clientX,y:e.clientY,t:performance.now()}; });
canvas.addEventListener('pointerup',e=>{ if(!down) return; const mv=Math.hypot(e.clientX-down.x,e.clientY-down.y), dt=performance.now()-down.t; down=null; if(mv<6&&dt<600){ const id=pick(e); if(id) selectSpot(id,true); } });
canvas.addEventListener('pointermove',e=>{ if(e.pointerType==='mouse'&&!down) setHover(pick(e)); });
function togglePanel(force){ const c=force??!panel.classList.contains('collapsed'); panel.classList.toggle('collapsed',c); document.body.classList.toggle('pc',c); $('#btnCollapse').textContent=innerWidth<=760?(c?'︿':'﹀'):(c?'›':'‹'); }
$('#btnCollapse').onclick=e=>{ e.stopPropagation(); togglePanel(); }; $('#openPanel').onclick=()=>togglePanel(false);
$('#ph').addEventListener('click',e=>{ if(innerWidth<=760&&panel.classList.contains('collapsed')&&!e.target.closest('button')) togglePanel(false); });
$('#optShort').onclick=()=>optimize('short'); $('#optCW').onclick=()=>optimize('cw'); $('#optCCW').onclick=()=>optimize('ccw');
$('#optReset').onclick=()=>{ state.days[state.active]=clone(ITINERARY[state.active]); state.cursor=0; refresh(); toast('已還原這一天的原始行程'); };
$('#btnIsland').onclick=()=>flyToPoints(coastSmooth); $('#btnDonggang').onclick=()=>flyTo(MLC.clone().setY(2),190,1.6); $('#btnDay').onclick=flyToDay;

/* =====================================================================
 * 13. 圖層：插畫／Esri 衛星／Google 2D 圖磚／Google 3D 實景（皆在瀏覽器端即時載入）
 * ===================================================================== */
const lon2tx=(lon,z)=>(lon+180)/360*2**z;
const lat2ty=(lat,z)=>{ const r=lat*Math.PI/180; return (1-Math.log(Math.tan(r)+1/Math.cos(r))/Math.PI)/2*2**z; };
const tileURL=(tpl,z,x,y)=>tpl.replace('{z}',z).replace('{x}',x).replace('{y}',y);
function loadImg(url,ms=15000){ return new Promise((res,rej)=>{ const im=new Image(); im.crossOrigin='anonymous'; const t=setTimeout(()=>rej(new Error('timeout')),ms); im.onload=()=>{ clearTimeout(t); res(im); }; im.onerror=()=>{ clearTimeout(t); rej(new Error('load')); }; im.src=url; }); }
async function mosaicRaw(tpl,z,bb,ts=256,onTile){
  const x0=Math.floor(lon2tx(bb.w,z)), x1=Math.floor(lon2tx(bb.e,z)), y0=Math.floor(lat2ty(bb.n,z)), y1=Math.floor(lat2ty(bb.s,z)), nx=x1-x0+1, ny=y1-y0+1;
  const cv=document.createElement('canvas'); cv.width=nx*ts; cv.height=ny*ts; const cx=cv.getContext('2d',{willReadFrequently:true}); let fail=0; const jobs=[];
  for(let y=y0;y<=y1;y++) for(let x=x0;x<=x1;x++) jobs.push(loadImg(tileURL(tpl,z,x,y)).then(im=>{ cx.drawImage(im,(x-x0)*ts,(y-y0)*ts,ts,ts); onTile&&onTile(); }).catch(()=>{ fail++; }));
  await Promise.all(jobs); if(fail>jobs.length*.15) throw new Error(`圖磚載入失敗 ${fail}/${jobs.length}`);
  return { cv, cx, x0, y0, z, ts, w:cv.width, h:cv.height };
}
function cropToBBox(m,bb,maxPx){ const z=m.z, T=m.ts, px=(lon2tx(bb.w,z)-m.x0)*T, py=(lat2ty(bb.n,z)-m.y0)*T, pw=(lon2tx(bb.e,z)-lon2tx(bb.w,z))*T, phh=(lat2ty(bb.s,z)-lat2ty(bb.n,z))*T;
  const sc=Math.min(1,maxPx/Math.max(pw,phh)), out=document.createElement('canvas'); out.width=Math.round(pw*sc); out.height=Math.round(phh*sc);
  out.getContext('2d').drawImage(m.cv,px,py,pw,phh,0,0,out.width,out.height); return out; }
const mainlandBBox=()=>{ const c=CONFIG.MAINLAND_CENTER, rm=(CONFIG.MAINLAND_R+3)/CONFIG.MAINLAND_SCALE*CONFIG.UNIT_M, dLat=rm/M_LAT, dLon=rm/(111320*Math.cos(c.lat*Math.PI/180)); return { n:c.lat+dLat, s:c.lat-dLat, w:c.lon-dLon, e:c.lon+dLon }; };
const SAT_BOUNDS=(()=>{ const b=CONFIG.ISLAND_BBOX, nw=toLocal(b.n,b.w), se=toLocal(b.s,b.e); return new THREE.Vector4(nw.x,nw.z,se.x,se.z); })();
const LS_KEY='xlq3d-gkey', LS_LAYER='xlq3d-layer';
const getKey=()=>{ try{ return localStorage.getItem(LS_KEY)||''; }catch(e){ return ''; } };
const msg=t=>{ const m=$('#loadMsg'); if(m) m.textContent=t; const s=$('#layerStatus'); if(s) s.textContent=t; };

/* ---- 13-1 真實高程（AWS Terrarium：高度 = R*256 + G + B/256 − 32768）＋ 自動抽出海岸線 ---- */
let satMesh=null, demReady=false, demCoast=null, curImagery=null; const imagery={};
async function loadDEM(){
  if(demReady) return; const bb=CONFIG.ISLAND_BBOX; msg('下載高程資料…');
  const dm=await mosaicRaw(CONFIG.DEM_URL,CONFIG.DEM_Z,bb); const px=dm.cx.getImageData(0,0,dm.w,dm.h).data, H=new Float32Array(dm.w*dm.h);
  for(let i=0;i<H.length;i++) H[i]=px[i*4]*256+px[i*4+1]+px[i*4+2]/256-32768;
  DEM={ z:dm.z, x0:dm.x0, y0:dm.y0, w:dm.w, h:dm.h, h_:H };
  const rs=[], c0=toLocal(22.3395,120.3715);
  for(let k=0;k<360;k++){ const a=k/360*Math.PI*2, dx=Math.sin(a), dz=-Math.cos(a); let last=0, miss=0;
    for(let r=0;r<320;r+=.5){ const ll=toLatLon(c0.x+dx*r,c0.z+dz*r); if(demMeters(ll.lat,ll.lon)>.6){ last=r; miss=0; } else if(++miss>16) break; } rs.push(last); }
  if(Math.max(...rs)<60){ DEM=null; throw new Error('高程資料不像小琉球'); }
  const sm=rs.map((_,i)=>{ let s=0; for(let k=-3;k<=3;k++) s+=rs[(i+k+360)%360]; return s/7; });
  demCoast=sm.map((r,k)=>{ const a=k/360*Math.PI*2; return { x:c0.x+Math.sin(a)*r, z:c0.z-Math.cos(a)*r }; });
  const W=SAT_BOUNDS.z-SAT_BOUNDS.x, D=SAT_BOUNDS.w-SAT_BOUNDS.y, g=new THREE.PlaneGeometry(W,D,280,280); g.rotateX(-Math.PI/2); g.translate(SAT_BOUNDS.x+W/2,0,SAT_BOUNDS.y+D/2);
  satMesh=new THREE.Mesh(g,new THREE.MeshStandardMaterial({ roughness:.95, color:0xffffff })); satMesh.receiveShadow=satMesh.castShadow=true; satMesh.visible=false; scene.add(satMesh);
  demReady=true;
}

/* ---- 13-2 影像：Esri 或 Google 2D 圖磚（Map Tiles API，需要你的金鑰） ---- */
const GMAP={ gsat:{ mapType:'satellite' }, ghyb:{ mapType:'satellite', layerTypes:['layerRoadmap'], overlay:false, scale:'scaleFactor2x', highDpi:true }, groad:{ mapType:'roadmap', scale:'scaleFactor2x', highDpi:true } };
async function googleSession(layer){ const key=getKey(); if(!key) throw new Error('nokey');
  const r=await fetch(`https://tile.googleapis.com/v1/createSession?key=${encodeURIComponent(key)}`,{ method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ ...GMAP[layer], language:'zh-TW', region:'TW' }) });
  if(!r.ok){ let t=''; try{ t=(await r.json()).error?.message||''; }catch(e){} throw new Error(`Google 拒絕建立工作階段（${r.status}）${t?'：'+t:''}`); }
  return (await r.json()).session; }
async function loadImagery(layer){
  if(imagery[layer]) return imagery[layer];
  const bb=CONFIG.ISLAND_BBOX, z=CONFIG.SAT_Z; let tpl, ts=256, attr;
  if(layer==='esri'){ tpl=CONFIG.SAT_URL; attr='衛星影像 © Esri, Maxar, Earthstar Geographics'; }
  else { const s=await googleSession(layer), k=encodeURIComponent(getKey()); tpl=`${CONFIG.GOOGLE_2D}/{z}/{x}/{y}?session=${s}&key=${k}`; ts=GMAP[layer].scale?512:256; attr='Google';
    try{ const v=await (await fetch(`https://tile.googleapis.com/tile/v1/viewport?session=${s}&key=${k}&zoom=${z}&north=${bb.n}&south=${bb.s}&east=${bb.e}&west=${bb.w}`)).json(); if(v.copyright) attr='Google｜'+v.copyright; }catch(e){} }
  const nT=(Math.floor(lon2tx(bb.e,z))-Math.floor(lon2tx(bb.w,z))+1)*(Math.floor(lat2ty(bb.s,z))-Math.floor(lat2ty(bb.n,z))+1); let done=0;
  const m=await mosaicRaw(tpl,z,bb,ts,()=>msg(`下載影像 ${++done}/${nT}`));
  const island=new THREE.CanvasTexture(cropToBBox(m,bb,4096)); island.colorSpace=THREE.SRGBColorSpace; island.anisotropy=renderer.capabilities.getMaxAnisotropy();
  let mainland=null; try{ const mb=mainlandBBox(), mm=await mosaicRaw(tpl,CONFIG.SAT_Z_MAINLAND,mb,ts); mainland=new THREE.CanvasTexture(cropToBBox(mm,mb,2048)); mainland.colorSpace=THREE.SRGBColorSpace; }catch(e){}
  return (imagery[layer]={ island, mainland, attr });
}

/* ---- 13-3 Google Photorealistic 3D Tiles（真實 3D 實景） ---- */
let g3d=null;
async function ensureGoogle3D(){
  if(g3d) return g3d; const key=getKey(); if(!key) throw new Error('nokey'); msg('載入 3D 實景模組…');
  const base=CONFIG.TILES3D_BASE;
  const [{ TilesRenderer }, { GoogleCloudAuthPlugin }, P, { DRACOLoader }]=await Promise.all([import(base+'index.three.js'), import(base+'index.core-plugins.js'), import(base+'index.three-plugins.js'), import('three/addons/loaders/DRACOLoader.js')]);
  const tiles=new TilesRenderer();
  tiles.registerPlugin(new GoogleCloudAuthPlugin({ apiToken:key, autoRefreshToken:true }));
  tiles.registerPlugin(new P.GLTFExtensionsPlugin({ dracoLoader:new DRACOLoader().setDecoderPath(CONFIG.DRACO_PATH+'gltf/') }));
  tiles.registerPlugin(new P.TileCompressionPlugin()); tiles.registerPlugin(new P.TilesFadePlugin());
  const DEG=Math.PI/180; tiles.registerPlugin(new P.ReorientationPlugin({ lat:CONFIG.ORIGIN.lat*DEG, lon:CONFIG.ORIGIN.lon*DEG, height:CONFIG.GEOID_M, recenter:true }));
  tiles.setCamera(camera); tiles.setResolutionFromRenderer(camera,renderer);
  const holder=new THREE.Group(); holder.scale.setScalar(1/CONFIG.UNIT_M); holder.add(tiles.group); holder.visible=false; scene.add(holder);
  let fails=0; tiles.addEventListener('load-error',()=>{ if(++fails===4) toast('Google 3D 圖磚載入失敗：請確認金鑰已啟用 Map Tiles API、且允許這個網址'); });
  const sea=toLocal(22.3395,120.3455);
  g3d={ tiles, holder, calibrated:false, sea:new THREE.Vector3(sea.x,0,sea.z), frame:0 }; return g3d;
}
// 自動校正海平面：在島外海上往下打射線，把海面對齊到 y=0
const calRay=new THREE.Raycaster();
function calibrateG3D(){ if(!g3d||g3d.calibrated) return; calRay.set(new THREE.Vector3(g3d.sea.x,300,g3d.sea.z),new THREE.Vector3(0,-1,0));
  const h=calRay.intersectObject(g3d.tiles.group,true)[0]; if(h&&Math.abs(h.point.y)<40){ g3d.holder.position.y-=h.point.y; g3d.calibrated=true; } }

/* ---- 13-4 套用圖層 ---- */
const LAYER_NAME={ art:'插畫', esri:'Esri 衛星', gsat:'Google 衛星', ghyb:'Google 混合', groad:'Google 地圖', g3d:'Google 3D' };
function updateAttr(){ const a=$('#attr');
  if(state.mode==='art'){ a.textContent=''; return; }
  if(state.mode==='g3d'){ const arr=[]; try{ g3d.tiles.getAttributions(arr); }catch(e){} const t=arr.filter(x=>x.type==='string').map(x=>x.value).join(' '); a.textContent='Google'+(t?'｜'+t:'')+'｜高程 AWS Terrain Tiles｜標記位置為示意'; return; }
  a.textContent=(curImagery?.attr||'')+'｜高程 AWS Terrain Tiles（SRTM）'+(state.sculpt?'｜地標為放大示意':''); }
function setMode(mode){
  state.mode=mode; document.body.classList.toggle('sat',mode!=='art');
  if(mode!=='art'&&demCoast) setCoastFromLocal(demCoast); else setCoastFromLatLon(COASTLINE);
  computeSDF();
  if(mode==='sat'&&satMesh){ const p=satMesh.geometry.attributes.position; for(let i=0;i<p.count;i++) p.setY(i,heightAt(p.getX(i),p.getZ(i))); p.needsUpdate=true; satMesh.geometry.computeVertexNormals(); }
  if(satMesh) satMesh.visible=mode==='sat'; terrain.visible=mode==='art'; if(g3d) g3d.holder.visible=mode==='g3d';
  waterMat.uniforms.uSat.value=mode==='art'?0:1; waterMat.uniforms.uSatA.value=mode==='g3d'?0:.18; waterMat.uniforms.uSatB.value.copy(SAT_BOUNDS); water.position.y=mode==='g3d'?.3:0;
  const mt=mode==='sat'?curImagery?.mainland:null; platTopMat.map=mt||null; platTopMat.color.set(mt?0xffffff:0x8fb07a); platTopMat.needsUpdate=true;
  buildWorldData(); rebuildModels(); refresh(); updateAttr();
}
function setLayerUI(layer,busy){ $('#btnLayer').textContent=busy?'載入中…':'圖層：'+LAYER_NAME[layer];
  document.querySelectorAll('#layers [data-l]').forEach(b=>b.classList.toggle('on',b.dataset.l===layer)); $('#vexRow').style.opacity=layer==='g3d'||layer==='art'?.4:1; }
let layerBusy=false;
async function applyLayer(layer,quiet){
  if(layerBusy) return; layerBusy=true; setLayerUI(state.layer,true);
  try{
    if(layer==='art'){ setMode('art'); }
    else if(layer==='g3d'){ if(!getKey()) throw new Error('nokey'); try{ await loadDEM(); }catch(e){} await ensureGoogle3D(); curImagery=null;
      if(state.sculpt){ state.sculpt=false; $('#chkSculpt').checked=false; } setMode('g3d'); if(!quiet) toast('Google 3D 實景載入中，靠近島嶼會越來越清楚'); }
    else { await loadDEM(); curImagery=await loadImagery(layer); satMesh.material.map=curImagery.island; satMesh.material.needsUpdate=true;
      if(state.mode==='g3d'&&!state.sculpt){ state.sculpt=true; $('#chkSculpt').checked=true; } setMode('sat'); }
    state.layer=layer; try{ localStorage.setItem(LS_LAYER,layer); }catch(e){} msg('');
  }catch(err){ if(!quiet) toast(err.message==='nokey'?'Google 圖層需要先在「圖層」裡貼上 API 金鑰':(String(err.message).startsWith('圖磚')||err.message==='timeout'||err.message==='Failed to fetch'||err.message==='Load failed'?'連不到圖磚伺服器（Claude 頁面會擋外部連線；請用瀏覽器開檔案，或檢查金鑰的網址限制）':'圖層載入失敗：'+err.message)); msg(''); }
  layerBusy=false; setLayerUI(state.layer);
}
// 圖層面板
$('#btnLayer').onclick=e=>{ e.stopPropagation(); $('#layers').classList.toggle('open'); };
document.addEventListener('click',e=>{ if(!e.target.closest('#layers')&&e.target.id!=='btnLayer') $('#layers').classList.remove('open'); });
document.querySelectorAll('#layers [data-l]').forEach(b=>b.onclick=()=>applyLayer(b.dataset.l));
$('#gkey').value=getKey();
$('#gkeySave').onclick=()=>{ const v=$('#gkey').value.trim(); try{ v?localStorage.setItem(LS_KEY,v):localStorage.removeItem(LS_KEY); }catch(e){} for(const k of Object.keys(imagery)) if(k!=='esri') delete imagery[k]; toast(v?'金鑰已存在這台裝置的瀏覽器':'已清除金鑰'); };
let vexT=null; $('#vex').oninput=e=>{ state.vex=+e.target.value; $('#vexVal').textContent=state.vex.toFixed(1)+'×'; clearTimeout(vexT); vexT=setTimeout(()=>{ if(state.mode==='sat') setMode('sat'); },250); };
$('#chkSculpt').onchange=e=>{ state.sculpt=e.target.checked; rebuildModels(); rebuildMarkers(); updateAttr(); };

/* =====================================================================
 * 14. 模式 A：Blender 模型（選用）
 * ===================================================================== */
async function loadModel(){
  const { GLTFLoader }=await import('three/addons/loaders/GLTFLoader.js'); const { DRACOLoader }=await import('three/addons/loaders/DRACOLoader.js');
  const loader=new GLTFLoader(), draco=new DRACOLoader(); draco.setDecoderPath(CONFIG.DRACO_PATH); loader.setDRACOLoader(draco);
  const root=(await loader.loadAsync(CONFIG.MODEL_URL)).scene, box=new THREE.Box3().setFromObject(root), size=box.getSize(new THREE.Vector3()), c=box.getCenter(new THREE.Vector3());
  const pb=new THREE.Box3().setFromPoints(POLY.map(p=>new THREE.Vector3(p.x,0,p.z))), ps=pb.getSize(new THREE.Vector3()), pc=pb.getCenter(new THREE.Vector3()), k=Math.max(ps.x,ps.z)/Math.max(size.x,size.z);
  root.scale.setScalar(k); root.position.set(pc.x-c.x*k,0,pc.z-c.z*k); root.traverse(o=>{ if(o.isMesh) o.castShadow=o.receiveShadow=true; });
  scene.add(root); root.updateMatrixWorld(true); modelRoot=root; terrain.visible=false; if(satMesh) satMesh.visible=false; buildWorldData(); rebuildModels(); refresh();
}

/* =====================================================================
 * 15. 啟動與動畫
 * ===================================================================== */
document.body.classList.add('ov'); setCoastFromLatLon(COASTLINE); computeSDF(); buildArtTerrain(); buildWorldData(); rebuildModels(); renderRail(); refresh();
if(innerWidth<=760) togglePanel(true);
if(CONFIG.MODEL_URL) loadModel().catch(err=>toast('模型載入失敗：'+err.message));
const clock=new THREE.Clock(), compass=$('#compass svg');
function loop(){
  const t=clock.getElapsedTime(); waterMat.uniforms.uTime.value=t; routeMats.forEach(m=>m.uniforms.uTime.value=t); pillarMats.forEach(m=>m.uniforms.uTime.value=t);
  markerGroup.children.forEach(g=>{ if(g.userData.head) g.userData.head.position.y=g.userData.hy+Math.sin(t*2+g.position.x)*.45; });
  for(const a of animated){
    if(a.type==='lamp') a.o.material.color.setHSL(.14,1,.6+.3*Math.max(0,Math.sin(t*2.2)));
    else if(a.type==='turtle'){ const ang=t*.25+a.ph; a.o.position.set(a.c.x+Math.cos(ang)*a.r,a.c.y+Math.sin(t*.8+a.ph)*.12,a.c.z+Math.sin(ang)*a.r); a.o.rotation.y=-ang; a.o.userData.fl.forEach((f,i)=>f.rotation.x=Math.sin(t*3+i)*.5*(i<2?1:.5)); }
    else if(a.type==='ferry'){ const u=(t*.018)%2, k=u<1?u:2-u, e=k*k*(3-2*k); a.o.position.lerpVectors(a.a,a.b,e); a.o.position.y=.1; const dx=a.b.x-a.a.x, dz=a.b.z-a.a.z; a.o.rotation.y=Math.atan2(-dz,dx)+(u<1?0:Math.PI); }
  }
  if(g3d&&state.mode==='g3d'){ camera.updateMatrixWorld(); g3d.tiles.setResolutionFromRenderer(camera,renderer); g3d.tiles.update(); if(++g3d.frame%30===0){ calibrateG3D(); updateAttr(); } }
  controls.update(); if(camera.position.y<5) camera.position.y=5; compass.style.transform=`rotate(${controls.getAzimuthalAngle()}rad)`;
  renderer.render(scene,camera); labelRenderer.render(scene,camera); requestAnimationFrame(loop);
}
loop();
setTimeout(()=>{ const l=$('#loading'); l.style.opacity=0; setTimeout(()=>l.remove(),700); flyToDay(); },300);
// 背景套用上次的圖層（預設 Esri 衛星；Google 圖層需要金鑰）
{ let saved='esri'; try{ saved=localStorage.getItem(LS_LAYER)||'esri'; }catch(e){} if(saved!=='art'&&saved!=='esri'&&!getKey()) saved='esri';
  setLayerUI('art'); if(saved!=='art') applyLayer(saved,true).then(()=>{ if(state.layer==='art') toast('這裡連不到圖磚，目前是插畫地形；用瀏覽器開檔案即可切換衛星或 Google 圖層'); else flyToDay(); }); }
addEventListener('resize',()=>{ camera.aspect=innerWidth/innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth,innerHeight); labelRenderer.setSize(innerWidth,innerHeight); });
window.__xlq={ state, SPOTS, segment, setMode, applyLayer, ensureGoogle3D, get g3d(){ return g3d; } };
