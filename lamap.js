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
 const BOUNDS={xMin:-600,xMax:690,zMin:-640,zMax:668};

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
 function groundHeight(x,z){
  const b=baseTerrain(x,z);
  const ri=riverInfo(x,z);
  if(ri.d>=RIVER_HALF+RIVER_BANK)return b;
  if(b<seaLevel-.4)return b;
  const t=clamp((ri.d-RIVER_HALF*.62)/(RIVER_BANK*.9),0,1);
  const edge=t*t*(3-2*t);
  const bed=RIVER_BED+Math.max(0,b-BASE)*.25;
  return b+(Math.min(b,bed)-b)*(1-edge);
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
  return canvasTex(128,256,(g,w,h)=>{
   if(kind==='dirt'){
    noisyBase(g,w,h,'#7a644b',420,22);
    g.fillStyle='rgba(48,36,24,.34)';g.fillRect(24,0,18,h);g.fillRect(86,0,18,h);
    g.fillStyle='rgba(214,196,164,.16)';g.fillRect(44,0,38,h);
    return;
   }
   noisyBase(g,w,h,'#41454a',460,16);
   // faint tar seams & patches
   const r2=seeded(kind.length*733+17);
   for(let i=0;i<5;i++){g.fillStyle=`rgba(20,22,24,${.10+r2()*.12})`;g.fillRect(r2()*w,r2()*h,10+r2()*26,2+r2()*5);}
   const line='rgba(240,238,228,.86)';
   // edge lines
   g.fillStyle=line;g.fillRect(7,0,3,h);g.fillRect(w-10,0,3,h);
   // double yellow centre line
   g.fillStyle='rgba(224,188,72,.92)';g.fillRect(w/2-4,0,2.6,h);g.fillRect(w/2+1.6,0,2.6,h);
   g.fillStyle=line;
   if(kind==='freeway'){
    for(const f of [.235,.375,.625,.765]){
     const x=Math.round(w*f)-1.5;
     g.fillStyle=line;g.fillRect(x,10,3,78);g.fillRect(x,166,3,78);
    }
    // solid shoulder edges
    g.fillRect(17,0,2.4,h);g.fillRect(w-20,0,2.4,h);
   }else if(kind==='highway'){
    for(const f of [.3,.7]){
     const x=Math.round(w*f)-1.5;
     g.fillStyle=line;g.fillRect(x,14,3,74);g.fillRect(x,162,3,74);
    }
   }else if(kind==='street'){
    g.fillStyle='rgba(224,188,72,.9)';g.fillRect(w/2-1.5,20,3,62);g.fillRect(w/2-1.5,158,3,62);
    g.fillStyle='rgba(65,69,74,1)';g.fillRect(w/2-4,24,8,56);g.fillRect(w/2-4,162,8,56);
    g.fillStyle='rgba(224,188,72,.9)';g.fillRect(w/2-1.2,20,2.4,62);g.fillRect(w/2-1.2,158,2.4,62);
   }
   // tyre wear bands
   g.fillStyle='rgba(18,20,22,.16)';g.fillRect(w*.15,0,18,h);g.fillRect(w*.68,0,18,h);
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
  glass:canvasTex(256,256,(g,w,h)=>{
   g.fillStyle='#1d2f3c';g.fillRect(0,0,w,h);
   const cols=4,rows=4,cw=w/cols,ch=h/rows,r2=seeded(4411);
   for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
    const x=c*cw+3,y=r*ch+4,ww=cw-6,hh=ch-12;
    const gr=g.createLinearGradient(x,y,x+ww,y+hh);
    const b=r2();
    gr.addColorStop(0,b>.6?'#9dc3d8':'#5c87a0');gr.addColorStop(.45,b>.3?'#3f6680':'#365a72');gr.addColorStop(1,'#20394c');
    g.fillStyle=gr;g.fillRect(x,y,ww,hh);
    if(b>.78){g.fillStyle='rgba(255,240,205,.28)';g.beginPath();g.moveTo(x,y+hh*.55);g.lineTo(x+ww*.6,y);g.lineTo(x+ww*.95,y);g.lineTo(x+ww*.55,y+hh);g.lineTo(x+ww*.2,y+hh);g.closePath();g.fill();}
    g.fillStyle='rgba(16,26,34,.85)';g.fillRect(x+ww*.5-1,y,2,hh);
    g.fillStyle='rgba(190,215,228,.22)';g.fillRect(x,y,ww,2.5);
   }
   for(let r=0;r<rows;r++){g.fillStyle='#172632';g.fillRect(0,r*ch,w,5);g.fillStyle='rgba(120,150,166,.35)';g.fillRect(0,r*ch+4,w,1.5);}
  }),
  office:canvasTex(256,256,(g,w,h)=>{
   noisyBase(g,w,h,'#d4cbb9',220,10);
   const cols=4,rows=4,cw=w/cols,ch=h/rows;
   for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
    const x=c*cw+cw*.2,y=r*ch+ch*.2,ww=cw*.6,hh=ch*.56;
    g.fillStyle='#2b3c46';g.fillRect(x,y,ww,hh);
    g.fillStyle='rgba(150,184,200,.6)';g.fillRect(x+2,y+2,ww-4,hh*.42);
    g.fillStyle='rgba(24,30,34,.45)';g.fillRect(x,y+hh,ww,3);
    g.fillStyle='rgba(255,255,255,.35)';g.fillRect(x,y+hh+3,ww,1.5);
   }
   g.fillStyle='rgba(105,96,82,.25)';g.fillRect(0,0,w,4);g.fillRect(0,h-4,w,4);
  }),
  resid:canvasTex(256,256,(g,w,h)=>{
   noisyBase(g,w,h,'#efe7da',240,10);
   const cols=4,rows=2,cw=w/cols,ch=h/rows;
   for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
    const x=c*cw+cw*.24,y=r*ch+ch*.22,ww=cw*.5,hh=ch*.44;
    g.fillStyle='#33434c';g.fillRect(x,y,ww,hh);
    g.fillStyle='rgba(160,192,206,.55)';g.fillRect(x+2,y+2,ww-4,hh*.45);
    g.fillStyle='rgba(255,255,255,.7)';g.fillRect(x-2,y+hh,ww+4,2.5);g.fillRect(x-2,y-2,ww+4,2.5);
    g.fillStyle='rgba(40,44,46,.16)';g.fillRect(x-2,y+hh+2.5,ww+4,3);
    if(r===1){g.fillStyle='rgba(70,60,48,.28)';g.fillRect(c*cw,ch-5,cw,3);}
   }
  }),
  indus:canvasTex(256,256,(g,w,h)=>{
   noisyBase(g,w,h,'#e2e0d8',160,12);
   for(let x=0;x<w;x+=8){g.fillStyle='rgba(60,62,64,.13)';g.fillRect(x,0,2,h);g.fillStyle='rgba(255,255,255,.22)';g.fillRect(x+2,0,2,h);}
   for(let r=0;r<2;r++){
    const y=r*h/2+h*.16;g.fillStyle='rgba(36,48,58,.85)';g.fillRect(0,y,w,h*.08);
    g.fillStyle='rgba(150,182,198,.4)';g.fillRect(0,y+2,w,h*.03);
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

 const MAT={};
 MAT.terrain=new THREE.MeshStandardMaterial({vertexColors:true,map:TEX.ground,roughness:.97,metalness:0,envMapIntensity:.22});
 TEX.ground.repeat.set(1,1);
 MAT.freeway=new THREE.MeshStandardMaterial({map:TEX.road_freeway,vertexColors:true,roughness:.82,metalness:0,envMapIntensity:.35,polygonOffset:true,polygonOffsetFactor:-1});
 MAT.highway=new THREE.MeshStandardMaterial({map:TEX.road_highway,vertexColors:true,roughness:.84,metalness:0,envMapIntensity:.3,polygonOffset:true,polygonOffsetFactor:-1});
 MAT.arterial=new THREE.MeshStandardMaterial({map:TEX.road_arterial,vertexColors:true,roughness:.86,metalness:0,envMapIntensity:.3,polygonOffset:true,polygonOffsetFactor:-1});
 MAT.street=new THREE.MeshStandardMaterial({map:TEX.road_street,vertexColors:true,roughness:.88,metalness:0,envMapIntensity:.28,polygonOffset:true,polygonOffsetFactor:-1});
 MAT.dirt=new THREE.MeshStandardMaterial({map:TEX.road_dirt,vertexColors:true,roughness:.97,metalness:0,envMapIntensity:.1});
 MAT.dirt.laDirt=true;
 // Material keys are bucket names; road buckets use the same names as MAT above.
 MAT.sidewalk=new THREE.MeshStandardMaterial({map:TEX.sidewalk,vertexColors:true,roughness:.92,metalness:0,envMapIntensity:.2});
 // roughness maps reuse the facade maps: dark window panes become glossy while pale walls stay matte
 MAT.glass=new THREE.MeshStandardMaterial({map:TEX.glass,roughnessMap:TEX.glass,vertexColors:true,roughness:.62,metalness:.5,envMapIntensity:1.35});
 MAT.office=new THREE.MeshStandardMaterial({map:TEX.office,roughnessMap:TEX.office,vertexColors:true,roughness:.94,metalness:.06,envMapIntensity:.42});
 MAT.resid=new THREE.MeshStandardMaterial({map:TEX.resid,roughnessMap:TEX.resid,vertexColors:true,roughness:.94,metalness:.02,envMapIntensity:.3});
 MAT.indus=new THREE.MeshStandardMaterial({map:TEX.indus,roughnessMap:TEX.indus,vertexColors:true,roughness:.82,metalness:.18,envMapIntensity:.36});
 MAT.runway=new THREE.MeshStandardMaterial({map:TEX.runway,vertexColors:true,roughness:.85,metalness:0,envMapIntensity:.28});
 MAT.container=new THREE.MeshStandardMaterial({map:TEX.container,vertexColors:true,roughness:.7,metalness:.2,envMapIntensity:.3});
 const flatMat=(color,rough=.9,metal=0,extra={})=>new THREE.MeshStandardMaterial({color:0xffffff,vertexColors:true,roughness:rough,metalness:metal,envMapIntensity:.25,...extra});
 MAT.roof=flatMat(0xffffff,.96,0);
 MAT.concrete=flatMat(0xffffff,.9,0);
 MAT.metal=flatMat(0xffffff,.42,.68);
 MAT.foliage=flatMat(0xffffff,.92,0,{side:THREE.DoubleSide});
 MAT.glow=new THREE.MeshBasicMaterial({vertexColors:true,toneMapped:true});
 MAT.wood=flatMat(0xffffff,.88,0);
 MAT.solid=flatMat(0xffffff,.86,0);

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
 function put(bucket,geo,hex=0xffffff){
  if(geo.index)geo=geo.toNonIndexed();
  tintGeo(geo,hex);
  if(!buckets.has(bucket))buckets.set(bucket,[]);
  buckets.get(bucket).push(geo);
  return geo;
 }
 function box(bucket,w,h,d,x,y,z,hex=0xffffff,ry=0,rx=0,rz=0){
  const g=new THREE.BoxGeometry(w,h,d);
  if(rx)g.rotateX(rx);if(rz)g.rotateZ(rz);if(ry)g.rotateY(ry);
  g.translate(x,y,z);return put(bucket,g,hex);
 }
 function cyl(bucket,rt,rb,h,seg,x,y,z,hex=0xffffff,rx=0,rz=0,open=false){
  const g=new THREE.CylinderGeometry(rt,rb,h,seg,1,open);
  if(rx)g.rotateX(rx);if(rz)g.rotateZ(rz);
  g.translate(x,y,z);return put(bucket,g,hex);
 }
 function sph(bucket,r,wSeg,hSeg,x,y,z,hex=0xffffff,sx=1,sy=1,sz=1){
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
   mesh.castShadow=!(name==='glow'||name==='freeway'||name==='highway'||name==='arterial'||name==='street'||name==='dirt'||name==='sidewalk');
   if(name==='glow'){mesh.castShadow=false;mesh.receiveShadow=false;}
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

 // ---------- terrain mesh with vertex colours ----------
 {
  const W=1720,D=1680,CX=0,CZ=-30;
  const segX=lowSpec?150:232,segZ=lowSpec?144:224;
  const geo=new THREE.PlaneGeometry(W,D,segX,segZ);
  geo.rotateX(-Math.PI/2);
  const pos=geo.attributes.position,uv=geo.attributes.uv;
  const colors=new Float32Array(pos.count*3);
  const c=new THREE.Color(),c2=new THREE.Color();
  const urban=[0.66,0.62,0.55],parkC=[0.36,0.5,0.27],sandC=[0.84,0.76,0.58],hillC=[0.62,0.56,0.38],hillG=[0.4,0.48,0.3],waterC=[0.16,0.28,0.32],concC=[0.64,0.63,0.6];
  for(let i=0;i<pos.count;i++){
   const x=pos.getX(i)+CX,z=pos.getZ(i)+CZ;
   const y=groundHeight(x,z);
   pos.setXYZ(i,x,y,z);
   uv.setXY(i,x/17,z/17);
   const land=landMask(x,z),ri=riverInfo(x,z),n1=hash2(x*.07,z*.07),n2=hash2(x*.021+5,z*.021-3);
   let r,g,b;
   if(y<seaLevel+.25||land<.4){
    const t=clamp((y+8)/9,0,1);
    r=waterC[0]+(0.42-waterC[0])*t;g=waterC[1]+(0.5-waterC[1])*t;b=waterC[2]+(0.46-waterC[2])*t;
   }else{
    const beach=beachAmount(x,z,y);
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
     if(y>BASE+42){const rock=clamp((y-BASE-42)/45,0,1)*.35;hr+= (0.55-hr)*rock;hg+=(0.52-hg)*rock;hb+=(0.46-hb)*rock;}
     r+=(hr-r)*hm;g+=(hg-g)*hm;b+=(hb-b)*hm;
    }
    if(inAirport(x,z)||inPort(x,z)){
     const pm2=(inPort(x,z)&&!(onTerminalIsland(x,z)>.5&&x>-250&&z<575))?.75:.9;
     r+=(concC[0]-r)*pm2;g+=(concC[1]-g)*pm2;b+=(concC[2]-b)*pm2;
    }
    if(ri.d<ri.half+ri.bank+2.5&&y>seaLevel-.2){
     const cm=1-smoothstep(ri.half+ri.bank-2,ri.half+ri.bank+2.5,ri.d);
     r+=(concC[0]*.94-r)*cm;g+=(concC[1]*.94-g)*cm;b+=(concC[2]*.94-b)*cm;
    }
    // sandy shore
    const bm=clamp(beach*(0.75+n1*.35),0,1);
    if(bm>0){r+=(sandC[0]+(n1-.5)*.06-r)*bm;g+=(sandC[1]+(n1-.5)*.05-g)*bm;b+=(sandC[2]+(n2-.5)*.05-b)*bm;}
    // gentle overall variation
    const shade=.93+n2*.14;
    r*=shade*1.14;g*=shade*1.12;b*=shade*1.1;
   }
   colors[i*3]=clamp(r,0,1);colors[i*3+1]=clamp(g,0,1);colors[i*3+2]=clamp(b,0,1);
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
 const riverMat=new THREE.MeshStandardMaterial({color:0x2f6f82,roughness:.16,metalness:.12,normalMap:riverNormal,normalScale:new THREE.Vector2(.55,.55),transparent:true,opacity:.9,envMapIntensity:1.15});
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
 MAT.pier=new THREE.MeshStandardMaterial({map:TEX.road_pier,vertexColors:true,roughness:.84,metalness:0,envMapIntensity:.25,polygonOffset:true,polygonOffsetFactor:-1});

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
 ];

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
  const GRIDS=[
   {name:'وسط المدينة',nsX:[28],nsZ:[-100,96],ewZ:[-98,-72,-44,-16,12,84],ewX:[22,136]},
   {name:'هوليوود',nsX:[-158,-136,-114,-92,-70,-48,-26,-4,18,38],nsZ:[-330,-278],ewZ:[-326,-280],ewX:[-166,44]},
   {name:'سانتا مونيكا',nsX:[-412,-386,-360,-334,-306,-278,-250],nsZ:[-112,238],ewZ:[-112,-86,-58,-32,-6,20,72,130,210],ewX:[-424,-224]},
   {name:'بيفرلي هيلز',nsX:[-436,-408,-380,-352,-324,-296,-268,-190,-164,-138],nsZ:[-190,92],ewZ:[-178,-152,-126,-100,-74,-48,-22,4,30,72],ewX:[-444,-108]},
   {name:'جنوب لوس أنجلوس',nsX:[-186,-160,-134,-46,-20,44,64,98,130,164,196,228,258,286],nsZ:[150,576],ewZ:[140,172,206,262,320,344,424,448,476,504,532,556],ewX:[-196,292]},
   {name:'إيست لوس أنجلوس',nsX:[372,398,424,450,476,502],nsZ:[-356,346],ewZ:[-356,-328,-300,-272,-244,-216,-188,-160,-132,-104,-76,-48,-20,8,36,110,132,206,262,320,346],ewX:[344,526]},
   {name:'باسادينا',nsX:[396,428,460,492,524,556,588],nsZ:[-538,-132],ewZ:[-538,-508,-478,-448,-418,-388,-358,-328,-298,-268,-238,-208,-178,-148],ewX:[380,620]},
   {name:'إينلاند',nsX:[540,570,600,630,660],nsZ:[-128,124],ewZ:[-128,-100,-72,-44,-16,12,92,120],ewX:[528,670]},
   {name:'أورانج كاونتي',nsX:[468,500,532,564,596,628,656],nsZ:[198,598],ewZ:[210,238,268,322,348,416,442,468,494,548,578],ewX:[444,672]},
  ];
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
  // vertical profile: ground-hugging road with bench cut; bridges ride a flat deck
  const deckY=def.deckY!==undefined?def.deckY:7.25;
  for(let i=0;i<=n;i++){
   const p=S[i];
   const g0=groundHeight(p.x,p.z),gl=groundHeight(p.x+p.nx*hw,p.z+p.nz*hw),gr=groundHeight(p.x-p.nx*hw,p.z-p.nz*hw);
   const gy=Math.max(g0,gl,gr,baseTerrain(p.x,p.z))+.24;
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
    if(dy>2.6)score+=(dy-2.6)*(dy-2.6)*1.8;
    if(d2>maxD*maxD)continue;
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
  if(surf.dirt)return {mu:.56,roll:5.4,bump:.013,soft:4.8,type:'dirt',label:'طريق ترابي',dust:'dirt',track:1};
  if(surf.onRoad){
   const q=surf.q;
   if(q.cls==='pier')return {mu:.97,roll:1.06,bump:.0018,soft:0,type:'wood',label:'خشب الرصيف',track:0};
   if(q.bridgeW>.05)return {mu:1.04,roll:1.0,bump:.0008,soft:0,type:'bridge',label:'جسر',track:0};
   if(q.cls==='street')return {mu:1.05,roll:1.02,bump:.0008,soft:0,type:'city',label:'شارع المدينة',track:0};
   return {mu:1.07,roll:1.0,bump:.0005,soft:0,type:'asphalt',label:'أسفلت',track:0};
  }
  if(surf.slab){
   if(surf.slabType==='pier')return {mu:.97,roll:1.06,bump:.0018,soft:0,type:'wood',label:'خشب الرصيف',track:0};
   return {mu:surf.slabType==='airport'?.99:.96,roll:1.12,bump:.0008,soft:0,type:'slab',label:surf.walk?'رصيف':'أرضية مرصوفة',track:0};
  }
  const nat=surf.natural||'dirt';
  if(nat==='water')return {mu:.22,roll:16.0,bump:.021,soft:18.0,type:'water',label:'ماء',dust:'water',track:0};
  if(nat==='sand')return {mu:.46,roll:8.8,bump:.017,soft:13.5,type:'sand',label:'رمل',dust:'sand',track:1};
  if(nat==='grass')return {mu:.62,roll:5.0,bump:.01,soft:4.0,type:'grass',label:'عشب',dust:'grass',track:1};
  return {mu:.58,roll:5.5,bump:.012,soft:4.6,type:'dirt',label:'تراب',dust:'dirt',track:1};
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
 function facadeGeo(w,h,d,family){
  const g=new THREE.BoxGeometry(w,h,d);
  const pos=g.attributes.position,uv=g.attributes.uv;
  const tl=FACE_TILE[family]||FACE_TILE.office,tw=tl[0],th=tl[1];
  for(let i=0;i<uv.count;i++){
   const nx=Math.abs(g.attributes.normal.getX(i)),ny=Math.abs(g.attributes.normal.getY(i));
   if(ny>.5){uv.setXY(i,0.02,0.02);}
   else if(nx>.5){uv.setXY(i,(pos.getZ(i)+d/2)/tw,pos.getY(i)/th);}
   else{uv.setXY(i,(pos.getX(i)+w/2)/tw,pos.getY(i)/th);}
  }
  return g;
 }
 function addBuilding(x,y,z,w,d,h,family,tint,rot=0,collider=true,opts={}){
  const g=facadeGeo(w,h,d,family);
  g.translate(0,h/2,0);
  if(rot)g.rotateY(rot);
  g.translate(x,y,z);
  put(family,g,tint);
  // roof cap
  const rg=new THREE.BoxGeometry(w+.6,.55,d+.6);rg.translate(0,h+.27,0);
  if(rot)rg.rotateY(rot);rg.translate(x,y,z);
  put('roof',rg,opts.roofTint||0x8c877c);
  if(opts.crown){
   // glowing parapet band for signature towers
   const cg=new THREE.BoxGeometry(w+.8,.9,d+.8);cg.translate(0,h+.9,0);
   if(rot)cg.rotateY(rot);cg.translate(x,y,z);
   put('glow',cg,opts.crown);
  }
  if(h>20&&opts.units!==false){
   const rw=Math.max(2,w*(.18+rand()*.18)),rd=Math.max(2,d*(.18+rand()*.18)),rh=1.2+rand()*2.0;
   const ug=new THREE.BoxGeometry(rw,rh,rd);ug.translate((rand()-.5)*w*.22,h+.55+rh/2,(rand()-.5)*d*.22);
   if(rot)ug.rotateY(rot);ug.translate(x,y,z);
   put('roof',ug,0x6f6b63);
  }
  // ---------- rooftop detail: HVAC units, vents, skylights & the odd water tank ----------
  if(opts.units!==false&&h>=4.2){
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
  // ---------- architectural trim: plinth, belt courses, cornice, pilasters/fins, balconies, awnings & AC units ----------
  {
   const streetDetail=opts.units!==false&&h>=4.0;
   const shellTrim=h>=5.5&&(opts.units!==false||family==='glass'||family==='office');
   if(streetDetail||shellTrim){
    const c=new THREE.Color(tint);
    const dark=c.clone().multiplyScalar(.70).getHex();
    const midC=c.clone().multiplyScalar(.85).getHex();
    const lite=c.clone().lerp(new THREE.Color(0xffffff),.26).getHex();
    const loc=(bucket,geo,hex)=>{if(rot)geo.rotateY(rot);geo.translate(x,y,z);put(bucket,geo,hex);};
    const floorH=family==='glass'?4.2:family==='resid'?3.05:family==='office'?3.7:4.4;
    const floors=Math.max(1,Math.floor(h/floorH));
    if(streetDetail){
     // stone plinth around the ground floor
     const ph=Math.min(1.0,h*.2);
     loc('solid',new THREE.BoxGeometry(w+.16,ph,d+.16).translate(0,ph/2+.01,0),dark);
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
      loc('solid',new THREE.BoxGeometry(w+.22,.15,d+.22).translate(0,by,0),family==='glass'?lite:midC);
      bands++;
     }
     // corner pilasters frame the silhouette; glass towers use vertical mullion fins
     if(family==='glass'){
      const fin=lowSpec?.26:.2;
      for(const sx of [-1,1])for(const sz of [-1,1])loc('metal',new THREE.BoxGeometry(fin,h-.3,fin).translate(sx*(w/2),h/2+.1,sz*(d/2)),lite);
      if(!lowSpec&&h>16){
       for(const sx of [-1,1])for(const q of [-.26,.26])loc('metal',new THREE.BoxGeometry(.14,h-.5,.28).translate(sx*(w/2+.03),h/2+.1,q*d),lite);
       for(const sz of [-1,1])for(const q of [-.26,.26])loc('metal',new THREE.BoxGeometry(.28,h-.5,.14).translate(q*w,h/2+.1,sz*(d/2+.03)),lite);
      }
     }else if(family==='office'){
      const pw=lowSpec?.34:.4;
      for(const sx of [-1,1])for(const sz of [-1,1])loc('solid',new THREE.BoxGeometry(pw,h-.2,pw).translate(sx*(w/2),h/2,sz*(d/2)),midC);
      if(!lowSpec&&d>9&&h>9)for(const sx of [-1,1])loc('solid',new THREE.BoxGeometry(.26,h-.6,.42).translate(sx*(w/2+.02),h/2,0),lite);
     }else if(family==='resid'&&h<22){
      for(const sx of [-1,1])for(const sz of [-1,1])loc('solid',new THREE.BoxGeometry(.3,h-.2,.3).translate(sx*(w/2),h/2,sz*(d/2)),midC);
     }
    }
    if(streetDetail&&family==='resid'&&h>=6.2&&h<26&&rand()<(lowSpec?.2:.4)){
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
     if(rand()<aw){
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
  if(opts.spire){
   cyl('metal',.18,.36,opts.spire,6,x,y+h+opts.spire/2,z,opts.spireColor||0x9aa3aa);
  }
  if(collider){addBoxCollider(x,z,w/2,d/2,rot);reserve(x,z,w/2,d/2,rot);}
  return h;
 }
 function addSignPlane(x,y,z,w,h,tex,ry=0,rx=0,opts={}){
  const mat=new THREE.MeshStandardMaterial({map:tex,transparent:!!opts.transparent,alphaTest:opts.alphaTest||0,roughness:.62,metalness:.08,side:opts.double?THREE.DoubleSide:THREE.FrontSide});
  if(opts.glow)mat.emissive=new THREE.Color(0xffffff),mat.emissiveMap=tex,mat.emissiveIntensity=opts.glow;
  const m=new THREE.Mesh(new THREE.PlaneGeometry(w,h),mat);
  m.position.set(x,y,z);m.rotation.order='YXZ';m.rotation.y=ry;m.rotation.x=rx;
  m.castShadow=false;m.receiveShadow=false;staticRoot.add(m);return m;
 }
 function signBoardSmall(x,y,z,text,color=0x2f6f8f,w=6,h=1.4,ry=0){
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
  return addSignPlane(x,y,z,w,h,tex,ry,0,{double:true});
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
 function tree(x,z,size=1,kind=0,forceY){
  const gy=forceY!==undefined?forceY:GS(x,z);
  const r=seeded(Math.floor(Math.abs(x*37.7+z*91.3+13.1))*1000+5);
  const th=(1.7+r()*1.3)*size;
  cyl('wood',.11*size,.19*size,th,5,x,gy+th/2,z,0x6b533c);
  const cols=[0x4f7c3a,0x5d8a43,0x446f35,0x6b9147,0x7b8f45];
  const col=kind===1?0x7c8448:cols[Math.floor(r()*cols.length)];
  const cr=(1.6+r()*1.0)*size;
  sph('foliage',cr,6,4,x,gy+th+cr*.5,z,col,1,.86,1);
  if(r()>.4){
   const ox=(r()-.5)*cr*1.1,oz=(r()-.5)*cr*1.1;
   sph('foliage',cr*.64,5,3,x+ox,gy+th+cr*.78,z+oz,col,1,.9,1);
  }
 }
 function palm(x,z,h=6.2,lean=0.6,forceY){
  const gy=forceY!==undefined?forceY:GS(x,z);
  const r=seeded(Math.floor(Math.abs(x*53.3+z*77.1+7))*1000+3);
  const dir=r()*Math.PI*2,lx=Math.cos(dir),lz=Math.sin(dir);
  const segs=3;
  for(let i=0;i<segs;i++){
   const ax=x+lx*lean*i/segs,az=z+lz*lean*i/segs;
   const bx=x+lx*lean*(i+1)/segs,bz=z+lz*lean*(i+1)/segs;
   tubeBetween('wood',ax,gy+h*i/segs,az,bx,gy+h*(i+1)/segs,bz,.19-.03*i,0x8a6f4d,5);
  }
  const tx2=x+lx*lean,tz2=z+lz*lean,ty=gy+h;
  for(let k=0;k<7;k++){
   const a=k*Math.PI*2/7+r()*.4;
   const fl=2.3+r()*.8;
   const fg=new THREE.ConeGeometry(.52,fl,4,1,false);
   fg.scale(1,1,.24);
   fg.translate(0,fl/2,0);
   fg.rotateZ(-(Math.PI/2+.4+r()*.28));
   fg.rotateY(a);
   fg.translate(tx2,ty-.12,tz2);
   put('foliage',fg,k%2?0x4f7d3c:0x5c8b45);
  }
  sph('foliage',.36,5,4,tx2,ty,tz2,0x5a7d3e);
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
 const BUILDING_CAP=lowSpec?1050:2300;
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
  resid:[0xece3d3,0xdfcfb8,0xd2b99c,0xe8d8c4,0xcfb8a0,0xdcc4ae,0xeadcc8,0xc7b09a,0xf0e6d6,0xbfa58c],
  office:[0xdcd5c7,0xc9c2b4,0xc0b7a7,0xe3dccd,0xaba59c,0xc9b096,0xb9a999,0xd6c9b4],
  glass:[0xbfd4e2,0xcfe0ea,0xa9c4d4,0xd8e4ea,0xc4c0b0,0xb6c9d2],
  indus:[0xcfcbc0,0xbfbcb2,0xd8d4c8,0xb4b0a4,0xa9a59a],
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
  dt:{depth:[9,12],front:[10,14.5],skip:.2},
  hollywood:{depth:[9,12.5],front:[9,14],skip:.22},
  beverly:{depth:[8,11],front:[9,13],skip:.25},
  sm:{depth:[7.5,10.5],front:[8,12],skip:.27},
  longbeach:{depth:[8,12],front:[9,14],skip:.25},
  southla:{depth:[7,10],front:[8,12],skip:.3},
  suburb:{depth:[7,10],front:[8,12],skip:.3},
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
 function addFrontage(road,factor=1,isMajor=false){
  const def=road.def,S=road.S,hw=road.hw,total=S[S.length-1].s;
  const sw=def.cls==='street'?1.5:def.cls==='highway'?1.8:2.0;
  for(const side of [-1,1]){
   let s=5+rand()*6;
   while(s<total-6&&buildingCount<BUILDING_CAP){
    const smp0=sampleRoadAt(road,Math.min(s,total));
    const kind=districtKind(smp0.x,smp0.z),st=STYLES[kind];
    const frontW=st.front[0]+rand()*(st.front[1]-st.front[0]);
    const mid=s+frontW/2;
    s+=frontW+0.8+rand()*1.5;
    if(mid>total-4)break;
    if(factor<1&&rand()>factor)continue;
    if(rand()<st.skip)continue;
    const smp=sampleRoadAt(road,mid);
    const baseDepth=st.depth[0]+rand()*(st.depth[1]-st.depth[0]);
    const setback=.55+rand()*1.2;
    const nx=-smp.tz*side,nz=smp.tx*side;
    const rot=Math.atan2(smp.tx,smp.tz);
    // Fit the lot to the block: narrow grid blocks get shallower row-house / shop footprints
    // instead of being rejected, which keeps every neighbourhood street built up.
    let depth=baseDepth,x=0,z=0,placed=false;
    for(let shrink=0;shrink<4;shrink++){
     depth=baseDepth*(shrink===0?1:shrink===1?.8:shrink===2?.62:.48);
     if(depth<4.8)break;
     const off=hw+sw+setback+depth/2;
     x=smp.x+nx*off;z=smp.z+nz*off;
     if(footprintSiteOk(x,z,depth/2,frontW/2,rot,{margin:.55,pad:.5,maxHill:isMajor?46:30,maxSlope:isMajor?5.2:3.6})){placed=true;break;}
    }
    if(!placed)continue;
    let family='resid',h,tint,roofTint=0x8a8174;
    const r=rand();
    if(kind==='dt'){
     if(r<.62){family='office';h=11+rand()*10;}
     else if(r<.86){family='glass';h=19+rand()*11;}
     else{family='resid';h=10+rand()*6;}
    } else if(kind==='hollywood'){
     if(r<.62){family='office';h=9+rand()*10;}
     else if(r<.86){family='resid';h=8+rand()*6;}
     else{family='glass';h=18+rand()*10;}
    } else if(kind==='beverly'){
     if(r<.6){family='office';h=8+rand()*7;}
     else{family='resid';h=7.5+rand()*6;}
     if(rand()<.07)h+=11;
    } else if(kind==='sm'){
     if(r<.68){family='resid';h=6.5+rand()*5.5;}
     else{family='office';h=9+rand()*7;}
    } else if(kind==='longbeach'){
     if(r<.5){family='resid';h=8+rand()*7;}
     else if(r<.88){family='office';h=9+rand()*10;}
     else{family='glass';h=19+rand()*10;}
    } else if(kind==='southla'){
     if(r<.2&&z>300&&x>40){family='indus';h=7+rand()*6;}
     else{family='resid';h=5.6+rand()*3.6;if(rand()<.12)h+=3;}
    } else {
     if(r<.09&&z>-430&&z<430){family='office';h=8+rand()*8;}
     else{family='resid';h=5.4+rand()*3.8;if(rand()<.1)h+=3;}
    }
    tint=pickTint(TINTS[family]);
    const y=siteBase(x,z,depth/2,frontW/2,rot);
    addBuilding(x,y,z,depth,h,frontW,family,tint,rot,true,{roofTint});
    buildingCount++;
   }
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
     if(Math.abs(px)>660||Math.abs(pz)>620)continue;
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
     if(Math.abs(px)>660||Math.abs(pz)>620)continue;
     lampSpots.push({x:px,y:smp.y+(cls==='freeway'?.02:.16),z:pz,nx:smp.nx*side,nz:smp.nz*side,cls});
    }
   }
  }
  for(const l of pickCap(lampSpots,lowSpec?150:400)){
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

 const atmosphere={zenith:0x2164c0,mid:0x6ea7e0,horizon:0xe2ebf1,ground:0xb4c4cf,sunCol:0xfff2d2,fog:0xcfdfe9,fogDensity:.00044,exposure:1.05,water:0x1b6482,distortion:2.5};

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

 function update(dt,time){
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
  root,colliders,start,groundHeight,roadQuery,surfaceInfo,surfaceGrip,riverInfo,beachAmount,
  zoneAt,audioZones,outOfBounds,isBlocked,minimap,atmosphere,update,
  stats:{buildings:buildingCount,roads:ROADS.length,autoRoads:AUTO_DEFS.length}
 };
}
