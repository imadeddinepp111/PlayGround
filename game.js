import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { Water } from 'three/addons/objects/Water.js';

const canvas=document.querySelector('#world');
const renderer=new THREE.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance'});
renderer.setPixelRatio(Math.min(devicePixelRatio,1.7));
renderer.setSize(innerWidth,innerHeight);
renderer.shadowMap.enabled=true;
renderer.shadowMap.type=THREE.PCFSoftShadowMap;
renderer.outputColorSpace=THREE.SRGBColorSpace;
renderer.toneMapping=THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure=.84;

const scene=new THREE.Scene();
scene.background=new THREE.Color(0xc3d0d0);
scene.fog=new THREE.FogExp2(0xbfcac8,.00175);
const camera=new THREE.PerspectiveCamera(56,innerWidth/innerHeight,.1,1400);
const clock=new THREE.Clock();
const clamp=THREE.MathUtils.clamp;

const hemi=new THREE.HemisphereLight(0xbbe3f0,0x5b5040,1.7);scene.add(hemi);
const ambient=new THREE.AmbientLight(0xffffff,.16);scene.add(ambient);
const sunLight=new THREE.DirectionalLight(0xfff1d6,5.4);sunLight.castShadow=true;
sunLight.shadow.mapSize.set(2048,2048);sunLight.shadow.camera.left=-140;sunLight.shadow.camera.right=140;sunLight.shadow.camera.top=140;sunLight.shadow.camera.bottom=-140;sunLight.shadow.camera.near=10;sunLight.shadow.camera.far=900;sunLight.shadow.bias=-.0002;sunLight.shadow.normalBias=.03;sunLight.shadow.radius=3;scene.add(sunLight);scene.add(sunLight.target);
const fillLight=new THREE.DirectionalLight(0xcfe6f3,1.05);fillLight.position.set(140,120,-100);fillLight.castShadow=false;scene.add(fillLight);

const sky=new Sky();sky.scale.setScalar(10000);scene.add(sky);
sky.material.uniforms.turbidity.value=2.2;
sky.material.uniforms.rayleigh.value=2.6;
sky.material.uniforms.mieCoefficient.value=.0032;
sky.material.uniforms.mieDirectionalG.value=.84;
const sunDirection=new THREE.Vector3(-.5,.7,-.65).normalize();sky.material.uniforms.sunPosition.value.copy(sunDirection);
const sunOffset=sunDirection.clone().multiplyScalar(430);sunLight.position.copy(sunOffset);
const sunDisc=new THREE.Mesh(new THREE.SphereGeometry(10,32,20),new THREE.MeshBasicMaterial({color:0xfff1d6}));sunDisc.position.copy(sunDirection).multiplyScalar(470);scene.add(sunDisc);

const islandRx=310,islandRz=265,seaLevel=-1.15;
function terrainHeight(x,z){
 const nx=x/islandRx,nz=z/islandRz,r=Math.sqrt(nx*nx+nz*nz);
 const edge=clamp((1-r)/.12,0,1);const smooth=edge*edge*(3-2*edge);
 const hills=5.5*Math.exp(-((x+72)**2/17500+(z+26)**2/23000))+3.1*Math.exp(-((x-118)**2/16000+(z-82)**2/24000))+2.4*Math.exp(-((x+155)**2/12500+(z-82)**2/19000));
 const rolling=1.15*Math.sin(x*.021+z*.008)*Math.cos(z*.017-x*.006)+.65*Math.sin(x*.043+z*.026);
 return -6.2+smooth*(seaLevel+6.2+.4+hills+rolling);
}
function seeded(seed){return()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};}
const rand=seeded(70319);
function snoise(x,z){return Math.sin(x*127.1+z*311.7+78.233)*43758.5453%1;}
function fbm(x,z,oct){let v=0,a=.55,f=1;for(let i=0;i<oct;i++){v+=a*snoise(x*f,z*f);a*=.52;f*=2.15;}return v;}
function groundHeight(x,z){return terrainHeight(x,z)+fbm(x*.11,z*.11,4)*.16;}
const terrainGeo=new THREE.PlaneGeometry(islandRx*2.15,islandRz*2.15,180,160);terrainGeo.rotateX(-Math.PI/2);
const pos=terrainGeo.attributes.position;const col=new Float32Array(pos.count*3);
for(let i=0;i<pos.count;i++){const x=pos.getX(i),z=pos.getZ(i);const base=terrainHeight(x,z);const detail=fbm(x*.11,z*.11,4)*.16;pos.setY(i,base+detail);const c=new THREE.Color();const t=clamp((base-seaLevel)/7,0,1);if(t<.36)c.setHex(0xe8d8b0).lerp(new THREE.Color(0x9aa080),t/.36);else if(t<.72)c.setHex(0x8aa06a).lerp(new THREE.Color(0x6b7050),(t-.36)/.36);else c.setHex(0x8e8872).lerp(new THREE.Color(0x726e5f),(t-.72)/.28);col[i*3]=c.r;col[i*3+1]=c.g;col[i*3+2]=c.b;}
terrainGeo.setAttribute('color',new THREE.Float32BufferAttribute(col,3));
terrainGeo.computeVertexNormals();
const terrainMat=new THREE.MeshStandardMaterial({color:0xffffff,roughness:.92,metalness:0,vertexColors:true});
const terrain=new THREE.Mesh(terrainGeo,terrainMat);terrain.receiveShadow=true;terrain.name='island terrain';scene.add(terrain);

const roadPts=[new THREE.Vector3(15,0,174),new THREE.Vector3(50,0,139),new THREE.Vector3(87,0,83),new THREE.Vector3(119,0,16),new THREE.Vector3(113,0,-53),new THREE.Vector3(76,0,-122),new THREE.Vector3(17,0,-179),new THREE.Vector3(-55,0,-197),new THREE.Vector3(-127,0,-163),new THREE.Vector3(-177,0,-98),new THREE.Vector3(-190,0,-20),new THREE.Vector3(-165,0,63),new THREE.Vector3(-112,0,133),new THREE.Vector3(-42,0,183),new THREE.Vector3(15,0,174)];
const route=new THREE.CatmullRomCurve3(roadPts,true,'catmullrom',.24);
const routeSamples=260,roadWidth=9,roadVertices=[],roadUvs=[],roadIndices=[];
const roadPtsMap=[];
for(let i=0;i<=routeSamples;i++){
 const t=i/routeSamples,p=route.getPointAt(t),tan=route.getTangentAt(t),side=new THREE.Vector3(-tan.z,0,tan.x).normalize();
 p.y=terrainHeight(p.x,p.z)+.19;roadPtsMap.push(p.clone());
 for(const s of [-1,1]){const x=p.x+side.x*roadWidth*.5*s,z=p.z+side.z*roadWidth*.5*s;roadVertices.push(x,terrainHeight(x,z)+.22,z);roadUvs.push(s===-1?0:1,t*34);}
 if(i<routeSamples){const n=i*2;roadIndices.push(n,n+2,n+1,n+1,n+2,n+3);}
}
const roadGeo=new THREE.BufferGeometry();roadGeo.setAttribute('position',new THREE.Float32BufferAttribute(roadVertices,3));roadGeo.setAttribute('uv',new THREE.Float32BufferAttribute(roadUvs,2));roadGeo.setIndex(roadIndices);roadGeo.computeVertexNormals();
const road=new THREE.Mesh(roadGeo,new THREE.MeshStandardMaterial({color:0x454744,roughness:.88,metalness:.02,side:THREE.DoubleSide}));road.receiveShadow=true;road.castShadow=false;scene.add(road);

function makeRoadEdge(sideSign){const pts=[];for(let i=0;i<=routeSamples;i++){const p=route.getPointAt(i/routeSamples),t=route.getTangentAt(i/routeSamples),s=new THREE.Vector3(-t.z,0,t.x).normalize();const x=p.x+s.x*(roadWidth*.5-.22)*sideSign,z=p.z+s.z*(roadWidth*.5-.22)*sideSign;pts.push(new THREE.Vector3(x,terrainHeight(x,z)+.255,z));}const mesh=new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts),routeSamples,.075,5,false),new THREE.MeshStandardMaterial({color:0xb9b6a7,roughness:.68}));scene.add(mesh);}
makeRoadEdge(-1);makeRoadEdge(1);

const water=new Water(new THREE.PlaneGeometry(2600,2600),{textureWidth:512,textureHeight:512,waterNormals:new THREE.TextureLoader().load('https://threejs.org/examples/textures/waternormals.jpg',t=>{t.wrapS=t.wrapT=THREE.RepeatWrapping;}),sunDirection:sunDirection.clone(),sunColor:0xffe6c1,waterColor:0x456b72,distortionScale:3.25,fog:true});
water.rotation.x=-Math.PI/2;water.position.y=seaLevel-.05;scene.add(water);

const trunkGeo=new THREE.CylinderGeometry(.17,.29,3.4,7);trunkGeo.translate(0,1.7,0);
const crownGeo=new THREE.IcosahedronGeometry(1.55,1);crownGeo.translate(0,4.0,0);
const trunkMat=new THREE.MeshStandardMaterial({color:0x574a39,roughness:1});
const crownMat=new THREE.MeshStandardMaterial({color:0x59634b,roughness:.95});
const trunks=new THREE.InstancedMesh(trunkGeo,trunkMat,230),crowns=new THREE.InstancedMesh(crownGeo,crownMat,230);trunks.castShadow=true;crowns.castShadow=true;trunks.receiveShadow=true;
const colliders=[];
const dummy=new THREE.Object3D();let treeCount=0;
while(treeCount<230){const x=(rand()-.5)*islandRx*1.78,z=(rand()-.5)*islandRz*1.78;if((x/islandRx)**2+(z/islandRz)**2>.76)continue;let roadDist=999;for(let q=0;q<=45;q++){const p=route.getPointAt(q/45);roadDist=Math.min(roadDist,Math.hypot(x-p.x,z-p.z));}if(roadDist<13)continue;const y=terrainHeight(x,z);if(y<seaLevel+.35)continue;const scale=.65+rand()*.75;dummy.position.set(x,y,z);dummy.rotation.y=rand()*Math.PI*2;dummy.scale.setScalar(scale);dummy.updateMatrix();trunks.setMatrixAt(treeCount,dummy.matrix);crowns.setMatrixAt(treeCount,dummy.matrix);colliders.push({type:'circle',x,z,r:.5*scale});treeCount++;}
trunks.count=crowns.count=treeCount;scene.add(trunks,crowns);
const rockGeo=new THREE.DodecahedronGeometry(1,0),rockMat=new THREE.MeshStandardMaterial({color:0x77796c,roughness:1});
const rocks=new THREE.InstancedMesh(rockGeo,rockMat,125);rocks.castShadow=true;rocks.receiveShadow=true;let rockCount=0;
for(let i=0;i<125;i++){const a=rand()*Math.PI*2,r=.77+rand()*.2,x=Math.cos(a)*islandRx*r,z=Math.sin(a)*islandRz*r;if(Math.hypot(x,z)<25)continue;const y=terrainHeight(x,z);if(y<seaLevel+.3)continue;const sx=.7+rand()*2,sy=.4+rand()*1.2,sz=.7+rand()*1.6;dummy.position.set(x,y+.25,z);dummy.rotation.set(rand(),rand()*Math.PI,rand());dummy.scale.set(sx,sy,sz);dummy.updateMatrix();rocks.setMatrixAt(rockCount++,dummy.matrix);colliders.push({type:'circle',x,z,r:Math.max(sx,sz)*.62});}rocks.count=rockCount;scene.add(rocks);

// A quiet coastal village: varied low-rise buildings, tiled roofs and broad glass windows.
const buildingColors=[0xd4c8ad,0xc8b79c,0xe0d9c7,0xbba88f,0xd1c2a8];
const wallMats=buildingColors.map(color=>new THREE.MeshStandardMaterial({color,roughness:.88}));
const roofMats=[0x86594a,0x9b6a51,0x756d5e].map(color=>new THREE.MeshStandardMaterial({color,roughness:.92}));
const windowMat=new THREE.MeshStandardMaterial({color:0x3c5960,roughness:.28,metalness:.18,emissive:0x152328,emissiveIntensity:.12});
const trimMat=new THREE.MeshStandardMaterial({color:0xeee4d0,roughness:.85});
const frameMat=new THREE.MeshStandardMaterial({color:0xf5eee2,roughness:.7});
const shutterMat=new THREE.MeshStandardMaterial({color:0x4d6b70,roughness:.65});
const awningMats=[0x9b4a3c,0x3f6a70,0xc49a5b,0x5d7b58].map(color=>new THREE.MeshStandardMaterial({color,roughness:.8}));
const lampMat=new THREE.MeshStandardMaterial({color:0xfff0c8,emissive:0xffe2a0,emissiveIntensity:1.4,roughness:.4});
const metalMat=new THREE.MeshStandardMaterial({color:0x8d8f8a,metalness:.8,roughness:.3});
const gWinF=new THREE.BoxGeometry(1.3,1.3,.07),gWinB=new THREE.BoxGeometry(1.04,1.04,.09),gWinBs=new THREE.BoxGeometry(.09,1.04,1.04),gShutter=new THREE.BoxGeometry(.13,1.12,.06);
let buildingCount=0,attempts=0;
while(buildingCount<30 && attempts<1200){
 attempts++;const x=(rand()-.5)*islandRx*1.35,z=(rand()-.5)*islandRz*1.35;
 if((x/islandRx)**2+(z/islandRz)**2>.57)continue;
 let roadDist=999;for(let q=0;q<=36;q++){const p=route.getPointAt(q/36);roadDist=Math.min(roadDist,Math.hypot(x-p.x,z-p.z));}
 if(roadDist<18)continue;const y=terrainHeight(x,z);if(y<seaLevel+1.1)continue;
 const w=5+rand()*5,d=5+rand()*6,floors=1+Math.floor(rand()*3),h=floors*(2.5+rand()*.28),g=new THREE.Group();
 const ry=rand()*Math.PI*2;g.position.set(x,y,z);g.rotation.y=ry;
 const wallMat=wallMats[Math.floor(rand()*wallMats.length)];
 const wall=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),wallMat);wall.position.y=h/2+.18;wall.castShadow=true;wall.receiveShadow=true;g.add(wall);
 const roof=new THREE.Mesh(new THREE.BoxGeometry(w+.5,.28,d+.5),roofMats[Math.floor(rand()*roofMats.length)]);roof.position.y=h+.34;roof.castShadow=true;roof.receiveShadow=true;g.add(roof);
 const foundation=new THREE.Mesh(new THREE.BoxGeometry(w+.35,.35,d+.35),trimMat);foundation.position.y=.2;foundation.receiveShadow=true;g.add(foundation);
 // Roof parapet and chimney for a richer skyline and crisp shadow lines.
 const pH=.42,pT=.22,pY=h+.28+pH/2;
 for(const s of [-1,1]){
  const p1=new THREE.Mesh(new THREE.BoxGeometry(w+.5,pH,pT),trimMat);p1.position.set(0,pY,s*(d/2+.15));p1.castShadow=true;p1.receiveShadow=true;g.add(p1);
  const p2=new THREE.Mesh(new THREE.BoxGeometry(pT,pH,d+.5),trimMat);p2.position.set(s*(w/2+.15),pY,0);p2.castShadow=true;p2.receiveShadow=true;g.add(p2);
 }
 if(rand()<.65){const chH=1.1+rand()*.9;const ch=new THREE.Mesh(new THREE.BoxGeometry(.7+rand()*.3,chH,.7+rand()*.3),wallMat);ch.position.set((rand()-.5)*w*.5,h+.34+chH/2,(rand()-.5)*d*.5);ch.castShadow=true;g.add(ch);}
 // Windows: front with frames/shutters, back and sides with broad glass.
 const hasShutters=rand()<.7;
 for(let floor=0;floor<floors;floor++){
  const yw=1.15+floor*2.5;
  for(const side of [-1,1]){
   const wx=side*w*.24;
   const fr=new THREE.Mesh(gWinF,frameMat);fr.position.set(wx,yw,d/2+.03);fr.castShadow=true;g.add(fr);
   const wn=new THREE.Mesh(gWinB,windowMat);wn.position.set(wx,yw,d/2+.075);g.add(wn);
   if(hasShutters)for(const sx of [-1,1]){const sh=new THREE.Mesh(gShutter,shutterMat);sh.position.set(wx+sx*.7,yw,d/2+.05);sh.castShadow=true;g.add(sh);}
   const bw=new THREE.Mesh(gWinB,windowMat);bw.position.set(wx,yw,-(d/2+.05));g.add(bw);
   const sw=new THREE.Mesh(gWinBs,windowMat);sw.position.set(w/2+.055,yw,side*d*.24);g.add(sw);
   const sw2=new THREE.Mesh(gWinBs,windowMat);sw2.position.set(-(w/2+.055),yw,side*d*.24);g.add(sw2);
  }
 }
 // Door, frame, awning and a warm lantern.
 const dFrame=new THREE.Mesh(new THREE.BoxGeometry(1.06,2.0,.08),frameMat);dFrame.position.set(0,1.22,d/2+.03);dFrame.castShadow=true;g.add(dFrame);
 const door=new THREE.Mesh(new THREE.BoxGeometry(.82,1.75,.11),trimMat);door.position.set(0,1.08,d/2+.075);door.castShadow=true;g.add(door);
 const knob=new THREE.Mesh(new THREE.SphereGeometry(.055,8,6),metalMat);knob.position.set(.3,1.15,d/2+.14);g.add(knob);
 const aw=new THREE.Mesh(new THREE.BoxGeometry(1.7,.09,1.0),awningMats[Math.floor(rand()*awningMats.length)]);aw.position.set(0,2.3,d/2+.5);aw.rotation.x=.24;aw.castShadow=true;g.add(aw);
 const lamp=new THREE.Mesh(new THREE.BoxGeometry(.16,.22,.1),lampMat);lamp.position.set(.85,2.05,d/2+.08);g.add(lamp);
 // Upper-floor balcony with railing.
 if(floors>=2){
  const bw=w*.52,bd=1.15,by=2.6;
  const slab=new THREE.Mesh(new THREE.BoxGeometry(bw,.14,bd),trimMat);slab.position.set(0,by,d/2+bd/2);slab.castShadow=true;slab.receiveShadow=true;g.add(slab);
  const railTop=new THREE.Mesh(new THREE.BoxGeometry(bw,.07,.07),trimMat);railTop.position.set(0,by+.95,d/2+bd);railTop.castShadow=true;g.add(railTop);
  for(const bx of [-bw/2,-bw/6,bw/6,bw/2]){const bar=new THREE.Mesh(new THREE.BoxGeometry(.05,.88,.05),trimMat);bar.position.set(bx,by+.5,d/2+bd);bar.castShadow=true;g.add(bar);}
  for(const bx of [-bw/2,bw/2]){const sideRail=new THREE.Mesh(new THREE.BoxGeometry(.06,.07,bd),trimMat);sideRail.position.set(bx,by+.95,d/2+bd/2);sideRail.castShadow=true;g.add(sideRail);}
 }
 scene.add(g);
 colliders.push({type:'box',x,z,hw:w/2+.25,hd:d/2+.25,rot:ry});
 buildingCount++;
}

const car=new THREE.Group();scene.add(car);
const chassis=new THREE.Group();car.add(chassis);
const paintOptions=[{name:'رمادي لؤلؤي',hex:0xc5c9c5},{name:'أزرق ليلي',hex:0x23475a},{name:'أحمر عميق',hex:0x8f302b},{name:'عاجي',hex:0xd5cbb5}];let paintIndex=0;
const paintMat=new THREE.MeshPhysicalMaterial({color:paintOptions[paintIndex].hex,metalness:.72,roughness:.25,clearcoat:1,clearcoatRoughness:.16});
const darkMat=new THREE.MeshStandardMaterial({color:0x111719,metalness:.48,roughness:.36});const glassMat=new THREE.MeshPhysicalMaterial({color:0x26383e,metalness:.28,roughness:.12,transparent:true,opacity:.88,clearcoat:1});
const chromeMat=new THREE.MeshStandardMaterial({color:0xb3b7b2,metalness:.86,roughness:.22});
const headMat=new THREE.MeshStandardMaterial({color:0xdbe9de,emissive:0xc6eadb,emissiveIntensity:.8,roughness:.18});const tailMat=new THREE.MeshStandardMaterial({color:0xa42f27,emissive:0x72140f,emissiveIntensity:.45});

// بيئة انعكاسية مستمدة من السماء للأسطح العاكسة (الطلاء، الكروم، الزجاج)
const pmrem=new THREE.PMREMGenerator(renderer);
const envMap=pmrem.fromScene(scene).texture;
scene.environment=envMap;scene.environmentIntensity=1.35;
paintMat.envMap=envMap;paintMat.envMapIntensity=1.25;
chromeMat.envMap=envMap;chromeMat.envMapIntensity=1.6;
glassMat.envMap=envMap;glassMat.envMapIntensity=1.1;
windowMat.envMap=envMap;windowMat.envMapIntensity=1.05;

function box(parent,w,h,d,material,x,y,z){const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh);return mesh;}
box(chassis,1.92,.53,4.2,paintMat,0,.63,0);box(chassis,1.78,.44,1.38,paintMat,0,.94,-1.18);box(chassis,1.78,.39,1.05,paintMat,0,.93,1.48);
const cabin=new THREE.Mesh(new THREE.BoxGeometry(1.48,.69,1.8),glassMat);cabin.position.set(0,1.26,.02);cabin.castShadow=true;chassis.add(cabin);
box(chassis,1.34,.12,.92,paintMat,0,1.64,.03);
for(const side of [-1,1]){const pillar=new THREE.Mesh(new THREE.BoxGeometry(.08,.64,.1),paintMat);pillar.position.set(side*.7,1.31,.02);pillar.rotation.x=-.08;chassis.add(pillar);box(chassis,.25,.16,.33,paintMat,side*.98,1.18,-.56);}
box(chassis,1.9,.21,.15,darkMat,0,.56,-2.08);box(chassis,1.9,.21,.15,darkMat,0,.56,2.08);box(chassis,.62,.09,.05,chromeMat,0,.65,-2.17);box(chassis,.54,.08,.05,chromeMat,0,.65,2.17);
box(chassis,.92,.28,.035,darkMat,0,.79,-2.17);box(chassis,1.72,.09,.16,darkMat,0,.48,-2.1);
for(const side of [-1,1]){const mirror=new THREE.Mesh(new THREE.SphereGeometry(.15,10,8),paintMat);mirror.scale.set(1,.62,.85);mirror.position.set(side*1.04,1.28,-.48);mirror.castShadow=true;chassis.add(mirror);}
for(const z of [-.65,.62])for(const side of [-1,1])box(chassis,.018,.018,.72,chromeMat,side*.965,.7,z);
for(const side of [-1,1]){box(chassis,.42,.14,.08,headMat,side*.62,.92,-2.14);box(chassis,.48,.13,.08,tailMat,side*.62,.92,2.14);box(chassis,.12,.26,3.05,darkMat,side*.94,.63,0);}
box(chassis,1.7,.1,.25,darkMat,0,1.22,1.81);
const wheelGroups=[];
for(const x of [-.99,.99])for(const z of [-1.36,1.35]){const pivot=new THREE.Group();pivot.position.set(x,.46,z);chassis.add(pivot);const tire=new THREE.Mesh(new THREE.CylinderGeometry(.43,.43,.28,24),new THREE.MeshStandardMaterial({color:0x141617,roughness:.83}));tire.rotation.z=Math.PI/2;tire.castShadow=true;pivot.add(tire);const rim=new THREE.Mesh(new THREE.CylinderGeometry(.27,.27,.292,16),chromeMat);rim.rotation.z=Math.PI/2;pivot.add(rim);const hub=new THREE.Mesh(new THREE.CylinderGeometry(.095,.095,.305,12),darkMat);hub.rotation.z=Math.PI/2;pivot.add(hub);wheelGroups.push({pivot,front:z<0});}
car.position.set(15,groundHeight(15,174)+.14,174);
let yaw=0,velocity=new THREE.Vector3(),drift=false,shake=0,impactCooldown=0;

// ===== VFX: tyre smoke, off-road dust & impact sparks =====
function makeSoftTexture(){const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d');const gr=g.createRadialGradient(32,32,0,32,32,32);gr.addColorStop(0,'rgba(255,255,255,1)');gr.addColorStop(.4,'rgba(255,255,255,.55)');gr.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=gr;g.fillRect(0,0,64,64);return new THREE.CanvasTexture(c);}
const softTex=makeSoftTexture();
const PARTICLE_MAX=600;
const pPos=new Float32Array(PARTICLE_MAX*3),pCol=new Float32Array(PARTICLE_MAX*3),pSize=new Float32Array(PARTICLE_MAX),pAlpha=new Float32Array(PARTICLE_MAX);
const pVel=new Float32Array(PARTICLE_MAX*3),pLife=new Float32Array(PARTICLE_MAX),pMaxLife=new Float32Array(PARTICLE_MAX),pBaseSize=new Float32Array(PARTICLE_MAX),pGrow=new Float32Array(PARTICLE_MAX),pGrav=new Float32Array(PARTICLE_MAX),pDrag=new Float32Array(PARTICLE_MAX);
const pGeo=new THREE.BufferGeometry();
pGeo.setAttribute('position',new THREE.BufferAttribute(pPos,3));
pGeo.setAttribute('pcolor',new THREE.BufferAttribute(pCol,3));
pGeo.setAttribute('psize',new THREE.BufferAttribute(pSize,1));
pGeo.setAttribute('palpha',new THREE.BufferAttribute(pAlpha,1));
const pMat=new THREE.ShaderMaterial({
 uniforms:{map:{value:softTex}},
 vertexShader:`attribute vec3 pcolor;attribute float psize;attribute float palpha;varying vec3 vColor;varying float vAlpha;void main(){vColor=pcolor;vAlpha=palpha;vec4 mv=modelViewMatrix*vec4(position,1.0);gl_PointSize=psize*(420.0/max(1.0,-mv.z));gl_Position=projectionMatrix*mv;}`,
 fragmentShader:`uniform sampler2D map;varying vec3 vColor;varying float vAlpha;void main(){if(vAlpha<=0.001)discard;vec4 t=texture2D(map,gl_PointCoord);if(t.a<=0.001)discard;gl_FragColor=vec4(vColor,t.a*vAlpha);}`,
 transparent:true,depthWrite:false
});
const particles=new THREE.Points(pGeo,pMat);particles.frustumCulled=false;scene.add(particles);
let pCursor=0;
function spawnParticle(x,y,z,vx,vy,vz,r,g,b,size,life,grav,drag,grow){
 const i=pCursor;pCursor=(pCursor+1)%PARTICLE_MAX;
 pPos[i*3]=x;pPos[i*3+1]=y;pPos[i*3+2]=z;
 pVel[i*3]=vx;pVel[i*3+1]=vy;pVel[i*3+2]=vz;
 pCol[i*3]=r;pCol[i*3+1]=g;pCol[i*3+2]=b;
 pBaseSize[i]=size;pSize[i]=size;pAlpha[i]=1;pLife[i]=life;pMaxLife[i]=life;pGrow[i]=grow;pGrav[i]=grav;pDrag[i]=drag;
}
function emitSmoke(x,y,z){const t=.82+Math.random()*.18;for(let k=0;k<2;k++)spawnParticle(x+(Math.random()-.5)*.5,y,z+(Math.random()-.5)*.5,(Math.random()-.5)*1.6,.8+Math.random()*1.4,(Math.random()-.5)*1.6,.78*t,.79*t,.78*t,1.0+Math.random()*.8,.5+Math.random()*.45,-.2,.8,2.6);}
function emitDust(x,y,z,vx,vy,vz){const t=.82+Math.random()*.18;spawnParticle(x+((vx===undefined)?(Math.random()-.5)*1.2:0),y,z+((vz===undefined)?(Math.random()-.5)*1.2:0),vx||(Math.random()-.5)*2,vy||1+Math.random()*1.2,vz||(Math.random()-.5)*2,.84*t,.76*t,.62*t,1.3+Math.random()*1.1,.5+Math.random()*.35,-.08,.9,2.3);}
function emitSpark(x,y,z,vx,vy,vz){spawnParticle(x,y,z,vx,vy,vz,1,.56+Math.random()*.2,.2,.3+Math.random()*.28,.3+Math.random()*.35,9.5,1.4,0);}
function updateParticles(dt){
 let dirty=false;
 for(let i=0;i<PARTICLE_MAX;i++){
  if(pLife[i]<=0)continue;dirty=true;
  pLife[i]-=dt;
  if(pLife[i]<=0){pAlpha[i]=0;pSize[i]=0;continue;}
  const k=i*3,dg=Math.exp(-pDrag[i]*dt);
  pVel[k]*=dg;pVel[k+1]=pVel[k+1]*dg-pGrav[i]*dt;pVel[k+2]*=dg;
  pPos[k]+=pVel[k]*dt;pPos[k+1]+=pVel[k+1]*dt;pPos[k+2]+=pVel[k+2]*dt;
  const lr=pLife[i]/pMaxLife[i];
  pSize[i]=pBaseSize[i]*(1+pGrow[i]*(1-lr));
  pAlpha[i]=clamp(lr*1.8,0,1);
 }
 if(dirty){pGeo.attributes.position.needsUpdate=true;pGeo.attributes.pcolor.needsUpdate=true;pGeo.attributes.psize.needsUpdate=true;pGeo.attributes.palpha.needsUpdate=true;}
}

// ===== Collision physics: oriented boxes (buildings) and circles (trees/rocks) =====
const rCar=1.1;
const YAXIS=new THREE.Vector3(0,1,0);
function carLocal(lx,ly,lz){return new THREE.Vector3(lx,ly,lz).applyAxisAngle(YAXIS,-yaw).add(car.position);}
function nearestRoadDist(x,z){let m=1e9;for(let i=0;i<roadPtsMap.length;i++){const p=roadPtsMap[i],dx=p.x-x,dz=p.z-z,d=dx*dx+dz*dz;if(d<m)m=d;}return Math.sqrt(m);}
function triggerImpact(hit){
 shake=Math.min(1,Math.max(shake,hit.speed/20));
 if(impactCooldown>0)return;impactCooldown=.45;
 const ix=car.position.x-hit.nx*rCar,iy=car.position.y+.6,iz=car.position.z-hit.nz*rCar;
 for(let k=0;k<10;k++){const a=Math.random()*Math.PI*2,sp=3+Math.random()*6;emitSpark(ix,iy,iz,Math.cos(a)*sp*.7+hit.nx*3,1.5+Math.random()*4,Math.sin(a)*sp*.7+hit.nz*3);}
 for(let k=0;k<5;k++)emitDust(ix+(-.5+Math.random())*1.2,iy,iz+(-.5+Math.random())*1.2);
 if(hit.speed>8)showToast('ارتطام! خفّف السرعة.');
}
function collide(){
 let hit=null;
 for(let i=0;i<colliders.length;i++){
  const c=colliders[i];
  if(c.type==='box'){
   const dx=car.position.x-c.x,dz=car.position.z-c.z;
   const cs=Math.cos(c.rot),sn=Math.sin(c.rot);
   const lx=dx*cs-dz*sn,lz=dx*sn+dz*cs;
   const ex=c.hw+rCar,ez=c.hd+rCar;
   if(Math.abs(lx)<ex&&Math.abs(lz)<ez){
    const px=ex-Math.abs(lx),pz=ez-Math.abs(lz);
    let nlx=0,nlz=0,pen;
    if(px<pz){nlx=Math.sign(lx)||1;pen=px;}else{nlz=Math.sign(lz)||1;pen=pz;}
    const nx=nlx*cs+nlz*sn,nz=-nlx*sn+nlz*cs;
    car.position.x+=nx*pen;car.position.z+=nz*pen;
    const vn=velocity.x*nx+velocity.z*nz;
    if(vn<0){velocity.x-=1.32*vn*nx;velocity.z-=1.32*vn*nz;const sp=-vn;if(sp>2&&(!hit||sp>hit.speed))hit={speed:sp,nx,nz};}
   }
  }else{
   const dx=car.position.x-c.x,dz=car.position.z-c.z,minD=rCar+c.r,d=Math.hypot(dx,dz);
   if(d<minD&&d>1e-4){
    const nx=dx/d,nz=dz/d,pen=minD-d;
    car.position.x+=nx*pen;car.position.z+=nz*pen;
    const vn=velocity.x*nx+velocity.z*nz;
    if(vn<0){velocity.x-=1.3*vn*nx;velocity.z-=1.3*vn*nz;const sp=-vn;if(sp>2&&(!hit||sp>hit.speed))hit={speed:sp,nx,nz};}
   }
  }
 }
 if(hit&&hit.speed>4)triggerImpact(hit);
}

const keys=Object.create(null), touch={left:false,right:false,gas:false,brake:false,drift:false};
let paused=false,cameraMode=0,audioCtx=null,engineOsc=null,engineGain=null,soundOn=false;
const speedEl=document.querySelector('#speed'),speedBar=document.querySelector('#speedBar'),driveState=document.querySelector('#driveState');
const pauseScreen=document.querySelector('#pauseScreen'),toast=document.querySelector('#toast');
function showToast(text){toast.textContent=text;toast.classList.add('show');clearTimeout(showToast.timer);showToast.timer=setTimeout(()=>toast.classList.remove('show'),2600);}
function togglePause(force){paused=typeof force==='boolean'?force:!paused;pauseScreen.classList.toggle('open',paused);}
window.addEventListener('keydown',e=>{const k=e.key.toLowerCase();if([' ','arrowup','arrowdown','arrowleft','arrowright'].includes(k))e.preventDefault();keys[k]=true;if(k==='c'&&!e.repeat){cameraMode=(cameraMode+1)%3;showToast(['كاميرا المطاردة','كاميرا قريبة','منظور السائق'][cameraMode]);}if(k==='escape')togglePause();});
window.addEventListener('keyup',e=>keys[e.key.toLowerCase()]=false);
document.querySelector('#pauseBtn').addEventListener('click',()=>togglePause());
document.querySelector('#resumeBtn').addEventListener('click',()=>togglePause(false));
document.querySelector('#colorBtn').addEventListener('click',()=>{paintIndex=(paintIndex+1)%paintOptions.length;paintMat.color.setHex(paintOptions[paintIndex].hex);document.querySelector('.vehicle-swatch').style.background=`#${paintOptions[paintIndex].hex.toString(16)}`;showToast(`لون السيارة: ${paintOptions[paintIndex].name}`);});
function bindTouch(id,field){const el=document.querySelector(id);if(!el)return;const down=e=>{e.preventDefault();touch[field]=true;el.setPointerCapture?.(e.pointerId);};const up=e=>{e.preventDefault();touch[field]=false;};el.addEventListener('pointerdown',down);el.addEventListener('pointerup',up);el.addEventListener('pointercancel',up);el.addEventListener('lostpointercapture',up);}
bindTouch('#touchLeft','left');bindTouch('#touchRight','right');bindTouch('#touchGas','gas');bindTouch('#touchBrake','brake');bindTouch('#touchDrift','drift');
function initAudio(){if(audioCtx)return;audioCtx=new AudioContext();engineOsc=audioCtx.createOscillator();const filter=audioCtx.createBiquadFilter();engineGain=audioCtx.createGain();engineOsc.type='sawtooth';filter.type='lowpass';filter.frequency.value=260;engineGain.gain.value=0;engineOsc.connect(filter);filter.connect(engineGain);engineGain.connect(audioCtx.destination);engineOsc.start();}
document.querySelector('#soundBtn').addEventListener('click',async()=>{initAudio();await audioCtx.resume();soundOn=!soundOn;engineGain.gain.setTargetAtTime(soundOn?.032:0,audioCtx.currentTime,.12);document.querySelector('#soundBtn').style.background=soundOn?'rgba(212,193,157,.38)':'';showToast(soundOn?'الصوت يعمل':'الصوت مكتوم');});

const mapCanvas=document.querySelector('#map'),mctx=mapCanvas.getContext('2d');
function drawMap(){
 const w=mapCanvas.width,h=mapCanvas.height,cx=w/2,cy=h/2;mctx.clearRect(0,0,w,h);
 mctx.beginPath();mctx.ellipse(cx,cy,92,79,0,0,Math.PI*2);mctx.fillStyle='rgba(179,174,158,.22)';mctx.fill();mctx.strokeStyle='rgba(229,221,197,.28)';mctx.lineWidth=1;mctx.stroke();
 mctx.beginPath();roadPts.forEach((p,i)=>{const x=cx+p.x*.29,y=cy+p.z*.29;i?mctx.lineTo(x,y):mctx.moveTo(x,y)});mctx.closePath();mctx.strokeStyle='rgba(231,224,207,.62)';mctx.lineWidth=2.5;mctx.stroke();
 mctx.beginPath();mctx.arc(cx+15*.29,cy+174*.29,2.4,0,Math.PI*2);mctx.fillStyle='#d9c6a2';mctx.fill();
 const px=cx+car.position.x*.29,pz=cy+car.position.z*.29;
 mctx.save();mctx.translate(px,pz);mctx.rotate(yaw);mctx.beginPath();mctx.moveTo(0,-8);mctx.lineTo(5,5);mctx.lineTo(0,3);mctx.lineTo(-5,5);mctx.closePath();mctx.fillStyle='#f3dfb6';mctx.shadowColor='#e9d2a7';mctx.shadowBlur=9;mctx.fill();mctx.restore();
}

const forward=new THREE.Vector3(), right=new THREE.Vector3(), desiredCamera=new THREE.Vector3(), lookTarget=new THREE.Vector3();
let elapsed=0,lastMap=0;
function update(dt){
 const throttle=(keys.w||keys.arrowup||touch.gas?1:0)-(keys.s||keys.arrowdown||touch.brake?1:0);
 const steerInput=(keys.d||keys.arrowright||touch.right?1:0)-(keys.a||keys.arrowleft||touch.left?1:0);
 drift=!!(keys[' ']||keys.shift||touch.drift);
 if(impactCooldown>0)impactCooldown-=dt;
 forward.set(Math.sin(yaw),0,-Math.cos(yaw));right.set(Math.cos(yaw),0,Math.sin(yaw));
 let forwardSpeed=velocity.dot(forward);
 if(throttle>0){velocity.addScaledVector(forward,24*throttle*dt);}else if(throttle<0){const braking=Math.sign(forwardSpeed)===1?34:19;velocity.addScaledVector(forward,braking*throttle*dt);}
 const grip=drift?.965:5.8;
 const lateral=velocity.dot(right);velocity.addScaledVector(right,-lateral*Math.min(1,grip*dt));
 velocity.multiplyScalar(Math.exp(-(drift?.25:.62)*dt));
 const maxSpeed=drift?49:64;const planarSpeed=velocity.length();if(planarSpeed>maxSpeed)velocity.multiplyScalar(maxSpeed/planarSpeed);
 forwardSpeed=velocity.dot(forward);
 const steeringResponse=(.24+Math.min(Math.abs(forwardSpeed)/13,1.05))*(forwardSpeed<-.2?-1:1);
 yaw+=steerInput*steeringResponse*(drift?1.32:1)*dt;
 car.position.x+=velocity.x*dt;car.position.z+=velocity.z*dt;
 collide();
 const edge=Math.sqrt((car.position.x/310)**2+(car.position.z/265)**2);
 if(edge>1.035){const scale=1.035/edge;car.position.x*=scale;car.position.z*=scale;velocity.multiplyScalar(-.23);showToast('وصلت إلى نهاية الجزيرة. انعطف نحو الساحل.');}
 const ground=groundHeight(car.position.x,car.position.z);
 car.position.y=THREE.MathUtils.damp(car.position.y,ground-.02,6,dt);
 const actualSpeed=velocity.length();
 car.rotation.y=-yaw;
 const lateralSlip=velocity.dot(right);
 chassis.rotation.z=THREE.MathUtils.damp(chassis.rotation.z,clamp(steerInput*actualSpeed*.0015-lateralSlip*.018,-.15,.15),5,dt);
 chassis.rotation.x=THREE.MathUtils.damp(chassis.rotation.x,clamp(throttle*.018,-.035,.035),4,dt);
 for(const wheel of wheelGroups){wheel.pivot.rotation.x-=forwardSpeed*dt/.43;if(wheel.front)wheel.pivot.rotation.y=-steerInput*.34;}
 // VFX: tyre smoke on drift/burnout and dust when driving off-road.
 const onRoad=nearestRoadDist(car.position.x,car.position.z)<roadWidth*.62;
 if(actualSpeed>1.5&&(drift||(throttle>0&&actualSpeed<7))){
  for(const lx of [-.86,.86]){const p=carLocal(lx,.2,1.6);emitSmoke(p.x,car.position.y+.2,p.z);}
 }else if(!onRoad&&actualSpeed>9&&Math.random()<.55){
  const p=carLocal(Math.random()<.5?-.86:.86,.15,1.6);emitDust(p.x,car.position.y+.15,p.z);
 }
 const kmh=Math.round(actualSpeed*3.6);speedEl.textContent=String(kmh).padStart(3,'0');speedBar.style.width=`${Math.min(100,kmh/2.3)}%`;
 driveState.textContent=drift?'انجراف':kmh<2?'جاهز للانطلاق':kmh>110?'اندفاع مفتوح':'قيادة حرة';
 document.querySelector('.gear').textContent=throttle<0&&forwardSpeed<1?'R':actualSpeed<.4?'N':'D';
 if(soundOn&&audioCtx){engineOsc.frequency.setTargetAtTime(48+kmh*1.7,audioCtx.currentTime,.04);}
 // Keep the sun and its crisp shadow frustum centred on the car.
 sunLight.position.copy(car.position).add(sunOffset);
 sunLight.target.position.copy(car.position);sunLight.target.updateMatrixWorld();
 if(cameraMode===0){desiredCamera.set(0,4.0,10.4).applyAxisAngle(YAXIS,-yaw).add(car.position);lookTarget.set(car.position.x,car.position.y+1.0,car.position.z);}
 else if(cameraMode===1){desiredCamera.set(0,2.25,6.1).applyAxisAngle(YAXIS,-yaw).add(car.position);lookTarget.set(car.position.x+forward.x*4,car.position.y+1.1,car.position.z+forward.z*4);}
 else{desiredCamera.set(0,1.34,-.1).applyAxisAngle(YAXIS,-yaw).add(car.position);lookTarget.set(car.position.x+forward.x*30,car.position.y+1.25,car.position.z+forward.z*30);}
 camera.position.lerp(desiredCamera,1-Math.exp(-3.8*dt));camera.lookAt(lookTarget);
 if(shake>0.002){camera.position.x+=(Math.random()-.5)*shake*.8;camera.position.y+=(Math.random()-.5)*shake*.55;camera.position.z+=(Math.random()-.5)*shake*.8;shake=Math.max(0,shake-dt*2.6);}
 if(elapsed-lastMap>.12){drawMap();lastMap=elapsed;}
}

camera.position.set(car.position.x-Math.sin(yaw)*9.2,car.position.y+3.7,car.position.z+Math.cos(yaw)*9.2);
camera.lookAt(car.position.x,car.position.y+1,car.position.z);
showToast('استمتع بالطريق، لا يوجد أحد غيرك هنا.');
function animate(){requestAnimationFrame(animate);const dt=Math.min(clock.getDelta(),.04);elapsed+=dt;if(!paused){update(dt);updateParticles(dt);}if(water.material.uniforms.time)water.material.uniforms.time.value+=dt*.45;renderer.render(scene,camera);}
animate();
window.addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);renderer.setPixelRatio(Math.min(devicePixelRatio,1.7));});
document.addEventListener('visibilitychange',()=>{if(document.hidden)togglePause(true);});
