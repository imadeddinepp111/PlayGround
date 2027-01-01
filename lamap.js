import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// =====================================================================================
// LOS ANGELES — full switchable map built procedurally for MADAR.
// Geography (scaled): Pacific coast on the west, Santa Monica Bay & Palos Verdes in the
// south-west, San Gabriel / Santa Monica mountains to the north, LA River & harbor to
// the south-east. 100% original layout, names & geometry — inspired by the city, not a
// copy of any game map.
// =====================================================================================
export function buildLosAngelesWorld(ctx){
 const {canvasTex,seeded,clamp,smoothstep,MAX_ANISO,isMobile,seaLevel,makeWaterNormalTexture}=ctx;
 const root=new THREE.Group();root.name='los-angeles-world';
 const staticRoot=new THREE.Group();staticRoot.name='la-static';root.add(staticRoot);
 const dynRoot=new THREE.Group();dynRoot.name='la-dynamic';root.add(dynRoot);
 const rand=seeded(90210);
 const colliders=[];
 const BASE=6.35;               // LA basin table elevation
 const MAP_R=220,MAP_C=110;
 const lowSpec=!!isMobile;
 const COUNT=lowSpec?0.6:1.0;
 const BOUNDS={xMin:-600,xMax:690,zMin:-1010,zMax:668};
 // Terrain grid + road-bench grading dimensions (shared by the terrain mesh builder and height field).
 const LA_TERRAIN_W=1720,LA_TERRAIN_D=1900,LA_TERRAIN_CX=0,LA_TERRAIN_CZ=-140;
 const LA_TERRAIN_SEGX=lowSpec?164:300,LA_TERRAIN_SEGZ=lowSpec?184:344;
 const LA_TERRAIN_STEP=Math.max(LA_TERRAIN_W/LA_TERRAIN_SEGX,LA_TERRAIN_D/LA_TERRAIN_SEGZ);
 const LA_GRADE_CORE_PAD=LA_TERRAIN_STEP+1.1;
 const LA_GRADE_FEATHER=lowSpec?15:11;
 const LA_ROAD_SINK=.11;
 // Northern desert valley (original "Blaine-style" expansion): salt lake, small town,
 // desert air base and Eagle Peak, linked to the city by a highway pass through the hills.
 const DESERT_TOWN={x:-30,z:-782,hx:108,hz:90,y:BASE+8.4};
 const DESERT_LAKE={x:-320,z:-820,rx:140,rz:78};
 const DESERT_AIR={x:225,z:-824,hx:82,hz:46,y:BASE+8.7};
 const DESERT_PEAK={x:565,z:-895};
 // US-101 continues north through Cahuenga Pass as Desert Hwy into Sundown; Sonora Hwy
 // loops from the air base back down to I-710 so the whole valley is a drivable circuit.
 const DESERT_HWY=[[-156,-620],[-150,-644],[-138,-668],[-122,-690],[-110,-700]];
 const DESERT_LOOP=[[300,-780],[338,-784],[368,-800],[383,-778],[384,-742],[366,-696],[350,-660],[342,-640]];
 const DESERT_CUTS=[
  {pts:DESERT_HWY,core:9,feather:42,y0:BASE+2.3,y1:BASE+8.4},
  {pts:DESERT_LOOP,core:9,feather:38,y0:BASE+8.7,y1:BASE+8.0},
  {pts:[[50,-780],[300,-780]],core:8,feather:26,y0:BASE+8.4,y1:BASE+8.7},
 ];
 // Original character homes (inspired by the three protagonists) — centred in reserved city blocks.
 const HERO_HOUSES={
  michael:{x:-304.5,z:-59.5,rot:0},
  franklin:{x:-59.5,z:327.5,rot:0},
  trevor:{x:-90,z:-840,rot:0},
 };

 // ---------- small math helpers ----------
 const smoothCurve=(v,pts)=>{
  if(v<=pts[0][1])return pts[0][0];
  for(let i=0;i<pts.length-1;i++){
   if(v<=pts[i+1][1]){
    let t=(v-pts[i][1])/(pts[i+1][1]-pts[i][1]);t=t*t*(3-2*t);
    return pts[i][0]+(pts[i+1][0]-pts[i][0])*t;
   }
  }
  return pts[pts.length-1][0];
 };
 const rectMask=(x,z,cx,cz,hx,hz,feather=8)=>{
  const fx=1-smoothstep(hx-feather,hx+feather,Math.abs(x-cx));
  const fz=1-smoothstep(hz-feather,hz+feather,Math.abs(z-cz));
  return fx*fz;
 };
 const ellMask=(x,z,cx,cz,rx,rz,feather=6)=>{
  const ex=(x-cx)/rx,ez=(z-cz)/rz;
  const d=Math.sqrt(ex*ex+ez*ez);
  return 1-smoothstep(1-feather/Math.min(rx,rz),1+feather/Math.min(rx,rz),d);
 };
 const gauss=(x,z,cx,cz,sx,sz)=>Math.exp(-(((x-cx)/sx)**2+((z-cz)/sz)**2));
 const hash2=(x,z)=>{const s=Math.sin(x*127.1+z*311.7)*43758.5453;return s-Math.floor(s);};

 // =====================================================================================
 // 1. COASTLINE, LAND MASK, HILLS & RIVER
 // =====================================================================================
 // West coast profile: x of shoreline (land is east of it) as a function of z.
 const COAST=[[-820,-700],[-720,-655],[-650,-615],[-585,-575],[-545,-520],[-518,-450],[-502,-380],[-492,-310],[-486,-240],[-482,-170],[-478,-100],[-472,-30],[-466,35],[-462,95],[-464,155],[-470,215],[-476,270],[-478,325],[-474,380],[-478,430],[-492,468],[-525,495],[-552,520]];
 function coastX(z){return z>=520?-558:smoothCurve(z,COAST);}
 function coastDist(x,z){return x-coastX(z);}
 function pvLobe(x,z){
  const ex=(x+500)/76,ez=(z-520)/82;
  return 1-smoothstep(0.9,1.08,Math.sqrt(ex*ex+ez*ez));
 }
 function southEdgeZ(x){
  if(x<-80)return 562;
  if(x<40)return 562+(602-562)*smoothstep(-80,40,x);
  if(x<260)return 602+4*Math.sin(x*.03);
  if(x<460)return 630+3*Math.sin(x*.05);
  return 630+35*smoothstep(460,620,x);
 }
 function onTerminalIsland(x,z){
  const ex=(x+290)/64,ez=(z-604)/27;
  return 1-smoothstep(0.88,1.06,Math.sqrt(ex*ex+ez*ez));
 }

 // LA River: concrete channel from the north-east valley, down the east flank of downtown, to the harbor mouth.
 const RIVER=[[330,-780],[322,-650],[314,-560],[304,-490],[294,-420],[286,-350],[282,-290],[284,-230],[288,-170],[288,-110],[281,-50],[270,20],[258,88],[235,148],[212,202],[182,252],[142,300],[112,345],[92,392],[82,440],[74,492],[64,540],[48,582],[30,615],[10,655],[0,730]];
 const RIVER_HALF=10,RIVER_BANK=13,RIVER_BED=-1.6,RIVER_REACH=RIVER_HALF+RIVER_BANK+14;
 let rMinX=1e9,rMaxX=-1e9,rMinZ=1e9,rMaxZ=-1e9;
 const riverPts=[];
 {
  for(let i=0;i<RIVER.length-1;i++){
   const [ax,az]=RIVER[i],[bx,bz]=RIVER[i+1];
   const len=Math.hypot(bx-ax,bz-az),n=Math.max(2,Math.ceil(len/8));
   for(let k=0;k<n;k++){const t=k/n;riverPts.push([ax+(bx-ax)*t,az+(bz-az)*t]);}
  }
  riverPts.push(RIVER[RIVER.length-1]);
  for(const p of riverPts){rMinX=Math.min(rMinX,p[0]);rMaxX=Math.max(rMaxX,p[0]);rMinZ=Math.min(rMinZ,p[1]);rMaxZ=Math.max(rMaxZ,p[1]);}
 }
 function riverInfo(x,z){
  if(x<rMinX-RIVER_REACH||x>rMaxX+RIVER_REACH||z<rMinZ-RIVER_REACH||z>rMaxZ+RIVER_REACH)return {d:1e9,t:.5,half:RIVER_HALF,bank:RIVER_BANK};
  let m=1e9,mi=0;
  for(let i=0;i<riverPts.length;i+=2){const dx=riverPts[i][0]-x,dz=riverPts[i][1]-z,d=dx*dx+dz*dz;if(d<m){m=d;mi=i;}}
  for(let i=Math.max(0,mi-3);i<=Math.min(riverPts.length-1,mi+3);i++){const dx=riverPts[i][0]-x,dz=riverPts[i][1]-z,d=dx*dx+dz*dz;if(d<m){m=d;mi=i;}}
  return {d:Math.sqrt(m),t:mi/(riverPts.length-1),half:RIVER_HALF,bank:RIVER_BANK};
 }

 // Hills: Santa Monica Mtns, Hollywood Hills & Mount Lee, Griffith/Runyon, Getty ridge,
 // Elysian/Verdugo, Baldwin Hills, Palos Verdes + backdrop ranges.
 function hillsMain(x,z){
  let h=0;
  h+=72*gauss(x,z,-370,-520,120,68);
  h+=52*gauss(x,z,-300,-470,80,55);
  h+=44*gauss(x,z,-430,-430,76,60);
  h+=34*gauss(x,z,-462,-330,46,70);
  h+=40*gauss(x,z,-420,-265,62,46);            // Getty / Brentwood ridge
  h+=54*gauss(x,z,40,-528,112,58);             // Mount Lee / Hollywood Hills
  h+=40*gauss(x,z,-72,-498,120,54);
  h+=46*gauss(x,z,150,-525,112,54);
  h+=32*gauss(x,z,300,-490,78,60);
  h+=36*gauss(x,z,-38,-408,84,42);             // Griffith Park
  h+=20*gauss(x,z,95,-396,70,36);
  h+=16*gauss(x,z,-150,-385,52,36);            // Runyon
  h+=20*gauss(x,z,352,-330,58,80);             // Elysian / hills east of river
  h+=30*gauss(x,z,405,-235,66,55);
  h+=18*gauss(x,z,368,-150,50,50);
  h+=48*gauss(x,z,470,-470,130,120);           // Verdugo / NE
  h+=24*gauss(x,z,-228,168,44,30);             // Baldwin Hills
  h+=12*gauss(x,z,-252,190,32,22);
  // carved passes that keep freeways / scenic roads drivable
  h-=18*gauss(x,z,-232,-470,34,64);            // Sepulveda Pass (I-405)
  h-=26*gauss(x,z,-125,-505,32,56);            // Cahuenga Pass (US-101)
  // backdrop ranges beyond the drivable basin
  h+=smoothstep(-600,-880,z)*(120+40*Math.sin(x*.009+1.2)+22*Math.cos(x*.023-.5));
  h+=smoothstep(660,900,x)*(110+34*Math.sin(z*.011+.7));
  h+=smoothstep(720,900,z)*(46+18*Math.sin(x*.013));
  h=Math.max(0,h);
  const hf=clamp(h/25,0,1);
  h+=hf*(4.5*Math.sin(x*.033+z*.019)*Math.cos(z*.024-x*.012)+2.2*Math.sin(x*.071-z*.047));
  return h;
 }
 function hillsPV(x,z){
  return 50*gauss(x,z,-520,512,56,42)+30*gauss(x,z,-472,492,40,34)+18*gauss(x,z,-552,530,26,26)+10*gauss(x,z,-498,560,50,20);
 }
 // ---------- northern desert valley ----------
 function polyDist(x,z,pts){
  let m=1e9;
  for(let i=0;i<pts.length-1;i++){
   const ax=pts[i][0],az=pts[i][1],bx=pts[i+1][0],bz=pts[i+1][1];
   const dx=bx-ax,dz=bz-az,l2=dx*dx+dz*dz||1;
   let t=((x-ax)*dx+(z-az)*dz)/l2;t=clamp(t,0,1);
   const d=Math.hypot(x-(ax+dx*t),z-(az+dz*t));
   if(d<m)m=d;
  }
  return m;
 }
 function desertAmount(x,z){return smoothstep(-585,-680,z);}
 function lakeDist(x,z){return Math.hypot((x-DESERT_LAKE.x)/DESERT_LAKE.rx,(z-DESERT_LAKE.z)/DESERT_LAKE.rz);}
 function lakeMask(x,z){return 1-smoothstep(.72,1.04,lakeDist(x,z));}
 function desertProfile(x,z){
  let h=BASE+9.4;
  // rolling dunes & dry wash
  h+=1.6*Math.sin(x*.018+z*.011)*Math.cos(z*.021-x*.009)+.75*Math.sin(x*.043-z*.031);
  // Eagle Peak & its shoulder
  h+=74*gauss(x,z,DESERT_PEAK.x,DESERT_PEAK.z,155,115);
  h+=26*gauss(x,z,505,-918,88,72);
  // framing ridges along the north, west & east edges
  h+=46*gauss(x,z,-80,-1050,270,58);
  h+=52*gauss(x,z,-610,-900,115,160);
  h+=42*gauss(x,z,760,-900,95,170);
  // salt lake basin (below sea level so the water plane fills it)
  const lm=lakeMask(x,z);
  h=h*(1-lm)+(seaLevel-5.2)*lm;
  // flat town shelf
  const town=rectMask(x,z,DESERT_TOWN.x,DESERT_TOWN.z,DESERT_TOWN.hx,DESERT_TOWN.hz,22);
  h=h*(1-town)+DESERT_TOWN.y*town;
  // flat air-base apron
  const air=rectMask(x,z,DESERT_AIR.x,DESERT_AIR.z,DESERT_AIR.hx,DESERT_AIR.hz,22);
  h=h*(1-air)+DESERT_AIR.y*air;
  // highway corridors: bench-cut shelves with smooth ramps into town / air base / I-710
  for(const cd of DESERT_CUTS){
   let m=1e9,bestT=0,acc=0;
   const pts=cd.pts;let total=0;
   for(let i=0;i<pts.length-1;i++)total+=Math.hypot(pts[i+1][0]-pts[i][0],pts[i+1][1]-pts[i][1]);
   for(let i=0;i<pts.length-1;i++){
    const ax=pts[i][0],az=pts[i][1],bx=pts[i+1][0],bz=pts[i+1][1];
    const dx=bx-ax,dz=bz-az,l2=dx*dx+dz*dz||1,len=Math.sqrt(l2);
    let t=clamp(((x-ax)*dx+(z-az)*dz)/l2,0,1);
    const d=Math.hypot(x-(ax+dx*t),z-(az+dz*t));
    if(d<m){m=d;bestT=(acc+len*t)/total;}
    acc+=len;
   }
   if(m<cd.feather){
    const cut=1-smoothstep(cd.core,cd.feather,m);
    const tgt=cd.y0+(cd.y1-cd.y0)*smoothstep(0,1,bestT);
    h=h*(1-cut)+tgt*cut;
   }
  }
  return h;
 }
 function inDesertAir(x,z){return rectMask(x,z,DESERT_AIR.x,DESERT_AIR.z,DESERT_AIR.hx,DESERT_AIR.hz,10)>.18;}

 // Flat pads reserved for landmarks; y resolved from the raw terrain profile.
 const FLAT_PADS=[
  {id:'observatory',cx:-36,cz:-408,hx:26,hz:18,feather:12,dy:.6},
  {id:'getty',cx:-398,cz:-238,hx:32,hz:24,feather:12,dy:.8},
  {id:'hollywoodSign',cx:44,cz:-552,hx:40,hz:10,feather:8,dy:0},
  {id:'sofi',cx:-38,cz:266,hx:34,hz:22,feather:10,dy:.2},
  {id:'dodger',cx:215,cz:-198,hx:40,hz:32,feather:12,dy:.3},
  {id:'lighthouse',cx:-512,cz:512,hx:16,hz:14,feather:10,dy:.2},
  {id:'lax',cx:-362,cz:338,hx:54,hz:40,feather:8,dy:0},
 ];
 let padsReady=false;
 function coastLowFactor(x,z){
  const cd=coastDist(x,z);
  const cst=1-smoothstep(0,120,cd);
  const sst=1-smoothstep(0,105,southEdgeZ(x)-z);
  return Math.max(cst*.94,sst*.94);
 }
 function rawTerrain(x,z){
  const cd=coastDist(x,z);
  const inlandFade=smoothstep(24,115,cd);
  const se=southEdgeZ(x);
  const southFade=x>-70?smoothstep(20,120,se-z):1;
  let base=BASE+(1.75-BASE)*coastLowFactor(x,z);
  // harbor / Port of LA flat
  if(x>-120&&x<60&&z>500)base=base*(1-.6)+4.9*.6;
  let hills=hillsMain(x,z)*inlandFade*(x>-70?southFade:1)+hillsPV(x,z);
  let y=base+hills;
  const ti=onTerminalIsland(x,z);
  if(ti>0)y=y*(1-ti)+5.15*ti;
  if(padsReady){
   let padM=0,padY=0;
   for(const p of FLAT_PADS){
    const m=rectMask(x,z,p.cx,p.cz,p.hx,p.hz,p.feather);
    if(m>padM){padM=m;padY=p.y;}
   }
   if(padM>0)y=y*(1-padM)+padY*padM;
  }
  const dm=desertAmount(x,z);
  if(dm>0)y=y*(1-dm)+desertProfile(x,z)*dm;
  return y;
 }
 // resolve pad heights against the un-padded profile
 for(const p of FLAT_PADS){
  const raw=rawTerrain(p.cx,p.cz);
  p.y=p.id==='sofi'?BASE+.1:p.id==='lax'?6.15:p.id==='hollywoodSign'?Math.max(BASE+8,raw):raw+p.dy;
 }
 padsReady=true;

 function landMask(x,z){
  const westM=smoothstep(-22,26,coastDist(x,z));
  const se=southEdgeZ(x);
  const southM=1-smoothstep(-18,30,z-se);
  let land=westM*southM;
  const pv=pvLobe(x,z),ti=onTerminalIsland(x,z);
  land=Math.max(land,pv,ti);
  return clamp(land,0,1);
 }
 function baseTerrain(x,z){
  const land=landMask(x,z);
  if(land<=0)return seaLevel-7.6;
  const raw=rawTerrain(x,z);
  return (seaLevel-7.6)*(1-land)+raw*land;
 }
 let roadGradeReady=false;
 function rawGroundHeight(x,z){
  const b=baseTerrain(x,z);
  const ri=riverInfo(x,z);
  if(ri.d>=RIVER_HALF+RIVER_BANK)return b;
  if(b<seaLevel-.4)return b;
  const t=clamp((ri.d-RIVER_HALF*.62)/(RIVER_BANK*.9),0,1);
  const edge=t*t*(3-2*t);
  const bed=RIVER_BED+Math.max(0,b-BASE)*.25;
  return b+(Math.min(b,bed)-b)*(1-edge);
 }
 function groundHeight(x,z){
  const b=rawGroundHeight(x,z);
  return roadGradeReady?gradeRoadTerrain(x,z,b):b;
 }
 function beachAmount(x,z,h){
  if(landMask(x,z)<.72)return 0;
  const cd=coastDist(x,z);
  if(z<562&&cd<112&&h<3.6){
   return (1-smoothstep(2.5,3.6,h))*smoothstep(112,52,cd);
  }
  if(z>540){
   const d=southEdgeZ(x)-z;
   if(d<95&&h<3.3)return (1-smoothstep(2.2,3.3,h))*smoothstep(95,38,d);
  }
  // salt-lake shore in the northern desert
  if(z<-680){
   const ld=lakeDist(x,z);
   if(ld<1.18&&h<BASE+5.2)return clamp((1.18-ld)/.28,0,1)*(1-smoothstep(BASE+2.4,BASE+5.2,h));
  }
  return 0;
 }
 function nearRiver(x,z,pad=0){const ri=riverInfo(x,z);return ri.d<ri.half+ri.bank+pad;}

// =====================================================================================
 // 2. PROCEDURAL TEXTURES, MATERIALS & MERGED-GEOMETRY BUCKETS
 // =====================================================================================
 function noisyBase(g,w,h,base,specks,amp=18){
  g.fillStyle=base;g.fillRect(0,0,w,h);
  const r2=seeded(base.length*991+w);
  for(let i=0;i<specks;i++){
   const v=Math.floor((r2()-.5)*amp*2);
   g.fillStyle=`rgba(${128+v},${128+v},${128+v},${.05+r2()*.12})`;
   const s=1+r2()*2.4;g.fillRect(r2()*w,r2()*h,s,s);
  }
 }
 function makeRoadTexture(kind){
  // 2x albedo density on desktop keeps lane paint, tar seams and aggregate crisp under the low LA sun.
  const S=lowSpec?1:2,W=128,H=256;
  return canvasTex(W*S,H*S,(g)=>{
   g.save();g.scale(S,S);
   if(kind==='dirt'){
    noisyBase(g,W,H,'#7a644b',420,22);
    g.fillStyle='rgba(48,36,24,.34)';g.fillRect(24,0,18,H);g.fillRect(86,0,18,H);
    g.fillStyle='rgba(214,196,164,.16)';g.fillRect(44,0,38,H);
    g.restore();return;
   }
   noisyBase(g,W,H,'#5d5f61',460,16);
   // faint tar seams & patches
   const r2=seeded(kind.length*733+17);
   for(let i=0;i<5;i++){g.fillStyle=`rgba(20,22,24,${.10+r2()*.12})`;g.fillRect(r2()*W,r2()*H,10+r2()*26,2+r2()*5);}
   const line='rgba(240,238,228,.86)';
   // edge lines
   g.fillStyle=line;g.fillRect(7,0,3,H);g.fillRect(W-10,0,3,H);
   // double yellow centre line
   g.fillStyle='rgba(224,188,72,.92)';g.fillRect(W/2-4,0,2.6,H);g.fillRect(W/2+1.6,0,2.6,H);
   g.fillStyle=line;
   if(kind==='freeway'){
    for(const f of [.235,.375,.625,.765]){
     const x=Math.round(W*f)-1.5;
     g.fillStyle=line;g.fillRect(x,10,3,78);g.fillRect(x,166,3,78);
    }
    // solid shoulder edges
    g.fillRect(17,0,2.4,H);g.fillRect(W-20,0,2.4,H);
   }else if(kind==='highway'){
    for(const f of [.3,.7]){
     const x=Math.round(W*f)-1.5;
     g.fillStyle=line;g.fillRect(x,14,3,74);g.fillRect(x,162,3,74);
    }
   }else if(kind==='street'){
    g.fillStyle='rgba(224,188,72,.9)';g.fillRect(W/2-1.5,20,3,62);g.fillRect(W/2-1.5,158,3,62);
    g.fillStyle='rgba(65,69,74,1)';g.fillRect(W/2-4,24,8,56);g.fillRect(W/2-4,162,8,56);
    g.fillStyle='rgba(224,188,72,.9)';g.fillRect(W/2-1.2,20,2.4,62);g.fillRect(W/2-1.2,158,2.4,62);
   }
   // tyre wear bands
   g.fillStyle='rgba(18,20,22,.16)';g.fillRect(W*.15,0,18,H);g.fillRect(W*.68,0,18,H);
   g.restore();
  });
 }
 const TEX={
  ground:canvasTex(256,256,(g,w,h)=>{
   noisyBase(g,w,h,'#b9b6ac',1400,26);
   for(let i=0;i<60;i++){const x=(i*97)%w,y=(i*57)%h;g.strokeStyle=`rgba(70,66,58,${.05+(i%4)*.02})`;g.beginPath();g.moveTo(x,y);g.lineTo(x+12+(i%9),y+6);g.stroke();}
  }),
  sidewalk:canvasTex(128,128,(g,w,h)=>{
   noisyBase(g,w,h,'#c9c5ba',260,12);
   g.strokeStyle='rgba(80,78,72,.42)';g.lineWidth=2;
   g.strokeRect(1,1,w-2,h-2);g.beginPath();g.moveTo(w/2,0);g.lineTo(w/2,h);g.moveTo(0,h/2);g.lineTo(w,h/2);g.stroke();
  }),
  // ---- physically based façade albedo atlases, aligned to the PB normal / roughness maps ----
  // Curtain-wall glazing: anodised mullions, insulated spandrels, individual panes with
  // sky reflections, blinds, ceiling lights and faint interior silhouettes.
  glass:canvasTex(512,512,(g,w,h)=>{
   g.fillStyle='#131c24';g.fillRect(0,0,w,h);
   const cell=128;
   for(let r=0;r<4;r++)for(let c=0;c<4;c++){
    const x0=c*cell,y0=r*cell,px=x0+6,py=y0+8,pw=116,ph=104;
    const rnd=seeded(1000+c*37+r*91),b=rnd(),b2=rnd(),b3=rnd();
    // insulated spandrel band below the vision glass
    const sp=g.createLinearGradient(0,y0+110,0,y0+122);
    sp.addColorStop(0,'#2a3a44');sp.addColorStop(1,'#0d151c');g.fillStyle=sp;g.fillRect(x0,y0+111,cell,10);
    // pane: vertical sky-to-interior gradient
    const gr=g.createLinearGradient(px+8,py,px+20,py+ph);
    gr.addColorStop(0,b>.6?'#7397ab':b>.3?'#5d8299':'#4c7188');
    gr.addColorStop(.42,b>.5?'#33566d':'#2a4a60');
    gr.addColorStop(1,b2>.55?'#1b3244':'#142736');
    g.fillStyle=gr;g.fillRect(px,py,pw,ph);
    g.save();g.beginPath();g.rect(px,py,pw,ph);g.clip();
    // reflected sky wash on the upper half
    const sky=g.createLinearGradient(0,py,0,py+ph*.62);
    sky.addColorStop(0,'rgba(224,240,248,.28)');sky.addColorStop(.55,'rgba(184,216,234,.08)');sky.addColorStop(1,'rgba(184,216,234,0)');
    g.fillStyle=sky;g.fillRect(px,py,pw,ph*.64);
    // slanted sun glint
    const st=g.createLinearGradient(px+pw*.1,py,px+pw*.8,py+ph);
    st.addColorStop(0,'rgba(255,255,255,0)');st.addColorStop(.4,'rgba(240,250,255,.15)');st.addColorStop(.56,'rgba(240,250,255,.035)');st.addColorStop(1,'rgba(255,255,255,0)');
    g.fillStyle=st;g.beginPath();g.moveTo(px+pw*.08,py);g.lineTo(px+pw*.42,py);g.lineTo(px+pw*.92,py+ph);g.lineTo(px+pw*.58,py+ph);g.closePath();g.fill();
    // interior: roller blinds, venetian blinds, ceiling lights, desks / partitions
    if(b2>.66){
     const drop=.22+rnd()*.36;
     g.fillStyle='rgba(226,216,196,.56)';g.fillRect(px,py,pw,ph*drop);
     g.fillStyle='rgba(120,112,98,.42)';g.fillRect(px,py+ph*drop-2,pw,2);
     for(let ly=py+3;ly<py+ph*drop;ly+=5){g.fillStyle='rgba(90,86,78,.10)';g.fillRect(px,ly,pw,1);}
    } else if(b2<.23){
     for(let ly=py+2;ly<py+ph*.72;ly+=4){g.fillStyle='rgba(214,206,190,.38)';g.fillRect(px,ly,pw,2.2);}
    }
    if(b3>.72){g.fillStyle='rgba(255,232,180,.44)';for(let lx=px+14;lx<px+pw-22;lx+=34)g.fillRect(lx,py+6,18,2.4);}
    if(b3<.4){
     g.fillStyle='rgba(10,18,24,.34)';g.fillRect(px+pw*.14,py+ph*.74,pw*.24,ph*.22);g.fillRect(px+pw*.58,py+ph*.68,pw*.3,ph*.28);
     g.fillStyle='rgba(12,20,26,.42)';g.fillRect(px+pw*.42,py+ph*.5,pw*.1,ph*.5);
    }
    g.restore();
    // inner reveal: bright top / left edges, shadow at right / bottom
    g.fillStyle='rgba(220,238,246,.26)';g.fillRect(px,py,pw,2);
    g.fillStyle='rgba(230,245,252,.10)';g.fillRect(px,py,2,ph);
    g.fillStyle='rgba(8,14,18,.55)';g.fillRect(px+pw-3,py,3,ph);g.fillRect(px,py+ph-3,pw,3);
    // anodised mullion edge highlights
    g.fillStyle='rgba(110,135,146,.20)';g.fillRect(x0+3,y0,1.6,cell);g.fillRect(x0,y0+3,cell,1.2);
   }
   for(let i=0;i<22;i++){const x=(i*97+13)%512;g.fillStyle=`rgba(210,230,240,${.014+(i%3)*.008})`;g.fillRect(x,0,1.2,512);}
  }),
  // Poured-in-place / masonry offices: stone walls with recessed aluminium-framed
  // windows, sills & lintels, blinds, interior lights, drip stains and window AC units.
  office:canvasTex(512,512,(g,w,h)=>{
   noisyBase(g,w,h,'#dad2c3',2200,16);
   const rnd=seeded(7123);
   for(let y=0;y<h;y+=32){g.fillStyle='rgba(255,255,255,.10)';g.fillRect(0,y,w,1.4);g.fillStyle='rgba(70,62,52,.09)';g.fillRect(0,y+1.4,w,1.2);}
   for(let i=0;i<26;i++){const x=rnd()*w,y=rnd()*h,l=30+rnd()*120;const gr=g.createLinearGradient(0,y,0,y+l);gr.addColorStop(0,'rgba(74,66,56,.14)');gr.addColorStop(1,'rgba(74,66,56,0)');g.fillStyle=gr;g.fillRect(x,y,2+rnd()*7,l);}
   const cell=128;
   for(let r=0;r<4;r++)for(let c=0;c<4;c++){
    const x0=c*cell,y0=r*cell,r2=seeded(3100+c*53+r*29);
    const wx=x0+26,wy=y0+26,ww=76,wh=71;
    const b=r2(),b2=r2(),b3=r2();
    // projecting stone lintel & its shadow
    g.fillStyle='rgba(255,252,244,.58)';g.fillRect(wx-8,wy-8,ww+16,6);
    g.fillStyle='rgba(52,46,40,.34)';g.fillRect(wx-5,wy-2,ww+10,3);
    // recessed reveal
    g.fillStyle='rgba(28,30,32,.9)';g.fillRect(wx-2,wy-2,ww+4,wh+4);
    // glass
    const gr=g.createLinearGradient(wx,wy,wx+ww*.5,wy+wh);
    gr.addColorStop(0,b>.55?'#7fa7bb':'#5d849b');gr.addColorStop(.45,'#3d6078');gr.addColorStop(1,b2>.5?'#21394b':'#182c3b');
    g.fillStyle=gr;g.fillRect(wx,wy,ww,wh);
    g.save();g.beginPath();g.rect(wx,wy,ww,wh);g.clip();
    const sky=g.createLinearGradient(0,wy,0,wy+wh*.62);
    sky.addColorStop(0,'rgba(228,242,250,.46)');sky.addColorStop(1,'rgba(210,232,245,0)');g.fillStyle=sky;g.fillRect(wx,wy,ww,wh*.66);
    g.fillStyle='rgba(240,250,255,.16)';g.beginPath();g.moveTo(wx+4,wy+wh*.24);g.lineTo(wx+ww*.36,wy);g.lineTo(wx+ww*.56,wy);g.lineTo(wx+ww*.12,wy+wh);g.lineTo(wx,wy+wh);g.lineTo(wx,wy+wh*.36);g.closePath();g.fill();
    if(b2>.62){
     const drop=.2+b3*.4;g.fillStyle='rgba(232,224,206,.56)';g.fillRect(wx,wy,ww,wh*drop);
     g.fillStyle='rgba(120,112,98,.45)';g.fillRect(wx,wy+wh*drop-1.5,ww,2);
     for(let ly=wy+2;ly<wy+wh*drop;ly+=4){g.fillStyle='rgba(90,85,76,.12)';g.fillRect(wx,ly,ww,1);}
    } else if(b2<.24){
     for(let ly=wy+1;ly<wy+wh*.66;ly+=3.5){g.fillStyle='rgba(222,214,198,.42)';g.fillRect(wx,ly,ww,1.8);}
    }
    if(b3>.78){g.fillStyle='rgba(255,230,172,.5)';g.fillRect(wx+ww*.3,wy+5,12,2.4);g.fillRect(wx+ww*.62,wy+5,10,2.4);}
    if(b3<.36){
     g.fillStyle='rgba(14,22,28,.35)';g.fillRect(wx+ww*.18,wy+wh*.62,ww*.26,wh*.38);
     g.fillStyle='rgba(10,18,24,.45)';g.beginPath();g.arc(wx+ww*.68,wy+wh*.48,6,0,7);g.fill();g.fillRect(wx+ww*.6,wy+wh*.56,ww*.2,wh*.2);
    }
    g.restore();
    // dark anodised sash frame: perimeter + centre mullion + transom
    g.fillStyle='#252f35';
    g.fillRect(wx,wy,ww,3);g.fillRect(wx,wy+wh-3,ww,3);g.fillRect(wx,wy,3,wh);g.fillRect(wx+ww-3,wy,3,wh);
    g.fillRect(wx+ww/2-1.6,wy,3.2,wh);g.fillRect(wx,wy+wh*.34-1.4,ww,2.8);
    g.fillStyle='rgba(170,194,206,.35)';g.fillRect(wx+1,wy+1,ww-2,1);g.fillRect(wx+1,wy+1,1,wh-2);
    // stone sill, highlight & drip stain
    g.fillStyle='#c9c0b0';g.fillRect(wx-8,wy+wh+1,ww+16,5);
    g.fillStyle='rgba(255,252,244,.68)';g.fillRect(wx-8,wy+wh+1,ww+16,1.6);
    g.fillStyle='rgba(42,38,32,.3)';g.fillRect(wx-7,wy+wh+6,ww+14,2.4);
    if(b3>.55){
     const sg=g.createLinearGradient(0,wy+wh+8,0,wy+wh+46);
     sg.addColorStop(0,'rgba(74,68,58,.2)');sg.addColorStop(1,'rgba(74,68,58,0)');
     g.fillStyle=sg;g.fillRect(wx+8+r2()*30,wy+wh+8,8+r2()*18,38);
    }
    // window AC units in older offices
    if(b2>.84&&r%2===0){
     const ax=wx+ww*.54,ay=wy+wh-13;
     g.fillStyle='#8d9496';g.fillRect(ax,ay,30,15);
     g.fillStyle='#b4bbbc';g.fillRect(ax,ay,30,3);
     g.fillStyle='#5c6366';for(let k=0;k<4;k++)g.fillRect(ax+3,ay+5+k*2.4,24,1.2);
     g.fillStyle='rgba(20,24,26,.4)';g.fillRect(ax,ay+15,30,2);
    }
   }
   const belt=g.createLinearGradient(0,254,0,262);
   belt.addColorStop(0,'rgba(255,252,244,.5)');belt.addColorStop(1,'rgba(64,56,46,.3)');
   g.fillStyle=belt;g.fillRect(0,254,w,8);
  }),
  // Residential: painted clapboard, double-hung sash windows with white casings,
  // curtains / blinds, shutters and flower boxes.
  resid:canvasTex(512,512,(g,w,h)=>{
   noisyBase(g,w,h,'#efe8db',1800,14);
   for(let y=0;y<h;y+=32){
    g.fillStyle='rgba(64,56,46,.22)';g.fillRect(0,y,w,2.2);
    g.fillStyle='rgba(255,255,255,.34)';g.fillRect(0,y+2.2,w,1.6);
    g.fillStyle='rgba(80,72,60,.07)';g.fillRect(0,y+4,w,4);
   }
   const rnd=seeded(8421);
   for(let i=0;i<14;i++){const x=rnd()*w,y=rnd()*h,l=20+rnd()*70;const gr=g.createLinearGradient(0,y,0,y+l);gr.addColorStop(0,'rgba(80,70,58,.15)');gr.addColorStop(1,'rgba(80,70,58,0)');g.fillStyle=gr;g.fillRect(x,y,2+rnd()*6,l);}
   for(let r=0;r<2;r++)for(let c=0;c<4;c++){
    const x0=c*128,y0=r*256,r2=seeded(5100+c*61+r*17);
    const wx=x0+31,wy=y0+56,ww=64,wh=113;
    const b=r2(),b2=r2(),b3=r2();
    // painted trim casing around the opening
    g.fillStyle='#f8f4ea';g.fillRect(wx-8,wy-9,ww+16,wh+18);
    g.fillStyle='rgba(70,60,50,.28)';g.fillRect(wx-8,wy-9,ww+16,2);
    g.fillStyle='#d9d2c4';g.fillRect(wx+ww+6,wy-7,3,wh+14);
    // recessed frame
    g.fillStyle='#33424c';g.fillRect(wx-2,wy-2,ww+4,wh+4);
    const glassPane=(gx,gy,gw2,gh2,seedv)=>{
     const gr=g.createLinearGradient(gx,gy,gx+gw2*.4,gy+gh2);
     gr.addColorStop(0,seedv>.55?'#87aabc':'#668a9e');gr.addColorStop(.5,'#466577');gr.addColorStop(1,'#243a49');
     g.fillStyle=gr;g.fillRect(gx,gy,gw2,gh2);
     const sky=g.createLinearGradient(0,gy,0,gy+gh2*.7);
     sky.addColorStop(0,'rgba(228,243,250,.5)');sky.addColorStop(1,'rgba(210,230,240,0)');g.fillStyle=sky;g.fillRect(gx,gy,gw2,gh2*.7);
     g.fillStyle='rgba(245,252,255,.18)';g.beginPath();g.moveTo(gx+2,gy+gh2*.3);g.lineTo(gx+gw2*.45,gy);g.lineTo(gx+gw2*.68,gy);g.lineTo(gx+gw2*.2,gy+gh2);g.lineTo(gx,gy+gh2);g.lineTo(gx,gy+gh2*.45);g.closePath();g.fill();
    };
    glassPane(wx,wy,ww,wh*.51,b);
    glassPane(wx,wy+wh*.51,ww,wh*.49,b2);
    // curtains, blinds or a warm lamp behind the glass
    if(b2>.58){
     const open=6+b3*.26;
     const curtain=(cx,cw2)=>{const gr=g.createLinearGradient(cx,0,cx+cw2,0);gr.addColorStop(0,'rgba(242,236,224,.86)');gr.addColorStop(.4,'rgba(250,245,235,.8)');gr.addColorStop(.7,'rgba(230,222,206,.62)');gr.addColorStop(1,'rgba(248,243,234,.84)');g.fillStyle=gr;g.fillRect(cx,wy,cw2,wh);for(let k=2;k<cw2;k+=7){g.fillStyle='rgba(120,110,96,.16)';g.fillRect(cx+k,wy,1.6,wh);}};
     curtain(wx,open);curtain(wx+ww-open,open);
    } else if(b2>.42){
     const drop=.18+b3*.32;g.fillStyle='rgba(236,230,216,.72)';g.fillRect(wx,wy,ww,wh*.5*drop);
     for(let ly=wy+1;ly<wy+wh*.5*drop;ly+=3.5){g.fillStyle='rgba(110,102,90,.22)';g.fillRect(wx,ly,ww,1);}
    } else if(b3>.86){
     g.fillStyle='rgba(255,220,150,.34)';g.beginPath();g.arc(wx+ww*.64,wy+wh*.55,10,0,7);g.fill();
    }
    // sash frames: outer casing, meeting rail, muntins
    g.fillStyle='#f1ece1';
    g.fillRect(wx-3,wy-3,ww+6,3.2);g.fillRect(wx-3,wy+wh,ww+6,3.2);g.fillRect(wx-3,wy,3.2,wh);g.fillRect(wx+ww-.2,wy,3.2,wh);
    g.fillRect(wx-4,wy+wh*.5-3,ww+8,6);
    g.fillRect(wx+ww/2-1.4,wy,2.8,wh*.5-3);g.fillRect(wx+ww/2-1.4,wy+wh*.5+3,2.8,wh*.5-3);
    g.fillRect(wx,wy+wh*.25-1.2,ww,2.4);g.fillRect(wx,wy+wh*.75-1.2,ww,2.4);
    g.fillStyle='rgba(96,88,78,.35)';g.fillRect(wx-2.4,wy+wh*.5+2,ww+5,1.5);
    g.fillStyle='rgba(255,255,255,.5)';g.fillRect(wx-3,wy-3,ww+6,1.2);
    // sill
    g.fillStyle='#f4efe4';g.fillRect(wx-12,wy+wh+5,ww+24,7);
    g.fillStyle='rgba(255,255,255,.6)';g.fillRect(wx-12,wy+wh+5,ww+24,1.6);
    g.fillStyle='rgba(58,50,42,.34)';g.fillRect(wx-11,wy+wh+12,ww+22,3);
    // louvred shutters on a share of houses
    if(b>.78){
     for(const sx of [wx-22,wx+ww+7]){
      g.fillStyle='#5f7681';g.fillRect(sx,wy-2,15,wh+4);
      g.fillStyle='rgba(30,42,50,.45)';for(let sy=wy+3;sy<wy+wh;sy+=6)g.fillRect(sx+2,sy,11,1.6);
      g.fillStyle='rgba(255,255,255,.18)';g.fillRect(sx,wy-2,1.6,wh+4);
     }
    }
    // flower box
    if(b3>.72){
     g.fillStyle='#6d4c34';g.fillRect(wx+4,wy+wh+12,ww-8,10);
     g.fillStyle='rgba(30,22,16,.35)';g.fillRect(wx+4,wy+wh+21,ww-8,2);
     for(let k=4;k<ww-6;k+=7){
      g.fillStyle=b2>.5?'#4e7a3c':'#5c8a44';g.beginPath();g.arc(wx+k,wy+wh+11,5,Math.PI,0);g.fill();
      g.fillStyle=b3>.8?'#d95c5c':'#e8b64c';g.beginPath();g.arc(wx+k+1,wy+wh+9,2,0,7);g.fill();
     }
    }
   }
  }),
  // Industrial: corrugated steel cladding with steel-framed ribbon windows.
  indus:canvasTex(512,512,(g,w,h)=>{
   g.fillStyle='#c9ccca';g.fillRect(0,0,w,h);
   for(let x=0;x<w;x+=16){
    const gr=g.createLinearGradient(x,0,x+16,0);
    gr.addColorStop(0,'rgba(28,32,34,.34)');gr.addColorStop(.28,'rgba(255,255,255,.30)');gr.addColorStop(.55,'rgba(255,255,255,.06)');gr.addColorStop(.82,'rgba(42,46,50,.22)');gr.addColorStop(1,'rgba(28,32,34,.34)');
    g.fillStyle=gr;g.fillRect(x,0,16,h);
   }
   const rnd=seeded(3307);
   for(let i=0;i<40;i++){const x=rnd()*w,y=rnd()*h,l=40+rnd()*150;const gr=g.createLinearGradient(0,y,0,y+l);gr.addColorStop(0,'rgba(86,72,58,.16)');gr.addColorStop(1,'rgba(86,72,58,0)');g.fillStyle=gr;g.fillRect(x,y,2+rnd()*5,l);}
   for(let y=0;y<256;y+=64)for(let x=8;x<w;x+=32){
    g.fillStyle='rgba(70,74,76,.45)';g.beginPath();g.arc(x,y+4,1.6,0,7);g.fill();
    g.fillStyle='rgba(255,255,255,.35)';g.beginPath();g.arc(x-.6,y+3.4,1,0,7);g.fill();
   }
   for(let r=0;r<2;r++){
    const y0=r*256,by=y0+82,bh=41;
    g.fillStyle='#2a3238';g.fillRect(0,by-5,w,bh+10);
    g.fillStyle='rgba(255,255,255,.16)';g.fillRect(0,by-5,w,2);
    g.fillStyle='rgba(10,14,16,.55)';g.fillRect(0,by+bh+3,w,4);
    for(let x=0;x<w;x+=64){
     const p=x+3,py=by+3,pw=58,ph=bh-6;
     const rr=seeded(900+x*7+r*131),b=rr(),b2=rr();
     const gr=g.createLinearGradient(p,py,p,py+ph);
     gr.addColorStop(0,b>.5?'#6f95a8':'#507387');gr.addColorStop(.5,'#34505f');gr.addColorStop(1,'#182a36');
     g.fillStyle=gr;g.fillRect(p,py,pw,ph);
     g.fillStyle='rgba(225,242,250,.30)';g.fillRect(p,py,pw,ph*.32);
     g.fillStyle='rgba(240,250,255,.22)';g.beginPath();g.moveTo(p+6,py+ph);g.lineTo(p+24,py);g.lineTo(p+34,py);g.lineTo(p+16,py+ph);g.closePath();g.fill();
     if(b2>.68){g.fillStyle='rgba(230,222,206,.4)';g.fillRect(p,py,pw,ph*(.3+rr()*.4));}
     else if(b2<.28){g.fillStyle='rgba(12,20,26,.42)';g.fillRect(p+pw*.2,py+ph*.4,pw*.2,ph*.6);g.fillRect(p+pw*.56,py+ph*.55,pw*.26,ph*.45);}
     if(rr()>.75){g.fillStyle='rgba(255,228,170,.38)';g.fillRect(p+6,py+3,14,1.8);}
     g.fillStyle='#1d252b';g.fillRect(x,by,3,bh);g.fillRect(p-1,py,1.6,ph);
    }
    g.fillStyle='#1d252b';g.fillRect(0,by+3,w,2.2);g.fillRect(0,by+bh-5,w,2.2);
    g.fillStyle='rgba(240,244,246,.4)';g.fillRect(0,by+bh+4,w,1.6);
   }
   for(let y=0;y<h;y+=128){g.fillStyle='rgba(40,44,48,.2)';g.fillRect(0,y,w,1.6);g.fillStyle='rgba(255,255,255,.2)';g.fillRect(0,y+1.6,w,1.2);}
  }),
  // ---- night emissive atlases: every lit pane is a small, legible room interior ----
  // (ceiling fixtures, furniture, blinds, plants and people silhouettes) aligned 1:1 with
  // the albedo/normal/roughness tiles above so windows light up realistically after dark.
  glassE:canvasTex(512,512,(g,w,h)=>{
   g.fillStyle='#000';g.fillRect(0,0,w,h);
   for(let r=0;r<4;r++)for(let c=0;c<4;c++){
    const rnd=seeded(17011+c*71+r*113);
    const lit=rnd()<.48;if(!lit)continue;
    const warm=rnd()<.58,level=.42+rnd()*.58;
    const x0=c*128+6,y0=r*128+8,pw=116,ph=104;
    g.save();g.beginPath();g.rect(x0,y0,pw,ph);g.clip();g.globalAlpha=level;
    const gr=g.createLinearGradient(0,y0,0,y0+ph);
    if(warm){gr.addColorStop(0,'#fff0cc');gr.addColorStop(.42,'#e7b97c');gr.addColorStop(1,'#6e4626');}
    else{gr.addColorStop(0,'#f3f9ff');gr.addColorStop(.42,'#b7d0e2');gr.addColorStop(1,'#4e6a82');}
    g.fillStyle=gr;g.fillRect(x0,y0,pw,ph);
    // ceiling fixtures
    const lamps=2+Math.floor(rnd()*2);
    for(let k=0;k<lamps;k++){
     const lx=x0+14+k*(pw-28)/(lamps-1||1),lw=20+rnd()*10;
     const lg=g.createRadialGradient(lx+lw/2,y0+10,1,lx+lw/2,y0+10,34);
     lg.addColorStop(0,'rgba(255,252,235,.95)');lg.addColorStop(1,'rgba(255,240,205,0)');
     g.fillStyle=lg;g.fillRect(x0,y0,pw,54);
     g.fillStyle='#fffdf2';g.fillRect(lx,y0+7,lw,3.2);
    }
    // ceiling tile grid
    g.strokeStyle='rgba(60,42,26,.35)';g.lineWidth=1;
    for(let gy=y0+16;gy<y0+48;gy+=9){g.beginPath();g.moveTo(x0,gy);g.lineTo(x0+pw,gy);g.stroke();}
    // back-wall detail: whiteboard / shelves / window to next room
    if(rnd()<.55){
     g.fillStyle='rgba(30,26,22,.55)';g.fillRect(x0+18+rnd()*40,y0+ph*.52,pw*.34,3);
     g.fillStyle='rgba(22,20,18,.6)';for(let k=0;k<3;k++)g.fillRect(x0+20+k*16,y0+ph*.52-10-rnd()*6,9,10+rnd()*5);
    }
    if(rnd()<.42){
     g.fillStyle='rgba(28,32,38,.62)';g.fillRect(x0+pw-34,y0+ph*.38,24,ph*.5);
     g.fillStyle='rgba(255,230,180,.28)';g.fillRect(x0+pw-31,y0+ph*.42,18,ph*.2);
    }
    // blinds pulled part-way down
    if(rnd()<.44){
     const drop=(.16+rnd()*.42)*ph;
     g.fillStyle='rgba(18,16,14,.5)';g.fillRect(x0,y0,pw,drop);
     g.fillStyle='rgba(255,244,220,.32)';
     for(let ly=y0+2;ly<y0+drop;ly+=5)g.fillRect(x0,ly,pw,2.2);
    }
    // furniture & occupant silhouettes
    g.fillStyle='rgba(20,16,14,.72)';
    const deskY=y0+ph*.74;
    g.fillRect(x0+10,deskY,pw*.42,3.5);
    g.fillRect(x0+16,deskY+3,3,ph*.24);g.fillRect(x0+pw*.42-8,deskY+3,3,ph*.24);
    g.fillRect(x0+pw*.2,deskY-13,pw*.13,13); // monitor
    g.fillStyle='rgba(140,200,225,.55)';g.fillRect(x0+pw*.21,deskY-12,pw*.11,10);
    if(rnd()<.5){
     const px=x0+pw*(.58+rnd()*.18),py=deskY-2;
     g.fillStyle='rgba(16,14,13,.78)';
     g.beginPath();g.arc(px,py-25,7.2,0,7);g.fill();
     g.beginPath();g.ellipse(px,py-8,10,15,0,Math.PI,0);g.fill();
     g.fillRect(px-9,py-8,18,12);
    }
    if(rnd()<.35){
     g.fillStyle='rgba(22,30,20,.75)';g.beginPath();g.ellipse(x0+pw-22,y0+ph-20,10,7,-.4,0,7);g.fill();
     g.fillStyle='rgba(30,22,16,.8)';g.fillRect(x0+pw-24,y0+ph-19,3.5,16);
    }
    g.restore();
   }
  }),
  officeE:canvasTex(512,512,(g,w,h)=>{
   g.fillStyle='#000';g.fillRect(0,0,w,h);
   for(let r=0;r<4;r++)for(let c=0;c<4;c++){
    const rnd=seeded(23021+c*43+r*97);
    const lit=rnd()<.4;if(!lit)continue;
    const wx=c*128+26,wy=r*128+26,ww=76,wh=71;
    const mode=rnd(),level=.42+rnd()*.58,warm=rnd()<.52;
    g.save();g.beginPath();g.rect(wx,wy,ww,wh);g.clip();g.globalAlpha=level;
    if(mode<.12){
     // TV / monitor glow in a darkened room
     g.fillStyle='#0b1830';g.fillRect(wx,wy,ww,wh);
     const tg=g.createRadialGradient(wx+ww*.54,wy+wh*.52,2,wx+ww*.54,wy+wh*.52,40);
     tg.addColorStop(0,'#bfe6ff');tg.addColorStop(.4,'#3f7fb8');tg.addColorStop(1,'rgba(8,18,40,0)');
     g.fillStyle=tg;g.fillRect(wx,wy,ww,wh);
     g.fillStyle='rgba(8,10,16,.85)';g.beginPath();g.arc(wx+ww*.28,wy+wh*.62,8,0,7);g.fill();g.fillRect(wx+ww*.16,wy+wh*.7,ww*.26,wh*.4);
    } else {
     const gr=g.createLinearGradient(0,wy,0,wy+wh);
     if(warm){gr.addColorStop(0,'#fff1d2');gr.addColorStop(.45,'#dfb47c');gr.addColorStop(1,'#6a4627');}
     else{gr.addColorStop(0,'#f6fbff');gr.addColorStop(.45,'#b5cfe0');gr.addColorStop(1,'#476077');}
     g.fillStyle=gr;g.fillRect(wx,wy,ww,wh);
     // pendant / ceiling light
     const lx=wx+ww*(.3+rnd()*.4);
     const lg=g.createRadialGradient(lx,wy+9,1,lx,wy+9,28);lg.addColorStop(0,'rgba(255,251,236,.95)');lg.addColorStop(1,'rgba(255,240,210,0)');
     g.fillStyle=lg;g.fillRect(wx,wy,ww,wh*.6);
     g.fillStyle='#fff9e8';g.fillRect(lx-7,wy+5,14,2.6);
     if(rnd()<.5){
      const drop=(.2+rnd()*.34)*wh;g.fillStyle='rgba(18,16,14,.48)';g.fillRect(wx,wy,ww,drop);
      g.fillStyle='rgba(255,244,225,.34)';for(let ly=wy+2;ly<wy+drop;ly+=4)g.fillRect(wx,ly,ww,1.7);
     }
     // furniture / pendant lamp / plant / person
     g.fillStyle='rgba(20,17,14,.74)';
     if(rnd()<.5){g.fillRect(wx+6,wy+wh*.72,ww*.5,3);g.fillRect(wx+12,wy+wh*.72+3,2.6,wh*.26);g.fillRect(wx+ww*.44,wy+wh*.72+3,2.6,wh*.26);g.fillRect(wx+ww*.22,wy+wh*.72-10,ww*.14,10);}
     if(rnd()<.45){const px=wx+ww*(.6+rnd()*.2),py=wy+wh*.72;g.fillStyle='rgba(14,12,11,.8)';g.beginPath();g.arc(px,py-19,5.6,0,7);g.fill();g.beginPath();g.ellipse(px,py-6,8,12,0,Math.PI,0);g.fill();g.fillRect(px-7,py-6,14,10);}
     if(rnd()<.4){g.fillStyle='rgba(24,30,22,.78)';g.beginPath();g.ellipse(wx+ww*.14,wy+wh*.84,8,6,-.5,0,7);g.fill();g.fillRect(wx+ww*.13,wy+wh*.86,2.6,12);}
    }
    g.restore();
    // match the facade's dark sash frame so emission stays behind the mullions
    g.fillStyle='#000';g.globalAlpha=1;
    g.fillRect(wx+ww/2-2,wy,4,wh);g.fillRect(wx,wy+wh*.34-1.6,ww,3.2);
    g.fillRect(wx,wy,ww,3);g.fillRect(wx,wy+wh-3,ww,3);g.fillRect(wx,wy,3,wh);g.fillRect(wx+ww-3,wy,3,wh);
   }
  }),
  residE:canvasTex(512,512,(g,w,h)=>{
   g.fillStyle='#000';g.fillRect(0,0,w,h);
   for(let r=0;r<2;r++)for(let c=0;c<4;c++){
    const rnd=seeded(37013+c*67+r*131);
    const lit=rnd()<.44;if(!lit)continue;
    const wx=c*128+31,wy=r*256+56,ww=64,wh=113;
    const mode=rnd(),level=.4+rnd()*.6;
    g.save();g.beginPath();g.rect(wx,wy,ww,wh);g.clip();g.globalAlpha=level;
    const gr=g.createLinearGradient(0,wy,0,wy+wh);
    if(mode<.15){gr.addColorStop(0,'#b8d8f0');gr.addColorStop(.5,'#7ea6c4');gr.addColorStop(1,'#31485c');}
    else{gr.addColorStop(0,'#fff0c8');gr.addColorStop(.45,'#e9bd80');gr.addColorStop(1,'#8a5a30');}
    g.fillStyle=gr;g.fillRect(wx,wy,ww,wh);
    // warm table lamp or ceiling pendant
    const lx=wx+ww*(.28+rnd()*.44),ly=wy+wh*(.36+rnd()*.18);
    const lg=g.createRadialGradient(lx,ly,1,lx,ly,30);
    lg.addColorStop(0,'rgba(255,248,226,.95)');lg.addColorStop(.4,'rgba(255,220,165,.55)');lg.addColorStop(1,'rgba(255,200,130,0)');
    g.fillStyle=lg;g.fillRect(wx,wy,ww,wh);
    if(mode<.15){
     // television flicker
     g.fillStyle='rgba(190,230,255,.4)';g.fillRect(wx+8,wy+wh*.46,ww*.3,wh*.2);
    }
    // curtains drawn to the sides
    if(rnd()<.62){
     const open=6+rnd()*12;
     for(const cx of [wx,wx+ww-open]){
      const cg=g.createLinearGradient(cx,0,cx+open,0);
      cg.addColorStop(0,'rgba(255,243,220,.82)');cg.addColorStop(.5,'rgba(226,196,154,.62)');cg.addColorStop(1,'rgba(255,241,214,.78)');
      g.fillStyle=cg;g.fillRect(cx,wy,open,wh);
      g.fillStyle='rgba(70,48,26,.28)';for(let k=2;k<open;k+=4.5)g.fillRect(cx+k,wy,1.2,wh);
     }
    }
    // roller blind
    if(mode>.72&&mode<.9){
     const drop=(.16+rnd()*.26)*wh;g.fillStyle='rgba(20,16,12,.46)';g.fillRect(wx,wy,ww,drop);
     g.fillStyle='rgba(255,244,222,.3)';for(let y=wy+2;y<wy+drop;y+=4)g.fillRect(wx,y,ww,1.7);
    }
    // furniture, plant, cat or person
    if(rnd()<.58){g.fillStyle='rgba(26,18,12,.76)';g.fillRect(wx+6,wy+wh*.74,ww*.48,3);g.fillRect(wx+12,wy+wh*.74+3,2.6,wh*.25);g.fillRect(wx+ww*.42,wy+wh*.74+3,2.6,wh*.25);}
    if(rnd()<.5){const px=wx+ww*(.6+rnd()*.2),py=wy+wh*.76;g.fillStyle='rgba(18,14,12,.8)';g.beginPath();g.arc(px,py-21,6.4,0,7);g.fill();g.beginPath();g.ellipse(px,py-7,9,13,0,Math.PI,0);g.fill();g.fillRect(px-8,py-7,16,10);}
    if(rnd()<.38){g.fillStyle='rgba(28,38,26,.8)';g.beginPath();g.ellipse(wx+ww-16,wy+wh*.7,8,6,-.4,0,7);g.fill();g.fillRect(wx+ww-18,wy+wh*.72,3,20);}
    if(mode>.9){g.fillStyle='rgba(20,16,14,.82)';g.beginPath();g.ellipse(wx+ww*.5,wy+wh*.86,13,8,0,0,7);g.fill();g.beginPath();g.arc(wx+ww*.3,wy+wh*.81,6,0,7);g.fill();}
    g.restore();
    // dark sash frame matching the albedo map
    g.fillStyle='#000';g.globalAlpha=1;
    g.fillRect(wx-3,wy-3,ww+6,3.4);g.fillRect(wx-3,wy+wh,ww+6,3.4);g.fillRect(wx-3,wy,3.4,wh);g.fillRect(wx+ww-.2,wy,3.4,wh);
    g.fillRect(wx-4,wy+wh*.5-3,ww+8,6);
    g.fillRect(wx+ww/2-1.6,wy,3.2,wh*.5-3);g.fillRect(wx+ww/2-1.6,wy+wh*.5+3,3.2,wh*.5-3);
    g.fillRect(wx,wy+wh*.25-1.4,ww,2.8);g.fillRect(wx,wy+wh*.75-1.4,ww,2.8);
   }
  }),
  indusE:canvasTex(512,512,(g,w,h)=>{
   g.fillStyle='#000';g.fillRect(0,0,w,h);
   for(let r=0;r<2;r++){
    const y0=r*256,by=y0+82,bh=41;
    for(let x=0;x<w;x+=64){
     const rnd=seeded(49003+x*13+r*157);const lit=rnd()<.32;if(!lit)continue;
     const p=x+3,py=by+3,pw=58,ph=bh-6,level=.38+rnd()*.62;
     g.save();g.beginPath();g.rect(p,py,pw,ph);g.clip();g.globalAlpha=level;
     const gr=g.createLinearGradient(0,py,0,py+ph);
     gr.addColorStop(0,'#e9f7ff');gr.addColorStop(.45,'#9fc3d4');gr.addColorStop(1,'#3d5a68');
     g.fillStyle=gr;g.fillRect(p,py,pw,ph);
     // fluorescent strip lights
     for(let k=0;k<2;k++){const lx=p+8+k*28;const lg=g.createRadialGradient(lx+8,py+3,1,lx+8,py+3,22);lg.addColorStop(0,'rgba(255,255,248,.95)');lg.addColorStop(1,'rgba(220,245,255,0)');g.fillStyle=lg;g.fillRect(p,py,pw,ph);g.fillStyle='#ffffff';g.fillRect(lx,py+2,16,2);}
     // racks, crates and a worker silhouette
     g.fillStyle='rgba(14,18,22,.7)';
     for(let k=0;k<3;k++){const bx=p+6+k*18;g.fillRect(bx,py+ph-10-rnd()*8,12,12+rnd()*8);}
     if(rnd()<.5){const px=p+pw*.62,py2=py+ph-2;g.beginPath();g.arc(px,py2-17,4.6,0,7);g.fill();g.fillRect(px-5,py2-13,10,13);}
     g.restore();
    }
   }
  }),
  runway:canvasTex(256,256,(g,w,h)=>{
   noisyBase(g,w,h,'#3b3e42',380,14);
   g.fillStyle='rgba(238,236,226,.88)';
   g.fillRect(146,0,4,52);g.fillRect(146,204,4,52);   // centre dashes along V
   g.fillRect(162,10,2,236);g.fillRect(162,10,2,236);
   g.fillRect(132,10,2,236);
   g.fillStyle='rgba(226,224,214,.8)';for(let i=0;i<6;i++){g.fillRect(168,62+i*22,10,12);}
   g.fillStyle='rgba(238,236,226,.9)';g.fillRect(176,124,26,8);g.fillRect(188,110,3,36);
  }),
  container:canvasTex(128,128,(g,w,h)=>{
   noisyBase(g,w,h,'#f2efe8',190,14);
   for(let x=0;x<w;x+=10){g.fillStyle='rgba(40,42,46,.24)';g.fillRect(x,0,2,h);g.fillStyle='rgba(255,255,255,.28)';g.fillRect(x+2,0,2,h);}
   g.strokeStyle='rgba(30,32,36,.5)';g.lineWidth=4;g.strokeRect(2,2,w-4,h-4);
  }),
 };
 for(const k of ['freeway','highway','arterial','street','dirt']){TEX['road_'+k]=makeRoadTexture(k);TEX['road_'+k].wrapT=THREE.RepeatWrapping;TEX['road_'+k].wrapS=THREE.ClampToEdgeWrapping;}

 // =====================================================================================
 // 2b. PBR DETAIL LAYER — tileable normal / roughness / albedo maps for every surface class
 // =====================================================================================
 const tileHash=(ix,iy,period,seed)=>{ix=((ix%period)+period)%period;iy=((iy%period)+period)%period;const v=Math.sin((ix*127.1+iy*311.7+seed*17.13)*43758.5453);return v-Math.floor(v);};
 function tNoise(u,v,freq,seed){const x=u*freq,y=v*freq,xi=Math.floor(x),yi=Math.floor(y),xf=x-xi,yf=y-yi;const sx=xf*xf*(3-2*xf),sy=yf*yf*(3-2*yf);const a=tileHash(xi,yi,freq,seed),b=tileHash(xi+1,yi,freq,seed),c=tileHash(xi,yi+1,freq,seed),d=tileHash(xi+1,yi+1,freq,seed);return a+(b-a)*sx+(c-a)*sy+(a-b-c+d)*sx*sy;}
 function tFbm(u,v,freq,seed,oct=4){let s=0,a=.5,f=freq;for(let i=0;i<oct;i++){s+=a*tNoise(u,v,f,seed+i*3.7);a*=.5;f*=2;}return s;}
 function normalMapTex(S,heightFn,strength=2,repeat=1){
  const hgt=new Float32Array(S*S);
  for(let y=0;y<S;y++)for(let x=0;x<S;x++)hgt[y*S+x]=heightFn(x,y);
  const tex=canvasTex(S,S,(g)=>{
   const img=g.createImageData(S,S);
   for(let y=0;y<S;y++)for(let x=0;x<S;x++){
    const xm=(x+S-1)%S,xp=(x+1)%S,ym=(y+S-1)%S,yp=(y+1)%S;
    const dx=(hgt[y*S+xp]-hgt[y*S+xm])*strength,dy=(hgt[yp*S+x]-hgt[ym*S+x])*strength;
    let nx=-dx,ny=dy,nz=1;const l=Math.hypot(nx,ny,nz);nx/=l;ny/=l;nz/=l;
    const i=(y*S+x)*4;img.data[i]=(nx*.5+.5)*255;img.data[i+1]=(ny*.5+.5)*255;img.data[i+2]=(nz*.5+.5)*255;img.data[i+3]=255;
   }
   g.putImageData(img,0,0);
  },false);
  tex.wrapS=tex.wrapT=THREE.RepeatWrapping;tex.repeat.set(repeat,repeat);tex.anisotropy=Math.min(8,MAX_ANISO);return tex;
 }
 function roughMapTex(S,valFn,repeat=1){
  const tex=canvasTex(S,S,(g)=>{
   const img=g.createImageData(S,S);
   for(let y=0;y<S;y++)for(let x=0;x<S;x++){
    const v=Math.round(Math.max(0,Math.min(1,valFn(x,y)))*255),i=(y*S+x)*4;
    img.data[i]=img.data[i+1]=img.data[i+2]=v;img.data[i+3]=255;
   }
   g.putImageData(img,0,0);
  },false);
  tex.wrapS=tex.wrapT=THREE.RepeatWrapping;tex.repeat.set(repeat,repeat);tex.anisotropy=Math.min(8,MAX_ANISO);return tex;
 }
 const PB={};
 // asphalt, pier timber & dirt micro-relief
 PB.roadN=normalMapTex(256,(x,y)=>{const u=x/256,v=y/256;const agg=tNoise(u,v,64,1.7);const bump=tFbm(u,v,6,4.2,3);const crack=Math.abs(tFbm(u,v,5,8.9,2)-.5)<.012?-.9:0;return agg*.32+bump*.5+crack;},2.6);
 PB.roadR=roughMapTex(256,(x,y)=>{const u=x/256,v=y/256;const n=tFbm(u,v,10,2.3,3),patch=tNoise(u,v,3,6.1);return .87+(n-.5)*.11-(patch>.68?.035:0);});
 PB.pierN=normalMapTex(256,(x,y)=>{const u=x/256,v=y/256;const fy=(v*8)%1;const grain=tNoise(u*4,v,16,3.2);const gap=fy<.04?-.9:0;return grain*.35-Math.abs(fy-.5)*.25+gap;},2.2);
 PB.pierR=roughMapTex(256,(x,y)=>{const u=x/256,v=y/256;const n=tFbm(u,v,8,5.2,3);return .78+(n-.5)*.15+((v*8)%1<.04?-.18:0);});
 PB.dirtN=normalMapTex(128,(x,y)=>{const u=x/128,v=y/128;return tNoise(u,v,20,2.4)*.7+tFbm(u,v,7,5.2,2)*.45;},2.2);
 PB.dirtR=roughMapTex(128,(x,y)=>{const u=x/128,v=y/128;return .92+(tFbm(u,v,8,3.1,2)-.5)*.10;});
 // sidewalk slabs with scored joints and pitted concrete
 PB.sideN=normalMapTex(128,(x,y)=>{const u=x/128*2,v=y/128*2;const du=Math.abs(u-Math.round(u)),dv=Math.abs(v-Math.round(v));const groove=Math.min(du,dv)<.035?-.85:0;return tNoise(x/128,y/128,32,2.2)*.28+tFbm(x/128,y/128,6,7.1,2)*.26+groove;},2.4);
 PB.sideR=roughMapTex(128,(x,y)=>{const u=x/128*2,v=y/128*2;const du=Math.abs(u-Math.round(u)),dv=Math.abs(v-Math.round(v));const groove=Math.min(du,dv)<.035?-.24:0;return .86+(tFbm(x/128,y/128,8,3.3,3)-.5)*.12+groove;});
 // terrain loam & dry brush
 PB.groundN=normalMapTex(256,(x,y)=>{const u=x/256,v=y/256;return tFbm(u,v,24,3.1,3)*.7+tFbm(u,v,5,9.4,2)*.5;},1.8);
 PB.groundR=roughMapTex(256,(x,y)=>{const u=x/256,v=y/256;return .9+(tFbm(u,v,9,2.7,3)-.5)*.14;});
 // curtain-wall glazing: smooth glass panes + matte mullions & sealant joints
 const glassPaneAt=(x,y)=>{const lx=x%64,ly=y%64;return lx>3&&lx<61&&ly>4&&ly<56;};
 PB.glassN=normalMapTex(256,(x,y)=>{if(glassPaneAt(x,y)){const c=Math.floor(x/64),r=Math.floor(y/64);return .12+.06*Math.sin((x+y)*.18)+.05*tNoise(x/256,y/256,12,c*3+r*5);}return 1.0;},2.8);
 PB.glassR=roughMapTex(256,(x,y)=>{if(glassPaneAt(x,y)){const c=Math.floor(x/64),r=Math.floor(y/64);return .05+.10*tileHash(c,r,4,2.1)+.04*Math.sin(x*.2+y*.13);}return .46+.14*tNoise(x/256,y/256,24,5.5);});
 // office masonry: recessed windows in stone
 const officePaneAt=(x,y)=>{const lx=x%64,ly=y%64;return lx>12.8&&lx<51.2&&ly>12.8&&ly<48.6;};
 PB.officeN=normalMapTex(256,(x,y)=>{const u=x/256,v=y/256;if(officePaneAt(x,y))return .16+.05*tNoise(u,v,10,7.2);return .56+tNoise(u,v,48,3.3)*.22+tFbm(u,v,7,5.1,3)*.18;},2.4);
 PB.officeR=roughMapTex(256,(x,y)=>{if(officePaneAt(x,y)){const c=Math.floor(x/64),r=Math.floor(y/64);return .08+.11*tileHash(c,r,4,4.7)+.04*Math.sin(x*.17-y*.11);}const u=x/256,v=y/256;return .80+(tFbm(u,v,11,2.2,3)-.5)*.18;});
 // residential stucco / clapboard & glazing
 const residPaneAt=(x,y)=>{const lx=x%64,ly=y%128;return lx>15.36&&lx<47.36&&ly>28.16&&ly<84.48;};
 PB.residN=normalMapTex(256,(x,y)=>{const u=x/256,v=y/256;if(residPaneAt(x,y))return .14+.05*Math.sin(x*.22+y*.16);const board=Math.abs(((y%16)/16)-.5)*.22;const groove=(y%16<1.6)?-.35:0;return .5+board+tNoise(u,v,56,2.8)*.24+tFbm(u,v,8,6.3,2)*.2+groove;},2.2);
 PB.residR=roughMapTex(256,(x,y)=>{if(residPaneAt(x,y)){const c=Math.floor(x/64),r=Math.floor(y/128);return .08+.10*tileHash(c,r,4,5.3)+.04*Math.sin(x*.2-y*.14);}const u=x/256,v=y/256;return .88+(tFbm(u,v,9,3.4,3)-.5)*.12;});
 // industrial corrugated steel & ribbon windows
 const indusPaneAt=(x,y)=>{const ly=y%128;return ly>41&&ly<61.5;};
 PB.indusN=normalMapTex(256,(x,y)=>{const u=x/256,v=y/256;const rib=Math.sin(x*Math.PI/4);if(indusPaneAt(x,y))return .16+.05*tNoise(u,v,12,2.9);return .55+rib*.28+tNoise(u,v,40,4.1)*.12;},2.6);
 PB.indusR=roughMapTex(256,(x,y)=>{if(indusPaneAt(x,y))return .10+.08*tNoise(x/256,y/256,14,1.8);const rib=Math.sin(x*Math.PI/4);return .46+rib*.08+(tFbm(x/256,y/256,10,3.9,2)-.5)*.16;});
 // roof gravel, concrete, timber, brushed metal, painted solid & foliage
 TEX.roofC=canvasTex(256,256,(g,w,h)=>{noisyBase(g,w,h,'#c9c7c1',1100,16);const rng=seeded(7721);for(let i=0;i<280;i++){const x=rng()*w,y=rng()*h,s=1+rng()*2.6,v=Math.floor(110+rng()*100);g.fillStyle=`rgba(${v},${v},${v-4},${.2+rng()*.35})`;g.fillRect(x,y,s,s);}g.strokeStyle='rgba(70,68,64,.35)';g.lineWidth=2;g.beginPath();g.moveTo(0,128);g.lineTo(w,128);g.moveTo(128,0);g.lineTo(128,h);g.stroke();for(let i=0;i<5;i++){g.fillStyle='rgba(52,50,48,.2)';g.fillRect(rng()*w,rng()*h,20+rng()*50,14+rng()*36);}});
 PB.roofN=normalMapTex(256,(x,y)=>{const u=x/256,v=y/256;const seam=(Math.abs(x-128)<2||Math.abs(y-128)<2)?-.6:0;return tNoise(u,v,72,3.1)*.5+tFbm(u,v,8,2.6,3)*.45+seam;},2.6);
 PB.roofR=roughMapTex(256,(x,y)=>{const u=x/256,v=y/256;return .84+(tFbm(u,v,12,4.3,3)-.5)*.16+(tNoise(u,v,4,6.2)>.7?-.08:0);});
 TEX.concreteC=canvasTex(256,256,(g,w,h)=>{noisyBase(g,w,h,'#d6d4ce',600,14);const rng=seeded(9131);for(let i=0;i<8;i++){g.strokeStyle='rgba(80,78,74,.18)';g.lineWidth=1+rng()*2;g.beginPath();g.moveTo(rng()*w,0);g.lineTo(rng()*w,h);g.stroke();}for(let i=0;i<4;i++){const x=rng()*w,y=rng()*h,r=14+rng()*38;const gr=g.createRadialGradient(x,y,0,x,y,r);gr.addColorStop(0,'rgba(70,68,62,.16)');gr.addColorStop(1,'rgba(0,0,0,0)');g.fillStyle=gr;g.fillRect(x-r,y-r,r*2,r*2);}});
 PB.concN=normalMapTex(256,(x,y)=>{const u=x/256,v=y/256;const seam=(x%128<2||y%128<2)?-.5:0;return tNoise(u,v,60,2.2)*.42+tFbm(u,v,7,5.6,3)*.5+seam;},2.2);
 PB.concR=roughMapTex(256,(x,y)=>{const u=x/256,v=y/256;return .86+(tFbm(u,v,9,4.4,3)-.5)*.16;});
 // Asphalt shingle roofing for houses & low residential roofs (tinted per building)
 TEX.shingle=canvasTex(256,256,(g,w,h)=>{
  g.fillStyle='#b9b6ae';g.fillRect(0,0,w,h);
  const rng=seeded(61207);
  const rowH=16;
  for(let r=0,row=0;r<h;r+=rowH,row++){
   const off=(row%2)*16;
   for(let x=-16;x<w;x+=32){
    const shade=.72+rng()*.34;
    const v=Math.round(150*shade),v2=Math.round(152*shade);
    g.fillStyle=`rgb(${v},${v},${v2-4})`;g.fillRect(x+off,r,31,rowH-1);
    g.fillStyle='rgba(30,30,30,.35)';g.fillRect(x+off,r+rowH-2,31,1.6);
    g.fillStyle='rgba(20,22,24,.28)';g.fillRect(x+off+15,r,1.4,rowH-2);
    g.fillStyle='rgba(255,255,255,.12)';g.fillRect(x+off,r,31,1.2);
   }
  }
  // weathering streaks & moss specks
  for(let i=0;i<28;i++){
   const x=rng()*w,y=rng()*h,l=18+rng()*46;
   const gr=g.createLinearGradient(0,y,0,y+l);gr.addColorStop(0,'rgba(36,36,34,.16)');gr.addColorStop(1,'rgba(36,36,34,0)');
   g.fillStyle=gr;g.fillRect(x,y,2+rng()*5,l);
  }
 });
 TEX.woodC=canvasTex(256,256,(g,w,h)=>{g.fillStyle='#d2c4ae';g.fillRect(0,0,w,h);const rng=seeded(3412);for(let i=0;i<180;i++){const y=rng()*h;g.strokeStyle=`rgba(${Math.floor(90+rng()*40)},${Math.floor(66+rng()*30)},${Math.floor(40+rng()*20)},${.12+rng()*.24})`;g.lineWidth=.8+rng()*2;g.beginPath();g.moveTo(0,y);g.bezierCurveTo(w*.3,y+(rng()-.5)*8,w*.7,y+(rng()-.5)*8,w,y+(rng()-.5)*4);g.stroke();}for(let i=0;i<6;i++){const x=rng()*w,y=rng()*h;g.strokeStyle='rgba(70,48,28,.3)';g.lineWidth=1.2;g.beginPath();g.ellipse(x,y,8+rng()*10,3+rng()*4,0,0,Math.PI*2);g.stroke();}});
 PB.woodN=normalMapTex(256,(x,y)=>{const u=x/256,v=y/256;const grain=Math.sin(y*.55+tNoise(u,v,6,2.1)*9);return grain*.4+tNoise(u,v,64,4.8)*.25;},1.8);
 PB.woodR=roughMapTex(256,(x,y)=>{const u=x/256,v=y/256;return .82+(tFbm(u,v,8,2.9,2)-.5)*.16;});
 PB.metalN=normalMapTex(128,(x,y)=>{const u=x/128,v=y/128;return tNoise(u*.15,v,48,2.7)*.6+Math.sin(y*.9)*.12;},1.4);
 PB.metalR=roughMapTex(128,(x,y)=>{const u=x/128,v=y/128;return .34+(tFbm(u,v,10,3.7,2)-.5)*.22;});
 PB.solidN=normalMapTex(128,(x,y)=>{const u=x/128,v=y/128;return tNoise(u,v,40,3.2)*.5+tFbm(u,v,8,6.1,2)*.4;},1.4);
 PB.solidR=roughMapTex(128,(x,y)=>{const u=x/128,v=y/128;return .82+(tFbm(u,v,8,3.8,2)-.5)*.16;});
 PB.folN=normalMapTex(128,(x,y)=>{const u=x/128,v=y/128;return tNoise(u,v,22,2.9)*.7+tFbm(u,v,6,5.3,2)*.45;},2.0);
 PB.folR=roughMapTex(128,(x,y)=>{const u=x/128,v=y/128;return .86+(tFbm(u,v,9,4.1,2)-.5)*.18;});

 // glazed shopfront band (4 individually lit shop bays, glass + warm interiors)
 TEX.storefront=canvasTex(1024,256,(g,w,h)=>{
  const rng=seeded(5519);
  for(let b=0;b<4;b++){
   const x=b*256;
   const gr=g.createLinearGradient(0,20,0,h-10);gr.addColorStop(0,'#1b2a31');gr.addColorStop(.32,'#6b5a3f');gr.addColorStop(1,'#3a2e22');
   g.fillStyle=gr;g.fillRect(x,0,256,h);
   const rg=g.createRadialGradient(x+128,72,4,x+128,72,150);rg.addColorStop(0,'rgba(255,214,150,.9)');rg.addColorStop(.55,'rgba(255,186,110,.28)');rg.addColorStop(1,'rgba(10,14,16,0)');g.fillStyle=rg;g.fillRect(x,0,256,h);
   for(const lx of [x+70,x+128,x+186]){g.fillStyle='#ffe9b4';g.beginPath();g.arc(lx,34,7,0,7);g.fill();g.fillStyle='rgba(255,225,165,.2)';g.beginPath();g.arc(lx,34,22,0,7);g.fill();}
   for(let k=0;k<3;k++){const sy=120+k*36+rng()*8;g.fillStyle='rgba(30,22,16,.5)';g.fillRect(x+22,sy,212,7);for(let i=0;i<8;i++){g.fillStyle=`rgba(${Math.floor(120+rng()*110)},${Math.floor(80+rng()*70)},${Math.floor(50+rng()*50)},.8)`;g.fillRect(x+28+i*25,sy-16-rng()*12,13,16+rng()*10);}}
   if(b%2===0){
    g.fillStyle='rgba(16,24,28,.85)';g.fillRect(x+168,70,66,180);
    g.fillStyle='rgba(170,200,210,.18)';g.fillRect(x+174,78,54,120);
    g.fillStyle='rgba(24,22,20,.85)';g.beginPath();g.arc(x+70,150,12,0,7);g.fill();g.fillRect(x+52,162,36,70);
   }else{
    g.fillStyle='rgba(40,28,18,.7)';g.fillRect(x+24,180,140,16);
    for(let i=0;i<4;i++){g.fillStyle='rgba(25,25,25,.8)';g.fillRect(x+40+i*34,196,6,42);g.fillRect(x+30+i*34,236,26,6);}
    g.fillStyle='rgba(22,32,38,.9)';g.fillRect(x+176,60,64,190);
   }
   g.fillStyle='rgba(180,220,235,.12)';g.beginPath();g.moveTo(x+20,30);g.lineTo(x+90,30);g.lineTo(x+40,250);g.lineTo(x-10,250);g.closePath();g.fill();
   g.fillStyle='#141d22';g.fillRect(x,0,10,h);g.fillRect(x+246,0,10,h);g.fillRect(x,0,256,14);g.fillRect(x,238,256,18);
   for(const mx of [x+84,x+168]){g.fillStyle='#162126';g.fillRect(mx,14,7,224);}
  }
 });
 TEX.storefrontR=canvasTex(1024,256,(g,w,h)=>{
  const img=g.createImageData(w,h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const lx=x%256;let r=.12+.08*tNoise(x/1024,y/256,12,2.2);
   if(lx<10||lx>246||y<14||y>238||Math.abs(lx-84)<5||Math.abs(lx-168)<5)r=.52;
   const v=Math.round(r*255),i=(y*w+x)*4;img.data[i]=img.data[i+1]=img.data[i+2]=v;img.data[i+3]=255;
  }
  g.putImageData(img,0,0);
 },false);

 // ---------- sign & billboard atlases (original artwork, merged into single draw calls) ----------
 const SHOP_LIST=[
  ['SUNSET TACOS','#1f6f72','#f6e5bf'],['PACIFIC COFFEE','#2d3e34','#f1dfbe'],['ECHO RECORDS','#1d1e24','#f0cc7a'],['GOLDEN DONUTS','#7a3b2a','#f6e5bf'],
  ['VENICE SURF','#1f5a66','#f4e9d2'],['CASA OLIVE','#4a3222','#f4dfb8'],['LA BREA BAKERY','#5b3a28','#f5e2c0'],['HARBOR PIZZA','#7c2f2b','#f6e6c8'],
  ['MIRAMAR BOOKS','#2f3e56','#f0dfb8'],['STARDUST DINER','#3b2c46','#f4d69c'],['BLUE PALM CAFE','#1e4f5a','#f3e7cd'],['ROSE MARKET','#6b2d44','#f4e2c2'],
  ['EL SOL MARKET','#8a4a1f','#f8e9c4'],['STUDIO GALLERY','#23262b','#f0e6d2'],['WEST COAST OPTICS','#23424c','#f2e3c2'],['LOTUS TEA','#38543c','#f2e6c4'],
  ['SUNSET FLORIST','#5a2f48','#f6e3cd'],['HOLLYWOOD GIFTS','#6c2740','#f5dcae'],['OLVERA CAFE','#6b3a22','#f5e4c0'],['PIER ARCADE','#1b3852','#f6dfa5'],
  ['HARBOR SEAFOOD','#174a5a','#f0e2c5'],['ARTS PRINT','#30333a','#f1e8d6'],['RODEO BOUTIQUE','#4c3a2a','#f0cf8b'],['COAST BIKE','#21546b','#f1e3c6'],
  ['TACOS EL REY','#8a3324','#f7e5bd'],['FRESH CUTS','#333f4a','#f2e7d2'],['MADAR GARAGE','#242a2f','#f0c66a'],['KTOWN BBQ','#5c2626','#f6e1b6'],
  ['CITY PHARMACY','#1e5a4e','#f3e9d4'],['PALM LIQUOR','#3d2f55','#f2ddb0'],['LAUNDROMAT','#2a5873','#f3e7cf'],['CINEMA GRILL','#4a2b32','#f5dfae']
 ];
 TEX.signAtlas=canvasTex(512,512,(g,w,h)=>{
  const cw=128,ch=64;
  SHOP_LIST.forEach(([txt,bg,fg],i)=>{
   const c=i%4,r=Math.floor(i/4),x=c*cw,y=r*ch;
   g.fillStyle=bg;g.fillRect(x,y,cw,ch);
   const gr=g.createLinearGradient(x,y,x,y+ch);gr.addColorStop(0,'rgba(255,255,255,.14)');gr.addColorStop(1,'rgba(0,0,0,.16)');g.fillStyle=gr;g.fillRect(x,y,cw,ch);
   g.strokeStyle=fg;g.lineWidth=4;g.strokeRect(x+4,y+4,cw-8,ch-8);
   g.fillStyle=fg;g.textAlign='center';g.textBaseline='middle';
   let fs=34;g.font=`800 ${fs}px Outfit, Arial, sans-serif`;
   const tw=g.measureText(txt).width;if(tw>cw-22){fs=Math.max(12,Math.floor(fs*(cw-22)/tw));g.font=`800 ${fs}px Outfit, Arial, sans-serif`;}
   g.fillText(txt,x+cw/2,y+ch/2+2);
   g.fillStyle='rgba(255,240,200,.85)';for(const [dx,dy] of [[11,11],[cw-11,11],[11,ch-11],[cw-11,ch-11]]){g.beginPath();g.arc(x+dx,y+dy,2.2,0,7);g.fill();}
  });
 });
 const VERT_SIGNS=[['HOTEL','#2b2338','#f0c66a'],['CAFE','#3a2a20','#f5e4c0'],['JAZZ','#1b1d2b','#f08a5a'],['BOOKS','#233a33','#f1dfba'],['TATTOO','#2a2226','#f2d4b0'],['ARCADE','#16354b','#ffd27a'],['DINER','#4a2329','#f7e2b8'],['MOTEL','#1e3a45','#f4d69c']];
 TEX.signVertAtlas=canvasTex(256,1024,(g,w,h)=>{
  const cw=128,ch=256;
  VERT_SIGNS.forEach(([txt,bg,fg],i)=>{
   const c=i%2,r=Math.floor(i/2),x=c*cw,y=r*ch;
   g.fillStyle=bg;g.fillRect(x,y,cw,ch);
   const gr=g.createLinearGradient(x,0,x+cw,0);gr.addColorStop(0,'rgba(255,255,255,.12)');gr.addColorStop(.5,'rgba(255,255,255,0)');gr.addColorStop(1,'rgba(0,0,0,.2)');g.fillStyle=gr;g.fillRect(x,y,cw,ch);
   g.strokeStyle=fg;g.lineWidth=5;g.strokeRect(x+7,y+7,cw-14,ch-14);
   g.fillStyle=fg;g.textAlign='center';g.textBaseline='middle';g.font='900 56px Outfit, Arial, sans-serif';
   const letters=txt.split('');const step=(ch-44)/letters.length;
   letters.forEach((L,k)=>g.fillText(L,x+cw/2+2,y+22+step*(k+.5)));
   g.fillStyle='rgba(255,238,190,.85)';for(let k=0;k<8;k++){g.beginPath();g.arc(x+14,y+20+k*30,2.4,0,7);g.fill();g.beginPath();g.arc(x+cw-14,y+20+k*30,2.4,0,7);g.fill();}
  });
 });
 const BILL_LIST=[
  {t1:'SUNSET COLA',t2:'TASTE THE GOLDEN HOUR',bg:['#f08a3c','#8e2030'],fg:'#fff3d6',ac:'#ffd27a',motif:'sun'},
  {t1:'PACIFIC AIR',t2:'NONSTOP TO PARADISE',bg:['#2e7fb8','#cfeaf5'],fg:'#ffffff',ac:'#174a6e',motif:'sky'},
  {t1:'ECHO RECORDS',t2:'EVERY SOUND HAS A HOME',bg:['#17171f','#3b2f4f'],fg:'#f6e9c8',ac:'#f2c14e',motif:'vinyl'},
  {t1:'VENICE SURF CO.',t2:'BOARDS & WAVES SINCE 1962',bg:['#1e6b73','#f0c58a'],fg:'#fff7e6',ac:'#0d3f47',motif:'wave'},
  {t1:'GOLDEN COAST BANK',t2:'BUILDING CALIFORNIA DREAMS',bg:['#13284a','#315b8a'],fg:'#f6e9cd',ac:'#f0c66a',motif:'city'},
  {t1:'MADAR MOTORS',t2:'DRIVE YOUR OWN LINE',bg:['#16191e','#5a1e24'],fg:'#f6ead2',ac:'#e05a4a',motif:'speed'},
  {t1:'LA HARBOR TOURS',t2:'SEE THE CITY FROM THE SEA',bg:['#103650','#2c7d99'],fg:'#f6e8c8',ac:'#ffd27a',motif:'ship'},
  {t1:'ROSE BOWL',t2:'A NEW YEAR TRADITION',bg:['#7e1d28','#c23a3f'],fg:'#f9edcf',ac:'#f6d27a',motif:'rose'},
  {t1:'WEST COAST RADIO',t2:'98.5 FM · THE SOUND OF LA',bg:['#2a1c4a','#e0526a'],fg:'#fff0c8',ac:'#ffe28a',motif:'radio'},
  {t1:'CASA OLIVE',t2:'FAMILY KITCHEN SINCE 1958',bg:['#3b2b1f','#b5763e'],fg:'#f9e9c8',ac:'#f5cf7a',motif:'olive'},
  {t1:'MUSEUM OF THE CITY',t2:'NOW OPEN ON GRAND AVENUE',bg:['#f0e7d4','#d9c8a9'],fg:'#26333a',ac:'#c05a3c',motif:'frame'},
  {t1:'CITY CINEMA',t2:'LATE SHOWS EVERY FRIDAY',bg:['#17262f','#2e5566'],fg:'#f8e8c6',ac:'#ffcf6a',motif:'film'}
 ];
 TEX.billboardAtlas=canvasTex(512,768,(g,w,h)=>{
  const cw=256,ch=128;
  BILL_LIST.forEach((B,i)=>{
   const c=i%2,r=Math.floor(i/2),x=c*cw,y=r*ch;
   const gr=g.createLinearGradient(x,y,x+cw,y+ch);gr.addColorStop(0,B.bg[0]);gr.addColorStop(1,B.bg[1]);g.fillStyle=gr;g.fillRect(x,y,cw,ch);
   // original motifs, one per campaign
   g.save();g.beginPath();g.rect(x+88,y+4,cw-92,ch-8);g.clip();
   if(B.motif==='sun'){g.fillStyle='rgba(255,214,120,.75)';g.beginPath();g.arc(x+200,y+82,46,0,7);g.fill();g.fillStyle='rgba(90,20,30,.5)';for(let k=0;k<4;k++)g.fillRect(x+150,y+92+k*9,100,4);}
   else if(B.motif==='sky'){g.strokeStyle='rgba(255,255,255,.85)';g.lineWidth=5;g.beginPath();g.moveTo(x+132,y+36);g.lineTo(x+240,y+78);g.stroke();g.fillStyle='rgba(255,255,255,.92)';g.beginPath();g.ellipse(x+200,y+52,34,12,-.15,0,7);g.fill();g.beginPath();g.ellipse(x+226,y+86,20,8,.1,0,7);g.fill();}
   else if(B.motif==='vinyl'){g.fillStyle='#111';g.beginPath();g.arc(x+198,y+66,42,0,7);g.fill();g.strokeStyle='rgba(255,255,255,.16)';g.lineWidth=2;for(let k=0;k<4;k++){g.beginPath();g.arc(x+198,y+66,12+k*8,0,7);g.stroke();}g.fillStyle=B.ac;g.beginPath();g.arc(x+198,y+66,14,0,7);g.fill();g.fillStyle='#17171f';g.beginPath();g.arc(x+198,y+66,4,0,7);g.fill();}
   else if(B.motif==='wave'){for(let k=0;k<5;k++){g.strokeStyle=`rgba(255,247,230,${.5-k*.07})`;g.lineWidth=4;g.beginPath();for(let px=0;px<=120;px+=6)g.lineTo(x+128+px,y+72+k*10+Math.sin(px*.1+k)*6);g.stroke();}g.fillStyle=B.ac;g.beginPath();g.ellipse(x+206,y+62,11,38,.35,0,7);g.fill();}
   else if(B.motif==='city'){g.fillStyle='rgba(10,22,40,.5)';for(let k=0;k<9;k++){const bh=22+((k*37)%52);g.fillRect(x+130+k*12,y+112-bh,9,bh);}g.fillStyle='rgba(255,220,140,.7)';for(let k=0;k<24;k++)g.fillRect(x+132+(k%8)*12,y+62+Math.floor(k/8)*12,3,4);}
   else if(B.motif==='speed'){g.fillStyle='rgba(240,230,210,.85)';g.beginPath();g.moveTo(x+146,y+84);g.lineTo(x+176,y+64);g.lineTo(x+214,y+64);g.lineTo(x+238,y+84);g.lineTo(x+238,y+92);g.lineTo(x+146,y+92);g.closePath();g.fill();g.fillStyle='#14171c';g.beginPath();g.arc(x+170,y+94,9,0,7);g.arc(x+218,y+94,9,0,7);g.fill();g.fillStyle=B.ac;for(let k=0;k<4;k++)g.fillRect(x+128,y+70+k*8,12+k*3,3);}
   else if(B.motif==='ship'){g.fillStyle='rgba(246,232,200,.86)';g.beginPath();g.moveTo(x+140,y+84);g.lineTo(x+232,y+84);g.lineTo(x+218,y+100);g.lineTo(x+154,y+100);g.closePath();g.fill();g.fillRect(x+166,y+64,44,20);g.fillStyle=B.ac;g.fillRect(x+196,y+48,5,22);for(let k=0;k<3;k++){g.strokeStyle='rgba(255,255,255,.35)';g.lineWidth=2;g.beginPath();g.moveTo(x+126,y+106+k*6);g.lineTo(x+244,y+106+k*6);g.stroke();}}
   else if(B.motif==='rose'){g.fillStyle='rgba(255,236,205,.9)';g.beginPath();g.arc(x+194,y+68,32,0,7);g.fill();g.strokeStyle=B.bg[1];g.lineWidth=4;for(let k=0;k<3;k++){g.beginPath();g.arc(x+194,y+68,9+k*8,.4,4.6);g.stroke();}g.fillStyle='#3f6d3e';g.beginPath();g.ellipse(x+168,y+86,14,6,-.5,0,7);g.fill();g.beginPath();g.ellipse(x+222,y+84,14,6,.5,0,7);g.fill();}
   else if(B.motif==='radio'){g.fillStyle='rgba(255,240,200,.9)';g.fillRect(x+152,y+62,82,42);g.fillStyle='#2a1c4a';g.beginPath();g.arc(x+172,y+84,12,0,7);g.fill();g.fillRect(x+190,y+72,34,6);g.fillRect(x+190,y+86,34,6);g.fillStyle=B.ac;g.beginPath();g.arc(x+172,y+84,4,0,7);g.fill();}
   else if(B.motif==='olive'){g.fillStyle='rgba(70,98,52,.9)';g.beginPath();g.ellipse(x+196,y+66,40,20,-.4,0,7);g.fill();g.fillStyle=B.ac;for(let k=0;k<5;k++){g.beginPath();g.arc(x+166+k*16,y+68+Math.sin(k*1.7)*10,6,0,7);g.fill();}}
   else if(B.motif==='frame'){g.fillStyle='rgba(40,52,60,.85)';g.fillRect(x+150,y+22,88,80);g.fillStyle='#e9dfc9';g.fillRect(x+160,y+32,68,60);g.fillStyle=B.ac;g.beginPath();g.moveTo(x+160,y+92);g.lineTo(x+196,y+52);g.lineTo(x+228,y+92);g.closePath();g.fill();g.fillStyle='#f0d27a';g.beginPath();g.arc(x+212,y+48,8,0,7);g.fill();}
   else{g.fillStyle='rgba(248,232,198,.9)';g.fillRect(x+146,y+36,92,68);g.fillStyle='#17262f';for(const sx of [160,220])for(const sy of [47,61,75])g.fillRect(x+sx,y+sy,5,8);g.fillStyle=B.ac;g.fillRect(x+146,y+36,92,10);g.fillRect(x+146,y+94,92,10);}
   g.restore();
   // copy block
   g.fillStyle=B.fg;g.textAlign='left';g.textBaseline='middle';
   let fs=26;g.font=`900 ${fs}px Outfit, Arial, sans-serif`;let tw=g.measureText(B.t1).width;if(tw>112){fs=Math.max(13,Math.floor(fs*112/tw));g.font=`900 ${fs}px Outfit, Arial, sans-serif`;}
   g.fillText(B.t1,x+12,y+48);
   g.fillStyle=B.ac;g.font='700 10px Outfit, Arial, sans-serif';
   g.fillText(B.t2,x+12,y+72,112);
   g.strokeStyle='rgba(255,255,255,.22)';g.lineWidth=3;g.strokeRect(x+5,y+5,cw-10,ch-10);
  });
 });
 TEX.muralAtlas=canvasTex(512,512,(g,w,h)=>{
  const cw=256,ch=256;
  const cells=[
   (x,y)=>{ // sunset over layered hills
    const gr=g.createLinearGradient(x,y,x,y+ch);gr.addColorStop(0,'#f6b26b');gr.addColorStop(.5,'#e2646a');gr.addColorStop(1,'#4c2f6b');g.fillStyle=gr;g.fillRect(x,y,cw,ch);
    g.fillStyle='#ffe6a0';g.beginPath();g.arc(x+128,y+100,50,0,7);g.fill();
    g.fillStyle='#7a3d72';g.beginPath();g.moveTo(x,y+190);g.quadraticCurveTo(x+64,y+130,x+128,y+190);g.quadraticCurveTo(x+192,y+150,x+256,y+190);g.lineTo(x+256,y+256);g.lineTo(x,y+256);g.closePath();g.fill();
    g.fillStyle='#3d2a5e';g.beginPath();g.moveTo(x,y+220);g.quadraticCurveTo(x+80,y+176,x+160,y+220);g.quadraticCurveTo(x+214,y+196,x+256,y+220);g.lineTo(x+256,y+256);g.lineTo(x,y+256);g.closePath();g.fill();
    g.strokeStyle='#2c1e46';g.lineWidth=3;for(const [bx,by,s] of [[70,80,10],[96,66,8],[186,90,9]]){g.beginPath();g.moveTo(x+bx-s,y+by);g.quadraticCurveTo(x+bx,y+by-6,x+bx+s,y+by);g.stroke();}
   },
   (x,y)=>{ // palms at dusk
    const gr=g.createLinearGradient(x,y,x,y+ch);gr.addColorStop(0,'#2c1f57');gr.addColorStop(.55,'#d75a7a');gr.addColorStop(1,'#f6b06c');g.fillStyle=gr;g.fillRect(x,y,cw,ch);
    g.fillStyle='#ffe6a8';g.beginPath();g.arc(x+128,y+150,56,0,7);g.fill();
    g.fillStyle='#1f1638';for(const [px,ph] of [[70,120],[176,142],[214,100]]){const base=y+256;g.fillRect(x+px-5,base-ph,10,ph);for(let k=0;k<7;k++){const a=-Math.PI+k*Math.PI/6;g.beginPath();g.moveTo(x+px,base-ph);g.quadraticCurveTo(x+px+Math.cos(a)*40,base-ph+Math.sin(a)*40-16,x+px+Math.cos(a)*62,base-ph+Math.sin(a)*62+14);g.lineWidth=6;g.strokeStyle='#1f1638';g.stroke();}}
   },
   (x,y)=>{ // geometric colour blocks
    g.fillStyle='#1f4f5e';g.fillRect(x,y,cw,ch);
    const cols=['#f2c14e','#e2646a','#48a9a6','#f4e6cc','#7a4f9e','#f08a3c'];
    for(let k=0;k<6;k++){g.fillStyle=cols[k];const bx=x+20+(k%3)*78,by=y+20+Math.floor(k/3)*78;if(k%2===0){g.beginPath();g.arc(bx+34,by+34,32,0,7);g.fill();}else{g.fillRect(bx,by,68,68);}}
    g.fillStyle='#f4e6cc';g.beginPath();g.arc(x+128,y+128,44,0,7);g.fill();g.fillStyle='#1f4f5e';g.beginPath();g.arc(x+128,y+128,26,0,7);g.fill();
    g.fillStyle='#e2646a';g.beginPath();g.moveTo(x+128,y+86);g.lineTo(x+152,y+128);g.lineTo(x+104,y+128);g.closePath();g.fill();
   },
   (x,y)=>{ // ocean mural
    const gr=g.createLinearGradient(x,y,x,y+ch);gr.addColorStop(0,'#8fd3e8');gr.addColorStop(.55,'#1f6f8a');gr.addColorStop(1,'#0c3550');g.fillStyle=gr;g.fillRect(x,y,cw,ch);
    g.fillStyle='#ffe6a0';g.beginPath();g.arc(x+66,y+64,30,0,7);g.fill();
    for(let k=0;k<7;k++){g.strokeStyle=`rgba(230,248,250,${.75-k*.08})`;g.lineWidth=5;g.beginPath();for(let px=0;px<=256;px+=8)g.lineTo(x+px,y+118+k*20+Math.sin(px*.05+k*1.3)*9);g.stroke();}
    g.fillStyle='#e2646a';g.beginPath();g.moveTo(x+150,y+150);g.quadraticCurveTo(x+200,y+92,x+232,y+150);g.quadraticCurveTo(x+198,y+128,x+180,y+166);g.closePath();g.fill();
    g.fillStyle='#f6e6cc';g.beginPath();g.arc(x+180,y+110,4,0,7);g.fill();
   },
  ];
  cells.forEach((draw,i)=>{const c=i%2,r=Math.floor(i/2),x=c*cw,y=r*ch;g.save();g.beginPath();g.rect(x,y,cw,ch);g.clip();draw(x,y);g.restore();});
 });
 // RGBA curtain-wall glazing for enterable glass towers: clear tinted vision panes (low alpha) between
 // opaque spandrels and mullions so real interior floors, furniture and lights read through the façade,
 // while the physical material adds crisp sky / street reflections across every pane.
 TEX.glassClear=canvasTex(512,512,(g,w,h)=>{
  g.clearRect(0,0,w,h);
  const cell=128;
  for(let r=0;r<4;r++)for(let c=0;c<4;c++){
   const x0=c*cell,y0=r*cell;
   const rnd=seeded(4200+c*53+r*97),v=rnd(),v2=rnd(),v3=rnd();
   const px=x0+5,py=y0+5,pw=cell-10,ph=cell-10;
   // clear tinted vision glass: cool sky wash at the top, warmer city bounce lower down
   const gr=g.createLinearGradient(0,py,0,py+ph);
   const dark=v>.76;
   gr.addColorStop(0,dark?'rgba(98,140,168,.38)':'rgba(162,204,230,.30)');
   gr.addColorStop(.40,dark?'rgba(72,112,138,.28)':'rgba(116,164,192,.19)');
   gr.addColorStop(.74,dark?'rgba(54,88,112,.32)':'rgba(78,118,144,.23)');
   gr.addColorStop(1,dark?'rgba(30,52,70,.38)':'rgba(42,70,92,.33)');
   g.fillStyle=gr;g.fillRect(px,py,pw,ph);
   g.save();g.beginPath();g.rect(px,py,pw,ph);g.clip();
   // slanted sky reflection band + secondary narrow glint (complements the live env-map reflection)
   g.fillStyle=`rgba(236,248,255,${.035+v2*.035})`;
   g.beginPath();g.moveTo(px+pw*.08,py);g.lineTo(px+pw*.42,py);g.lineTo(px+pw*.90,py+ph);g.lineTo(px+pw*.56,py+ph);g.closePath();g.fill();
   g.fillStyle='rgba(255,255,255,.028)';
   g.beginPath();g.moveTo(px+pw*.60,py);g.lineTo(px+pw*.70,py);g.lineTo(px+pw*.98,py+ph*.62);g.lineTo(px+pw*.90,py+ph*.62);g.closePath();g.fill();
   // horizontal skyline bounce near the horizon line
   const hz=g.createLinearGradient(0,py+ph*.52,0,py+ph*.78);
   hz.addColorStop(0,'rgba(255,236,206,0)');hz.addColorStop(.5,`rgba(255,236,206,${.032+v3*.03})`);hz.addColorStop(1,'rgba(255,236,206,0)');
   g.fillStyle=hz;g.fillRect(px,py+ph*.52,pw,ph*.26);
   // a few partly lowered roller blinds for lived-in variety (interior still reads below them)
   if(v3>.74&&v3<.9){
    const drop=ph*(.22+v2*.34);
    g.fillStyle='rgba(226,218,202,.58)';g.fillRect(px,py,pw,drop);
    for(let ly=py+4;ly<py+drop;ly+=5){g.fillStyle='rgba(96,90,82,.16)';g.fillRect(px,ly,pw,1.1);}
    g.fillStyle='rgba(80,76,70,.5)';g.fillRect(px,py+drop-2,pw,2);
   }
   g.restore();
   // opaque insulated spandrel band along the bottom of each storey
   const spH=ph*.17;
   const sp=g.createLinearGradient(0,py+ph-spH,0,py+ph);
   sp.addColorStop(0,'#405462');sp.addColorStop(.32,'#2b3b45');sp.addColorStop(1,'#18242c');
   g.globalAlpha=.98;g.fillStyle=sp;g.fillRect(x0,py+ph-spH,cell,spH);
   g.globalAlpha=1;
   g.fillStyle='rgba(232,246,252,.28)';g.fillRect(x0,py+ph-spH,cell,1.6);
   g.fillStyle='rgba(0,0,0,.36)';g.fillRect(x0,py+ph-spH-2.2,cell,2.2);
   // anodised mullions, transom & centre glazing bar (opaque, catch a thin edge highlight)
   g.fillStyle='#1a262d';g.fillRect(x0,0,5,cell);g.fillRect(x0+cell-5,0,5,cell);
   g.fillStyle='rgba(26,38,45,.92)';g.fillRect(x0+cell*.5-1.2,py,2.4,ph-spH);
   g.fillStyle='rgba(28,40,47,.88)';g.fillRect(x0,py+ph-spH-1.4,cell,2.6);
   g.fillStyle='rgba(238,248,254,.24)';g.fillRect(x0+5,y0+2,cell-10,1.5);
   g.fillStyle='rgba(96,124,138,.30)';g.fillRect(x0+2,y0,1.4,cell);
   g.fillStyle='rgba(176,206,220,.16)';g.fillRect(x0+cell-4.2,y0+2,1,cell-4);
  }
 });

 // Boost grazing-angle texture sharpness on desktop; phones keep the lighter 8x filter.
 const HI_ANISO=Math.min(lowSpec?8:16,MAX_ANISO);
 for(const t of Object.values(TEX))if(t&&t.isTexture)t.anisotropy=HI_ANISO;
 for(const t of Object.values(PB))if(t&&t.isTexture)t.anisotropy=HI_ANISO;
 const MAT={};
 MAT.terrain=new THREE.MeshStandardMaterial({vertexColors:true,map:TEX.ground,normalMap:PB.groundN,normalScale:new THREE.Vector2(.7,.7),roughnessMap:PB.groundR,roughness:1,metalness:0,envMapIntensity:.30});
 TEX.ground.repeat.set(1,1);
 const roadMatDef=(map,rN=PB.roadN,roughMap=PB.roadR,env=.42)=>{
  const common={map,normalMap:rN,normalScale:new THREE.Vector2(.72,.72),roughnessMap:roughMap,vertexColors:true,roughness:1,metalness:.03,envMapIntensity:env,polygonOffset:true,polygonOffsetFactor:-1};
  // Satin tarmac: only a whisper of clearcoat so sun glare reads on gentle crests without turning roads into wet mirrors.
  return lowSpec?new THREE.MeshStandardMaterial(common):new THREE.MeshPhysicalMaterial({...common,clearcoat:.04,clearcoatRoughness:.7});
 };
 MAT.freeway=roadMatDef(TEX.road_freeway,PB.roadN,PB.roadR,.26);
 MAT.highway=roadMatDef(TEX.road_highway,PB.roadN,PB.roadR,.24);
 MAT.arterial=roadMatDef(TEX.road_arterial,PB.roadN,PB.roadR,.22);
 MAT.street=roadMatDef(TEX.road_street,PB.roadN,PB.roadR,.20);
 MAT.dirt=new THREE.MeshStandardMaterial({map:TEX.road_dirt,normalMap:PB.dirtN,normalScale:new THREE.Vector2(.8,.8),roughnessMap:PB.dirtR,vertexColors:true,roughness:1,metalness:0,envMapIntensity:.16});
 MAT.dirt.laDirt=true;
 // Material keys are bucket names; road buckets use the same names as MAT above.
 MAT.sidewalk=new THREE.MeshStandardMaterial({map:TEX.sidewalk,normalMap:PB.sideN,normalScale:new THREE.Vector2(.8,.8),roughnessMap:PB.sideR,roughness:1,vertexColors:true,metalness:0,envMapIntensity:.32});
 // physically based façade sets: colour map + aligned roughness + recessed-relief normal map
 MAT.glass=new THREE.MeshPhysicalMaterial({map:TEX.glass,normalMap:PB.glassN,normalScale:new THREE.Vector2(.55,.55),roughnessMap:PB.glassR,roughness:1,metalness:.72,clearcoat:.7,clearcoatRoughness:.06,envMapIntensity:2.15,vertexColors:true,emissive:0xffffff,emissiveMap:TEX.glassE,emissiveIntensity:0});
 // see-through curtain wall for enterable glass towers: live env-map reflections over tinted panes
 MAT.glassClear=new THREE.MeshPhysicalMaterial({map:TEX.glassClear,normalMap:PB.glassN,normalScale:new THREE.Vector2(.5,.5),roughnessMap:PB.glassR,roughness:1,metalness:.52,clearcoat:1,clearcoatRoughness:.03,envMapIntensity:3.15,vertexColors:true,transparent:true,opacity:1,depthWrite:false,side:THREE.DoubleSide,emissive:0xffffff,emissiveMap:TEX.glassE,emissiveIntensity:0});
 // invisible shell that only writes to the shadow map, so towers shade their own interiors & the street
 MAT.glassShadow=new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:false});
 // real tower interiors behind the clear glass: concrete PBR fit-out + self-lit luminaires
 MAT.interior=new THREE.MeshStandardMaterial({map:TEX.concreteC,normalMap:PB.concN,normalScale:new THREE.Vector2(.32,.32),roughnessMap:PB.concR,roughness:1,metalness:.02,vertexColors:true,envMapIntensity:.34});
 MAT.interiorGlow=new THREE.MeshBasicMaterial({vertexColors:true,toneMapped:true});
 MAT.office=new THREE.MeshStandardMaterial({map:TEX.office,normalMap:PB.officeN,normalScale:new THREE.Vector2(.65,.65),roughnessMap:PB.officeR,vertexColors:true,roughness:1,metalness:.08,envMapIntensity:.52,emissive:0xffffff,emissiveMap:TEX.officeE,emissiveIntensity:0});
 MAT.resid=new THREE.MeshStandardMaterial({map:TEX.resid,normalMap:PB.residN,normalScale:new THREE.Vector2(.65,.65),roughnessMap:PB.residR,vertexColors:true,roughness:1,metalness:.03,envMapIntensity:.40,emissive:0xffffff,emissiveMap:TEX.residE,emissiveIntensity:0});
 MAT.indus=new THREE.MeshStandardMaterial({map:TEX.indus,normalMap:PB.indusN,normalScale:new THREE.Vector2(.7,.7),roughnessMap:PB.indusR,vertexColors:true,roughness:1,metalness:.26,envMapIntensity:.50,emissive:0xffffff,emissiveMap:TEX.indusE,emissiveIntensity:0});
 MAT.runway=new THREE.MeshStandardMaterial({map:TEX.runway,normalMap:PB.roadN,normalScale:new THREE.Vector2(.4,.4),roughnessMap:PB.roadR,vertexColors:true,roughness:1,metalness:0,envMapIntensity:.34});
 MAT.container=new THREE.MeshStandardMaterial({map:TEX.container,normalMap:PB.metalN,normalScale:new THREE.Vector2(.6,.6),roughnessMap:PB.solidR,vertexColors:true,roughness:1,metalness:.24,envMapIntensity:.46});
 MAT.shingle=new THREE.MeshStandardMaterial({map:TEX.shingle,normalMap:PB.roofN,normalScale:new THREE.Vector2(.7,.7),roughnessMap:PB.roofR,roughness:1,metalness:0,vertexColors:true,envMapIntensity:.26});
 MAT.roof=new THREE.MeshStandardMaterial({map:TEX.roofC,normalMap:PB.roofN,normalScale:new THREE.Vector2(.7,.7),roughnessMap:PB.roofR,roughness:1,metalness:0,vertexColors:true,envMapIntensity:.30});
 MAT.concrete=new THREE.MeshStandardMaterial({map:TEX.concreteC,normalMap:PB.concN,normalScale:new THREE.Vector2(.7,.7),roughnessMap:PB.concR,roughness:1,metalness:0,vertexColors:true,envMapIntensity:.36});
 MAT.metal=new THREE.MeshStandardMaterial({normalMap:PB.metalN,normalScale:new THREE.Vector2(.5,.5),roughnessMap:PB.metalR,roughness:1,metalness:.82,vertexColors:true,envMapIntensity:1.30});
 MAT.foliage=new THREE.MeshStandardMaterial({normalMap:PB.folN,normalScale:new THREE.Vector2(.6,.6),roughnessMap:PB.folR,roughness:1,metalness:0,vertexColors:true,side:THREE.DoubleSide,envMapIntensity:.28});
 MAT.glow=new THREE.MeshBasicMaterial({vertexColors:true,toneMapped:true});
 MAT.wood=new THREE.MeshStandardMaterial({map:TEX.woodC,normalMap:PB.woodN,normalScale:new THREE.Vector2(.6,.6),roughnessMap:PB.woodR,roughness:1,metalness:0,vertexColors:true,envMapIntensity:.30});
 MAT.solid=new THREE.MeshStandardMaterial({normalMap:PB.solidN,normalScale:new THREE.Vector2(.45,.45),roughnessMap:PB.solidR,roughness:1,metalness:.06,vertexColors:true,envMapIntensity:.42});
 MAT.storefront=new THREE.MeshPhysicalMaterial({map:TEX.storefront,roughnessMap:TEX.storefrontR,roughness:1,metalness:.28,clearcoat:.7,clearcoatRoughness:.06,envMapIntensity:1.75,emissive:0xffffff,emissiveMap:TEX.storefront,emissiveIntensity:.32,vertexColors:true});
 MAT.signs=new THREE.MeshStandardMaterial({map:TEX.signAtlas,roughness:.5,metalness:.08,envMapIntensity:.5,emissive:0xffffff,emissiveMap:TEX.signAtlas,emissiveIntensity:.3,vertexColors:true,side:THREE.DoubleSide});
 MAT.signsV=new THREE.MeshStandardMaterial({map:TEX.signVertAtlas,roughness:.45,metalness:.1,envMapIntensity:.55,emissive:0xffffff,emissiveMap:TEX.signVertAtlas,emissiveIntensity:.45,vertexColors:true,side:THREE.DoubleSide});
 MAT.billboards=new THREE.MeshStandardMaterial({map:TEX.billboardAtlas,roughness:.55,metalness:.04,envMapIntensity:.42,emissive:0xffffff,emissiveMap:TEX.billboardAtlas,emissiveIntensity:.16,vertexColors:true});
 MAT.murals=new THREE.MeshStandardMaterial({map:TEX.muralAtlas,roughness:.86,metalness:0,envMapIntensity:.24,vertexColors:true});
 MAT.marking=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.78,metalness:0,envMapIntensity:.26,polygonOffset:true,polygonOffsetFactor:-3});
 // hero-house glazing: real reflective panes, warm night-lit window planes & pool water
 MAT.windowGlass=new THREE.MeshPhysicalMaterial({vertexColors:true,roughness:.06,metalness:.32,clearcoat:1,clearcoatRoughness:.03,envMapIntensity:2.05});
 MAT.windowGlow=new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,opacity:0,depthWrite:false,visible:false});
 MAT.pool=new THREE.MeshPhysicalMaterial({vertexColors:true,roughness:.1,metalness:.05,clearcoat:1,clearcoatRoughness:.05,transparent:true,opacity:.9,envMapIntensity:1.05,emissive:0x1b7fa0,emissiveIntensity:0});
 // warm pools of light cast on the tarmac beneath street lamps at night
 TEX.lampPool=canvasTex(96,96,(g,w,h)=>{
  const gr=g.createRadialGradient(w/2,h/2,1,w/2,h/2,w/2);
  gr.addColorStop(0,'rgba(255,245,216,1)');gr.addColorStop(.28,'rgba(255,226,170,.6)');
  gr.addColorStop(.62,'rgba(255,208,140,.2)');gr.addColorStop(1,'rgba(255,196,118,0)');
  g.fillStyle=gr;g.fillRect(0,0,w,h);
 });
 MAT.lightPool=new THREE.MeshBasicMaterial({map:TEX.lampPool,transparent:true,opacity:0,depthWrite:false,blending:THREE.AdditiveBlending,vertexColors:true,visible:false,polygonOffset:true,polygonOffsetFactor:-3,toneMapped:false});
 // original turf texture for the hero-home lawns (tiled in world space)
 TEX.lawn=canvasTex(256,256,(g,w,h)=>{
  g.fillStyle='#4d7a3a';g.fillRect(0,0,w,h);
  const r=seeded(9917);
  for(let i=0;i<3600;i++){
   const x=r()*w,y=r()*h,sh=r(),l=.8+r()*1.8;
   g.fillStyle=sh<.34?'rgba(34,72,28,.5)':sh<.68?'rgba(112,150,68,.48)':'rgba(70,108,46,.42)';
   g.fillRect(x,y,l,l*2.4);
  }
 });
 MAT.lawn=new THREE.MeshStandardMaterial({map:TEX.lawn,normalMap:PB.folN,normalScale:new THREE.Vector2(.35,.35),roughnessMap:PB.folR,roughness:1,metalness:0,vertexColors:true,envMapIntensity:.24});

 // ---------- geometry bucket plumbing ----------
 const buckets=new Map();
 function tintGeo(geo,hex){
  const c=new THREE.Color(hex);const n=geo.attributes.position.count;
  const arr=new Float32Array(n*3);
  for(let i=0;i<n;i++){arr[i*3]=c.r;arr[i*3+1]=c.g;arr[i*3+2]=c.b;}
  geo.setAttribute('color',new THREE.BufferAttribute(arr,3));
  if(!geo.attributes.uv)geo.setAttribute('uv',new THREE.BufferAttribute(new Float32Array(n*2),2));
  if(!geo.attributes.normal)geo.computeVertexNormals();
  for(const k of Object.keys(geo.attributes)){if(!['position','normal','uv','color'].includes(k))geo.deleteAttribute(k);}
  return geo;
 }
 // Tiled PBR buckets get world-space box-projected UVs (in metres) so their
 // normal / roughness / albedo maps keep a consistent texel density on every
 // box, cylinder and sphere instead of stretching one tile across each face.
 const WORLD_UV_TILE={roof:3.2,concrete:2.9,interior:3.2,metal:2.1,wood:2.2,solid:2.4,foliage:1.7,lawn:2.7};
 function worldUV(geo,tile){
  const pos=geo.attributes.position,nrm=geo.attributes.normal,uv=geo.attributes.uv;
  for(let i=0;i<pos.count;i++){
   const nx=Math.abs(nrm.getX(i)),ny=Math.abs(nrm.getY(i)),nz=Math.abs(nrm.getZ(i));
   let u,v;
   if(ny>=nx&&ny>=nz){u=pos.getX(i)/tile;v=pos.getZ(i)/tile;}
   else if(nx>=nz){u=pos.getZ(i)/tile;v=pos.getY(i)/tile;}
   else{u=pos.getX(i)/tile;v=pos.getY(i)/tile;}
   uv.setXY(i,u,v);
  }
  uv.needsUpdate=true;
 }
 function put(bucket,geo,hex=0xffffff){
  if(geo.index)geo=geo.toNonIndexed();
  tintGeo(geo,hex);
  const tile=WORLD_UV_TILE[bucket];
  if(tile)worldUV(geo,tile);
  if(!buckets.has(bucket))buckets.set(bucket,[]);
  buckets.get(bucket).push(geo);
  return geo;
 }
 // Atlas helpers: clip a plane's UVs to one atlas cell (col,row counted from the
 // top-left of the canvas) or to a run of storefront bays.
 function atlasGeo(w,h,cols,rows,col,row){
  const g=new THREE.PlaneGeometry(w,h);const uv=g.attributes.uv;
  for(let i=0;i<uv.count;i++){const u=uv.getX(i),v=uv.getY(i);uv.setXY(i,(col+u)/cols,(rows-row-1+v)/rows);}
  return g;
 }
 function stripGeo(w,h,bayStart,bays){
  const g=new THREE.PlaneGeometry(w,h);const uv=g.attributes.uv;
  for(let i=0;i<uv.count;i++){uv.setXY(i,(bayStart+uv.getX(i)*bays)/4,uv.getY(i));}
  return g;
 }
 function box(bucket,w,h,d,x,y,z,hex=0xffffff,ry=0,rx=0,rz=0){
  const g=new THREE.BoxGeometry(w,h,d);
  if(rx)g.rotateX(rx);if(rz)g.rotateZ(rz);if(ry)g.rotateY(ry);
  g.translate(x,y,z);return put(bucket,g,hex);
 }
 function cyl(bucket,rt,rb,h,seg,x,y,z,hex=0xffffff,rx=0,rz=0,open=false){
  // desktop meshes get a higher radial tessellation so poles, hydrants and props read round up close
  if(!lowSpec)seg=Math.max(seg,Math.round(seg*1.7));
  const g=new THREE.CylinderGeometry(rt,rb,h,seg,1,open);
  if(rx)g.rotateX(rx);if(rz)g.rotateZ(rz);
  g.translate(x,y,z);return put(bucket,g,hex);
 }
 function sph(bucket,r,wSeg,hSeg,x,y,z,hex=0xffffff,sx=1,sy=1,sz=1){
  if(!lowSpec){wSeg=Math.round(wSeg*1.7);hSeg=Math.round(hSeg*1.6);}
  const g=new THREE.SphereGeometry(r,wSeg,hSeg);
  if(sx!==1||sy!==1||sz!==1)g.scale(sx,sy,sz);
  g.translate(x,y,z);return put(bucket,g,hex);
 }
 function flushBuckets(){
  for(const [name,geos] of buckets){
   if(!geos.length)continue;
   const merged=mergeGeometries(geos,false);
   if(!merged){console.warn('LA merge failed for bucket',name);continue;}
   merged.computeBoundingSphere();
   const mat=MAT[name]||MAT.concrete;
   const mesh=new THREE.Mesh(merged,mat);
   mesh.name='la-'+name;
   mesh.receiveShadow=true;
   mesh.castShadow=!(name==='glow'||name==='windowGlow'||name==='windowGlass'||name==='pool'||name==='lightPool'||name==='lawn'||name==='freeway'||name==='highway'||name==='arterial'||name==='street'||name==='dirt'||name==='sidewalk'||name==='storefront'||name==='signs'||name==='signsV'||name==='billboards'||name==='murals'||name==='glassClear'||name==='interior'||name==='interiorGlow');
   if(name==='glow'||name==='windowGlow'||name==='lightPool'||name==='glassClear'||name==='interiorGlow'){mesh.castShadow=false;mesh.receiveShadow=false;}
   if(name==='interior')mesh.receiveShadow=true;
   if(name==='glassShadow'){mesh.castShadow=true;mesh.receiveShadow=false;}
   if(name==='glassClear')mesh.renderOrder=1;
   if(name==='windowGlow')mesh.renderOrder=2;
   if(name==='lightPool')mesh.renderOrder=3;
   mesh.frustumCulled=false;
   staticRoot.add(mesh);
  }
  buckets.clear();
 }

// =====================================================================================
 // 3. PARKS, ZONE MASKS, TERRAIN MESH & RIVER WATER
 // =====================================================================================
 const PARKS=[
  {x:-30,z:-418,rx:120,rz:78},        // Griffith Park
  {x:232,z:-214,rx:84,rz:64},         // Elysian Park / Dodger Stadium
  {x:-130,z:-382,rx:46,rz:62},        // Runyon Canyon
  {x:-188,z:74,rx:32,rz:15},          // Hancock Park / LACMA
  {x:108,z:184,rx:32,rz:26},          // Exposition Park / USC lawn
  {x:-332,z:-138,rx:56,rz:36},        // UCLA campus
  {x:-423,z:112,rx:5.2,rz:9},         // Palisades Park north lawn (Santa Monica bluff strip)
  {x:-423,z:144,rx:5.2,rz:6.5},       // Palisades Park south lawn
  {x:70,z:368,rx:32,rz:25},           // Watts Towers park
  {x:-468,z:520,rx:34,rz:26},         // Point Vicente Park
  {x:-250,z:172,rx:46,rz:35},         // Baldwin Hills
  {x:-352,z:-482,rx:66,rz:40},        // Santa Monica Mtns parkland
  {x:130,z:-58,rx:34,rz:22},          // Elysian/chavez green? downtown edge pocket
  {x:-372,z:-236,rx:46,rz:36},        // Getty gardens
  {x:44,z:-57,rx:21,rz:15},           // Grand Park (Civic Center)
  {x:150,z:538,rx:44,rz:16},          // Shoreline Park, Long Beach
 ];
 function parkAmount(x,z){
  let m=0;
  for(let i=0;i<PARKS.length;i++){
   const p=PARKS[i];
   const ex=(x-p.x)/p.rx,ez=(z-p.z)/p.rz;
   const d=Math.sqrt(ex*ex+ez*ez);
   m=Math.max(m,1-smoothstep(.82,1.06,d));
  }
  return m;
 }
 function inAirport(x,z){return x>-416&&x<-308&&z>300&&z<378;}
 function inPort(x,z){
  if(x>-420&&x<-60&&z>500&&z<562)return true;         // San Pedro waterfront
  if(onTerminalIsland(x,z)>.4)return true;
  if(x>-80&&x<70&&z>545)return true;                  // harbor mouth / east basin
  return false;
 }
 function stadiumMask(x,z){return rectMask(x,z,-38,266,38,26,4);}
 function dodgerMask(x,z){return rectMask(x,z,215,-198,46,38,6);}
 function downtownMask(x,z){return rectMask(x,z,86,2,76,86,8)*(x>12?1:0);}
 // named zones used by building generator, ground shading, minimap, zone toasts, audio
 const ZONES=[
  {id:'michael',label:'بيت مايكل · فيلا بيفرلي هيلز',x:HERO_HOUSES.michael.x,z:HERO_HOUSES.michael.z,rx:25,rz:25,ms:2600},
  {id:'franklin',label:'بيت فرانكلين · جنوب لوس أنجلوس',x:HERO_HOUSES.franklin.x,z:HERO_HOUSES.franklin.z,rx:23,rz:23,ms:2600},
  {id:'trevor',label:'بيت تريفور · ضفاف بحيرة الملح',x:HERO_HOUSES.trevor.x,z:HERO_HOUSES.trevor.z,rx:24,rz:24,ms:2600},
  {id:'desert',label:'وادي الصحراء · بلدة الغروب',x:-30,z:-770,rx:150,rz:120,ms:2600},
  {id:'saltlake',label:'بحيرة الملح',x:-320,z:-820,rx:160,rz:96,ms:2400},
  {id:'airbase',label:'القاعدة الجوية الصحراوية',x:225,z:-824,rx:112,rz:64,ms:2400},
  {id:'eaglepeak',label:'جبل النسر · المطل الصحراوي',x:565,z:-890,rx:170,rz:125,ms:2400},
  {id:'downtown',label:'وسط مدينة لوس أنجلوس · DTLA',x:86,z:2,rx:82,rz:96,ms:2800},
  {id:'lax',label:'مطار لوس أنجلوس الدولي · LAX',x:-362,z:338,rx:58,rz:42,ms:2600},
  {id:'sm',label:'سانتا مونيكا · الكورنيش والرصيف',x:-425,z:72,rx:46,rz:66,ms:2400},
  {id:'venice',label:'فينيس · الشاطئ والقنوات',x:-424,z:190,rx:40,rz:44,ms:2400},
  {id:'hollywood',label:'هوليوود · ممشى النجوم',x:-55,z:-305,rx:128,rz:34,ms:2400},
  {id:'griffith',label:'حديقة غريفيث · مرصد النجوم',x:-30,z:-404,rx:74,rz:44,ms:2400},
  {id:'getty',label:'مركز غيتي · قمة برنتوود',x:-398,z:-238,rx:42,rz:34,ms:2400},
  {id:'beverly',label:'بيفرلي هيلز',x:-262,z:-92,rx:64,rz:60,ms:2400},
  {id:'weho',label:'ويست هوليوود · ميرابل مايل',x:-180,z:40,rx:70,rz:48,ms:2400},
  {id:'sofi',label:'استاد سوفاي · إنغليوود',x:-38,z:266,rx:42,rz:32,ms:2400},
  {id:'dodger',label:'استاد دودجر · إليزيان بارك',x:215,z:-198,rx:50,rz:42,ms:2400},
  {id:'port',label:'ميناء لوس أنجلوس · سان بيدرو',x:-270,z:590,rx:110,rz:48,ms:2400},
  {id:'longbeach',label:'لونغ بيتش · الواجهة البحرية',x:150,z:556,rx:120,rz:48,ms:2400},
  {id:'pv',label:'بالوس فيرديس · تلال المحيط',x:-500,z:520,rx:84,rz:84,ms:2400},
  {id:'malibu',label:'ماليبو · الطريق الساحلي',x:-520,z:-390,rx:60,rz:205,ms:2400},
  {id:'westwood',label:'ويستوود · UCLA',x:-332,z:-138,rx:68,rz:46,ms:2200},
  {id:'culver',label:'كلفر سيتي',x:-170,z:140,rx:60,rz:44,ms:2200},
  {id:'southla',label:'جنوب لوس أنجلوس',x:60,z:358,rx:120,rz:88,ms:2200},
  {id:'eastla',label:'إيست لوس أنجلوس',x:372,z:96,rx:78,rz:140,ms:2200},
  {id:'inglewood',label:'إنغليوود',x:-150,z:335,rx:66,rz:44,ms:2200},
 ];

 // ---------- terrain mesh with vertex colours (built after the road network so it can be graded) ----------
 function buildLosAngelesTerrain(){
  const geo=new THREE.PlaneGeometry(LA_TERRAIN_W,LA_TERRAIN_D,LA_TERRAIN_SEGX,LA_TERRAIN_SEGZ);
  geo.rotateX(-Math.PI/2);
  const pos=geo.attributes.position,uv=geo.attributes.uv;
  const colors=new Float32Array(pos.count*3);
  const c=new THREE.Color(),c2=new THREE.Color();
  const urban=[0.66,0.62,0.55],parkC=[0.36,0.5,0.27],sandC=[0.84,0.76,0.58],hillC=[0.62,0.56,0.38],hillG=[0.4,0.48,0.3],waterC=[0.16,0.28,0.32],concC=[0.64,0.63,0.6];
  for(let i=0;i<pos.count;i++){
   const x=pos.getX(i)+LA_TERRAIN_CX,z=pos.getZ(i)+LA_TERRAIN_CZ;
   const y=groundHeight(x,z),rawY=rawGroundHeight(x,z);
   pos.setXYZ(i,x,y,z);
   uv.setXY(i,x/17,z/17);
   const land=landMask(x,z),ri=riverInfo(x,z),n1=hash2(x*.07,z*.07),n2=hash2(x*.021+5,z*.021-3);
   let r,g,b;
   // Biome / beach colours follow the natural pre-grade surface; vertex heights carry the road bench.
   if(rawY<seaLevel+.25||land<.4){
    const t=clamp((rawY+8)/9,0,1);
    r=waterC[0]+(0.42-waterC[0])*t;g=waterC[1]+(0.5-waterC[1])*t;b=waterC[2]+(0.46-waterC[2])*t;
   }else{
    const beach=beachAmount(x,z,rawY);
    const hill=hillsMain(x,z)+hillsPV(x,z);
    const park=parkAmount(x,z);
    // base urban / dry plain
    const uv1=urban[0]+(n1-.5)*.08,uv2=urban[1]+(n1-.5)*.08,uv3=urban[2]+(n2-.5)*.06;
    r=uv1;g=uv2;b=uv3;
    if(park>0.02){
     const pm=clamp(park*(0.8+n2*.4),0,1);
     r+= (parkC[0]+(n1-.5)*.06-r)*pm;g+=(parkC[1]+(n2-.5)*.07-g)*pm;b+=(parkC[2]+(n1-.5)*.05-b)*pm;
    }
    if(hill>1.6){
     const hm=clamp((hill-1.6)/8,0,1);
     const dry=(n1*.55+n2*.45);
     let hr=hillC[0]+(hillG[0]-hillC[0])*clamp(dry*1.25-.15,0,1);
     let hg=hillC[1]+(hillG[1]-hillC[1])*clamp(dry*1.25-.15,0,1);
     let hb=hillC[2]+(hillG[2]-hillC[2])*clamp(dry*1.25-.15,0,1);
     // Palos Verdes stays greener
     const pv=clamp(hillsPV(x,z)/14,0,1);
     hr+=(0.36-hr)*pv*.5;hg+=(0.48-hg)*pv*.5;hb+=(0.3-hb)*pv*.5;
     if(rawY>BASE+42){const rock=clamp((rawY-BASE-42)/45,0,1)*.35;hr+= (0.55-hr)*rock;hg+=(0.52-hg)*rock;hb+=(0.46-hb)*rock;}
     r+=(hr-r)*hm;g+=(hg-g)*hm;b+=(hb-b)*hm;
    }
    if(inAirport(x,z)||inPort(x,z)){
     const pm2=(inPort(x,z)&&!(onTerminalIsland(x,z)>.5&&x>-250&&z<575))?.75:.9;
     r+=(concC[0]-r)*pm2;g+=(concC[1]-g)*pm2;b+=(concC[2]-b)*pm2;
    }
    if(ri.d<ri.half+ri.bank+2.5&&rawY>seaLevel-.2){
     const cm=1-smoothstep(ri.half+ri.bank-2,ri.half+ri.bank+2.5,ri.d);
     r+=(concC[0]*.94-r)*cm;g+=(concC[1]*.94-g)*cm;b+=(concC[2]*.94-b)*cm;
    }
    // sandy shore: warm dry berm, darker wet band at the surf line and faint wind ripples
    const bm=clamp(beach*(0.75+n1*.35),0,1);
    if(bm>0){
     r+=(sandC[0]+(n1-.5)*.06-r)*bm;g+=(sandC[1]+(n1-.5)*.05-g)*bm;b+=(sandC[2]+(n2-.5)*.05-b)*bm;
     const wet=1-smoothstep(seaLevel+.12,seaLevel+1.05,rawY);
     const wf=1-.20*wet*bm;
     r*=wf;g*=wf*1.015;b*=wf*1.04;
     const ripple=.5+.5*Math.sin(x*.42+z*.23+n1*4.2);
     const rip=(ripple-.5)*.06*bm;
     r+=rip;g+=rip*.9;b+=rip*.72;
    }
    // gentle overall variation
    const shade=.93+n2*.14;
    r*=shade*1.14;g*=shade*1.12;b*=shade*1.1;
    // northern desert valley palette: ochre sand, pale salt flats, rocky peak & dry scrub
    const dm=desertAmount(x,z);
    if(dm>0){
     const n3=hash2(x*.13+2,z*.17-4);
     let dr=.78+(n1-.5)*.11,dg=.65+(n2-.5)*.09,db=.46+(n3-.5)*.08;
     const ld=lakeDist(x,z);
     const salt=clamp((1.24-ld)/.36,0,1)*(1-smoothstep(BASE+2.0,BASE+6.8,rawY));
     dr+=(.90-dr)*salt*.75;dg+=(.85-dg)*salt*.75;db+=(.76-db)*salt*.75;
     const pk=clamp((rawY-(BASE+20))/32,0,1);
     dr+=(.50-dr)*pk*.8;dg+=(.45-dg)*pk*.8;db+=(.40-db)*pk*.8;
     const scrub=clamp((n2-.54)*2.4,0,1)*(1-pk)*.6;
     dr+=(.46-dr)*scrub;dg+=(.49-dg)*scrub;db+=(.32-db)*scrub;
     r+=(dr-r)*dm;g+=(dg-g)*dm;b+=(db-b)*dm;
    }
   }
   colors[i*3]=clamp(r,0,1);colors[i*3+1]=clamp(g,0,1);colors[i*3+2]=clamp(b,0,1);
  }
  // exposed rock strata on steep faces, derived from the finished height grid (no extra height samples)
  {
   const cols=LA_TERRAIN_SEGX+1,rows=LA_TERRAIN_SEGZ+1,dx=LA_TERRAIN_W/LA_TERRAIN_SEGX,dz=LA_TERRAIN_D/LA_TERRAIN_SEGZ;
   for(let i=0;i<pos.count;i++){
    const y=pos.getY(i);
    if(y<seaLevel+.35)continue;
    const ix=i%cols,iz=(i/cols)|0;
    const hl=pos.getY(ix>0?i-1:i),hr=pos.getY(ix<cols-1?i+1:i);
    const hu=pos.getY(iz>0?i-cols:i),hd=pos.getY(iz<rows-1?i+cols:i);
    const slope=Math.hypot((hr-hl)/((ix>0&&ix<cols-1)?2*dx:dx),(hd-hu)/((iz>0&&iz<rows-1)?2*dz:dz));
    const cliff=smoothstep(.30,.82,slope);
    if(cliff<.01)continue;
    const x=pos.getX(i),z=pos.getZ(i);
    const n=hash2(x*.093+1.3,z*.087-2.1),n2=hash2(x*.29-4,z*.31+2);
    const strata=.5+.5*Math.sin(y*1.15+slope*2.6+n*3.1);
    const crev=clamp(n2*1.25-.12,0,1);
    const rr=.40+.17*strata+.11*n,gg=.375+.15*strata+.10*n,bb=.335+.12*strata+.085*n;
    const k=cliff*(.52+.32*n)*(1-.18*crev);
    colors[i*3]+=(rr-colors[i*3])*k;
    colors[i*3+1]+=(gg-colors[i*3+1])*k;
    colors[i*3+2]+=(bb-colors[i*3+2])*k;
    const face=clamp(.5+(hr-hl)/(dx*3.2),0,1),sh=.92+face*.16;
    colors[i*3]*=sh;colors[i*3+1]*=sh;colors[i*3+2]*=sh;
   }
  }
  geo.setAttribute('color',new THREE.BufferAttribute(colors,3));
  pos.needsUpdate=true;geo.computeVertexNormals();
  const mesh=new THREE.Mesh(geo,MAT.terrain);
  mesh.name='la-terrain';mesh.receiveShadow=true;mesh.frustumCulled=false;
  root.add(mesh);
 }

 // ---------- LA River water ribbon (cheap animated material) ----------
 const riverNormal=makeWaterNormalTexture();
 riverNormal.wrapS=riverNormal.wrapT=THREE.RepeatWrapping;riverNormal.repeat.set(1.4,1.4);riverNormal.needsUpdate=true;
 const riverMat=new THREE.MeshPhysicalMaterial({color:0x2c6e82,roughness:.14,metalness:.06,normalMap:riverNormal,normalScale:new THREE.Vector2(.65,.65),clearcoat:.55,clearcoatRoughness:.08,transparent:true,opacity:.92,envMapIntensity:1.3});
 {
  const pos=[],uv=[],idx=[];let acc=0;
  for(let i=0;i<riverPts.length;i++){
   const p=riverPts[i],p0=riverPts[Math.max(0,i-1)],p1=riverPts[Math.min(riverPts.length-1,i+1)];
   let tx=p1[0]-p0[0],tz=p1[1]-p0[1];const tl=Math.hypot(tx,tz)||1;tx/=tl;tz/=tl;
   const nx=-tz,nz=tx;
   if(i>0)acc+=Math.hypot(p[0]-riverPts[i-1][0],p[1]-riverPts[i-1][1]);
   const b=baseTerrain(p[0],p[1]);
   const bed=RIVER_BED+Math.max(0,b-BASE)*.25;
   const wy=bed+1.28;
   const hw=9.2;
   pos.push(p[0]+nx*hw,wy,p[1]+nz*hw,p[0]-nx*hw,wy,p[1]-nz*hw);
   uv.push(0,acc/9,1,acc/9);
   if(i<riverPts.length-1){const n=i*2;idx.push(n,n+2,n+1,n+1,n+2,n+3);}
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(idx);g.computeVertexNormals();
  const m=new THREE.Mesh(g,riverMat);m.name='la-river';m.renderOrder=1;m.frustumCulled=false;
  root.add(m);
 }

// =====================================================================================
 // 4. ROAD NETWORK — freeways, boulevards, pier, trails, bridges & spatial index
 // =====================================================================================
 TEX.road_pier=canvasTex(128,256,(g,w,h)=>{
  noisyBase(g,w,h,'#9b7d5a',300,18);
  for(let y=0;y<h;y+=32){
   g.fillStyle='rgba(52,36,22,.42)';g.fillRect(0,y,w,2.5);
   for(let x=0;x<w;x+=64){const off=(y/32%2)*32;g.fillRect((x+off)%w,y,2,32);}
  }
  g.fillStyle='rgba(40,28,18,.34)';g.fillRect(24,0,16,h);g.fillRect(88,0,16,h);
  g.fillStyle='rgba(244,236,220,.72)';g.fillRect(6,0,2.5,h);g.fillRect(w-9,0,2.5,h);
 });
 MAT.pier=new THREE.MeshStandardMaterial({map:TEX.road_pier,normalMap:PB.pierN,normalScale:new THREE.Vector2(.7,.7),roughnessMap:PB.pierR,vertexColors:true,roughness:1,metalness:0,envMapIntensity:.3,polygonOffset:true,polygonOffsetFactor:-1});

 const ROAD_DEFS=[
  // ---- freeways ----
  {id:'i405',name:'I-405',label:'الطريق السريع 405 · سان دييغو',cls:'freeway',width:17.5,pts:[[-262,-610],[-252,-540],[-238,-480],[-222,-420],[-202,-355],[-180,-290],[-158,-225],[-142,-160],[-150,-95],[-162,-32],[-178,35],[-196,105],[-212,175],[-214,245],[-198,310],[-172,368],[-140,418],[-108,466],[-84,508],[-66,536],[-56,554]]},
  {id:'i10',name:'I-10',label:'الطريق السريع 10 · سانتا مونيكا',cls:'freeway',width:18,pts:[[-452,102],[-400,106],[-340,110],[-280,113],[-220,115],[-160,117],[-95,119],[-30,118],[30,112],[90,108],[150,100],[215,88],[261,78],[330,70],[400,62],[480,55],[560,48],[660,42]]},
  {id:'us101',name:'US-101',label:'طريق هوليوود السريع 101',cls:'freeway',width:17,pts:[[74,-72],[46,-115],[18,-158],[-8,-202],[-32,-248],[-54,-295],[-76,-338],[-94,-382],[-112,-425],[-120,-460],[-132,-508],[-146,-565],[-156,-620]]},
  {id:'i110',name:'I-110',label:'الطريق السريع 110 · هاربر',cls:'freeway',width:17,pts:[[54,-360],[50,-320],[44,-272],[36,-222],[28,-175],[20,-130],[12,-88],[6,-45],[2,15],[8,80],[18,145],[28,210],[36,270],[26,330],[4,390],[-26,448],[-62,500],[-100,532],[-145,546],[-195,552],[-236,556],[-262,567],[-282,580],[-292,594],[-297,607]]},
  {id:'i105',name:'I-105',label:'الطريق السريع 105 · غلين أندرسون',cls:'freeway',width:16.5,pts:[[-404,262],[-350,254],[-290,248],[-230,243],[-165,240],[-95,238],[-25,236],[45,235],[115,233],[185,231],[250,229],[304,226]]},
  {id:'i710',name:'I-710',label:'الطريق السريع 710 · لونغ بيتش',cls:'freeway',width:17,pts:[[342,-640],[334,-570],[328,-500],[324,-430],[320,-360],[318,-295],[318,-230],[320,-165],[324,-100],[326,-35],[326,30],[324,95],[316,160],[302,225],[286,292],[264,355],[238,415],[210,470],[182,520],[156,565],[136,600],[122,632],[114,660]]},
  // ---- coastal highway ----
  {id:'pch',name:'SR-1',label:'طريق المحيط الهادئ · SR-1',cls:'highway',width:13,pts:[[-552,-600],[-532,-545],[-512,-480],[-498,-420],[-488,-360],[-482,-300],[-475,-240],[-468,-180],[-460,-110],[-452,-45],[-446,15],[-443,75],[-444,135],[-448,195],[-452,255],[-454,310],[-452,365],[-450,420],[-444,470],[-425,512],[-392,536],[-345,550],[-290,555],[-230,555],[-170,554],[-110,554],[-55,556],[-5,562],[50,566],[110,568],[170,572],[230,580],[290,592],[350,606],[420,622],[455,630]]},
  // ---- E-W boulevards ----
  {id:'sunset',name:'Sunset Blvd',label:'شارع الغروب · Sunset',cls:'arterial',width:11,pts:[[150,-55],[95,-90],[35,-122],[-20,-145],[-70,-185],[-98,-235],[-114,-292],[-125,-332],[-180,-340],[-245,-312],[-310,-270],[-372,-228],[-420,-175],[-446,-115],[-455,-60],[-448,-25]]},
  {id:'hollywood',name:'Hollywood Blvd',label:'شارع هوليوود',cls:'arterial',width:11,pts:[[-175,-303],[-120,-303],[-65,-303],[-10,-300],[30,-288],[52,-262],[58,-232]]},
  {id:'santamonica',name:'Santa Monica Blvd',label:'شارع سانتا مونيكا',cls:'arterial',width:12,pts:[[-446,48],[-400,50],[-340,52],[-280,54],[-220,55],[-160,56],[-100,57],[-40,57],[25,56],[80,52],[115,48]]},
  {id:'wilshire',name:'Wilshire Blvd',label:'شارع ويلشير',cls:'arterial',width:12,pts:[[-447,92],[-395,93],[-330,95],[-265,97],[-200,98],[-140,99],[-80,99],[-25,92],[25,78],[58,58]]},
  {id:'venice',name:'Venice Blvd',label:'شارع فينيس',cls:'arterial',width:12,pts:[[-444,162],[-400,162],[-340,162],[-280,161],[-220,160],[-160,160],[-100,160],[-40,161],[20,162],[100,162],[180,160],[270,158],[360,155],[460,152],[560,150],[670,148]]},
  {id:'olympic',name:'Olympic Blvd',label:'شارع أولمبيك',cls:'arterial',width:11,pts:[[-438,188],[-380,187],[-310,186],[-240,186],[-170,186],[-100,185],[-30,186],[45,186],[110,184],[190,181],[270,179],[350,177],[440,175],[540,173],[650,170]]},
  {id:'century',name:'Century Blvd',label:'شارع سنشري',cls:'arterial',width:11,pts:[[-452,296],[-390,296],[-320,296],[-245,296],[-170,296],[-95,297],[-15,298],[70,298],[150,297],[230,295],[300,293],[380,290],[470,285],[570,282],[660,280]]},
  {id:'imperial',name:'Imperial Hwy',label:'طريق إمبريال',cls:'arterial',width:11,pts:[[-446,404],[-400,404],[-340,404],[-280,403],[-210,400],[-130,397],[-50,394],[30,392],[110,390],[190,388],[270,386],[340,382],[430,376],[530,370],[630,364],[690,360]]},
  // ---- N-S boulevards ----
  {id:'lincoln',name:'Lincoln Blvd',label:'شارع لينكولن',cls:'arterial',width:11,pts:[[-447,10],[-441,80],[-436,150],[-434,220],[-434,290],[-432,355],[-430,420],[-420,472],[-405,505],[-392,536]]},
  {id:'sepulveda',name:'Sepulveda Blvd',label:'شارع سيبولفيدا',cls:'arterial',width:12,pts:[[-242,-313],[-232,-260],[-224,-205],[-220,-145],[-218,-85],[-216,-25],[-216,35],[-232,100],[-246,165],[-252,230],[-248,295],[-232,355],[-208,410],[-178,460],[-150,500],[-122,530],[-100,552]]},
  {id:'lacienega',name:'La Cienega Blvd',label:'شارع لا سينيغا',cls:'arterial',width:11,pts:[[-232,-320],[-205,-265],[-175,-205],[-148,-145],[-124,-85],[-112,-25],[-114,40],[-124,105],[-136,170],[-148,230],[-152,241]]},
  {id:'western',name:'Western Ave',label:'شارع ويسترن',cls:'arterial',width:11,pts:[[-188,-295],[-160,-240],[-132,-180],[-108,-120],[-90,-60],[-78,0],[-70,60],[-68,125],[-74,190],[-86,255],[-94,320],[-92,385],[-80,445],[-62,495],[-48,530],[-52,552]]},
  {id:'figueroa',name:'Figueroa St',label:'شارع فيغيروا',cls:'arterial',width:11,pts:[[82,-82],[80,-30],[82,25],[84,80],[78,140],[68,200],[54,262],[38,322],[20,380],[-2,438],[-28,486],[-34,520],[-38,545],[-44,555]]},
  {id:'alameda',name:'Alameda St',label:'شارع ألاميدا',cls:'arterial',width:10,pts:[[128,-88],[122,-40],[118,10],[116,65],[118,120],[112,178],[98,235],[82,290],[62,342],[42,395],[24,446],[8,495],[-4,540],[-12,556]]},
  {id:'atlantic',name:'Atlantic Blvd',label:'شارع أتلانتيك',cls:'arterial',width:11,pts:[[358,-320],[354,-255],[352,-190],[352,-125],[354,-60],[356,5],[354,70],[348,135],[336,200],[322,262],[304,322],[288,380],[268,436],[242,490],[214,538],[190,572],[176,586]]},
  {id:'riverside',name:'Riverside Dr',label:'شارع ريفرسايد',cls:'arterial',width:10,pts:[[92,-92],[104,-140],[118,-190],[134,-240],[152,-292],[172,-344],[194,-396],[216,-446],[240,-496],[262,-546],[282,-594],[296,-628]]},
  {id:'mulholland',name:'Mulholland Dr',label:'طريق مالهولاند · قمة التلال',cls:'arterial',width:9.5,step:6.5,pts:[[-118,-462],[-155,-465],[-200,-462],[-255,-448],[-305,-432],[-355,-412],[-405,-382],[-438,-342],[-448,-290],[-456,-235],[-464,-180],[-464,-135]]},
  {id:'pvdrive',name:'Palos Verdes Dr',label:'طريق بالوس فيرديس',cls:'arterial',width:10,step:6.5,pts:[[-370,534],[-400,556],[-440,574],[-490,582],[-532,570],[-556,540],[-560,505],[-545,470],[-512,452],[-476,458],[-444,478],[-420,505],[-396,524]]},
  // ---- pier, airport loop, observatory road ----
  {id:'pier',name:'Santa Monica Pier',label:'رصيف سانتا مونيكا',cls:'pier',width:11,step:5,deckY:4.35,mat:'pier',pts:[[-447,55],[-464,55],[-482,54],[-500,52],[-518,50],[-532,49]]},
  {id:'worldway',name:'World Way',label:'طريق المطار',cls:'street',width:9,pts:[[-300,298],[-302,318],[-304,334],[-310,343],[-318,340],[-330,340],[-354,340],[-376,342],[-390,347],[-390,354],[-376,358],[-354,359],[-330,358],[-318,355],[-312,348]]},
  {id:'observatoryrd',name:'Observatory Rd',label:'طريق المرصد',cls:'street',width:8,step:6,pts:[[-45,-302],[-22,-325],[-8,-348],[-18,-372],[-34,-388],[-30,-400],[-36,-404]]},
  {id:'gettydr',name:'Getty Center Dr',label:'طريق مركز غيتي',cls:'street',width:8,step:6,pts:[[-236,-208],[-262,-212],[-288,-216],[-312,-220],[-336,-226],[-360,-230],[-380,-234],[-392,-238]]},
  // ---- dirt trails ----
  {id:'runyon',name:'Runyon Trail',label:'مسار رونيون الترابي',cls:'dirt',width:6.5,step:6,mat:'dirt',surface:'dirt',pts:[[-140,-303],[-146,-330],[-138,-356],[-122,-378],[-108,-398],[-98,-420],[-104,-442]]},
  {id:'malibutrail',name:'Malibu Trail',label:'مسار ماليبو الجبلي',cls:'dirt',width:6,step:6,mat:'dirt',surface:'dirt',pts:[[-470,-280],[-445,-295],[-420,-318],[-398,-342],[-382,-372],[-360,-398]]},
  // ---- northern desert valley: highway pass, lakeshore loop, air-base access, Eagle Peak trail ----
  {id:'deserthwy',name:'Desert Hwy',label:'طريق الصحراء السريع',cls:'highway',width:13,step:8,desertScenic:true,pts:DESERT_HWY},
  {id:'sonora',name:'Sonora Hwy',label:'طريق سونورا السريع',cls:'highway',width:12,step:8,desertScenic:true,pts:DESERT_LOOP},
  {id:'lakeshore',name:'Lakeshore Dr',label:'طريق ضفاف البحيرة',cls:'arterial',width:10,step:7,desertScenic:true,pts:[[-110,-820],[-150,-852],[-205,-884],[-270,-902],[-340,-906],[-405,-892],[-448,-858],[-462,-808],[-445,-756],[-400,-720],[-340,-704],[-270,-706],[-200,-722],[-150,-742],[-110,-748]]},
  {id:'baseaccess',name:'Base Access Rd',label:'طريق القاعدة الجوية',cls:'street',width:9,step:7,desertScenic:true,pts:[[50,-780],[300,-780]]},
  {id:'eagletrail',name:'Eagle Trail',label:'مسار جبل النسر',cls:'dirt',width:6.2,step:6,mat:'dirt',surface:'dirt',pts:[[10,-860],[70,-880],[130,-892],[195,-895],[255,-890],[315,-890],[370,-902],[420,-922],[470,-938],[520,-940],[558,-928],[575,-905],[565,-888]]},
 ];
 // desert town street grid (Sundown / بلدة الغروب)
 {
  const nsX=[-110,-70,-30,10,50],ewZ=[-860,-820,-780,-740,-700];
  nsX.forEach((x,i)=>ROAD_DEFS.push({id:'dt-ns-'+i,name:'Desert Town',label:'بلدة الغروب',cls:'street',width:8.2,step:7,desertTown:true,pts:[[x,-860],[x,-700]]}));
  ewZ.forEach((z,i)=>ROAD_DEFS.push({id:'dt-ew-'+i,name:'Desert Town',label:'بلدة الغروب',cls:'street',width:8.2,step:7,desertTown:true,pts:[[-110,z],[50,z]]}));
 }

 // ---- procedural neighbourhood street grids, clipped to flat dry land ----
 // Streets are generated as straight runs; each run is trimmed around parks, hills,
 // the airport, the port, the river and any arterial running near-parallel to it.
 const BASE_DEFS=ROAD_DEFS.slice();
 const AUTO_DEFS=[];
 {
  function nearBaseParallel(x,z,tx,tz){
   for(let d=0;d<BASE_DEFS.length;d++){
    const def=BASE_DEFS[d],pts=def.pts;
    for(let i=0;i<pts.length-1;i++){
     const ax=pts[i][0],az=pts[i][1],bx=pts[i+1][0],bz=pts[i+1][1];
     const dx=bx-ax,dz=bz-az,l2=dx*dx+dz*dz||1;
     let t=((x-ax)*dx+(z-az)*dz)/l2;t=t<0?0:t>1?1:t;
     const qx=ax+dx*t,qz=az+dz*t,ddx=x-qx,ddz=z-qz,d2=ddx*ddx+ddz*ddz;
     const lim=def.width/2+5.6;
     if(d2>lim*lim)continue;
     const il=1/Math.sqrt(l2);
     if(Math.abs(tx*dx*il+tz*dz*il)>.7)return true;
     if(d2<3.4*3.4)return true;
    }
   }
   return false;
  }
  function autoBlocked(x,z,tx,tz){
   if(x<BOUNDS.xMin+8||x>BOUNDS.xMax-8||z<BOUNDS.zMin+8||z>BOUNDS.zMax-8)return true;
   if(nearBaseParallel(x,z,tx,tz))return true;
   if(landMask(x,z)<.9)return true;
   if(coastDist(x,z)<32)return true;
   if(parkAmount(x,z)>.15)return true;
   if(stadiumMask(x,z)>.02||dodgerMask(x,z)>.02)return true;
   if(inAirport(x,z)||inPort(x,z))return true;
   if(onTerminalIsland(x,z)>.04)return true;
   const ri=riverInfo(x,z);if(ri.d<ri.half+ri.bank+4)return true;
   for(let i=0;i<FLAT_PADS.length;i++){
    const p=FLAT_PADS[i];
    if(rectMask(x,z,p.cx,p.cz,p.hx+4,p.hz+4,p.feather)>.08)return true;
   }
   const gh=groundHeight(x,z);
   if(gh<seaLevel+1.6||gh>BASE+17.5)return true;
   if(beachAmount(x,z,gh)>.08)return true;
   return false;
  }
  let autoId=0;
  function addLane(def,vertical,lift){
   const pts=def.pts,ax=pts[0][0],az=pts[0][1],bx=pts[1][0],bz=pts[1][1];
   let tx=bx-ax,tz=bz-az;const tl=Math.hypot(tx,tz)||1;tx/=tl;tz/=tl;
   const step=7,runs=[];let cur=null;
   for(let s=0;s<=tl+0.01;s+=step){
    const p=Math.min(s,tl),x=ax+tx*p,z=az+tz*p;
    const ok=!autoBlocked(x,z,tx,tz);
    if(ok){if(!cur)cur={x0:x,z0:z,x1:x,z1:z,len:0};else{cur.len=Math.hypot(x-cur.x0,z-cur.z0);cur.x1=x;cur.z1=z;}}
    else if(cur){if(cur.len>=27)runs.push(cur);cur=null;}
   }
   if(cur&&cur.len>=27)runs.push(cur);
   for(const r of runs){
    const d={name:def.name,label:def.label,cls:def.cls,width:def.width,step:def.step,
     id:'la-'+autoId,pts:[[r.x0,r.z0],[r.x1,r.z1]],lift,auto:true,vertical};
    autoId++;ROAD_DEFS.push(d);AUTO_DEFS.push(d);
   }
  }
  // One coherent city lattice (uniform N-S avenues & E-W streets clipped to dry flat land):
  // every intersection aligns, blocks have realistic depth, and no two procedural lanes
  // overlap or run too close together.
  const X0=-462,X1=678,DX=35,Z0=-554,Z1=604,DZ=43;
  const nsX=[],ewZ=[];
  for(let x=X0;x<=X1;x+=DX)nsX.push(x);
  for(let z=Z0;z<=Z1;z+=DZ)ewZ.push(z);
  const GRIDS=[{name:'لوس أنجلوس',nsX,nsZ:[Z0,Z1],ewZ,ewX:[X0,X1]}];
  for(const g of GRIDS){
   for(const x of g.nsX)addLane({name:g.name,label:'شوارع '+g.name,cls:'street',width:8.2,step:7,pts:[[x,g.nsZ[0]],[x,g.nsZ[1]]]},true,-.13);
   for(const z of g.ewZ)addLane({name:g.name,label:'شوارع '+g.name,cls:'street',width:8.2,step:7,pts:[[g.ewX[0],z],[g.ewX[1],z]]},false,-.075);
  }
 }

 const ROADS=[],qGrid=new Map(),CELL=30;
 const NO_ROAD={dist:1e9,y:0,width:0,halfW:0,bridgeW:0,road:null,roadIndex:-1,cls:'none',surface:'none',tx:0,tz:1};
 const MAT_BY_CLS={freeway:'freeway',highway:'highway',arterial:'arterial',street:'street',pier:'pier',dirt:'dirt'};
 const TEXLEN_BY_CLS={freeway:16,highway:14,arterial:12,street:10,pier:8,dirt:9};
 function tubeBetween(bucket,ax,ay,az,bx,by,bz,r,hex,seg=4){
  const dx=bx-ax,dy=by-ay,dz=bz-az,len=Math.hypot(dx,dy,dz);if(len<.01)return;
  if(!lowSpec)seg=Math.max(6,Math.round(seg*1.65));
  const g=new THREE.CylinderGeometry(r,r,len,seg,1,false);
  const q=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),new THREE.Vector3(dx/len,dy/len,dz/len));
  g.applyQuaternion(q);g.translate((ax+bx)/2,(ay+by)/2,(az+bz)/2);put(bucket,g,hex);
 }
 function buildRoadGeometry(road){
  const d=road.def,S=road.S,bucket=MAT_BY_CLS[d.cls],hw=road.hw;
  const texLen=TEXLEN_BY_CLS[d.cls]||12;
  // ---- road ribbon ----
  {
   const pos=[],uv=[],idx=[];
   for(let i=0;i<S.length;i++){
    const s=S[i];
    pos.push(s.x+s.nx*hw,s.y,s.z+s.nz*hw, s.x-s.nx*hw,s.y,s.z-s.nz*hw);
    uv.push(0,s.s/texLen, 1,s.s/texLen);
    if(i<S.length-1){const n=i*2;idx.push(n,n+2,n+1,n+1,n+2,n+3);}
   }
   const g=new THREE.BufferGeometry();
   g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
   g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
   g.setIndex(idx);g.computeVertexNormals();
   put(bucket,g,d.cls==='dirt'?0xffffff:0xf4f2ee);
  }
  // ---- sidewalks with kerbs ----
  const sw=d.cls==='freeway'||d.cls==='dirt'?0:(d.cls==='arterial'?2.0:d.cls==='highway'?1.8:d.cls==='pier'?0:1.5);
  if(sw>0){
   for(const side of [-1,1]){
    const pos=[],uv=[],idx=[];let vcount=0,acc=0;
    const offIn=hw, offOut=hw+sw, lift=.16;
    let prevValid=false;
    for(let i=0;i<S.length;i++){
     const s=S[i];const valid=s.bridgeW<.08;
     if(i>0)acc+=Math.hypot(s.x-S[i-1].x,s.z-S[i-1].z);
     if(valid){
      const ox=side*s.nx,oz=side*s.nz;
      // 4 verts: inner top, outer top, outer bottom
      pos.push(s.x+ox*offIn,s.y+lift,s.z+oz*offIn, s.x+ox*offOut,s.y+lift,s.z+oz*offOut, s.x+ox*offOut,s.y-.12,s.z+oz*offOut);
      uv.push(0,acc/2.2, sw/2.2,acc/2.2, sw/2.2,acc/2.2+.12);
      if(prevValid){
       const b=vcount-3;
       // top
       idx.push(b,b+3,b+1, b+1,b+3,b+4);
       // outer skirt
       idx.push(b+1,b+4,b+2, b+2,b+4,b+5);
      }
      vcount+=3;
     }
     prevValid=valid;
    }
    if(idx.length){
     const g=new THREE.BufferGeometry();
     g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
     g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
     g.setIndex(idx);g.computeVertexNormals();
     // ensure upward-facing winding regardless of side: flip if normals point down
     const nrm=g.attributes.normal;
     let up=0;for(let k=0;k<Math.min(nrm.count,60);k+=3){up+=nrm.getY(k);}
     if(up<0){const ix=g.index.array;for(let k=0;k<ix.length;k+=3){const t=ix[k+1];ix[k+1]=ix[k+2];ix[k+2]=t;}g.index.needsUpdate=true;g.computeVertexNormals();}
     put('sidewalk',g,0xd9d5ca);
    }
   }
  }
  // ---- freeway centre barrier (ground sections) ----
  if(d.cls==='freeway'){
   for(let i=0;i<S.length-1;i++){
    const a=S[i],b=S[i+1];if(a.bridgeW>.08||b.bridgeW>.08)continue;
    const len=Math.hypot(b.x-a.x,b.z-a.z)+.25;
    box('concrete',.6,.85,len,(a.x+b.x)/2,(a.y+b.y)/2+.42,(a.z+b.z)/2,0xc4c0b6,Math.atan2(b.x-a.x,b.z-a.z));
   }
  }
  // ---- bridges: girders, parapets, piers, suspension towers ----
  const spans=[];let sp=null;
  for(let i=0;i<S.length;i++){
   if(S[i].flag){if(!sp)sp={a:i,b:i};else sp.b=i;}
   else if(sp){spans.push(sp);sp=null;}
  }
  if(sp)spans.push(sp);
  for(const span of spans){
   const a=Math.max(0,span.a-1),b=Math.min(S.length-1,span.b+1);
   const isPier=d.cls==='pier';
   for(let i=a;i<b;i++){
    const p=S[i],q=S[i+1];const len=Math.hypot(q.x-p.x,q.z-p.z)+.3, yaw=Math.atan2(q.x-p.x,q.z-p.z);
    const mx=(p.x+q.x)/2,mz=(p.z+q.z)/2,my=(p.y+q.y)/2;
    // deck girder under road
    box('concrete',d.width+1.5,1.0,len,mx,my-.55,mz,isPier?0x6f5a42:0xbdb8ac,yaw);
    // parapet rails
    for(const side of [-1,1]){
     const lat=hw+.28;
     box(isPier?'wood':'concrete',.42,isPier?1.0:.85,len,mx+p.nx*side*lat,my+(isPier?.45:.38),mz+p.nz*side*lat,isPier?0x8a6b46:0xd2cec2,yaw);
    }
   }
   const spanLen=S[b].s-S[a].s;
   // piers
   const pierEvery=isPier?2:Math.max(2,Math.round(14/(S[1]?Math.hypot(S[1].x-S[0].x,S[1].z-S[0].z)||6:6)));
   for(let i=a;i<=b;i+=pierEvery){
    const p=S[i];const baseY=Math.min(baseTerrain(p.x,p.z),p.y-2);
    if(p.y-baseY<.8)continue;
    const h=p.y-baseY;
    if(isPier){
     for(const side of [-1,1])cyl('wood',.28,.34,h,6,p.x+p.nx*side*(hw-1.0),baseY+h/2,p.z+p.nz*side*(hw-1.0),0x6d5136);
    }else{
     box('concrete',Math.min(3.4,d.width*.32),h,1.2,p.x,baseY+h/2,p.z,0xa9a59a,Math.atan2(p.tx,p.tz));
    }
   }
   // suspension bridge (harbor crossing on I-110)
   if(!isPier&&spanLen>66){
    const mid=Math.round((a+b)/2),m=S[mid];
    const towerH=spanLen>110?15:10;
    for(const side of [-1,1]){
     const txx=m.x+m.nx*side*(hw+1.1),tzz=m.z+m.nz*side*(hw+1.1);
     box('metal',1.0,towerH+2.5,1.5,txx,m.y+towerH/2-1.2,tzz,0x6b7d8c,Math.atan2(m.tx,m.tz));
     box('metal',1.0,.8,3.4,txx,m.y+towerH-1.6,tzz,0x6b7d8c,Math.atan2(m.tx,m.tz));
     // stay cables fanning to deck
     for(const dir of [-1,1]){
      for(const k of [1,3,5]){
       const idx=Math.max(a,Math.min(b,mid+dir*k*(spanLen>110?3:2)));
       const dpt=S[idx],topY=m.y+towerH-2.2,deckY=dpt.y+.45;
       tubeBetween('metal',txx,topY,tzz,dpt.x+dpt.nx*side*(hw+.1),deckY,dpt.z+dpt.nz*side*(hw+.1),.13,0x9aa8b4,5);
      }
     }
    }
    // cross beams
    box('metal',d.width+3,.7,.9,m.x,m.y+towerH-2.6,m.z,0x6b7d8c,Math.atan2(m.tx,m.tz));
   }
   road.spans.push({a,b,isPier,spanLen});
  }
 }
 for(const def of ROAD_DEFS){
  // resample the control polyline
  const ctrl=def.pts;const cum=[0];let total=0;
  for(let i=0;i<ctrl.length-1;i++){total+=Math.hypot(ctrl[i+1][0]-ctrl[i][0],ctrl[i+1][1]-ctrl[i][1]);cum.push(total);}
  const step=def.step||({freeway:9.5,highway:8,arterial:7.5,street:6.5,pier:5,dirt:6}[def.cls]||7.5);
  const n=Math.max(2,Math.round(total/step));
  const raw=[];
  let ci=0;
  for(let k=0;k<=n;k++){
   const d=total*k/n;while(ci<cum.length-2&&cum[ci+1]<d)ci++;
   const segLen=cum[ci+1]-cum[ci]||1,t=(d-cum[ci])/segLen;
   raw.push({x:ctrl[ci][0]+(ctrl[ci+1][0]-ctrl[ci][0])*t,z:ctrl[ci][1]+(ctrl[ci+1][1]-ctrl[ci][1])*t});
  }
  const S=[];let acc=0;
  for(let i=0;i<=n;i++){
   const p0=raw[Math.max(0,i-1)],p1=raw[Math.min(n,i+1)];
   let tx=p1.x-p0.x,tz=p1.z-p0.z;const tl=Math.hypot(tx,tz)||1;tx/=tl;tz/=tl;
   if(i>0)acc+=Math.hypot(raw[i].x-raw[i-1].x,raw[i].z-raw[i-1].z);
   const ri=riverInfo(raw[i].x,raw[i].z),bt=baseTerrain(raw[i].x,raw[i].z);
   const flag=bt<seaLevel+.55||ri.d<ri.half+ri.bank-1.4;
   S.push({x:raw[i].x,z:raw[i].z,tx,tz,nx:-tz,nz:tx,s:acc,flag,bridgeW:0});
  }
  const hw=def.width/2;
  // bridge weight with short approach ramps
  for(let i=0;i<=n;i++){
   let w=S[i].flag?1:0;
   if(w<1){
    if((S[i-1]&&S[i-1].flag)||(S[i+1]&&S[i+1].flag))w=.5;
    else if((S[i-2]&&S[i-2].flag)||(S[i+2]&&S[i+2].flag))w=.2;
   }
   S[i].bridgeW=w;
  }
  // vertical profile: follow the terrain centreline (not the uphill shoulder) and smooth the grade;
  // the terrain mesh + height field are then bench-cut / embanked to meet this exact deck height.
  const deckY=def.deckY!==undefined?def.deckY:7.25;
  for(let i=0;i<=n;i++){
   const p=S[i];
   const gy=rawGroundHeight(p.x,p.z)+.22;
   const w=p.bridgeW;
   p.y=gy*(1-w)+deckY*w+(def.lift||0);
  }
  for(let pass=0;pass<2;pass++){
   for(let i=1;i<n;i++){S[i].y=S[i-1].y*.22+S[i].y*.56+S[i+1].y*.22;}
  }
  for(let i=0;i<=n;i++){S[i].y+=.02;}
  const road={def,id:def.id,S,hw,spans:[]};
  ROADS.push(road);
 }

 // ---- reconcile at-grade road crossings ----
 // The terrain height field can only sit at one elevation where two surfaces overlap. Roads are
 // profiled independently from the terrain, so a hilly crossing can disagree by metres and leave
 // one carriageway floating over a hole. Relax both profiles toward a width-weighted common height
 // at every non-bridge crossing, feathering the change over a short ramp so longitudinal grades
 // stay smooth and the terrain bench can meet both decks without burying either one.
 {
  const RC=18,grid=new Map(),segs=[];
  let uid=0;
  for(let r=0;r<ROADS.length;r++){
   const S=ROADS[r].S;
   for(let i=0;i<S.length-1;i++){
    const a=S[i],b=S[i+1];
    if(a.bridgeW>.08||b.bridgeW>.08)continue;
    const entry={r,i,uid:uid++,a,b};
    segs.push(entry);
    const x0=Math.floor(Math.min(a.x,b.x)/RC),x1=Math.floor(Math.max(a.x,b.x)/RC);
    const z0=Math.floor(Math.min(a.z,b.z)/RC),z1=Math.floor(Math.max(a.z,b.z)/RC);
    for(let cx=x0;cx<=x1;cx++)for(let cz=z0;cz<=z1;cz++){
     const key=(cx+64)*512+(cz+64);
     let list=grid.get(key);if(!list){list=[];grid.set(key,list);}
     list.push(entry);
    }
   }
  }
  const constraints=[],seen=new Set();
  for(const s of segs){
   const ax=s.a.x,az=s.a.z,bx=s.b.x,bz=s.b.z,dx=bx-ax,dz=bz-az;
   if(Math.abs(dx)+Math.abs(dz)<1e-4)continue;
   const x0=Math.floor(Math.min(ax,bx)/RC),x1=Math.floor(Math.max(ax,bx)/RC);
   const z0=Math.floor(Math.min(az,bz)/RC),z1=Math.floor(Math.max(az,bz)/RC);
   for(let cx=x0;cx<=x1;cx++)for(let cz=z0;cz<=z1;cz++){
    const list=grid.get((cx+64)*512+(cz+64));if(!list)continue;
    for(const t of list){
     if(t.r===s.r||t.uid<=s.uid)continue;
     const pair=s.uid*100000+t.uid;
     if(seen.has(pair))continue;
     seen.add(pair);
     const cx2=t.a.x,cz2=t.a.z,ex=t.b.x-cx2,ez=t.b.z-cz2;
     const den=dx*ez-dz*ex;
     if(Math.abs(den)<1e-6)continue;
     const qx=cx2-ax,qz=cz2-az;
     const st=(qx*ez-qz*ex)/den,tu=(qx*dz-qz*dx)/den;
     if(st<0||st>1||tu<0||tu>1)continue;
     const r1=s.r,i1=s.i,r2=t.r,i2=t.i;
     const sr1=ROADS[r1].S, sr2=ROADS[r2].S;
     constraints.push({r1,i1,st,r2,i2,tu});
    }
   }
  }
  const RAD=24;
  function adjustRoad(r,i,t,delta,relax){
   if(!delta)return;
   const S=ROADS[r].S;
   const sCross=S[i].s+(S[i+1].s-S[i].s)*t;
   let lo=0,hi=S.length-1;
   while(lo<hi){const mid=(lo+hi)>>1;if(S[mid].s<sCross-RAD)lo=mid+1;else hi=mid;}
   for(let j=lo;j<S.length&&S[j].s<=sCross+RAD;j++){
    if(S[j].bridgeW>.05)continue;
    const u=Math.abs(S[j].s-sCross)/RAD;
    if(u>=1)continue;
    const k=1-u*u;const w=k*k;
    S[j].y+=delta*w*relax;
   }
  }
  for(let pass=0;pass<18;pass++){
   let maxErr=0;
   for(const c of constraints){
    const S1=ROADS[c.r1].S,S2=ROADS[c.r2].S;
    const A=S1[c.i1],B=S1[c.i1+1],C=S2[c.i2],D=S2[c.i2+1];
    const y1=A.y+(B.y-A.y)*c.st,y2=C.y+(D.y-C.y)*c.tu;
    const err=Math.abs(y1-y2);if(err>maxErr)maxErr=err;
    const w1=ROADS[c.r1].hw,w2=ROADS[c.r2].hw;
    const target=(y1*w1+y2*w2)/(w1+w2);
    adjustRoad(c.r1,c.i1,c.st,target-y1,.72);
    adjustRoad(c.r2,c.i2,c.tu,target-y2,.72);
   }
   if(pass>1&&maxErr<.02)break;
  }
 }
 // register segments into the spatial hash & build geometry
 for(let r=0;r<ROADS.length;r++){
  const road=ROADS[r],S=road.S,d=road.def;
  buildRoadGeometry(road);
  const infl=d.width/2+(d.cls==='freeway'?4.2:3.0);
  for(let i=0;i<S.length-1;i++){
   const a=S[i],b=S[i+1];
   const xmin=Math.floor((Math.min(a.x,b.x)-infl)/CELL),xmax=Math.floor((Math.max(a.x,b.x)+infl)/CELL);
   const zmin=Math.floor((Math.min(a.z,b.z)-infl)/CELL),zmax=Math.floor((Math.max(a.z,b.z)+infl)/CELL);
   for(let cx=xmin;cx<=xmax;cx++)for(let cz=zmin;cz<=zmax;cz++){
    const key=(cx+64)*256+(cz+64);
    let list=qGrid.get(key);if(!list){list=[];qGrid.set(key,list);}
    list.push({r,i});
   }
  }
 }

 // ---------- road-bench grading index ----------
 // Gives every terrain vertex (and runtime groundHeight lookup) the nearest road deck height with
 // a flat bench across the carriageway + one grid cell, feathering smoothly into the natural slope.
 const GRADE_CELL=24;
 const gradeGrid=new Map();
 function buildRoadGradeIndex(){
  for(let r=0;r<ROADS.length;r++){
   const road=ROADS[r],S=road.S,reach=road.hw+LA_GRADE_CORE_PAD+LA_GRADE_FEATHER;
   for(let i=0;i<S.length-1;i++){
    const a=S[i],b=S[i+1];
    const x0=Math.floor((Math.min(a.x,b.x)-reach)/GRADE_CELL),x1=Math.floor((Math.max(a.x,b.x)+reach)/GRADE_CELL);
    const z0=Math.floor((Math.min(a.z,b.z)-reach)/GRADE_CELL),z1=Math.floor((Math.max(a.z,b.z)+reach)/GRADE_CELL);
    for(let cx=x0;cx<=x1;cx++)for(let cz=z0;cz<=z1;cz++){
     const key=(cx+64)*512+(cz+64);
     let list=gradeGrid.get(key);if(!list){list=[];gradeGrid.set(key,list);}
     list.push((r<<16)|i);
    }
   }
  }
 }
 function gradeRoadTerrain(x,z,b){
  const cx=Math.floor(x/GRADE_CELL),cz=Math.floor(z/GRADE_CELL);
  if(cx<-63||cx>63||cz<-63||cz>63)return b;
  const list=gradeGrid.get((cx+64)*512+(cz+64));
  if(!list)return b;
   const reachPad=LA_GRADE_CORE_PAD+LA_GRADE_FEATHER;
  let bestRank=Infinity,bestDist=Infinity,bestY=0,bestW=0;
  for(let k=0;k<list.length;k++){
   const e=list[k],road=ROADS[e>>16],i=e&65535;
   const S=road.S,A=S[i],B=S[i+1];
   const dx=B.x-A.x,dz=B.z-A.z,l2=dx*dx+dz*dz||1e-6;
   let t=((x-A.x)*dx+(z-A.z)*dz)/l2;t=t<0?0:t>1?1:t;
   const px=A.x+dx*t,pz=A.z+dz*t,ddx=x-px,ddz=z-pz,d2=ddx*ddx+ddz*ddz;
   const bw=A.bridgeW+(B.bridgeW-A.bridgeW)*t;
   const bf=1-smoothstep(.55,.95,bw);
   // Own the point from the nearest carriageway edge rather than raw centreline distance: a point on
   // a wide freeway's lane must not be benched to a narrower ramp whose nearest centreline segment
   // sits a fraction of a metre closer just outside its own pavement.
   const d=Math.sqrt(d2),edge=d-road.hw;
   if(edge>=reachPad)continue;
   const y=A.y+(B.y-A.y)*t;
   const coreW=1-smoothstep(LA_GRADE_CORE_PAD,reachPad,Math.max(0,edge));
   let w;
   if(bf<=0){
    // Bridges stay open underneath so valleys remain visible beneath the deck, but a hillside
    // rising above a bridge must still be cut clear of the carriageway instead of burying it.
    if(b<=y-LA_ROAD_SINK)continue;
    w=coreW;
   }else{
    w=coreW*bf;
   }
   const rank=Math.max(0,edge);
   if(rank<bestRank-1e-6||(Math.abs(rank-bestRank)<=1e-6&&d<bestDist)){bestRank=rank;bestDist=d;bestY=y;bestW=w;}
  }
  if(bestDist===Infinity)return b;
  const target=bestY-LA_ROAD_SINK;
  return b+(target-b)*clamp(bestW,0,1);
 }
 function debugGrade(x,z){
  const cx=Math.floor(x/GRADE_CELL),cz=Math.floor(z/GRADE_CELL);
  const list=gradeGrid.get((cx+64)*512+(cz+64))||[];
  const out=[];
  for(const e of list){
   const road=ROADS[e>>16],i=e&65535,S=road.S,A=S[i],B=S[i+1];
   const dx=B.x-A.x,dz=B.z-A.z,l2=dx*dx+dz*dz||1e-6;
   let t=((x-A.x)*dx+(z-A.z)*dz)/l2;t=t<0?0:t>1?1:t;
   const px=A.x+dx*t,pz=A.z+dz*t,d=Math.hypot(x-px,z-pz);
   const core=road.hw+LA_GRADE_CORE_PAD,reach=core+LA_GRADE_FEATHER;
   if(d>=reach)continue;
   const bw=A.bridgeW+(B.bridgeW-A.bridgeW)*t;
   const w=(1-smoothstep(core,reach,d))*(1-smoothstep(.55,.95,bw));
   if(w>0)out.push({id:road.def.id,i,d:+d.toFixed(1),core:+core.toFixed(1),w:+w.toFixed(2),y:+(A.y+(B.y-A.y)*t).toFixed(2),bw});
  }
  return {raw:+rawGroundHeight(x,z).toFixed(2),graded:+groundHeight(x,z).toFixed(2),hits:out.slice(0,12)};
 }
 buildRoadGradeIndex();
 roadGradeReady=true;
 buildLosAngelesTerrain();

 function roadQuery(x,z,refY){
  const cx=Math.floor(x/CELL),cz=Math.floor(z/CELL);
  if(cx<-63||cx>63||cz<-63||cz>63)return NO_ROAD;
  const list=qGrid.get((cx+64)*256+(cz+64));
  if(!list)return NO_ROAD;
  let best=null,bestScore=1e18,bestD=1e18;
  for(let k=0;k<list.length;k++){
   const e=list[k],road=ROADS[e.r],A=road.S[e.i],B=road.S[e.i+1];
   const dx=B.x-A.x,dz=B.z-A.z;const l2=dx*dx+dz*dz||1e-6;
   let t=((x-A.x)*dx+(z-A.z)*dz)/l2;t=t<0?0:t>1?1:t;
   const px=A.x+dx*t,pz=A.z+dz*t;
   const ddx=x-px,ddz=z-pz;const d2=ddx*ddx+ddz*ddz;
   const maxD=road.hw+3.4;
   let score=d2;
   if(refY!==undefined){
    const ym=A.y+(B.y-A.y)*t,dy=Math.abs(ym-refY);
    if(d2>maxD*maxD)continue;
    // Vertical layer first, then horizontal closeness, weighted continuously: a 1 m band threshold
    // could flip layers when two surfaces sit right around a band edge, while an unbounded vertical
    // weight still keeps wide bridge decks above the road underneath them.
    score=dy*250+d2;
   }else if(d2>maxD*maxD)continue;
   if(score<bestScore){
    bestScore=score;bestD=Math.sqrt(d2);
    let tx=A.tx+(B.tx-A.tx)*t,tz=A.tz+(B.tz-A.tz)*t;const tl=Math.hypot(tx,tz)||1;tx/=tl;tz/=tl;
    best={dist:bestD,y:A.y+(B.y-A.y)*t,tx,tz,width:road.def.width,halfW:road.hw,
     bridgeW:A.bridgeW+(B.bridgeW-A.bridgeW)*t,road:road.def,roadIndex:e.r,seg:e.i,
     along:A.s+Math.sqrt(l2)*t,surface:road.def.surface||'asphalt',cls:road.def.cls,
     classroom:road.def.name};
   }
  }
  return best||NO_ROAD;
 }

// =====================================================================================
 // 5. SURFACE QUERIES, COLLISION GRID & PHYSICS HOOKS
 // =====================================================================================
 const bGrid=new Map(),BC=22,circles=[];
 function addBoxCollider(x,z,hw,hd,rot=0){
  const c={type:'box',x,z,hw,hd,rot,cos:Math.cos(rot),sin:Math.sin(rot)};
  colliders.push(c);
  const rad=Math.hypot(hw,hd);
  const x0=Math.floor((x-rad)/BC),x1=Math.floor((x+rad)/BC),z0=Math.floor((z-rad)/BC),z1=Math.floor((z+rad)/BC);
  for(let cx=x0;cx<=x1;cx++)for(let cz=z0;cz<=z1;cz++){
   const key=(cx+128)*512+(cz+128);
   let l=bGrid.get(key);if(!l){l=[];bGrid.set(key,l);}
   l.push(c);
  }
 }
 function addCircleCollider(x,z,r){const c={type:'circle',x,z,r};circles.push(c);colliders.push(c);}
 const slabs=[];
 function addSlab(x,z,hw,hd,y,type='concrete',rot=0){
  slabs.push({x,z,hw,hd,y,type,rot,cos:Math.cos(rot),sin:Math.sin(rot)});
 }
 function slabAt(x,z){
  for(let i=0;i<slabs.length;i++){
   const s=slabs[i],dx=x-s.x,dz=z-s.z;
   const lx=s.rot?dx*s.cos-dz*s.sin:dx,lz=s.rot?dx*s.sin+dz*s.cos:dz;
   if(Math.abs(lx)<=s.hw&&Math.abs(lz)<=s.hd)return s;
  }
  return null;
 }
 function boxHit(x,z){
  const list=bGrid.get((Math.floor(x/BC)+128)*512+(Math.floor(z/BC)+128));
  if(!list)return false;
  for(let i=0;i<list.length;i++){
   const c=list[i],dx=x-c.x,dz=z-c.z;
   const lx=dx*c.cos-dz*c.sin,lz=dx*c.sin+dz*c.cos;
   if(Math.abs(lx)<c.hw+.55&&Math.abs(lz)<c.hd+.55)return true;
  }
  return false;
 }
 function circleHit(x,z){
  for(let i=0;i<circles.length;i++){
   const c=circles[i],dx=x-c.x,dz=z-c.z,r=c.r+.55;
   if(dx*dx+dz*dz<r*r)return true;
  }
  return false;
 }
 function outOfBounds(x,z){return x<BOUNDS.xMin||x>BOUNDS.xMax||z<BOUNDS.zMin||z>BOUNDS.zMax;}
 function isBlocked(xx,zz,q,refY){
  if(outOfBounds(xx,zz))return true;
  if(q&&q.road){
   if(q.bridgeW>.04&&q.dist>q.halfW+.05)return true;       // bridge parapet
   if(q.dist<q.halfW+2.85)return false;                    // shoulder / sidewalk band
  }
  if(greensHit(xx,zz))return true;
  if(circleHit(xx,zz))return true;
  if(boxHit(xx,zz))return true;
  return false;
 }
 // solid kept-out-of-bounds behind fences (runway edges, restricted apron, etc.)
 const fencedRects=[];
 function greensHit(x,z){
  for(let i=0;i<fencedRects.length;i++){
   const r=fencedRects[i],dx=x-r.x,dz=z-r.z;
   if(!r.rot){if(Math.abs(dx)<r.hw&&Math.abs(dz)<r.hd)return true;}
   else{const lx=dx*r.cos-dz*r.sin,lz=dx*r.sin+dz*r.cos;if(Math.abs(lx)<r.hw&&Math.abs(lz)<r.hd)return true;}
  }
  return false;
 }
 function surfaceInfo(x,z,refY){
  const q=roadQuery(x,z,refY);
  const groundY=groundHeight(x,z);
  if(q.road){
   const rw=q.width;
   if(q.surface==='dirt'){
    if(q.dist<rw/2+.6)return {y:q.y,onRoad:true,dirt:true,q,ground:groundY};
    if(q.dist<rw/2+2.1)return {y:Math.max(q.y,groundY)+.03,onRoad:false,q,ground:groundY,natural:'dirt'};
   }else if(q.cls==='pier'){
    if(q.dist<rw/2+.55)return {y:q.y,onRoad:true,q,ground:groundY};
    if(q.dist<rw/2+1.1)return {y:q.y+.08,onRoad:false,slab:true,walk:true,q,ground:groundY,slabType:'pier'};
   }else{
    if(q.dist<rw/2+.55)return {y:q.y,onRoad:true,q,ground:groundY};
    if(q.cls!=='freeway'&&q.dist<rw/2+2.45)return {y:q.y+.16,onRoad:false,slab:true,walk:true,q,ground:groundY,slabType:'concrete'};
    if(q.cls==='freeway'&&q.dist<rw/2+1.25)return {y:q.y+.02,onRoad:false,slab:true,shoulder:true,q,ground:groundY,slabType:'concrete'};
   }
  }
  const sl=slabAt(x,z);
  if(sl)return {y:sl.y,onRoad:false,slab:true,q,ground:groundY,slabType:sl.type};
  if(inAirport(x,z))return {y:6.15,onRoad:false,slab:true,q,ground:6.15,slabType:'airport'};
  const gh=groundY;
  if(gh<seaLevel-.04)return {y:gh,onRoad:false,q,ground:gh,natural:'water',water:true,depth:+(seaLevel-gh).toFixed(2)};
  const beach=beachAmount(x,z,gh);
  if(beach>.34)return {y:gh,onRoad:false,q,ground:gh,natural:'sand'};
  if(parkAmount(x,z)>.3)return {y:gh,onRoad:false,q,ground:gh,natural:'grass'};
  return {y:gh,onRoad:false,q,ground:gh,natural:'dirt'};
 }
 function surfaceGrip(surf,x,z){
  if(surf.dirt)return {mu:.66,roll:3.0,bump:.013,soft:4.2,type:'dirt',label:'طريق ترابي',dust:'dirt',track:1};
  if(surf.onRoad){
   const q=surf.q;
   if(q.cls==='pier')return {mu:1.02,roll:1.06,bump:.0018,soft:0,type:'wood',label:'خشب الرصيف',track:0};
   if(q.bridgeW>.05)return {mu:1.10,roll:1.0,bump:.0008,soft:0,type:'bridge',label:'جسر',track:0};
   if(q.cls==='street')return {mu:1.11,roll:1.02,bump:.0008,soft:0,type:'city',label:'شارع المدينة',track:0};
   return {mu:1.12,roll:1.0,bump:.0005,soft:0,type:'asphalt',label:'أسفلت',track:0};
  }
  if(surf.slab){
   if(surf.slabType==='pier')return {mu:1.02,roll:1.06,bump:.0018,soft:0,type:'wood',label:'خشب الرصيف',track:0};
   return {mu:surf.slabType==='airport'?1.03:1.00,roll:1.12,bump:.0008,soft:0,type:'slab',label:surf.walk?'رصيف':'أرضية مرصوفة',track:0};
  }
  const nat=surf.natural||'dirt';
  if(nat==='water')return {mu:.22,roll:16.0,bump:.021,soft:18.0,type:'water',label:'ماء',dust:'water',track:0};
  if(nat==='sand')return {mu:.53,roll:5.2,bump:.017,soft:11.5,type:'sand',label:'رمل',dust:'sand',track:1};
  if(nat==='grass')return {mu:.70,roll:3.0,bump:.01,soft:3.6,type:'grass',label:'عشب',dust:'grass',track:1};
  return {mu:.66,roll:3.1,bump:.012,soft:4.0,type:'dirt',label:'تراب',dust:'dirt',track:1};
 }
 function zoneAt(x,z,y,surf){
  if(surf&&surf.q&&surf.q.road&&surf.q.cls==='freeway'&&surf.q.dist<surf.q.width/2+.6){
   return {id:'fwy-'+surf.q.road.id,label:surf.q.road.label+' · طريق سريع',ms:2200};
  }
  if(surf&&surf.q&&surf.q.road&&surf.q.cls==='pier'&&surf.q.dist<surf.q.width/2+.6){
   return {id:'pier',label:'رصيف سانتا مونيكا · المحيط الهادئ',ms:2600};
  }
  if(surf&&surf.dirt)return {id:'trail',label:'مسار جبلي ترابي',ms:2000};
  for(let i=0;i<ZONES.length;i++){
   const zn=ZONES[i],ex=(x-zn.x)/zn.rx,ez=(z-zn.z)/zn.rz;
   if(ex*ex+ez*ez<1)return {id:zn.id,label:zn.label,ms:zn.ms};
  }
  if(beachAmount(x,z,y)>.4)return {id:'beach',label:'شاطئ المحيط الهادئ',ms:2000};
  if(hillsMain(x,z)+hillsPV(x,z)>16)return {id:'hills',label:'تلال لوس أنجلوس',ms:2000};
  return {id:'',label:'',ms:0};
 }
 function audioZones(x,z){
  const ri=riverInfo(x,z);
  const river=1-smoothstep(ri.half+ri.bank*.3,ri.half+ri.bank+26,ri.d);
  const gh=groundHeight(x,z);
  const land=smoothstep(seaLevel-.4,seaLevel+1.4,gh);
  const cd=coastDist(x,z),se=southEdgeZ(x);
  const beachD=Math.min(cd,se-z);
  const coast=1-smoothstep(8,170,beachD);
  const core=1-smoothstep(30,210,Math.hypot(x-86,z-2));
  const west=1-smoothstep(30,150,Math.hypot(x+220,z-70))*.65;
  const lb=1-smoothstep(20,130,Math.hypot(x-150,z-540))*.6;
  const city=clamp(core+west+lb+(inPort(x,z)?.25:0),0,1);
  const park=parkAmount(x,z);
  const hillF=clamp((hillsMain(x,z)+hillsPV(x,z))/20,0,1);
  const nature=clamp((1-city*.92)*(.35+park*.5+hillF*.6)*land*(1-coast*.25),0,1);
  return {coast,river,city,land,nature};
 }

// =====================================================================================
 // 6. LANDMARKS, ARCHITECTURE & SIGNATURE DISTRICTS
 // =====================================================================================
 const FACE_TILE={glass:[10,13],office:[12,14],resid:[12,7],indus:[10,8]};
 const ROOF_TINTS=[0x6f5b4d,0x7d6a5a,0x5d5550,0x8a6e58,0x6a5a4b,0x7c5a4c,0x565b5e,0x8d7762,0x64544a,0x73786f];
 const FLAT_ROOF_TINTS=[0x8b8a84,0x7d7d78,0x94938d,0x6e7172,0x8a7b6c,0x9b978c,0x757572];
 const reserved=[],rGrid=new Map(),RC=18;
 function reserve(x,z,hw,hd,rot=0){
  const b={x,z,hw,hd,cos:Math.cos(rot),sin:Math.sin(rot)};
  reserved.push(b);
  const rad=Math.hypot(hw,hd);
  const x0=Math.floor((x-rad)/RC),x1=Math.floor((x+rad)/RC),z0=Math.floor((z-rad)/RC),z1=Math.floor((z+rad)/RC);
  for(let cx=x0;cx<=x1;cx++)for(let cz=z0;cz<=z1;cz++){
   const key=(cx+256)*1024+(cz+256);
   let l=rGrid.get(key);if(!l){l=[];rGrid.set(key,l);}
   l.push(b);
  }
 }
 function reserveRect(x,z,hw,hd,rot=0){reserve(x,z,hw,hd,rot);}
 function inReserved(x,z,r){
  const cx=Math.floor(x/RC),cz=Math.floor(z/RC);
  const list=rGrid.get((cx+256)*1024+(cz+256));
  if(!list)return false;
  for(let i=0;i<list.length;i++){
   const b=list[i],dx=x-b.x,dz=z-b.z;
   const rad=Math.hypot(b.hw,b.hd)+r;
   if(dx*dx+dz*dz>rad*rad)continue;
   const lx=dx*b.cos-dz*b.sin,lz=dx*b.sin+dz*b.cos;
   if(Math.abs(lx)<b.hw+r&&Math.abs(lz)<b.hd+r)return true;
  }
  return false;
 }
 function scaledUV(geo,su,sv){const uv=geo.attributes.uv;for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*su,uv.getY(i)*sv);return geo;}
 function facadeGeo(w,h,d,family,uOff=0){
  const g=new THREE.BoxGeometry(w,h,d);
  const pos=g.attributes.position,uv=g.attributes.uv;
  const tl=FACE_TILE[family]||FACE_TILE.office,tw=tl[0],th=tl[1];
  for(let i=0;i<uv.count;i++){
   const nx=Math.abs(g.attributes.normal.getX(i)),ny=Math.abs(g.attributes.normal.getY(i));
   if(ny>.5){uv.setXY(i,0.02,0.02);}
   else if(nx>.5){uv.setXY(i,(pos.getZ(i)+d/2)/tw+uOff,pos.getY(i)/th);}
   else{uv.setXY(i,(pos.getX(i)+w/2)/tw+uOff,pos.getY(i)/th);}
  }
  return g;
 }
 // Pitched gable roof (shingle planes, wall-coloured gable ends, fascia, ridge cap & chimney).
 // ridgeAlongZ=true: ridge runs parallel to the street frontage; false: front-facing gable.
 function putGableRoof(loc,bx,by,bz,w,d,h,rise,ridgeAlongZ,roofHex,wallHex,trimHex,low){
  const ov=.34,uvS=2.35;
  const makeSlope=(pts,normal,uvs,flip)=>{
   const g=new THREE.BufferGeometry();
   g.setAttribute('position',new THREE.Float32BufferAttribute(pts.flat(),3));
   g.setAttribute('normal',new THREE.Float32BufferAttribute([].concat(normal,normal,normal,normal),3));
   g.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
   g.setIndex(flip?[0,2,1,0,3,2]:[0,1,2,0,2,3]);
   return g;
  };
  const addChimney=(cx,cz)=>{
   if(rand()>(low?.22:.62))return;
   const chH=rise+1.05,chBase=h+rise*.22;
   loc('solid',new THREE.BoxGeometry(.62,chH,.62).translate(cx,chBase+chH/2,cz),rand()<.55?0x8a5b45:0x8f6a55);
   loc('solid',new THREE.BoxGeometry(.78,.14,.78).translate(cx,chBase+chH+.07,cz),0x6f6a62);
   if(!low)loc('metal',new THREE.CylinderGeometry(.1,.11,.35,6).translate(cx,chBase+chH+.3,cz),0x3c4246);
  };
  if(ridgeAlongZ){
   // Ridge parallel to the street: slopes shed toward/away from the road, gable ends face the neighbours.
   const ex=w/2+ov,ez=d/2+ov,sl=Math.hypot(ex,rise);
   for(const sx of [-1,1]){
    const nx=sx*rise/ex,ny=1,nl=Math.hypot(nx,ny);
    const pts=[[sx*ex,h,-ez],[sx*ex,h,ez],[0,h+rise,ez],[0,h+rise,-ez]];
    const uvs=[0,0,2*ez/uvS,0,2*ez/uvS,sl/uvS,0,sl/uvS];
    loc('shingle',makeSlope(pts,[nx/nl,ny/nl,0],uvs,sx>0),roofHex);
   }
   // gable end walls
   for(const sz of [-1,1]){
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute([-w/2,h,sz*d/2, w/2,h,sz*d/2, 0,h+rise,sz*d/2],3));
    g.setAttribute('normal',new THREE.Float32BufferAttribute([0,0,sz,0,0,sz,0,0,sz],3));
    g.setAttribute('uv',new THREE.Float32BufferAttribute([0,0, w/2.5,0, w/4,rise/2.5],2));
    g.setIndex(sz>0?[0,1,2]:[0,2,1]);
    loc('solid',g,wallHex);
    if(!low)loc('solid',new THREE.BoxGeometry(.72,.5,.09).translate(0,h+rise*.42,sz*(d/2+.05)),trimHex);
   }
   // eave fascia boards + gutters
   for(const sx of [-1,1])loc('solid',new THREE.BoxGeometry(.12,.2,2*ez).translate(sx*(ex-.03),h-.08,0),trimHex);
   // ridge cap
   loc('solid',new THREE.BoxGeometry(.34,.12,2*ez+.1).translate(0,h+rise+.02,0),darkenHex(roofHex,.72));
   addChimney((rand()<.5?-1:1)*Math.max(.5,w*.2),(rand()-.5)*Math.max(.2,d*.5));
  }else{
   // Front-facing gable: the triangle faces the street and reads as a classic house silhouette.
   const ex=w/2+ov,ez=d/2+ov,sl=Math.hypot(ez,rise);
   for(const sz of [-1,1]){
    const nz=sz*rise/ez,ny=1,nl=Math.hypot(nz,ny);
    const pts=[[-w/2-ov,h,sz*ez],[w/2+ov,h,sz*ez],[w/2+ov,h+rise,0],[-w/2-ov,h+rise,0]];
    const uvs=[0,0,2*(w/2+ov)/uvS,0,2*(w/2+ov)/uvS,sl/uvS,0,sl/uvS];
    loc('shingle',makeSlope(pts,[0,ny/nl,nz/nl],uvs,sz<0),roofHex);
   }
   for(const sx of [-1,1]){
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute([sx*w/2,h,-d/2, sx*w/2,h,d/2, sx*w/2,h+rise,0],3));
    g.setAttribute('normal',new THREE.Float32BufferAttribute([sx,0,0,sx,0,0,sx,0,0],3));
    g.setAttribute('uv',new THREE.Float32BufferAttribute([0,0, d/2.5,0, d/4,rise/2.5],2));
    g.setIndex(sx>0?[0,2,1]:[0,1,2]);
    loc('solid',g,wallHex);
    if(!low)loc('solid',new THREE.BoxGeometry(.09,.5,.72).translate(sx*(w/2+.05),h+rise*.42,0),trimHex);
   }
   for(const sz of [-1,1])loc('solid',new THREE.BoxGeometry(2*(w/2+ov),.2,.12).translate(0,h-.08,sz*(ez-.03)),trimHex);
   loc('solid',new THREE.BoxGeometry(2*(w/2+ov)+.1,.12,.34).translate(0,h+rise+.02,0),darkenHex(roofHex,.72));
   addChimney((rand()-.5)*Math.max(.2,w*.5),(rand()<.5?-1:1)*Math.max(.5,d*.2));
  }
 }
 function darkenHex(hex,f){const c=new THREE.Color(hex);return c.multiplyScalar(f).getHex();}
 function mixHex(hex,other,t){const c=new THREE.Color(hex);return c.lerp(new THREE.Color(other),t).getHex();}
 // ---------- see-through glass towers: real floors, cores, furniture, people & luminaires behind the glazing ----------
 // Storey grid matches the 4-bay x 4-floor curtain-wall atlas (2.5 m x 3.25 m per cell).
 let interiorTowerCount=0;
 const INTERIOR_TOWER_CAP=lowSpec?0:24;
 function addTowerInterior(x,y,z,w,d,h,rot,seedKey){
  const FH=13/4;
  const nf=Math.max(1,Math.floor(h/FH));
  const rng=seeded(seedKey*7919+101);
  const inB=(bucket,geo,lx,ly,lz,hex=0xffffff)=>{geo.translate(lx,ly,lz);if(rot)geo.rotateY(rot);geo.translate(x,y,z);put(bucket,geo,hex);};
  const ibox=(bucket,sx,sy,sz,lx,ly,lz,hex)=>inB(bucket,new THREE.BoxGeometry(sx,sy,sz),lx,ly,lz,hex);
  const inset=.16,iw=Math.max(1,w-inset*2),id=Math.max(1,d-inset*2);
  // structural shell: floor plates, central concrete core and perimeter columns
  const slabC=[0x7b7871,0x838078,0x73706a][Math.floor(rng()*3)];
  for(let k=0;k<nf;k++)ibox('interior',iw,.20,id,0,k*FH+.10,0,slabC);
  ibox('interior',iw,.28,id,0,nf*FH+.02,0,0x686560);
  const cw=clamp(w*.30,2.1,3.5),cd=clamp(d*.30,2.1,3.5);
  ibox('interior',cw,h-.35,cd,0,(h-.35)/2,0,[0x8a857c,0x928d83,0x7e7a72][Math.floor(rng()*3)]);
  const colC=0x9c968b;
  for(const sx of [-1,1])for(const sz of [-1,1])ibox('interior',.26,h-.3,.26,sx*(w/2-.38),(h-.3)/2,sz*(d/2-.38),colC);
  if(w>11)for(const sx of [-1,1])ibox('interior',.22,h-.3,.22,sx*(w/2-.38),(h-.3)/2,0,colC);
  if(d>11)for(const sz of [-1,1])ibox('interior',.22,h-.3,.22,0,(h-.3)/2,sz*(d/2-.38),colC);
  // per-storey fit-out: luminaires, desks, monitors, chairs, credenzas, plants & occupants
  const deskTops=[0xc7a77c,0xd8d3c6,0x8d6e50,0xb9b4aa,0x6f7780,0xe0d8c8];
  const deskCabs=[0x7a6a56,0x50555c,0x9b8a70,0x454a50];
  const chairs=[0x2f343a,0x3b3f46,0x53392f,0x26323e,0x5c5f63];
  const shirts=[0x2c3e5c,0x6b2f2f,0x2f4f3f,0x8a8378,0xd8d2c4,0x3a3f4a,0x7a5a34];
  const skins=[0xd9a77e,0xa9714b,0xe6bf9c,0x7a5238,0xc78f66];
  const plants=[0x3f6b3a,0x4c7a44,0x355c33,0x587f43];
  const lightCols=[0xffe8c2,0xfff1d8,0xf4f6ff,0xffdfae];
  const sides=[[0,-1],[0,1],[-1,0],[1,0]];
  for(let k=0;k<nf;k++){
   const base=k*FH+.20;
   const fRnd=seeded(seedKey*131+7+k*911+3);
   const rv=()=>fRnd();
   const dark=rv()<.12;
   // ceiling troffers
   if(!dark){
    const lc=lightCols[Math.floor(rv()*lightCols.length)];
    const rows=Math.min(3,Math.max(2,Math.round(Math.min(w,d)/4.2)));
    if(w>=d){
     for(let r=0;r<rows;r++){
      const zz=(r/(rows-1||1)-.5)*id*.52;
      ibox('interiorGlow',Math.min(iw*.56,7),.045,.15,0,k*FH+FH-.12,zz,lc);
     }
    }else{
     for(let r=0;r<rows;r++){
      const xx=(r/(rows-1||1)-.5)*iw*.52;
      ibox('interiorGlow',.15,.045,Math.min(id*.56,7),xx,k*FH+FH-.12,0,lc);
     }
    }
    if(rv()<.7)ibox('interiorGlow',.12,.035,.12,cw/2+.25,k*FH+FH-.14,cd*.32,0xffe0a8);
   }
   // desks & chairs along two glazed sides per floor so every elevation has activity
   const pickA=Math.floor(rv()*4),pickB=(pickA+1+Math.floor(rv()*3))%4;
   for(const si of [pickA,pickB]){
    const [nx,nz]=sides[si];
    const span=nx===0?iw:id;
    if(span<4.2)continue;
    const count=span>9?2:1;
    for(let c=0;c<count;c++){
     if(rv()<.16)continue;
     const along=(count===1?0:(c===0?-1:1))*span*.22+(rv()-.5)*.5;
     const off=(nx===0?id/2:iw/2)-1.0;
     const dx=nx===0?along:nx*off,dz=nx===0?nz*off:along;
     const deskW=1.35+rv()*.35,deskD=.66+rv()*.12;
     const topHex=deskTops[Math.floor(rv()*deskTops.length)],cabHex=deskCabs[Math.floor(rv()*deskCabs.length)];
     ibox('interior',nx===0?deskW:deskD,.055,nx===0?deskD:deskW,dx,base+.74,dz,topHex);
     ibox('interior',.40,.58,.46,dx+(nx===0?deskW*.32:0),base+.30,dz+(nx===0?0:deskW*.32),cabHex);
     // monitor with its screen facing out through the glass (some powered on)
     ibox('interior',nx===0?.50:.055,.31,nx===0?.055:.50,dx,base+.93,dz,0x1d2228);
     if(rv()<.55)ibox('interiorGlow',nx===0?.44:.012,.25,nx===0?.012:.44,dx+(nx===0?0:nx*.034),base+.93,dz+(nx===0?nz*.034:0),rv()<.5?0x9cc8e8:0xffe0a8);
     // task chair, slightly askew
     const chOff=1.02+rv()*.28,sideJ=(rv()-.5)*.7;
     const chx=nx===0?dx+sideJ:dx-nx*chOff,chz=nx===0?dz-nz*chOff:dz+sideJ;
     ibox('interior',.42,.46,.42,chx,base+.24,chz,chairs[Math.floor(rv()*chairs.length)]);
     ibox('interior',nx===0?.42:.08,.44,nx===0?.08:.42,chx-(nx===0?0:nx*.2),base+.62,chz-(nx===0?nz*.2:0),0x23272c);
    }
   }
   // credenza / partition beside the core
   if(rv()<.62){
    const side=rv()<.5?1:-1;
    ibox('interior',.44,1.05,1.5+rv()*1.1,side*(cw/2+.34),base+.53,(rv()-.5)*cd*.6,[0x8c857a,0xa39c8e,0x6e6a63][Math.floor(rv()*3)]);
   }
   // potted plant in a corner
   if(rv()<.34){
    const sx=rv()<.5?-1:1,sz=rv()<.5?-1:1;
    const px=sx*(w/2-1.05),pz=sz*(d/2-1.05);
    inB('interior',new THREE.CylinderGeometry(.17,.13,.34,8),px,base+.17,pz,0x6e6a62);
    const fg=new THREE.SphereGeometry(.32,7,5);fg.scale(1,1.25,1);
    inB('interior',fg,px,base+.74,pz,plants[Math.floor(rv()*plants.length)]);
   }
   // an occupant or two for scale and life
   if(!dark&&rv()<.3){
    const px=(rv()-.5)*(iw-2.2),pz=(rv()-.5)*(id-2.2);
    if(Math.abs(px)>cw/2+.4||Math.abs(pz)>cd/2+.4){
     const shirt=shirts[Math.floor(rv()*shirts.length)],skin=skins[Math.floor(rv()*skins.length)];
     ibox('interior',.30,.72,.22,px,base+.36,pz,0x2a2f36);
     ibox('interior',.40,.56,.24,px,base+1.00,pz,shirt);
     inB('interior',new THREE.SphereGeometry(.105,7,5),px,base+1.42,pz,skin);
    }
   }
  }
  // double-height lobby: reception desk, canopy feature & planters on the ground floor
  if(w>=9&&d>=9){
   const rz=-(d/2-2.1);
   ibox('interior',3.2,1.08,.72,0,.74,rz,0x8a6a4c);
   ibox('interiorGlow',3.0,.06,.05,0,1.31,rz+.40,0xffe6b4);
   ibox('interior',cw+.6,.42,cd+.6,0,2.0,0,0x8a8478);
   ibox('interiorGlow',Math.min(cw*.7,3.4),.07,.08,0,2.30,cd/2+.32,0xffe8c0);
   for(const sx of [-1,1]){
    inB('interior',new THREE.CylinderGeometry(.30,.24,.62,10),sx*2.9,.51,rz+.1,0x54504a);
    const fg=new THREE.SphereGeometry(.52,8,6);fg.scale(1,1.35,1);
    inB('interior',fg,sx*2.9,1.42,rz+.1,0x466f40);
   }
  }
 }
 function addBuilding(x,y,z,w,d,h,family,tint,rot=0,collider=true,opts={}){
  // place geometry authored around the building origin into its local/world frame
  const inBuilding=(bucket,geo,lx,ly,lz,hex=0xffffff)=>{geo.translate(lx,ly,lz);if(rot)geo.rotateY(rot);geo.translate(x,y,z);put(bucket,geo,hex);};
  // shift the repeating façade atlas horizontally per building so every block gets its own
  // pattern of lit / blind-drawn windows instead of an obvious stamped grid
  const uOff=Math.floor(hash2(x*7.31+1.7,z*5.13-3.1)*4)/4;
  const g=facadeGeo(w,h,d,family,uOff);
  g.translate(0,h/2,0);
  if(rot)g.rotateY(rot);
  g.translate(x,y,z);
  // glass high-rises become see-through with a real fit-out behind the curtain wall (budgeted on phones)
  const clearGlass=family==='glass'&&!lowSpec&&h>=18&&w>=6&&d>=6&&interiorTowerCount<INTERIOR_TOWER_CAP;
  if(clearGlass){
   put('glassShadow',g.clone(),0xffffff);
   put('glassClear',g,tint);
   addTowerInterior(x,y,z,w,d,h,rot,Math.floor(hash2(x*3.7+1.1,z*4.3-2.7)*99991));
   interiorTowerCount++;
  }else put(family,g,tint);
  // ---------- silhouette: pitched roofs for houses, stepped crowns for offices & towers ----------
  const resiHouse=opts.gable!==undefined?!!opts.gable:(family==='resid'&&opts.units!==false&&h<=10.8&&!opts.crown&&w>=4.0&&d>=4.0);
  const hasTier=!resiHouse&&opts.units!==false&&h>=22&&(family==='glass'||family==='office')&&!opts.crown&&w>=6.2&&d>=6.2;
  const roofHex=opts.roofTint||(resiHouse?pickTint(ROOF_TINTS):pickTint(FLAT_ROOF_TINTS));
  const locB=(bucket,geo,hex)=>{if(rot)geo.rotateY(rot);geo.translate(x,y,z);put(bucket,geo,hex);};
  if(resiHouse){
   // low-rise houses get a real shingled gable roof, sometimes with the gable facing the street
   const ridgeAlongZ=rand()<.64;
   const span=ridgeAlongZ?w:d;
   const rise=clamp(span*(ridgeAlongZ?.31:.24),.8,ridgeAlongZ?2.35:2.2);
   putGableRoof(locB,0,0,0,w,d,h,rise,ridgeAlongZ,roofHex,tint,mixHex(tint,0xf6f1e6,.58),lowSpec);
  }else{
   // flat roof cap
   const rg=new THREE.BoxGeometry(w+.6,.55,d+.6);rg.translate(0,h+.27,0);
   if(rot)rg.rotateY(rot);rg.translate(x,y,z);
   put('roof',rg,roofHex);
  }
  if(opts.crown){
   // glowing parapet band for signature towers
   const cg=new THREE.BoxGeometry(w+.8,.9,d+.8);cg.translate(0,h+.9,0);
   if(rot)cg.rotateY(rot);cg.translate(x,y,z);
   put('glow',cg,opts.crown);
  }
  if(hasTier){
   // set-back crown volume breaks the box silhouette of mid-rise offices and glass towers
   const th=2.3+rand()*2.3,tw=w*(.6+rand()*.16),td=d*(.6+rand()*.16);
   const ox=(rand()-.5)*Math.max(.1,(w-tw)*.62),oz=(rand()-.5)*Math.max(.1,(d-td)*.62);
   const tg=facadeGeo(tw,th,td,family,uOff+.5);
   tg.translate(ox,h+.55+th/2,oz);
   if(rot)tg.rotateY(rot);tg.translate(x,y,z);
   put(family,tg,mixHex(tint,family==='glass'?0xffffff:0xf2ede2,.14));
   const trg=new THREE.BoxGeometry(tw+.34,.3,td+.34);trg.translate(ox,h+.55+th+.15,oz);
   if(rot)trg.rotateY(rot);trg.translate(x,y,z);
   put('roof',trg,darkenHex(roofHex,.86));
   const band=new THREE.BoxGeometry(tw+.52,.2,td+.52);band.translate(ox,h+.72,oz);
   if(rot)band.rotateY(rot);band.translate(x,y,z);
   put('solid',band,mixHex(tint,0xffffff,.3));
   if(!lowSpec){
    const mw=Math.max(1.0,tw*.28),md=Math.max(1.0,td*.28),mh=.55+rand()*.45;
    const mg=new THREE.BoxGeometry(mw,mh,md);mg.translate(ox+(rand()-.5)*tw*.24,h+.55+th+.3+mh/2,oz+(rand()-.5)*td*.24);
    if(rot)mg.rotateY(rot);mg.translate(x,y,z);
    put('roof',mg,0x77766f);
   }
  }else if(!resiHouse&&h>20&&opts.units!==false){
   const rw=Math.max(2,w*(.18+rand()*.18)),rd=Math.max(2,d*(.18+rand()*.18)),rh=1.2+rand()*2.0;
   const ug=new THREE.BoxGeometry(rw,rh,rd);ug.translate((rand()-.5)*w*.22,h+.55+rh/2,(rand()-.5)*d*.22);
   if(rot)ug.rotateY(rot);ug.translate(x,y,z);
   put('roof',ug,0x6f6b63);
  }
  // ---------- rooftop detail: HVAC units, vents, skylights & the odd water tank ----------
  if(!resiHouse&&!hasTier&&opts.units!==false&&h>=4.2){
   const roofTop=h+.55;
   const acCount=family==='indus'?2:(rand()<.62?1+(rand()<.3?1:0):0);
   for(let k=0;k<acCount;k++){
    const rw=Math.min(Math.max(1.0,w*.32),1.3+rand()*1.8);
    const rd=Math.min(Math.max(.9,d*.26),1.0+rand()*1.8);
    const rh=.42+rand()*.72;
    const ax=(rand()-.5)*Math.max(.1,w-rw-.9),az=(rand()-.5)*Math.max(.1,d-rd-.9);
    const ug=new THREE.BoxGeometry(rw,rh,rd);
    ug.translate(ax,roofTop+rh/2,az);
    if(rot)ug.rotateY(rot);ug.translate(x,y,z);
    put('roof',ug,k%2?0x9c9a90:0x7c8082);
    if(rh>.7){ // fan cowl
     const vg=new THREE.CylinderGeometry(.26,.32,.16,6);vg.translate(ax,roofTop+rh+.08,az);
     if(rot)vg.rotateY(rot);vg.translate(x,y,z);
     put('metal',vg,0x565d61);
    }
   }
   if(family==='resid'&&h<15&&rand()<.16){
    const tx=(rand()-.5)*Math.max(.1,w-2.2),tz=(rand()-.5)*Math.max(.1,d-2.2),th=1.15+rand()*.65,tr=.62+rand()*.2;
    const tank=new THREE.CylinderGeometry(tr,tr,th,8);tank.translate(tx,roofTop+th/2+.42,tz);
    if(rot)tank.rotateY(rot);tank.translate(x,y,z);
    put('solid',tank,rand()<.5?0x8a6b4d:0x77756e);
    const cap=new THREE.ConeGeometry(tr+.08,.42,8);cap.translate(tx,roofTop+th+.6,tz);
    if(rot)cap.rotateY(rot);cap.translate(x,y,z);
    put('roof',cap,0x5e5c56);
    for(const [lx,lz] of [[-tr*.55,-tr*.55],[tr*.55,-tr*.55],[-tr*.55,tr*.55],[tr*.55,tr*.55]]){
     const leg=new THREE.BoxGeometry(.09,.46,.09);leg.translate(tx+lx,roofTop+.23,tz+lz);
     if(rot)leg.rotateY(rot);leg.translate(x,y,z);
     put('metal',leg,0x4d5254);
    }
   } else if((family==='office'||family==='glass')&&rand()<.35){
    const sw=Math.min(w*.34,2.0+rand()*1.6),sd=Math.min(d*.22,.8+rand()*1.2);
    const sx=(rand()-.5)*Math.max(.1,w-sw-1.0),sz=(rand()-.5)*Math.max(.1,d-sd-1.0);
    const sg=new THREE.BoxGeometry(sw,.28,sd);sg.translate(sx,roofTop+.14,sz);
    if(rot)sg.rotateY(rot);sg.translate(x,y,z);
    put('glow',sg,0x9fb4bd);
   }
  }
  // ---------- rooftop solar arrays on sunny flat roofs ----------
  if(!lowSpec&&!resiHouse&&!hasTier&&opts.units!==false&&!opts.crown&&h>=5&&h<=30&&w>=5.6&&d>=5.6&&rand()<.38){
   const roofTop=h+.55;
   const side=rand()<.5?-1:1;
   const pw=Math.min(w*.30,2.8),pd=Math.min(d*.46,4.6);
   const rows=Math.max(2,Math.min(5,Math.floor(pd/.92)));
   const rowGap=pd/rows,pz0=-(pd-rowGap)/2;
   const px=side*(w/2-pw*.5-.55),tilt=-.34;
   for(let r=0;r<rows;r++){
    const zc=pz0+r*rowGap;
    const pg=new THREE.BoxGeometry(pw,.065,rowGap*.78);
    pg.rotateX(tilt);pg.translate(px,roofTop+.30,zc);
    if(rot)pg.rotateY(rot);pg.translate(x,y,z);
    put('metal',pg,r%2?0x17354d:0x1b3d58);
    const fg=new THREE.BoxGeometry(pw+.08,.045,rowGap*.82);
    fg.rotateX(tilt);fg.translate(px,roofTop+.255,zc);
    if(rot)fg.rotateY(rot);fg.translate(x,y,z);
    put('solid',fg,0x9aa3a8);
    for(const lx of [-pw*.32,pw*.32]){
     const leg=new THREE.BoxGeometry(.06,.26,.06);
     leg.translate(px+lx,roofTop+.13,zc);
     if(rot)leg.rotateY(rot);leg.translate(x,y,z);
     put('metal',leg,0x5a6267);
    }
   }
  }
  // ---------- architectural trim: plinth, belt courses, cornice, pilasters/fins, balconies, awnings & AC units ----------
  {
   const streetDetail=opts.units!==false&&h>=4.0;
   const shellTrim=!resiHouse&&h>=5.5&&(opts.units!==false||family==='glass'||family==='office');
   if(streetDetail||shellTrim){
    const c=new THREE.Color(tint);
    const dark=c.clone().multiplyScalar(.70).getHex();
    const midC=c.clone().multiplyScalar(.85).getHex();
    const lite=c.clone().lerp(new THREE.Color(0xffffff),.26).getHex();
    const loc=(bucket,geo,hex)=>{if(rot)geo.rotateY(rot);geo.translate(x,y,z);put(bucket,geo,hex);};
    const floorH=family==='glass'?4.2:family==='resid'?3.05:family==='office'?3.7:4.4;
    const floors=Math.max(1,Math.floor(h/floorH));
    // street-level glazed shopfront + signboards replace awnings on street retail blocks
    let hasShop=false,shopPh=.36,shopH=2.45;
    if(streetDetail&&h>=5.0&&rand()<(family==='glass'?.58:family==='resid'?.62:.78)){
     const avail=Math.min(family==='resid'?2.55:2.95,floorH-.22-shopPh);
     if(avail>=1.75){hasShop=true;shopH=avail;}
    }
    if(streetDetail){
     // stone plinth around the ground floor (low bulkhead under shop glazing)
     const ph=hasShop?shopPh:Math.min(1.0,h*.2);
     loc('solid',new THREE.BoxGeometry(w+.16,ph,d+.16).translate(0,ph/2+.01,0),dark);
    }
    if(hasShop){
     const bayW=Math.max(1.75,Math.min(2.35,shopH));
     const bayCount=Math.max(1,Math.min(4,Math.floor((d-.75)/bayW)));
     const bandW=bayCount*bayW;
     const cy=shopPh+.02+shopH/2;
     for(const sx of [-1,1]){
      const bayStart=Math.floor(rand()*(5-bayCount));
      const sf=stripGeo(bandW,shopH,bayStart,bayCount);sf.rotateY(sx*Math.PI/2);
      inBuilding('storefront',sf,sx*(w/2+.105),cy,0);
      // slim lintel above the glazing and dark base rail
      inBuilding('solid',new THREE.BoxGeometry(.16,.1,bandW+.18),sx*(w/2+.085),shopPh+.02+shopH+.05,0,0x262d31);
      inBuilding('solid',new THREE.BoxGeometry(.14,.12,bandW+.16),sx*(w/2+.078),shopPh+.03,0,0x20262a);
      // one signboard per shop bay, drawn from the shared atlas
      const signH=Math.min(.88,Math.max(.6,bayW*.37));
      const zStart=-(bayCount-1)*bayW/2;
      for(let b=0;b<bayCount;b++){
       const si=Math.floor(rand()*SHOP_LIST.length),col=si%4,row=Math.floor(si/4);
       const sw=Math.min(bayW*.86,signH*2),sh=sw/2;
       const sy=shopPh+.02+shopH+.16+sh/2;
       if(sy+sh/2>h-.4)continue;
       const sz=zStart+b*bayW;
       inBuilding('metal',new THREE.BoxGeometry(.1,sh+.12,sw+.14),sx*(w/2+.12),sy,sz,0x182226);
       const sg=atlasGeo(sw,sh,4,8,col,row);sg.rotateY(sx*Math.PI/2);
       inBuilding('signs',sg,sx*(w/2+.185),sy,sz);
      }
     }
    }
    // vertical blade signs on taller retail / office blocks
    if(streetDetail&&family!=='glass'&&h>=6.6&&d>=6.8&&rand()<.34){
     const vw=.78,vh=1.56;
     const vi=Math.floor(rand()*VERT_SIGNS.length),col=vi%2,row=Math.floor(vi/2);
     const vsx=rand()<.5?-1:1;
     const vcz=(rand()-.5)*Math.max(.2,d-vw-2.2);
     let vy=4.9+rand()*1.6;
     if(vy+vh/2>h-.32)vy=h-.34-vh/2;
     const minY=(hasShop?shopPh+shopH+.3:2.35)+vh/2;
     if(vy>=minY){
      const px=vsx*(w/2+.16+vw/2);
      inBuilding('solid',new THREE.BoxGeometry(vw+.06,vh+.06,.12),px,vy,vcz,0x181f23);
      const f1=atlasGeo(vw,vh,2,4,col,row);inBuilding('signsV',f1,px,vy,vcz+.072);
      const f2=atlasGeo(vw,vh,2,4,col,row);f2.rotateY(Math.PI);inBuilding('signsV',f2,px,vy,vcz-.072);
      inBuilding('metal',new THREE.BoxGeometry(.72,.07,.07),vsx*(w/2+.34),vy+vh/2-.14,vcz,0x2b3337);
      inBuilding('metal',new THREE.BoxGeometry(.72,.07,.07),vsx*(w/2+.34),vy-vh/2+.14,vcz,0x2b3337);
     }
    }
    if(shellTrim){
     // overhanging cornice just below the roof cap
     loc('roof',new THREE.BoxGeometry(w+.42,.17,d+.42).translate(0,h-.06,0),midC);
     // belt courses mark every few floors (stopping short of tall glass curtain walls)
     const bandEvery=family==='resid'?3:family==='glass'?5:3;
     const maxBands=lowSpec?2:4;
     let bands=0;
     for(let f=bandEvery;f<floors&&bands<maxBands;f+=bandEvery){
      const by=f*floorH;
      if(by>h-1.1)break;
      loc('solid',new THREE.BoxGeometry(w+.22,.15,d+.22).translate(0,by,0),(family==='glass'&&!clearGlass)?lite:midC);
      bands++;
     }
     // corner pilasters frame the silhouette; glass towers use vertical mullion fins
     if(family==='glass'){
      if(clearGlass){
       // slim dark anodised corner mullions: the see-through glazing atlas already carries the bay grid,
       // so no heavy fins block the view into the occupied floors
       const fin=.16;
       for(const sx of [-1,1])for(const sz of [-1,1])loc('solid',new THREE.BoxGeometry(fin,h-.3,fin).translate(sx*(w/2),h/2+.1,sz*(d/2)),0x2b3942);
      }else{
       const fin=lowSpec?.26:.2;
       for(const sx of [-1,1])for(const sz of [-1,1])loc('metal',new THREE.BoxGeometry(fin,h-.3,fin).translate(sx*(w/2),h/2+.1,sz*(d/2)),lite);
       if(!lowSpec&&h>16){
        for(const sx of [-1,1])for(const q of [-.26,.26])loc('metal',new THREE.BoxGeometry(.14,h-.5,.28).translate(sx*(w/2+.03),h/2+.1,q*d),lite);
        for(const sz of [-1,1])for(const q of [-.26,.26])loc('metal',new THREE.BoxGeometry(.28,h-.5,.14).translate(q*w,h/2+.1,sz*(d/2+.03)),lite);
       }
      }
     }else if(family==='office'){
      const pw=lowSpec?.34:.4;
      for(const sx of [-1,1])for(const sz of [-1,1])loc('solid',new THREE.BoxGeometry(pw,h-.2,pw).translate(sx*(w/2),h/2,sz*(d/2)),midC);
      if(!lowSpec&&d>9&&h>9)for(const sx of [-1,1])loc('solid',new THREE.BoxGeometry(.26,h-.6,.42).translate(sx*(w/2+.02),h/2,0),lite);
     }else if(family==='resid'&&h<22){
      for(const sx of [-1,1])for(const sz of [-1,1])loc('solid',new THREE.BoxGeometry(.3,h-.2,.3).translate(sx*(w/2),h/2,sz*(d/2)),midC);
     }
    }
    if(streetDetail&&!hasShop&&family==='resid'&&h>=6.2&&h<26&&rand()<(lowSpec?.2:.4)){
     // apartment balconies with solid parapet panels on the street-facing elevations
     const bays=[];
     for(let bz=-d/2+1.7;bz<=d/2-1.7;bz+=2.85)if(rand()<.62)bays.push(bz);
     const chosen=bays.slice(0,lowSpec?2:3);
     if(chosen.length){
      const nFloors=Math.min(floors-1,lowSpec?2:3);
      const start=1+Math.floor(rand()*Math.max(1,floors-nFloors-1));
      const bw=lowSpec?.66:.84;
      for(let fi=start;fi<start+nFloors;fi++){
       const by=fi*floorH+.06;
       if(by+1.2>h-.35)break;
       for(const bz of chosen)for(const sx of [-1,1]){
        loc('concrete',new THREE.BoxGeometry(bw,.11,1.72).translate(sx*(w/2+bw/2-.03),by,bz),0xd2ccc0);
        loc('metal',new THREE.BoxGeometry(.06,.86,1.72).translate(sx*(w/2+bw-.08),by+.5,bz),0x6f787c);
        loc('metal',new THREE.BoxGeometry(.07,.07,1.78).translate(sx*(w/2+bw-.08),by+.95,bz),0x3f474b);
        loc('metal',new THREE.BoxGeometry(bw,.86,.06).translate(sx*(w/2+bw/2-.03),by+.5,bz-1.72/2),0x6f787c);
        loc('metal',new THREE.BoxGeometry(bw,.86,.06).translate(sx*(w/2+bw/2-.03),by+.5,bz+1.72/2),0x6f787c);
       }
      }
     }
    }
    if(streetDetail&&(!lowSpec||h<12)){
     // sidewalk shop awnings / flat canopies over the ground floor
     const aw=family==='resid'?(rand()<.34?.8:.3):(rand()<.62?.8:.42);
     if(!hasShop&&rand()<aw){
      const AWN=[0x8f3b32,0x2f6472,0x3c6b4f,0xb58a3a,0x6d4b7a,0x2e3f58];
      const col=AWN[Math.floor(rand()*AWN.length)],creamy=0xe6ddc6;
      const segs=Math.max(1,Math.round(d/(lowSpec?9:6.4)));
      const segL=d/segs;
      const cy=Math.min(h-.8,2.62+rand()*.34);
      for(let sgi=0;sgi<segs;sgi++){
       const cz=-d/2+segL*(sgi+.5);
       for(const sx of [-1,1]){
        const out=.82,pg=new THREE.BoxGeometry(out,.075,segL-.3);
        pg.rotateZ(-sx*.17);pg.translate(sx*(w/2+out*.5-.02),cy,cz);loc('solid',pg,sgi%2?creamy:col);
        // valance strip along the outer edge
        loc('solid',new THREE.BoxGeometry(.06,.22,segL-.3).translate(sx*(w/2+out-.11),cy-.13,cz),sgi%2?col:creamy);
       }
      }
     }
     // wall-mounted AC condensers on older residential blocks
     if(family==='resid'&&h<16&&rand()<(lowSpec?.22:.5)){
      const n=lowSpec?1:2+Math.floor(rand()*3);
      for(let k=0;k<n;k++){
       const sx=rand()<.5?-1:1,sz=(rand()-.5)*Math.max(.2,d-1.8);
       const fy=1+Math.floor(rand()*Math.max(1,floors-1));
       const ay=fy*floorH+1.55;
       if(ay+ .3>h-.4)continue;
       loc('solid',new THREE.BoxGeometry(.4,.42,.62).translate(sx*(w/2+.18),ay,sz),0xb4b2a6);
       loc('metal',new THREE.BoxGeometry(.03,.3,.45).translate(sx*(w/2+.39),ay,sz),0x4b5255);
      }
     }
    }
   }
  }
  // ---------- fire escapes on older masonry walk-ups ----------
  if(!lowSpec&&!resiHouse&&!hasTier&&(family==='resid'||family==='office')&&h>=10.2&&h<=27&&opts.units!==false&&!opts.crown&&rand()<.30){
   const fh=family==='resid'?3.05:3.7;
   const totalFloors=Math.floor(h/fh);
   const flights=Math.min(lowSpec?1:totalFloors-1,2+Math.floor(rand()*2));
   if(flights>=1&&totalFloors>=2){
    const sx=rand()<.5?-1:1;
    const pw=1.62,pd=.72,fz0=(rand()-.5)*Math.max(.2,d-2.8);
    const startF=Math.max(1,1+Math.floor(rand()*Math.max(1,totalFloors-flights-1)));
    const iron=0x2a3034,deck=0x353c40;
    for(let fi=0;fi<flights;fi++){
     const fy=(startF+fi)*fh+.16;
     if(fy+1.05>h-.35)break;
     // grated landing deck + perimeter railings
     inBuilding('metal',new THREE.BoxGeometry(pd,.055,pw),sx*(w/2+pd/2-.02),fy,fz0,deck);
     const rx2=sx*(w/2+pd-.05);
     inBuilding('metal',new THREE.BoxGeometry(.045,.045,pw),rx2,fy+.98,fz0,iron);
     inBuilding('metal',new THREE.BoxGeometry(.045,.045,pw),rx2,fy+.52,fz0,iron);
     for(let k=0;k<6;k++){
      const zk=fz0-pw/2+k*pw/5;
      inBuilding('metal',new THREE.BoxGeometry(.032,.98,.032),rx2,fy+.49,zk,iron);
     }
     for(const zz of [fz0-pw/2+.03,fz0+pw/2-.03])inBuilding('metal',new THREE.BoxGeometry(pd,.045,.045),sx*(w/2+pd/2-.02),fy+.98,zz,iron);
     // diagonal stair run connecting this landing to the one above
     if(fi<flights-1){
      const zA=fz0-pw*.4,zB=fz0+pw*.4,zm=(zA+zB)/2,dy=fh;
      const len=Math.hypot(dy,zB-zA),ang=Math.atan2(dy,zB-zA);
      const sxm=sx*(w/2+pd*.42);
      const stringer=new THREE.BoxGeometry(.56,.06,len);
      stringer.rotateX(-ang);
      inBuilding('metal',stringer,sxm,fy+dy/2,zm,deck);
      const rail=new THREE.BoxGeometry(.035,.035,len);
      rail.rotateX(-ang);
      inBuilding('metal',rail,sxm-.29,fy+dy/2+.55,zm,iron);
      // a few visible treads along the flight
      for(let k=1;k<=3;k++){
       const tt=k/4;
       const tg=new THREE.BoxGeometry(.58,.045,.22);
       tg.rotateX(-ang);
       inBuilding('metal',tg,sxm,fy+dy*tt,zm+(zB-zA)*(tt-.5),iron);
      }
     }
    }
   }
  }

  // ---------- flat-roof character: parapet rails, antenna masts & satellite dishes ----------
  if(!lowSpec&&!resiHouse&&opts.units!==false&&!opts.crown&&h>=5.5){
   const roofTop=h+.55;
   // low parapet lip turns the flat roof cap into a finished roofline on residential & office blocks
   if((family==='resid'||family==='office')&&w>=5&&d>=5&&rand()<.55){
    const ph=.34,pt=.16;
    inBuilding('solid',new THREE.BoxGeometry(w+.2,ph,pt),0,roofTop+ph/2,d/2 - pt/2,0xe2dccf);
    inBuilding('solid',new THREE.BoxGeometry(w+.2,ph,pt),0,roofTop+ph/2,-d/2 + pt/2,0xe2dccf);
    inBuilding('solid',new THREE.BoxGeometry(pt,ph,d+.2),w/2 - pt/2,roofTop+ph/2,0,0xe2dccf);
    inBuilding('solid',new THREE.BoxGeometry(pt,ph,d+.2),-w/2 + pt/2,roofTop+ph/2,0,0xe2dccf);
   }
   // roof-mounted TV aerials on mid-rise blocks
   if((family==='resid'||family==='office'||family==='glass')&&h>=8&&rand()<.34){
    const ax=(rand()-.5)*Math.max(.1,w-1.7),az=(rand()-.5)*Math.max(.1,d-1.7);
    const ah=1.7+rand()*2.7;
    inBuilding('metal',new THREE.CylinderGeometry(.032,.055,ah,6),ax,roofTop+ah/2,az,0x545b5f);
    const cross=new THREE.BoxGeometry(.95,.035,.035);
    inBuilding('metal',cross,ax,roofTop+ah*.72,az,0x666d71);
    const cross2=new THREE.BoxGeometry(.62,.03,.03);
    inBuilding('metal',cross2,ax,roofTop+ah*.88,az,0x666d71);
    const cross3=new THREE.BoxGeometry(.34,.03,.03);
    inBuilding('metal',cross3,ax,roofTop+ah*.98,az,0x666d71);
    inBuilding('glow',new THREE.SphereGeometry(.075,6,5),ax,roofTop+ah+.05,az,0xff4f3d);
   }
   // rooftop satellite dish on some apartments
   if(family==='resid'&&h>=7&&rand()<.26){
    const dx2=(rand()-.5)*Math.max(.1,w-1.9),dz2=(rand()-.5)*Math.max(.1,d-1.9);
    const dish=new THREE.SphereGeometry(.46,10,6,0,Math.PI*2,0,Math.PI*.44);
    dish.rotateX(-1.02);dish.translate(dx2,roofTop+.58,dz2);
    inBuilding('solid',dish,0,0,0,0xcfd3cf);
    inBuilding('metal',new THREE.CylinderGeometry(.028,.04,.52,6),dx2,roofTop+.26,dz2,0x4b5256);
    inBuilding('metal',new THREE.CylinderGeometry(.016,.016,.42,5),dx2+.06,roofTop+.62,dz2+.05,0x545b5f);
   }
   // rooftop clotheslines / solar water panels on low apartments
   if(family==='resid'&&h>=6&&h<22&&rand()<.24){
    const pw2=Math.min(2.6,w*.34),pd2=Math.min(1.3,d*.24);
    const px2=(rand()-.5)*Math.max(.1,w-pw2-1.0),pz2=(rand()-.5)*Math.max(.1,d-pd2-1.0);
    const panel=new THREE.BoxGeometry(pw2,.09,pd2);
    panel.rotateX(-.42);panel.translate(px2,roofTop+.42,pz2);
    inBuilding('glass',panel,0,0,0,0x33424c);
    for(const ox of [-pw2*.34,pw2*.34]){
     inBuilding('metal',new THREE.BoxGeometry(.07,.42,.07),px2+ox,roofTop+.21,pz2-pd2*.36,0x4d5559);
     inBuilding('metal',new THREE.BoxGeometry(.07,.62,.07),px2+ox,roofTop+.31,pz2+pd2*.36,0x4d5559);
    }
   }
  }

  // ---------- rooftop hero billboards facing the boulevard ----------
  if(!resiHouse&&!hasTier&&opts.units!==false&&!opts.crown&&h>=8&&h<=27&&d>=9.2&&rand()<.12){
   const bw=Math.min(d-1.6,7.4),bh=bw*.5;
   const bsx=rand()<.5?-1:1;
   const bx=bsx*(w/2-.9);
   const roofTop=h+.55;
   const by=roofTop+1.4+bh/2;
   const bi=Math.floor(rand()*BILL_LIST.length),col=bi%2,row=Math.floor(bi/2);
   inBuilding('metal',new THREE.BoxGeometry(.22,bh+.26,bw+.28),bx,by,0,0x252d31);
   for(const lz of [-bw*.32,bw*.32])inBuilding('metal',new THREE.BoxGeometry(.16,1.75,.16),bx,roofTop+.875,lz,0x394348);
   inBuilding('metal',new THREE.BoxGeometry(.14,.14,bw*.72),bx,roofTop+1.3,0,0x394348);
   inBuilding('metal',new THREE.BoxGeometry(.18,.14,bw+.3),bx,by+bh/2+.14,0,0x252d31);
   // printed vinyl face toward the street
   const face=atlasGeo(bw,bh,2,6,col,row);face.rotateY(bsx*Math.PI/2);
   inBuilding('billboards',face,bx+bsx*.122,by,0);
  }
  // ---------- painted side-wall murals ----------
  if(opts.units!==false&&!opts.crown&&w>=6.4&&h>=5.6&&rand()<.1){
   const mW=Math.min(w*.62,h*.62,6.2);
   if(mW>=3.2){
    const msx=rand()<.5?-1:1;
    const mi=Math.floor(rand()*4),col=mi%2,row=Math.floor(mi/2);
    const my=Math.min(h-1.0-mW/2,1.2+mW/2+rand()*.5);
    if(my-mW/2>=.35){
     const lx=(rand()-.5)*Math.max(.1,w-mW-.7);
     const mg=atlasGeo(mW,mW,2,2,col,row);
     if(msx<0)mg.rotateY(Math.PI);
     inBuilding('murals',mg,lx,my,msx*(d/2+.05));
    }
   }
  }
  if(opts.spire){
   cyl('metal',.18,.36,opts.spire,6,x,y+h+opts.spire/2,z,opts.spireColor||0x9aa3aa);
  }
  if(collider){addBoxCollider(x,z,w/2,d/2,rot);reserve(x,z,w/2,d/2,rot);}
  return h;
 }
 const signLits=[];
 function addSignPlane(x,y,z,w,h,tex,ry=0,rx=0,opts={}){
  const mat=new THREE.MeshStandardMaterial({map:tex,transparent:!!opts.transparent,alphaTest:opts.alphaTest||0,roughness:.62,metalness:.08,side:opts.double?THREE.DoubleSide:THREE.FrontSide});
  if(opts.glow){mat.emissive=new THREE.Color(0xffffff);mat.emissiveMap=tex;mat.emissiveIntensity=opts.glow;signLits.push(mat);}
  const m=new THREE.Mesh(new THREE.PlaneGeometry(w,h),mat);
  m.position.set(x,y,z);m.rotation.order='YXZ';m.rotation.y=ry;m.rotation.x=rx;
  m.castShadow=false;m.receiveShadow=false;staticRoot.add(m);return m;
 }
 function signBoardSmall(x,y,z,text,color=0x2f6f8f,w=6,h=1.4,ry=0,opts={}){
  const col='#'+new THREE.Color(color).getHexString();
  const tex=canvasTex(512,128,(g,cw,ch)=>{
   g.fillStyle='#132a33';g.fillRect(0,0,cw,ch);
   g.strokeStyle=col;g.lineWidth=8;g.strokeRect(7,7,cw-14,ch-14);
   g.fillStyle='#f6f0e1';g.textAlign='center';g.textBaseline='middle';
   const maxW=cw-52;let fs=62;
   const setF=()=>{g.font=`800 ${fs}px Outfit, Arial, sans-serif`;};
   setF();const tw=g.measureText(text).width;
   if(tw>maxW){fs=Math.max(24,Math.floor(62*maxW/tw));setF();}
   g.fillText(text,cw/2,ch/2+4);
  });
  return addSignPlane(x,y,z,w,h,tex,ry,0,{double:true,glow:opts.glow!==undefined?opts.glow:1.0});
 }
 const GS=(x,z)=>groundHeight(x,z);

 // paved plazas & aprons (fixed-height slabs; roads still take priority in surfaceInfo)
 addSlab(-362,338,54,38,6.15,'airport');
 addSlab(-38,268.5,39,24.5,6.45,'concrete');
 addSlab(215,-198,47,39,6.65,'concrete');
 addSlab(-188,74,30,12,6.55,'concrete');
 addSlab(-290,604,60,23,5.15,'concrete');

 // ---------- LAX — runways, horseshoe terminal loop, Theme Building & tower ----------
 {
  const ay=6.15;
  // apron slab
  box('concrete',106,.32,76,-362,ay-.16,338,0x9c9c96);
  // two parallel runways
  for(const rz of [311,327]){
   const g=new THREE.PlaneGeometry(13,80,1,1);g.rotateX(-Math.PI/2);g.rotateY(Math.PI/2);
   scaledUV(g,1,5.2);
   g.translate(-373,ay+.045,rz);put('runway',g,0xffffff);
   // blast pads & edges
   box('concrete',80,.12,1.1,-373,ay+.02,rz-7.0,0xd7d4c8);
   box('concrete',80,.12,1.1,-373,ay+.02,rz+7.0,0xd7d4c8);
  }
  // taxiways
  for(const tz of [319,336]){
   const g=new THREE.PlaneGeometry(4.5,88,1,1);g.rotateX(-Math.PI/2);g.rotateY(Math.PI/2);
   scaledUV(g,1,4);g.translate(-372,ay+.035,tz);put('runway',g,0xd9d8d0);
  }
  // taxiway connectors
  for(const tx of [-400,-380,-358,-338]){
   const g=new THREE.PlaneGeometry(5,34,1,1);g.rotateX(-Math.PI/2);
   scaledUV(g,1,3);g.translate(tx,ay+.034,323);put('runway',g,0xd9d8d0);
  }
  // runway edge lights
  for(const rz of [303.2,318.8,319.2,334.8]){
   for(let x=-410;x<=-336;x+=9.2)box('glow',.26,.26,.26,x,ay+.2,rz,0xfff2c8);
  }
  for(let z=305;z<=333;z+=7)for(const x of [-412.5,-333.5])box('glow',.28,.28,.28,x,ay+.2,z,0xff5a4a);
  // terminal building & concourses
  addBuilding(-362,ay,370.5,46,6.5,9,'glass',0xd3e2ea,0,true,{units:false});
  addBuilding(-387,ay,369,9,8,7.5,'office',0xdfd7c8,.18,true,{units:false});
  addBuilding(-337,ay,369,9,8,7.5,'office',0xdfd7c8,-.18,true,{units:false});
  // terminal canopy
  box('concrete',50,.5,4.2,-362,ay+6.2,366.4,0xd8d5cb);
  // Theme Building — saucer on arched legs
  {
   const tx=-350,tz=349.5,by=ay;
   cyl('concrete',2.0,2.9,10.5,12,tx,by+5.25,tz,0xe9e2d4);
   for(let k=0;k<4;k++){
    const a=k*Math.PI/2+.4;
    tubeBetween('concrete',tx+Math.cos(a)*7.6,by+.2,tz+Math.sin(a)*6.2,tx+Math.cos(a)*2.2,by+9.2,tz+Math.sin(a)*1.8,.34,0xe4dccd,6);
   }
   const saucer=new THREE.CylinderGeometry(6.2,3.6,1.5,28,1,false);saucer.scale(1,.9,.82);saucer.translate(tx,by+11.4,tz);
   put('concrete',saucer,0xece5d6);
   const ring=new THREE.TorusGeometry(5.9,.42,6,28);ring.rotateX(Math.PI/2);ring.scale(1,1,.82);ring.translate(tx,by+11.2,tz);
   put('glow',ring,0xffd9a0);
   cyl('concrete',.2,.6,3.2,6,tx,by+13.8,tz,0xd8d0c0);
   addCircleCollider(tx,tz,4.6);
  }
  // control tower
  {
   const tx=-404,tz=343;
   box('concrete',3.2,17,3.2,tx,ay+8.5,tz,0xd9d4c6,0);
   const cab=new THREE.CylinderGeometry(3.4,2.4,3.2,12,1,false);cab.translate(tx,ay+18.4,tz);put('glass',cab,0xd7e8f0);
   cyl('concrete',3.8,.6,1.1,12,tx,ay+20.6,tz,0xc9c3b5);
   addCircleCollider(tx,tz,2.4);
  }
  // parked airliner (simple original wide-body)
  {
   const px=-402,pz=368,py=ay+.2,yaw=.15,sc=1.0;
   const M=new THREE.Matrix4().compose(new THREE.Vector3(px,py,pz),new THREE.Quaternion().setFromEuler(new THREE.Euler(0,yaw,0)),new THREE.Vector3(sc,sc,sc));
   const addPart=(g,hex,bucket='solid')=>{g.applyMatrix4(M);put(bucket,g,hex);};
   const fus=new THREE.CylinderGeometry(1.05,1.05,15,10,1,false);fus.rotateX(Math.PI/2);fus.translate(0,2.0,0);addPart(fus,0xf1f2f0);
   const nose=new THREE.SphereGeometry(1.05,10,8);nose.scale(1,1,1.7);nose.translate(0,2.0,7.5);addPart(nose,0xf1f2f0);
   const tailCone=new THREE.CylinderGeometry(.35,1.05,4,10,1,false);tailCone.rotateX(Math.PI/2);tailCone.translate(0,2.5,-9.2);addPart(tailCone,0xf1f2f0);
   const wing=new THREE.BoxGeometry(16.5,.28,3.0);wing.translate(0,1.25,-.8);addPart(wing,0xdde3e6);
   const wing2=new THREE.BoxGeometry(5.6,.22,1.8);wing2.translate(0,2.2,-7.6);addPart(wing2,0xdde3e6);
   const fin=new THREE.BoxGeometry(.28,3.6,2.6);fin.translate(0,4.3,-8.2);addPart(fin,0xc8443c);
   for(const ex of [-4.2,4.2]){
    const eng=new THREE.CylinderGeometry(.8,.72,2.8,8);eng.rotateX(Math.PI/2);eng.translate(ex,1.0,-.2);addPart(eng,0xb8c0c6);
   }
   for(const ex of [-1.0,1.0]){const win=new THREE.BoxGeometry(.55,.34,11);win.translate(ex,2.35,2.2);addPart(win,0x24343f,'glow');}
   // boarding stairs / tug
   box('solid',2.4,1.6,3.4,-391,ay+.8,361,0xe0b63c,0);
   addCircleCollider(px,pz,6.5);
  }
  // LAX gateway sign across Century Blvd
  const laxTex=canvasTex(768,176,(g,w,h)=>{
   g.fillStyle='#f4f1e8';g.fillRect(0,0,w,h);
   g.fillStyle='#17384f';g.fillRect(0,h-18,w,18);g.fillRect(0,0,w,10);
   g.fillStyle='#17384f';g.font='900 100px Outfit, Arial Black, sans-serif';g.textAlign='center';g.textBaseline='middle';g.fillText('LAX',w/2,h/2-8);
   g.fillStyle='#b78a36';g.font='700 30px Outfit, Arial, sans-serif';g.fillText('LOS ANGELES INTERNATIONAL  ·  WORLD WAY',w/2,h-36,w-70);
  });
  {
   const lx=-298,lz=296,gy=Math.min(GS(lx,287.4),GS(lx,304.6))-.1;
   for(const pz of [287.4,304.6]){
    box('concrete',1.1,.5,1.6,lx,gy+.25,pz,0xc9c5b9);
    cyl('metal',.28,.36,9.4,8,lx,gy+4.7,pz,0x3d5563);
    addCircleCollider(lx,pz,.7);reserve(lx,pz,1.2,1.2,0);
   }
   box('metal',.55,.6,18.4,lx,gy+9.5,lz,0x3d5563);
   addSignPlane(lx,gy+9.0,lz,17.4,4.1,laxTex,Math.PI/2,0,{double:true});
  }
 }

// ---------- Santa Monica Pier: arch sign, Pacific Park wheel & coaster ----------
 const PAD=Object.fromEntries(FLAT_PADS.map(p=>[p.id,p]));
 let ferrisWheel=null;
 {
  // arch over pier approach
  const pierY=4.35;
  for(const side of [-1,1]){box('metal',.5,10.8,.5,-472,1.0+5.4,55.2+side*6.4,0x2f6f8f);reserve(-472,55.2+side*6.4,1.1,1.1,0);}
  box('metal',.6,.6,13.6,-472,11.4,55.2,0x2f6f8f);
  const archTex=canvasTex(768,192,(g,w,h)=>{
   const gr=g.createLinearGradient(0,0,0,h);gr.addColorStop(0,'#1d5f86');gr.addColorStop(1,'#164866');
   g.fillStyle=gr;g.fillRect(0,0,w,h);
   g.strokeStyle='#f3e8cf';g.lineWidth=8;g.strokeRect(8,8,w-16,h-16);
   g.fillStyle='#f7f1e2';g.font='900 86px Outfit, Arial Black, sans-serif';g.textAlign='center';g.textBaseline='middle';
   g.fillText('SANTA MONICA',w/2,h/2-22);
   g.fillStyle='#e8c777';g.font='700 46px Outfit, Arial, sans-serif';g.fillText('PACIFIC PARK · PIER',w/2,h/2+52);
  });
  addSignPlane(-471.6,11.0,55.2,12.8,3.2,archTex,Math.PI/2,0,{double:true});
  // amusement deck south of the pier
  box('wood',36,.6,20,-506,3.82,66,0x8f7250);
  for(let x=-522;x<=-490;x+=6.4)for(let z=57;z<=75;z+=6)cyl('wood',.28,.34,9.8,6,x,3.6-4.6,z,0x6c5238);
  // roller coaster (closed loop tube + supports)
  {
   const cPts=[[-519,6.6,62],[-519,11,69],[-511,13,73],[-500,10.5,72],[-493,7.2,66],[-497,6.2,60.5],[-508,6.5,58.5],[-516,6.3,60]].map(p=>new THREE.Vector3(...p));
   const curve=new THREE.CatmullRomCurve3(cPts,true,'catmullrom',.4);
   const tg=new THREE.TubeGeometry(curve,110,.24,6,true);
   put('solid',tg,0xd44a3a);
   // second rail
   const tg2=new THREE.TubeGeometry(curve,110,.14,5,true);tg2.translate(0,.42,0);put('solid',tg2,0xe8c26a);
   for(let k=0;k<12;k++){const p=curve.getPoint(k/12);const base=3.4;const h=p.y-base;if(h>0.5)box('metal',.22,h,.22,p.x,p.y-h/2,p.z,0x9a4c3c);}
  }
  // ferris wheel — animated group
  {
   const wx=-506,wz=72,wy=3.9+9.4,R=7.6;
   // static A-frame supports
   for(const sx of [-.85,.85]){
    tubeBetween('metal',wx+sx*1.4,4.1,wz-2.2,wx+sx*.5,wy,wz,.24,0xd7dde0,6);
    tubeBetween('metal',wx+sx*1.4,4.1,wz+2.2,wx+sx*.5,wy,wz,.24,0xd7dde0,6);
   }
   cyl('metal',1.0,1.0,2.4,12,wx,wy,wz,0xbfc7cc);
   const parts=[],bulbs=[];
   const addG=(g,hex,arr=parts)=>{tintGeo(g,hex);arr.push(g);return g;};
   const rim=new THREE.TorusGeometry(R,.24,7,42);rim.rotateY(Math.PI/2);addG(rim,0xe8e2d4);
   const rim2=new THREE.TorusGeometry(R*.62,.12,5,32);rim2.rotateY(Math.PI/2);addG(rim2,0xd9d2c2);
   for(let k=0;k<8;k++){
    const a=k*Math.PI/4;
    const sp=new THREE.CylinderGeometry(.09,.09,R,5);sp.translate(0,R/2,0);sp.rotateX(a);
    addG(sp,0xdcd6c8);
    // gondola
    const gx=(k%2===0?1:-1)*1.15, gy=Math.cos(a)*R*.98, gz=Math.sin(a)*R*.98;
    const col=[0xe2574c,0x3f8fb5,0xe8b64a,0x4fa56f][k%4];
    const cab=new THREE.BoxGeometry(2.1,1.5,1.5);cab.translate(gx,gy-.6,gz);addG(cab,col);
    const roof=new THREE.ConeGeometry(1.25,.7,4);roof.rotateY(Math.PI/4);roof.scale(1,1,.72);roof.translate(gx,gy+.48,gz);addG(roof,0xf4ecd9);
    // bulbs on rim
    const bl=new THREE.SphereGeometry(.2,5,4);bl.translate(0,Math.cos(a+Math.PI/8)*R,Math.sin(a+Math.PI/8)*R);addG(bl,0xffe6a8,bulbs);
   }
   for(let k=0;k<16;k++){
    const a=k*Math.PI/8;const bl=new THREE.SphereGeometry(.22,5,4);bl.translate(0,Math.cos(a)*R,Math.sin(a)*R);addG(bl,k%2?0xffd88a:0xff8f7a,bulbs);
   }
   ferrisWheel=new THREE.Group();ferrisWheel.position.set(wx,wy,wz);ferrisWheel.name='la-ferris-wheel';
   const wheelMesh=new THREE.Mesh(mergeGeometries(parts,false),new THREE.MeshStandardMaterial({vertexColors:true,roughness:.6,metalness:.2,envMapIntensity:.4}));
   wheelMesh.castShadow=true;wheelMesh.frustumCulled=false;
   const bulbMesh=new THREE.Mesh(mergeGeometries(bulbs,false),new THREE.MeshBasicMaterial({vertexColors:true,toneMapped:true}));
   bulbMesh.frustumCulled=false;
   ferrisWheel.add(wheelMesh,bulbMesh);
   dynRoot.add(ferrisWheel);
  }
 }

 // ---------- Beach life: lifeguard towers, umbrellas & surf boards ----------
 {
  const towers=[[-455,-55,0xf2b6a0],[-449,112,0x9fd0e0],[-452,205,0xf2d48a],[-441,404,0xf0a98f],[-419,462,0x9fd0b0],[122,591,0xf2c48a],[216,594,0xf2a6a0]];
  const count=lowSpec?5:towers.length;
  for(let i=0;i<count;i++){
   const [x,z,col]=towers[i],gy=GS(x,z);
   box('solid',3.2,.3,2.8,x,gy+2.1,z,col);
   for(const [ox,oz] of [[-1.2,-1.0],[1.2,-1.0],[-1.2,1.0],[1.2,1.0]])box('wood',.22,2.1,.22,x+ox,gy+1.05,z+oz,0x7a6248);
   box('solid',2.5,1.9,2.2,x,gy+3.2,z,0xf6f1e4);
   const roof=new THREE.ConeGeometry(2.5,.95,4);roof.rotateY(Math.PI/4);roof.scale(1.05,1,.9);roof.translate(x,gy+4.65,z);put('solid',roof,col);
   box('glass',2.0,.8,.08,x,gy+3.4,z+1.13,0x39525e);
   box('solid',1.5,.14,1.0,x,gy+2.3,z+2.3,0xe8b64a);
   addBoxCollider(x,z,1.7,1.6,0);
  }
  // beach umbrellas
  const umbCols=[0xe2574c,0x3f8fb5,0xe8b64a,0x4fa56f,0xf28d5a];
  const spots=[[-446,40],[-441,75],[-447,145],[-450,235],[-444,360],[-436,432],[-405,486],[60,587],[150,592],[250,594],[320,604]];
  for(let i=0;i<spots.length;i++){
   const [x,z]=spots[i],gy=GS(x,z);if(beachAmount(x,z,gy)<.15)continue;
   cyl('metal',.06,.06,2.4,5,x,gy+1.2,z,0xd9d4c8);
   const cone=new THREE.ConeGeometry(1.7,.75,8);cone.translate(x,gy+2.55,z);put('solid',cone,umbCols[i%umbCols.length]);
  }
 }

 // ---------- Venice sign, skate bowl & boardwalk ----------
 {
  // VENICE arch across PCH near Venice Blvd (PCH runs N-S here)
  const py=GS(-444,162)+0.24;
  for(const s of [-1,1]){cyl('metal',.3,.36,8.6,8,-444+s*9.2,py+4.3,162,0x2b5f7e);reserve(-444+s*9.2,162,1.1,1.1,0);}
  box('metal',19.4,.5,.5,-444,py+8.6,162,0x2b5f7e);
  const vTex=canvasTex(768,160,(g,w,h)=>{
   g.fillStyle='#163c56';g.fillRect(0,0,w,h);
   g.strokeStyle='#f4ecd9';g.lineWidth=8;g.strokeRect(8,8,w-16,h-16);
   g.fillStyle='#f8f2e3';g.font='900 104px Outfit, Arial Black, sans-serif';g.textAlign='center';g.textBaseline='middle';
   g.fillText('VENICE',w/2,h/2+4);
   g.fillStyle='#e1836d';g.font='600 26px Outfit, Arial, sans-serif';g.fillText('BEACH · CANALS · ABBOT KINNEY',w/2,h-26,w-70);
  });
  addSignPlane(-444,py+8.4,162,16,3.2,vTex,0,0,{double:true});
  // skate plaza on the sand
  const sx=-449,sz=182,sy=GS(sx,sz);
  addSlab(sx,sz,10,7,sy+.04,'concrete');
  box('concrete',20,.12,14,sx,sy+.02,sz,0xb9b7b0);
  // bowls & quarter pipes
  const bowl=new THREE.CylinderGeometry(5.2,4.2,1.6,24,1,true);bowl.translate(sx-3.5,sy-.55,sz);
  put('concrete',bowl,0x8e908c);addCircleCollider(sx-3.5,sz,4.6);
  box('concrete',6.5,.5,5.0,sx+5.5,sy+.55,sz-2,0xa4a6a0,0,0,.5);
  box('concrete',5.0,.5,6.0,sx+5.8,sy+.55,sz+3.4,0xa4a6a0,0,.45,.25);
  box('solid',7.5,.5,1.4,sx+5.4,sy+1.6,sz-4.6,0x4b8fae,0,0,.55);
  signBoardSmall(sx+5.5,sy+3.4,sz,'VENICE SKATE',0xd95c4a);
 }

 // ---------- Malibu gateway sign, Palos Verdes lighthouse ----------
 {
  const signX=-484,signZ=-498,gy=GS(signX,signZ);
  for(const dx of [-6.8,6.8]){box('wood',.5,6.4,.5,signX+dx,gy+3.2,signZ,0x5f4a33);reserve(signX+dx,signZ,1.2,1.2,0);}
  const laTex=canvasTex(768,192,(g,w,h)=>{
   g.fillStyle='#173a2f';g.fillRect(0,0,w,h);
   g.strokeStyle='#eadfc4';g.lineWidth=8;g.strokeRect(8,8,w-16,h-16);
   g.fillStyle='#faf3df';g.font='900 86px Outfit, Arial Black, sans-serif';g.textAlign='center';g.textBaseline='middle';
   g.fillText('LOS ANGELES',w/2,h/2-20);
   g.fillStyle='#e8c777';g.font='600 38px Outfit, Arial, sans-serif';g.fillText('MALIBU · SANTA MONICA · DOWNTOWN · LONG BEACH',w/2,h/2+48,w-60);
  });
  addSignPlane(signX,gy+5.3,signZ,16,4,laTex,Math.PI,0,{double:true});
  // Point Vicente lighthouse on the Palos Verdes cliffs
  const lp=PAD.lighthouse,ly=lp.y, lx=-512,lz=512;
  box('concrete',22,.25,18,lx,ly+.05,lz,0xcbc4b4);
  for(let k=0;k<3;k++){const r=4.4-k*.75;cyl('concrete',r,r+ .25,4.2,18,lx,ly+.3+k*4.0,lz,k===0?0xf1ede2:0xf6f2e9);}
  cyl('glass',2.4,2.4,2.0,14,lx,ly+12.9,lz,0xbfe0ea);
  cyl('solid',1.9,2.9,1.4,14,lx,ly+14.6,lz,0x232e34);
  cyl('metal',.25,.5,1.3,8,lx,ly+15.9,lz,0xd7d2c4);
  // gallery railing
  for(let k=0;k<12;k++){const a=k*Math.PI/6;box('metal',.1,.8,.1,lx+Math.cos(a)*3.6,ly+12.0,lz+Math.sin(a)*3.6,0x2e3b42);}
  // keeper's cottage
  addBuilding(lx+12,ly,lz+2,8,6,4.5,'resid',0xe8e2d4,0,true,{units:false,roofTint:0x7a5a4a});
  addCircleCollider(lx,lz,4.6);
  const ptTex=canvasTex(512,128,(g,w,h)=>{
   g.fillStyle='#5a3b2e';g.fillRect(0,0,w,h);g.strokeStyle='#f0e3c8';g.lineWidth=6;g.strokeRect(6,6,w-12,h-12);
   g.fillStyle='#f7eedb';g.font='800 54px Outfit, Arial, sans-serif';g.textAlign='center';g.textBaseline='middle';g.fillText('POINT VICENTE',w/2,h/2+2);
  });
  addSignPlane(lx,ly+16.8,lz,6,1.5,ptTex,0,0,{double:true});
 }

// ---------- Hollywood: hillside sign, Walk of Fame, Capitol tower, theatres ----------
 {
  // HOLLYWOOD sign on the south-facing slope of Mount Lee (visible from the basin)
  const hwX=44,hwZ=-506.5,hwY=GS(hwX,hwZ);
  const holTex=canvasTex(1024,232,(g,w,h)=>{
   g.clearRect(0,0,w,h);
   g.font='900 200px Impact, "Arial Black", Arial, sans-serif';
   g.textAlign='center';g.textBaseline='middle';
   g.lineJoin='round';
   g.strokeStyle='rgba(62,60,54,.85)';g.lineWidth=10;g.strokeText('HOLLYWOOD',w/2,h/2+8,980);
   g.fillStyle='#f6f3ea';g.fillText('HOLLYWOOD',w/2,h/2+8,980);
   // panel seams
   g.fillStyle='rgba(90,88,80,.28)';for(let x=90;x<w;x+=104)g.fillRect(x,h*.16,2,h*.68);
  });
  addSignPlane(hwX,hwY+11.6,hwZ+1.4,43,9.6,holTex,0,0,{transparent:true,alphaTest:.32});
  // support posts behind letters
  for(let k=-3;k<=3;k++){
   const px=hwX+k*6.1,pgy=Math.min(GS(px,hwZ+2.0),hwY);
   const ph=hwY+12.0-pgy;
   box('solid',.45,ph,.45,px,pgy+ph/2,hwZ+2.0,0xe5e0d4);
  }
  // Walk of Fame terrazzo strip along Hollywood Blvd
  const starTex=canvasTex(128,128,(g,w,h)=>{
   g.fillStyle='#cf9aa2';g.fillRect(0,0,w,h);
   g.fillStyle='rgba(120,72,80,.35)';g.fillRect(0,0,w,4);g.fillRect(0,h-4,w,4);
   g.strokeStyle='#f0d9a0';g.lineWidth=6;g.strokeRect(18,18,w-36,h-36);
   g.fillStyle='#f3d78c';
   g.beginPath();
   for(let i=0;i<10;i++){const a=-Math.PI/2+i*Math.PI/5,r=i%2?13:30;const px=w/2+Math.cos(a)*r,py=h/2+Math.sin(a)*r;i?g.lineTo(px,py):g.moveTo(px,py);}
   g.closePath();g.fill();
   g.fillStyle='#b26f7a';g.beginPath();g.arc(w/2,h/2,5.5,0,7);g.fill();
  });
  starTex.wrapS=starTex.wrapT=THREE.RepeatWrapping;
  const starMat=new THREE.MeshStandardMaterial({map:starTex,roughness:.68,metalness:.12,envMapIntensity:.35,polygonOffset:true,polygonOffsetFactor:-2});
  for(const side of [-1,1]){
   const g=new THREE.PlaneGeometry(148,1.72);
   const uv=g.attributes.uv;for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*.95,uv.getY(i)*148/1.82);
   g.rotateX(-Math.PI/2);
   const m=new THREE.Mesh(g,starMat);
   m.position.set(-45,GS(-45,-303+side*6.55)+.435,-303+side*6.55);
   m.receiveShadow=true;staticRoot.add(m);
  }
  // Capitol-style round tower
  {
   const bx=-102,bz=-326,by=GS(bx,bz);
   addBuilding(bx,by,bz,23,15,10,'office',0xe8dfcb,0,false,{units:false});
   const cylG=new THREE.CylinderGeometry(7.4,7.8,28,22,1,false);
   const uv=cylG.attributes.uv;for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*6,uv.getY(i)*28/14);
   cylG.translate(bx,by+10+14,bz);put('office',cylG,0xf0e7d4);
   cyl('office',8.2,7.6,1.2,22,bx,by+38.5,bz,0xf4ecdc);
   cyl('glow',7.6,7.6,.6,22,bx,by+37.6,bz,0xffe2a0);
   cyl('concrete',2.2,4.0,4.2,16,bx,by+41.2,bz,0xf2ead9);
   cyl('metal',.14,.42,11,7,bx,by+48.6,bz,0xd8d2c2);
   addCircleCollider(bx,bz,8.1);
   box('glow',1.6,.4,1.6,bx,by+10+29.4,bz,0xff5a4a);
  }
  // Chinese-theatre inspired movie palace
  {
   const bx=-52,bz=-322,by=GS(bx,bz);
   addBuilding(bx,by,bz,24,14,8.6,'office',0xdcc3a0,0,true,{units:false});
   box('concrete',28,1.0,17,bx,by+8.5,bz,0xd0b691);
   // tiered green pagoda roofs
   const roof1=new THREE.ConeGeometry(11.5,3.0,4,1,false);roof1.rotateY(Math.PI/4);roof1.scale(1.55,1,.95);roof1.translate(bx,by+10.6,bz);
   put('solid',roof1,0x2e6d5f);
   const roof2=new THREE.ConeGeometry(6.8,2.4,4,1,false);roof2.rotateY(Math.PI/4);roof2.scale(1.7,1,1.0);roof2.translate(bx,by+13.4,bz);
   put('solid',roof2,0x357565);
   box('glow',9,.22,.22,bx,by+12.15,bz+9.0,0xe8c46a);
   // red columns & forecourt
   for(let k=-2;k<=2;k++)cyl('solid',.38,.42,7.6,8,bx+k*4.4,by+3.8,bz+7.2,0xa8392f);
   box('solid',22,.8,1.6,bx,by+7.8,bz+7.2,0x8e2f28);
   box('sidewalk',26,.18,6.2,bx,by+.16,bz+9.4,0xd9d1c2);
   signBoardSmall(bx,by+8.9,bz+8.05,'STARLIGHT THEATRE',0xd9a441,14,2.0,0);
  }
  // vintage marquee theatre further west
  {
   const bx=-148,bz=-318,by=GS(bx,bz);
   addBuilding(bx,by,bz,17,11,9,'resid',0xe9dcc4,.04,true,{units:false});
   box('glow',1.4,7.4,.9,bx,by+9.2,bz+5.7,0xe34f43);
   box('glow',5.2,.8,1.2,bx+1,by+6.6,bz+5.9,0xf3dda2);
   box('solid',6.6,1.1,1.6,bx+1,by+7.2,bz+5.7,0x9c2c28);
  }
 }

 // ---------- Griffith Observatory & planetarium ----------
 {
  const op=PAD.observatory,oy=op.y,ox=op.cx,oz=-416;
  addSlab(op.cx,-397,20,6.5,oy+.03,'concrete');
  box('concrete',46,.16,13,op.cx,oy+.03,-397,0xb9b7b0);
  // main hall & wings
  addBuilding(ox,oy,oz,24,9,7.4,'office',0xece6d8,0,false,{units:false});
  box('concrete',28,.9,10.5,ox,oy+7.6,oz,0xdcd5c5);
  // front portico
  for(let k=-3;k<=3;k++)cyl('concrete',.36,.4,6.2,8,ox+k*3.1,oy+3.1,oz+4.9,0xf0ebdf);
  box('concrete',23,.8,2.4,ox,oy+6.5,oz+5.0,0xe6dfd0);
  box('concrete',12,.5,3.2,ox,oy+6.0,oz+6.5,0xe6dfd0);
  // domes
  const dome=(dx,dy,dz,r)=>{
   cyl('concrete',r,r+.35,r*.55,18,dx,dy+r*.27,dz,0xe9e3d5);
   const dg=new THREE.SphereGeometry(r,20,10,0,Math.PI*2,0,Math.PI/2);
   dg.translate(dx,dy+r*.55,dz);put('metal',dg,0x7b8a8d);
   cyl('metal',.2,.3,r*.2,6,dx,dy+r*1.55,dz,0x9aa4a6);
  };
  dome(ox-11,oy+7.6,oz+1.5,4.7);
  dome(ox+11,oy+7.6,oz+1.5,3.4);
  dome(ox,oy+8.0,oz-1.2,2.7);
  addBoxCollider(ox,oz+1,14,6.2,0);
  // entry steps & sign
  for(let k=0;k<3;k++)box('concrete',14-k*1.4,.28,1.2,ox,oy+.14+k*.3,oz+7.0+k*1.1,0xdad4c4);
  const obsTex=canvasTex(512,96,(g,w,h)=>{
   g.fillStyle='#2e3a40';g.fillRect(0,0,w,h);g.strokeStyle='#e6d9b8';g.lineWidth=5;g.strokeRect(5,5,w-10,h-10);
   g.fillStyle='#f4eedf';g.font='800 42px Outfit, Arial, sans-serif';g.textAlign='center';g.textBaseline='middle';
   g.fillText('GRIFFITH OBSERVATORY',w/2,h/2+3,w-44);
  });
  addSignPlane(ox,oy+5.1,oz+4.45,11.5,1.9,obsTex,0);
  // lawn telescopes (decorative)
  for(const [tx,tz] of [[ox-18,-397],[ox+19,-398]]){
   cyl('metal',.16,.24,1.0,6,tx,oy+.5,tz,0xd8d8d2);cyl('metal',.2,.3,1.2,6,tx,oy+1.3,tz,0x4e616c);
  }
  // parking terrace kerb lights
  for(let x=op.cx-17;x<=op.cx+17;x+=8.5)box('glow',.35,.35,.35,x,oy+.45,-390.6,0xffe2a8);
 }

 // ---------- Getty Center on the Brentwood ridge ----------
 {
  const gp=PAD.getty,gx=gp.cx,gz=gp.cz,gy=gp.y;
  addSlab(gx,gz,30,20,gy+.04,'concrete');
  box('concrete',61,.22,41,gx,gy+.02,gz,0xd4cdbc);
  const pavs=[
   [-14,-11,15,8.5,7.5,.15],[-1,-15,17,8,8.5,0],[13,-11,10,9,7,-.2],
   [-18,2,7,12,7.5,0],[-12,13,16,8,7,.12],[4,14,15,8,7.5,0],[16,10,8,8,6.5,-.15]
  ];
  for(const [rx,rz,w,d,h,rot] of pavs){
   addBuilding(gx+rx,gy+.12,gz+rz,w,d,h,'office',0xe9e0cb,rot,true,{units:false,roofTint:0xcfc6b3});
   box('concrete',w+2.6,.35,d+2.6,gx+rx,gy+h+.8,gz+rz,0xdcd3be,rot);
  }
  // central garden pool
  const px=gx-3,pz=gz-2;
  cyl('concrete',3.7,3.7,.6,20,px,gy+.35,pz,0xcfc7b4);
  cyl('glow',3.0,3.0,.2,20,px,gy+.64,pz,0x4d94ad);
  cyl('concrete',.5,.7,1.5,10,px,gy+1.3,pz,0xe6dfce);
  sph('glow',.42,10,8,px,gy+2.25,pz,0xbfe6f2);
  // hedges & garden beds
  for(const [rx,rz,w,d] of [[-6,5,3,10],[2,7,8,2.6],[-7,-5,7,2.2],[7,3,2.2,9]])box('foliage',w,1.1,d,gx+rx,gy+.72,gz+rz,0x446b3c);
  // totem sign at arrival
  box('concrete',1.0,3.2,.5,gx+25,gy+1.8,gz+2.2,0xe6ded0);
  signBoardSmall(gx+24.7,gy+3.0,gz+2.2,'GETTY CENTER',0xc9a85a,5.4,1.5,Math.PI/2);
 }

 // =====================================================================================
 // 7. CITY FILL — DOWNTOWN SKYLINE, STADIUMS, PARKS, PORT, FRONTAGE & VEGETATION
 // =====================================================================================
 MAT.bowl=new THREE.MeshStandardMaterial({color:0xffffff,vertexColors:true,roughness:.58,metalness:.2,side:THREE.DoubleSide,envMapIntensity:.5});

 // ---------- vegetation helpers (merged into wood / foliage buckets) ----------
 // High-poly organic canopy blob: displaced icosphere with smooth radial normals so even distant
 // street trees read as full, rounded foliage instead of faceted balls. Street/landmark trees
 // (forceY supplied) get double subdivision on desktop; scattered scrub stays light on phones.
 function organicBlob(r,detail,seed){
  const geo=new THREE.IcosahedronGeometry(r,detail);
  const pos=geo.attributes.position,nrm=geo.attributes.normal;
  for(let i=0;i<pos.count;i++){
   const x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i),l=Math.hypot(x,y,z)||1;
   const ux=x/l,uy=y/l,uz=z/l;
   const n=Math.sin(ux*2.7+uy*3.3+uz*2.1+seed)*.5
          +Math.sin(uy*4.9-uz*3.7+ux*2.6+seed*1.7)*.3
          +Math.sin(uz*6.1+ux*4.3-uy*3.9+seed*2.3)*.2;
   const s=1+n*.19;
   pos.setXYZ(i,ux*r*s,uy*r*s,uz*r*s);
   nrm.setXYZ(i,ux,uy,uz);
  }
  return geo;
 }
 // Curved, V-folded palm frond strip built from a lightweight grid (replaces 4-sided cones).
 function palmFrondGeo(len,wid){
  const segL=lowSpec?4:5,segW=2,pos=[],uv=[],idx=[];
  for(let i=0;i<=segL;i++){
   const t=i/segL,x=t*len;
   const arch=Math.sin(t*1.85)*len*.16-t*t*len*.44;
   const taper=.22+.78*Math.sin(Math.PI*Math.min(1,t*.92+.07));
   const w=wid*taper;
   for(let j=0;j<=segW;j++){
    const s=j/segW*2-1;
    pos.push(x,arch-Math.abs(s)*w*.24+s*w*.04,s*w*.5);
    uv.push(t,j/segW);
   }
  }
  for(let i=0;i<segL;i++)for(let j=0;j<segW;j++){const a=i*(segW+1)+j,b=a+segW+1;idx.push(a,b,a+1,a+1,b,b+1);}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(idx);g.computeVertexNormals();
  return g;
 }
 function tree(x,z,size=1,kind=0,forceY){
  const gy=forceY!==undefined?forceY:GS(x,z);
  const r=seeded(Math.floor(Math.abs(x*37.7+z*91.3+13.1))*1000+5);
  const street=forceY!==undefined;
  const th=(1.9+r()*1.3)*size;
  // flared root collar + tapered trunk
  cyl('wood',.105*size,.205*size,th*.24,10,x,gy+th*.12,z,0x5d4834);
  cyl('wood',.082*size,.135*size,th*.86,10,x,gy+th*.55,z,0x6b533c);
  // angled boughs reaching into the crown
  const nb=street?3:2;
  for(let i=0;i<nb;i++){
   const a=i/nb*Math.PI*2+r()*1.2,lean=.5+r()*.4,bl=th*.52;
   const bg=new THREE.CylinderGeometry(.03*size,.07*size,bl,7);
   bg.translate(0,bl/2,0);bg.rotateZ(lean);bg.rotateY(a);
   bg.translate(x,gy+th*(.68+r()*.1),z);
   put('wood',bg,i%2?0x6a523a:0x5f4a35);
  }
  const cols=[0x4f7c3a,0x5d8a43,0x446f35,0x6b9147,0x7b8f45];
  const baseCol=kind===1?0x7c8448:cols[Math.floor(r()*cols.length)];
  const baseC=new THREE.Color(baseCol);
  const cr=(1.6+r()*.95)*size;
  // overlapping organic clusters form a broad, irregular crown; per-blob tonal jitter adds depth
  const blobs=street&&!lowSpec?4:3;
  const crownBase=gy+th*.96;
  for(let i=0;i<blobs;i++){
   const phi=Math.acos(1-2*(i+.5)/blobs),ang=i*2.399963+r()*.7;
   const rad=i===0?0:cr*(.34+r()*.36);
   const br=i===0?cr*.64:cr*(.42+r()*.26);
   const bx=x+Math.sin(phi)*Math.cos(ang)*rad,bz=z+Math.sin(phi)*Math.sin(ang)*rad;
   const by=crownBase+Math.cos(phi)*cr*.34+(i===0?cr*.14:cr*.22);
   // hero centre blob gets double subdivision on desktop; surrounding clusters stay lighter
   const detail=(street&&!lowSpec&&i===0)?2:1;
   const blob=organicBlob(br,detail,i*1.7+(x*.11+z*.07));
   blob.translate(bx,by,bz);
   const shade=.84+r()*.28+Math.cos(phi)*.07;
   const c=baseC.clone().multiplyScalar(shade);
   put('foliage',blob,c.getHex());
  }
 }
 function palm(x,z,h=6.2,lean=0.6,forceY){
  const gy=forceY!==undefined?forceY:GS(x,z);
  const r=seeded(Math.floor(Math.abs(x*53.3+z*77.1+7))*1000+3);
  const dir=r()*Math.PI*2,lx=Math.cos(dir),lz=Math.sin(dir);
  const scale=Math.max(.8,Math.min(1.35,h/6.2));
  // gently curved, tapering trunk in four segments with visible ring segments
  const segs=4;
  for(let i=0;i<segs;i++){
   const u0=i/segs,u1=(i+1)/segs;
   const ax=x+lx*lean*u0*u0,az=z+lz*lean*u0*u0;
   const bx=x+lx*lean*u1*u1,bz=z+lz*lean*u1*u1;
   tubeBetween('wood',ax,gy+h*u0,az,bx,gy+h*u1,bz,(.215-.048*i)*scale,i%2?0x8a6f4d:0x7c6343,lowSpec?8:11);
  }
  const tx2=x+lx*lean,tz2=z+lz*lean,ty=gy+h;
  // crown bulb where the fronds converge
  sph('foliage',.4*scale,8,6,tx2,ty-.06,tz2,0x5a7d3e);
  const fronds=lowSpec?8:11;
  for(let k=0;k<fronds;k++){
   const a=k/fronds*Math.PI*2+r()*.35,fl=(1.95+r()*.7)*scale,fw=(.58+r()*.16)*scale;
   const fg=palmFrondGeo(fl,fw);
   fg.rotateZ(.14+r()*.3);
   fg.rotateY(a);
   fg.translate(tx2,ty-.05,tz2);
   put('foliage',fg,k%3===0?0x4f7d3c:k%3===1?0x5c8b45:0x497536);
  }
  // a couple of dry fronds hanging below the crown
  for(let k=0;k<(lowSpec?1:2);k++){
   const a=r()*Math.PI*2,fg=palmFrondGeo(1.5*scale,.42*scale);
   fg.rotateZ(-1.12+r()*.24);fg.rotateY(a);fg.translate(tx2,ty-.18,tz2);
   put('foliage',fg,0x8a7a45);
  }
  for(let k=0;k<3;k++){const a=k*2.1+r();sph('foliage',.14*scale,7,5,tx2+Math.cos(a)*.22,ty-.26,tz2+Math.sin(a)*.22,0x54432a);}
 }

 // ---------- footprint & site validation ----------
 function roadClearance(x,z){
  const q=roadQuery(x,z);
  if(!q.road)return 99;
  const sw=q.cls==='freeway'?1.5:q.cls==='dirt'?.8:2.7;
  return q.dist-q.halfW-sw;
 }
 function footprintPts(x,z,hw,hd,rot){
  const c=Math.cos(rot),s=Math.sin(rot);
  return [[0,0],[hw,hd],[-hw,hd],[hw,-hd],[-hw,-hd],[hw,0],[-hw,0],[0,hd],[0,-hd]]
   .map(([lx,lz])=>[x+lx*c+lz*s,z-lx*s+lz*c]);
 }
 // Clearance measured from the actual kerb edge (sidewalk widths differ by road class).
 function kerbClearance(x,z){
  const q=roadQuery(x,z);
  if(!q.road)return 99;
  const sw=q.cls==='freeway'?1.5:q.cls==='dirt'?.8:q.cls==='arterial'?2.0:q.cls==='highway'?1.8:q.cls==='pier'?0:1.5;
  return q.dist-q.halfW-sw;
 }
 function footprintClear(x,z,hw,hd,rot,margin){
  const pts=footprintPts(x,z,hw,hd,rot);
  for(let i=0;i<pts.length;i++){
   if(kerbClearance(pts[i][0],pts[i][1])<margin)return false;
  }
  return true;
 }
 function footprintInReserved(x,z,hw,hd,rot,r=.7){
  const pts=footprintPts(x,z,hw,hd,rot);
  for(let i=0;i<pts.length;i++){
   if(inReserved(pts[i][0],pts[i][1],r))return true;
  }
  return false;
 }
 function footprintSiteOk(x,z,hw,hd,rot,opts={}){
  const margin=opts.margin!==undefined?opts.margin:1.0;
  if(!footprintClear(x,z,hw,hd,rot,margin))return false;
  if(footprintInReserved(x,z,hw,hd,rot,opts.pad!==undefined?opts.pad:.55))return false;
  const pts=footprintPts(x,z,hw,hd,rot);
  let gmin=1e9,gmax=-1e9;
  for(let i=0;i<pts.length;i++){
   const wx=pts[i][0],wz=pts[i][1];
   if(landMask(wx,wz)<.84)return false;
   const gh=groundHeight(wx,wz);
   if(gh<seaLevel+1.15)return false;
   if(beachAmount(wx,wz,gh)>.1)return false;
   if(parkAmount(wx,wz)>.13)return false;
   if(stadiumMask(wx,wz)>.02||dodgerMask(wx,wz)>.02)return false;
   if(inAirport(wx,wz)||inPort(wx,wz))return false;
   const ri=riverInfo(wx,wz);
   if(ri.d<ri.half+ri.bank+3.6)return false;
   for(let k=0;k<FLAT_PADS.length;k++){
    const p=FLAT_PADS[k];
    if(rectMask(wx,wz,p.cx,p.cz,p.hx+1,p.hz+1,p.feather)>.05)return false;
   }
   if(gh<gmin)gmin=gh;if(gh>gmax)gmax=gh;
  }
  if(gmax>BASE+(opts.maxHill!==undefined?opts.maxHill:34))return false;
  if(gmax-gmin>(opts.maxSlope!==undefined?opts.maxSlope:4.2))return false;
  return true;
 }
 function siteBase(x,z,hw,hd,rot=0){
  const pts=footprintPts(x,z,hw,hd,rot);
  let mn=1e9;
  for(let i=0;i<pts.length;i++)mn=Math.min(mn,GS(pts[i][0],pts[i][1]));
  return mn-.35;
 }

 // =====================================================================================
 // DOWNTOWN LOS ANGELES — signature towers + high-rise infill
 // =====================================================================================
 const BUILDING_CAP=lowSpec?2200:5200;
 let buildingCount=0;
 {
  // Crown Wilshire — tallest glass tower with a warm illuminated crown & spire
  {
   const x=56,z=32,w=17,d=15,h=112,rot=.04,y=siteBase(x,z,w/2,d/2,rot);
   addBuilding(x,y,z,w,d,h,'glass',0xcfe2ee,rot,true,{units:false,crown:0xffd98a,roofTint:0x8e99a0});
   box('glass',12,5.5,10.5,x,y+h+2.9,z,0xd7e8f2,rot);
   box('glass',8.4,4.5,7.4,x,y+h+7.6,z,0xe3f0f7,rot);
   box('metal',3.2,2.2,3.2,x,y+h+10.6,z,0xc9b98a,rot);
   cyl('metal',.22,.46,16,6,x,y+h+19.6,z,0xe8e2d2);
   box('glow',.7,.7,.7,x,y+h+27.8,z,0xff5a4a);
   reserve(x,z,w/2+.6,d/2+.6,rot);
   buildingCount++;
  }
  // US Bank-style circular-crowned tower
  {
   const x=100.5,z=-58,w=17,d=13,h=134,y=siteBase(x,z,w/2,d/2,0);
   addBuilding(x,y,z,w,d,h,'glass',0xbfd6e6,0,true,{units:false,crown:0xe8f2f8,roofTint:0x7f8e99});
   cyl('glass',5.2,6.4,9,16,x,y+h+4.4,z,0xd4e6f1);
   cyl('glass',3.4,4.8,7,14,x,y+h+12.3,z,0xdfeef7);
   cyl('metal',.3,.5,12,6,x,y+h+21.6,z,0xd8dde0);
   box('glow',.8,.8,.8,x,y+h+27.8,z,0xff5a4a);
   reserve(x,z,w/2+.6,d/2+.6,0);
   buildingCount++;
  }
  // Aon-style white monolith
  {
   const x=100.5,z=-30,w=16,d=14,h=116,y=siteBase(x,z,w/2,d/2,0);
   addBuilding(x,y,z,w,d,h,'glass',0xe7edf1,0,true,{units:false,crown:0xffffff,roofTint:0xa9b1b5});
   box('glass',10.5,6,9,x,y+h+2.9,z,0xf1f4f6);
   box('metal',4,2.2,4,x,y+h+7,z,0xb7c0c5);
   reserve(x,z,w/2+.5,d/2+.5,0);
   buildingCount++;
  }
  // Gas Company-style tower with cyan crown
  {
   const x=100.5,z=-2,w=16,d=13,h=100,y=siteBase(x,z,w/2,d/2,0);
   addBuilding(x,y,z,w,d,h,'glass',0xc7dbe6,0,true,{units:false,crown:0x8fe3ff,roofTint:0x7c8c95});
   cyl('glass',4.4,5.6,5.5,12,x,y+h+2.7,z,0xd6e8f1);
   box('glow',1.0,.8,1.0,x,y+h+5.9,z,0x7fe4ff);
   reserve(x,z,w/2+.5,d/2+.5,0);
   buildingCount++;
  }
  // Two California-style twin crown
  {
   const x=62,z=68,w=14,d=12,h=96,y=siteBase(x,z,w/2,d/2,0);
   addBuilding(x,y,z,w,d,h,'glass',0xd2c6b4,0,true,{units:false,crown:0xffe2aa,roofTint:0x9c9384,spire:11,spireColor:0xd9d2c4});
   box('glass',9,4,8,x,y+h+2.2,z,0xe0d6c6);
   reserve(x,z,w/2+.5,d/2+.5,0);
   buildingCount++;
  }
  // Mid-row towers
  const TOWERS=[
   [50,-2,14,12,78,'glass',0xc9dbe6,-.02,{crown:0x9fe4ff}],
   [68,-30,12,12,88,'office',0xe4ddd0,.04,{crown:0xffe8c0}],
   [100.5,68,16,12,82,'glass',0xc8b8a4,0,{crown:0xffd9a0}],
   [52,-85,15,11,60,'glass',0xcddde8,.02,{crown:0xffe0a8}],
   [100.5,-85,16,11,74,'glass',0xd8e3ea,0,{crown:0xfff0c8}],
   [52,-58,14,12,86,'glass',0xbfd4e2,.03,{crown:0xffd9a0,spire:9}],
   [68,32,11,12,66,'office',0xe9e2d4,.06,{crown:0xffe0a8}],
  ];
  for(const [x,z,w,d,h,fam,tint,rot,opts] of TOWERS){
   if(buildingCount>=BUILDING_CAP)break;
   if(!footprintSiteOk(x,z,w/2,d/2,rot,{margin:1.4,pad:.8,allowHigh:true}))continue;
   const y=siteBase(x,z,w/2,d/2,rot);
   addBuilding(x,y,z,w,d,h,fam,tint,rot,true,{units:false,crown:opts.crown,spire:opts.spire,roofTint:0x8b8880});
   buildingCount++;
  }
  // City Hall — white civic tower with pyramidal crown
  {
   const x=42,z=-30,y=siteBase(x,z,7,6.5,0);
   addBuilding(x,y,z,14,10,15,'office',0xece6d8,0,true,{units:false,roofTint:0xd8d0be});
   box('office',8.4,9,8.0,x,y+19.5,z,0xf1ebdd);
   box('concrete',10.2,.8,9.6,x,y+15.4,z,0xe0d8c4);
   const pyr=new THREE.ConeGeometry(6.2,4.8,4,1,false);pyr.rotateY(Math.PI/4);pyr.scale(1,.95,.9);pyr.translate(x,y+26.4,z);put('concrete',pyr,0xd6cfbc);
   cyl('metal',.14,.32,4.5,6,x,y+30.8,z,0xd8d2c4);
   box('glow',.5,.5,.5,x,y+33.2,z,0xff5a4a);
   reserve(x,z,7.4,6.8,0);
   buildingCount++;
  }
  // Concert Hall — billowing brushed-metal sails
  {
   const x=54,z=96.3,y=siteBase(x,z,10,5.5,0);
   box('sidewalk',21,.4,11.4,x,y+.2,z,0xe0dcd2);
   box('metal',19,5.6,9.8,x,y+2.8,z,0xd6d9da);
   box('metal',9.2,12.5,8.2,x-5,y+9.0,z-.4,0xe8ebec,0,0,-.42);
   box('metal',8.2,10.4,7.2,x+4,y+8.6,z+.5,0xd0d5d7,0,0,.34);
   box('metal',7,8.6,6.4,x+10,y+7.2,z-.2,0xe1e5e6,0,0,.5);
   box('glass',9.5,3.6,.4,x-1,y+1.9,z+5.05,0x9dc0d2);
   signBoardSmall(x,y+6.9,z+5.45,'CONCERT HALL',0x8a8f92,11,1.4,0);
   addBoxCollider(x,z,10.6,5.9,0);reserve(x,z,11,6.4,0);
   buildingCount++;
  }
  // Downtown gateway sign over Figueroa St
  {
   const sx=82,sz=100,gy=GS(sx,sz);
   for(const side of [-1,1]){cyl('metal',.28,.34,9.6,8,sx+side*8.4,gy+4.8,sz,0x33464f);reserve(sx+side*8.4,sz,1.1,1.1,0);}
   box('metal',.5,.55,17.4,sx,gy+9.5,sz,0x33464f);
   const dTex=canvasTex(768,160,(g,w,h)=>{
    const gr=g.createLinearGradient(0,0,0,h);gr.addColorStop(0,'#1b3c4c');gr.addColorStop(1,'#122c38');
    g.fillStyle=gr;g.fillRect(0,0,w,h);
    g.strokeStyle='#e8c777';g.lineWidth=7;g.strokeRect(8,8,w-16,h-16);
    g.fillStyle='#f7f1e2';g.font='900 80px Outfit, Arial Black, sans-serif';g.textAlign='center';g.textBaseline='middle';
    g.fillText('DOWNTOWN LA',w/2,h/2+4);
   });
   addSignPlane(sx,gy+9.25,sz,16.6,3.4,dTex,0,0,{double:true});
  }
  // Grand Park — lawns, fountain, palm rows & sign
  {
   const gx=44,gz=-57,gy=GS(gx,gz);
   addSlab(gx,gz+.5,8,3.4,gy+.06,'concrete');
   cyl('concrete',3.6,3.8,.7,20,gx,gy+.35,gz,0xd2ccbe);
   cyl('glow',3.0,3.0,.16,20,gx,gy+.74,gz,0x74c3d8);
   cyl('concrete',.5,.75,1.6,10,gx,gy+1.5,gz,0xe6dfce);
   sph('glow',.45,10,8,gx,gy+2.5,gz,0xc4e8f2);
   for(const px of [30,58]){
    for(let z=-69;z<=-46;z+=5.6)palm(px,z,5.6,.45);
   }
   for(const [tx,tz] of [[36,-50],[50,-49],[38,-64],[52,-63]])tree(tx,tz,.95);
   for(const side of [-1,1])box('wood',.35,3.4,.35,gx+side*5.2,gy+1.7,gz+11,0x6b533c);
   signBoardSmall(gx,gy+3.5,gz+11,'GRAND PARK',0x3f7d5a,9.6,1.5,0);
  }
 }

// =====================================================================================
 // STADIUMS, PARKS & GATEWAY SIGNS
 // =====================================================================================
 // ---------- Dodger Stadium (Chavez Ravine) ----------
 {
  const dp=PAD.dodger,cx=215,cz=-196,py=dp.y;
  // field & diamond
  const fg=new THREE.CylinderGeometry(1,1,.14,26,1,false);fg.scale(27,1,20);fg.translate(cx,py+.22,cz);put('solid',fg,0x3d7a3c);
  const dg=new THREE.BoxGeometry(11,.16,11);dg.rotateY(Math.PI/4);dg.translate(cx,py+.27,cz+1);put('solid',dg,0x9a6a45);
  // outfield fence
  const fence=new THREE.TorusGeometry(23,.28,5,28,Math.PI);fence.rotateX(-Math.PI/2);fence.scale(1,1,.78);fence.translate(cx,py+1.0,cz-2);
  put('solid',fence,0x2c5b7c);
  // lower & upper decks
  for(const side of [-1,1]){
   box('concrete',46,6.5,9.5,cx,py+3.25,cz+side*31,0xd9d4c7);
   box('concrete',48,4.2,7.5,cx,py+8.6,cz+side*33.5,0xcfc9bc);
   box('solid',50,.7,9.5,cx,py+11.1,cz+side*33.5,0xe6e1d5);
   box('concrete',9.5,6.5,42,cx+side*32,py+3.25,cz,0xd4cfc2);
   box('concrete',7.5,4.2,44,cx+side*34.5,py+8.6,cz,0xcac4b7);
   box('solid',9.5,.7,46,cx+side*34.5,py+11.1,cz,0xe6e1d5);
  }
  // scoreboard in the outfield (north side), facing home plate
  box('solid',20,9,1.6,cx,py+17.5,cz-37.5,0x26343c);
  box('metal',3.2,6.2,3.2,cx-6,py+15,cz-39.5,0x7a858c);box('metal',3.2,6.2,3.2,cx+6,py+15,cz-39.5,0x7a858c);
  const dsTex=canvasTex(768,192,(g,w,h)=>{
   g.fillStyle='#152c3b';g.fillRect(0,0,w,h);
   g.strokeStyle='#efd48f';g.lineWidth=8;g.strokeRect(8,8,w-16,h-16);
   g.fillStyle='#f7f1e2';g.font='900 90px Outfit, Arial Black, sans-serif';g.textAlign='center';g.textBaseline='middle';
   g.fillText('DODGER STADIUM',w/2,h/2+4,w-48);
  });
  addSignPlane(cx,py+17.5,cz-36.6,18.2,4.6,dsTex,0,0,{glow:.35});
  // light towers
  for(const [lx,lz] of [[-42,-42],[42,-42],[-42,42],[42,42]]){
   const bx=cx+lx,bz=cz+lz;
   box('metal',1.0,25,1.0,bx,py+12.5,bz,0x8b959c);
   box('glow',5.2,2.8,.5,bx,py+25.6,bz,0xfff2c6,Math.atan2(cx-bx,cz-bz));
  }
  for(const [ox,oz,hw,hd] of [[0,-31,23.4,5.0],[0,31,23.4,5.0],[-32,0,5.0,21.2],[32,0,5.0,21.2]])addBoxCollider(cx+ox,cz+oz,hw,hd,0);
  reserve(cx,cz+2,42,40,0);
 }

 // ---------- SoFi-style stadium (Inglewood) ----------
 {
  const cx=-38,cz=268.5,py=6.45;
  const fg=new THREE.CylinderGeometry(1,1,.14,28,1,false);fg.scale(27,1,14);fg.translate(cx,py+.18,cz);put('solid',fg,0x3c7a3d);
  // oval bowl wall (double-sided)
  const bowl=new THREE.CylinderGeometry(30,26,8.6,34,1,true);
  bowl.scale(1.26,1,.665);bowl.translate(cx,py+4.3,cz);put('bowl',bowl,0xd7d4cb);
  // inner glow ribbon under the canopy
  const rib=new THREE.TorusGeometry(29.4,.36,6,40);rib.rotateX(Math.PI/2);rib.scale(1.26,1,.665);rib.translate(cx,py+8.55,cz);
  put('glow',rib,0xffd28a);
  // translucent-look canopy ring + inner opening
  const roof=new THREE.TorusGeometry(29.6,4.0,8,42);roof.rotateX(Math.PI/2);roof.scale(1.27,.42,.67);roof.translate(cx,py+11.2,cz);
  put('metal',roof,0xb9c9cf);
  const roof2=new THREE.TorusGeometry(23.2,.7,6,38);roof2.rotateX(Math.PI/2);roof2.scale(1.27,.5,.67);roof2.translate(cx,py+11.6,cz);
  put('glow',roof2,0xe8f3f8);
  // vertical fins around the bowl
  for(let k=0;k<20;k++){
   const a=k*Math.PI/10;
   const fx=cx+Math.cos(a)*29.2*1.26,fz=cz+Math.sin(a)*29.2*.665;
   box('metal',.45,9.6,.9,fx,py+5.4,fz,0x8f9aa1,-a);
  }
  // entrance pylons & sign facing Century Blvd
  const gy=GS(cx,294);
  for(const sx of [-7,7])box('concrete',1.2,7.4,1.2,cx+sx,gy+3.7,293.6,0xe1ddd2);
  box('concrete',17.5,1.0,1.4,cx,gy+7.6,293.6,0xe1ddd2);
  const sfTex=canvasTex(768,160,(g,w,h)=>{
   g.fillStyle='#1c2b33';g.fillRect(0,0,w,h);
   g.strokeStyle='#e8c777';g.lineWidth=7;g.strokeRect(8,8,w-16,h-16);
   g.fillStyle='#f8f3e6';g.font='900 84px Outfit, Arial Black, sans-serif';g.textAlign='center';g.textBaseline='middle';
   g.fillText('SOFI STADIUM',w/2,h/2+4,w-48);
  });
  addSignPlane(cx,gy+6.9,294.4,15.6,3.3,sfTex,0,0,{double:true});
  for(const [ox,oz,hw,hd] of [[0,-20.5,33,4.2],[0,20.5,33,4.2],[-30.5,0,4.4,15.5],[30.5,0,4.4,15.5]])addBoxCollider(cx+ox,cz+oz,hw,hd,0);
  reserve(cx,cz,38.5,25,0);
  // parking lots stripes & palms on the plaza
  for(let i=0;i<6;i++){palm(cx-34+i*13,242.6,5.8,.4);}
  for(let i=0;i<6;i++){palm(cx-34+i*13,292,5.6,.4);}
 }

 // ---------- Exposition Park — museum, rose garden & fountain ----------
 {
  const cx=108,cz=184;
  const gy=siteBase(102,194,11,7,0);
  // museum
  addBuilding(102,gy,194,21,11.5,10.2,'office',0xdccbb0,0,false,{units:false,roofTint:0xcfc3ad});
  box('concrete',23.5,.9,14.5,102,gy+10.6,194,0xe0d8c6);
  for(let i=0;i<7;i++)cyl('concrete',.42,.46,8.2,8,93.6+i*2.8,gy+4.1,187.1,0xeee8da);
  box('concrete',20.6,.9,1.6,102,gy+8.6,187.1,0xe6dfd0);
  const ped=new THREE.CylinderGeometry(1,1,.9,3,1,false);ped.scale(11.5,1,3.2);ped.rotateY(Math.PI);ped.translate(102,gy+9.6,187.1);put('concrete',ped,0xe4dccb);
  cyl('concrete',4.2,4.6,2.2,16,102,gy+12.1,194,0xddd5c2);
  const dome=new THREE.SphereGeometry(4.2,16,8,0,Math.PI*2,0,Math.PI/2);dome.translate(102,gy+13.2,194);put('metal',dome,0x8c9a97);
  cyl('metal',.16,.3,1.6,6,102,gy+17.7,194,0xb9c0bb);
  signBoardSmall(102,gy+6.7,186.15,'EXPOSITION PARK',0x8a6a3e,12,1.6,0);
  addBoxCollider(102,194,11.4,6.8,0);reserve(102,194,12,7.5,0);
  // rose garden
  const rgx=117,rgz=173,gy2=GS(rgx,rgz);
  addSlab(rgx,rgz,10.5,6.5,gy2+.05,'concrete');
  box('sidewalk',21,.14,13,rgx,gy2+.05,rgz,0xd7cfbd);
  const roseCols=[0xc95f78,0xe8a1ae,0xd4756d,0xf0d8c8];
  for(let r=0;r<3;r++)for(let c=0;c<4;c++){
   const bx2=rgx-7.5+c*5.0,bz2=rgz-3.7+r*3.7;
   box('foliage',4.0,.9,2.2,bx2,gy2+.55,bz2,0x4d7a3e);
   box('foliage',3.2,.35,1.5,bx2,gy2+1.08,bz2,roseCols[(r+c)%4]);
  }
  reserve(rgx,rgz,10.8,6.8,0);
  // fountain near the garden
  const fx=90,fz=180,fy=GS(fx,fz);
  cyl('concrete',2.4,2.6,.6,18,fx,fy+.3,fz,0xd7d1c2);
  cyl('glow',1.9,1.9,.14,18,fx,fy+.62,fz,0x6fc0d8);
  cyl('concrete',.4,.6,1.5,8,fx,fy+1.25,fz,0xe4dece);
  sph('glow',.34,8,6,fx,fy+2.05,fz,0xc8ebf5);
  // lawns & trees
  for(const [tx,tz] of [[86,198],[94,168],[122,198],[128,190],[84,186],[126,164]])palm(tx,tz,6.2,.55);
  for(const [tx,tz] of [[90,192],[118,197],[132,180],[112,164],[84,174]])tree(tx,tz,1.05);
 }

 // ---------- UCLA — Royce-style twin towers & rotunda ----------
 {
  const gy=siteBase(-352,-128,11,6,0);
  addBuilding(-352,gy,-128,20,11.5,12.5,'resid',0xb67358,0,true,{units:false,roofTint:0x8c5c48});
  for(const sx of [-11.2,11.2])box('resid',6.4,19,6.4,-352+sx,gy+9.5,-120.5,0xc07c5f);
  for(const sx of [-11.2,11.2]){const cap=new THREE.ConeGeometry(4.6,2.6,4);cap.rotateY(Math.PI/4);cap.translate(-352+sx,gy+20.3,-120.5);put('solid',cap,0x8c5c48);}
  for(let i=0;i<5;i++)cyl('concrete',.36,.4,6.4,8,-361+i*4.5,gy+3.2,-121.7,0xe4d8c2);
  box('concrete',20,.7,1.6,-352,gy+6.7,-121.7,0xdfd2ba);
  // rotunda library
  const rx=-320,rz=-151,ry=siteBase(rx,rz,7,7,0);
  const rot=new THREE.CylinderGeometry(7.2,7.6,9.5,22,1,false);rot.translate(rx,ry+4.75,rz);put('office',rot,0xdcc8ae);
  const cup=new THREE.SphereGeometry(7.1,18,9,0,Math.PI*2,0,Math.PI/2);cup.translate(rx,ry+9.4,rz);put('metal',cup,0x7da6a2);
  cyl('concrete',1.2,1.7,2.2,10,rx,ry+17.2,rz,0xd9cfbd);
  for(let k=0;k<8;k++){const a=k*Math.PI/4;cyl('concrete',.34,.38,6.8,7,rx+Math.cos(a)*7.8,ry+3.4,rz+Math.sin(a)*7.8,0xe6dcc8);}
  signBoardSmall(rx,ry+5.2,rz+7.2,'UCLA',0x3b7aa8,5.4,1.4,0);
  addCircleCollider(rx,rz,7.6);reserve(rx,rz,7.8,7.8,0);
  for(const [tx,tz] of [[-368,-142],[-336,-120],[-308,-140],[-344,-156],[-300,-158],[-374,-120]])tree(tx,tz,1.15);
  for(const [tx,tz] of [[-358,-138],[-326,-128]])palm(tx,tz,6.2,.5);
 }

 // ---------- LACMA & Urban Light ----------
 {
  const gy=siteBase(-197,78,11,5,0);
  addBuilding(-197,gy,78,22,9.2,8.8,'office',0xd9cfb9,0,true,{units:false,roofTint:0xb9ad96});
  signBoardSmall(-197,gy+6.4,84.7,'LACMA',0x333a3d,7,1.5,0);
  const ux=-176,uz=76,uy=GS(ux,uz);
  const lampCols=[0x2a3036,0x343b42];
  for(let r=0;r<4;r++)for(let c=0;c<6;c++){
   const lx=ux-4.75+c*1.9,lz=uz-2.85+r*1.9;
   cyl('metal',.09,.13,4.1,5,lx,uy+2.05,lz,lampCols[(r+c)%2]);
   box('glow',.52,.5,.52,lx,uy+4.35,lz,0xffe6b0);
  }
  box('sidewalk',13.5,.12,9.2,ux,uy+.03,uz,0xcfc7b5);
  addBoxCollider(ux,uz,6.6,4.5,0);reserve(ux,uz,7,5,0);
  signBoardSmall(ux,uy+5.4,uz-4.9,'URBAN LIGHT',0x8a8f92,8,1.4,0);
 }

 // =====================================================================================
 // GATEWAY ARCHES — Beverly Hills, West Hollywood, Long Beach, Pasadena
 // =====================================================================================
 function gatewayArch(x,z,text,sub,colHex,ry=Math.PI/2,postSpan=8.8){
  const ax=ry===0?1:0;
  const p1x=x+(ry===0?postSpan:0),p1z=z+(ry===0?0:postSpan);
  const p2x=x-(ry===0?postSpan:0),p2z=z-(ry===0?0:postSpan);
  const gy=Math.min(GS(p1x,p1z),GS(p2x,p2z))-.1;
  for(const [px,pz] of [[p1x,p1z],[p2x,p2z]]){
   cyl('metal',.3,.38,10.2,8,px,gy+5.1,pz,0x2d4d5c);
   addCircleCollider(px,pz,.55);reserve(px,pz,1.1,1.1,0);
  }
  box('metal',ry===0?postSpan*2+.8:.5,.6,ry===0?.5:postSpan*2+.8,x,gy+10.1,z,0x2d4d5c);
  const col='#'+new THREE.Color(colHex).getHexString();
  const tex=canvasTex(768,176,(g,w,h)=>{
   const gr=g.createLinearGradient(0,0,0,h);gr.addColorStop(0,'#1b3b4b');gr.addColorStop(1,'#122c38');
   g.fillStyle=gr;g.fillRect(0,0,w,h);
   g.strokeStyle=col;g.lineWidth=8;g.strokeRect(8,8,w-16,h-16);
   g.fillStyle='#f7f1e2';g.font='900 92px Outfit, Arial Black, sans-serif';g.textAlign='center';g.textBaseline='middle';
   g.fillText(text,w/2,h/2-(sub?10:2),w-64);
   if(sub){g.fillStyle=col;g.font='700 34px Outfit, Arial, sans-serif';g.fillText(sub,w/2,h-38,w-80);}
  });
  addSignPlane(x,gy+9.85,z,postSpan*2-1.2,3.6,tex,ry,0,{double:true});
 }
 gatewayArch(-282,53.9,'BEVERLY HILLS','RODEO DRIVE · 90210',0xe8c777);
 gatewayArch(-177,55.15,'WEST HOLLYWOOD','SUNSET STRIP',0xf09a7a);
 gatewayArch(60,566.4,'LONG BEACH','THE INTERNATIONAL CITY',0x8fd3e8);
 gatewayArch(476,-268,'PASADENA','OLD TOWN · CITY OF ROSES',0xe8c777,Math.PI/2,8.6);

// =====================================================================================
 // PORT OF LOS ANGELES — container terminal, gantry cranes & cargo ship
 // =====================================================================================
 {
  const contCols=[0xc95b3f,0x3f7fa3,0xd9a441,0x4f8a6b,0xe0ddd2,0x8a4f7a,0xc9753f,0x355a74];
  function containerStack(x,y,z,h,tint,rot=0){
   for(let k=0;k<h;k++)box('container',6.1,2.55,2.45,x,y+1.28+k*2.58,z,tint,rot);
  }
  // ---------- Terminal Island yard ----------
  {
   let ci=0;
   for(const [x0,x1] of [[-345,-320],[-276,-238]]){
    for(const zc of [592,597.5,600.8,615.2,618.5,623.4]){
     for(let x=x0;x<=x1;x+=6.6){
      if(onTerminalIsland(x,zc)<.82)continue;
      const h=1+((ci*7+Math.floor(x))%4);
      const col=contCols[(ci*3+Math.floor(zc))%contCols.length];ci++;
      containerStack(x,5.15,zc,h,col);
      addBoxCollider(x,zc,3.2,1.3,0);
     }
    }
   }
   // RTG gantry frames over the yard blocks
   for(const gx of [-332,-252])for(const gz of [594.6,621.3]){
    const y=5.15;
    for(const sx of [-4.2,4.2])for(const sz of [-4.6,4.6])box('metal',.55,12.5,.55,gx+sx,y+6.25,gz+sz,0xe0b13c);
    box('metal',9.6,.8,.8,gx,y+12.4,gz-4.6,0xe0b13c);box('metal',9.6,.8,.8,gx,y+12.4,gz+4.6,0xe0b13c);
    box('metal',.7,.7,10,gx-4.2,y+12.4,gz,0xe0b13c);box('metal',.7,.7,10,gx+4.2,y+12.4,gz,0xe0b13c);
    box('glow',.5,.4,.5,gx,y+13.1,gz-4.6,0xffb04a);
   }
   // port gateway sign facing the bridge approach
   const gy=5.15;
   for(const px of [-308.5,-285.5]){
    cyl('metal',.3,.38,9.4,8,px,gy+4.7,610.5,0x2d4d5c);addCircleCollider(px,610.5,.55);
   }
   box('metal',24,.6,.5,-297,gy+9.5,610.5,0x2d4d5c);
   const pTex=canvasTex(768,160,(g,w,h)=>{
    g.fillStyle='#16303e';g.fillRect(0,0,w,h);
    g.strokeStyle='#e0b13c';g.lineWidth=7;g.strokeRect(8,8,w-16,h-16);
    g.fillStyle='#f7f1e2';g.font='900 72px Outfit, Arial Black, sans-serif';g.textAlign='center';g.textBaseline='middle';
    g.fillText('PORT OF LOS ANGELES',w/2,h/2+4,w-52);
   });
   addSignPlane(-297,gy+9.1,610.5,21,3.8,pTex,Math.PI,0,{double:true});
  }
  // ---------- San Pedro wharf, ship-to-shore cranes & container ship ----------
  {
   const wx=-170,wz=590,topY=6.2;
   box('concrete',104,12.4,17,wx,topY-6.2,wz,0xa6a39b);
   box('sidewalk',106,.35,18.4,wx,topY+.1,wz,0xc7c3b8);
   for(let x=wx-48;x<=wx+48;x+=8)for(const side of [-1,1]){
    const bollard=new THREE.CylinderGeometry(.28,.34,.9,6);bollard.translate(x,topY+.95,wz+side*8.2);put('metal',bollard,0x4c565c);
   }
   // 5 ship-to-shore gantry cranes
   const craneCols=[0xd8603a,0xe6e3da,0xd8603a,0xe6e3da,0xd8603a];
   for(let k=0;k<5;k++){
    const cx=-208+k*21,cz=wz-1.5,col=craneCols[k];
    for(const sx of [-4.4,4.4]){
     for(const sz of [-3.6,3.6])box('metal',.95,21,.95,cx+sx,topY+10.5,cz+sz,col);
     box('metal',.72,.72,9.2,cx+sx,topY+14.2,cz,col);
     box('metal',.72,.72,9.2,cx+sx,topY+5.6,cz,col);
    }
    box('metal',10.6,1.0,9.0,cx,topY+21.0,cz,col);
    box('metal',3.4,2.4,23.5,cx,topY+22.4,cz+4.4,col);
    // A-frame & stay cables
    tubeBetween('metal',cx-4.4,topY+21.2,cz-3.6,cx,topY+29.3,cz-1.2,.34,col,5);
    tubeBetween('metal',cx+4.4,topY+21.2,cz-3.6,cx,topY+29.3,cz-1.2,.34,col,5);
    tubeBetween('metal',cx,topY+29.2,cz-1.2,cx,topY+23.4,cz+14.6,.12,0x4f5a61,4);
    tubeBetween('metal',cx,topY+29.2,cz-1.2,cx,topY+23.4,cz-6.2,.12,0x4f5a61,4);
    // trolley + spreader cables + cab
    const tz=cz+10.2;
    box('metal',1.8,1.1,2.2,cx,topY+21.4,tz,0x505b62);
    for(const sx of [-.7,.7])tubeBetween('metal',cx+sx,topY+21,tz,cx+sx,topY+15.8,tz,.07,0x30383d,4);
    box('glow',2.5,.8,1.5,cx,topY+15.4,tz,0x3f6f8a);
    box('solid',2.9,2.6,2.9,cx,topY+18.6,cz-4.4,0xf0c24a);
    box('glass',2.5,1.0,.2,cx,topY+19.0,cz-2.9,0x9dc0d2);
    box('glow',.5,.5,.5,cx,topY+29.6,cz-1.2,0xff5a4a);
   }
   // ---------- container ship docked alongside ----------
   const sx=-152,sz=607.5,deckY=4.6;
   box('solid',110,8.2,17.4,sx,deckY-4.1,sz,0x273d4c);          // hull
   box('solid',101,2.2,18.2,sx-1,deckY+.6,sz,0x9c3f33);         // waterline stripe
   box('solid',110,.5,17.8,sx,deckY+.1,sz,0x5a6a72);            // deck plate
   // bow taper
   const bow=new THREE.CylinderGeometry(.6,8.7,12,4,1,false);bow.rotateZ(-Math.PI/2);bow.scale(1,1,.98);bow.translate(sx-58,deckY-4.0,sz);put('solid',bow,0x273d4c);
   // containers on deck
   let ci2=0;
   for(let ix=0;ix<13;ix++)for(let iz=0;iz<5;iz++){
    if(ix>9&&iz>1)continue;
    const bx=sx-50+ix*7.1,bz=sz-6.6+iz*3.2;
    const h=1+((ix*3+iz*5+ci2)%3);ci2++;
    for(let k=0;k<h;k++)box('container',6.7,2.5,2.6,bx,deckY+1.65+k*2.56,bz,contCols[(ix+iz*2+ci2)%contCols.length]);
   }
   // stern superstructure & funnel (east end)
   box('solid',15,11,15.5,sx+42,deckY+5.8,sz,0xebe8e0);
   box('glass',15.2,1.5,15.7,sx+42,deckY+9.6,sz,0x39525e);
   box('glass',13.2,1.3,15.9,sx+42,deckY+6.8,sz,0x39525e);
   cyl('solid',2.3,2.6,5.4,10,sx+46.5,deckY+14.2,sz,0x273d4c);
   cyl('glow',2.34,2.34,1.2,10,sx+46.5,deckY+16.2,sz,0xc95b3f);
   box('metal',.3,7,0.3,sx+38,deckY+14.5,sz,0xd8dde0);
   // mooring lines
   for(const lx of [sx-44,sx-20,sx+10,sx+36])tubeBetween('metal',lx,deckY+1,wz+8.2,lx,topY+.9,wz+8.2,.07,0x3c464c,4);
  }
 }


 // ---------- Watts Towers ----------
 {
  const gx=70,gz=368,gy=GS(gx,gz);
  const spires=[[66.5,368,12.8,2.6,.9],[71.2,365.6,15.2,2.9,1.3],[72.6,370.4,11.4,2.4,.7],[68.2,372,9.6,2.2,.4]];
  const bands=[0xe7e2d4,0x4d9aa8,0xd06a4a,0xd9b35c];
  for(const [tx,tz,h,r,drift] of spires){
   const legs=5;
   for(let k=0;k<legs;k++){
    const a=k*Math.PI*2/legs;
    tubeBetween('solid',tx+Math.cos(a)*r,gy,tz+Math.sin(a)*r,tx+drift*.5,gy+h,tz+drift*.3,.11,bands[k%bands.length],4);
   }
   for(let ring=0;ring<5;ring++){
    const t=(ring+.7)/5.4,rr=r*(1-t*.82),yy=gy+h*t;
    const tg=new THREE.TorusGeometry(rr,.075,4,10);tg.rotateX(Math.PI/2);tg.translate(tx+drift*.5*t,yy,tz+drift*.3*t);
    put('solid',tg,bands[(ring+1)%bands.length]);
   }
   // mosaic ornaments
   for(let k=0;k<4;k++){
    const a=k*1.7+tx,rr=r*.6,yy=gy+h*(.35+k*.14);
    const dm=new THREE.OctahedronGeometry(.42,0);dm.translate(tx+Math.cos(a)*rr+drift*.4,tz*0+yy,tz+Math.sin(a)*rr);put('solid',dm,bands[(k+2)%bands.length]);
   }
  }
  // perimeter wall
  const wall=new THREE.TorusGeometry(5.6,.24,5,22);wall.rotateX(Math.PI/2);wall.scale(1,1,.88);wall.translate(gx,gy+.9,gz);put('solid',wall,0xcfc6b2);
  for(let k=0;k<16;k++){
   const a=k*Math.PI/8;
   box('solid',.2,1.8,.2,gx+Math.cos(a)*5.6,gy+.9,gz+Math.sin(a)*5.6*.88,bands[k%4]);
  }
  addCircleCollider(gx,gz,6.0);reserve(gx,gz,6.2,5.6,0);
  signBoardSmall(gx,gy+2.7,gz+9.5,'WATTS TOWERS',0xc96a4f,9,1.5,0);
  for(const [tx,tz] of [[80,360],[58,356],[82,378],[54,380]])tree(tx,tz,1.0);
 }

 // ---------- Baldwin Hills — oil pumpjacks & overlook ----------
 {
  const gy0=GS(-250,172);
  for(const [px2,pz2,ph] of [[-264,168,4.4],[-246,164,4.2],[-256,181,4.6],[-238,178,4.0],[-270,182,4.3]]){
   const gy=GS(px2,pz2),rot=(px2*7+pz2)%2?0.25:-0.35;
   const c=Math.cos(rot),s=Math.sin(rot);
   // A-frame
   tubeBetween('metal',px2-Math.sin(rot)*2.2,gy,pz2-Math.cos(rot)*2.2,px2,gy+5.2,pz2,.2,0x8b5f45,5);
   tubeBetween('metal',px2+Math.sin(rot)*2.2,gy,pz2+Math.cos(rot)*2.2,px2,gy+5.2,pz2,.2,0x8b5f45,5);
   // walking beam
   box('metal',8.2,.55,.7,px2+c*0.4,gy+5.45,pz2-s*0.2,0x3f484e,rot,0,.12);
   // horse head (front = -local x)
   box('solid',1.4,2.4,.9,px2-Math.cos(rot)*4.2,gy+5.0,pz2+Math.sin(rot)*4.2,0xa8442f,rot);
   // counterweight
   const cw=new THREE.CylinderGeometry(1.15,1.15,.36,10);cw.rotateX(Math.PI/2);cw.translate(px2+Math.cos(rot)*3.6,gy+4.4,pz2-Math.sin(rot)*3.6);put('metal',cw,0x3a4247);
   box('solid',2.6,1.5,2.4,px2+Math.cos(rot)*5.2,gy+.75,pz2-Math.sin(rot)*5.2,0x6f5a4b,rot);
   addCircleCollider(px2,pz2,3.4);
  }
  reserve(-250,174,30,17,0);
  signBoardSmall(-248,gy0+3.1,154,'BALDWIN HILLS',0xc98f3f,11,1.6,0);
  for(const [tx,tz] of [[-266,160],[-228,158],[-276,176],[-222,186],[-258,192],[-236,154]])tree(tx,tz,.75,1);
 }

 // ---------- Mulholland Drive scenic overlook ----------
 {
  const px2=-431, pz2=-336.5, gy=GS(px2,pz2);
  // low stone wall & telescopes
  for(let k=-3;k<=3;k++)box('concrete',1.6,.9,.7,px2+.3+k*1.5,gy+.45,pz2+2.8-k*.45,0xb9b2a4);
  cyl('metal',.12,.18,1.1,6,px2-2.2,gy+.55,pz2+1.2,0x5b6a73);
  cyl('metal',.16,.22,1.3,6,px2-2.2,gy+1.55,pz2+1.4,0x3f4c54,0,0,0);
  signBoardSmall(px2,gy+3.0,pz2-1.2,'MULHOLLAND DRIVE',0xd9b26a,10.5,1.7,-2.25);
  reserve(px2,pz2,7,6,0);
 }

 // ---------- Palisades Park strip (Santa Monica bluff) ----------
 {
  for(const z of [104,109,114,119,139,143,147])palm(-427.2,z,5.8,.5);
  for(const z of [106.5,111.5,116.5,141,145]){
   const gy=GS(-425.6,z);
   box('wood',.7,.14,2.4,-425.6,gy+.55,z,0x8a6b48);
   box('wood',.5,.5,.5,-425.6,gy+.27,z-1.0,0x6b533c);
   box('wood',.5,.5,.5,-425.6,gy+.27,z+1.0,0x6b533c);
  }
  signBoardSmall(-425.2,GS(-425.2,103)+3.0,103,'PALISADES PARK',0x3f7d5a,8.5,1.5,0);
 }

 // ---------- Long Beach — Shoreline Park & lighthouse ----------
 {
  const lx=136,lz=541,gy=GS(lx,lz);
  addSlab(lx,lz,10,8,gy+.04,'concrete');
  box('sidewalk',21,.14,15,lx,gy+.05,lz,0xd2cbbd);
  // octagonal brick lighthouse
  cyl('solid',2.7,3.5,9.5,8,lx,gy+4.8,lz,0xd8cfc0);
  cyl('solid',3.1,3.1,.6,8,lx,gy+.35,lz,0x9c8f7e);
  cyl('metal',2.0,2.9,1.4,8,lx,gy+10.1,lz,0x3d525e);
  cyl('glass',1.7,1.7,1.8,10,lx,gy+11.4,lz,0xbfe0ea);
  const cap=new THREE.ConeGeometry(2.3,2.1,8);cap.translate(lx,gy+13.4,lz);put('solid',cap,0xb64a3c);
  cyl('metal',.12,.26,1.2,6,lx,gy+14.8,lz,0x45535c);
  addCircleCollider(lx,lz,3.6);reserve(lx,lz,3.8,3.8,0);
  signBoardSmall(lx,gy+3.2,lz+9.5,'SHORELINE PARK',0x3f7d5a,9.5,1.5,0);
  // waterfront promenade, palms & benches
  addSlab(150,512,46,3.2,gy+.03,'concrete');
  box('sidewalk',92,.12,5.5,150,gy+.04,512.5,0xd5cec0);
  for(let x=108;x<=194;x+=9)palm(x,519.2,5.8,.5);
  for(let x=116;x<=188;x+=18){
   box('wood',2.6,.14,.7,x,gy+.58,506.4,0x8a6b48);
   box('wood',.5,.5,.5,x-1,gy+.28,506.4,0x6b533c);box('wood',.5,.5,.5,x+1,gy+.28,506.4,0x6b533c);
  }
  for(const [tx,tz] of [[118,544],[160,548],[176,540],[112,530]])tree(tx,tz,.95);
 }

 // =====================================================================================
 // 8. CITY FRONTAGE & SKYLINE INFILL
 // =====================================================================================
 const TINTS={
  resid:[0xece3d3,0xdfcfb8,0xd2b99c,0xe8d8c4,0xcfb8a0,0xdcc4ae,0xeadcc8,0xc7b09a,0xf0e6d6,0xbfa58c,0xd9b8a0,0xc6c9b4,0xe6d3b3,0xb7a58f,0xe9e2d8,0xd4c2a8],
  office:[0xdcd5c7,0xc9c2b4,0xc0b7a7,0xe3dccd,0xaba59c,0xc9b096,0xb9a999,0xd6c9b4,0x9c7a66,0x8f8c86,0xc7bfa9,0xa67c64,0xb9b3a6],
  glass:[0xa9c0cd,0xc2d1d8,0x8fa7b5,0xd0dadf,0x9aa39c,0x8d9da5,0xb9a98f,0x748c99,0xa8aeb0],
  indus:[0xcfcbc0,0xbfbcb2,0xd8d4c8,0xb4b0a4,0xa9a59a,0x9a7a65,0x8f9a9c],
 };
 function sampleRoadAt(road,s){
  const S=road.S;let lo=0,hi=S.length-1;
  while(hi-lo>1){const m=(lo+hi)>>1;if(S[m].s<s)lo=m;else hi=m;}
  const a=S[lo],b=S[hi],t=clamp((s-a.s)/((b.s-a.s)||1),0,1);
  let tx=a.tx+(b.tx-a.tx)*t,tz=a.tz+(b.tz-a.tz)*t;const tl=Math.hypot(tx,tz)||1;tx/=tl;tz/=tl;
  return {x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t,y:a.y+(b.y-a.y)*t,tx,tz,nx:-tz,nz:tx};
 }
 function pickTint(arr){return arr[Math.floor(rand()*arr.length)];}
 const STYLES={
  dt:{depth:[9,12],front:[10,14.5],skip:.07},
  hollywood:{depth:[9,12.5],front:[9,14],skip:.09},
  beverly:{depth:[8,11],front:[9,13],skip:.1},
  sm:{depth:[7.5,10],front:[8,12],skip:.12},
  longbeach:{depth:[8,12],front:[9,14],skip:.11},
  southla:{depth:[7,10],front:[8,12],skip:.12},
  suburb:{depth:[7,10],front:[8,12],skip:.12},
 };
 function districtKind(x,z){
  if(x>14&&x<140&&z>-100&&z<98)return 'dt';
  if(x>-176&&x<46&&z>-334&&z<-276)return 'hollywood';
  if(x>-340&&x<-100&&z>-194&&z<94)return 'beverly';
  if(x>-430&&x<-220&&z>-116&&z<242)return 'sm';
  if(x>40&&x<290&&z>460&&z<588)return 'longbeach';
  if(x>-200&&x<280&&z>120&&z<460)return 'southla';
  return 'suburb';
 }
 // extra downtown tower infill between the signature buildings
 {
  let added=0;
  for(let z=-98;z<=94&&added<20;z+=12){
   for(let x=36;x<=108&&added<20;x+=12){
    const jx=x+(rand()-.5)*4,jz=z+(rand()-.5)*4;
    const r=rand();
    const w=10.5+rand()*2.6,d=10.5+rand()*2.4;
    const h=r<.55?46+rand()*36:r<.85?66+rand()*40:34+rand()*22;
    const fam=r<.72?'glass':'office';
    if(!footprintSiteOk(jx,jz,w/2,d/2,0,{margin:2.0,pad:1.0,maxHill:40}))continue;
    const y=siteBase(jx,jz,w/2,d/2,0);
    addBuilding(jx,y,jz,w,d,h,fam,pickTint(TINTS[fam]),0,true,{units:false,crown:rand()<.4?0xffdca0:undefined,roofTint:0x8a8a84});
    added++;buildingCount++;
   }
  }
 }
 function sideStreetWidth(cls){return cls==='freeway'?1.5:cls==='dirt'?.8:cls==='arterial'?2.0:cls==='highway'?1.8:cls==='pier'?0:1.5;}
 // Clearance from a frontage point to the kerb of any *other* road (cross streets, freeways, trails).
 // Used to cut each street into real, buildable block faces between intersections.
 function otherKerbClear(x,z,selfDef){
  const cx=Math.floor(x/CELL),cz=Math.floor(z/CELL);
  const list=qGrid.get((cx+64)*256+(cz+64));
  if(!list)return 99;
  let best=99;
  for(let k=0;k<list.length;k++){
   const e=list[k],rd=ROADS[e.r];
   if(rd.def===selfDef)continue;
   const A=rd.S[e.i],B=rd.S[e.i+1];
   const dx=B.x-A.x,dz=B.z-A.z,l2=dx*dx+dz*dz||1e-6;
   let t=((x-A.x)*dx+(z-A.z)*dz)/l2;t=t<0?0:t>1?1:t;
   const d=Math.hypot(x-(A.x+dx*t),z-(A.z+dz*t));
   const c=d-rd.hw-sideStreetWidth(rd.def.cls);
   if(c<best)best=c;
  }
  return best;
 }
 // Buildable frontage intervals along one side of a road, between crossing corridors.
 function frontageIntervals(road,side,hw,sw){
  const total=road.S[road.S.length-1].s,off=hw+sw+0.70,step=1.6,out=[];
  let start=null,prev=0;
  for(let s=0;s<=total+0.001;s+=step){
   const ss=Math.min(s,total);
   const smp=sampleRoadAt(road,ss);
   const px=smp.x+smp.nx*side*off,pz=smp.z+smp.nz*side*off;
   const free=otherKerbClear(px,pz,road.def)>=0.72;
   if(free){if(start===null)start=prev;}
   else if(start!==null){out.push([start,prev]);start=null;}
   prev=ss;
  }
  if(start!==null)out.push([start,total]);
  return out.filter(iv=>iv[1]-iv[0]>=4.6);
 }
 function addFrontage(road,factor=1,isMajor=false){
  const def=road.def,hw=road.hw;
  const sw=sideStreetWidth(def.cls);
  for(const side of [-1,1]){
   const ivs=frontageIntervals(road,side,hw,sw);
   for(const [ia,ib] of ivs){
    if(buildingCount>=BUILDING_CAP)return;
    let s=ia+0.15;
    while(s<ib-4.2&&buildingCount<BUILDING_CAP){
     const smp0=sampleRoadAt(road,Math.min(s+2,ib));
     const kind=districtKind(smp0.x,smp0.z),st=STYLES[kind];
     const rem=ib-s;
     let frontW=st.front[0]+rand()*(st.front[1]-st.front[0]);
     if(frontW>rem||rem-frontW<3.4)frontW=rem;
     if(frontW<4.2)break;
     const mid=s+frontW/2;
     if(factor<1&&rand()>factor){s+=frontW+.3;continue;}
     if(rand()<st.skip){s+=frontW+.3;continue;}
     const baseDepth=st.depth[0]+rand()*(st.depth[1]-st.depth[0]);
     const setback=.55+rand()*.95;
     // Fit the lot to the block: try sliding along the block face (clears corner buildings on
     // crossing streets) and shrink depth on narrow grid blocks instead of rejecting the lot.
     let depth=baseDepth,x=0,z=0,placed=false,chosenS=s,rot=0;
     for(let ts=s;ts+frontW<=ib+0.01&&!placed;ts+=1.4){
      const tmid=ts+frontW/2;
      const smp=sampleRoadAt(road,tmid);
      const nx=-smp.tz*side,nz=smp.tx*side;
      rot=Math.atan2(smp.tx,smp.tz);
      for(let shrink=0;shrink<4;shrink++){
       depth=baseDepth*(shrink===0?1:shrink===1?.8:shrink===2?.62:.48);
       if(depth<4.2)break;
       const off=hw+sw+setback+depth/2;
       x=smp.x+nx*off;z=smp.z+nz*off;
       if(footprintSiteOk(x,z,depth/2,frontW/2,rot,{margin:.5,pad:.16,maxHill:isMajor?46:30,maxSlope:isMajor?5.2:3.6})){placed=true;chosenS=ts;break;}
      }
     }
     if(!placed){s+=1.6;continue;}
     const s2=chosenS;
     let family='resid',h,tint,roofTint;
     const r=rand();
     if(kind==='dt'){
      if(r<.6){family='office';h=11+rand()*10;}
      else if(r<.85){family='glass';h=19+rand()*13;}
      else{family='resid';h=10+rand()*6;}
     } else if(kind==='hollywood'){
      if(r<.58){family='office';h=9+rand()*10;}
      else if(r<.86){family='resid';h=8+rand()*6;}
      else{family='glass';h=18+rand()*12;}
     } else if(kind==='beverly'){
      if(r<.58){family='office';h=8+rand()*7;}
      else{family='resid';h=7.5+rand()*6;}
      if(rand()<.08)h+=11;
     } else if(kind==='sm'){
      if(r<.66){family='resid';h=6.5+rand()*5.5;}
      else{family='office';h=9+rand()*7;}
     } else if(kind==='longbeach'){
      if(r<.46){family='resid';h=8+rand()*7;}
      else if(r<.86){family='office';h=9+rand()*10;}
      else{family='glass';h=19+rand()*12;}
     } else if(kind==='southla'){
      if(r<.22&&z>300&&x>40){family='indus';h=7+rand()*6;}
      else{family='resid';h=5.6+rand()*4.0;if(rand()<.14)h+=3;}
     } else {
      if(r<.1&&z>-430&&z<430){family='office';h=8+rand()*8;}
      else{family='resid';h=5.4+rand()*4.2;if(rand()<.12)h+=3;}
     }
     tint=pickTint(TINTS[family]);
     roofTint=family==='resid'?pickTint(ROOF_TINTS):pickTint(FLAT_ROOF_TINTS);
     const y=siteBase(x,z,depth/2,frontW/2,rot);
     addBuilding(x,y,z,depth,frontW,h,family,tint,rot,true,{roofTint});
     buildingCount++;
     s=s2+frontW+.55+rand()*.45;
    }
   }
  }
 }
 // =====================================================================================
 // 7b. ORIGINAL CHARACTER HOMES — three bespoke, fully detailed hero estates
 // =====================================================================================
 function heroKit(x,y,z,rot){
  const loc=(bucket,geo,lx,ly,lz,hex=0xffffff)=>{geo.translate(lx,ly,lz);if(rot)geo.rotateY(rot);geo.translate(x,y,z);put(bucket,geo,hex);return geo;};
  const lb=(bucket,w,h,d,lx,ly,lz,hex=0xffffff,ry=0)=>{
   const g=new THREE.BoxGeometry(w,h,d);
   if(ry)g.rotateY(ry);
   g.translate(lx,ly,lz);if(rot)g.rotateY(rot);g.translate(x,y,z);
   put(bucket,g,hex);return g;
  };
  const lc=(bucket,rt,rb,h,seg,lx,ly,lz,hex=0xffffff)=>{
   const g=new THREE.CylinderGeometry(rt,rb,h,seg);
   g.translate(lx,ly,lz);if(rot)g.rotateY(rot);g.translate(x,y,z);
   put(bucket,g,hex);return g;
  };
  const wp=(lx,lz)=>{const c=Math.cos(rot),s=Math.sin(rot);return [x+lx*c+lz*s,z-lx*s+lz*c];};
  const collide=(lx,lz,hw,hd,ry=0)=>{const p=wp(lx,lz);addBoxCollider(p[0],p[1],hw,hd,rot+ry);};
  // per-pane night lighting: most rooms are lit, a few stay dark, with warm-to-amber variation
  const glowTint=(lx,ly,lz)=>{
   const r=hash2(lx*4.7+ly*2.3+17.1,lz*3.9+ly*1.7-9.4);
   return r<.16?0:r<.46?0xffd28a:r<.78?0xffe2b0:0xf3bd72;
  };
  const winZ=(lx,ly,lz,ww,wh,dir=1,glow=true,frame=0x3a342d,glass=0x1e313c,trim=0xf1eadb)=>{
   const o=dir*.035;
   lb('windowGlass',ww,wh,.07,lx,ly,lz+o,glass);
   lb('solid',ww+.3,.13,.15,lx,ly+wh/2+.065,lz+o+dir*.03,trim);
   lb('solid',ww+.3,.13,.15,lx,ly-wh/2-.065,lz+o+dir*.03,trim);
   lb('solid',.13,wh+.26,.15,lx-ww/2-.065,ly,lz+o+dir*.03,trim);
   lb('solid',.13,wh+.26,.15,lx+ww/2+.065,ly,lz+o+dir*.03,trim);
   lb('solid',.055,wh,.06,lx,ly,lz+o+dir*.04,frame);
   if(wh>1.55)lb('solid',ww,.055,.06,lx,ly+wh*.1,lz+o+dir*.04,frame);
   const gt=glow?glowTint(lx,ly,lz):0;
   if(gt)lb('windowGlow',ww-.12,wh-.12,.025,lx,ly,lz+dir*.076,gt);
  };
  const winX=(lx,ly,lz,ww,wh,dir=1,glow=true,frame=0x3a342d,glass=0x1e313c,trim=0xf1eadb)=>{
   const o=dir*.035;
   lb('windowGlass',.07,wh,ww,lx+o,ly,lz,glass);
   lb('solid',.15,.13,ww+.3,lx+o+dir*.03,ly+wh/2+.065,lz,trim);
   lb('solid',.15,.13,ww+.3,lx+o+dir*.03,ly-wh/2-.065,lz,trim);
   lb('solid',.15,wh+.26,.13,lx+o+dir*.03,ly,lz-ww/2-.065,trim);
   lb('solid',.15,wh+.26,.13,lx+o+dir*.03,ly,lz+ww/2+.065,trim);
   lb('solid',.06,wh,.055,lx+o+dir*.04,ly,lz,frame);
   if(wh>1.55)lb('solid',.06,.055,ww,lx+o+dir*.04,ly+wh*.1,lz,frame);
   const gt=glow?glowTint(lx*1.3+7.1,ly,lz):0;
   if(gt)lb('windowGlow',.025,wh-.12,ww-.12,lx+dir*.076,ly,lz,gt);
  };
  // stone-and-glass wall lantern for doors, garages and porches
  const sconce=(lx,ly,lz,dir=1,hex=0xffdfa6)=>{
   lb('metal',.09,.32,.09,lx,ly,lz,0x2c3235);
   lb('metal',.14,.07,.3,lx,ly+.22,lz+dir*.14,0x2c3235);
   lb('glow',.14,.25,.14,lx,ly,lz+dir*.13,hex);
   lb('metal',.2,.055,.2,lx,ly+.17,lz+dir*.13,0x2c3235);
  };
  // low garden bollard with a glowing cap (lights up at night)
  const bollard=(lx,lz,gy=.02,h=.56)=>{
   lb('metal',.12,h,.12,lx,gy+h/2,lz,0x2b3033);
   lb('metal',.19,.05,.19,lx,gy+h+.025,lz,0x23282b);
   lb('glow',.145,.11,.145,lx,gy+h-.07,lz,0xffd896);
  };
  // additive warm light pool on the ground/pavement below a lamp (night only)
  const groundPool=(lx,lz,w,d,yy=.085,hex=0xffe0a6)=>{
   const pg=new THREE.PlaneGeometry(w,d);pg.rotateX(-Math.PI/2);pg.translate(lx,yy,lz);
   if(rot)pg.rotateY(rot);pg.translate(x,y,z);put('lightPool',pg,hex);
  };
  const pool=(lx,lz,w,d,waterHex=0x1f7fa0)=>{
   lb('concrete',w+2.5,.22,d+2.5,lx,.07,lz,0xdcd3c0);
   lb('pool',w,.07,d,lx,.215,lz,waterHex);
   const cw=.34;
   lb('concrete',w+cw*2,.11,cw,lx,.225,lz+d/2+cw/2,0xece5d6);
   lb('concrete',w+cw*2,.11,cw,lx,.225,lz-d/2-cw/2,0xece5d6);
   lb('concrete',cw,.11,d,lx+w/2+cw/2,.225,lz,0xece5d6);
   lb('concrete',cw,.11,d,lx-w/2-cw/2,.225,lz,0xece5d6);
   lb('glow',.15,.12,.15,lx-w/2-.01,.3,lz+d/2-.35,0x9becff);
   lb('glow',.15,.12,.15,lx+w/2+.01,.3,lz-d/2+.35,0x9becff);
   const p=wp(lx,lz);
   addBoxCollider(p[0],p[1],w/2+.15,d/2+.15,rot);
  };
  return {loc,lb,lc,wp,winZ,winX,pool,collide,sconce,bollard,groundPool};
 }

 // ---------- Michael — "Villa Solana", a Mediterranean hills-style Beverly Hills estate ----------
 {
  const ox=HERO_HOUSES.michael.x,oz=HERO_HOUSES.michael.z;
  reserve(ox,oz,10.8,14.8,0);
  const oy=siteBase(ox,oz,10.8,14.8,0)+.35;
  const rot=Math.PI;
  const {lb,loc,lc,wp,winZ,winX,pool,collide,sconce,bollard,groundPool}=heroKit(ox,oy,oz,rot);
  const hx=0,hz=4.0,W=15.0,D=8.6,WH=6.55,fz=hz+D/2;
  const stucco=0xf0e5d0,trim=0xe8d8bd,terracotta=0xb35d42,walnut=0x6f4f36;
  // lot foundation & base walls
  lb('concrete',W+1.2,.8,D+1.2,hx,-.28,hz,0xc9beaa);
  lb('solid',W,WH,D,hx,WH/2,hz,stucco);
  lb('solid',W+.16,.58,D+.16,hx,.29,hz,0xd5c5a9);
  lb('solid',W+.22,.16,D+.22,hx,3.42,hz,trim);
  lb('solid',W+.28,.22,D+.28,hx,WH-.1,hz,trim);
  // corner pilasters
  for(const sx of [-1,1])for(const sz of [-1,1])lb('solid',.46,WH,.46,hx+sx*(W/2-.05),WH/2,hz+sz*(D/2-.05),0xe9dbc2);
  // terracotta gable roof (ridge along X)
  putGableRoof((b,g,hex)=>loc(b,g,hx,0,hz,hex),0,0,0,W+.2,D+.2,WH,2.65,false,terracotta,stucco,trim,lowSpec);
  // entry portico: generous steps, columns and an iron-railed balcony above
  const px=-1.75;
  lb('solid',5.3,.3,2.15,px,.15,fz+1.07,0xdfd4c0);
  lb('concrete',5.5,.16,.6,px,.08,fz+2.42,0xd2c8b5);
  lb('concrete',4.7,.14,.42,px,.07,fz+2.88,0xc8beab);
  for(const sx of [-2.08,2.08]){
   const cx=px+sx,cz=fz+1.92;
   lb('solid',.62,.3,.62,cx,.45,cz,0xe8dcc6);
   lc('solid',.2,.235,3.0,12,cx,1.98,cz,0xf4ebda);
   lb('solid',.58,.22,.58,cx,3.52,cz,0xe8dcc6);
   collide(cx,cz,.34,.34);
  }
  lb('solid',5.75,.26,2.6,px,3.74,fz+1.2,0xe4d5ba);
  lb('solid',5.95,.12,2.75,px,3.92,fz+1.22,trim);
  // balcony wrought-iron railing
  for(const bx of [-2.62,-1.9,-1.2,-.5,.2,.9,1.6,2.62])lb('metal',.05,.86,.05,px+bx,4.42,fz+2.45,0x2f3336);
  for(const sz of [-.28,.34,.96,1.58,2.2]){lb('metal',.05,.86,.05,px-2.6,4.42,fz+1.3,0x2f3336);lb('metal',.05,.86,.05,px+2.6,4.42,fz+1.3,0x2f3336);}
  lb('metal',5.3,.07,.07,px,4.88,fz+2.45,0x2f3336);
  for(const sx of [-2.6,2.6])lb('metal',.07,.07,2.45,sx===0?px:px+sx,4.88,fz+1.25,0x2f3336);
  // front door with glazed side lights & transom
  const doorY=1.5,doorW=1.75,doorH=2.3;
  lb('wood',doorW,doorH,.12,px,doorY,fz+.06,walnut);
  lb('windowGlass',doorW*.52,.72,.05,px,doorY+.5,fz+.14,0x243742);
  lb('windowGlow',doorW*.44,.62,.02,px,doorY+.5,fz+.18,0xffd489);
  lb('solid',doorW+.34,.16,.2,px,doorY+doorH/2+.1,fz+.08,trim);
  lb('solid',.16,doorH+.2,.2,px-doorW/2-.09,doorY,fz+.08,trim);
  lb('solid',.16,doorH+.2,.2,px+doorW/2+.09,doorY,fz+.08,trim);
  lb('windowGlass',doorW-.1,.42,.06,px,doorY+doorH/2+.4,fz+.1,0x243742);
  lb('windowGlow',doorW-.24,.3,.02,px,doorY+doorH/2+.4,fz+.15,0xffd489);
  lb('metal',.07,.34,.1,px+.55,doorY-.1,fz+.16,0xd8c389); // brass pull
  // ground + upper front windows
  winZ(-5.65,1.78,fz,1.65,2.0,1,true,0x4d443a,0x1d303a,trim);
  winZ(-5.35,4.85,fz,1.55,1.6,1,true,0x4d443a,0x1d303a,trim);
  winZ(px,4.88,fz,1.85,2.2,1,true,0x4d443a,0x20333d,trim);
  winZ(1.55,4.85,fz,1.55,1.6,1,true,0x4d443a,0x1d303a,trim);
  winZ(5.35,4.85,fz,1.55,1.6,1,true,0x4d443a,0x1d303a,trim);
  // attached two-car garage with slatted walnut door
  lb('solid',4.7,.26,.18,hx+3.95,.39,fz+.02,trim);
  lb('wood',4.0,2.32,.12,hx+3.95,1.52,fz+.06,0x7b5b3e);
  for(let k=0;k<5;k++)lb('solid',4.0,.035,.05,hx+3.95,.72+k*.4,fz+.13,0x5d432c);
  lb('windowGlass',1.5,.32,.05,hx+3.95,2.46,fz+.14,0x243742);
  lb('windowGlow',1.38,.24,.02,hx+3.95,2.46,fz+.18,0xffd489);
  lb('solid',4.34,.16,.2,hx+3.95,2.78,fz+.07,trim);
  // warm wall lanterns flanking the entrance & garage, plus walkway bollards
  sconce(px-1.42,2.72,fz,1);sconce(px+1.42,2.72,fz,1);
  sconce(hx+1.3,2.28,fz,1);sconce(hx+6.6,2.28,fz,1);
  for(const [lx2,lz2] of [[px-1.25,11.2],[px+1.25,11.2],[px-1.25,13.4],[px+1.25,13.4]]){
   bollard(lx2,lz2,.02,.52);groundPool(lx2,lz2,2.8,2.8,.085,0xffdc9a);
  }
  groundPool(px,fz+1.05,4.4,3.0,.33,0xffdd9a);
  // side elevations
  for(const side of [-1,1]){
   const wx=side*W/2;
   for(const wz of [hz-2.15,hz+2.05]){winX(wx,1.78,wz,1.55,1.9,side,true,0x4d443a,0x1d303a,trim);winX(wx,4.85,wz,1.45,1.5,side,true,0x4d443a,0x1d303a,trim);}
  }
  // rear elevation facing the pool — tall French doors and flanking windows
  const bz=hz-D/2;
  winZ(0,1.62,bz,2.5,2.25,-1,true,0x4d443a,0x20333d,trim);
  winZ(-4.7,1.78,bz,1.55,1.9,-1,true,0x4d443a,0x1d303a,trim);
  winZ(4.7,1.78,bz,1.55,1.9,-1,true,0x4d443a,0x1d303a,trim);
  winZ(-4.35,4.85,bz,1.45,1.5,-1,true,0x4d443a,0x1d303a,trim);
  winZ(4.35,4.85,bz,1.45,1.5,-1,true,0x4d443a,0x1d303a,trim);
  // driveway, entry walk, garden walls, gate piers
  lb('concrete',4.6,.17,7.7,hx+3.95,.085,fz+3.85,0xd6cfc1);
  lb('concrete',1.7,.12,5.1,px,.06,fz+3.6,0xdcd4c5);
  // garden walls split for a pedestrian gate (walk to the door) and a wide car gate
  for(const seg of [[-10.5,-2.85],[-0.65,1.1],[6.7,10.4]]){
   const cx=(seg[0]+seg[1])/2,ww=seg[1]-seg[0];
   lb('solid',ww,1.12,.34,cx,.56,15.28,0xece0cb);
   lb('solid',ww+.16,.1,.48,cx,1.17,15.28,terracotta);
   collide(cx,15.28,ww/2,.22);
  }
  // pedestrian gate piers at the entry walk
  for(const gx of [-2.85,-0.65]){
   lb('solid',.42,1.42,.42,gx,.71,15.28,0xe6d8c0);
   lb('solid',.56,.12,.56,gx,1.46,15.28,terracotta);
   lb('glow',.16,.2,.16,gx,1.62,15.28,0xffe2a8);
   collide(gx,15.28,.24,.24);
   groundPool(gx,14.2,2.2,2.6,.085,0xffdc9a);
  }
  // vehicle gate piers & open wrought-iron leaves parked along both sides of the drive
  for(const gx of [1.32,6.58]){
   lb('solid',.58,1.85,.58,gx,.925,15.3,0xe6d8c0);
   lb('solid',.72,.14,.72,gx,1.9,15.3,terracotta);
   lb('glow',.16,.2,.16,gx,2.08,15.3,0xffe2a8);
   collide(gx,15.3,.32,.32);
  }
  for(const side of [1.43,6.47]){
   for(let k=0;k<8;k++)lb('metal',.045,1.26,.045,side,.74,14.95-k*.28,0x252b2f);
   lb('metal',.07,.07,2.15,side,1.4,13.9,0x252b2f);
   lb('metal',.07,.07,2.15,side,.32,13.9,0x252b2f);
   collide(side,13.9,.12,1.1);
  }
  // front & rear lawns
  lb('lawn',4.5,.07,5.8,-7.1,.035,12.0,0xd4e6c2);
  lb('lawn',3.0,.07,5.8,7.9,.035,12.0,0xd4e6c2);
  lb('lawn',3.4,.07,9.6,-7.95,.035,-9.0,0xd4e6c2);
  lb('lawn',2.3,.07,9.6,8.55,.035,-9.0,0xd4e6c2);
  // clipped perimeter hedges enclosing the garden (sides & back)
  for(const sx of [-10.45,10.45]){lb('foliage',.55,.92,27.2,sx,.46,-.4,0x456c36);collide(sx,-.4,.3,13.6);}
  lb('foliage',20.4,.92,.55,0,.46,-14.45,0x456c36);collide(0,-14.45,10.2,.3);
  // pool & pergola terrace in the back garden
  pool(-2.3,-9.15,3.8,7.2,0x1f7fa0);
  lb('concrete',5.7,.2,7.4,3.9,.08,-7.2,0xdad1bf);
  for(const [px2,pz2] of [[1.35,-3.8],[6.45,-3.8],[1.35,-10.6],[6.45,-10.6]])lb('wood',.18,2.65,.18,px2,1.32,pz2,0x6d4b33);
  for(const pz2 of [-3.8,-10.6])lb('wood',5.6,.16,.22,3.9,2.7,pz2,0x6d4b33);
  for(let k=0;k<7;k++)lb('wood',.12,.12,7.1,1.6+k*.78,2.78,-7.2,0x7a573c);
  // sun loungers & patio table
  for(const [lx2,lz2] of [[-5.9,-8.2],[-5.9,-10.2]]){
   lb('wood',1.9,.12,.68,lx2,.42,lz2,0xd9c9ad);
   lb('wood',.45,.5,.68,lx2-.75,.74,lz2,0xd9c9ad,0);
   lb('metal',.08,.4,.08,lx2-.65,.2,lz2-.28,0x4a4f52);lb('metal',.08,.4,.08,lx2-.65,.2,lz2+.28,0x4a4f52);
   lb('metal',.08,.4,.08,lx2+.65,.2,lz2-.28,0x4a4f52);lb('metal',.08,.4,.08,lx2+.65,.2,lz2+.28,0x4a4f52);
  }
  lb('wood',1.8,.09,.9,3.9,.95,-7.0,0x7d5a3d);
  for(const [ox2,oz2] of [[-1.05,0],[1.05,0],[0,-.9],[0,.9]])lb('wood',.5,.48,.5,3.9+ox2,.52,-7.0+oz2,0x6d4b33);
  // palms & planting
  for(const [lx2,lz2,ph,lean] of [[-8.4,12.2,6.5,.45],[8.8,12.6,6.0,.4],[-8.7,-12.2,7.0,.55],[8.7,-13.0,6.6,.5]]){
   const p=wp(lx2,lz2);palm(p[0],p[1],ph,lean,oy);
  }
  const hworld=wp(hx,hz);
  addBoxCollider(hworld[0],hworld[1],W/2,D/2,rot);
  const signPos=wp(px,fz+.16);
  signBoardSmall(signPos[0],oy+3.24,signPos[1],'VILLA SOLANA',0xc8a45c,2.85,.58,Math.PI);
  buildingCount++;
 }

 // ---------- Franklin — "Casa Cielo", a warm two-storey craftsman home in South LA ----------
 {
  const ox=HERO_HOUSES.franklin.x,oz=HERO_HOUSES.franklin.z;
  reserve(ox,oz,10.8,14.8,0);
  const oy=siteBase(ox,oz,10.8,14.8,0)+.35;
  const rot=Math.PI;
  const {lb,loc,lc,wp,winZ,winX,pool,collide,sconce,bollard,groundPool}=heroKit(ox,oy,oz,rot);
  const hx=-.7,hz=1.0,W=11.8,D=8.2,WH=5.95,fz=hz+D/2;
  const wall=0xe8d8bd,trim=0xf3ead9,woodDark=0x4a3526,brick=0x9a5b46,roofCol=0x544b45,doorCol=0x3f5a50;
  lb('concrete',W+1.3,.8,D+1.3,hx,-.28,hz,0xc9beaa);
  lb('solid',W,WH,D,hx,WH/2,hz,wall);
  lb('solid',W+.16,.62,D+.16,hx,.31,hz,brick);
  lb('solid',W+.2,.16,D+.2,hx,3.12,hz,trim);
  lb('solid',W+.24,.2,D+.24,hx,WH-.1,hz,trim);
  // deep front porch slab & steps (left of the garage)
  const pcx=-2.55,pw=6.35;
  lb('solid',pw,.32,2.2,pcx,.16,fz+1.08,0xd9ccb4);
  lb('concrete',pw+.3,.16,.55,pcx,.08,fz+2.43,0xcfc2ac);
  lb('concrete',pw-.6,.14,.42,pcx,.07,fz+2.88,0xc5b9a3);
  // tapered craftsman columns on rusticated brick piers
  for(const sx of [-2.55,2.55]){
   const cx=pcx+sx,cz=fz+1.92;
   lb('solid',.72,.95,.72,cx,.72,cz,brick);
   lb('solid',.84,.14,.84,cx,.26,cz,0x7d4638);
   lb('solid',.46,1.95,.46,cx,2.1,cz,trim);
   lb('solid',.62,.16,.62,cx,3.1,cz,trim);
   collide(cx,cz,.38,.38);
  }
  // porch beam + low pitched porch roof (matching main shingles)
  lb('solid',pw+.6,.26,.3,pcx,3.28,fz+1.95,trim);
  {
   const pg=new THREE.BoxGeometry(pw+.7,.16,2.65);
   pg.rotateX(.1);pg.translate(pcx,3.48,fz+1.16);if(rot)pg.rotateY(rot);pg.translate(ox,oy,oz);put('roof',pg,roofCol);
  }
  // main gable roof — front-facing gable
  putGableRoof((b,g,hex)=>loc(b,g,hx,0,hz,hex),0,0,0,W+.2,D+.2,WH,2.3,true,roofCol,wall,trim,lowSpec);
  // upper gable ornament (vent)
  lb('solid',1.15,.7,.14,hx,WH+1.05,fz+.06,trim);
  lb('solid',.75,.36,.05,hx,WH+1.05,fz+.13,0x2c3337);
  // front door & sidelights (under porch)
  const dx=-3.15,doorW=1.04,doorH=2.18,doorY=1.42;
  lb('wood',doorW,doorH,.12,dx,doorY,fz+.06,doorCol);
  lb('windowGlass',doorW*.6,.56,.05,dx,doorY+.5,fz+.14,0x23353f);
  lb('windowGlow',doorW*.52,.46,.02,dx,doorY+.5,fz+.18,0xffd489);
  lb('solid',doorW+.3,.15,.2,dx,doorY+doorH/2+.09,fz+.08,trim);
  lb('solid',.15,doorH+.2,.2,dx-doorW/2-.08,doorY,fz+.08,trim);
  lb('solid',.15,doorH+.2,.2,dx+doorW/2+.08,doorY,fz+.08,trim);
  winZ(-1.52,1.78,fz,1.35,1.55,1,true,woodDark,0x1e303a,trim);
  winZ(-4.55,1.78,fz,1.3,1.55,1,true,woodDark,0x1e303a,trim);
  // upper windows with dark shutters
  for(const wx of [-4.35,-2.25,-.15,1.95]){
   winZ(wx,4.55,fz,1.42,1.45,1,true,woodDark,0x1e303a,trim);
   for(const sxx of [-1,1])lb('solid',.3,1.5,.08,wx+sxx*1.0,4.55,fz+.06,0x3c564c);
  }
  // attached garage on the west (local +X) side with a paneled wooden door
  const gx=hx+3.15,gdoorW=3.35,gdoorH=2.3;
  lb('solid',gdoorW+.45,.26,.18,gx,.43,fz+.02,trim);
  lb('wood',gdoorW,gdoorH,.12,gx,1.55,fz+.06,0x876846);
  for(let k=0;k<4;k++){
   lb('solid',.06,gdoorH-.16,.05,gx-gdoorW/2+.62+k*.7,1.55,fz+.13,0x5e4932);
   lb('solid',gdoorW-.14,.045,.05,gx,.72+k*.52,fz+.13,0x5e4932);
  }
  lb('windowGlass',1.35,.3,.05,gx,2.48,fz+.14,0x243742);
  lb('windowGlow',1.23,.22,.02,gx,2.48,fz+.18,0xffd489);
  lb('solid',gdoorW+.6,.16,.2,gx,2.84,fz+.07,trim);
  // warm craftsman lanterns: flanking the door, a porch pendant & walkway bollards
  sconce(dx-1.05,2.55,fz,1);sconce(dx+1.05,2.55,fz,1);
  lb('metal',.06,.5,.06,pcx,3.02,fz+1.32,0x2c3235);
  lb('metal',.34,.08,.34,pcx,2.78,fz+1.32,0x2c3235);
  lb('glow',.2,.26,.2,pcx,2.66,fz+1.32,0xffd995);
  for(const [lx2,lz2] of [[dx-1.0,9.7],[dx+1.0,9.7],[dx-1.0,12.1],[dx+1.0,12.1],[dx-1.0,14.2],[dx+1.0,14.2]]){
   bollard(lx2,lz2,.02,.52);groundPool(lx2,lz2,2.6,2.6,.085,0xffdc9a);
  }
  groundPool(pcx,fz+1.15,4.2,2.7,.33,0xffdd9a);
  // side & rear elevations
  for(const side of [-1,1]){
   const wx=hx+side*W/2;
   for(const wz of [hz-2.0,hz+1.75]){winX(wx,1.78,wz,1.35,1.55,side,true,woodDark,0x1e303a,trim);winX(wx,4.5,wz,1.35,1.4,side,true,woodDark,0x1e303a,trim);}
  }
  const bz=hz-D/2;
  winZ(hx-2.5,1.78,bz,1.5,1.7,-1,true,woodDark,0x1e303a,trim);
  winZ(hx+2.4,1.78,bz,1.5,1.7,-1,true,woodDark,0x1e303a,trim);
  winZ(hx,4.55,bz,1.45,1.4,-1,true,woodDark,0x1e303a,trim);
  // driveway, front walk, lawn borders & picket fence with opening
  lb('concrete',3.9,.17,10.9,gx,.085,fz+5.4,0xd4cdc0);
  lb('concrete',1.55,.13,8.3,dx,.065,fz+6.2,0xd8d0c1);
  // front & rear lawns
  lb('lawn',6.0,.07,6.2,-7.2,.035,11.7,0xd4e6c2);
  lb('lawn',2.4,.07,6.2,-1.0,.035,11.7,0xd4e6c2);
  lb('lawn',5.4,.07,6.2,7.4,.035,11.7,0xd4e6c2);
  lb('lawn',4.0,.07,9.4,-8.0,.035,-9.1,0xd4e6c2);
  lb('lawn',5.0,.07,9.4,7.4,.035,-9.1,0xd4e6c2);
  lb('lawn',5.2,.07,1.5,-2.6,.035,-3.75,0xd4e6c2);
  // low hedges along the façade + clipped perimeter hedges (sides & back)
  lb('foliage',2.6,.7,.7,-4.4,.36,fz+2.9,0x48673a);
  lb('foliage',1.3,.65,.7,.18,.34,fz+.75,0x48673a);
  for(const sx of [-10.45,10.45]){lb('foliage',.55,.92,27.2,sx,.46,-.4,0x456c36);collide(sx,-.4,.3,13.6);}
  lb('foliage',20.4,.92,.55,0,.46,-14.45,0x456c36);collide(0,-14.45,10.2,.3);
  // picket fence along the front boundary (whitewashed wood), open at drive & walk
  for(let x=-10.35;x<=10.35;x+=.48){
   if((x>gx-2.15&&x<gx+2.15)||(x>dx-1.0&&x<dx+1.0))continue;
   lb('wood',.16,.94,.08,x,.62,15.28,0xeee7d8);
   lb('wood',.24,.08,.2,x,1.09,15.28,0xe1d9c9);
  }
  for(const seg of [[-10.35,dx-1.1],[dx+1.1,gx-2.25],[gx+2.25,10.35]]){
   const a=seg[0],b=seg[1];if(b-a<.3)continue;
   lb('wood',b-a,.09,.09,(a+b)/2,.48,15.24,0xe6ded0);
   lb('wood',b-a,.09,.09,(a+b)/2,.86,15.24,0xe6ded0);
   collide((a+b)/2,15.24,(b-a)/2,.14);
  }
  // mailbox & address plaque
  lb('wood',.16,1.55,.16,dx-1.35,.78,14.95,0x5d4734);
  lb('metal',.55,.34,.42,dx-1.35,1.78,14.95,0x40606f);
  lb('glow',.08,.1,.3,dx-1.35,1.7,14.72,0xff5a4a);
  collide(dx-1.35,14.95,.28,.24);
  // backyard pool & deck
  pool(hx-1.9,-9.35,3.4,6.6,0x1f7fa0);
  lb('concrete',2.8,.17,5.4,hx+3.5,.075,-8.4,0xdad1bf);
  // basketball hoop beside the driveway
  lb('metal',.16,3.1,.16,6.2,1.55,-1.8,0x3c4448);collide(6.2,-1.8,.14,.14);
  lb('solid',1.3,.9,.1,6.2,3.15,-1.72,0xe8e4d8);
  lb('glow',.7,.06,.06,6.2,3.05,-1.65,0xff7a3a);
  lc('metal',.24,.24,.04,10,6.2,3.05,-1.55,0xd9572f);
  // patio set & BBQ
  lb('wood',1.5,.08,.8,hx+3.5,.82,-8.2,0x7c5b3d);
  for(const [ox2,oz2] of [[-1,0],[1,0]])lb('wood',.45,.46,.45,hx+3.5+ox2,.46,-8.2+oz2,0x6f5037);
  lb('metal',.75,.9,.6,hx+3.5,1.0,-10.2,0x343c41);
  lb('metal',.8,.2,.7,hx+3.5,1.56,-10.2,0x4a5359);
  // trees & palms
  for(const [lx2,lz2,ph,lean] of [[-8.9,11.8,5.9,.4],[9.0,13.0,6.2,.45],[-8.8,-12.8,6.4,.5],[8.6,-12.4,5.7,.4]]){
   const p=wp(lx2,lz2);palm(p[0],p[1],ph,lean,oy);
  }
  for(const [lx2,lz2] of [[-8.4,6.0],[7.6,7.2]]){const p=wp(lx2,lz2);tree(p[0],p[1],.75,0,oy);}
  const hworld=wp(hx,hz);
  addBoxCollider(hworld[0],hworld[1],W/2,D/2,rot);
  const signPos=wp(dx,fz+.17);
  signBoardSmall(signPos[0],oy+2.88,signPos[1],'CASA CIELO',0x9c7a4a,2.4,.55,Math.PI);
  buildingCount++;
 }

 // ---------- Trevor — "Last Chance", a weathered desert bungalow on the edge of Sundown ----------
 {
  const ox=HERO_HOUSES.trevor.x,oz=HERO_HOUSES.trevor.z;
  reserve(ox,oz,14.2,13.2,0);
  const oy=siteBase(ox,oz,14.2,13.2,0)+.35;
  const rot=Math.PI;
  const {lb,loc,lc,wp,winZ,winX,collide,sconce,bollard,groundPool}=heroKit(ox,oy,oz,rot);
  const hx=-2,hz=0,W=11.0,D=8.0,WH=2.95,fz=hz+D/2;
  const wall=0xb8a37f,trim=0x9c8664,roofCol=0x6e5a48,rust=0x8a563f,siding=0xa8936f;
  // sandy gravel yard & foundation
  lb('concrete',26.4,.1,25.6,0,.02,0,0xb19d78);
  lb('concrete',W+1.2,.7,D+1.2,hx,-.22,hz,0x8d8270);
  lb('solid',W,WH,D,hx,WH/2,hz,wall);
  lb('solid',W+.1,.32,D+.1,hx,.16,hz,0x81735f);
  // weathered horizontal siding bands on the front
  for(let k=0;k<4;k++)lb('solid',W+.04,.1,.06,hx,.62+k*.58,fz+.02,k%2?siding:0xad9875);
  // patched corrugated roof
  putGableRoof((b,g,hex)=>loc(b,g,hx,0,hz,hex),0,0,0,W+.1,D+.1,WH,1.55,false,roofCol,wall,trim,lowSpec);
  // crooked porch, posts & corrugated awning
  const pcx=-2.3,pw=5.5,pz=fz+1.15;
  lb('wood',pw,.22,2.2,pcx,.34,pz,0x7c6549);
  for(let k=0;k<5;k++)lb('solid',.05,.02,2.1,pcx-pw/2+.5+k*1.1,.46,pz,0x5b4a36);
  for(const sx of [-2.5,2.5]){
   lb('wood',.2,2.45,.2,pcx+sx,1.45,fz+2.1,0x63503b);
   lb('wood',.34,.12,.34,pcx+sx,2.7,fz+2.1,0x4d3e2e);
   collide(pcx+sx,fz+2.1,.16,.16);
  }
  {
   const pg=new THREE.BoxGeometry(pw+.7,.12,2.9);
   pg.rotateX(.11);pg.translate(pcx,2.86,fz+1.15);if(rot)pg.rotateY(rot);pg.translate(ox,oy,oz);put('roof',pg,0x7b6754);
  }
  lb('concrete',1.6,.16,.55,-2.3,.08,fz+2.38,0x8e8677);
  lb('wood',.18,2.4,.18,-.1,1.4,fz+2.1,0x63503b);
  // door & windows (one boarded up)
  const dx=-2.45,doorY=1.38,doorW=1.0,doorH=2.05;
  lb('wood',doorW,doorH,.12,dx,doorY,fz+.06,0x4d6664);
  lb('solid',doorW+.28,.14,.18,dx,doorY+doorH/2+.08,fz+.08,trim);
  lb('solid',.14,doorH+.18,.18,dx-doorW/2-.07,doorY,fz+.08,trim);
  lb('solid',.14,doorH+.18,.18,dx+doorW/2+.07,doorY,fz+.08,trim);
  lb('metal',.07,.3,.1,dx+.36,doorY-.05,fz+.15,0xb7a17a);
  winZ(-4.2,1.62,fz,1.15,1.25,1,true,0x3f352a,0x23323a,trim);
  // boarded-up front window to the right of the porch
  winZ(1.1,1.65,fz,1.35,1.3,1,false,0x3f352a,0x243139,trim);
  lb('wood',1.55,.16,.07,1.1,1.9,fz+.14,0x8d7150,.12);
  lb('wood',1.55,.16,.07,1.1,1.38,fz+.15,0x826747,-.14);
  winZ(3.55,1.65,fz,1.1,1.25,1,true,0x3f352a,0x23323a,trim);
  // side & rear windows
  for(const side of [-1,1]){
   const wx=hx+side*W/2;
   winX(wx,1.62,hz-1.4,1.0,1.1,side,true,0x3f352a,0x23323a,trim);
   winX(wx,1.62,hz+1.5,1.0,1.1,side,false,0x3f352a,0x23323a,trim);
  }
  const bz=hz-D/2;
  winZ(hx-2.2,1.62,bz,1.2,1.1,-1,true,0x3f352a,0x23323a,trim);
  winZ(hx+2.4,1.62,bz,1.2,1.1,-1,false,0x3f352a,0x23323a,trim);
  // improvised lean-to carport on the west side with a rusty pickup
  const cpx=8.0,cpw=5.3,cpd=7.6,cpz=-.6;
  for(const [px2,pz2] of [[cpx-cpw/2,cpz-cpd/2],[cpx+cpw/2,cpz-cpd/2],[cpx-cpw/2,cpz+cpd/2],[cpx+cpw/2,cpz+cpd/2]])lb('wood',.2,2.8,.2,px2,1.4,pz2,0x5c4a38);
  {
   const cg=new THREE.BoxGeometry(cpw+.9,.1,cpd+.8);cg.rotateZ(-.07);cg.translate(cpx,2.92,cpz);if(rot)cg.rotateY(rot);cg.translate(ox,oy,oz);put('roof',cg,0x88735f);
  }
  {
   // generic beaten-up pickup truck (original low-poly shape)
   const tx=cpx,tz=cpz+.2,ty=.08,tp=0x8c4d38;
   lb('solid',1.86,.55,4.7,tx,ty+.68,tz,0x25292b);          // chassis shadow
   lb('metal',1.9,.55,4.55,tx,ty+1.0,tz,tp);                 // lower body
   lb('metal',1.78,.5,1.55,tx,ty+1.45,tz+1.15,tp);           // bonnet
   lb('metal',1.72,.68,1.5,tx,ty+1.62,tz+.05,0x263640);      // cab glass
   lb('metal',1.78,.12,1.62,tx,ty+1.98,tz+.05,tp);           // roof
   lb('metal',1.9,.48,1.85,tx,ty+1.52,tz-1.35,0x6d4435);     // bed sides/base
   lb('wood',1.72,.08,1.78,tx,ty+1.78,tz-1.36,0x7a5f45);     // bed boards
   for(const sx of [-1,1])for(const dz of [-1.45,1.35]){
    const wg=new THREE.CylinderGeometry(.39,.39,.26,10);wg.rotateZ(Math.PI/2);wg.translate(tx+sx*.92,ty+.39,tz+dz);
    if(rot)wg.rotateY(rot);wg.translate(ox,oy,oz);put('solid',wg,0x17191b);
   }
   lb('glow',.34,.14,.06,tx-.62,ty+1.2,tz+2.29,0xf2e6c4);lb('glow',.34,.14,.06,tx+.62,ty+1.2,tz+2.29,0xf2e6c4);
   lb('glow',.3,.12,.06,tx-.62,ty+1.15,tz-2.3,0xa5352c);lb('glow',.3,.12,.06,tx+.62,ty+1.15,tz-2.3,0xa5352c);
   const p=wp(tx,tz);addBoxCollider(p[0],p[1],1.1,2.45,rot);
  }
  // yard clutter: oil drums, tyres, crates, generator, jerry cans, antenna
  for(const [dx2,dz2,hex] of [[5.4,10.4,0x8a4a36],[6.2,10.8,0x3f5f73],[6.0,10.0,0xb28a3e]]){
   lc('metal',.3,.3,.92,12,dx2,.5,dz2,hex);
   lc('metal',.32,.32,.05,12,dx2,.97,dz2,0x4d4a44);
   collide(dx2,dz2,.34,.34);
  }
  for(let k=0;k<3;k++){
   const tg=new THREE.TorusGeometry(.42,.16,6,12);tg.rotateX(Math.PI/2);tg.translate(10.6,.16+k*.3,9.9);
   if(rot)tg.rotateY(rot);tg.translate(ox,oy,oz);put('solid',tg,0x1c1f21);
  }
  lb('wood',1.1,.8,.9,10.9,.5,7.6,0x7e6244);
  lb('wood',.8,.6,.8,11.2,1.18,7.65,0x6e563b,.15);
  lb('metal',1.2,.75,.7,4.7,.48,11.2,0x4e5a5b);
  lb('metal',.35,.42,.3,4.1,.4,10.7,0xc08a3a);lb('metal',.35,.42,.3,4.5,.4,10.55,0xb0472f);
  // dead tree & scrub
  for(const [lx2,lz2,sz] of [[-11.2,8.4,1.0],[11.6,-9.0,.9],[-11.4,-8.6,.85]]){
   const p=wp(lx2,lz2);tree(p[0],p[1],sz,1,oy);
  }
  for(const [lx2,lz2,r] of [[-12.2,11.4,.5],[12.6,11.9,.55],[-12.6,-11.6,.6],[12.3,-11.3,.45],[-7.9,7.6,.36],[3.9,12.0,.4],[-12.0,2.6,.38]]){
   lb('foliage',r*2.2,r*.95,r*2.0,lx2,lz2>0?r*.4:r*.38,lz2,0x7e7c4b);
   lb('foliage',r*1.4,r*.7,r*1.3,lx2+r*.8,r*.3,lz2-r*.5,0x8a8752);
  }
  // rusty chain-link / scrap fence around the lot (wide front opening for the yard & carport)
  for(let x=-13.6;x<=13.6;x+=2.2){
   if(x>-3.4&&x<11.4)continue; // front gate opening near the walk & carport
   lb('metal',.08,1.45,.08,x,.72,12.9,0x6d6558);
  }
  for(let z=-12.9;z<=12.9;z+=2.2)for(const sx of [-13.6,13.6])lb('metal',.08,1.45,.08,sx,.72,z,0x6d6558);
  for(const y2 of [.45,.95,1.4]){
   lb('metal',10.2,.05,.05,-8.5,y2,12.9,0x7d7466);
   lb('metal',2.2,.05,.05,12.5,y2,12.9,0x7d7466);
   for(const sx of [-13.6,13.6])lb('metal',.05,.05,25.8,sx,y2,0,0x7d7466);
   lb('metal',27.2,.05,.05,0,y2,-12.9,0x7d7466);
  }
  collide(-8.5,12.9,5.1,.12);collide(12.5,12.9,1.1,.12);
  collide(-13.6,0,.12,12.95);collide(13.6,0,.12,12.95);collide(0,-12.9,13.6,.12);
  // gate posts at the yard entrance
  for(const gx of [-3.4,11.4]){lb('wood',.26,1.75,.26,gx,.88,12.9,0x5d4b38);lb('metal',.36,.08,.36,gx,1.79,12.9,0x5a5146);collide(gx,12.9,.18,.18);}
  // porch lantern, bare bulb & wall sconce beside the door, with a dusty pool of warm light
  sconce(dx-1.05,2.35,fz,1,0xffcf88);
  lb('glow',.18,.26,.18,dx+1.15,2.15,fz+2.1,0xffd48a);
  lb('metal',.05,.28,.05,dx+1.15,2.4,fz+2.1,0x3a3a36);
  groundPool(pcx,fz+1.55,5.4,4.2,.09,0xffcf8a);
  // satellite dish
  {
   const dg=new THREE.SphereGeometry(.62,10,6,0,Math.PI*2,0,Math.PI/2);
   dg.scale(1,.42,1);dg.rotateX(-.7);dg.translate(10.9,3.2,-11.1);
   if(rot)dg.rotateY(rot);dg.translate(ox,oy,oz);put('solid',dg,0xd8d4c8);
   lb('metal',.08,3.0,.08,10.9,1.5,-11.1,0x5a5f62);
  }
  const hworld=wp(hx,hz);
  addBoxCollider(hworld[0],hworld[1],W/2,D/2,rot);
  const signPos=wp(-.4,fz-.35);
  signBoardSmall(signPos[0],oy+WH+1.05,signPos[1],'LAST CHANCE',0xc8843c,3.4,.72,Math.PI);
  buildingCount++;
 }

 // =====================================================================================
 // 7c. NORTHERN DESERT — Sundown town infill & the desert air base
 // =====================================================================================
 {
  const TOWN_TINTS=[0xd8c2a0,0xc9b08b,0xbfa27c,0xe0cfb2,0xb99c78,0xd2b594,0xc7a98a,0xa9906f,0xd4b896,0xc2a17f];
  const ROOFS=[0x7a5d4a,0x6d5546,0x8a6a54,0x5f5750,0x7f6652];
  const xs=[-110,-70,-30,10,50],zs=[-860,-820,-780,-740,-700];
  let shopIdx=0;
  const SHOPS=[
   ['SUNDOWN DINER',0xe0733f,0xe3cfae],['GENERAL STORE',0x3f7f8c,0xd7c2a0],['MOTEL DEL SOL',0xc9483e,0xe8d6b8],
   ['AUTO PARTS',0xd19a3a,0xc9b08b],['SALOON',0x9a4a36,0xc4a680],['BAKERY',0xd9a96a,0xe6d4b4],
   ['HARDWARE',0x4e7a5a,0xd2bb98],['TATTOO',0x6a4a7a,0xdcc8a8],['RADIO SHACK',0x3c6a8a,0xcdb692]
  ];
  const tryBuilding=(cx,cz,w,d,h,rot,fam,tint,roofTint,opts={})=>{
   if(!footprintSiteOk(cx,cz,w/2,d/2,rot,{margin:.65,pad:.3,maxHill:42,maxSlope:6.5}))return false;
   const y=siteBase(cx,cz,w/2,d/2,rot);
   addBuilding(cx,y,cz,w,d,h,fam,tint,rot,true,Object.assign({roofTint},opts));
   buildingCount++;
   return y;
  };
  for(let i=0;i<xs.length-1;i++)for(let j=0;j<zs.length-1;j++){
   const bx=(xs[i]+xs[i+1])/2,bz=(zs[j]+zs[j+1])/2;
   if(i===0&&j===0)continue; // Trevor's estate occupies this block
   // ---- Sundown water tower block ----
   if(i===2&&j===1){
    const wx=bx-1.5,wz=bz-2.5,gy=GS(wx,wz);
    for(const [ox,oz] of [[-3.1,-3.1],[3.1,-3.1],[-3.1,3.1],[3.1,3.1]]){
     tubeBetween('metal',wx+ox*1.25,gy,wz+oz*1.25,wx+ox*.72,gy+9.6,wz+oz*.72,.17,0x6f6458,6);
    }
    for(let k=0;k<3;k++){
     const yy=gy+1.6+k*2.9,rr=4.05-k*.55;
     const ring=new THREE.TorusGeometry(rr,.075,4,18);ring.rotateX(Math.PI/2);ring.translate(wx,yy,wz);put('metal',ring,0x5d554c);
    }
    cyl('metal',.5,.6,1.2,10,wx,gy+9.9,wz,0x5a5148);
    cyl('wood',4.15,4.15,4.6,20,wx,gy+12.4,wz,0x8a6b4c);
    for(const yy of [gy+10.2,gy+13.0,gy+14.7])cyl('metal',4.22,4.22,.18,20,wx,yy,wz,0x5a5148);
    const cone=new THREE.ConeGeometry(4.45,2.5,20);cone.translate(wx,gy+15.95,wz);put('roof',cone,0x6d5a48);
    cyl('metal',.08,.1,1.2,5,wx,gy+17.7,wz,0x4c4640);
    const wtTex=canvasTex(512,128,(g,w,h2)=>{
     g.fillStyle='#eadfc6';g.fillRect(0,0,w,h2);
     g.fillStyle='#5a3f2d';g.font='900 78px Outfit, Arial Black, sans-serif';g.textAlign='center';g.textBaseline='middle';
     g.fillText('SUNDOWN',w/2,h2/2+4,w-30);
    });
    addSignPlane(wx,gy+12.4,wz+4.24,7.2,1.8,wtTex,0,0,{double:false});
    addSignPlane(wx,gy+12.4,wz-4.24,7.2,1.8,wtTex,Math.PI,0,{double:false});
    addCircleCollider(wx,wz,4.4);reserve(wx,wz,4.6,4.6,0);
    // a little pump house & fence
    box('solid',3.0,2.3,2.4,wx+6.6,gy+1.15,wz+1.6,0xbba98c);
    box('roof',3.5,.25,2.9,wx+6.6,gy+2.42,wz+1.6,0x6d5a48);
    addBoxCollider(wx+6.6,wz+1.6,1.7,1.4,0);reserve(wx+6.6,wz+1.6,1.8,1.5,0);
   }
   // ---- Gas & Go station block ----
   else if(i===3&&j===2){
    const gx=bx-1.5,gz=bz+1.5,gy=GS(gx,gz);
    box('concrete',20.5,.16,15.5,gx,gy+.06,gz,0xb0a48e);
    // store
    const sy2=tryBuilding(gx+6.4,gz-5.0,7.6,5.0,4.2,0,'office',0xe4d5b8,0xa49a86,{units:false});const sy=sy2===false?gy:sy2;
    box('windowGlass',4.6,1.7,.08,gx+6.4,sy+1.8,gz-2.46,0x22343e);
    box('windowGlow',4.3,1.5,.02,gx+6.4,sy+1.8,gz-2.41,0xffe0a0);
    signBoardSmall(gx+6.4,sy+3.45,gz-2.42,'GAS & GO',0xd96a3a,4.4,1.05,0);
    // forecourt canopy
    const cx=gx-2.6,cz2=gz+.3;
    for(const [px2,pz2] of [[-3.7,-2.3],[3.7,-2.3],[-3.7,2.3],[3.7,2.3]]){
     box('metal',.34,4.3,.34,cx+px2,gy+2.15,cz2+pz2,0xdcd8ce);
     box('solid',.52,.32,.52,cx+px2,gy+.16,cz2+pz2,0xb4ab98);
    }
    box('solid',11.4,.5,6.8,cx,gy+4.45,cz2,0xe8e2d5);
    box('solid',11.5,.16,6.9,cx,gy+4.76,cz2,0xd85f38);
    box('glow',9.2,.07,.62,cx,gy+4.15,cz2-2.4,0xfff2c8);
    box('glow',9.2,.07,.62,cx,gy+4.15,cz2+2.4,0xfff2c8);
    addBoxCollider(cx,cz2,5.9,3.6,0);reserve(cx,cz2,6.0,3.7,0);
    for(const px2 of [-1.8,1.8]){
     box('solid',.95,1.55,.62,cx+px2,gy+.95,cz2,0xe9e4d9);
     box('metal',.75,1.05,.5,cx+px2,gy+1.0,cz2,0x3d474e);
     box('glow',.62,.36,.05,cx+px2,gy+1.42,cz2-.32,0x8fd8e6);
     box('metal',.07,1.25,.07,cx+px2-.62,gy+1.1,cz2,0x2f373c);
     addBoxCollider(cx+px2,cz2,.55,.4,0);
    }
    // price pylon
    const sx=gx-8.2,sz2=gz+6.4;
    box('metal',.42,6.2,.42,sx,gy+3.1,sz2,0x555c61);
    box('solid',2.6,2.0,.5,sx,gy+6.4,sz2,0xe9e2d2);
    box('solid',2.7,.5,.55,sx,gy+7.55,sz2,0xd85f38);
    signBoardSmall(sx,gy+6.5,sz2+.28,'GAS 4.29',0xd85f38,2.3,.9,0);
    addCircleCollider(sx,sz2,.5);reserve(sx,sz2,.7,.7,0);
    // ice box & air pump beside the store
    box('solid',1.7,1.1,.8,gx+2.1,gy+.55,gz-4.7,0xe6e2d8);
    box('glow',1.2,.25,.06,gx+2.1,gy+.82,gz-4.28,0x9fdcf0);
    buildingCount++;
   } else {
    // ---- residential / main-street rows along the north and south block edges ----
    const commercial=j===2;
    const rows=[{rot:Math.PI,cz:bz-9.45},{rot:0,cz:bz+9.45}];
    for(const row of rows){
     for(const off of [-7.35,7.35]){
      if(commercial){
       const sh=SHOPS[shopIdx%SHOPS.length];const idx=shopIdx;shopIdx++;
       if(rand()<.08)continue;
       const w=10.9+rand()*.6,d=6.8+rand()*.6,h=4.9+rand()*1.8;
       const y=tryBuilding(bx+off,row.cz,w,d,h,row.rot,'office',sh[2],0xa39a88,{units:false,roofTint:0x9e9582});
       if(y===false)continue;
       const frontZ=row.cz+(row.rot===0?d/2+.05:-d/2-.05);
       const dirZ=row.rot===0?1:-1;
       const ry=row.rot===0?0:Math.PI;
       // storefront glazing, door, striped awning & sign
       box('windowGlass',w*.5,1.85,.08,bx+off-w*.18,y+1.55,frontZ+dirZ*.02,0x22343e);
       box('windowGlow',w*.46,1.65,.02,bx+off-w*.18,y+1.55,frontZ+dirZ*.06,0xffdca0);
       box('wood',1.05,2.1,.1,bx+off+w*.33,y+1.35,frontZ+dirZ*.03,0x594130);
       box('solid',.13,2.15,.14,bx+off+w*.33-.6,y+1.35,frontZ+dirZ*.05,0xd8cdb8);
       box('solid',w*.8,.12,1.35,bx+off,y+2.88,frontZ+dirZ*.62,sh[1],0);
       box('solid',w*.8,.1,.16,bx+off,y+2.72,frontZ+dirZ*1.25,0xf0e8d8,0);
       signBoardSmall(bx+off,y+3.42,frontZ+dirZ*.09,sh[0],sh[1],w*.72,1.02,ry);
       continue;
      }
      if(rand()<.13)continue; // occasional empty lot / yard
      const w=10.6+rand()*.8,d=6.6+rand()*.9;
      let h=3.3+rand()*2.1;if(rand()<.22)h+=2.6;
      const tint=TOWN_TINTS[Math.floor(rand()*TOWN_TINTS.length)];
      const roofTint=ROOFS[Math.floor(rand()*ROOFS.length)];
      const y=tryBuilding(bx+off,row.cz,w,d,h,row.rot,'resid',tint,roofTint,{roofTint});
      if(y===false)continue;
      // small shade porch, door & satellite dish on some homes
      if(rand()<.55){
       const frontZ=row.cz+(row.rot===0?d/2+.02:-d/2-.02),dirZ=row.rot===0?1:-1;
       box('wood',2.6,.14,1.9,bx+off-1.5,y+2.55,frontZ+dirZ*.9,0x8a6b4c);
       for(const s of [-1,1])box('wood',.14,2.45,.14,bx+off-1.5+s*1.15,y+1.25,frontZ+dirZ*1.72,0x775a3f);
       box('wood',1.0,2.02,.12,bx+off+2.0,y+1.15,frontZ+dirZ*.03,0x5b4534);
       // warm porch light
       box('glow',.16,.2,.16,bx+off+2.55,y+2.25,frontZ+dirZ*.12,0xffd898);
      }
     }
    }
    // central yard: a few parked junk cars / sheds could sit here, leave open dirt & scrub
   }
  }
 }

 // ---------- Desert air base: runway, apron, hangars, tower, tanks, fence & aircraft ----------
 {
  const AY=DESERT_AIR.y;
  // runway & apron paving (visual slabs + physics surfaces)
  box('concrete',144,.12,12.5,225,AY+.05,-845,0x92938e);
  addSlab(225,-845,72,6.25,AY+.11,'concrete');
  box('concrete',92,.11,26,198,AY+.045,-823,0x9a9a93);
  addSlab(198,-823,46,13,AY+.10,'concrete');
  box('concrete',9,.11,12,254,AY+.045,-835,0x9a9a93);
  addSlab(254,-835,4.5,6,AY+.10,'concrete');
  // runway edge lines, threshold bars & centreline dashes
  for(const z of [-850.5,-839.5])box('solid',140,.025,.32,225,AY+.12,z,0xeeeae0);
  for(let x=160;x<=290;x+=10.5)box('solid',4.2,.025,.34,x,AY+.12,-845,0xeeeae0);
  for(const x of [157,293])for(let k=-2;k<=2;k++)box('solid',2.6,.025,.55,x,AY+.12,-845+k*1.9,0xeeeae0);
  for(const x of [163,287]){box('solid',5.2,.025,.7,x,AY+.12,-848,0xe7e2d6);box('solid',5.2,.025,.7,x,AY+.12,-842,0xe7e2d6);}
  // taxiway line from apron to runway
  box('solid',.28,.025,14,254,AY+.12,-832,0xe8c34a);
  // ---- hangars along the apron (doors facing the runway / north) ----
  const hangars=[
   {x:169,z:-815,w:18,d:12,h:7.8,tint:0xbfc0b6,roof:0x797d78,label:'01'},
   {x:190,z:-815,w:18,d:12,h:7.8,tint:0xc7c3b4,roof:0x757972,label:'02'},
   {x:211,z:-815,w:16,d:11.5,h:7.4,tint:0xb9bab0,roof:0x7b7e78,label:'03'}
  ];
  for(const hg of hangars){
   const y=siteBase(hg.x,hg.z,hg.w/2,hg.d/2,Math.PI);
   addBuilding(hg.x,y,hg.z,hg.w,hg.d,hg.h,'indus',hg.tint,Math.PI,true,{units:false,roofTint:hg.roof});
   buildingCount++;
   const fz=hg.z-hg.d/2-.06;
   box('metal',hg.w*.62,hg.h*.68,.16,hg.x,y+hg.h*.36,fz,0x46545d);
   for(let k=1;k<5;k++)box('solid',hg.w*.62,.06,.04,hg.x,y+hg.h*.68*k/5,fz-.09,0x2f3a40);
   box('solid',hg.w*.66,.24,.22,hg.x,y+hg.h*.72,fz-.08,0xe3b23c);
   for(let k=-2;k<=2;k++)box('solid',.55,.6,.05,hg.x+k*1.9,y+.55,fz-.1,k%2?0xe3b23c:0x2e353a);
   box('glow',.8,.28,.14,hg.x-hg.w*.36,y+hg.h*.78,fz-.1,0xffe2a8);
   signBoardSmall(hg.x+hg.w*.3,y+hg.h*.82,fz-.13,'HANGAR '+hg.label,0xd9b35c,3.2,.7,Math.PI);
  }
  // ---- control tower & admin building ----
  {
   const tx=269,tz=-811,ty=siteBase(tx,tz,7,5,0);
   addBuilding(tx+2.5,ty,tz-1.5,9,6,4.3,'office',0xd8cbb0,0,true,{units:false,roofTint:0xa39a86});
   buildingCount++;
   box('concrete',3.4,13.5,3.4,tx-4.6,ty+6.75,tz,0xd9d2c2);
   cyl('concrete',2.7,2.1,3.3,12,tx-4.6,ty+13.3,tz,0xe3dccd);
   const cab=new THREE.CylinderGeometry(3.1,2.5,2.9,12,1,false);cab.translate(tx-4.6,ty+16.0,tz);put('glass',cab,0x96b9c9);
   cyl('concrete',3.5,.5,.9,12,tx-4.6,ty+17.7,tz,0xc7bda9);
   cyl('metal',.1,.18,2.3,5,tx-4.6,ty+19.1,tz,0x8e979c);
   box('glow',.36,.32,.36,tx-4.6,ty+20.35,tz,0xff5a4a);
   addBoxCollider(tx-4.6,tz,1.9,1.9,0);reserve(tx-4.6,tz,2.1,2.1,0);
  }
  // ---- fuel farm ----
  for(const [fx,fz] of [[282,-797],[289,-800.5]]){
   const fy=GS(fx,fz);
   cyl('metal',2.5,2.5,4.4,14,fx,fy+2.2,fz,0xd8d6cc);
   cyl('metal',2.56,2.56,.32,14,fx,fy+3.4,fz,0xb84b38);
   const dome=new THREE.SphereGeometry(2.5,14,6,0,Math.PI*2,0,Math.PI/2);dome.scale(1,.35,1);dome.translate(fx,fy+4.4,fz);put('metal',dome,0xc9c7bd);
   addCircleCollider(fx,fz,2.7);reserve(fx,fz,2.8,2.8,0);
  }
  box('metal',.22,1.1,5.4,285.5,AY+.9,-799,0x7c8589);
  // ---- parked aircraft (original generic military transports & a helicopter) ----
  {
   const placeJet=(px,pz,yaw,col,scale)=>{
    const M=new THREE.Matrix4().compose(new THREE.Vector3(px,AY+.16,pz),new THREE.Quaternion().setFromEuler(new THREE.Euler(0,yaw,0)),new THREE.Vector3(scale,scale,scale));
    const add=(g,hex,bucket='metal')=>{g.applyMatrix4(M);put(bucket,g,hex);};
    const fus=new THREE.CylinderGeometry(1.05,1.25,12.5,10,1,false);fus.rotateX(Math.PI/2);fus.translate(0,1.75,0);add(fus,col);
    const nose=new THREE.SphereGeometry(1.05,10,8);nose.scale(1,1,1.7);nose.translate(0,1.75,6.2);add(nose,col);
    const tailCone=new THREE.CylinderGeometry(.38,1.05,3.6,10,1,false);tailCone.rotateX(Math.PI/2);tailCone.translate(0,2.25,-7.6);add(tailCone,col);
    const wing=new THREE.BoxGeometry(13.5,.26,2.9);wing.translate(0,1.42,-1.2);add(wing,0x9aa39d);
    const tailW=new THREE.BoxGeometry(5.2,.2,1.6);tailW.translate(0,2.85,-7.4);add(tailW,0x9aa39d);
    const fin=new THREE.BoxGeometry(.26,2.8,2.2);fin.translate(0,3.6,-7.5);add(fin,0x4e6353);
    for(const ex of [-3.5,3.5]){const eng=new THREE.CylinderGeometry(.62,.56,2.5,8);eng.rotateX(Math.PI/2);eng.translate(ex,1.1,-.7);add(eng,0x59645e);}
    const stripe=new THREE.BoxGeometry(1.1,.2,9.4);stripe.translate(0,2.6,1.2);add(stripe,0xc9a23a,'solid');
    addBoxCollider(px,pz,Math.abs(Math.cos(yaw))*6.8+Math.abs(Math.sin(yaw))*1.6,Math.abs(Math.sin(yaw))*6.8+Math.abs(Math.cos(yaw))*1.6,0);
   };
   placeJet(178,-827,Math.PI/2+.08,0x8f9a8f,1.0);
   placeJet(204,-827,Math.PI/2-.1,0x7c8a86,.95);
   // helicopter beside the tower
   {
    const hx=252,hz=-821,hy=AY+.18;
    box('metal',1.9,1.4,4.2,hx,hy+1.15,hz,0x566a59);
    box('glass',1.65,.7,1.7,hx,hy+1.45,hz+1.35,0x20323d);
    box('metal',.26,2.0,.3,hx,hy+1.3,hz-2.1,0x4c5a52);
    box('metal',.16,.1,6.6,hx,hy+2.65,hz-.2,0x2d3437,0.3);
    for(const sx of [-1,1])box('metal',.14,1.2,.14,hx+sx*.9,hy+.75,hz,0x262c2f);
    box('solid',.1,.9,.1,hx,hy+.3,hz+1.6,0x262c2f);
   }
  }
  // ---- windsock & perimeter fence ----
  {
   const wx=160,wz=-834,wy=GS(wx,wz);
   cyl('metal',.08,.12,5.2,6,wx,wy+2.6,wz,0xc7c4ba);
   const sock=new THREE.ConeGeometry(.55,2.2,8,1,true);sock.rotateZ(Math.PI/2);sock.translate(wx+1.25,wy+4.8,wz);put('solid',sock,0xe06a34,0,0.12);
  }
  {
   const fy=AY;
   const post=(x,z)=>box('metal',.13,2.3,.13,x,fy+1.15,z,0x6d706c);
   for(let x=150;x<=300;x+=6){
    if(x>212&&x<238)continue; // main gate on Base Access Rd
    post(x,-788);
   }
   for(let z=-866;z<=-788;z+=6){post(150,z);post(300,z);}
   for(let x=150;x<=300;x+=6){
    if(x>212&&x<238)continue;
    box('metal',6,.07,.07,x+3,fy+1.4,-788,0x7e817d);
    box('metal',6,.07,.07,x+3,fy+.7,-788,0x7e817d);
   }
   for(const fx of [150,300]){
    box('metal',.07,.07,78,fx,fy+1.4,-827,0x7e817d);
    box('metal',.07,.07,78,fx,fy+.7,-827,0x7e817d);
   }
   // gatehouse & base sign
   box('solid',4.6,3.0,3.4,214,fy+1.5,-793,0xcfc9b8);
   box('roof',5.2,.3,4.0,214,fy+3.12,-793,0x6f6a60);
   box('windowGlass',2.0,1.0,.08,214,fy+1.85,-794.74,0x22343e);
   box('glow',1.7,.8,.03,214,fy+1.85,-794.79,0x9fd8e8);
   addBoxCollider(214,-793,2.5,1.9,0);reserve(214,-793,2.5,2.0,0);
   signBoardSmall(230,fy+3.05,-787.4,'DESERT AIR BASE',0xc9a23a,10.5,1.35,0);
   for(const gx of [222.5,237.5]){box('concrete',.6,3.4,.6,gx,fy+1.7,-787.4,0xc7c0b0);addCircleCollider(gx,-787.4,.5);reserve(gx,-787.4,.8,.8,0);}
  }
 }

 const FRONTAGE_IDS=new Set(['pch','sunset','hollywood','santamonica','wilshire','venice','olympic','century','imperial','lincoln','sepulveda','lacienega','western','figueroa','alameda','atlantic','riverside','mulholland','pvdrive']);
 // Named boulevards first, then every procedural neighbourhood street in a shuffled order so the
 // building budget spreads evenly across all districts instead of filling the first grid and stopping.
 const majorFrontage=[],autoFrontage=[];
 for(const road of ROADS){
  if(road.def.auto)autoFrontage.push(road);
  else if(FRONTAGE_IDS.has(road.def.id))majorFrontage.push(road);
 }
 for(const road of majorFrontage)addFrontage(road,road.def.cls==='highway'?.85:.95,true);
 for(let i=autoFrontage.length-1;i>0;i--){const j=Math.floor(rand()*(i+1));const t=autoFrontage[i];autoFrontage[i]=autoFrontage[j];autoFrontage[j]=t;}
 for(const road of autoFrontage){
  if(buildingCount>=BUILDING_CAP)break;
  addFrontage(road,1,false);
 }

 // =====================================================================================
 // 8b. ORIGINAL STREET LIFE — parked cars, lamp posts, signals, hydrants, benches & shelters
 // =====================================================================================
 {
  const pickCap=(arr,cap)=>{if(arr.length<=cap)return arr;const out=[],st=arr.length/cap;for(let i=0;i<cap;i++)out.push(arr[Math.floor(i*st)]);return out;};
  const CAR_COLS=[0xb9bcc0,0x23272c,0x8d2f2a,0x29425f,0xc7c1b2,0x4d5c52,0xd0c19c,0x606d76,0x922326,0x1b1d20,0x3d6a8a,0xe2ddd2];

  // ---- original low-poly parked cars (generic sedans & crossovers, no branded shapes) ----
  const carSpots=[];
  for(const road of ROADS){
   const cls=road.def.cls;
   if(!(cls==='street'||cls==='arterial'||cls==='highway'))continue;
   const total=road.S[road.S.length-1].s;
   const spacing=cls==='street'?31:35;
   for(const side of [-1,1]){
    let s=7+rand()*12;
    while(s<total-7){
     const smp=sampleRoadAt(road,s);
     s+=spacing*(.72+rand()*.6);
     if(rand()>(cls==='street'?.42:.5))continue;
     const off=road.hw-(cls==='street'?1.12:1.35);
     if(off<2.2)continue;
     const px=smp.x+smp.nx*side*off,pz=smp.z+smp.nz*side*off;
     if(Math.hypot(px+392,pz-50.4)<26)continue;
     const q=roadQuery(px,pz);
     if(!q||q.road!==road.def||q.cls==='freeway'||q.bridgeW>.06)continue;
     if(q.dist<off-.6||q.dist>off+.6)continue;
     if(inReserved(px,pz,1.6))continue;
     if(px<BOUNDS.xMin+8||px>BOUNDS.xMax-8||pz<BOUNDS.zMin+8||pz>BOUNDS.zMax-8)continue;
     const heading=Math.atan2(smp.tx,smp.tz)+(side>0?Math.PI:0)+(rand()-.5)*.05;
     carSpots.push({x:px,y:q.y,z:pz,heading,suv:rand()<.38});
    }
   }
  }
  for(const spot of pickCap(carSpots,lowSpec?62:165)){
   const {x,y,z,heading}=spot,suv=spot.suv;
   const paint=pickTint(CAR_COLS);
   const W=suv?1.84:1.76,L=suv?4.5:4.28;
   const bodyBottom=suv?.44:.36,bodyH=suv?.6:.48,bodyTop=bodyBottom+bodyH,bodyMid=bodyBottom+bodyH/2;
   const cabH=suv?.64:.5,cabL=L*(suv?.54:.46),cabZ=-.2,cabTop=bodyTop+cabH;
   const addL=(bucket,geo,hex)=>{geo.rotateY(heading);geo.translate(x,y+.02,z);put(bucket,geo,hex);};
   const lb=(w,h,d,lx,ly,lz)=>new THREE.BoxGeometry(w,h,d).translate(lx,ly,lz);
   // underbody & dark rocker
   addL('solid',lb(W*.94,.24,L*.95,0,.45,0),0x15181b);
   // body shell, hood & boot deck
   addL('metal',lb(W,bodyH,L,0,bodyMid,0),paint);
   addL('metal',lb(W*.94,.13,L*.27,0,bodyTop+.03,L*.335),paint);
   addL('metal',lb(W*.94,.11,L*.2,0,bodyTop+.02,-L*.38),paint);
   // greenhouse (dark reflective glazing) + painted roof + pillars
   addL('metal',lb(W*.83,cabH,cabL,0,bodyTop+cabH/2+.05,cabZ),0x17242d);
   addL('metal',lb(W*.87,.1,cabL*.95,0,cabTop+.08,cabZ),paint);
   for(const sx of [-1,1])for(const sz of [-1,1]){
    addL('metal',lb(.1,cabH+.06,.13,sx*W*.4,bodyTop+cabH/2+.05,cabZ+sz*cabL*.44),paint);
   }
   // bumpers, plates & lamps
   addL('solid',lb(W*.97,.18,.16,0,bodyBottom+.14,L/2+.02),0x1b2023);
   addL('solid',lb(W*.97,.18,.16,0,bodyBottom+.14,-L/2-.02),0x1b2023);
   addL('solid',lb(.5,.14,.04,0,bodyBottom+.2,-L/2-.11),0xd8d4c8);
   for(const sx of [-1,1]){
    addL('solid',lb(.36,.13,.07,sx*W*.31,bodyTop-.1,L/2+.02),0xf2ead4);
    addL('solid',lb(.36,.12,.07,sx*W*.31,bodyTop-.11,-L/2-.02),0xa53128);
    if(!lowSpec)addL('metal',lb(.15,.09,.2,sx*(W/2+.07),bodyTop+.14,cabZ+cabL*.4),paint);
   }
   // wheels: tyres + rims
   const wr=suv?.36:.33, ww=.23;
   for(const sx of [-1,1])for(const sz of [-1,1]){
    const wg=new THREE.CylinderGeometry(wr,wr,ww,8);wg.rotateZ(Math.PI/2);wg.translate(sx*(W/2-.02),wr,.0);
    const wz=sz*L*.305;wg.translate(0,0,wz);addL('solid',wg,0x101214);
    if(!lowSpec){
     const hg=new THREE.CylinderGeometry(wr*.48,wr*.48,ww+.03,7);hg.rotateZ(Math.PI/2);hg.translate(sx*(W/2-.015),wr,wz);addL('metal',hg,0xb3babe);
    }
   }
   addBoxCollider(x,z,W/2+.12,L/2+.16,heading);
   reserve(x,z,W/2+.55,L/2+.75,heading);
  }
  // sparse kerbside EV chargers / hydrants / bins / benches / bus shelters
  const propSpots=[];
  for(const road of ROADS){
   const cls=road.def.cls;
   if(!(cls==='street'||cls==='arterial'||cls==='highway'))continue;
   const total=road.S[road.S.length-1].s;
   for(const side of [-1,1]){
    let s=14+rand()*22;
    while(s<total-10){
     const smp=sampleRoadAt(road,s);
     s+=62+rand()*38;
     if(rand()<.35)continue;
     const off=road.hw+.82;
     const px=smp.x+smp.nx*side*off,pz=smp.z+smp.nz*side*off;
     const q=roadQuery(px,pz);
     if(!q||q.road!==road.def||q.bridgeW>.06)continue;
     if(inReserved(px,pz,.5))continue;
     const kind=districtKind(px,pz);
     if(cls==='highway'&&kind!=='sm'&&kind!=='longbeach'&&rand()<.7)continue;
     const r=rand();
     const type=r<.26?'hydrant':r<.56?'bin':r<.9?'bench':'shelter';
     propSpots.push({x:px,y:smp.y+.16,z:pz,type,tx:smp.tx,tz:smp.tz,side,nx:smp.nx,nz:smp.nz});
    }
   }
  }
  for(const p of pickCap(propSpots,lowSpec?56:150)){
   const ry=Math.atan2(p.tx,p.tz),ox=p.nx*p.side,oz=p.nz*p.side;
   if(p.type==='hydrant'){
    const col=rand()<.55?0xc9a33a:0xb54a33;
    cyl('solid',.1,.14,.58,7,p.x,p.y+.3,p.z,col);
    cyl('solid',.16,.16,.12,7,p.x,p.y+.64,p.z,col);
    box('solid',.44,.1,.11,p.x,p.y+.42,p.z,0xd8b34a,ry);
   }else if(p.type==='bin'){
    const col=rand()<.5?0x314a3e:0x37424a;
    cyl('solid',.31,.27,.84,8,p.x,p.y+.44,p.z,col);
    cyl('metal',.34,.34,.09,8,p.x,p.y+.9,p.z,0x232c2f);
   }else if(p.type==='bench'){
    const bx=p.x+ox*.35,bz=p.z+oz*.35;
    box('wood',2.3,.11,.62,bx,p.y+.52,bz,0x8a6b4a,ry);
    box('wood',2.3,.44,.1,bx+ox*.3,p.y+.86,bz+oz*.3,0x7a5d40,ry);
    for(const s of [-1,1]){
     box('metal',.09,.5,.58,bx+p.tx*1.0*s,p.y+.27,bz+p.tz*1.0*s,0x394347,ry);
    }
   }else{
    // bus shelter: steel frame, roof, glass windbreak, bench & route sign
    const bx=p.x+ox*.42,bz=p.z+oz*.42;
    for(const sx of [-1,1])for(const sz of [-1,1]){
     const lx=bx+p.tx*sx*1.9+ox*sz*.62,lz=bz+p.tz*sx*1.9+oz*sz*.62;
     box('metal',.1,2.35,.1,lx,p.y+1.18,lz,0x3d474d,ry);
    }
    box('metal',4.25,.14,1.65,bx,p.y+2.42,bz,0x77838a,ry);
    box('solid',3.8,.12,.08,bx+ox*.72,p.y+1.72,bz+oz*.72,0xb9d1d9,ry);
    box('solid',3.8,.12,.08,bx+ox*.72,p.y+1.08,bz+oz*.72,0xb9d1d9,ry);
    box('wood',3.2,.1,.52,bx+ox*.36,p.y+.5,bz+oz*.36,0x8a6b4a,ry);
    box('metal',.09,.5,.42,bx+ox*.36+p.tx*1.2,p.y+.25,bz+oz*.36+p.tz*1.2,0x394347,ry);
    box('metal',.09,.5,.42,bx+ox*.36-p.tx*1.2,p.y+.25,bz+oz*.36-p.tz*1.2,0x394347,ry);
    box('metal',.08,2.7,.08,bx+p.tx*2.25+ox*.6,p.y+1.35,bz+p.tz*2.25+oz*.6,0x4a555b,ry);
    box('solid',.1,.42,.62,bx+p.tx*2.25+ox*.6,p.y+2.62,bz+p.tz*2.25+oz*.6,0x2f6f8f,ry);
   }
  }
  // ---- street lighting: slim tapered poles with curved arms & warm LED luminaires ----
  const lampSpots=[];
  for(const road of ROADS){
   const cls=road.def.cls;
   if(!(cls==='freeway'||cls==='highway'||cls==='arterial'||cls==='street'))continue;
   const total=road.S[road.S.length-1].s;
   const spacing=cls==='freeway'?52:cls==='highway'?44:cls==='arterial'?40:48;
   for(const side of [-1,1]){
    let s=cls==='street'?18+rand()*10:10+rand()*12;
    while(s<total-8){
     const smp=sampleRoadAt(road,s);
     s+=spacing*(.85+rand()*.3);
     const off=road.hw+(cls==='freeway'?1.75:cls==='highway'?1.15:.62);
     const px=smp.x+smp.nx*side*off,pz=smp.z+smp.nz*side*off;
     const q=roadQuery(px,pz);
     if(!q||q.road!==road.def||q.bridgeW>.06)continue;
     if(q.dist<off-.7||q.dist>off+.7)continue;
     if(inReserved(px,pz,.45))continue;
     if(px<BOUNDS.xMin+8||px>BOUNDS.xMax-8||pz<BOUNDS.zMin+8||pz>BOUNDS.zMax-8)continue;
     lampSpots.push({x:px,y:smp.y+(cls==='freeway'?.02:.16),z:pz,nx:smp.nx*side,nz:smp.nz*side,cls,gy:smp.y});
    }
   }
  }
  for(const l of pickCap(lampSpots,lowSpec?170:460)){
   const {x,y,z,nx,nz}=l;
   const tall=l.cls==='freeway'||l.cls==='highway'?9.2:7.3,armLen=l.cls==='freeway'||l.cls==='highway'?2.7:2.0;
   const ry=Math.atan2(-nz,nx);
   cyl('metal',.3,.42,.5,7,x,y+.25,z,0x3b4449);
   cyl('metal',.075,.14,tall,6,x,y+tall/2,z,0x3d464b);
   const ex=x-nx*armLen,ez=z-nz*armLen,ey=y+tall+.38;
   tubeBetween('metal',x,y+tall-.1,z,x-nx*armLen*.58,y+tall+.42,z-nz*armLen*.58,.075,0x3d464b,5);
   tubeBetween('metal',x-nx*armLen*.58,y+tall+.42,z-nz*armLen*.58,ex,ey,ez,.06,0x3d464b,5);
   box('metal',.92,.15,.36,ex,ey+.02,ez,0x2c3438,ry);
   box('glow',.68,.045,.23,ex,ey-.07,ez,0xffedc2,ry);
   // soft additive pool of warm light on the tarmac below each luminaire (night only)
   const ps=l.cls==='freeway'||l.cls==='highway'?13:9;
   const pg=new THREE.PlaneGeometry(ps,ps);
   pg.rotateX(-Math.PI/2);
   pg.translate(ex,l.gy+.07,ez);
   put('lightPool',pg,0xfff0d0);
  }
 }

 // =====================================================================================
 // 9. TREES, PALMS & HILLSIDE SCRUB
 // =====================================================================================
 {
  const step=lowSpec?21:17;
  const maxTrees=lowSpec?640:1500;
  let placed=0;
  for(let z=BOUNDS.zMin+12;z<BOUNDS.zMax-12&&placed<maxTrees;z+=step){
   for(let x=BOUNDS.xMin+12;x<BOUNDS.xMax-12&&placed<maxTrees;x+=step){
    const hx=hash2(x*1.37+3.1,z*.91-7.7),hz=hash2(x*.57-2.2,z*1.61+4.4);
    const px=x+(hx-.5)*step*1.5,pz=z+(hz-.5)*step*1.5;
    if(landMask(px,pz)<.86)continue;
    const gh=groundHeight(px,pz);
    if(gh<seaLevel+1.25)continue;
    const r=hash2(px*2.13+11,pz*1.79-5);
    const beach=beachAmount(px,pz,gh);
    if(beach>.16){if(r<.08){palm(px,pz,5.2+hash2(px,pz)*1.6,.5+hash2(px+2,pz)*.4);placed++;}continue;}
    if(inAirport(px,pz)||inPort(px,pz)||onTerminalIsland(px,pz)>.05)continue;
    if(stadiumMask(px,pz)>.03||dodgerMask(px,pz)>.03)continue;
    const hill=hillsMain(px,pz)+hillsPV(px,pz);
    const isHill=hill>5;
    const park=parkAmount(px,pz);
    let density;
    if(park>.25)density=.6;
    else if(isHill)density=.3;
    else{
     const kind=districtKind(px,pz);
     density=kind==='dt'?.05:kind==='hollywood'?.2:kind==='beverly'?.34:kind==='sm'?.3:kind==='southla'?.24:kind==='longbeach'?.26:.22;
    }
    if(r>density)continue;
    if(roadClearance(px,pz)<1.7)continue;
    if(inReserved(px,pz,1.0))continue;
    const ri=riverInfo(px,pz);
    if(ri.d<ri.half+ri.bank+2.5)continue;
    const bare=hash2(px*3.7-9,pz*2.9+1.3);
    if(isHill){
     if(gh>BASE+44){continue;}
     if(bare<.28){tree(px,pz,.62+bare*.9,1);placed++;}
     else if(bare<.58){sph('foliage',.8+hash2(px,pz+8)*.65,5,3,px,gh+.5,pz,0x6c7a45,1.3,.62,1.2);placed++;}
     continue;
    }
    const nearCoast=coastDist(px,pz)<175||pz>470;
    if(bare<.3&&nearCoast){palm(px,pz,5.3+hash2(px+3,pz-1)*1.9,.4+hash2(px-1,pz+5)*.5);placed++;}
    else{tree(px,pz,.78+hash2(px+5,pz+7)*.55,hill>2?1:0);placed++;}
   }
  }
 }

 // ---- kerbside street trees & palms: canopied pavements give the city a lived-in, human scale ----
 {
  const cap=lowSpec?96:340;
  const cand=[];
  for(let ri=0;ri<ROADS.length;ri++){
   const road=ROADS[ri],cls=road.def.cls;
   if(!(cls==='street'||cls==='arterial'||cls==='highway'))continue;
   const total=road.S[road.S.length-1].s,sw=sideStreetWidth(cls);
   const spacing=cls==='street'?34:cls==='arterial'?27:32;
   for(const side of [-1,1]){
    let s=5+((ri*17+(side>0?13:7))%23);
    for(;s<total-5;s+=spacing){
     const smp=sampleRoadAt(road,s);
     const off=road.hw+sw*.78;
     const px=smp.x+smp.nx*side*off,pz=smp.z+smp.nz*side*off;
     const hh=hash2(px*1.91+4.2,pz*2.37-8.6);
     if(hh>.62)continue;
     const q=roadQuery(px,pz);
     if(!q||q.road!==road.def||q.bridgeW>.06)continue;
     if(inReserved(px,pz,1.05))continue;
     const ri2=riverInfo(px,pz);
     if(ri2.d<ri2.half+ri2.bank+2.4)continue;
     const gh=groundHeight(px,pz);
     if(gh<seaLevel+1.15||landMask(px,pz)<.86)continue;
     if(stadiumMask(px,pz)>.02||dodgerMask(px,pz)>.02||inAirport(px,pz)||inPort(px,pz))continue;
     cand.push({x:px,z:pz,y:q.y+.16,kindL:districtKind(px,pz),coast:coastDist(px,pz)<150||pz>470,hh});
    }
   }
  }
  // sample evenly across the candidate list so every district gets its share of greenery
  const step=cand.length/cap;
  for(let k=0;k<cap&&step>0;k++){
   const c=cand[Math.min(cand.length-1,Math.floor(k*step+step*.37))];
   if(!c)continue;
   const coastal=c.coast||c.kindL==='sm'||c.kindL==='longbeach';
   if(coastal&&c.hh<.42)palm(c.x,c.z,5.0+c.hh*4.2,.35+c.hh*.7,c.y);
   else tree(c.x,c.z,.72+c.hh*.42,c.hh>.52?1:0,c.y);
  }
 }

 // =====================================================================================
 // 9b. GROUND COVER & ROCK DETAIL — park lawns, hillside scrub, desert brush, dune grass,
 // boulders and driftwood. Instanced tufts sway in the wind; rocks merge into static buckets.
 // =====================================================================================
 const grassUniforms={uTime:{value:0}};
 {
  const tuftTex=canvasTex(128,128,(g,w,h)=>{
   g.clearRect(0,0,w,h);
   const rng=seeded(6151);
   const drawBlade=(bx,by,tx,ty,cx,cy,w0,shade)=>{
    const N=7,L=[],R=[];
    for(let i=0;i<=N;i++){
     const t=i/N,it=1-t;
     const px=it*it*bx+2*it*t*cx+t*t*tx,py=it*it*by+2*it*t*cy+t*t*ty;
     const dx=2*it*(cx-bx)+2*t*(tx-cx),dy=2*it*(cy-by)+2*t*(ty-cy);
     const l=Math.hypot(dx,dy)||1,nx=-dy/l,ny=dx/l;
     const ww=w0*(1-t)*(0.55+0.45*(1-t));
     L.push([px+nx*ww,py+ny*ww]);R.push([px-nx*ww,py-ny*ww]);
    }
    const gr=g.createLinearGradient(bx,by,tx,ty);
    gr.addColorStop(0,`rgb(${Math.round(shade*.62)},${Math.round(shade*.66)},${Math.round(shade*.5)})`);
    gr.addColorStop(1,`rgb(${Math.round(shade)},${Math.round(shade+4)},${Math.round(shade*.86)})`);
    g.fillStyle=gr;g.beginPath();g.moveTo(L[0][0],L[0][1]);
    for(let i=1;i<=N;i++)g.lineTo(L[i][0],L[i][1]);
    for(let i=N;i>=0;i--)g.lineTo(R[i][0],R[i][1]);
    g.closePath();g.fill();
   };
   for(let i=0;i<14;i++){
    const bx=18+rng()*92,lean=(rng()-.5)*72,tx=bx+lean,ty=10+rng()*46;
    drawBlade(bx,h+2,tx,ty,bx+lean*.26+(rng()-.5)*10,h*.47,2.4+rng()*1.7,196+rng()*30);
   }
   for(let i=0;i<18;i++){
    const bx=14+rng()*100,lean=(rng()-.5)*82,tx=bx+lean,ty=8+rng()*44;
    drawBlade(bx,h+2,tx,ty,bx+lean*.24+(rng()-.5)*12,h*.46,2.5+rng()*1.9,214+rng()*41);
   }
   for(let i=0;i<5;i++){
    const bx=22+rng()*84,tx=bx+(rng()-.5)*38,ty=8+rng()*28;
    g.strokeStyle='rgba(226,214,168,.95)';g.lineWidth=1.4;
    g.beginPath();g.moveTo(bx,h);g.quadraticCurveTo(bx+(tx-bx)*.3,h*.5,tx,ty);g.stroke();
    g.fillStyle='rgba(236,222,176,.95)';g.beginPath();g.ellipse(tx,ty,2.4,6.4,(tx-bx)*.02,0,Math.PI*2);g.fill();
   }
  });
  tuftTex.wrapS=tuftTex.wrapT=THREE.ClampToEdgeWrapping;
  const p1=new THREE.PlaneGeometry(1,1,1,1);p1.translate(0,.5,0);
  const p2=p1.clone();p2.rotateY(Math.PI/2);
  const planes=[p1,p2];
  if(!lowSpec){const p3=p1.clone();p3.rotateY(Math.PI/4);planes.push(p3);}
  const tuftGeo=mergeGeometries(planes,false);
  const gp=tuftGeo.attributes.position,gc=new Float32Array(gp.count*3);
  for(let i=0;i<gp.count;i++){const t=clamp(gp.getY(i),0,1),b=.5+.5*Math.sqrt(t);gc[i*3]=b;gc[i*3+1]=b;gc[i*3+2]=b*.9;}
  tuftGeo.setAttribute('color',new THREE.Float32BufferAttribute(gc,3));
  const tuftMat=new THREE.MeshStandardMaterial({map:tuftTex,alphaTest:.38,side:THREE.DoubleSide,roughness:.94,metalness:0,envMapIntensity:.16,vertexColors:true});
  tuftMat.name='la-groundcover';
  tuftMat.onBeforeCompile=sh=>{
   sh.uniforms.uTime=grassUniforms.uTime;
   sh.vertexShader='uniform float uTime;\n'+sh.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
    #ifdef USE_INSTANCING
     vec2 ip=vec2(instanceMatrix[3][0],instanceMatrix[3][2]);
     float sw=sin(uTime*1.65+ip.x*.29+ip.y*.35)+0.5*sin(uTime*3.3+ip.x*.77-ip.y*.51);
     float tip=uv.y*uv.y;
     transformed.x+=sw*tip*0.15;
     transformed.z+=cos(uTime*1.35+ip.x*.25+ip.y*.41)*tip*0.1;
    #endif`);
  };
  tuftMat.customProgramCacheKey=()=>'la-grass-wind-v1';
  const target=lowSpec?1500:5600;
  const tuftMesh=new THREE.InstancedMesh(tuftGeo,tuftMat,target);
  tuftMesh.name='la-groundcover';tuftMesh.frustumCulled=false;tuftMesh.castShadow=false;tuftMesh.receiveShadow=true;
  const dummy=new THREE.Object3D(),colObj=new THREE.Color();
  const rng=seeded(8831);
  let placed=0,attempts=0;
  while(placed<target&&attempts<target*26){
   attempts++;
   const roll=rng();
   let x,z,kind;
   if(roll<.36){
    kind='park';
    const pk=PARKS[Math.floor(rng()*PARKS.length)];
    const a=rng()*Math.PI*2,rr=Math.sqrt(rng())*.92;
    x=pk.x+Math.cos(a)*pk.rx*rr;z=pk.z+Math.sin(a)*pk.rz*rr;
   }else if(roll<.68){
    kind='hill';
    if(rng()<.16){x=-590+rng()*170;z=420+rng()*190;}
    else{x=-560+rng()*1110;z=-625+rng()*445;}
    if(hillsMain(x,z)+hillsPV(x,z)<4.5)continue;
   }else if(roll<.86){
    kind='desert';
    x=-520+rng()*1200;z=-955+rng()*350;
    if(desertAmount(x,z)<.45)continue;
   }else{
    kind='beach';
    if(rng()<.72){x=-495+rng()*105;z=-420+rng()*960;}
    else{x=rng()*360;z=545+rng()*80;}
   }
   if(x<BOUNDS.xMin+14||x>BOUNDS.xMax-14||z<BOUNDS.zMin+14||z>BOUNDS.zMax-14)continue;
   if(landMask(x,z)<.88)continue;
   if(inAirport(x,z)||inPort(x,z)||onTerminalIsland(x,z)>.05)continue;
   if(stadiumMask(x,z)>.03||dodgerMask(x,z)>.03)continue;
   const gh=groundHeight(x,z);
   if(gh<seaLevel+.55)continue;
   const q=roadQuery(x,z,gh);
   if(q.road&&q.dist<q.halfW+(q.cls==='freeway'?4.4:q.cls==='dirt'?1.6:2.9))continue;
   if(slabAt(x,z))continue;
   if(inReserved(x,z,.55))continue;
   const ri=riverInfo(x,z);if(ri.d<ri.half+ri.bank+1.6)continue;
   const beach=beachAmount(x,z,gh);
   if(kind==='beach'){
    if(beach<.16||beach>.8||gh<seaLevel+.28)continue;
   }else{
    if(beach>.25)continue;
    if(kind==='park'&&parkAmount(x,z)<.35)continue;
    if(kind==='hill'){
     if(gh>BASE+68)continue;
     const e=1.8;
     const sl=Math.hypot((groundHeight(x+e,z)-groundHeight(x-e,z))/(2*e),(groundHeight(x,z+e)-groundHeight(x,z-e))/(2*e));
     if(sl>1.05)continue;
    }
    if(kind==='desert'){
     if(lakeDist(x,z)<1.06||desertAmount(x,z)<.5)continue;
    }
   }
   let w,hgt,cr,cg,cb;
   if(kind==='park'){
    w=.5+rng()*.55;hgt=.32+rng()*.42;
    const g=rng();cr=.72+.25*g;cg=.86+.13*g;cb=.48+.2*g;
    if(rng()<.08){cr=.98;cg=.92;cb=.68;}
   }else if(kind==='hill'){
    w=.65+rng()*.85;hgt=.42+rng()*.72;
    const dry=rng();cr=.72+.24*dry;cg=.7+.18*dry;cb=.4+.22*dry;
   }else if(kind==='desert'){
    w=.55+rng()*.8;hgt=.36+rng()*.55;
    const dry=rng();cr=.82+.15*dry;cg=.72+.14*dry;cb=.44+.16*dry;
   }else{
    w=.45+rng()*.65;hgt=.32+rng()*.42;
    const dry=rng();cr=.78+.16*dry;cg=.8+.13*dry;cb=.58+.16*dry;
   }
   dummy.position.set(x,gh-.025,z);
   dummy.rotation.set(0,rng()*Math.PI*2,0);
   dummy.scale.set(w,hgt,w);
   dummy.updateMatrix();
   tuftMesh.setMatrixAt(placed,dummy.matrix);
   colObj.setRGB(cr,cg,cb);
   tuftMesh.setColorAt(placed,colObj);
   placed++;
  }
  tuftMesh.count=placed;
  tuftMesh.instanceMatrix.needsUpdate=true;
  if(tuftMesh.instanceColor)tuftMesh.instanceColor.needsUpdate=true;
  root.add(tuftMesh);
 }
 // ---------- 9c. Mountain grass — slope-aligned alpine & chaparral tufts on the ridges ----------
 {
  const rng=seeded(17651);
  const tex=canvasTex(128,128,(g,w,h)=>{
   g.clearRect(0,0,w,h);
   const drawBlade=(bx,by,tx,ty,cx,cy,w0,c0,c1)=>{
    const N=8,L=[],R=[];
    for(let i=0;i<=N;i++){
     const t=i/N,it=1-t;
     const px=it*it*bx+2*it*t*cx+t*t*tx,py=it*it*by+2*it*t*cy+t*t*ty;
     const dx=2*it*(cx-bx)+2*t*(tx-cx),dy=2*it*(cy-by)+2*t*(ty-cy);
     const l=Math.hypot(dx,dy)||1,nx=-dy/l,ny=dx/l;
     const ww=w0*(1-t)*(.5+.5*(1-t));
     L.push([px+nx*ww,py+ny*ww]);R.push([px-nx*ww,py-ny*ww]);
    }
    const gr=g.createLinearGradient(bx,by,tx,ty);gr.addColorStop(0,c0);gr.addColorStop(1,c1);
    g.fillStyle=gr;g.beginPath();g.moveTo(L[0][0],L[0][1]);
    for(let i=1;i<=N;i++)g.lineTo(L[i][0],L[i][1]);
    for(let i=N;i>=0;i--)g.lineTo(R[i][0],R[i][1]);
    g.closePath();g.fill();
   };
   const tones=['#4a5e2f','#586d36','#687b3d','#788844','#87924c','#9b9757','#b0a260','#c1b06a'];
   for(let i=0;i<20;i++){
    const bx=12+rng()*104,lean=(rng()-.5)*58,tx=bx+lean,ty=16+rng()*52;
    drawBlade(bx,h+3,tx,ty,bx+lean*.22+(rng()-.5)*9,h*(.44+rng()*.1),1.4+rng()*1.4,tones[Math.floor(rng()*tones.length)],tones[Math.floor(rng()*tones.length)]);
   }
   for(let i=0;i<25;i++){
    const bx=10+rng()*108,lean=(rng()-.5)*70,tx=bx+lean,ty=9+rng()*42;
    const tip=rng()<.4?'#d0bc76':tones[Math.floor(rng()*tones.length)];
    drawBlade(bx,h+3,tx,ty,bx+lean*.27+(rng()-.5)*11,h*(.42+rng()*.12),1.6+rng()*1.6,tones[Math.floor(rng()*tones.length)],tip);
   }
   for(let i=0;i<6;i++){
    const bx=14+rng()*100,tx=bx+(rng()-.5)*46,ty=8+rng()*28;
    const col=rng()<.5?'rgba(207,190,128,.95)':'rgba(176,166,109,.92)';
    g.strokeStyle=col;g.lineWidth=1.15;
    g.beginPath();g.moveTo(bx,h);g.quadraticCurveTo(bx+(tx-bx)*.3,h*.48,tx,ty);g.stroke();
    g.fillStyle=col;g.beginPath();g.ellipse(tx,ty,1.7+rng()*1.3,4.4+rng()*2.4,(tx-bx)*.018,0,Math.PI*2);g.fill();
   }
  });
  tex.wrapS=tex.wrapT=THREE.ClampToEdgeWrapping;tex.anisotropy=Math.min(4,MAX_ANISO);
  const pg=new THREE.PlaneGeometry(1,1,1,1);pg.translate(0,.5,0);
  const planes=[pg.clone()];
  if(!lowSpec){const p2=pg.clone();p2.rotateY(Math.PI/3);const p3=pg.clone();p3.rotateY(Math.PI*2/3);planes.push(p2,p3);}
  else{const p2=pg.clone();p2.rotateY(Math.PI/2);planes.push(p2);}
  const geo=mergeGeometries(planes,false);
  {
   const gp=geo.attributes.position,gc=new Float32Array(gp.count*3);
   for(let i=0;i<gp.count;i++){const t=clamp(gp.getY(i),0,1),b=.46+.54*Math.sqrt(t);gc[i*3]=b;gc[i*3+1]=b*1.03;gc[i*3+2]=b*.86;}
   geo.setAttribute('color',new THREE.Float32BufferAttribute(gc,3));
  }
  const mat=new THREE.MeshStandardMaterial({map:tex,alphaTest:.36,side:THREE.DoubleSide,roughness:.97,metalness:0,envMapIntensity:.13,vertexColors:true});
  mat.name='la-mountain-grass';
  mat.onBeforeCompile=sh=>{
   sh.uniforms.uTime=grassUniforms.uTime;
   sh.vertexShader='uniform float uTime;\n'+sh.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
    #ifdef USE_INSTANCING
     vec2 ip=vec2(instanceMatrix[3][0],instanceMatrix[3][2]);
     float gust=0.58+0.42*sin(uTime*0.47+ip.x*0.043+ip.y*0.037);
     float sw=(sin(uTime*1.92+ip.x*.27+ip.y*.34)+0.46*sin(uTime*4.15+ip.x*.88-ip.y*.57))*gust;
     float tip=uv.y*uv.y;
     transformed.x+=sw*tip*0.22;
     transformed.z+=cos(uTime*1.58+ip.x*.23+ip.y*.39)*tip*0.14;
    #endif`);
  };
  mat.customProgramCacheKey=()=>'la-mountain-grass-wind-v1';
  const target=lowSpec?2600:7200;
  const mesh=new THREE.InstancedMesh(geo,mat,target);
  mesh.name='la-mountain-grass';mesh.frustumCulled=false;mesh.castShadow=false;mesh.receiveShadow=true;
  const dummy=new THREE.Object3D(),colObj=new THREE.Color();
  const up=new THREE.Vector3(0,1,0),nrm=new THREE.Vector3(),qSlope=new THREE.Quaternion(),qYaw=new THREE.Quaternion();
  let placed=0,attempts=0;
  while(placed<target&&attempts<target*38){
   attempts++;
   let x,z;
   const roll=rng();
   if(roll<.72){x=-560+rng()*1080;z=-625+rng()*445;}
   else if(roll<.86){x=-590+rng()*170;z=420+rng()*190;}
   else{x=-300+rng()*850;z=-560+rng()*320;}
   if(x<BOUNDS.xMin+14||x>BOUNDS.xMax-14||z<BOUNDS.zMin+14||z>BOUNDS.zMax-14)continue;
   const hill=hillsMain(x,z)+hillsPV(x,z);
   if(hill<4.5)continue;
   if(landMask(x,z)<.9)continue;
   if(inAirport(x,z)||inPort(x,z)||onTerminalIsland(x,z)>.05)continue;
   if(stadiumMask(x,z)>.03||dodgerMask(x,z)>.03)continue;
   const gh=groundHeight(x,z);
   if(gh<seaLevel+2.2||gh>BASE+86)continue;
   if(beachAmount(x,z,gh)>.22)continue;
   const q=roadQuery(x,z,gh);
   if(q.road&&q.dist<q.halfW+2.4)continue;
   if(slabAt(x,z)||inReserved(x,z,.72))continue;
   const ri=riverInfo(x,z);if(ri.d<ri.half+ri.bank+1.2)continue;
   const e=1.5;
   const gx=(groundHeight(x+e,z)-groundHeight(x-e,z))/(2*e);
   const gz=(groundHeight(x,z+e)-groundHeight(x,z-e))/(2*e);
   const slope=Math.hypot(gx,gz);
   if(slope>1.55)continue;
   const alt=clamp((gh-BASE-1.5)/30,0,1);
   const hillW=alt*.64+clamp(slope/.52,0,1)*.74;
   if(slope<.045&&alt<.12)continue;
   if(rng()>hillW*.9+.08)continue;
   nrm.set(-gx,1,-gz).normalize();
   qSlope.setFromUnitVectors(up,nrm);
   qYaw.setFromAxisAngle(up,rng()*Math.PI*2);
   dummy.quaternion.copy(qSlope).multiply(qYaw);
   const slopeShort=clamp(1-slope*.25,.6,1.08);
   const w=(.52+rng()*.92)*(1+alt*.2);
   const hh=(.45+rng()*.78)*slopeShort*(1+alt*.28);
   dummy.position.set(x,gh-.06,z);
   dummy.scale.set(w,hh,w);
   dummy.updateMatrix();
   mesh.setMatrixAt(placed,dummy.matrix);
   // chaparral green in shaded folds -> sun-cured golden grass along ridges
   const dry=clamp(rng()*.3+alt*.5+slope*.15,0,1);
   const tone=rng();
   if(dry>.82)colObj.setRGB(.99,.86,.57);
   else colObj.setRGB(.52+.28*tone+dry*.22,.61+.21*tone+dry*.12,.32+.19*tone+dry*.08);
   mesh.setColorAt(placed,colObj);
   placed++;
  }
  mesh.count=placed;
  mesh.instanceMatrix.needsUpdate=true;
  if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
  root.add(mesh);
 }
 // ---------- boulders & rock outcrops on the hills and desert buttes ----------
 {
  const rng=seeded(4277);
  const palette=[0x8a8172,0x9a8f7c,0x7b7468,0xa2937a,0x6f6a60,0x91887a];
  const target=lowSpec?55:170;
  let placed=0,attempts=0;
  while(placed<target&&attempts<target*40){
   attempts++;
   let x,z;
   const roll=rng();
   if(roll<.42){ // Santa Monica / Hollywood hills
    x=-560+rng()*1110;z=-625+rng()*445;
    if(hillsMain(x,z)+hillsPV(x,z)<7)continue;
   }else if(roll<.62){ // Palos Verdes
    x=-590+rng()*170;z=420+rng()*190;
    if(hillsPV(x,z)<5)continue;
   }else{ // desert buttes & ridges
    x=-520+rng()*1200;z=-955+rng()*350;
    if(desertAmount(x,z)<.5)continue;
   }
   if(x<BOUNDS.xMin+16||x>BOUNDS.xMax-16||z<BOUNDS.zMin+16||z>BOUNDS.zMax-16)continue;
   if(landMask(x,z)<.9||inAirport(x,z)||inPort(x,z)||onTerminalIsland(x,z)>.05)continue;
   const gh=groundHeight(x,z);
   if(gh<seaLevel+1.2)continue;
   if(beachAmount(x,z,gh)>.2)continue;
   if(slabAt(x,z)||inReserved(x,z,1.2))continue;
   if(roadClearance(x,z)<2.7)continue;
   const ri=riverInfo(x,z);if(ri.d<ri.half+ri.bank+3)continue;
   const e=2.2;
   const sl=Math.hypot((groundHeight(x+e,z)-groundHeight(x-e,z))/(2*e),(groundHeight(x,z+e)-groundHeight(x,z-e))/(2*e));
   if(sl<.12||sl>1.35)continue;
   const r=.35+Math.pow(rng(),2.1)*1.85;
   const sy=.55+rng()*.35,sx=.85+rng()*.45,sz=.85+rng()*.45;
   const geo=new THREE.DodecahedronGeometry(r,r>1.15?1:0);
   geo.scale(sx,sy,sz);
   geo.rotateX(rng()*.9);geo.rotateY(rng()*6.283);geo.rotateZ((rng()-.5)*.8);
   geo.translate(x,gh+r*sy*.38,z);
   put('solid',geo,palette[Math.floor(rng()*palette.length)]);
   if(r>1.05)addCircleCollider(x,z,r*.7);
   placed++;
  }
 }
 // ---------- weathered driftwood along the wrack line ----------
 {
  const rng=seeded(5507);
  const spots=[[-455,60],[-447,190],[-452,335],[-440,430],[-410,500],[55,584],[165,588],[275,598]];
  for(let k=0;k<spots.length;k++){
   const [bx,bz]=spots[k];
   for(let n=0;n<3;n++){
    const x=bx+(rng()-.5)*34,z=bz+(rng()-.5)*22;
    const gh=groundHeight(x,z);
    if(gh<seaLevel+.18||beachAmount(x,z,gh)<.15)continue;
    const len=1.2+rng()*2.6,rad=.08+rng()*.09;
    const g=new THREE.CylinderGeometry(rad*.75,rad,len,6);
    g.rotateZ(Math.PI/2+(rng()-.5)*.2);g.rotateY(rng()*Math.PI);
    g.translate(x,gh+rad*.7,z);
    put('wood',g,rng()<.5?0x9a8a74:0x857765);
   }
  }
 }

 // =====================================================================================
 // 10. DYNAMIC LIFE — boats, ferry & airliner on approach over the Westside
 // =====================================================================================
 const boats=[];
 {
  function makeBoat(kind,x,z,heading,scale=1){
   const g=new THREE.Group();
   const parts=[];
   const add=(geo,hex)=>{tintGeo(geo,hex);parts.push(geo);};
   const hullCol=kind==='sail'?0xf2ede0:kind==='yacht'?0xe9e8e2:kind==='ferry'?0xd7e2e7:0xc95b3f;
   const hull=new THREE.BoxGeometry(2.6,1.0,9.2);hull.translate(0,.2,0);add(hull,hullCol);
   const bow=new THREE.ConeGeometry(1.3,3.6,4,1,false);bow.rotateX(Math.PI/2);bow.rotateY(Math.PI/4);bow.translate(0,.2,6.1);add(bow,hullCol);
   const deck=new THREE.BoxGeometry(2.2,.25,7.6);deck.translate(0,.8,-.2);add(deck,0xc9b28c);
   const stripe=new THREE.BoxGeometry(2.64,.22,8.6);stripe.translate(0,.42,0);add(stripe,0x2f5f7a);
   if(kind==='sail'){
    const cabin=new THREE.BoxGeometry(1.7,.7,2.8);cabin.translate(0,1.25,-.4);add(cabin,0xefe9dc);
    const mast=new THREE.CylinderGeometry(.07,.11,8.6,5);mast.translate(0,5.1,1.4);add(mast,0xd9d5cc);
    const sail1=new THREE.ConeGeometry(1.7,6.4,3,1,false);sail1.scale(.22,1,1);sail1.rotateY(Math.PI/2);sail1.translate(.4,4.6,1.0);add(sail1,0xf7f3e8);
    const sail2=new THREE.ConeGeometry(1.35,4.6,3,1,false);sail2.scale(.22,1,1);sail2.rotateY(-Math.PI/2);sail2.translate(-.4,3.6,-.9);add(sail2,0xf2eee2);
   } else if(kind==='yacht'){
    const cabin=new THREE.BoxGeometry(2.0,1.1,4.6);cabin.translate(0,1.45,-.4);add(cabin,0xf4f2ec);
    const upper=new THREE.BoxGeometry(1.6,.8,2.4);upper.translate(0,2.35,-.7);add(upper,0xe9edf0);
    const glass=new THREE.BoxGeometry(2.04,.42,4.3);glass.translate(0,1.62,-.4);add(glass,0x39525e);
    const mast=new THREE.CylinderGeometry(.06,.09,2.0,4);mast.translate(0,3.6,-1.4);add(mast,0xd9d5cc);
   } else if(kind==='ferry'){
    const cabin=new THREE.BoxGeometry(2.2,1.3,5.8);cabin.translate(0,1.55,-.4);add(cabin,0xf1f0ea);
    const upper=new THREE.BoxGeometry(1.9,1.0,3.8);upper.translate(0,2.7,-.6);add(upper,0xe3e8ea);
    const glass=new THREE.BoxGeometry(2.24,.5,5.4);glass.translate(0,1.85,-.4);add(glass,0x39525e);
   }
   const mesh=new THREE.Mesh(mergeGeometries(parts,false),new THREE.MeshStandardMaterial({vertexColors:true,roughness:.55,metalness:.1,envMapIntensity:.5}));
   mesh.frustumCulled=false;g.add(mesh);
   g.position.set(x,seaLevel+.16,z);g.rotation.y=heading;g.scale.setScalar(scale);
   dynRoot.add(g);
   boats.push({g,x,z,heading,phase:rand()*Math.PI*2,drift:kind==='ferry'?2.6:1.1,spin:kind==='ferry'?.012:.028,bob:.11+rand()*.13});
  }
  makeBoat('sail',-478,128,.7,1);
  makeBoat('sail',-505,250,2.1,1.1);
  makeBoat('yacht',-498,-165,.9,1.15);
  makeBoat('sail',-486,395,1.4,1);
  makeBoat('ferry',-560,455,.6,1.25);
  makeBoat('yacht',-556,-330,1.9,1.1);
  makeBoat('ferry',203,644,1.2,1.4);
  makeBoat('sail',110,636,2.4,1.1);
  makeBoat('sail',-30,640,.4,1.05);
  makeBoat('yacht',-118,634,2.8,1.15);
 }
 let airliner=null;
 {
  const parts=[];
  const add=(geo,hex)=>{tintGeo(geo,hex);parts.push(geo);};
  const fus=new THREE.CylinderGeometry(1.25,1.25,17,10,1,false);fus.rotateX(Math.PI/2);add(fus,0xf2f4f4);
  const nose=new THREE.SphereGeometry(1.25,10,8);nose.scale(1,1,1.6);nose.translate(0,0,8.4);add(nose,0xeef1f2);
  const tailC=new THREE.CylinderGeometry(.42,1.25,4.6,10,1,false);tailC.rotateX(Math.PI/2);tailC.translate(0,.32,-10.6);add(tailC,0xeef1f2);
  const wing=new THREE.BoxGeometry(19,.3,3.5);wing.translate(0,-.32,-.7);add(wing,0xdfe5e8);
  const tailW=new THREE.BoxGeometry(6.6,.22,1.7);tailW.translate(0,.35,-9.9);add(tailW,0xdfe5e8);
  const fin=new THREE.BoxGeometry(.28,3.9,2.9);fin.translate(0,2.25,-10.2);add(fin,0x2f6f9a);
  for(const ex of [-4.9,4.9]){
   const eng=new THREE.CylinderGeometry(.78,.7,2.9,8);eng.rotateX(Math.PI/2);eng.translate(ex,-1.05,.1);add(eng,0x3d5666);
   const tip=new THREE.BoxGeometry(1.2,1.0,1.8);tip.rotateZ(ex<0?.18:-.18);tip.translate(ex*1.98,-.05,-.9);add(tip,0x2f6f9a);
  }
  for(const ex of [-1.05,1.07]){
   const win=new THREE.BoxGeometry(.06,.34,12.5);win.translate(ex,.34,2.4);add(win,0x263844);
  }
  airliner=new THREE.Group();
  const mesh=new THREE.Mesh(mergeGeometries(parts,false),new THREE.MeshStandardMaterial({vertexColors:true,roughness:.42,metalness:.25,envMapIntensity:.7}));
  mesh.frustumCulled=false;airliner.add(mesh);
  airliner.scale.setScalar(1.05);
  dynRoot.add(airliner);
 }

 // =====================================================================================
 // 11. MINIMAP
 // =====================================================================================
 const LMMAP={scale:.165,cx:45,cz:14,w:220};
 const lmW2m=(x,z)=>[110+(x-LMMAP.cx)*LMMAP.scale,110+(z-LMMAP.cz)*LMMAP.scale];
 const lmBg=document.createElement('canvas');lmBg.width=220;lmBg.height=220;
 {
  const g=lmBg.getContext('2d');
  const bg=g.createRadialGradient(110,110,12,110,110,150);
  bg.addColorStop(0,'#18404f');bg.addColorStop(1,'#0b2029');
  g.fillStyle=bg;g.fillRect(0,0,220,220);
  const N=128,off=document.createElement('canvas');off.width=N;off.height=N;
  const og=off.getContext('2d'),img=og.createImageData(N,N);
  const xMin=LMMAP.cx-110/LMMAP.scale,zMin=LMMAP.cz-110/LMMAP.scale,span=220/(LMMAP.scale*N);
  for(let py=0;py<N;py++)for(let px=0;px<N;px++){
   const x=xMin+(px+.5)*span,z=zMin+(py+.5)*span;
   const land=landMask(x,z),i=(py*N+px)*4;
   if(land<.46){
    const v=Math.round(Math.sin(px*.21+py*.17)*3);
    img.data[i]=12;img.data[i+1]=38+v;img.data[i+2]=48+v;img.data[i+3]=255;continue;
   }
   const gh=groundHeight(x,z);
   if(gh<seaLevel+.15){img.data[i]=24;img.data[i+1]=72;img.data[i+2]=84;img.data[i+3]=255;continue;}
   const hill=hillsMain(x,z)+hillsPV(x,z),beach=beachAmount(x,z,gh),park=parkAmount(x,z);
   let r=142,gc=134,b=116;
   if(beach>.28){r=198;gc=180;b=142;}
   else if(park>.18){r=84;gc=118;b=70;}
   else if(hill>9){const t=clamp((hill-9)/46,0,1);r=92+t*22;gc=102+t*14;b=70+t*4;}
   else{
    const dense=clamp(1-Math.hypot(x-86,z-2)/250,0,1);
    r=140+dense*20;gc=132+dense*15;b=114+dense*13;
   }
   if(inAirport(x,z)||inPort(x,z)){r=152;gc=150;b=144;}
   const n=(hash2(x*.11,z*.11)-.5)*16;
   img.data[i]=clamp(r+n,0,255);img.data[i+1]=clamp(gc+n,0,255);img.data[i+2]=clamp(b+n*.7,0,255);img.data[i+3]=255;
  }
  og.putImageData(img,0,0);
  g.imageSmoothingEnabled=true;g.drawImage(off,0,0,220,220);
  // river
  g.lineCap='round';g.lineJoin='round';
  g.beginPath();let first=true;
  for(const p of riverPts){const m=lmW2m(p[0],p[1]);if(first){g.moveTo(m[0],m[1]);first=false;}else g.lineTo(m[0],m[1]);}
  g.strokeStyle='#2c7d94';g.lineWidth=2.2;g.stroke();
  // roads in layer order
  for(const pass of ['dirt','street','pier','arterial','freeway']){
   for(const road of ROADS){
    const cls=road.def.cls;
    const grp=cls==='freeway'?'freeway':(cls==='highway'||cls==='arterial')?'arterial':cls==='pier'?'pier':cls==='dirt'?'dirt':'street';
    if(grp!==pass)continue;
    const S=road.S;g.beginPath();
    const m0=lmW2m(S[0].x,S[0].z);g.moveTo(m0[0],m0[1]);
    for(let i=1;i<S.length;i++){const m=lmW2m(S[i].x,S[i].z);g.lineTo(m[0],m[1]);}
    if(pass==='street'){g.strokeStyle='rgba(240,232,214,.36)';g.lineWidth=.9;}
    else if(pass==='pier'){g.strokeStyle='#e0cba4';g.lineWidth=1.5;}
    else if(pass==='dirt'){g.strokeStyle='rgba(220,196,156,.75)';g.lineWidth=.9;g.setLineDash([2,2]);}
    else if(pass==='arterial'){g.strokeStyle='rgba(26,40,46,.82)';g.lineWidth=2.4;g.stroke();g.strokeStyle='#eadfc4';g.lineWidth=1.25;}
    else{g.strokeStyle='rgba(18,30,36,.92)';g.lineWidth=3.7;g.stroke();g.strokeStyle='#f4e0b0';g.lineWidth=2.0;}
    g.stroke();g.setLineDash([]);
   }
  }
  // downtown marker & district labels
  const d0=lmW2m(86,2);
  g.fillStyle='rgba(150,215,238,.9)';g.fillRect(d0[0]-2,d0[1]-2,4,4);
  g.strokeStyle='rgba(150,215,238,.5)';g.lineWidth=1;g.strokeRect(d0[0]-4.5,d0[1]-4.5,9,9);
  const labels=[['DTLA',86,-8],['LAX',-362,338],['SM',-425,72],['PIER',-512,66],['HW',-55,-305],['LB',150,548],['PORT',-286,588],['PV',-512,516]];
  g.font='700 8px Outfit, Arial, sans-serif';g.textAlign='center';
  for(const [txt,x,z] of labels){
   const m=lmW2m(x,z);
   g.fillStyle='rgba(18,32,38,.8)';g.fillText(txt,m[0]+.6,m[1]+.6);
   g.fillStyle='rgba(250,240,218,.95)';g.fillText(txt,m[0],m[1]);
  }
  // north indicator
  g.fillStyle='rgba(250,240,218,.8)';g.font='700 9px Outfit, Arial, sans-serif';g.fillText('N',208,14);
  g.beginPath();g.moveTo(208,17);g.lineTo(205,24);g.lineTo(208,22);g.lineTo(211,24);g.closePath();g.fill();
 }
 const minimap={bg:lmBg,w2m:lmW2m};

 // =====================================================================================
 // 11b. LIVING CITY — flowing two-way traffic and sidewalk pedestrians (instanced, 4 draw calls)
 // =====================================================================================
 const traffic={cars:[],body:null,lamps:null};
 const peds={list:[],body:null,heads:null};
 {
  const carRoads=ROADS.filter(r=>{const c=r.def.cls;const total=r.S[r.S.length-1].s;return (c==='street'||c==='arterial'||c==='highway')&&total>36&&r.hw>2.6;});
  const bodyMat=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.36,metalness:.42,envMapIntensity:1.05});
  const instBox=(w,h,d,x,y,z,hex)=>{const g=new THREE.BoxGeometry(w,h,d);g.translate(x,y,z);tintGeo(g,hex);return g;};
  // generic modern saloon silhouette: bonnet, glazed cabin, boot, bumpers, wheels & mirrors
  const W=1.78,L=4.32,bot=.34,bh=.5,top=bot+bh,cabH=.5,cabL=1.98,cabZ=-.22,cabTop=top+cabH;
  const bodyGeo=mergeGeometries([
   instBox(W*.92,.22,L*.94,0,.47,0,0x181818),
   instBox(W,bh,L,0,bot+bh/2,0,0xffffff),
   instBox(W*.94,.12,L*.27,0,top+.03,L*.335,0xffffff),
   instBox(W*.94,.1,L*.2,0,top+.02,-L*.38,0xffffff),
   instBox(W*.82,cabH,cabL,0,top+cabH/2+.05,cabZ,0x1d2a33),
   instBox(W*.86,.09,cabL*.94,0,cabTop+.07,cabZ,0xffffff),
   instBox(.1,cabH+.05,.13,W*.4,top+cabH/2+.05,cabZ+cabL*.44,0xffffff),
   instBox(.1,cabH+.05,.13,-W*.4,top+cabH/2+.05,cabZ+cabL*.44,0xffffff),
   instBox(.1,cabH+.05,.13,W*.4,top+cabH/2+.05,cabZ-cabL*.44,0xffffff),
   instBox(.1,cabH+.05,.13,-W*.4,top+cabH/2+.05,cabZ-cabL*.44,0xffffff),
   instBox(W*.97,.17,.16,0,bot+.13,L/2+.02,0x191919),
   instBox(W*.97,.17,.16,0,bot+.13,-L/2-.02,0x191919),
   instBox(.15,.09,.2,W/2+.07,top+.13,cabZ+cabL*.38,0xffffff),
   instBox(.15,.09,.2,-W/2-.07,top+.13,cabZ+cabL*.38,0xffffff),
   instBox(.25,.23,.68,W/2-.14,.33,L*.305,0x0e0e0e),
   instBox(.25,.23,.68,-W/2+.14,.33,L*.305,0x0e0e0e),
   instBox(.25,.23,.68,W/2-.14,.33,-L*.305,0x0e0e0e),
   instBox(.25,.23,.68,-W/2+.14,.33,-L*.305,0x0e0e0e),
  ],false);
  const lampGeo=mergeGeometries([
   instBox(.38,.13,.06,W*.31,top-.11,L/2+.06,0xfff4d6),
   instBox(.38,.13,.06,-W*.31,top-.11,L/2+.06,0xfff4d6),
   instBox(.36,.12,.06,W*.31,top-.12,-L/2-.06,0xff2d1e),
   instBox(.36,.12,.06,-W*.31,top-.12,-L/2-.06,0xff2d1e),
  ],false);
  const CAR_COLS=[0xc4c7ca,0x23272c,0x8f2f2b,0x29425f,0xc9c3b4,0x4d5c52,0xd0c19c,0x606d76,0x922326,0x1b1d20,0x3d6a8a,0xe2ddd2,0xb9b2a1,0x2e4a3e];
  const maxCars=lowSpec?30:78;
  const shuffled=carRoads.slice();
  for(let i=shuffled.length-1;i>0;i--){const j=Math.floor(rand()*(i+1));const t=shuffled[i];shuffled[i]=shuffled[j];shuffled[j]=t;}
  for(const road of shuffled){
   if(traffic.cars.length>=maxCars)break;
   const total=road.S[road.S.length-1].s;
   const want=Math.min(4,Math.max(1,Math.round(total/(lowSpec?280:190))));
   for(let k=0;k<want&&traffic.cars.length<maxCars;k++){
    const dir=rand()<.5?1:-1;
    const off=-dir*road.hw*(road.def.cls==='street'?.42:.36);
    traffic.cars.push({
     road,total,dir,off,
     s:rand()*total,
     speed:(road.def.cls==='street'?8.5:road.def.cls==='arterial'?12:14.5)+(rand()-.5)*2.4,
     scale:.94+rand()*.12,
     color:new THREE.Color(pickTint(CAR_COLS))
    });
   }
  }
  if(traffic.cars.length){
   traffic.body=new THREE.InstancedMesh(bodyGeo,bodyMat,traffic.cars.length);
   traffic.lamps=new THREE.InstancedMesh(lampGeo,MAT.glow,traffic.cars.length);
   traffic.body.frustumCulled=false;traffic.lamps.frustumCulled=false;
   traffic.body.instanceMatrix.setUsage(THREE.DynamicDrawUsage);traffic.lamps.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
   traffic.body.castShadow=!lowSpec;traffic.lamps.castShadow=false;
   traffic.cars.forEach((c,i)=>{traffic.body.setColorAt(i,c.color);});
   if(traffic.body.instanceColor)traffic.body.instanceColor.needsUpdate=true;
   traffic.body.name='la-traffic';traffic.lamps.name='la-traffic-lamps';
   dynRoot.add(traffic.body,traffic.lamps);
  }

  // pedestrians strolling the pavements
  const pedBodyMat=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.82,metalness:0,envMapIntensity:.32});
  const pedHeadMat=new THREE.MeshStandardMaterial({color:0xffffff,roughness:.72,metalness:0,envMapIntensity:.3});
  const pedBodyGeo=mergeGeometries([
   instBox(.14,.82,.16,.105,.41,0,0x5a5f66),instBox(.14,.82,.16,-.105,.41,0,0x5a5f66),
   instBox(.44,.62,.25,0,1.13,0,0xffffff),
   instBox(.11,.56,.13,.285,1.12,.01,0xffffff),instBox(.11,.56,.13,-.285,1.12,.01,0xffffff),
  ],false);
  const pedHeadGeo=new THREE.SphereGeometry(.115,8,6);pedHeadGeo.translate(0,1.58,0);tintGeo(pedHeadGeo,0xffffff);
  const CLOTH=[0x2f4358,0xb4433a,0xd8c9a8,0x314f3d,0x6b3d5e,0x24272b,0xc27a3a,0x4b6f8a,0xe2ddd0,0x7c8288,0x8e2f42,0x2d5968];
  const SKIN=[0xe3b58c,0xc78e62,0x9a643e,0xf0c7a2,0x7a4b2e,0xd9a377];
  const maxPeds=lowSpec?64:156;
  const shops=carRoads.slice();
  for(let i=shops.length-1;i>0;i--){const j=Math.floor(rand()*(i+1));const t=shops[i];shops[i]=shops[j];shops[j]=t;}
  for(const road of shops){
   if(peds.list.length>=maxPeds)break;
   const total=road.S[road.S.length-1].s;
   const want=Math.min(5,Math.max(1,Math.round(total/(lowSpec?230:130))));
   for(let k=0;k<want&&peds.list.length<maxPeds;k++){
    const side=rand()<.5?-1:1;
    peds.list.push({
     road,total,side,
     s:rand()*total,dir:rand()<.5?1:-1,
     speed:.85+rand()*.65,phase:rand()*6.28,
     scale:.92+rand()*.14,
     off:road.hw+(road.def.cls==='street'?1.02:1.42)+(rand()-.5)*.5,
     cloth:new THREE.Color(pickTint(CLOTH)),skin:new THREE.Color(pickTint(SKIN))
    });
   }
  }
  if(peds.list.length){
   peds.body=new THREE.InstancedMesh(pedBodyGeo,pedBodyMat,peds.list.length);
   peds.heads=new THREE.InstancedMesh(pedHeadGeo,pedHeadMat,peds.list.length);
   peds.body.frustumCulled=false;peds.heads.frustumCulled=false;
   peds.body.instanceMatrix.setUsage(THREE.DynamicDrawUsage);peds.heads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
   peds.body.castShadow=!lowSpec;peds.heads.castShadow=false;
   peds.list.forEach((p,i)=>{peds.body.setColorAt(i,p.cloth);peds.heads.setColorAt(i,p.skin);});
   if(peds.body.instanceColor)peds.body.instanceColor.needsUpdate=true;
   if(peds.heads.instanceColor)peds.heads.instanceColor.needsUpdate=true;
   peds.body.name='la-pedestrians';peds.heads.name='la-pedestrian-heads';
   dynRoot.add(peds.body,peds.heads);
  }
 }
 const dynDummy=new THREE.Object3D();
 function updateLivingCity(dt,time){
  if(traffic.body){
   const n=traffic.cars.length;
   for(let i=0;i<n;i++){
    const c=traffic.cars[i];
    c.s+=c.dir*c.speed*dt;
    if(c.s>c.total)c.s-=c.total;else if(c.s<0)c.s+=c.total;
    const p=sampleRoadAt(c.road,c.s);
    dynDummy.position.set(p.x+p.nx*c.off,p.y+.03,p.z+p.nz*c.off);
    dynDummy.rotation.set(0,Math.atan2(p.tx*c.dir,p.tz*c.dir),0);
    dynDummy.scale.setScalar(c.scale);
    dynDummy.updateMatrix();
    traffic.body.setMatrixAt(i,dynDummy.matrix);traffic.lamps.setMatrixAt(i,dynDummy.matrix);
   }
   traffic.body.instanceMatrix.needsUpdate=true;traffic.lamps.instanceMatrix.needsUpdate=true;
  }
  if(peds.body){
   const n=peds.list.length;
   for(let i=0;i<n;i++){
    const q=peds.list[i];
    q.s+=q.dir*q.speed*dt;
    if(q.s>q.total)q.s-=q.total;else if(q.s<0)q.s+=q.total;
    const p=sampleRoadAt(q.road,q.s);
    const bob=Math.abs(Math.sin(time*q.speed*3.4+q.phase))*.035;
    dynDummy.position.set(p.x+p.nx*q.side*q.off,p.y+.16+bob,p.z+p.nz*q.side*q.off);
    dynDummy.rotation.set(0,Math.atan2(p.tx*q.dir,p.tz*q.dir)+Math.sin(time*1.7+q.phase)*.07,0);
    dynDummy.scale.set(q.scale,q.scale+(bob*.35),q.scale);
    dynDummy.updateMatrix();
    peds.body.setMatrixAt(i,dynDummy.matrix);peds.heads.setMatrixAt(i,dynDummy.matrix);
   }
   peds.body.instanceMatrix.needsUpdate=true;peds.heads.instanceMatrix.needsUpdate=true;
  }
 }

 const atmosphere={zenith:0x195dbb,mid:0x4d8dd9,horizon:0xd4e5f3,ground:0x92b3cd,sunCol:0xfff0cd,fog:0xbdd6e9,fogDensity:.00036,exposure:1.05,water:0x0f5478,distortion:1.0};

 // =====================================================================================
 // 12. START POINT, COLLISION FENCES & PUBLIC INTERFACE
 // =====================================================================================
 fencedRects.push({x:-373,z:318,hw:44.5,hd:20.5,rot:0,cos:1,sin:0});    // LAX runway & taxiway field
 fencedRects.push({x:-362,z:371,hw:24,hd:4,rot:0,cos:1,sin:0});        // terminal forecourt

 // start on Santa Monica Blvd, facing west toward the pier & the Pacific
 let start={x:-392,z:50.4,yaw:-Math.PI/2+0.03};
 {
  const rd=ROADS.find(r=>r.def.id==='santamonica');
  if(rd&&rd.S.length>2){
   let bi=0,bd=1e9;
   for(let i=0;i<rd.S.length;i++){const dd=Math.abs(rd.S[i].x+392);if(dd<bd){bd=dd;bi=i;}}
   const s=rd.S[bi];
   start={x:s.x,z:s.z,tx:-s.tx,tz:-s.tz,yaw:Math.atan2(-s.tx,-s.tz)};
  }
 }

 function setNight(f){
  const n=clamp(typeof f==='number'?f:0,0,1);
  MAT.glass.emissiveIntensity=2.05*n;
  MAT.glassClear.emissiveIntensity=3.0*n;
  MAT.glassClear.envMapIntensity=3.15-n*1.35;
  MAT.interiorGlow.color.setScalar(.86+n*.26);
  MAT.office.emissiveIntensity=1.90*n;
  MAT.resid.emissiveIntensity=1.80*n;
  MAT.indus.emissiveIntensity=1.50*n;
  MAT.storefront.emissiveIntensity=.42+n*1.62;
  MAT.signs.emissiveIntensity=.40+n*1.95;
  MAT.signsV.emissiveIntensity=.58+n*2.15;
  MAT.billboards.emissiveIntensity=.22+n*1.35;
  MAT.glow.color.setScalar(.86+.14*n);
  MAT.windowGlow.visible=n>0.015;
  MAT.windowGlow.opacity=clamp(n*.97,0,1);
  MAT.windowGlow.color.setScalar(.52+n*.52);
  for(let i=0;i<signLits.length;i++)signLits[i].emissiveIntensity=.24+n*1.80;
  MAT.pool.emissiveIntensity=.06+n*.50;
  MAT.lightPool.visible=n>0.02;
  MAT.lightPool.opacity=clamp(n*.7,0,1);
  MAT.lightPool.color.setScalar(.55+n*.6);
  if(traffic.body)traffic.body.material.envMapIntensity=1.05*(1-n*.72);
  if(peds.body)peds.body.material.envMapIntensity=.32*(1-n*.72);
 }
 function update(dt,time){
  grassUniforms.uTime.value=time;
  updateLivingCity(dt,time);
  if(ferrisWheel)ferrisWheel.rotation.x=time*.16;
  riverNormal.offset.y=(time*.06)%1;
  for(let i=0;i<boats.length;i++){
   const b=boats[i],t=time*b.spin+b.phase;
   b.g.position.set(b.x+Math.sin(t*.35)*b.drift,seaLevel+.14+Math.sin(t*2.1)*b.bob,b.z+Math.cos(t*.3)*b.drift*.6);
   b.g.rotation.set(Math.sin(t*1.4+1)*.03,b.heading+Math.sin(t*.5)*.14,Math.sin(t*1.9)*.045);
  }
  if(airliner){
   const a=time*.12+.8,cx=-350,cz=305,rx=148,rz=122;
   const px=cx+Math.cos(a)*rx,pz=cz+Math.sin(a)*rz;
   const dx=-Math.sin(a)*rx,dz=Math.cos(a)*rz;
   const heading=Math.atan2(dx,dz);
   airliner.position.set(px,54+Math.sin(time*.21)*3.5,pz);
   airliner.rotation.set(0,heading,Math.sin(a*.5+1)*.13);
  }
 }

 flushBuckets();

 return {
  root,colliders,start,groundHeight,roadQuery,surfaceInfo,surfaceGrip,riverInfo,beachAmount,debugGrade,
  zoneAt,audioZones,outOfBounds,isBlocked,minimap,atmosphere,update,setNight,
  stats:{buildings:buildingCount,roads:ROADS.length,autoRoads:AUTO_DEFS.length,traffic:traffic.cars.length,pedestrians:peds.list.length,glassTowers:interiorTowerCount}
 };
}
