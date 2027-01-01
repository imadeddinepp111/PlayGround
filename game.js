import * as THREE from 'three';
import { Water } from 'three/addons/objects/Water.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildLosAngelesWorld } from './lamap.js';
import { createPostFX } from './postfx.js';

let activeMapId='island',LA=null,vehicleMode='car';
const canvas=document.querySelector('#world');
const coarsePointer=matchMedia('(pointer:coarse)').matches;
const isMobile=innerWidth<=700||innerHeight<=540||(coarsePointer&&Math.min(innerWidth,innerHeight)<=700);
// ===== Percentage-closer soft shadows (desktop) =====
// Three's stock PCF uses one fixed kernel width for every shadow, so a wing mirror gets the same blur
// as a 40-storey tower. Replace just the PCF branch of the shared shadow chunk with a compact blocker
// search + distance-scaled PCF disc: contact edges stay tight while silhouettes soften with occluder
// distance. Phones run a reduced-tap PCSS kernel instead of the stock 17-tap PCF, and any chunk mismatch falls back safely.
function installSoftShadowChunk(lowPower=false){
 const chunk=THREE.ShaderChunk.shadowmap_pars_fragment;
 const a=chunk.indexOf('#if defined( SHADOWMAP_TYPE_PCF )');
 const b=chunk.indexOf('#elif defined( SHADOWMAP_TYPE_PCF_SOFT )',a);
 if(a<0||b<=a)return false;
 // Phones use a lighter PCSS kernel (8 blocker + 12 filter taps = 20 taps, close to stock PCF cost).
 const bS=lowPower?8:14,pS=lowPower?12:24;
 const pcss=`#if defined( SHADOWMAP_TYPE_PCF )
			vec2 texelSize = vec2( 1.0 ) / shadowMapSize;
			float maxRadius = shadowRadius;
			// Per-pixel disk rotation (interleaved gradient noise) breaks up the spiral aliasing that a
			// fixed sample pattern leaves in wide penumbras, without adding a single extra tap.
			float ign = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
			float blockerSum = 0.0;
			float blockerCount = 0.0;
			for ( int i = 0; i < ${bS}; i ++ ) {
				float fi = float( i ) + 0.5;
				float r = sqrt( fi / ${bS}.0 ) * maxRadius;
				float a = fi * 2.39996323 + ign * 6.2831853;
				vec2 uv = shadowCoord.xy + vec2( cos( a ), sin( a ) ) * r * texelSize;
				float d = unpackRGBAToDepth( texture2D( shadowMap, uv ) );
				if ( d < shadowCoord.z - 0.00018 ) { blockerSum += d; blockerCount += 1.0; }
			}
			if ( blockerCount < 0.5 ) {
				shadow = 1.0;
			} else {
				float blockerDist = max( shadowCoord.z - blockerSum / blockerCount, 0.0 );
				// The shadow frustum spans ~1000 world units: ~7.5 m of occluder height reaches full softness.
				float penumbra = clamp( 0.72 + blockerDist * 7600.0, 0.72, maxRadius );
				float lit = 0.0;
				for ( int i = 0; i < ${pS}; i ++ ) {
					float fi = float( i ) + 0.5;
					float r = sqrt( fi / ${pS}.0 ) * penumbra;
					float a = fi * 2.39996323 + 0.9 + ign * 6.2831853;
					vec2 uv = shadowCoord.xy + vec2( cos( a ), sin( a ) ) * r * texelSize;
					lit += texture2DCompare( shadowMap, uv, shadowCoord.z );
				}
				shadow = lit / ${pS}.0;
			}
			// Softly fade shadows out toward the border of the shadow map so the moving frustum
			// never shows a hard cut-off line across the road; far shadows dissolve into sunlight.
			vec2 borderD = abs( shadowCoord.xy * 2.0 - 1.0 );
			float borderFade = 1.0 - smoothstep( 0.82, 0.995, max( borderD.x, borderD.y ) );
			shadow = mix( 1.0, shadow, borderFade );
		`;
 THREE.ShaderChunk.shadowmap_pars_fragment=chunk.slice(0,a)+pcss+chunk.slice(b);
 return true;
}
const softShadowPCSS=installSoftShadowChunk(isMobile);
const renderer=new THREE.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance'});
// Sharper presentation on phones too: up to 2.25× DPR in portrait / 1.85× landscape, 2× on desktop,
// with a pixel budget so 4K screens stay smooth.
function computePixelRatio(){
 const cap=isMobile?(innerWidth>innerHeight?1.85:2.25):2.0;
 let pr=Math.min(devicePixelRatio||1,cap);
 const budget=isMobile?5.2e6:9.2e6;
 const px=(innerWidth*innerHeight)*pr*pr;
 if(px>budget)pr*=Math.sqrt(budget/px);
 return Math.max(1,pr);
}
renderer.setPixelRatio(computePixelRatio());
renderer.setSize(innerWidth,innerHeight);
renderer.shadowMap.enabled=true;
// Both desktop and phones use the contact-hardening PCSS chunk; phones get the lighter tap count.
renderer.shadowMap.type=THREE.PCFShadowMap;
renderer.outputColorSpace=THREE.SRGBColorSpace;
renderer.toneMapping=THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure=isMobile?1.10:1.04;
const MAX_ANISO=renderer.capabilities.getMaxAnisotropy();

const scene=new THREE.Scene();
const FOG_COLOR=0xb9d3e9;
scene.background=new THREE.Color(FOG_COLOR);
scene.fog=new THREE.FogExp2(FOG_COLOR,.00050);
const camera=new THREE.PerspectiveCamera(56,innerWidth/innerHeight,.1,1700);
const postFX=createPostFX(renderer,{isMobile,width:innerWidth,height:innerHeight,pixelRatio:renderer.getPixelRatio()});
const clock=new THREE.Clock();
const clamp=THREE.MathUtils.clamp;
const mix=(a,b,t)=>a+(b-a)*t;
function smoothstep(a,b,x){const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);}

// ===== Sky dome: gradient atmosphere, sun disc & drifting procedural clouds =====
// Late-afternoon sun over the south-east coast, so the skyline is front-lit from the south.
// Azimuth matches the HDRI's sun (≈39°) so image-based reflections and cast shadows share one light direction.
const SUN_DIR=new THREE.Vector3(.684,.470,.558).normalize();
postFX.setSun(SUN_DIR);
const skyUniforms={
 uSunDir:{value:SUN_DIR.clone()},
 uZenith:{value:new THREE.Color(0x1a5fbe)},
 uMid:{value:new THREE.Color(0x4c8cd8)},
 uHorizon:{value:new THREE.Color(0xd4e6f4)},
 uGround:{value:new THREE.Color(0x8fb4ce)},
 uSunCol:{value:new THREE.Color(0xfff0cd)},
 uCloudLit:{value:new THREE.Color(0xffffff)},
 uCloudShade:{value:new THREE.Color(0x8fa9c4)},
 uTime:{value:0}
};
const skyMat=new THREE.ShaderMaterial({
 uniforms:skyUniforms,side:THREE.BackSide,depthTest:false,depthWrite:false,fog:false,
 defines:isMobile?{LOW:1}:{},
 vertexShader:`varying vec3 vDir;
 void main(){vDir=normalize(position);vec4 mv=modelViewMatrix*vec4(position,1.0);gl_Position=projectionMatrix*mv;gl_Position.z=gl_Position.w;}`,
 fragmentShader:`
 uniform vec3 uSunDir,uZenith,uMid,uHorizon,uGround,uSunCol,uCloudLit,uCloudShade;
 uniform float uTime;
 varying vec3 vDir;
 float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
 float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),f.x),mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),f.x),f.y);}
 float fbm(vec2 p){float v=0.0,a=0.5;mat2 m=mat2(1.6,1.2,-1.2,1.6);for(int i=0;i<4;i++){v+=a*noise(p);p=m*p;a*=0.5;}return v;}
 float fbm2(vec2 p){float v=0.0,a=0.5;mat2 m=mat2(1.6,1.2,-1.2,1.6);for(int i=0;i<2;i++){v+=a*noise(p);p=m*p;a*=0.5;}return v;}
 void main(){
  vec3 d=normalize(vDir);
  float h=d.y;
  float t1=clamp(h/0.22,0.0,1.0);t1=t1*t1*(3.0-2.0*t1);
  float t2=pow(clamp((h-0.05)/0.85,0.0,1.0),0.62);
  vec3 col=mix(uHorizon,uMid,t1);
  col=mix(col,uZenith,t2);
  if(h<0.0)col=mix(uHorizon,uGround,clamp(-h*6.0,0.0,1.0));
  float sd=max(dot(d,uSunDir),0.0);
  // sunward horizon scattering: warm coastal haze under a saturated blue zenith
  vec2 sh=normalize(uSunDir.xz+vec2(1e-5)),dh=normalize(d.xz+vec2(1e-5));
  float az=max(dot(sh,dh),0.0);
  float hglow=exp(-max(h,0.0)*6.5)*pow(az,3.0);
  col+=vec3(1.0,0.72,0.46)*hglow*0.20;
  col+=uSunCol*pow(sd,10.0)*0.13*smoothstep(-0.06,0.24,h);
  col+=uSunCol*(smoothstep(0.99935,0.99982,sd)*1.65+pow(sd,1500.0)*1.05+pow(sd,160.0)*0.34+pow(sd,22.0)*0.10);
  if(h>0.008){
   float hh=max(h,0.06);
   vec2 cuv=d.xz/(hh+0.12)*3.0+vec2(uTime*0.012,uTime*0.0045);
   // broken cumulus field: low-frequency domain warp shapes the cloud masses, a finer detail
   // pass breaks the smooth edges into crisp billows, and a sun-shifted tap darkens the bellies
   vec2 w=vec2(fbm2(cuv*0.36+vec2(1.7,9.2)),fbm2(cuv*0.36+vec2(8.3,2.8)))-0.375;
   float c=fbm(cuv*0.72+w*1.15);
   float det=fbm2(cuv*3.1+w*1.1+vec2(4.1,1.3));
#ifdef LOW
   float shape=c+(det-0.375)*0.42+(noise(cuv*10.5+w*2.2)-0.5)*0.05;
#else
   float det2=noise(cuv*10.5+w*2.2);
   float shape=c+(det-0.375)*0.42+(det2-0.5)*0.06;
#endif
   float dens=smoothstep(0.515,0.605,shape)*smoothstep(0.065,0.23,h);
   vec2 sdir=normalize(uSunDir.xz+vec2(1e-5))*0.10;
   float cs=(fbm2(cuv*0.72+sdir+w*1.15)-0.375)*1.15;
   float lit=clamp(0.57+((c-0.47)-cs)*4.6+(det-0.375)*0.42+pow(sd,2.0)*0.16,0.0,1.0);
   vec3 ccol=mix(uCloudShade,uCloudLit,lit);
   ccol+=uSunCol*pow(sd,12.0)*0.26*smoothstep(0.44,0.62,shape);
   ccol=mix(uHorizon,ccol,smoothstep(0.065,0.23,h));
   col=mix(col,ccol,dens*0.95);
#ifndef LOW
   // thin stretched cirrus streaks high overhead
   vec2 wuv=vec2(cuv.x*1.15+cuv.y*0.42,cuv.y*0.32-cuv.x*0.16)+vec2(12.0,4.0)+uTime*vec2(0.004,0.0015);
   float wisp=smoothstep(0.60,0.86,fbm2(vec2(wuv.x*1.5,wuv.y*3.0)));
   wisp*=smoothstep(0.16,0.42,h)*0.28;
   col=mix(col,mix(uCloudShade,uCloudLit,0.80)+uSunCol*0.05,wisp);
#endif
  }
  gl_FragColor=vec4(col,1.0);
  #include <colorspace_fragment>
 }`
});
const skyDome=new THREE.Mesh(new THREE.SphereGeometry(1,40,24),skyMat);
skyDome.scale.setScalar(900);skyDome.renderOrder=-100;skyDome.frustumCulled=false;scene.add(skyDome);

const hemi=new THREE.HemisphereLight(0xa3c8ef,0x7d765f,.68);scene.add(hemi);
const ambient=new THREE.AmbientLight(0xffffff,.042);scene.add(ambient);
const sunLight=new THREE.DirectionalLight(0xfff0d6,3.58);sunLight.castShadow=true;
// Desktop gets a 4K map (≈4.3 cm texels over the 176 m box) when supported, else 3K; phones get 2K (≈8.6 cm).
const shadowRes=isMobile?(renderer.capabilities.maxTextureSize>=4096?2048:1024):(renderer.capabilities.maxTextureSize>=8192?4096:3072);
const SHADOW_HALF=88,SHADOW_SPAN=SHADOW_HALF*2;
sunLight.shadow.mapSize.set(shadowRes,shadowRes);
{
 // Tight frustum that rides with the car → finer shadow texels for crisp contact and soft far penumbras.
 const sc=sunLight.shadow.camera;sc.left=-SHADOW_HALF;sc.right=SHADOW_HALF;sc.top=SHADOW_HALF;sc.bottom=-SHADOW_HALF;sc.near=20;sc.far=1000;sc.updateProjectionMatrix();
 // PCSS: shadow.radius is the maximum penumbra in shadow texels (~0.70 m on desktop with the 4K map,
 // ~0.86 m on phones) so tall trees, poles and buildings cast clearly soft, contact-hardened shadows.
 sunLight.shadow.bias=-.00014;sunLight.shadow.normalBias=.03;
 sunLight.shadow.radius=isMobile?(shadowRes>=2048?10.0:6.0):16.0;
}
scene.add(sunLight,sunLight.target);
const SUN_OFFSET=SUN_DIR.clone().multiplyScalar(430);
// Orthonormal basis matching the directional light's lookAt frame (camera z = SUN_DIR): used to
// snap the moving shadow focus onto the shadow-map texel grid in light space.
const _shRight=new THREE.Vector3().crossVectors(new THREE.Vector3(0,1,0),SUN_DIR).normalize();
const _shUp=new THREE.Vector3().crossVectors(SUN_DIR,_shRight).normalize();
const shadowFocus=new THREE.Vector3();let shadowFocusInit=false;
const fillLight=new THREE.DirectionalLight(0xa8ccf2,.28);fillLight.position.set(-160,120,140);scene.add(fillLight);
// Soft warm ground bounce: light reflected off sunlit tarmac and dry grass lifts the undersides,
// tyre arches and shaded walls just a little, so PCSS penumbras keep detail instead of going flat grey.
const bounceLight=new THREE.DirectionalLight(0xd6c19a,.19);bounceLight.position.set(70,-95,60);scene.add(bounceLight);

// ===== HDRI image-based lighting (Poly Haven · Kloppenheim 06 Pure Sky · CC0) =====
// A fast analytic PMREM built from the visible sky shader lights the first frames immediately;
// once the 1K Radiance HDRI is decoded it replaces the fallback for true HDR reflections on
// glass, car paint, chrome, wet surfaces and water. Failed loads simply keep the fallback.
const pmrem=new THREE.PMREMGenerator(renderer);
const HDRI_INTENSITY=.70; // tames the bright pure-sky HDRI so bodywork keeps its paint saturation
pmrem.compileCubemapShader();
const fallbackEnv=(()=>{
 const es=new THREE.Scene();
 const envSkyMat=skyMat.clone();envSkyMat.depthTest=true;envSkyMat.uniforms.uTime.value=38.0;
 const eSkyGeo=new THREE.SphereGeometry(1,32,18);
 const eSky=new THREE.Mesh(eSkyGeo,envSkyMat);eSky.scale.setScalar(900);es.add(eSky);
 // lower hemisphere: open sea around the island, matching the shoreline palette
 const seaGeo=new THREE.CircleGeometry(900,40),seaMat=new THREE.MeshBasicMaterial({color:0x3c6a80});
 const sea=new THREE.Mesh(seaGeo,seaMat);sea.rotation.x=-Math.PI/2;sea.position.y=-22;es.add(sea);
 const landGeo=new THREE.CircleGeometry(300,40),landMat=new THREE.MeshBasicMaterial({color:0x6f7c60});
 const land=new THREE.Mesh(landGeo,landMat);land.rotation.x=-Math.PI/2;land.position.y=-21.4;land.scale.set(1.06,1,.9);es.add(land);
 const rt=pmrem.fromScene(es,.035,1,3000).texture;
 eSkyGeo.dispose();envSkyMat.dispose();seaGeo.dispose();seaMat.dispose();landGeo.dispose();landMat.dispose();
 return rt;
})();
scene.environment=fallbackEnv;
scene.userData.environment={source:'procedural-fallback',hdri:false};
const HDRI_INFO={
 source:'Poly Haven',asset:'kloppenheim_06_puresky_1k.hdr',name:'Kloppenheim 06 (Pure Sky)',
 author:'Greg Zaal',license:'CC0',url:'https://polyhaven.com/a/kloppenheim_06_puresky'
};
new RGBELoader().load(new URL('./assets/hdri/kloppenheim_06_puresky_1k.hdr',import.meta.url).href,(hdrTex)=>{
 // Equirect HDR → PMREM through a tiny sky sphere so exposure can be trimmed in linear space.
 const envTx=new THREE.Scene();
 const envGeo=new THREE.SphereGeometry(1,48,24);
 const envMat=new THREE.ShaderMaterial({
  side:THREE.BackSide,depthTest:false,depthWrite:false,fog:false,
  uniforms:{envMap:{value:hdrTex},uIntensity:{value:HDRI_INTENSITY}},
  vertexShader:'varying vec3 vDir;void main(){vDir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
  fragmentShader:`uniform sampler2D envMap;uniform float uIntensity;varying vec3 vDir;
   void main(){
    vec3 d=normalize(vDir);
    vec2 uv=vec2(atan(d.z,d.x)*0.15915494309189535+0.5,asin(clamp(d.y,-1.0,1.0))*0.3183098861837907+0.5);
    gl_FragColor=vec4(texture2D(envMap,uv).rgb*uIntensity,1.0);
   }`
 });
 envTx.add(new THREE.Mesh(envGeo,envMat));
 const hdriEnv=pmrem.fromScene(envTx,0,.1,10).texture;
 hdriEnv.name='hdri-kloppenheim-06';
 const previous=scene.environment;
 scene.environment=hdriEnv;
 // The HDRI now supplies image-based diffuse + specular light, so trim the analytic fill lights.
 hdriActive=true;
 scene.userData.environment={source:'hdri',hdri:true,resolution:[hdrTex.image.width,hdrTex.image.height],intensity:HDRI_INTENSITY,...HDRI_INFO};
 if(typeof applyMapAtmosphere==='function')applyMapAtmosphere(activeMapId);
 if(previous&&previous!==hdriEnv)previous.dispose();
 envGeo.dispose();envMat.dispose();hdrTex.dispose();
 pmrem.dispose();
},undefined,(err)=>{
 console.warn('HDRI environment unavailable; keeping the procedural sky PMREM.',err);
 scene.userData.environment={source:'procedural-fallback',hdri:false,...HDRI_INFO};
 pmrem.dispose();
});

// ===== Small utilities =====
function seeded(seed){return()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};}
const rand=seeded(70319);
function snoise(x,z){return (Math.sin(x*127.1+z*311.7+78.233)*43758.5453)%1;}
function fbm(x,z,oct){let v=0,a=.55,f=1;for(let i=0;i<oct;i++){v+=a*snoise(x*f,z*f);a*=.52;f*=2.15;}return v;}
function canvasTex(w,h,draw,srgb=true){
 const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');draw(g,w,h);
 const t=new THREE.CanvasTexture(c);t.colorSpace=srgb?THREE.SRGBColorSpace:THREE.NoColorSpace;
 t.anisotropy=Math.min(8,MAX_ANISO);t.wrapS=t.wrapT=THREE.RepeatWrapping;return t;
}
function tileUV(geo,ux,uy){
 const uv=geo.attributes.uv;for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*ux,uv.getY(i)*uy);uv.needsUpdate=true;return geo;
}
// Tileable value-noise helpers for procedural PBR detail maps (albedo relief, roughness & micro-normals).
function tileHash(ix,iy,per,seed){ix=((ix%per)+per)%per;iy=((iy%per)+per)%per;const v=Math.sin((ix*127.1+iy*311.7+seed*17.13)*43758.5453);return v-Math.floor(v);}
function tileNoise(u,v,freq,seed){
 const x=u*freq,y=v*freq,xi=Math.floor(x),yi=Math.floor(y),xf=x-xi,yf=y-yi;
 const sx=xf*xf*(3-2*xf),sy=yf*yf*(3-2*yf);
 const a=tileHash(xi,yi,freq,seed),b=tileHash(xi+1,yi,freq,seed),c=tileHash(xi,yi+1,freq,seed),d=tileHash(xi+1,yi+1,freq,seed);
 return a+(b-a)*sx+(c-a)*sy+(a-b-c+d)*sx*sy;
}
function tileFbm(u,v,freq,seed,oct=4){let s=0,a=.5,f=freq;for(let i=0;i<oct;i++){s+=a*tileNoise(u,v,f,seed+i*3.7);a*=.5;f*=2;}return s;}
// Converts a periodic height function to a tangent-space normal map via central differences.
function normalTexFromHeight(w,h,heightFn,strength=2){
 const hgt=new Float32Array(w*h);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)hgt[y*w+x]=heightFn(x,y,w,h);
 const c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d'),img=ctx.createImageData(w,h);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const xm=(x+w-1)%w,xp=(x+1)%w,ym=(y+h-1)%h,yp=(y+1)%h;
  const dx=(hgt[y*w+xp]-hgt[y*w+xm])*strength,dy=(hgt[yp*w+x]-hgt[ym*w+x])*strength;
  let nx=-dx,ny=dy,nz=1;const l=Math.hypot(nx,ny,nz);nx/=l;ny/=l;nz/=l;
  const i=(y*w+x)*4;img.data[i]=(nx*.5+.5)*255;img.data[i+1]=(ny*.5+.5)*255;img.data[i+2]=(nz*.5+.5)*255;img.data[i+3]=255;
 }
 ctx.putImageData(img,0,0);
 const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.NoColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=Math.min(8,MAX_ANISO);return t;
}
// Shared procedural tangent-space normals so every solid surface has micro-relief under the low sun:
// stucco walls, barrel roof tiles, limestone trim, timber, palm bark, woven awnings, foliage, rubber
// and automotive clearcoat. One atlas per material family, tiled through each mesh's own UVs.
const DETAIL_N={};
{
 const S=isMobile?96:192,Q=isMobile?64:128;
 const mk=(name,size,strength,heightFn)=>{
  const t=normalTexFromHeight(size,size,heightFn,strength);
  t.name='detail-normal-'+name;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=Math.min(8,MAX_ANISO);
  DETAIL_N[name]=t;return t;
 };
 const uv=(x,y,w,h)=>[(x+.5)/w,(y+.5)/h];
 mk('stucco',S,3.5,(x,y,w,h)=>{const [u,v]=uv(x,y,w,h);return tileFbm(u,v,16,3.7,4)*.62+tileNoise(u,v,64,9.1)*.24+Math.sin((u*5+tileFbm(u,v,4,3.1,3)*2.4)*Math.PI*2)*.12;});
 mk('rooftile',S,4.2,(x,y,w,h)=>{const [u,v]=uv(x,y,w,h);const cols=7,rows=9,cx=u*cols,row=v*rows+Math.floor(cx)*.5,fx=cx-Math.floor(cx),fy=row-Math.floor(row);return Math.pow(Math.max(0,Math.sin(fx*Math.PI)),.7)*(.55+.45*Math.sin(fy*Math.PI))*.72+tileNoise(u,v,40,5.3)*.08;});
 mk('limestone',Q,2.6,(x,y,w,h)=>{const [u,v]=uv(x,y,w,h);return tileFbm(u,v,18,17.3,4)*.6+tileNoise(u,v,70,5.9)*.2-(tileNoise(u,v,24,9.2)>.74?.22:0);});
 mk('wood',Q,2.8,(x,y,w,h)=>{const [u,v]=uv(x,y,w,h);return Math.sin((v*14+tileFbm(u,v,5,4.7,2)*5)*Math.PI*2)*.55+tileFbm(u,v,9,11.2,3)*.45;});
 mk('bark',Q,3.4,(x,y,w,h)=>{const [u,v]=uv(x,y,w,h);return Math.abs(Math.sin((u*10+tileFbm(u,v,4,2.9,2)*2.6)*Math.PI))*.8+tileFbm(u,v,22,7.2,3)*.3;});
 mk('fabric',Q,2.4,(x,y,w,h)=>{const [u,v]=uv(x,y,w,h);return (0.5+0.5*Math.sin(u*Math.PI*2*32))*(0.5+0.5*Math.sin(v*Math.PI*2*32))*.7+tileNoise(u,v,40,12.4)*.16;});
 mk('foliage',Q,3.6,(x,y,w,h)=>{const [u,v]=uv(x,y,w,h);return tileFbm(u,v,11,7.4,4)*.65+tileNoise(u,v,48,2.8)*.35;});
 mk('paint',Q,1.6,(x,y,w,h)=>{const [u,v]=uv(x,y,w,h);return tileHash(x,y,w,11.3)*.5+tileNoise(u,v,30,4.1)*.32+tileFbm(u,v,8,6.8,2)*.38;});
 mk('leather',Q,2.4,(x,y,w,h)=>{const [u,v]=uv(x,y,w,h);return tileFbm(u,v,30,12.1,2)*.5+Math.pow(1-Math.abs(tileNoise(u,v,19,5.7)-.5)*2,2)*.5;});
 mk('rubber',Q,2.2,(x,y,w,h)=>{const [u,v]=uv(x,y,w,h);return tileNoise(u,v,28,8.8)*.55+Math.abs(Math.sin(v*Math.PI*18))* .3+tileHash(x,y,w,3.3)*.15;});
}
// ===== High-poly organic geometry library =====
// Displaced icospheres with smooth radial normals so canopies, bushes and boulders read as dense
// sculpted meshes rather than faceted low-poly spheres. Desktop doubles the subdivision; every
// instance shares these cached geometries, so extra detail costs vertices only — no extra draw calls.
const TREE_HQ=!isMobile;
function organicIco(detail,amp,seed,squash=1){
 const geo=new THREE.IcosahedronGeometry(1,detail);
 const pos=geo.attributes.position,nrm=geo.attributes.normal;
 for(let i=0;i<pos.count;i++){
  const x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i),l=Math.hypot(x,y,z)||1;
  const ux=x/l,uy=y/l,uz=z/l;
  const n=Math.sin(ux*2.7+uy*3.3+uz*2.1+seed)*.5
         +Math.sin(uy*4.9-uz*3.7+ux*2.6+seed*1.7)*.3
         +Math.sin(uz*6.1+ux*4.3-uy*3.9+seed*2.3)*.2;
  const s=1+n*amp;
  pos.setXYZ(i,ux*s,uy*s*squash,uz*s);
  nrm.setXYZ(i,ux,uy,uz);
 }
 geo.computeBoundingSphere();
 return geo;
}
// Two dense hero shapes + two lighter shapes: crowns mix them so silhouettes stay round while
// keeping total triangle cost moderate on the island's hundreds of trees.
const CANOPY_GEOS=Array.from({length:4},(_,i)=>organicIco(TREE_HQ&&i<2?2:1,.17,i*1.9+1.1));
const ROCK_GEOS=[
 organicIco(TREE_HQ?3:1,.36,4.2,.78),
 organicIco(TREE_HQ?3:1,.40,9.6,.66),
 organicIco(TREE_HQ?3:1,.34,13.4,.84)
];
// Sculpted pine bough tiers: conical skirts with irregular lobed rims and a slight droop so each
// layer reads as layered branches instead of a stack of smooth cones.
const PINE_TIERS=Array.from({length:3},(_,i)=>{
 const seg=TREE_HQ?16:10,rings=TREE_HQ?4:2,seed=i*2.3+1.7;
 const geo=new THREE.ConeGeometry(1,1,seg,rings);
 const pos=geo.attributes.position;
 for(let k=0;k<pos.count;k++){
  const x=pos.getX(k),y=pos.getY(k),z=pos.getZ(k),t=clamp(y+.5,0,1),a=Math.atan2(z,x);
  const wob=1+(Math.sin(a*3+seed)*.15+Math.sin(a*5-seed*1.7)*.08)*(1-t*.22);
  const droop=-Math.pow(1-t,2.2)*.15;
  pos.setXYZ(k,x*wob,y+droop,z*wob);
 }
 geo.computeVertexNormals();geo.computeBoundingSphere();
 return geo;
});
// Builds a non-colour roughness map from a 0..1 value function.
function roughTexFromFn(w,h,valFn){
 const c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d'),img=ctx.createImageData(w,h);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const v=Math.round(Math.max(0,Math.min(1,valFn(x,y,w,h)))*255),i=(y*w+x)*4;
  img.data[i]=img.data[i+1]=img.data[i+2]=v;img.data[i+3]=255;
 }
 ctx.putImageData(img,0,0);
 const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.NoColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=Math.min(8,MAX_ANISO);return t;
}
// Seamless aggregate/asphalt grain written straight into an ImageData base layer.
function paintAggregateBase(ctx,w,h,rgb,amp,seed){
 const img=ctx.createImageData(w,h),d=img.data;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const u=x/w,v=y/h;
  const coarse=tileFbm(u,v,7,seed,3)-.5;
  const grain=tileNoise(u,v,Math.max(24,Math.round(w*.22)),seed+5.3)-.5;
  const speck=tileHash(x,y,Math.max(w,h),seed+9.1)-.5;
  const tone=coarse*amp*.9+grain*amp*.7+speck*amp*.55;
  const i=(y*w+x)*4;d[i]=clamp(rgb[0]+tone,0,255);d[i+1]=clamp(rgb[1]+tone,0,255);d[i+2]=clamp(rgb[2]+tone,0,255);d[i+3]=255;
 }
 ctx.putImageData(img,0,0);
}

// ===== Island, river & terrain =====
const islandRx=560,islandRz=480,seaLevel=-1.15;
function terrainHeight(x,z){
 const nx=x/islandRx,nz=z/islandRz,r=Math.sqrt(nx*nx+nz*nz);
 const edge=clamp((1-r)/.12,0,1);const smooth=edge*edge*(3-2*edge);
 const hills=5.5*Math.exp(-((x+72)**2/17500+(z+26)**2/23000))+3.1*Math.exp(-((x-118)**2/16000+(z-82)**2/24000))+2.4*Math.exp(-((x+155)**2/12500+(z-82)**2/19000))+4.2*Math.exp(-((x-298)**2/21000+(z+185)**2/26000))+3.6*Math.exp(-((x+290)**2/19000+(z-80)**2/24000));
 const rolling=1.15*Math.sin(x*.021+z*.008)*Math.cos(z*.017-x*.006)+.65*Math.sin(x*.043+z*.026);
 // Soft floor on the inland profile keeps valleys above sea level, so the ocean plane never shows
 // through the island as dark ponds. The outer sea bed (smooth → 0) is untouched.
 const base=-.75+hills+rolling,floor=seaLevel+.3,d=base-floor;
 const inland=floor+(d>18?d:Math.log1p(Math.exp(d)));
 return -6.2+smooth*(inland+6.2);
}

// A winding river: enters from the northern sea, skirts downtown's western edge and exits to the southern sea.
const RIVER_BANK=20,RIVER_FLOOR=seaLevel-2.7;
const riverCurve=new THREE.CatmullRomCurve3([
 [-72,-455],[-56,-392],[-42,-338],[-35,-282],[-36,-230],[-35,-185],[-34,-140],[-32,-95],[-30,-50],[-28,-8],[-22,30],[-10,62],[12,86],[42,100],[68,112],[86,132],[96,160],[102,195],[108,235],[112,292],[124,350],[140,402],[158,458]
].map(([x,z])=>new THREE.Vector3(x,0,z)),false,'catmullrom',.5);
const RIVER_N=300,riverPts=[];
for(let i=0;i<=RIVER_N;i++){
 const p=riverCurve.getPointAt(i/RIVER_N),t=riverCurve.getTangentAt(i/RIVER_N);const l=Math.hypot(t.x,t.z)||1;
 riverPts.push({x:p.x,z:p.z,tx:t.x/l,tz:t.z/l,t:i/RIVER_N,half:riverHalfW(i/RIVER_N)});
}
function riverHalfW(t){return 10.5+5.5*smoothstep(.78,1,t)+4.5*(1-smoothstep(0,.07,t));}
let rMinX=1e9,rMaxX=-1e9,rMinZ=1e9,rMaxZ=-1e9;
for(const p of riverPts){rMinX=Math.min(rMinX,p.x);rMaxX=Math.max(rMaxX,p.x);rMinZ=Math.min(rMinZ,p.z);rMaxZ=Math.max(rMaxZ,p.z);}
const RIVER_REACH=riverHalfW(0)+RIVER_BANK+2;
function islandRiverInfo(x,z){
 if(x<rMinX-RIVER_REACH||x>rMaxX+RIVER_REACH||z<rMinZ-RIVER_REACH||z>rMaxZ+RIVER_REACH)return {d:1e9,t:.5,half:12,bank:RIVER_BANK};
 let m=1e9,mi=0;
 for(let i=0;i<=RIVER_N;i+=2){const p=riverPts[i],dx=p.x-x,dz=p.z-z,d=dx*dx+dz*dz;if(d<m){m=d;mi=i;}}
 for(let i=Math.max(0,mi-2);i<=Math.min(RIVER_N,mi+2);i++){const p=riverPts[i],dx=p.x-x,dz=p.z-z,d=dx*dx+dz*dz;if(d<m){m=d;mi=i;}}
 return {d:Math.sqrt(m),t:mi/RIVER_N,half:riverHalfW(mi/RIVER_N),bank:RIVER_BANK};
}
function riverInfo(x,z){return activeMapId==='la'&&LA?LA.riverInfo(x,z):islandRiverInfo(x,z);}
function riverCarve(x,z,base){
 const ri=islandRiverInfo(x,z);if(ri.d>=ri.half+ri.bank)return 0;
 const s=smoothstep(0,1,(ri.d-ri.half)/ri.bank);
 const h=base!==undefined?base:terrainHeight(x,z);
 if(h<=RIVER_FLOOR)return 0;
 return (h-RIVER_FLOOR)*(1-s);
}

// Downtown plateau: a flat urban table blended smoothly into the rolling terrain.
const DT={x0:16,x1:398,z0:-228,z1:44,y:3.2,fade:28};
DT.cx=(DT.x0+DT.x1)/2;DT.cz=(DT.z0+DT.z1)/2;DT.w=DT.x1-DT.x0;DT.d=DT.z1-DT.z0;
function downtownMask(x,z){
 const dx=Math.max(DT.x0-x,x-DT.x1,0),dz=Math.max(DT.z0-z,z-DT.z1,0);
 if(dx===0&&dz===0)return 1;
 const d=Math.hypot(dx,dz);return d>=DT.fade?0:1-smoothstep(0,DT.fade,d);
}
function isDowntown(x,z){return x>DT.x0-2&&x<DT.x1+2&&z>DT.z0-2&&z<DT.z1+2;}
function baseHeight(x,z){const h=terrainHeight(x,z);const m=downtownMask(x,z);return m>0?h*(1-m)+DT.y*m:h;}
let islandRoadGradeActive=false;
function islandRawGroundHeight(x,z){
 const b=baseHeight(x,z),dm=downtownMask(x,z);
 return b-riverCarve(x,z,b)+fbm(x*.11,z*.11,4)*.16*(1-dm);
}
function islandGroundHeight(x,z){
 const b=islandRawGroundHeight(x,z);
 if(!islandRoadGradeActive)return b;
 const q=islandRoadQuery(x,z);
 const core=roadWidth/2+ISLAND_GRADE_CORE_PAD,reach=core+ISLAND_GRADE_FEATHER;
 if(q.dist>=reach)return b;
 // Bridge decks span the river / sea untouched; embankment ramps grade the ground to meet them.
 const bridgeFade=1-smoothstep(.55,.95,q.bridgeW);
 if(bridgeFade<=0)return b;
 const w=(1-smoothstep(core,reach,q.dist))*bridgeFade;
 return b+((q.y-ROAD_TERRAIN_SINK)-b)*w;
}
function groundHeight(x,z){return activeMapId==='la'&&LA?LA.groundHeight(x,z):islandGroundHeight(x,z);}

// Procedural ground detail: tileable meadow/soil albedo plus matching normal & roughness maps.
// Multi-scale tonal mottling, thousands of fine blade strokes, dry stalks, pebbles and wildflower specks
// keep the terrain from reading as a flat vertex-coloured mesh up close while still tiling invisibly.
function makeGroundDetailTexture(){
 const S=isMobile?256:512,rng=seeded(9917),ctxScale=S/256;
 return canvasTex(S,S,(ctx)=>{
  const img=ctx.createImageData(S,S),d=img.data;
  for(let y=0;y<S;y++)for(let x=0;x<S;x++){
   const u=x/S,v=y/S;
   const low=tileFbm(u,v,4,9917,4)-.5,mid=tileFbm(u,v,13,4421,3)-.5,fine=tileNoise(u,v,96,7717)-.5;
   const tone=low*.36+mid*.22+fine*.10;
   const soil=clamp((tileFbm(u,v,3,1201,3)-.46)*3.0,0,1);
   const i=(y*S+x)*4;
   d[i]=clamp(151+tone*126+soil*17,0,255);
   d[i+1]=clamp(158+tone*120+soil*6,0,255);
   d[i+2]=clamp(138+tone*104-soil*11,0,255);
   d[i+3]=255;
  }
  ctx.putImageData(img,0,0);
  ctx.save();ctx.scale(ctxScale,ctxScale);
  // soft tonal patches (small scale so tiling stays invisible)
  for(let i=0;i<80;i++){
   const x=rng()*256,y=rng()*256,r=7+rng()*23;
   const gr=ctx.createRadialGradient(x,y,0,x,y,r);
   const dark=rng()<.5;
   gr.addColorStop(0,dark?'rgba(78,92,68,.22)':'rgba(214,220,180,.20)');gr.addColorStop(1,'rgba(0,0,0,0)');
   ctx.fillStyle=gr;ctx.fillRect(x-r,y-r,r*2,r*2);
  }
  // mossy / bare-earth micro patches
  for(let i=0;i<110;i++){
   const x=rng()*256,y=rng()*256,r=2+rng()*5;
   ctx.fillStyle=rng()<.5?`rgba(102,114,74,${.10+rng()*.12})`:`rgba(176,162,124,${.08+rng()*.10})`;
   ctx.beginPath();ctx.ellipse(x,y,r,r*(.5+rng()*.6),rng()*3.1,0,Math.PI*2);ctx.fill();
  }
  // thousands of tiny grass-blade strokes with occasional sun-bleached tips
  for(let i=0;i<9800;i++){
   const x=rng()*256,y=rng()*256,len=1.1+rng()*4.4,ang=(rng()-.5)*1.25;
   const v=Math.floor(88+rng()*152),dry=rng()<.10;
   ctx.strokeStyle=dry?`rgba(${v+18},${v+6},${Math.floor(v*.66)},${.16+rng()*.26})`:`rgba(${Math.floor(v*.84)},${v},${Math.floor(v*.68)},${.15+rng()*.32})`;
   ctx.lineWidth=.55+rng()*.95;
   ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+Math.sin(ang)*len*.55,y-len);ctx.stroke();
  }
  // seed heads, clover dots & tiny pebbles for crisp near-ground detail
  for(let i=0;i<1500;i++){
   const x=rng()*256,y=rng()*256,v=Math.floor(106+rng()*138),r=rng();
   if(r<.72){ctx.fillStyle=`rgba(${Math.floor(v*.9)},${v},${Math.floor(v*.7)},${.2+rng()*.32})`;ctx.fillRect(x,y,1,1+rng()*2.2);}
   else if(r<.88){ctx.fillStyle=`rgba(${Math.floor(v+18)},${Math.floor(v+10)},${Math.floor(v*.58)},.34)`;ctx.beginPath();ctx.arc(x,y,.7+rng()*.8,0,6.283);ctx.fill();}
   else{const p=Math.floor(132+rng()*64);ctx.fillStyle=`rgba(${p+8},${p+2},${p-10},.42)`;ctx.beginPath();ctx.ellipse(x,y,1.2+rng()*1.8,1+rng()*1.2,rng()*3,0,6.283);ctx.fill();}
  }
  ctx.restore();
 });
}
const groundNormalTex=normalTexFromHeight(isMobile?128:256,isMobile?128:256,(x,y,w,h)=>{
 const u=(x+.5)/w,v=(y+.5)/h;
 return tileFbm(u,v,11,331,4)*.6+tileFbm(u,v,34,557,3)*.3+tileNoise(u,v,92,991)*.16;
},2.35);
const groundRoughTex=roughTexFromFn(isMobile?128:256,isMobile?128:256,(x,y,w,h)=>{
 const u=(x+.5)/w,v=(y+.5)/h;
 return .88+(tileFbm(u,v,9,271,3)-.5)*.17+(tileNoise(u,v,64,733)-.5)*.06;
});

// Procedural tiling water normals used by both the ocean Water and the flowing river shader.
// Built from isotropic tileable noise octaves instead of a handful of fixed sinusoids: the old
// directional wave train reflected as obvious parallel stripes across the bay at grazing angles,
// while this organic spectrum keeps highlights broken into soft irregular sparkles from every shore.
function makeWaterNormalTexture(){
 const S=256,h=new Float32Array(S*S);
 for(let y=0;y<S;y++)for(let x=0;x<S;x++){
  const u=x/S,v=y/S;
  // swell + chop + fine ripples, each octave rotated so no single wave direction dominates
  const swell=tileFbm(u,v,4,211,4)-.5;
  const chop=tileFbm(u,v,9,337,3)-.5;
  const cross=tileFbm(v,u,7,419,3)-.5;
  const fine=tileNoise(u,v,34,571)-.5;
  h[y*S+x]=swell*1.0+chop*.62+cross*.42+fine*.18;
 }
 return canvasTex(S,S,(ctx)=>{
  const img=ctx.createImageData(S,S);
  for(let y=0;y<S;y++)for(let x=0;x<S;x++){
   const hl=h[y*S+(x+S-1)%S],hr=h[y*S+(x+1)%S],hd=h[((y+S-1)%S)*S+x],hu=h[((y+1)%S)*S+x];
   let nx=(hl-hr)*34,ny=(hd-hu)*34,nz=1;const l=Math.hypot(nx,ny,nz);nx/=l;ny/=l;nz/=l;
   const i=(y*S+x)*4;img.data[i]=(nx*.5+.5)*255;img.data[i+1]=(ny*.5+.5)*255;img.data[i+2]=(nz*.5+.5)*255;img.data[i+3]=255;
  }
  ctx.putImageData(img,0,0);
 },false);
}

const COL_BED=new THREE.Color(0x4c5a4a),COL_WET=new THREE.Color(0xc8b186),COL_SAND=new THREE.Color(0xe0cc9c),
 COL_GRASS_A=new THREE.Color(0x88a04f),COL_GRASS_B=new THREE.Color(0x4c7138),COL_GRASS_C=new THREE.Color(0x9aa05b),
 COL_ROCK_A=new THREE.Color(0x9a927c),COL_ROCK_B=new THREE.Color(0x716c5e),COL_PEBBLE=new THREE.Color(0xa89776),COL_T=new THREE.Color(),COL_T2=new THREE.Color();
// Warm beach sand is baked over the green ground detail texture, so its vertex colour is lifted above white.
const COL_BEACH_DRY=new THREE.Color().setRGB(2.28,1.98,1.62),COL_BEACH_WET=new THREE.Color().setRGB(1.38,1.14,.88);
// Shared by terrain colouring and surface physics so the sand you see is the sand the tyres feel.
function islandBeachAmount(x,z,h){
 const r=Math.sqrt((x/islandRx)**2+(z/islandRz)**2);
 const outer=smoothstep(.70,.82,r);
 if(outer<=0)return 0;
 return outer*(1-smoothstep(seaLevel+1.25,seaLevel+2.45,h));
}
function beachAmount(x,z,h){return activeMapId==='la'&&LA?LA.beachAmount(x,z,h):islandBeachAmount(x,z,h);}
const groundDetailTex=makeGroundDetailTexture();groundDetailTex.repeat.set(240,206);
groundNormalTex.repeat.set(240,206);groundRoughTex.repeat.set(240,206);
const terrainMat=new THREE.MeshStandardMaterial({color:0xffffff,map:groundDetailTex,normalMap:groundNormalTex,normalScale:new THREE.Vector2(.9,.9),roughnessMap:groundRoughTex,roughness:1,metalness:0,vertexColors:true});
terrainMat.envMapIntensity=.3;
// World-space terrain shading: blends the repeating ground tile with a rotated second octave, layers
// broad sun-bleached / lush patches on top of the per-vertex biome colours, and fades the tile out
// with distance so hillsides and meadows never show a checkerboard grid from the road or the air.
terrainMat.onBeforeCompile=sh=>{
 sh.vertexShader='varying vec3 vTerrainW;\n'+sh.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n vTerrainW=(modelMatrix*vec4(transformed,1.0)).xyz;');
 sh.fragmentShader=`varying vec3 vTerrainW;
 float tgHash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
 float tgNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(tgHash(i),tgHash(i+vec2(1.0,0.0)),f.x),mix(tgHash(i+vec2(0.0,1.0)),tgHash(i+vec2(1.0,1.0)),f.x),f.y);}
`+sh.fragmentShader.replace('#include <map_fragment>',`
 #ifdef USE_MAP
  vec4 tgMapA=texture2D(map,vMapUv);
  vec2 tgUvB=vec2(vMapUv.x*0.214+vMapUv.y*0.183,-vMapUv.x*0.183+vMapUv.y*0.214)+vec2(0.37,0.61);
  vec4 tgMapB=texture2D(map,tgUvB);
  vec3 tgTex=mix(tgMapA.rgb,tgMapB.rgb,0.42)*1.16;
  float tgMacro=tgNoise(vTerrainW.xz*0.021+vec2(3.1,7.7))*0.62+tgNoise(vTerrainW.xz*0.063+vec2(19.3,2.4))*0.38;
  float tgPatch=tgNoise(vTerrainW.xz*0.155+vec2(8.3,1.9));
  vec3 tgTint=mix(vec3(0.84,0.93,0.80),vec3(1.10,1.02,0.84),smoothstep(0.30,0.70,tgMacro));
  tgTint=mix(tgTint,vec3(0.92,1.03,0.84),smoothstep(0.54,0.90,tgPatch)*0.34);
  float tgDist=length(vTerrainW-cameraPosition);
  float tgLod=smoothstep(55.0,430.0,tgDist);
  tgTex=mix(tgTex,vec3(1.05,1.03,0.97),tgLod*0.84);
  diffuseColor.rgb*=tgTex*mix(tgTint,vec3(1.0),tgLod*0.55);
 #endif
`);
};
terrainMat.customProgramCacheKey=()=>'terrain-macro-v1';
const islandRoot=new THREE.Group();islandRoot.name='island-world';scene.add(islandRoot);

// ===== Ocean =====
const waterNormals=makeWaterNormalTexture();
const water=new Water(new THREE.PlaneGeometry(2600,2600),{
 textureWidth:isMobile?256:512,textureHeight:isMobile?256:512,waterNormals,
 sunDirection:SUN_DIR.clone(),sunColor:0xfff2d8,waterColor:0x0f5275,distortionScale:0.9,fog:true,alpha:.96
});
water.rotation.x=-Math.PI/2;water.position.y=seaLevel-.06;water.material.uniforms.size.value=5.5;scene.add(water);

// ===== Flowing river surface (custom water shader with ripples, fresnel sky reflection, sun glints & shoreline foam) =====
const riverUniforms={
 uTime:{value:0},uSunDir:{value:SUN_DIR.clone()},uSunColor:{value:skyUniforms.uSunCol.value.clone()},
 // sky reflection uses the same zenith / mid / horizon colours as the sky dome so water & glass agree
 uZenith:{value:skyUniforms.uZenith.value.clone()},uMid:{value:skyUniforms.uMid.value.clone()},uHorizon:{value:skyUniforms.uHorizon.value.clone()},
 uDeep:{value:new THREE.Color(0x0a3950)},uShallow:{value:new THREE.Color(0x1f748e)},
 uFoam:{value:new THREE.Color(0xeef6f7)},uFogColor:{value:new THREE.Color(FOG_COLOR)},uFogDensity:{value:.00050}
};
const riverWaterMat=new THREE.ShaderMaterial({
 uniforms:riverUniforms,
 vertexShader:`varying vec2 vUv;varying vec3 vW;void main(){vUv=uv;vec4 wp=modelMatrix*vec4(position,1.0);vW=wp.xyz;gl_Position=projectionMatrix*viewMatrix*wp;}`,
 fragmentShader:`
 uniform float uTime;uniform vec3 uSunDir,uSunColor,uZenith,uMid,uHorizon,uDeep,uShallow,uFoam,uFogColor;uniform float uFogDensity;
 varying vec2 vUv;varying vec3 vW;
 float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
 float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),f.x),mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),f.x),f.y);}
 float ripples(vec2 p,float t){return vnoise(p+vec2(0.0,-t*0.55))*0.62+vnoise(p*2.35+vec2(3.1,-t*1.15))*0.28+vnoise(p*0.43+vec2(-1.7,-t*0.22))*0.34;}
 void main(){
  vec3 V=normalize(cameraPosition-vW);
  float edge=abs(vUv.x*2.0-1.0);
  vec2 p=vW.xz*0.115;
  float e=0.32;
  float hC=ripples(p,uTime),hX=ripples(p+vec2(e,0.0),uTime),hZ=ripples(p+vec2(0.0,e),uTime);
  float fine=vnoise(p*4.5+vec2(-uTime*0.6,uTime*0.9))-0.5;
  vec3 N=normalize(vec3(-(hX-hC)/e*0.058+fine*0.02,1.0,-(hZ-hC)/e*0.058-fine*0.02));
  float fres=0.04+0.46*pow(1.0-max(dot(N,V),0.0),5.0);
  vec3 R=reflect(-V,N);R.y=abs(R.y);
  float st1=clamp(R.y/0.26,0.0,1.0);st1=st1*st1*(3.0-2.0*st1);
  float st2=pow(clamp((R.y-0.08)/0.9,0.0,1.0),0.72);
  vec3 sky=mix(uHorizon,uMid,st1);sky=mix(sky,uZenith,st2);
  float sd=max(dot(R,uSunDir),0.0);
  float spec=pow(sd,300.0)*3.0+pow(sd,34.0)*0.16;
  float depth=1.0-smoothstep(0.16,0.52,edge);
  vec3 body=mix(uShallow,uDeep,depth);
  float streak=smoothstep(0.58,0.84,vnoise(vec2(p.x*2.6+7.0,p.y*0.9-uTime*0.75)));
  body=mix(body,uShallow*1.18+vec3(0.015,0.045,0.05),streak*0.24*(1.0-smoothstep(0.42,0.58,edge)));
  body+=(hC-0.5)*vec3(0.03,0.06,0.065);
  vec3 col=mix(body,sky,fres)+uSunColor*spec;
  // foam hugging the shoreline + a few drifting foam lines
  float fn=vnoise(vec2(vW.x*1.35,vW.z*1.35)+vec2(0.0,-uTime*0.8));
  float bank=smoothstep(0.47,0.57,edge)*(1.0-smoothstep(0.60,0.665,edge));
  float foam=bank*smoothstep(0.34,0.70,fn+vnoise(p*3.2+vec2(uTime*0.2,-uTime*0.7))*0.25)*0.64;
  float lines=smoothstep(0.82,0.96,vnoise(vec2(p.x*1.2,p.y*3.2-uTime*0.8)))*bank*0.28;
  col=mix(col,uFoam,clamp(foam+lines,0.0,1.0));
  float alpha=(1.0-smoothstep(0.60,0.665,edge))*smoothstep(0.0,0.012,vUv.y)*smoothstep(1.0,0.985,vUv.y);
  float fogDepth=length(cameraPosition-vW);
  float fogF=1.0-exp(-uFogDensity*uFogDensity*fogDepth*fogDepth);
  col=mix(col,uFogColor,fogF);
  gl_FragColor=vec4(col,alpha*0.95);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
 }`,
 transparent:true,depthWrite:false
});
let riverGeo;
{
 const pos=[],uv=[],idx=[];let acc=0,prev=null;
 for(let i=0;i<=RIVER_N;i++){
  const p=riverPts[i];if(prev)acc+=Math.hypot(p.x-prev.x,p.z-prev.z);prev=p;
  const nx=-p.tz,nz=p.tx,span=p.half+RIVER_BANK,y=seaLevel+.05;
  pos.push(p.x+nx*span,y,p.z+nz*span,p.x-nx*span,y,p.z-nz*span);
  uv.push(0,acc/6,1,acc/6);
  if(i<RIVER_N){const n=i*2;idx.push(n,n+2,n+1,n+1,n+2,n+3);}
 }
 riverGeo=new THREE.BufferGeometry();
 riverGeo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
 riverGeo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
 riverGeo.setIndex(idx);riverGeo.computeVertexNormals();
}
const riverWater=new THREE.Mesh(riverGeo,riverWaterMat);riverWater.renderOrder=2;riverWater.frustumCulled=false;islandRoot.add(riverWater);

// ===== Shared building helpers & materials =====
const staticRoot=new THREE.Group();
islandRoot.add(staticRoot);
const colliders=[];
const occupied=[];
function meshBox(parent,w,h,d,mat,x,y,z,cast=true){const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);m.position.set(x,y,z);m.castShadow=cast;m.receiveShadow=true;parent.add(m);return m;}
function meshCyl(parent,rt,rb,h,seg,mat,x,y,z,cast=true,open=false){const m=new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,seg,1,open),mat);m.position.set(x,y,z);m.castShadow=cast;m.receiveShadow=true;parent.add(m);return m;}
function meshSph(parent,r,seg,mat,x,y,z,cast=true){const m=new THREE.Mesh(new THREE.SphereGeometry(r,seg,Math.max(6,seg-2)),mat);m.position.set(x,y,z);m.castShadow=cast;parent.add(m);return m;}
function isOccupied(x,z,pad=0){for(const o of occupied){if(Math.hypot(x-o.x,z-o.z)<o.r+pad)return true;}return false;}

const concreteMat=new THREE.MeshStandardMaterial({color:0xcdc5b4,roughness:.84,metalness:0,side:THREE.DoubleSide,envMapIntensity:.4,normalMap:DETAIL_N.limestone,normalScale:new THREE.Vector2(.5,.5)});
const concreteDark=new THREE.MeshStandardMaterial({color:0x9d978a,roughness:.9,metalness:0,side:THREE.DoubleSide,normalMap:DETAIL_N.limestone,normalScale:new THREE.Vector2(.45,.45)});
const concreteLight=new THREE.MeshStandardMaterial({color:0xdfd8c8,roughness:.8,metalness:0,normalMap:DETAIL_N.limestone,normalScale:new THREE.Vector2(.38,.38)});
const curbMat=new THREE.MeshStandardMaterial({color:0xd8d2c2,roughness:.7,metalness:.05,normalMap:DETAIL_N.limestone,normalScale:new THREE.Vector2(.34,.34)});
const metalPole=new THREE.MeshStandardMaterial({color:0x2f363b,roughness:.42,metalness:.75,envMapIntensity:1.1});
const globeMat=new THREE.MeshStandardMaterial({color:0xfff6e2,emissive:0xffe9bd,emissiveIntensity:1.9,roughness:.25,metalness:0});
const lampHeadMat=new THREE.MeshStandardMaterial({color:0x3a4045,emissive:0xffe6b4,emissiveIntensity:1.25,roughness:.5,metalness:.4});

// ===== Ring road: elevations, bridges, textured asphalt =====
const ROAD_TERRAIN_SINK=.11;
const roadWp=[[-20,275],[-132,260],[-238,208],[-306,115],[-338,0],[-332,-135],[-295,-245],[-225,-325],[-125,-372],[-10,-392],[115,-388],[225,-372],[310,-332],[370,-275],[398,-205],[404,-135],[408,-55],[410,30],[398,110],[368,180],[315,235],[220,260],[110,270],[0,272]];
const route=new THREE.CatmullRomCurve3(roadWp.map(([x,z])=>new THREE.Vector3(x,0,z)),true,'catmullrom',.5);
const ROAD_N=260,roadWidth=9;
// Terrain grid spacing + margin: guarantees every triangle touching the carriageway is flat.
const ISLAND_GRADE_CORE_PAD=Math.max(islandRx*2.15/260,islandRz*2.15/230)+1.1;
const ISLAND_GRADE_FEATHER=11.5;
const ROAD_SAMPLES=[],BRIDGE_SPANS=[];
{
 const pts=[];
 for(let i=0;i<ROAD_N;i++){
  const p=route.getPointAt(i/ROAD_N),t=route.getTangentAt(i/ROAD_N);const l=Math.hypot(t.x,t.z)||1;
  pts.push({x:p.x,z:p.z,tx:t.x/l,tz:t.z/l,sx:-t.z/l,sz:t.x/l});
 }
 const core=new Array(ROAD_N).fill(false);
 for(let i=0;i<ROAD_N;i++){const ri=riverInfo(pts[i].x,pts[i].z);core[i]=ri.d<ri.half+11.0;}
 let cur=null;
 for(let i=0;i<ROAD_N;i++){if(core[i]){if(!cur){cur={a:i,b:i};BRIDGE_SPANS.push(cur);}else cur.b=i;}else cur=null;}
 if(BRIDGE_SPANS.length>1&&BRIDGE_SPANS[0].a===0&&BRIDGE_SPANS[BRIDGE_SPANS.length-1].b===ROAD_N-1){const last=BRIDGE_SPANS.pop();BRIDGE_SPANS[0]={a:last.a-ROAD_N,b:BRIDGE_SPANS[0].b};}
 const baseY=pts.map(s=>islandRawGroundHeight(s.x,s.z)+.16);
 // Gentle longitudinal low-pass keeps the ribbon's undulation continuous across terrain samples.
 for(let pass=0;pass<2;pass++){
  const src=baseY.slice();
  for(let i=0;i<ROAD_N;i++)baseY[i]=src[(i-1+ROAD_N)%ROAD_N]*.22+src[i]*.56+src[(i+1)%ROAD_N]*.22;
 }
 const w=new Array(ROAD_N).fill(0),deckY=new Array(ROAD_N).fill(0);
 const DECK_BASE=seaLevel+5.05,ARCH=.7,RAMP=5;
 for(const sp of BRIDGE_SPANS){
  const len=sp.b-sp.a,mid=(sp.a+sp.b)/2;
  for(let i=sp.a-RAMP;i<=sp.b+RAMP;i++){
   const ii=((i%ROAD_N)+ROAD_N)%ROAD_N;
   let ww,dy;
   if(i>=sp.a&&i<=sp.b){ww=1;const u=(i-mid)/(len/2||1);dy=DECK_BASE+ARCH*(1-u*u);}
   else{const out=i<sp.a?sp.a-i:i-sp.b;const uu=1-out/RAMP;ww=uu*uu*(3-2*uu);dy=DECK_BASE;}
   if(ww>=w[ii]){w[ii]=ww;deckY[ii]=dy;}
  }
 }
 for(let i=0;i<ROAD_N;i++){const s=pts[i];s.y=baseY[i]*(1-w[i])+deckY[i]*w[i];s.bridgeW=w[i];s.core=core[i];ROAD_SAMPLES.push(s);}
}

// Terrain is built after the road so its vertices can be graded to the carriageway profile.
// The terrain mesh is coarse (≈4.5 m cells), so the flat core extends one full cell past the
// asphalt edges and then feathers back into the natural slopes: no gaps, no buried tarmac.
islandRoadGradeActive=true;
const terrainGeo=new THREE.PlaneGeometry(islandRx*2.15,islandRz*2.15,260,230);terrainGeo.rotateX(-Math.PI/2);
{
 const pos=terrainGeo.attributes.position,col=new Float32Array(pos.count*3);
 for(let i=0;i<pos.count;i++){
  const x=pos.getX(i),z=pos.getZ(i);
  const bh=baseHeight(x,z),carve=riverCarve(x,z,bh),dm=downtownMask(x,z);
  pos.setY(i,islandGroundHeight(x,z));
  const c=COL_T,t=clamp((bh-seaLevel)/8.6,0,1);
  if(bh<seaLevel+.1)c.copy(COL_BED);
  else{
   if(t<.24)c.copy(COL_WET).lerp(COL_SAND,clamp(t/.10,0,1)).lerp(COL_GRASS_A,clamp((t-.13)/.11,0,1)*.8);
   else{
    const p1=snoise(x*.043+2.3,z*.043-1.7)*.5+.5,p2=snoise(x*.15-4.1,z*.15+2.6)*.5+.5;
    c.copy(COL_GRASS_B).lerp(COL_GRASS_A,clamp(.22+.58*p1+(t-.24)*.4,0,1));
    c.lerp(COL_GRASS_C,smoothstep(.6,.92,p2)*.42);
    if(x>70&&z<80)c.multiplyScalar(1.04+.05*p1); // sun-warmed eastern meadows
    const rockT=smoothstep(.80,.99,t+(p2-.5)*.08);
    if(rockT>0)c.lerp(COL_T2.copy(COL_ROCK_A).lerp(COL_ROCK_B,p2),rockT*.72);
   }
   if(bh<seaLevel+.6)c.lerp(COL_WET,clamp((seaLevel+.6-bh)/.5,0,1)*.7);
   const ri=riverInfo(x,z),bankT=1-clamp((ri.d-ri.half)/ri.bank,0,1);
   if(bankT>0)c.lerp(COL_PEBBLE,clamp(bankT*bankT*1.15,0,1)*.52);
   if(dm>.02)c.lerp(COL_GRASS_A,dm*.30);
   const beach=beachAmount(x,z,bh);
   if(beach>0){
    const wet=1-smoothstep(seaLevel+.15,seaLevel+.85,bh);
    COL_T2.copy(COL_BEACH_DRY).lerp(COL_BEACH_WET,wet);
    c.lerp(COL_T2,clamp(beach*1.08,0,1));
   }
  }
  c.multiplyScalar(.9+.18*snoise(x*2.7,z*3.1));
  col[i*3]=c.r;col[i*3+1]=c.g;col[i*3+2]=c.b;
 }
 terrainGeo.setAttribute('color',new THREE.Float32BufferAttribute(col,3));
 terrainGeo.computeVertexNormals();
}
const terrain=new THREE.Mesh(terrainGeo,terrainMat);terrain.receiveShadow=true;terrain.name='island terrain';islandRoot.add(terrain);
function nearestRoadIdx(x,z){
 let best=1e9,bi=0;
 for(let i=0;i<ROAD_N;i++){const s=ROAD_SAMPLES[i];const dx=x-s.x,dz=z-s.z;const d=dx*dx+dz*dz;if(d<best){best=d;bi=i;}}
 return {i:bi,d:Math.sqrt(best)};
}
function roadDist(x,z){return nearestRoadIdx(x,z).d;}
function islandRoadQuery(x,z){
 const {i:bi}=nearestRoadIdx(x,z);
 let best={dist:1e9,lat:0,core:false,bridgeW:0,y:ROAD_SAMPLES[bi].y,i:bi,cx:x,cz:z,tx:0,tz:1,sx:-1,sz:0};
 for(const a of [(bi-1+ROAD_N)%ROAD_N,bi]){
  const A=ROAD_SAMPLES[a],B=ROAD_SAMPLES[(a+1)%ROAD_N];
  const ex=B.x-A.x,ez=B.z-A.z,l2=ex*ex+ez*ez||1;
  const t=clamp(((x-A.x)*ex+(z-A.z)*ez)/l2,0,1);
  const cx=A.x+ex*t,cz=A.z+ez*t,dx=x-cx,dz=z-cz,d=Math.hypot(dx,dz);
  if(d<best.dist){
   const sx=mix(A.sx,B.sx,t),sz=mix(A.sz,B.sz,t),sl=Math.hypot(sx,sz)||1;
   best={dist:d,i:a,t,cx,cz,tx:mix(A.tx,B.tx,t),tz:mix(A.tz,B.tz,t),sx:sx/sl,sz:sz/sl,
    y:mix(A.y,B.y,t),lat:dx*(sx/sl)+dz*(sz/sl),core:A.core||B.core,bridgeW:mix(A.bridgeW,B.bridgeW,t)};
  }
 }
 return best;
}
function roadQuery(x,z,refY){return activeMapId==='la'&&LA?LA.roadQuery(x,z,refY):islandRoadQuery(x,z);}
const CITY_EW_Z=[-214,-188,-160,-132,-104,-68,-40,-12,16];
function coastalWalkZone(x,z,q){
 if(q.bridgeW>.04)return false;
 if(q.dist<=roadWidth/2+.55||q.dist>roadWidth/2+2.85)return false;
 if(x>330){for(const zc of CITY_EW_Z)if(Math.abs(z-zc)<11.5)return false;}
 return true;
}
// Paved city avenues inside the downtown grid: real asphalt for physics, skid marks and engine/tyre sound.
function cityStreetAt(x,z){
 if(typeof CITY==='undefined'||x<17.3||x>418||z<DT.z0-1||z>DT.z1+1)return null;
 for(const s of CITY.ew)if(Math.abs(z-s.c)<=s.w/2+.22&&x<=Math.max(CITY.eastEnd,s.x1||CITY.eastEnd)+.5)return {y:CITY_Y+.03,axis:'ew',w:s.w};
 for(const s of CITY.ns)if(Math.abs(x-s.c)<=s.w/2+.22&&z>=DT.z0-.4&&z<=DT.z1+.4)return {y:CITY_Y+.03,axis:'ns',w:s.w};
 return null;
}
function islandSurfaceInfo(x,z){
 const q=islandRoadQuery(x,z);
 const onRoad=q.dist<roadWidth/2+.55;
 if(onRoad)return {y:q.y,onRoad:true,q,ground:islandGroundHeight(x,z)};
 const street=cityStreetAt(x,z);
 if(street)return {y:street.y,onRoad:true,q,cityStreet:street,ground:islandGroundHeight(x,z)};
 if(coastalWalkZone(x,z,q))return {y:q.y+.15,onRoad:false,walk:true,q,ground:islandGroundHeight(x,z)};
 const slab=citySlabHeight(x,z);
 return {y:slab!==null?slab:islandGroundHeight(x,z),onRoad:false,q,slab:slab!==null,ground:islandGroundHeight(x,z)};
}
function surfaceInfo(x,z,refY){return activeMapId==='la'&&LA?LA.surfaceInfo(x,z,refY):islandSurfaceInfo(x,z);}

function makeRoadTexture(){
 const t=canvasTex(256,512,(g,w,h)=>{
  paintAggregateBase(g,w,h,[84,88,92],15,4471);
  const rng=seeded(4471);
  for(const cx of [w*.27,w*.73]){const gr=g.createLinearGradient(cx-28,0,cx+28,0);gr.addColorStop(0,'rgba(18,20,22,0)');gr.addColorStop(.5,'rgba(18,20,22,.22)');gr.addColorStop(1,'rgba(18,20,22,0)');g.fillStyle=gr;g.fillRect(cx-28,0,56,h);}
  g.strokeStyle='rgba(22,24,25,.27)';g.lineWidth=.9;
  for(let i=0;i<5;i++){g.beginPath();let x=rng()*w,y=rng()*h;g.moveTo(x,y);for(let k=0;k<4;k++){x+=(rng()-.5)*26;y+=rng()*26;g.lineTo(x,y);}g.stroke();}
  g.fillStyle='rgba(224,220,204,.86)';g.fillRect(w*.05,0,w*.028,h);g.fillRect(w*.922,0,w*.028,h);
  g.fillStyle='rgba(235,224,190,.92)';
  g.fillRect(w*.486,26,w*.028,112);g.fillRect(w*.486,282,w*.028,112);
  // subtle wear across painted lines so they feel inlaid rather than flat decals
  const wr=seeded(8123);
  for(let i=0;i<260;i++){const x=wr()*w,y=wr()*h;if(x<w*.09||x>w*.91||(x>w*.47&&x<w*.53)){g.fillStyle=`rgba(58,62,65,${.18+wr()*.36})`;g.fillRect(x,y,1+wr()*2.2,1+wr()*3.4);}}
 });
 t.wrapS=THREE.ClampToEdgeWrapping;t.anisotropy=Math.min(16,MAX_ANISO);
 return t;
}
// Shared asphalt micro-relief & roughness for the coastal road and island grid streets.
const islandAsphaltN=normalTexFromHeight(isMobile?64:128,isMobile?64:128,(x,y,w,h)=>{
 const u=(x+.5)/w,v=(y+.5)/h;
 const agg=tileNoise(u,v,42,1.7);
 const bump=tileFbm(u,v,5,4.2,3);
 const crack=Math.abs(tileFbm(u,v,4,8.9,2)-.5)<.014?-.9:0;
 return agg*.30+bump*.52+crack;
},2.3);
islandAsphaltN.wrapS=THREE.ClampToEdgeWrapping;islandAsphaltN.anisotropy=Math.min(16,MAX_ANISO);
const islandAsphaltR=roughTexFromFn(isMobile?64:128,isMobile?64:128,(x,y,w,h)=>{
 const u=(x+.5)/w,v=(y+.5)/h;
 const n=tileFbm(u,v,9,2.3,3),patch=tileNoise(u,v,3,6.1);
 // wheel tracks are polished slightly smoother than the grainy paved shoulders, but tarmac stays
 // a satin dielectric instead of a wet mirror so details read under strong sun
 const track=Math.min(Math.abs(u-.27),Math.abs(u-.73));
 return .90+(n-.5)*.10-(patch>.64?.04:0)-(track<.075?.04:0);
});
islandAsphaltR.wrapS=THREE.ClampToEdgeWrapping;
const roadMat=new THREE.MeshStandardMaterial({map:makeRoadTexture(),normalMap:islandAsphaltN,normalScale:new THREE.Vector2(.86,.86),roughnessMap:islandAsphaltR,roughness:1,metalness:.03,envMapIntensity:.28});
{
 const pos=[],uv=[],idx=[];let acc=0;const hw=roadWidth/2;
 for(let i=0;i<=ROAD_N;i++){
  const s=ROAD_SAMPLES[i%ROAD_N];
  if(i>0){const p=ROAD_SAMPLES[(i-1)%ROAD_N];acc+=Math.hypot(s.x-p.x,s.z-p.z);}
  pos.push(s.x-s.sx*hw,s.y,s.z-s.sz*hw,s.x+s.sx*hw,s.y,s.z+s.sz*hw);
  uv.push(0,acc/26,1,acc/26);
  if(i<ROAD_N){const n=i*2;idx.push(n,n+1,n+2,n+2,n+1,n+3);}
 }
 const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geo.setIndex(idx);geo.computeVertexNormals();
 const road=new THREE.Mesh(geo,roadMat);road.receiveShadow=true;road.name='coastal road';islandRoot.add(road);
 for(const side of [-1,1]){
  const pts=[];for(let i=0;i<ROAD_N;i++){const s=ROAD_SAMPLES[i];const lat=side*(hw+.1);pts.push(new THREE.Vector3(s.x+s.sx*lat,s.y+.035,s.z+s.sz*lat));}
  const tube=new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts,true),ROAD_N,.085,5,true),curbMat);tube.castShadow=false;tube.receiveShadow=true;islandRoot.add(tube);
 }
}

function addStreetLamp(x,y,z,yaw,style){
 const g=new THREE.Group();g.position.set(x,y,z);g.rotation.y=yaw;staticRoot.add(g);
 if(style==='classic'){
  meshBox(g,.5,.62,.5,concreteLight,0,.31,0);
  meshBox(g,.36,.18,.36,metalPole,0,.7,0);
  meshCyl(g,.065,.13,3.1,8,metalPole,0,2.32,0);
  meshSph(g,.36,14,globeMat,0,4.18,0);
  meshCyl(g,.02,.24,.28,8,metalPole,0,4.64,0);
  meshCyl(g,.015,.06,.22,6,metalPole,0,4.86,0);
 }else{
  meshCyl(g,.2,.28,.5,8,metalPole,0,.25,0);
  meshCyl(g,.07,.12,5.5,8,metalPole,0,3.0,0);
  meshBox(g,.09,.09,2.0,metalPole,0,5.72,.92);
  meshBox(g,.26,.1,.66,lampHeadMat,0,5.68,1.95);
 }
}
function ribbonBox(i0,i1,lateral,halfW,baseOff,height,mat,cast=true){
 const verts=[],uv=[];
 const station=i=>{
  const s=ROAD_SAMPLES[((i%ROAD_N)+ROAD_N)%ROAD_N];const cx=s.x+s.sx*lateral,cz=s.z+s.sz*lateral,ox=s.sx*halfW,oz=s.sz*halfW;
  const yb=s.y+baseOff,yt=yb+height;
  return [{x:cx+ox,y:yb,z:cz+oz},{x:cx+ox,y:yt,z:cz+oz},{x:cx-ox,y:yt,z:cz-oz},{x:cx-ox,y:yb,z:cz-oz}];
 };
 for(let i=i0;i<i1;i++){
  const A=station(i),B=station(i+1);
  for(const q of [[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]]){
   for(const idx of [q[0],q[1],q[2],q[0],q[2],q[3]]){const p=idx<4?A[idx]:B[idx-4];verts.push(p.x,p.y,p.z);uv.push(0,0);}
  }
 }
 const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(verts,3));geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geo.computeVertexNormals();
 const m=new THREE.Mesh(geo,mat);m.castShadow=cast;m.receiveShadow=true;return m;
}
const RS=i=>ROAD_SAMPLES[((i%ROAD_N)+ROAD_N)%ROAD_N];
function buildBridge(sp){
 const {a,b}=sp,mid=Math.round((a+b)/2),sMid=RS(mid);
 for(const side of [-1,1]){
  staticRoot.add(ribbonBox(a-1,b+1,side*(roadWidth/2+.38),.34,-1.15,1.25,concreteMat));
  staticRoot.add(ribbonBox(a-1,b+1,side*(roadWidth/2+.42),.24,.08,.96,concreteLight));
  staticRoot.add(ribbonBox(a-1,b+1,side*(roadWidth/2+.42),.3,1.0,.14,concreteMat));
  for(let i=a;i<=b;i+=2){
   const s=RS(i),px=s.x+s.sx*side*(roadWidth/2+.46),pz=s.z+s.sz*side*(roadWidth/2+.46);
   const pil=meshBox(staticRoot,.64,1.22,.42,concreteMat,px,s.y+.62,pz);pil.rotation.y=Math.atan2(s.tx,s.tz);
  }
 }
 const deckBottom=sMid.y-1.08,springDrop=deckBottom-(seaLevel+.55);
 for(const off of [-1.7,0,1.7]){
  const pts=[];
  for(let k=0;k<=16;k++){
   const u=k/16,lat=-5.9+11.8*u,y=deckBottom-springDrop*(1-Math.sin(Math.PI*u));
   pts.push(new THREE.Vector3(sMid.x+sMid.sx*lat+sMid.tx*off,y,sMid.z+sMid.sz*lat+sMid.tz*off));
  }
  const tube=new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts),24,.42,7,false),concreteDark);
  tube.castShadow=true;tube.receiveShadow=true;staticRoot.add(tube);
 }
 for(const lat of [-3.4,-1.15,1.15,3.4]){
  const u=(lat+5.9)/11.8,yArch=deckBottom-springDrop*(1-Math.sin(Math.PI*u));
  for(const off of [-1.7,1.7]){
   const px=sMid.x+sMid.sx*lat+sMid.tx*off,pz=sMid.z+sMid.sz*lat+sMid.tz*off;
   meshBox(staticRoot,.42,Math.max(.15,deckBottom-yArch),.42,concreteDark,px,(deckBottom+yArch)/2,pz);
  }
 }
 for(const side of [-1,1]){
  const lat=side*6.2,px=sMid.x+sMid.sx*lat,pz=sMid.z+sMid.sz*lat,gy=groundHeight(px,pz);
  const hgt=Math.max(.5,sMid.y-1.0-gy);
  const pier=meshBox(staticRoot,1.5,hgt,1.9,concreteDark,px,(sMid.y-1.0+gy)/2,pz);pier.rotation.y=Math.atan2(sMid.tx,sMid.tz);
 }
 for(const idx of [a-1,b+1])for(const side of [-1,1]){
  const s=RS(idx),lat=side*(roadWidth/2+.55);
  addStreetLamp(s.x+s.sx*lat,s.y+.18,s.z+s.sz*lat,0,'classic');
 }
}
for(const sp of BRIDGE_SPANS)buildBridge(sp);

// Street lamps along the ring road
for(let i=6;i<ROAD_N;i+=9){
 const s=ROAD_SAMPLES[i];if(s.bridgeW>.03)continue;
 const side=(Math.floor(i/9)%2===0)?1:-1,lat=side*(roadWidth/2+2.1);
 const lx=s.x+s.sx*lat,lz=s.z+s.sz*lat;
 if(isDowntown(lx,lz))continue;
 const ly=s.y+.16;
 addStreetLamp(lx,ly,lz,Math.atan2(-side*s.sx,-side*s.sz),'modern');
 colliders.push({type:'circle',x:lx,z:lz,r:.34});
}

// ===== Coastal village (low-rise houses around the island) =====
const buildingColors=[0xd8ccb2,0xcbb99d,0xe3dccb,0xbca98f,0xd4c5ab];
const wallMats=buildingColors.map(color=>{const m=new THREE.MeshStandardMaterial({color,normalMap:DETAIL_N.stucco,normalScale:new THREE.Vector2(.72,.72),roughness:.88,envMapIntensity:.3});m.name='village-wall';return m;});
const roofMats=[0x8a5a48,0x9e6b50,0x776d5d].map(color=>{const m=new THREE.MeshStandardMaterial({color,normalMap:DETAIL_N.rooftile,normalScale:new THREE.Vector2(.95,.95),roughness:.82,envMapIntensity:.26});m.name='village-roof';return m;});
const windowMat=new THREE.MeshStandardMaterial({color:0x3c5960,roughness:.14,metalness:.62,emissive:0x162a30,emissiveIntensity:.16,envMapIntensity:1.15});windowMat.name='village-window';
const trimMat=new THREE.MeshStandardMaterial({color:0xeee4d0,normalMap:DETAIL_N.limestone,normalScale:new THREE.Vector2(.55,.55),roughness:.85});trimMat.name='trim';
const frameMat=new THREE.MeshStandardMaterial({color:0xf5eee2,normalMap:DETAIL_N.wood,normalScale:new THREE.Vector2(.36,.36),roughness:.7});frameMat.name='frame';
const shutterMat=new THREE.MeshStandardMaterial({color:0x4d6b70,normalMap:DETAIL_N.wood,normalScale:new THREE.Vector2(.62,.62),roughness:.65});shutterMat.name='shutter';
const awningMats=[0x9b4a3c,0x3f6a70,0xc49a5b,0x5d7b58].map(color=>{const m=new THREE.MeshStandardMaterial({color,normalMap:DETAIL_N.fabric,normalScale:new THREE.Vector2(.46,.46),roughness:.8});m.name='awning';return m;});
const lampMat=new THREE.MeshStandardMaterial({color:0xfff0c8,emissive:0xffe2a0,emissiveIntensity:2.3,roughness:.4});lampMat.name='lantern';
const metalMat=new THREE.MeshStandardMaterial({color:0x8d8f8a,metalness:.8,roughness:.3,envMapIntensity:1.1});metalMat.name='metal';
let villageCount=0;
{
 const gWinF=new THREE.BoxGeometry(1.3,1.3,.07),gWinB=new THREE.BoxGeometry(1.04,1.04,.09),gWinBs=new THREE.BoxGeometry(.09,1.04,1.04),gShutter=new THREE.BoxGeometry(.13,1.12,.06);
 let attempts=0;
 while(villageCount<48&&attempts<3600){
  attempts++;
  const x=(rand()-.5)*islandRx*1.35,z=(rand()-.5)*islandRz*1.35;
  if((x/islandRx)**2+(z/islandRz)**2>.57)continue;
  if(roadDist(x,z)<18)continue;
  const ri=riverInfo(x,z);if(ri.d<ri.half+ri.bank+8)continue;
  if(x>DT.x0-14&&x<DT.x1+14&&z>DT.z0-14&&z<DT.z1+14)continue;
  const y=groundHeight(x,z);if(y<seaLevel+1.6||beachAmount(x,z,y)>.3)continue;
  const w=5+rand()*5,d=5+rand()*6,floors=1+Math.floor(rand()*3),h=floors*(2.5+rand()*.28);
  if(isOccupied(x,z,7))continue;
  const ry=rand()*Math.PI*2,g=new THREE.Group();g.position.set(x,y,z);g.rotation.y=ry;staticRoot.add(g);
  const wallMat=wallMats[Math.floor(rand()*wallMats.length)];
  const wall=meshBox(g,w,h,d,wallMat,0,h/2+.18,0);
  const roof=meshBox(g,w+.5,.28,d+.5,roofMats[Math.floor(rand()*roofMats.length)],0,h+.34,0);
  meshBox(g,w+.35,.35,d+.35,trimMat,0,.2,0);
  const pH=.42,pT=.22,pY=h+.28+pH/2;
  for(const s of [-1,1]){
   meshBox(g,w+.5,pH,pT,trimMat,0,pY,s*(d/2+.15));
   meshBox(g,pT,pH,d+.5,trimMat,s*(w/2+.15),pY,0);
  }
  if(rand()<.65){const chH=1.1+rand()*.9;meshBox(g,.7+rand()*.3,chH,.7+rand()*.3,wallMat,(rand()-.5)*w*.5,h+.34+chH/2,(rand()-.5)*d*.5);}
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
  meshBox(g,1.06,2.0,.08,frameMat,0,1.22,d/2+.03);
  meshBox(g,.82,1.75,.11,trimMat,0,1.08,d/2+.075);
  meshSph(g,.055,8,metalMat,.3,1.15,d/2+.14);
  const aw=meshBox(g,1.7,.09,1.0,awningMats[Math.floor(rand()*awningMats.length)],0,2.3,d/2+.5);aw.rotation.x=.24;
  meshBox(g,.16,.22,.1,lampMat,.85,2.05,d/2+.08,false);
  if(floors>=2){
   const bw=w*.52,bd=1.15,by=2.6;
   meshBox(g,bw,.14,bd,trimMat,0,by,d/2+bd/2);
   meshBox(g,bw,.07,.07,trimMat,0,by+.95,d/2+bd);
   for(const bx of [-bw/2,-bw/6,bw/6,bw/2])meshBox(g,.05,.88,.05,trimMat,bx,by+.5,d/2+bd);
   for(const bx of [-bw/2,bw/2])meshBox(g,.06,.07,bd,trimMat,bx,by+.95,d/2+bd/2);
  }
  const rr=Math.hypot(w/2,d/2)+.5;
  colliders.push({type:'box',x,z,hw:w/2+.28,hd:d/2+.28,rot:ry});
  occupied.push({x,z,r:rr+1.5});
  villageCount++;
 }
}

// ===== Collider helpers & shared street materials =====
function addColliderBox(x,z,hw,hd,rot=0){colliders.push({type:'box',x,z,hw,hd,rot});}
function addColliderCircle(x,z,r){colliders.push({type:'circle',x,z,r});}
const benchWoodMat=new THREE.MeshStandardMaterial({color:0x80593a,normalMap:DETAIL_N.wood,normalScale:new THREE.Vector2(.65,.65),roughness:.82,metalness:0,envMapIntensity:.25});benchWoodMat.name='bench-wood';
const hedgeMat=new THREE.MeshStandardMaterial({color:0x4d6a34,normalMap:DETAIL_N.foliage,normalScale:new THREE.Vector2(.8,.8),roughness:.94,metalness:0,envMapIntensity:.2});hedgeMat.name='hedge';
const flowerMats=[0xe8a0b0,0xf2d06a,0xd96a5a,0xf4f0e2].map(c=>new THREE.MeshStandardMaterial({color:c,roughness:.7}));

// ===== Palm trees (shared across coast, promenade and downtown) =====
const palmFrondTex=canvasTex(256,64,(g,w,h)=>{
 g.clearRect(0,0,w,h);
 const greens=['#5f7b3d','#6d8a45','#4f6934','#7b974e','#567239'];
 const rng=seeded(8801);
 g.lineCap='round';
 for(let i=0;i<44;i++){
  const t=i/43,x=6+t*(w-22),mid=h/2;
  const len=(h*.47)*(0.28+0.72*Math.sin(Math.PI*Math.min(1,t*1.06+.05)));
  for(const s of [-1,1]){
   g.strokeStyle=greens[Math.floor(rng()*greens.length)];
   g.lineWidth=2.2+rng()*1.4;
   g.beginPath();g.moveTo(x,mid+s*1.5);
   g.quadraticCurveTo(x+11+t*6,mid+s*len*.55,x+18+t*16,mid+s*len*(.82+rng()*.2));
   g.stroke();
  }
 }
 g.strokeStyle='#8b8f54';g.lineWidth=3.4;g.beginPath();g.moveTo(2,h/2);g.quadraticCurveTo(w*.5,h/2-4,w-4,h/2+1);g.stroke();
 g.strokeStyle='rgba(52,68,30,.65)';g.lineWidth=1;g.beginPath();g.moveTo(2,h/2+1);g.lineTo(w-4,h/2+2);g.stroke();
});
palmFrondTex.wrapS=palmFrondTex.wrapT=THREE.ClampToEdgeWrapping;
palmFrondTex.anisotropy=Math.min(4,MAX_ANISO);
const palmFrondMat=new THREE.MeshStandardMaterial({map:palmFrondTex,alphaTest:.42,side:THREE.DoubleSide,roughness:.82,metalness:0,envMapIntensity:.22});
palmFrondMat.name='palm-frond';
const palmTrunkTex=canvasTex(128,256,(g,w,h)=>{
 const grad=g.createLinearGradient(0,0,w,0);grad.addColorStop(0,'#6d5a43');grad.addColorStop(.5,'#967f60');grad.addColorStop(1,'#6a5740');
 g.fillStyle=grad;g.fillRect(0,0,w,h);
 const rng=seeded(5531);
 for(let y=8;y<h;y+=19){
  g.strokeStyle='rgba(60,44,28,.55)';g.lineWidth=3.2;g.beginPath();
  for(let x=0;x<=w;x+=8){const yy=y+Math.sin(x*.11+y)*2.6;if(x===0)g.moveTo(x,yy);else g.lineTo(x,yy);}g.stroke();
  g.strokeStyle='rgba(210,186,146,.22)';g.lineWidth=1.2;g.beginPath();
  for(let x=0;x<=w;x+=8){const yy=y+5+Math.sin(x*.11+y)*2.6;if(x===0)g.moveTo(x,yy);else g.lineTo(x,yy);}g.stroke();
 }
 for(let i=0;i<160;i++){const x=rng()*w,y=rng()*h;g.fillStyle=`rgba(${50+rng()*40},${38+rng()*30},${24+rng()*20},${.12+rng()*.18})`;g.fillRect(x,y,1.6,4+rng()*8);}
});
const palmTrunkMat=new THREE.MeshStandardMaterial({map:palmTrunkTex,normalMap:DETAIL_N.bark,normalScale:new THREE.Vector2(.9,.9),roughness:.94,metalness:0,envMapIntensity:.18});
palmTrunkMat.name='palm-trunk';
const coconutMat=new THREE.MeshStandardMaterial({color:0x5a4527,roughness:.85});
function palmTrunkGeo(height,lean){
 const SEG=isMobile?14:18,RAD=isMobile?9:12,pos=[],uv=[],idx=[];
 for(let i=0;i<=SEG;i++){
  const t=i/SEG,cx=lean*Math.pow(t,1.85),y=height*t,r=.35*(1-.4*t)+.12*Math.pow(1-t,3.5);
  for(let j=0;j<=RAD;j++){const a=j/RAD*Math.PI*2;pos.push(cx+Math.cos(a)*r,y,Math.sin(a)*r);uv.push(j/RAD,t*height*.55);}
 }
 for(let i=0;i<SEG;i++)for(let j=0;j<RAD;j++){const a=i*(RAD+1)+j,b=a+RAD+1;idx.push(a,b,a+1,a+1,b,b+1);}
 const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geo.setIndex(idx);geo.computeVertexNormals();return geo;
}
const palmFrondGeo=(()=>{
 const L=4.7,W=1.55,segL=isMobile?7:10,segW=2;
 const geo=new THREE.PlaneGeometry(L,W,segL,segW);
 const pos=geo.attributes.position;
 for(let i=0;i<pos.count;i++){
  const t=(pos.getX(i)+L/2)/L,across=pos.getY(i)/(W/2);
  const taper=.28+.72*Math.sin(Math.PI*Math.min(1,t*.9+.08));
  // V-folded midrib, gently twisted edges and a drooping tip make each frond read as real foliage
  const lift=.62*Math.sin(t*2.05)-2.15*t*t+Math.abs(across)*.16*taper-Math.abs(across)*.10*taper;
  const twist=across*.10*t;
  pos.setXYZ(i,Math.max(0,pos.getX(i)+L/2),lift+twist,across*W/2*taper);
 }
 geo.computeVertexNormals();return geo;
})();
const palmSpots=[];
function addPalm(x,z,opts={}){
 const y=opts.y!==undefined?opts.y:groundHeight(x,z);
 const h=opts.h!==undefined?opts.h:(6.8+rand()*4.4),lean=opts.lean!==undefined?opts.lean:(rand()-.5)*2.3;
 const yaw=opts.yaw!==undefined?opts.yaw:rand()*Math.PI*2;
 const g=new THREE.Group();g.position.set(x,y,z);g.rotation.y=yaw;staticRoot.add(g);
 palmSpots.push({x,z,y,h});
 const trunk=new THREE.Mesh(palmTrunkGeo(h,lean),palmTrunkMat);trunk.castShadow=true;trunk.receiveShadow=true;g.add(trunk);
 const crown=new THREE.Group();crown.position.set(lean,h+.08,0);g.add(crown);
 const N=11+Math.floor(rand()*4);
 for(let i=0;i<N;i++){
  const fr=new THREE.Mesh(palmFrondGeo,palmFrondMat);
  fr.rotation.y=i/N*Math.PI*2+(rand()-.5)*.4;
  fr.rotation.z=-.18+rand()*.74+(i%2)*.08;
  const s=(.8+rand()*.38)*(opts.frondScale||1);fr.scale.setScalar(s);
  fr.castShadow=true;fr.receiveShadow=false;crown.add(fr);
 }
 if(opts.coconuts!==false){
  for(let i=0;i<3;i++){const c=meshSph(crown,.2,8,coconutMat,(rand()-.5)*.55,-.24,(rand()-.5)*.55);c.castShadow=false;}
 }
 if(opts.collide!==false)addColliderCircle(x,z,.45);
 return g;
}

// ===== City ground textures =====
function makeStreetTexture(){
 const t=canvasTex(256,256,(g,w,h)=>{
  paintAggregateBase(g,w,h,[80,84,88],14,7719);
  const rng=seeded(7719);
  // wheel-track polish (slightly darker, smoother bands in each lane)
  for(const cx of [w*.14,w*.38,w*.62,w*.86]){
   const gr=g.createLinearGradient(cx-16,0,cx+16,0);gr.addColorStop(0,'rgba(15,18,20,0)');gr.addColorStop(.5,'rgba(15,18,20,.2)');gr.addColorStop(1,'rgba(15,18,20,0)');g.fillStyle=gr;g.fillRect(cx-16,0,32,h);
  }
  // tar seams & cracks
  g.strokeStyle='rgba(20,22,24,.42)';g.lineWidth=1.4;
  for(let i=0;i<5;i++){g.beginPath();let x=rng()*w,y=rng()*h;g.moveTo(x,y);for(let k=0;k<6;k++){x+=(rng()-.5)*22;y+=14+rng()*22;g.lineTo(x,y);}g.stroke();}
  // edge lines
  g.fillStyle='rgba(232,230,220,.86)';g.fillRect(w*.04,0,w*.024,h);g.fillRect(w*.936,0,w*.024,h);
  // double yellow center
  g.fillStyle='rgba(214,176,76,.9)';g.fillRect(w*.477,0,w*.014,h);g.fillRect(w*.509,0,w*.014,h);
  // lane dashes (3m on / 5m off over 16m tile)
  g.fillStyle='rgba(232,230,220,.82)';
  g.fillRect(w*.262,0,w*.02,h*.19);g.fillRect(w*.262,h*.5,w*.02,h*.19);
  g.fillRect(w*.718,0,w*.02,h*.19);g.fillRect(w*.718,h*.5,w*.02,h*.19);
  // worn speckles over paint
  for(let i=0;i<700;i++){const x=rng()*w,y=rng()*h;g.fillStyle=`rgba(52,56,60,${.25+rng()*.4})`;g.fillRect(x,y,1.2+rng()*2.4,1.2+rng()*4);}
  // a couple of faded repair patches & oil stains break up the lane repetition
  for(let i=0;i<5;i++){const x=rng()*w,y=rng()*h,pw=18+rng()*42,ph=10+rng()*30;g.fillStyle=`rgba(40,43,46,${.12+rng()*.14})`;g.fillRect(x,y,pw,ph);}
 });
 t.wrapS=THREE.ClampToEdgeWrapping;t.wrapT=THREE.RepeatWrapping;t.anisotropy=Math.min(16,MAX_ANISO);
 return t;
}
function makeIntersectionTexture(){
 return canvasTex(256,256,(g,w,h)=>{
  paintAggregateBase(g,w,h,[80,84,88],14,9931);
  const rng=seeded(9931);
  g.fillStyle='rgba(230,228,216,.84)';
  for(let x=22;x<w-24;x+=21){g.fillRect(x,9,11,29);g.fillRect(x,h-38,11,29);}
  for(let y=22;y<h-24;y+=21){g.fillRect(9,y,29,11);g.fillRect(w-38,y,29,11);}
  for(let i=0;i<900;i++){const x=rng()*w,y=rng()*h;g.fillStyle=`rgba(46,50,54,${.28+rng()*.4})`;g.fillRect(x,y,1.5+rng()*3,1.5+rng()*3);}
  g.strokeStyle='rgba(20,22,24,.4)';g.lineWidth=1.5;
  for(let i=0;i<4;i++){g.beginPath();let x=rng()*w,y=rng()*h;g.moveTo(x,y);for(let k=0;k<5;k++){x+=(rng()-.5)*30;y+=12+rng()*20;g.lineTo(x,y);}g.stroke();}
 });
}
function makeSimpleAsphalt(){
 return canvasTex(128,128,(g,w,h)=>{
  paintAggregateBase(g,w,h,[80,84,88],13,3371);
 });
}
function makeSidewalkTexture(){
 return canvasTex(isMobile?128:256,isMobile?128:256,(g,w,h)=>{
  const S=w/256;
  g.fillStyle='#cfc7b5';g.fillRect(0,0,w,h);
  const rng=seeded(6011);
  for(let i=0;i<5200*S*S;i++){const x=rng()*w,y=rng()*h,s=(.5+rng()*1.8)*S;const v=Math.floor(158+rng()*68);g.fillStyle=`rgba(${v},${v-5},${v-18},${.12+rng()*.22})`;g.fillRect(x,y,s,s);}
  for(let i=0;i<9;i++){const x=rng()*w,y=rng()*h,r=(10+rng()*42)*S;const gr=g.createRadialGradient(x,y,0,x,y,r);gr.addColorStop(0,'rgba(110,100,82,.12)');gr.addColorStop(1,'rgba(110,100,82,0)');g.fillStyle=gr;g.fillRect(x-r,y-r,r*2,r*2);}
  // stained joints, fine cracks and warm/cool slab variation
  for(let i=0;i<220;i++){const x=rng()*w,y=rng()*h,v=Math.floor(150+rng()*72);g.fillStyle=`rgba(${v},${v-6},${v-20},${.10+rng()*.16})`;g.fillRect(x,y,(1+rng()*2.4)*S,(1+rng()*2.4)*S);}
  g.strokeStyle='rgba(128,118,100,.62)';g.lineWidth=2.4*S;
  for(let k=0;k<=4;k++){const p=k*64*S;g.beginPath();g.moveTo(p,0);g.lineTo(p,h);g.stroke();g.beginPath();g.moveTo(0,p);g.lineTo(w,p);g.stroke();}
  g.strokeStyle='rgba(255,250,238,.4)';g.lineWidth=1*S;
  for(let k=0;k<=4;k++){const p=k*64*S+2*S;g.beginPath();g.moveTo(p,0);g.lineTo(p,h);g.stroke();g.beginPath();g.moveTo(0,p);g.lineTo(w,p);g.stroke();}
  g.strokeStyle='rgba(104,96,82,.34)';g.lineWidth=.9*S;
  for(let i=0;i<4;i++){let x=rng()*w,y=rng()*h;g.beginPath();g.moveTo(x,y);for(let k=0;k<5;k++){x+=(rng()-.5)*26*S;y+=(rng()-.5)*26*S;g.lineTo(x,y);}g.stroke();}
 });
}
function makeRoofTexture(){
 return canvasTex(256,256,(g,w,h)=>{
  paintAggregateBase(g,w,h,[130,134,138],16,4127);
  const rng=seeded(4127);
  for(let i=0;i<1200;i++){const x=rng()*w,y=rng()*h,s=.5+rng()*2.4,v=Math.floor(92+rng()*88);g.fillStyle=`rgba(${v},${v+1},${v+2},${.16+rng()*.28})`;g.fillRect(x,y,s,s);}
  g.strokeStyle='rgba(48,52,56,.5)';g.lineWidth=2;
  for(let k=0;k<=4;k++){const p=k*64;g.beginPath();g.moveTo(p,0);g.lineTo(p,h);g.stroke();g.beginPath();g.moveTo(0,p);g.lineTo(w,p);g.stroke();}
  for(let i=0;i<9;i++){const x=rng()*w,y=rng()*h,r=12+rng()*30;const gr=g.createRadialGradient(x,y,0,x,y,r);gr.addColorStop(0,'rgba(40,42,44,.28)');gr.addColorStop(1,'rgba(40,42,44,0)');g.fillStyle=gr;g.fillRect(x-r,y-r,r*2,r*2);}
 });
}
// Sidewalk & roof PBR detail: scored concrete slabs and standing-seam gravel roofs.
const islandSidewalkN=normalTexFromHeight(isMobile?64:128,isMobile?64:128,(x,y,w,h)=>{
 const u=(x+.5)/w*4,v=(y+.5)/h*4;
 const du=Math.abs(u-Math.round(u)),dv=Math.abs(v-Math.round(v));
 const groove=Math.min(du,dv)<.03?-.85:0;
 return tileFbm(u/4,v/4,7,7.1,3)*.34+tileNoise(u/4,v/4,30,2.2)*.30+groove;
},2.4);
islandSidewalkN.wrapS=islandSidewalkN.wrapT=THREE.RepeatWrapping;
const islandSidewalkR=roughTexFromFn(isMobile?64:128,isMobile?64:128,(x,y,w,h)=>{
 const u=(x+.5)/w*4,v=(y+.5)/h*4;
 const du=Math.abs(u-Math.round(u)),dv=Math.abs(v-Math.round(v));
 const groove=Math.min(du,dv)<.03?.10:0;
 return .86+(tileFbm(u/4,v/4,8,3.3,3)-.5)*.11+groove;
});
islandSidewalkR.wrapS=islandSidewalkR.wrapT=THREE.RepeatWrapping;
const islandRoofN=normalTexFromHeight(isMobile?64:128,isMobile?64:128,(x,y,w,h)=>{
 const u=(x+.5)/w*4,v=(y+.5)/h*4;
 const seam=Math.min(Math.abs(u-Math.round(u)),Math.abs(v-Math.round(v)))<.028?-.7:0;
 return tileNoise(u/4,v/4,56,3.1)*.42+tileFbm(u/4,v/4,7,2.6,3)*.42+seam;
},2.5);
islandRoofN.wrapS=islandRoofN.wrapT=THREE.RepeatWrapping;
const islandRoofR=roughTexFromFn(isMobile?64:128,isMobile?64:128,(x,y,w,h)=>{
 const u=(x+.5)/w*4,v=(y+.5)/h*4;
 return .88+(tileFbm(u/4,v/4,11,4.3,3)-.5)*.15;
});
const streetTex=makeStreetTexture(),intersectionTex=makeIntersectionTexture(),asphaltTex=makeSimpleAsphalt(),sidewalkTex=makeSidewalkTexture(),roofTex=makeRoofTexture();
const streetMat=new THREE.MeshStandardMaterial({map:streetTex,normalMap:islandAsphaltN,normalScale:new THREE.Vector2(.86,.86),roughnessMap:islandAsphaltR,roughness:1,metalness:.03,envMapIntensity:.30});streetMat.name='city-street';
const intersectionMat=new THREE.MeshStandardMaterial({map:intersectionTex,normalMap:islandAsphaltN,normalScale:new THREE.Vector2(.86,.86),roughnessMap:islandAsphaltR,roughness:1,metalness:.03,envMapIntensity:.30});intersectionMat.name='city-intersection';
const asphaltMat=new THREE.MeshStandardMaterial({map:asphaltTex,normalMap:islandAsphaltN,normalScale:new THREE.Vector2(.86,.86),roughnessMap:islandAsphaltR,roughness:1,metalness:.03,envMapIntensity:.28});asphaltMat.name='city-patch';
const sidewalkMat=new THREE.MeshStandardMaterial({map:sidewalkTex,normalMap:islandSidewalkN,normalScale:new THREE.Vector2(.86,.86),roughnessMap:islandSidewalkR,roughness:1,metalness:0,envMapIntensity:.3});sidewalkMat.name='sidewalk';
const roofMat=new THREE.MeshStandardMaterial({map:roofTex,normalMap:islandRoofN,normalScale:new THREE.Vector2(.86,.86),roughnessMap:islandRoofR,roughness:1,metalness:.06,envMapIntensity:.35});roofMat.name='roof';
roofTex.anisotropy=Math.min(8,MAX_ANISO);sidewalkTex.anisotropy=Math.min(8,MAX_ANISO);

// ===== Coastal sidewalk ribbons along the ring road =====
{
 const WALK_W=2.25,wpos=[],wuv=[],widx=[],cpos=[],cuv=[],cidx=[];
 const walkAllowed=s=>{
  if(s.bridgeW>.03)return false;
  if(s.x>330){for(const zc of CITY_EW_Z)if(Math.abs(s.z-zc)<11.5)return false;}
  return true;
 };
 const walkCurbMat=new THREE.MeshStandardMaterial({color:0xd2cbb9,roughness:.85,metalness:0,envMapIntensity:.3,side:THREE.DoubleSide});
 walkCurbMat.name='walk-curb';
 for(const side of [-1,1]){
  let acc=0,lastN=-1,lastC=-1,lastS=null;
  for(let i=0;i<=ROAD_N;i++){
   const s=RS(i);
   if(!walkAllowed(s)){lastN=-1;lastC=-1;lastS=null;continue;}
   if(lastS)acc+=Math.hypot(s.x-lastS.x,s.z-lastS.z);
   const latIn=roadWidth/2+.62,latOut=latIn+WALK_W;
   const ix=s.x+s.sx*side*latIn,iz=s.z+s.sz*side*latIn;
   const ox=s.x+s.sx*side*latOut,oz=s.z+s.sz*side*latOut;
   const yI=s.y+.16,gyO=groundHeight(ox,oz),yO=clamp(gyO+.09,s.y+.07,s.y+.6);
   const n=wpos.length/3;
   wpos.push(ix,yI,iz, ox,yO,oz);wuv.push(0,acc/2.4,1,acc/2.4);
   const cN=cpos.length/3;
   cpos.push(ix,s.y-.06,iz, ix,yI,iz, ox,yO,oz, ox,Math.min(gyO-.4,yO-.05),oz);
   cuv.push(0,acc/2.4,1,acc/2.4,1,acc/2.4,0,acc/2.4);
   if(lastN>=0){
    if(side>0)widx.push(lastN,n,lastN+1, n,n+1,lastN+1);
    else widx.push(lastN,lastN+1,n, n,lastN+1,n+1);
    cidx.push(lastC,lastC+1,cN, cN,lastC+1,cN+1);
    cidx.push(lastC+2,lastC+3,cN+2, cN+2,lastC+3,cN+3);
   }
   lastN=n;lastC=cN;lastS=s;
  }
 }
 const wg=new THREE.BufferGeometry();wg.setAttribute('position',new THREE.Float32BufferAttribute(wpos,3));wg.setAttribute('uv',new THREE.Float32BufferAttribute(wuv,2));wg.setIndex(widx);wg.computeVertexNormals();
 const wm=new THREE.Mesh(wg,sidewalkMat);wm.receiveShadow=true;wm.name='coastal sidewalk';staticRoot.add(wm);
 const cg=new THREE.BufferGeometry();cg.setAttribute('position',new THREE.Float32BufferAttribute(cpos,3));cg.setAttribute('uv',new THREE.Float32BufferAttribute(cuv,2));cg.setIndex(cidx);cg.computeVertexNormals();
 const cm=new THREE.Mesh(cg,walkCurbMat);cm.receiveShadow=true;cm.castShadow=false;cm.name='coastal sidewalk curb';staticRoot.add(cm);
}

// ===== Downtown street grid layout: old core + northern & eastern mega-districts =====
const CITY={
 ns:[{c:22,w:9},{c:51.5,w:10},{c:79.5,w:10},{c:114,w:14},{c:148,w:12},{c:182,w:12},{c:216,w:12},{c:250,w:14},{c:284,w:12},{c:318,w:12},{c:350,w:12}],
 ew:[
  {c:-214,w:14},{c:-188,w:12},{c:-160,w:12},{c:-132,w:12},{c:-104,w:12},
  {c:-68,w:10},{c:-40,w:10},{c:-12,w:10},{c:16,w:10}
 ],
 cols:[
  {x0:26.5,x1:46.5},{x0:56.5,x1:74.5},{x0:84.5,x1:107},
  {x0:121,x1:142},{x0:154,x1:176},{x0:188,x1:210},{x0:222,x1:243},{x0:257,x1:278},{x0:290,x1:312},{x0:324,x1:344},{x0:356,x1:382}
 ],
 rows:[
  {z0:-207,z1:-194},{z0:-182,z1:-166},{z0:-154,z1:-138},{z0:-126,z1:-110},
  {z0:-63,z1:-45},{z0:-35,z1:-17},{z0:-7,z1:11},{z0:21,z1:41}
 ],
 plaza:{z0:-98,z1:-73},
 r0:{z0:-228,z1:-221},
 eastEnd:386
};
const CITY_Y=DT.y,CITY_SLABS=[];
for(const c of CITY.cols){for(const r of CITY.rows)CITY_SLABS.push({x0:c.x0,x1:c.x1,z0:r.z0,z1:r.z1});CITY_SLABS.push({x0:c.x0,x1:c.x1,z0:CITY.plaza.z0,z1:CITY.plaza.z1},{x0:c.x0,x1:c.x1,z0:CITY.r0.z0,z1:CITY.r0.z1});}
function citySlabHeight(x,z){
 for(const s of CITY_SLABS)if(x>s.x0&&x<s.x1&&z>s.z0&&z<s.z1)return CITY_Y+.225;
 return null;
}
function addStreetStrip(cx,cz,len,wid,alongZ,y=CITY_Y+.025){
 const geo=new THREE.PlaneGeometry(wid,len);
 const uv=geo.attributes.uv;for(let i=0;i<uv.count;i++)uv.setY(i,uv.getY(i)*len/16);
 geo.rotateX(-Math.PI/2);
 if(!alongZ)geo.rotateY(Math.PI/2);
 const m=new THREE.Mesh(geo,streetMat);m.position.set(cx,y,cz);m.receiveShadow=true;staticRoot.add(m);return m;
}
// Junctions where city avenues meet the coastal ring road.
function ringCrossAtZ(zc){
 let best=1e9,bp=null;for(const s of ROAD_SAMPLES){if(s.x>250&&s.z>-270&&s.z<245){const d=Math.abs(s.z-zc);if(d<best){best=d;bp=s;}}}
 return bp;
}
// EW streets run from the riverside edge east to the expanded coastal highway.
for(const s of CITY.ew){
 const x0=17.5,cross=ringCrossAtZ(s.c),x1=Math.max(CITY.eastEnd,cross?cross.x+2:CITY.eastEnd);
 s.x1=x1;
 addStreetStrip((x0+x1)/2,s.c,x1-x0,s.w,false);
}
// NS streets run from the northern edge through the old core to the southern gateway.
for(const s of CITY.ns){
 const z0=DT.z0,z1=DT.z1;addStreetStrip(s.c,(z0+z1)/2,z1-z0,s.w,true);
}
// Intersection overlays with crosswalks.
for(const ns of CITY.ns)for(const ew of CITY.ew){
 const s=Math.max(ns.w,ew.w)+.5;
 const geo=new THREE.PlaneGeometry(s,s);geo.rotateX(-Math.PI/2);
 const m=new THREE.Mesh(geo,intersectionMat);m.position.set(ns.c,CITY_Y+.05,ew.c);m.receiveShadow=true;staticRoot.add(m);
}
for(const ew of CITY.ew){
 const s=ringCrossAtZ(ew.c);if(!s)continue;
 const patch=new THREE.Mesh(tileUV(new THREE.PlaneGeometry(14,14),2.2,2.2),asphaltMat);
 patch.geometry.rotateX(-Math.PI/2);patch.position.set(s.x,s.y+.055,s.z);patch.receiveShadow=true;staticRoot.add(patch);
}
// Slabs (sidewalk platforms) for every city block, civic plaza and northern fringe.
function addSlab(x0,x1,z0,z1){
 const cx=(x0+x1)/2,cz=(z0+z1)/2,w=x1-x0,d=z1-z0;
 meshBox(staticRoot,w,.22,d,curbMat,cx,CITY_Y+.11,cz,false);
 const pg=tileUV(new THREE.PlaneGeometry(w-.04,d-.04),w/2.6,d/2.6);pg.rotateX(-Math.PI/2);
 const pm=new THREE.Mesh(pg,sidewalkMat);pm.position.set(cx,CITY_Y+.225,cz);pm.receiveShadow=true;staticRoot.add(pm);
}
for(const s of CITY_SLABS)addSlab(s.x0,s.x1,s.z0,s.z1);
// West sidewalk strip beside the riverside avenue.
addSlab(15.6,17.5,DT.z0,DT.z1);

// ===== Riverside promenade along downtown's western edge =====
const PROM=[];const PROM_EDGE=[];
{
 const half=2.9;
 const pts=[];
 for(const p of riverPts){
  if(p.z<-84.5||p.z>45)continue;
  const ex=p.tz,ez=-p.tx; // east bank direction
  const off=p.half+RIVER_BANK+3.4;
  const cx=p.x+ex*off,cz=p.z+ez*off;
  const wx=cx-ex*(half+.08), wz=cz-ez*(half+.08); // water-side edge of the walkway
  pts.push({cx,cz,ex,ez,wx,wz,t:p.t});
 }
 const pos=[],uv=[],idx=[];let v=0,prev=null;
 for(let i=0;i<pts.length;i++){
  const q=pts[i];if(prev)v+=Math.hypot(q.cx-prev.cx,q.cz-prev.cz);prev=q;
  const lx=q.cx-q.ex*half,lz=q.cz-q.ez*half,rx=q.cx+q.ex*half,rz=q.cz+q.ez*half;
  const ly=groundHeight(lx,lz)+.13,cy=groundHeight(q.cx,q.cz)+.15,ry=groundHeight(rx,rz)+.13;
  pos.push(lx,ly,lz,q.cx,cy,q.cz,rx,ry,rz);uv.push(0,v/2.6,1.05,v/2.6,2.1,v/2.6);
  if(i>0){const a=(i-1)*3,b=i*3;idx.push(a,b,a+1,a+1,b,b+1,a+1,b+1,a+2,a+2,b+1,b+2);}
  const ey=groundHeight(q.wx,q.wz)+.16;
  PROM_EDGE.push(new THREE.Vector3(q.wx,ey,q.wz));
  PROM.push({x:q.cx,z:q.cz,ex:q.ex,ez:q.ez,y:cy});
 }
 const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geo.setIndex(idx);geo.computeVertexNormals();
 const promMesh=new THREE.Mesh(geo,sidewalkMat);promMesh.receiveShadow=true;promMesh.name='riverside promenade';staticRoot.add(promMesh);
 // Railing: posts + top/mid rails along the water edge.
 const railMat=metalPole;
 for(let i=0;i<PROM_EDGE.length;i+=2){
  const p=PROM_EDGE[i];
  meshCyl(staticRoot,.055,.07,1.05,7,railMat,p.x,p.y+.52,p.z);
  const cap=meshSph(staticRoot,.09,7,railMat,p.x,p.y+1.08,p.z);cap.castShadow=false;
  addColliderCircle(p.x,p.z,.36);
 }
 for(const hgt of [1.04,.6]){
  const rp=PROM_EDGE.map(p=>new THREE.Vector3(p.x,p.y+hgt,p.z));
  const tube=new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rp),rp.length*2,.045,5,false),railMat);tube.castShadow=true;staticRoot.add(tube);
 }
 // Palms, benches and planters along the riverwalk.
 for(let i=2;i<PROM.length-2;i+=3){
  const q=PROM[i];
  if(i%6===2){
   // palm on the landward side
   const px=q.x+q.ex*1.85,pz=q.z+q.ez*1.85;
   addPalm(px,pz,{h:6.2+rand()*3.4,coconuts:rand()<.5,y:groundHeight(px,pz)});
  }
  if(i%4===0){
   // bench facing the water
   const bx=q.x+q.ex*1.3,bz=q.z+q.ez*1.3,by=groundHeight(bx,bz)+.16;
   const g=new THREE.Group();g.position.set(bx,by,bz);g.rotation.y=Math.atan2(-q.ex,-q.ez);staticRoot.add(g);
   const woodMat=benchWoodMat;
   meshBox(g,1.9,.09,.5,woodMat,0,.48,0);meshBox(g,1.9,.42,.08,woodMat,0,.75,-.24);
   for(const sx of [-.78,.78]){meshBox(g,.08,.48,.46,metalPole,sx,.24,0);}
   meshBox(g,1.9,.1,.07,woodMat,0,.86,-.25);
   addColliderCircle(bx,bz,.55);
  }
 }
 // Planters with flowering shrubs at intervals.
 for(let i=5;i<PROM.length-2;i+=11){
  const q=PROM[i];const px=q.x+q.ex*1.95,pz=q.z+q.ez*1.95,py=groundHeight(px,pz)+.2;
  const g=new THREE.Group();g.position.set(px,py,pz);g.rotation.y=Math.atan2(q.ex,q.ez);staticRoot.add(g);
  meshBox(g,1.5,.55,1.5,concreteMat,0,.28,0);
  meshBox(g,1.62,.12,1.62,concreteLight,0,.58,0);
  const bush=meshSph(g,.62,10,hedgeMat,0,.92,0);bush.scale.set(1.05,.85,1.05);
  for(let k=0;k<5;k++){const fl=meshSph(g,.1,6,flowerMats[k%flowerMats.length],(rand()-.5)*.9,.98+rand()*.35,(rand()-.5)*.9);fl.castShadow=false;}
  addColliderBox(px,pz,.82,.82,Math.atan2(q.ex,q.ez));
 }
}

// ===== Reflective facade textures for downtown towers =====
const _hx=h=>[parseInt(h.slice(1,3),16),parseInt(h.slice(3,5),16),parseInt(h.slice(5,7),16)];
function mixHex(a,b,t){const A=_hx(a),B=_hx(b);return `rgb(${Math.round(A[0]+(B[0]-A[0])*t)},${Math.round(A[1]+(B[1]-A[1])*t)},${Math.round(A[2]+(B[2]-A[2])*t)})`;}
const GLASS_PALETTE={
 blue:{g0:'#153c58',g1:'#3a7ea6',hi:'#a8d8ea',sp0:'#0e283a',sp1:'#183c55',mu:'#091924'},
 silver:{g0:'#5b8094',g1:'#b7d3e0',hi:'#f0f9fc',sp0:'#bcc9ce',sp1:'#dbe3e5',mu:'#3c4d58'},
 bronze:{g0:'#493216',g1:'#a37d44',hi:'#f5d694',sp0:'#291c0e',sp1:'#3f2c17',mu:'#1b1208'},
 dark:{g0:'#0d1822',g1:'#34536d',hi:'#94bdd4',sp0:'#070c12',sp1:'#0d1721',mu:'#04080c'}
};
const STONE_PALETTE={
 stone:{base0:'#ded4c0',base1:'#c8bca4',win0:'#1b2b37',win1:'#567688',winHi:'#aacde0',frame:'#efe8d8',shade:'#978c77'},
 terracotta:{base0:'#dcb890',base1:'#c1976d',win0:'#20303a',win1:'#648491',winHi:'#b5d4e0',frame:'#f4e7d3',shade:'#9c7552'}
};
function makeFacadeTexture(kind){
 const S=512,B=4,F=4,bw=S/B,fh=S/F;
 const rng=seeded(kind.length*7919+kind.charCodeAt(0)*211+kind.charCodeAt(1)*1373);
 return canvasTex(S,S,(g,w,h)=>{
  if(GLASS_PALETTE[kind]){
   const p=GLASS_PALETTE[kind];
   g.fillStyle=p.g1;g.fillRect(0,0,w,h);
   for(let f=0;f<F;f++)for(let b=0;b<B;b++){
    const x=b*bw,y=f*fh,spH=fh*.21,gh=fh-spH,pad=3;
    const bright=.35+rng()*.5;
    const gr=g.createLinearGradient(0,y+pad,0,y+gh);
    gr.addColorStop(0,mixHex(p.g0,p.g1,bright+.22));
    gr.addColorStop(.55,mixHex(p.g0,p.g1,bright));
    gr.addColorStop(1,mixHex(p.g0,'#081018',.25));
    g.fillStyle=gr;g.fillRect(x+pad,y+pad,bw-pad*2,gh-pad);
    // diagonal sky reflection inside each pane
    if(rng()<.6){
     g.save();g.beginPath();g.rect(x+pad,y+pad,bw-pad*2,gh-pad);g.clip();
     g.fillStyle=`rgba(255,255,255,${.04+rng()*.09})`;
     g.beginPath();const sx=x+rng()*bw;g.moveTo(sx,y);g.lineTo(sx+30+rng()*24,y);g.lineTo(sx-8+rng()*20,y+gh);g.lineTo(sx-44,y+gh);g.closePath();g.fill();
     g.restore();
    }
    // interior blinds / ceilings behind the glass
    const r=rng();
    if(r<.26){
     const bh=gh*(.22+rng()*.32);g.fillStyle=`rgba(228,222,206,${.16+rng()*.22})`;g.fillRect(x+pad,y+pad+gh-bh-2,bw-pad*2-2,bh);
     g.strokeStyle='rgba(30,36,40,.2)';g.lineWidth=1;
     for(let yy=y+pad+gh-bh;yy<y+gh-4;yy+=4){g.beginPath();g.moveTo(x+pad+3,yy);g.lineTo(x+bw-pad-3,yy);g.stroke();}
    }else if(r<.42){
     g.fillStyle=`rgba(12,20,26,${.22+rng()*.22})`;g.fillRect(x+16+rng()*30,y+pad+gh*.45,20+rng()*34,gh*.5);
    }
    // lit interior accent
    if(rng()<.12){g.fillStyle='rgba(255,226,170,.22)';g.fillRect(x+14+rng()*70,y+pad+gh*.55,22+rng()*28,gh*.3);}
    // spandrel band
    const sg=g.createLinearGradient(0,y+gh,0,y+fh);
    sg.addColorStop(0,p.sp1);sg.addColorStop(.25,p.sp0);sg.addColorStop(1,p.sp1);
    g.fillStyle=sg;g.fillRect(x,y+gh,bw,spH);
    g.fillStyle='rgba(255,255,255,.2)';g.fillRect(x,y+gh,bw,1.6);
    g.fillStyle='rgba(0,0,0,.3)';g.fillRect(x,y+gh-2,bw,2.2);
    // mullions
    g.fillStyle=p.mu;g.fillRect(x,y,4.5,fh);g.fillRect(x+bw-4.5,y,4.5,fh);
    g.fillStyle='rgba(0,0,0,.34)';g.fillRect(x+bw*.5-1.2,y+pad,2.4,gh-pad);
    g.fillRect(x,y+fh-2.2,bw,2.2);
    // subtle glass edge highlight
    g.fillStyle='rgba(255,255,255,.1)';g.fillRect(x+5,y+pad+1,bw-10,1.4);
   }
   // broad diagonal sheen across the whole tile
   g.save();g.globalCompositeOperation='lighter';
   for(let i=0;i<3;i++){
    const x0=rng()*w;g.fillStyle=`rgba(190,220,240,${.028+rng()*.03})`;
    g.beginPath();g.moveTo(x0,0);g.lineTo(x0+80+rng()*80,0);g.lineTo(x0-90+rng()*60,h);g.lineTo(x0-190,h);g.closePath();g.fill();
   }
   g.restore();
   // fine grain
   for(let i=0;i<2600;i++){g.fillStyle=`rgba(${rng()<.5?0:255},${rng()<.5?0:255},255,${.015+rng()*.02})`;g.fillRect(rng()*w,rng()*h,1.4,1.4);}
  }else{
   const p=STONE_PALETTE[kind]||STONE_PALETTE.stone;
   g.fillStyle=p.base0;g.fillRect(0,0,w,h);
   // ashlar stone blocks
   for(let row=0;row<8;row++)for(let col=0;col<4;col++){
    const y=row*64,x=col*128+(row%2)*64;
    g.fillStyle=rng()<.5?p.base1:p.base0;g.globalAlpha=.34;g.fillRect(x%w,y,64,64);g.globalAlpha=1;
   }
   for(let i=0;i<4200;i++){const v=rng();g.fillStyle=v<.5?`rgba(110,98,80,${.04+rng()*.09})`:`rgba(255,248,232,${.05+rng()*.08})`;g.fillRect(rng()*w,rng()*h,1+rng()*2.4,1+rng()*2.4);}
   for(let f=0;f<F;f++){
    const y=f*fh;
    // string course
    g.fillStyle=p.shade;g.globalAlpha=.55;g.fillRect(0,y,w,2.5);g.globalAlpha=1;
    g.fillStyle='rgba(255,250,238,.5)';g.fillRect(0,y+2.5,w,1.6);
    for(let b=0;b<B;b++){
     const x=b*bw;
     // frame
     g.fillStyle=p.frame;g.fillRect(x+28,y+22,bw-56,fh-46);
     g.fillStyle=p.shade;g.fillRect(x+28,y+fh-26,bw-56,5);
     g.fillStyle='rgba(255,252,242,.6)';g.fillRect(x+26,y+19,bw-52,3);
     // interior glass
     const gx=x+34,gy=y+28,gw=bw-68,gh=fh-60;
     const gr=g.createLinearGradient(0,gy,0,gy+gh);
     gr.addColorStop(0,mixHex(p.win1,p.winHi,.55+rng()*.35));gr.addColorStop(.45,p.win1);gr.addColorStop(1,p.win0);
     g.fillStyle=gr;g.fillRect(gx,gy,gw,gh);
     if(rng()<.4){g.fillStyle='rgba(240,232,212,.3)';const bh=gh*(.22+rng()*.4);g.fillRect(gx+2,gy+gh-bh-2,gw-4,bh);}
     // frame cross
     g.fillStyle=p.frame;g.fillRect(gx+gw/2-2,gy,4,gh);g.fillRect(gx,gy+gh*.42,gw,3.2);
     // glass sheen
     g.fillStyle='rgba(255,255,255,.12)';g.beginPath();g.moveTo(gx+6,gy);g.lineTo(gx+gw*.45,gy);g.lineTo(gx+gw*.2,gy+gh);g.lineTo(gx-6,gy+gh);g.closePath();g.fill();
     // shadow under lintel and on sill
     g.fillStyle='rgba(40,30,20,.28)';g.fillRect(gx,gy,gw,4);g.fillRect(gx,gy+gh,gw,2.5);
     // occasional pilaster shading between bays
     g.fillStyle='rgba(90,78,62,.12)';g.fillRect(x+2,y+6,5,fh-12);
     g.fillStyle='rgba(255,250,240,.2)';g.fillRect(x+7,y+6,2,fh-12);
    }
   }
  }
 });
}
const FACADE={};
for(const kind of ['blue','silver','bronze','dark','stone','terracotta']){
 const glass=!!GLASS_PALETTE[kind];
 const map=makeFacadeTexture(kind);map.anisotropy=Math.min(8,MAX_ANISO);
 FACADE[kind]=new THREE.MeshStandardMaterial({map,roughness:glass?.17:.8,metalness:glass?.6:.02,envMapIntensity:glass?1.55:.42});
 FACADE[kind].name='facade-'+kind;
}
// ===== Transparent curtain-wall glass + real interiors behind it =====
// RGBA glass sheet: clear tinted vision panes, opaque spandrels & mullions (matches 4 bays × 4 floors per tile).
function makeGlassTexture(kind){
 const S=512,B=4,F=4,bw=S/B,fh=S/F;
 const p=GLASS_PALETTE[kind]||GLASS_PALETTE.blue;
 const rng=seeded(kind.length*4127+kind.charCodeAt(0)*733+kind.charCodeAt(1)*97);
 return canvasTex(S,S,(g,w,h)=>{
  g.clearRect(0,0,w,h);
  for(let f=0;f<F;f++)for(let b=0;b<B;b++){
   const x=b*bw,y=f*fh,spH=fh*.21,gh=fh-spH,pad=2.5;
   // thin tinted glazing film with subtle per-pane variation
   const gr=g.createLinearGradient(0,y+pad,0,y+gh);
   gr.addColorStop(0,mixHex(p.g0,p.g1,.44+rng()*.22));
   gr.addColorStop(.55,mixHex(p.g0,p.g1,.24+rng()*.16));
   gr.addColorStop(1,mixHex(p.g0,'#0b141c',.3));
   g.globalAlpha=.28+rng()*.09;
   g.fillStyle=gr;g.fillRect(x+pad,y+pad,bw-pad*2,gh-pad);
   g.globalAlpha=1;
   // soft diagonal sheen streak (kept subtle so env-map reflections stay coherent across the facade)
   g.save();g.beginPath();g.rect(x+pad,y+pad,bw-pad*2,gh-pad);g.clip();
   g.fillStyle=`rgba(255,255,255,${.04+rng()*.035})`;
   g.beginPath();const sx=x+((f*37+b*53)%bw);g.moveTo(sx,y);g.lineTo(sx+24+(f%2)*10,y);g.lineTo(sx-16+(f%2)*10,y+gh);g.lineTo(sx-40,y+gh);g.closePath();g.fill();
   g.restore();
   // spandrel band at slab level (reads as solid metal backing)
   const sg=g.createLinearGradient(0,y+gh,0,y+fh);
   sg.addColorStop(0,p.sp1);sg.addColorStop(.3,p.sp0);sg.addColorStop(1,p.sp1);
   g.globalAlpha=.94;g.fillStyle=sg;g.fillRect(x,y+gh,bw,spH);
   g.globalAlpha=.82;g.fillStyle='rgba(255,255,255,.22)';g.fillRect(x,y+gh,bw,1.6);
   g.fillStyle='rgba(0,0,0,.36)';g.fillRect(x,y+gh-2,bw,2.2);
   // mullions, transom & centre glazing bar
   g.globalAlpha=.92;g.fillStyle=p.mu;g.fillRect(x,y,4.5,fh);g.fillRect(x+bw-4.5,y,4.5,fh);
   g.globalAlpha=.74;g.fillStyle='rgba(10,16,22,.85)';g.fillRect(x+bw*.5-1.1,y+pad,2.2,gh-pad);
   g.fillRect(x,y+fh-2.2,bw,2.2);
   g.globalAlpha=.5;g.fillStyle='rgba(255,255,255,.28)';g.fillRect(x+5,y+pad+1,bw-10,1.2);
   g.globalAlpha=1;
  }
 });
}
const GLASS_FACADE={};
for(const kind of Object.keys(GLASS_PALETTE)){
 const map=makeGlassTexture(kind);map.anisotropy=Math.min(8,MAX_ANISO);
 const m=new THREE.MeshPhysicalMaterial({map,transparent:true,depthWrite:false,side:THREE.FrontSide,roughness:.06,metalness:.15,clearcoat:1,clearcoatRoughness:.04,envMapIntensity:kind==='silver'?3.2:kind==='bronze'?2.7:3.0});
 m.name='glass-facade-'+kind;GLASS_FACADE[kind]=m;
}
const GLASS_KIND_OF={};for(const k of Object.keys(GLASS_FACADE))GLASS_KIND_OF['facade-'+k]=k;
// interior palette — merged by bakeStatic, so a handful of draw calls covers every tower
const interiorSlabMat=new THREE.MeshStandardMaterial({color:0x9b958a,roughness:.86,metalness:0,envMapIntensity:.25});
const interiorCoreMat=new THREE.MeshStandardMaterial({color:0xb7b0a2,roughness:.84,metalness:0,envMapIntensity:.25});
const interiorFloorMat=new THREE.MeshStandardMaterial({color:0xc7b696,roughness:.68,metalness:.04,envMapIntensity:.35});
const interiorWallMat=new THREE.MeshStandardMaterial({color:0xe4ddcf,roughness:.88,metalness:0,envMapIntensity:.22});
const interiorDeskMat=new THREE.MeshStandardMaterial({color:0x74533a,roughness:.6,metalness:.05,envMapIntensity:.35});
const interiorDarkMat=new THREE.MeshStandardMaterial({color:0x303a41,roughness:.55,metalness:.22,envMapIntensity:.55});
const interiorWarmLight=new THREE.MeshStandardMaterial({color:0xfff0d2,emissive:0xffd79a,emissiveIntensity:3.0,roughness:.5,metalness:0});
const interiorCoolLight=new THREE.MeshStandardMaterial({color:0xe6f4ff,emissive:0xbfe4ff,emissiveIntensity:2.5,roughness:.5,metalness:0});
const interiorScreenMat=new THREE.MeshStandardMaterial({color:0x8fd0ff,emissive:0x4aa8ff,emissiveIntensity:2.2,roughness:.4,metalness:0});
function interiorGroup(x,y0,z,rot=0){
 const g=new THREE.Group();g.position.set(x,y0,z);if(rot)g.rotation.y=rot;staticRoot.add(g);return g;
}
function buildBoxInterior(x,z,y0,w,d,h,kind,rot=0,unit=12){
 const floors=Math.max(1,Math.round(h/unit))*4,floorH=h/floors;
 const g=interiorGroup(x,y0,z,rot);
 const rng=seeded(Math.floor(Math.abs(x*73+z*131+h*17))%100000+31);
 const W=w-.64,D=d-.64;
 const warm=kind==='bronze'||kind==='dark';
 const lightMat=warm?interiorWarmLight:interiorCoolLight;
 const coreW=Math.max(1.25,w*.30),coreD=Math.max(1.25,d*.34);
 meshBox(g,coreW,h-.72,coreD,interiorCoreMat,0,.36+(h-.72)/2,0);
 for(let f=0;f<floors;f++){
  const yb=f*floorH;
  if(f>0)meshBox(g,W,.32,D,interiorSlabMat,0,yb+.18,0);
  const ceilY=yb+floorH-.10;
  // suspended ceiling light strips
  const nL=w>8?3:2;
  for(let i=0;i<nL;i++){
   const lx=(i-(nL-1)/2)*(W/(nL+.6));
   meshBox(g,Math.min(2.2,W/nL*.5),.07,.32,lightMat,lx,ceilY,(rng()-.5)*D*.5,false);
  }
  const roomH=floorH-.5;
  if(roomH<1.45)continue;
  // a few vacant floors keep the skyline believable
  if(rng()<.2)continue;
  const sideX=rng()<.5?1:-1;
  const nDesk=1+Math.floor(rng()*2);
  for(let k=0;k<nDesk;k++){
   const dx=sideX*(coreW/2+(W/2-coreW/2)*(.42+rng()*.36));
   const dz=(rng()-.5)*D*.6;
   const deskW=.95+rng()*.45,deskD=.54+rng()*.24;
   meshBox(g,deskW,.05,deskD,interiorDeskMat,dx,yb+.78,dz);
   meshBox(g,deskW*.86,.6,.05,interiorDarkMat,dx,yb+.46,dz+(rng()<.5?.2:-.2));
   if(rng()<.72)meshBox(g,.4,.27,.035,interiorScreenMat,dx+(rng()-.5)*.2,yb+.95,dz-(rng()<.5?.15:-.15),false);
   meshBox(g,.4,.46,.4,interiorDarkMat,dx+.12,yb+.25,dz+(rng()<.5?.5:-.5));
  }
  // interior partition from the core toward the facade
  if(rng()<.8&&floors>1){
   if(rng()<.5){
    const lenX=W/2-coreW/2-.25;
    const pz=(rng()<.5?1:-1)*(coreD/2+(D/2-coreD/2)*(.34+rng()*.32));
    const ph=Math.min(2.45,roomH);
    meshBox(g,lenX,ph,.16,interiorWallMat,(rng()<.5?1:-1)*(coreW/2+lenX/2),yb+.32+ph/2,pz);
   }else{
    const lenZ=D/2-coreD/2-.25;
    const px=(rng()<.5?1:-1)*(coreW/2+(W/2-coreW/2)*(.34+rng()*.32));
    const ph=Math.min(2.45,roomH);
    meshBox(g,.16,ph,lenZ,interiorWallMat,px,yb+.32+ph/2,(rng()<.5?1:-1)*(coreD/2+lenZ/2));
   }
  }
  // lounge corner or planter near the opposite glass wall
  if(rng()<.5){
   const px=-sideX*(W/2-.95),pz=(rng()-.5)*D*.5;
   meshBox(g,.72,.46,.72,interiorDarkMat,px,yb+.55,pz);
   const pl=meshSph(g,.4,8,hedgeMat,px,yb+1.04,pz,false);pl.scale.set(1,1.15,1);
  }else{
   const px=-sideX*(W/2-1.28),pz=(rng()-.5)*D*.5;
   meshBox(g,1.85,.42,.74,interiorDarkMat,px,yb+.57,pz);
   meshBox(g,.42,.36,.7,interiorWallMat,px-.95,yb+.52,pz);meshBox(g,.42,.36,.7,interiorWallMat,px+.95,yb+.52,pz);
  }
 }
 meshBox(g,W,.28,D,interiorSlabMat,0,h-.3,0,false);
}
function buildCylInterior(x,z,y0,rTop,rBot,h,kind,opts={}){
 const unit=opts.unit||12;
 const floors=Math.max(1,Math.round(h/unit))*4,floorH=h/floors;
 const g=interiorGroup(x,y0,z,0);
 g.scale.set(opts.sx||1,1,opts.sz||1);
 const rng=seeded(Math.floor(Math.abs(x*59+z*97+h*13))%100000+17);
 const warm=kind==='bronze'||kind==='dark';
 const lightMat=warm?interiorWarmLight:interiorCoolLight;
 const rAt=y=>rBot+(rTop-rBot)*clamp(y/h,0,1);
 const rMid=(rTop+rBot)/2,coreR=Math.max(.55,rMid*.40);
 meshCyl(g,coreR*.96,coreR,h-.72,14,interiorCoreMat,0,.36+(h-.72)/2,0);
 const nCol=Math.max(5,Math.min(10,Math.round(rMid*2.1)));
 for(let i=0;i<nCol;i++){
  const a=i/nCol*Math.PI*2+.2,rr=rAt(h*.5)-.55;
  meshCyl(g,.16,.19,h-.72,6,concreteLight,Math.cos(a)*rr,.36+(h-.72)/2,Math.sin(a)*rr);
 }
 for(let f=0;f<floors;f++){
  const yb=f*floorH,rr=Math.max(.5,rAt(yb+floorH*.5)-.05);
  if(f>0)meshCyl(g,rr-.34,rr-.34,.30,18,interiorSlabMat,0,yb+.18,0);
  const ceilY=yb+floorH-.10;
  const nL=Math.max(1,Math.round(rr/2.2));
  for(let i=0;i<nL;i++){
   const a=i/nL*Math.PI*2+rng()*.8,rad=coreR+(rr-coreR)*.55;
   const l=meshBox(g,Math.min(1.8,rr*.55),.07,.28,lightMat,Math.cos(a)*rad,ceilY,Math.sin(a)*rad,false);l.rotation.y=-a+Math.PI/2;
  }
  const roomR=rr-coreR-.7;
  if(roomR>1.0&&floorH>1.6&&rng()>.22){
   const nF=1+Math.floor(rng()*2);
   for(let k=0;k<nF;k++){
    const a=rng()*Math.PI*2,rad=coreR+.7+rng()*Math.max(.05,roomR-.55);
    const dx=Math.cos(a)*rad,dz=Math.sin(a)*rad;
    const desk=meshBox(g,1.0,.05,.58,interiorDeskMat,dx,yb+.77,dz);desk.rotation.y=-a+Math.PI/2;
    const mon=meshBox(g,.38,.26,.04,interiorScreenMat,dx,yb+.95,dz,false);mon.rotation.y=-a+Math.PI/2;
    const ch=meshBox(g,.4,.44,.4,interiorDarkMat,dx+Math.cos(a)*.45,yb+.24,dz+Math.sin(a)*.45);ch.rotation.y=-a;
   }
   if(rng()<.62){
    const a=rng()*Math.PI*2,len=Math.max(.6,rr-coreR-.45),rm=(coreR+rr-.25)/2,ph=Math.min(2.4,floorH-.55);
    const wall=meshBox(g,len,ph,.14,interiorWallMat,Math.cos(a)*rm,yb+.34+ph/2,Math.sin(a)*rm);wall.rotation.y=-a;
   }
  }
 }
 meshCyl(g,Math.max(.4,rAt(h)-.34),Math.max(.4,rAt(h)-.34),.26,18,interiorSlabMat,0,h-.29,0,false);
}
// Glazed ground-floor lobby: transparent shopfront glazing + visible interior (floor, lift core, desk, lounge, lights)
function addLobbyGlazing(parent,w,d,gh){
 shopBand(parent,w-.7,gh-.5,.14,0,gh/2+.05,d/2-.03,lobbyGlassMat);
 shopBand(parent,w-.7,gh-.5,.14,0,gh/2+.05,-d/2+.03,lobbyGlassMat);
 shopBand(parent,.14,gh-.5,d-.7,w/2-.03,gh/2+.05,0,lobbyGlassMat);
 shopBand(parent,.14,gh-.5,d-.7,-w/2+.03,gh/2+.05,0,lobbyGlassMat);
 meshBox(parent,w-1.05,.10,d-1.05,interiorFloorMat,0,.37,0,false);
 meshBox(parent,w-.95,.12,d-.95,interiorWallMat,0,gh-.09,0,false);
 const cw=Math.max(2.0,w*.26),cd=Math.max(2.0,d*.30),ch=gh-.82;
 meshBox(parent,cw,ch,cd,interiorCoreMat,0,.42+ch/2,0);
 meshBox(parent,1.45,Math.min(2.25,ch-.2),.06,interiorDarkMat,0,.42+Math.min(2.25,ch-.2)/2,cd/2+.035);
 meshBox(parent,1.0,.06,.09,interiorWarmLight,0,.42+Math.min(2.25,ch-.2)+.16,cd/2+.06,false);
 // warm ceiling light cove
 const nLights=Math.max(2,Math.round(w/4.2));
 for(let i=0;i<nLights;i++){
  const lx=(i-(nLights-1)/2)*(w/(nLights+.6));
  meshBox(parent,w/(nLights*1.9),.07,.34,interiorWarmLight,lx,gh-.22,d*.25,false);
  meshBox(parent,w/(nLights*1.9),.07,.34,interiorWarmLight,lx,gh-.22,-d*.25,false);
 }
 // lobby columns around the core
 for(const sx of [-1,1])for(const sz of [-1,1])meshBox(parent,.4,ch,.4,concreteLight,sx*(cw/2+.68),.42+ch/2,sz*(cd/2+.62));
 // reception desk
 const dx=-w*.20,dz=d/2-1.5;
 meshBox(parent,Math.min(3.4,w*.24),.72,.56,interiorDeskMat,dx,.42+.36,dz);
 meshBox(parent,Math.min(3.7,w*.26),.07,.74,interiorWallMat,dx,1.16,dz);
 meshBox(parent,Math.min(2.2,w*.15),.34,.05,interiorDarkMat,dx,.99,dz-.31);
 // lounge seating & low table opposite the desk
 const lx=w*.22,lz=-d*.22;
 meshBox(parent,1.85,.42,.74,interiorDarkMat,lx,.42+.21,lz);
 meshBox(parent,1.85,.46,.14,interiorDarkMat,lx,.42+.42+.21,lz-.3);
 meshBox(parent,.82,.36,.82,interiorDarkMat,lx,.42+.18,lz+.95);
 meshBox(parent,.72,.36,.72,interiorDeskMat,lx,.42+.2,lz+.95);
 // planters at the glazed corners
 for(const s of [-1,1]){
  const px=s*(w/2-1.3),pz=d/2-1.3;
  meshBox(parent,.78,.46,.78,interiorDarkMat,px,.42+.23,pz);
  const pl=meshSph(parent,.44,8,hedgeMat,px,1.12,pz,false);pl.scale.set(1,1.18,1);
  const px2=s*(w/2-1.35),pz2=-d/2+1.35;
  meshBox(parent,.7,.44,.7,interiorDarkMat,px2,.42+.22,pz2);
  const pl2=meshSph(parent,.4,8,hedgeMat,px2,1.08,pz2,false);pl2.scale.set(1,1.15,1);
 }
}
function makeShopGlassTexture(){
 return canvasTex(512,128,(g,w,h)=>{
  g.clearRect(0,0,w,h);
  for(let b=0;b<4;b++){
   const x=b*128,gy=8,gh=h-24;
   const gr=g.createLinearGradient(0,gy,0,gy+gh);
   gr.addColorStop(0,'rgba(190,226,240,.30)');gr.addColorStop(.5,'rgba(150,196,214,.15)');gr.addColorStop(1,'rgba(96,140,160,.22)');
   g.fillStyle=gr;g.fillRect(x+6,gy,116,gh);
   g.fillStyle='rgba(255,255,255,.08)';g.beginPath();g.moveTo(x+22,gy);g.lineTo(x+58,gy);g.lineTo(x+30,gy+gh);g.lineTo(x-4,gy+gh);g.closePath();g.fill();
   // dark opaque frames, transom & door split
   g.fillStyle='#142128';g.fillRect(x,0,6,h);g.fillRect(x+122,0,6,h);g.fillRect(x,0,128,7);g.fillRect(x,h-15,128,15);
   g.fillStyle='rgba(20,33,40,.92)';g.fillRect(x+6,gy+9,116,4);g.fillRect(x+61,gy,5,gh);
   // kick plates & brass handles
   g.fillStyle='rgba(22,34,40,.85)';g.fillRect(x+8,h-32,52,17);g.fillRect(x+68,h-32,52,17);
   g.fillStyle='#c9b489';g.fillRect(x+56,gy+gh*.52,2.4,18);g.fillRect(x+70,gy+gh*.52,2.4,18);
   // sign strip glow above the glass
   g.fillStyle='rgba(255,226,170,.18)';g.fillRect(x+10,gy+16,108,10);
  }
 });
}
const shopGlassTex=makeShopGlassTexture();
const lobbyGlassMat=new THREE.MeshPhysicalMaterial({map:shopGlassTex,transparent:true,depthWrite:false,roughness:.08,metalness:.16,clearcoat:1,clearcoatRoughness:.05,envMapIntensity:2.8});
lobbyGlassMat.name='lobby-glass';
const shopTex=canvasTex(512,128,(g,w,h)=>{
 g.fillStyle='#16222a';g.fillRect(0,0,w,h);
 const rng=seeded(3141);
 for(let b=0;b<4;b++){
  const x=b*128+6,wd=116,warm=b%2===0;
  const gr=g.createLinearGradient(0,8,0,h-10);
  if(warm){gr.addColorStop(0,'#ffe0a8');gr.addColorStop(.35,'#e9aa5e');gr.addColorStop(1,'#3d2a1c');}
  else{gr.addColorStop(0,'#c3e4ee');gr.addColorStop(.4,'#6f9bac');gr.addColorStop(1,'#1f303a');}
  g.fillStyle=gr;g.fillRect(x,8,wd,h-16);
  g.fillStyle='rgba(26,20,14,.55)';
  for(let i=0;i<5;i++){const sx=x+10+rng()*(wd-34),sy=h-22-rng()*48,sw=8+rng()*18,sh=8+rng()*28;g.fillRect(sx,sy,sw,sh);}
  g.fillStyle='rgba(18,14,10,.78)';g.fillRect(x,h-23,wd,15);
  g.fillStyle='#13202a';g.fillRect(x+wd*.5-2,8,4,h-16);g.fillRect(x,h*.56,wd,3);
  const rg=g.createRadialGradient(x+wd*.25,22,0,x+wd*.25,22,42);rg.addColorStop(0,'rgba(255,250,232,.8)');rg.addColorStop(1,'rgba(255,250,232,0)');g.fillStyle=rg;g.fillRect(x,8,wd,h-16);
 }
 g.fillStyle='#0e171d';for(let b=0;b<=4;b++)g.fillRect(b*128-3,0,6,h);g.fillRect(0,0,w,5);g.fillRect(0,h-6,w,6);
});
shopTex.wrapS=THREE.RepeatWrapping;shopTex.wrapT=THREE.ClampToEdgeWrapping;
const shopMat=new THREE.MeshStandardMaterial({map:shopTex,emissiveMap:shopTex,emissive:0xffffff,emissiveIntensity:.62,roughness:.2,metalness:.32,envMapIntensity:1.1});
shopMat.name='storefront';
const storefrontGlass=new THREE.MeshStandardMaterial({color:0x1b2c34,roughness:.14,metalness:.6,emissive:0xffb060,emissiveIntensity:.26,envMapIntensity:1.3});
const whiteFinMat=new THREE.MeshStandardMaterial({color:0xe9e6dc,roughness:.5,metalness:.15,envMapIntensity:.6});whiteFinMat.name='white-fin';
const bronzeFinMat=new THREE.MeshStandardMaterial({color:0x6d5330,roughness:.42,metalness:.65,envMapIntensity:1.0});bronzeFinMat.name='bronze-fin';
const canopyDarkMat=new THREE.MeshStandardMaterial({color:0x252e33,roughness:.5,metalness:.55,envMapIntensity:.9});canopyDarkMat.name='canopy';
const canopyBronzeMat=new THREE.MeshStandardMaterial({color:0x5f4a2d,roughness:.45,metalness:.6,envMapIntensity:.9});
const crownGlowMat=new THREE.MeshStandardMaterial({color:0xfff3d8,emissive:0xffe2a8,emissiveIntensity:2.1,roughness:.4,metalness:.1});
const beaconMat=new THREE.MeshStandardMaterial({color:0xff5a48,emissive:0xff2a1a,emissiveIntensity:2.8,roughness:.4});
const goldMat=new THREE.MeshStandardMaterial({color:0xc9a45a,roughness:.32,metalness:.85,envMapIntensity:1.3});goldMat.name='gold';
const poolWaterMat=new THREE.MeshStandardMaterial({color:0x2fa2b8,roughness:.06,metalness:.35,envMapIntensity:1.6,emissive:0x0d4a58,emissiveIntensity:.35});
const poolTileMat=new THREE.MeshStandardMaterial({color:0xe6e1d2,roughness:.6});

// ===== Facade mesh helpers =====
function setBoxFacadeUV(geo,w,h,d,ru,rv,rd){
 const uv=geo.attributes.uv;
 const uu=[rd,rd,ru,ru,ru,ru],vv=[rv,rv,rd,rd,rv,rv];
 for(let f=0;f<6;f++)for(let k=0;k<4;k++){const i=f*4+k;uv.setXY(i,uv.getX(i)*Math.max(1,uu[f]),uv.getY(i)*Math.max(1,vv[f]));}
 uv.needsUpdate=true;return geo;
}
function facadeBox(x,z,y0,w,d,h,mat,opts={}){
 const u=opts.unit||12;
 const geo=setBoxFacadeUV(new THREE.BoxGeometry(w,h,d),w,h,d,Math.round(w/u),Math.round(h/u),Math.round(d/u));
 const glassKind=mat.name&&GLASS_KIND_OF[mat.name];
 const useGlass=glassKind&&opts.interior!==false;
 const m=new THREE.Mesh(geo,useGlass?GLASS_FACADE[glassKind]:(glassKind?FACADE[glassKind]:mat));m.position.set(x,y0+h/2,z);if(opts.rot)m.rotation.y=opts.rot;
 if(useGlass){m.castShadow=false;m.receiveShadow=false;}else{m.castShadow=opts.cast!==false;m.receiveShadow=true;}
 staticRoot.add(m);
 if(useGlass)buildBoxInterior(x,z,y0,w,d,h,glassKind,opts.rot||0,u);
 return m;
}
function facadeCyl(x,z,y0,rTop,rBot,h,mat,opts={}){
 const geo=new THREE.CylinderGeometry(rTop,rBot,h,opts.seg||28,1,!!opts.open);
 const u=opts.unit||12;
 const ru=Math.max(1,Math.round(2*Math.PI*Math.max(rTop,rBot)/u)),rv=Math.max(1,Math.round(h/u));
 const uv=geo.attributes.uv;for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*ru,uv.getY(i)*rv);
 const glassKind=mat.name&&GLASS_KIND_OF[mat.name];
 const useGlass=glassKind&&opts.interior!==false;
 const m=new THREE.Mesh(geo,useGlass?GLASS_FACADE[glassKind]:(glassKind?FACADE[glassKind]:mat));m.position.set(x,y0+h/2,z);if(opts.sx)m.scale.x=opts.sx;if(opts.sz)m.scale.z=opts.sz;if(opts.rot)m.rotation.y=opts.rot;
 if(useGlass){m.castShadow=false;m.receiveShadow=false;}else{m.castShadow=opts.cast!==false;m.receiveShadow=true;}
 staticRoot.add(m);
 if(useGlass)buildCylInterior(x,z,y0,rTop,rBot,h,glassKind,{...opts,unit:u});
 return m;
}
function shopBand(parent,w,h,d,x,y,z,mat=shopMat){
 const geo=mat===shopMat?setBoxFacadeUV(new THREE.BoxGeometry(w,h,d),w,h,d,Math.max(1,Math.round(Math.max(w,d)/12)),1,Math.max(1,Math.round(Math.max(w,d)/12))):new THREE.BoxGeometry(w,h,d);
 const m=new THREE.Mesh(geo,mat);m.position.set(x,y,z);m.castShadow=false;m.receiveShadow=mat===shopMat;parent.add(m);return m;
}
function addParapet(x,z,y,w,d,mat=concreteLight,h=.8,t=.3){
 meshBox(staticRoot,w,h,t,mat,x,y+h/2,z+d/2-t/2);
 meshBox(staticRoot,w,h,t,mat,x,y+h/2,z-d/2+t/2);
 meshBox(staticRoot,t,h,d-t*2,mat,x+w/2-t/2,y+h/2,z);
 meshBox(staticRoot,t,h,d-t*2,mat,x-w/2+t/2,y+h/2,z);
}
function addRoundParapet(x,z,y,r,mat=concreteLight,h=.7,thick=.28,sx=1,sz=1){
 const ring=new THREE.Mesh(new THREE.TorusGeometry(r,h/2,6,28),mat);
 // torus lies flat in XY; rotate to XZ and raise
 ring.rotation.x=Math.PI/2;ring.position.set(x,y+h/2,z);ring.scale.set(sx,sz,1);ring.castShadow=true;ring.receiveShadow=true;staticRoot.add(ring);
}
function addRoofMech(x,z,y,w,d,h,mat=concreteDark){
 meshBox(staticRoot,w,h,d,mat,x,y+h/2,z);
 meshBox(staticRoot,w+.3,.16,d+.3,roofMat,x,y+h+.08,z);
 meshBox(staticRoot,w*.32,.6,d*.32,metalPole,x-w*.22,y+h+.44,z+d*.16);
 meshBox(staticRoot,w*.22,.42,d*.22,metalPole,x+w*.24,y+h+.36,z-d*.18);
}
function addSpire(x,z,y,h,r0=.34,r1=.06,mat=metalPole,beacon=true){
 const m=new THREE.Mesh(new THREE.CylinderGeometry(r1,r0,h,8),mat);m.position.set(x,y+h/2,z);m.castShadow=true;staticRoot.add(m);
 const tip=meshSph(staticRoot,.3,10,beaconMat,x,y+h+.12,z);tip.castShadow=false;
 return m;
}
function addPodium(cx,cz,w,d,h,opts={}){
 const y0=CITY_Y+.225,rot=opts.rot||0,pierMat=opts.pierMat||concreteLight,canopyMat=opts.canopyMat||canopyDarkMat,upperMat=opts.mat||FACADE.stone;
 const g=new THREE.Group();g.position.set(cx,y0,cz);g.rotation.y=rot;staticRoot.add(g);
 const upperFloors=Math.max(1,Math.round((h-4.2)/3)),upperH=upperFloors*3,gh=h-upperH;
 // ground-floor glazed lobby with visible interior
 addLobbyGlazing(g,w,d,gh);
 // base plinth
 meshBox(g,w+.1,.34,d+.1,concreteDark,0,.17,0,false);
 // stone/glass upper storeys (one facade bay ≈3m, one floor = 3m)
 {
  const geo=new THREE.BoxGeometry(w, upperH, d);
  const uv=geo.attributes.uv,ruW=Math.max(1,Math.round(w/12)),ruD=Math.max(1,Math.round(d/12)),vf=upperFloors/4;
  const uu=[ruD,ruD,1,1,ruW,ruW],vv=[vf,vf,1,1,vf,vf];
  for(let f=0;f<6;f++)for(let k=0;k<4;k++){const i=f*4+k;uv.setXY(i,uv.getX(i)*uu[f],uv.getY(i)*vv[f]);}
  uv.needsUpdate=true;
  const um=new THREE.Mesh(geo,upperMat);um.position.set(0,gh+upperH/2,0);um.castShadow=true;um.receiveShadow=true;g.add(um);
 }
 // corner piers & intermediate columns
 for(const sx of [-1,1])for(const sz of [-1,1])meshBox(g,.78,h+.15,.78,pierMat,sx*(w/2-.3),(h+.15)/2,sz*(d/2-.3));
 for(const sz of [-1,1]){
  const n=Math.max(2,Math.round(w/6));
  for(let i=1;i<n;i++)meshBox(g,.42,gh,.34,pierMat,-w/2+i*w/n,gh/2,sz*(d/2+.03));
 }
 for(const sx of [-1,1]){
  const n=Math.max(2,Math.round(d/6));
  for(let i=1;i<n;i++)meshBox(g,.34,gh,.42,pierMat,sx*(w/2+.03),gh/2,-d/2+i*d/n);
 }
 // canopy / cornice wrapping the podium
 const cy=gh+.35;
 meshBox(g,w+1.0,.26,1.0,canopyMat,0,cy,d/2+.42);
 meshBox(g,w+1.0,.26,.7,canopyMat,0,cy,-d/2+.28);
 meshBox(g,1.0,.26,d+.6,canopyMat,w/2+.42,cy,0);
 meshBox(g,1.0,.26,d+.6,canopyMat,-w/2-.42,cy,0);
 meshBox(g,w+1.1,.1,.14,concreteLight,0,cy+.18,d/2+.92,false);
 meshBox(g,1.02,.1,d+1.0,concreteLight,w/2+.92,cy+.18,0,false);
 meshBox(g,1.02,.1,d+1.0,concreteLight,-w/2-.92,cy+.18,0,false);
 // awnings along the front
 const awnCount=Math.max(2,Math.floor(w/6));
 for(let i=0;i<awnCount;i++){
  const ax=-w/2+(i+.5)*w/awnCount;const am=opts.awnMats?opts.awnMats[i%opts.awnMats.length]:awningMats[i%awningMats.length];
  const aw=meshBox(g,w/awnCount*.62,.09,1.05,am,ax,gh-.65,d/2+.52,false);aw.rotation.x=.26;
  meshBox(g,w/awnCount*.62,.22,.05,am,ax,gh-.95,d/2+.98,false);
 }
 // roof slab & terrace
 meshBox(g,w+.26,.2,d+.26,roofMat,0,h+.1,0,false);
 addParapetLocal(g,0,0,h+.2,w+.26,d+.26,opts.parapetMat||concreteLight,.75,.28);
 if(opts.terrace!==false){
  // planters along the terrace edge
  for(const sx of [-1,1]){
   meshBox(g,2.4,.5,.9,concreteMat,sx*(w/2-2),h+.45,d/2-1.1);
   const hg=meshBox(g,2.2,.55,.75,hedgeMat,sx*(w/2-2),h+.95,d/2-1.1);hg.castShadow=true;
  }
 }
 addColliderBox(cx,cz,w/2+.18,d/2+.18,rot);
 return y0+h+.2;
}
function addParapetLocal(parent,ox,oz,y,w,d,mat,h,t){
 const put=(x,z,ww,dd)=>meshBox(parent,ww,h,dd,mat,ox+x,y+h/2,oz+z);
 put(0,d/2-t/2,w,t);put(0,-d/2+t/2,w,t);put(w/2-t/2,0,t,d-t*2);put(-w/2+t/2,0,t,d-t*2);
}
function addRoofMechLocal(parent,x,y,z,w,d,h,mat=concreteDark){
 meshBox(parent,w,h,d,mat,x,y+h/2,z);
 meshBox(parent,w+.25,.14,d+.25,roofMat,x,y+h+.07,z,false);
}
function addHelipad(x,z,y,r=2.3){
 const tex=canvasTex(256,256,(g,w,h)=>{
  g.fillStyle='#2e3539';g.fillRect(0,0,w,h);
  g.strokeStyle='#e8e2d2';g.lineWidth=8;g.beginPath();g.arc(w/2,h/2,w*.42,0,Math.PI*2);g.stroke();
  g.fillStyle='#e8e2d2';g.font='bold 118px sans-serif';g.textAlign='center';g.textBaseline='middle';g.fillText('H',w/2,h/2+6);
 });
 const geo=new THREE.CylinderGeometry(r,r,.16,28);const mat=new THREE.MeshStandardMaterial({map:tex,roughness:.8});
 // planar UVs for the top cap
 const uv=geo.attributes.uv;for(let i=0;i<uv.count;i++){const x=uv.getX(i),yy=uv.getY(i);uv.setXY(i,x,yy);}
 const m=new THREE.Mesh(geo,mat);m.position.set(x,y+.08,z);m.receiveShadow=true;m.castShadow=false;staticRoot.add(m);
}
function makeBillboardTexture(kind){
 const S=512,H=256;
 return canvasTex(S,H,(g,w,h)=>{
  if(kind==='hotel'){
   const gr=g.createLinearGradient(0,0,w,h);gr.addColorStop(0,'#1c1230');gr.addColorStop(.5,'#7a2450');gr.addColorStop(1,'#e0703c');g.fillStyle=gr;g.fillRect(0,0,w,h);
   g.fillStyle='rgba(0,0,0,.25)';for(let i=0;i<7;i++)g.fillRect(i*80-10,h*.62,64,h*.5);
   g.fillStyle='#fff3d6';g.font='bold 96px Outfit, sans-serif';g.textAlign='center';g.textBaseline='middle';g.fillText('HOTEL',w/2,h*.42);
   g.fillStyle='#ffd9a0';g.font='600 28px Outfit, sans-serif';g.fillText('SUNSET  ·  ROOFTOP POOL  ·  LA',w/2,h*.76);
  }else if(kind==='downtown'){
   const gr=g.createLinearGradient(0,0,w,h);gr.addColorStop(0,'#072a3a');gr.addColorStop(.55,'#0e6a84');gr.addColorStop(1,'#3ec0c8');g.fillStyle=gr;g.fillRect(0,0,w,h);
   g.strokeStyle='rgba(255,255,255,.35)';g.lineWidth=4;for(let i=0;i<5;i++){g.beginPath();g.moveTo(-20+i*40,h);g.lineTo(120+i*70,0);g.stroke();}
   g.fillStyle='#ffffff';g.font='bold 92px Outfit, sans-serif';g.textAlign='center';g.textBaseline='middle';g.fillText('MADAR',w/2,h*.4);
   g.fillStyle='#ffe6ae';g.font='600 26px Outfit, sans-serif';g.fillText('DOWNTOWN  ·  LOS ANGELES',w/2,h*.75);
  }else{
   const gr=g.createLinearGradient(0,0,w,h);gr.addColorStop(0,'#2b1608');gr.addColorStop(1,'#b9541e');g.fillStyle=gr;g.fillRect(0,0,w,h);
   g.fillStyle='#ffe9c4';g.font='bold 84px Outfit, sans-serif';g.textAlign='center';g.textBaseline='middle';g.fillText('PACIFIC',w/2,h*.4);
   g.fillStyle='#2b1608';g.fillRect(w*.12,h*.63,w*.76,42);g.fillStyle='#ffe9c4';g.font='600 26px Outfit, sans-serif';g.fillText('COASTAL  GRAND  HOTEL',w/2,h*.715);
  }
 });
}
function addBillboard(x,y,z,w,h,yaw,tex){
 const g=new THREE.Group();g.position.set(x,y,z);g.rotation.y=yaw;staticRoot.add(g);
 meshBox(g,w+.6,h+.6,.4,metalPole,0,h/2,0);
 const mat=new THREE.MeshStandardMaterial({map:tex,emissiveMap:tex,emissive:0xffffff,emissiveIntensity:.75,roughness:.4,metalness:.15});
 const scr=new THREE.Mesh(new THREE.PlaneGeometry(w,h),mat);scr.position.set(0,h/2,.21);g.add(scr);
 for(const sx of [-1,1])meshBox(g,.24,4.2,.24,metalPole,sx*w*.34,-2.1,0);
}

// ===== Downtown towers =====
// --- Block A1: cylindrical glass cluster (Bonaventure-inspired) ---
{
 const x=36.5,z=-54,base=CITY_Y+.225;
 const top=addPodium(x,z,16.4,14.4,7.4,{mat:FACADE.stone,canopyMat:canopyBronzeMat,unit:8});
 const ty=CITY_Y+.225; // tower shafts start from the podium terrace level (~top-.2)
 const shaftY=ty+7.4;
 for(const [ox,oz] of [[-3.7,-3.0],[3.7,-3.0],[-3.7,3.0],[3.7,3.0]]){
  facadeCyl(x+ox,z+oz,shaftY,2.75,2.75,49,FACADE.silver,{seg:26});
  const cap=meshCyl(staticRoot,2.92,2.92,.3,26,roofMat,x+ox,shaftY+49+.15,z+oz);cap.castShadow=false;
  addRoundParapet(x+ox,z+oz,shaftY+49+.32,2.82,whiteFinMat,.55,.22);
 }
 facadeCyl(x,z,shaftY,3.45,3.45,63,FACADE.blue,{seg:30});
 const capC=meshCyl(staticRoot,3.62,3.62,.34,30,roofMat,x,shaftY+63+.17,z);capC.castShadow=false;
 addRoundParapet(x,z,shaftY+63+.34,3.5,whiteFinMat,.6,.24);
 addHelipad(x,z,shaftY+63+.55,2.35);
 addSpire(x,z,shaftY+63.7,7.5,.16,.05,metalPole);
 addColliderBox(x,z,8.4,7.4);
}

// --- Block A2: silver tower with vertical fins and crown ---
{
 const x=36.5,z=-26,base=CITY_Y+.225;
 addPodium(x,z,16.6,15,6.6,{mat:FACADE.stone,canopyMat:canopyDarkMat,unit:8});
 const y0=base+6.6,h=82;
 facadeBox(x,z,y0,14,12.4,h,FACADE.silver);
 // vertical accent fins
 for(const sx of [-1,1]){
  meshBox(staticRoot,.62,h+.4,.85,whiteFinMat,x+sx*7.0,y0+h/2,z+6.0);
  meshBox(staticRoot,.62,h+.4,.85,whiteFinMat,x+sx*7.0,y0+h/2,z-6.0);
  meshBox(staticRoot,.42,h,.42,whiteFinMat,x+sx*7.05,y0+h/2,z);
 }
 for(const sz of [-1,1])meshBox(staticRoot,.8,h,.5,whiteFinMat,x,y0+h/2,z+sz*6.25);
 // mechanical floors (banded louvres)
 for(const yy of [22,55]){
  meshBox(staticRoot,14.35,1.5,12.75,metalPole,x,y0+yy,z);
 }
 meshBox(staticRoot,14.3,1.2,12.7,concreteDark,x,y0+40.5,z);
 // roof + crown
 meshBox(staticRoot,14.4,.4,12.8,roofMat,x,y0+h+.2,z,false);
 addParapet(x,z,y0+h+.4,14.4,12.8,whiteFinMat,.85,.32);
 const cy=y0+h+.4;
 facadeBox(x,z,cy,8.4,7.4,7.5,FACADE.dark);
 meshBox(staticRoot,9.2,.5,8.2,whiteFinMat,x,cy+7.75,z,false);
 addRoofMech(x,z,cy+8,4.2,3.6,1.6);
 addSpire(x,z,cy+8,14,.38,.06,whiteFinMat,true);
 addColliderBox(x,z,7.2,6.4);
}

// --- Block A3: bronze curtain-wall slab ---
{
 const x=36.5,z=2,base=CITY_Y+.225;
 addPodium(x,z,17,14.6,6.2,{mat:FACADE.terracotta,canopyMat:canopyBronzeMat,unit:8});
 const y0=base+6.2,h=58;
 facadeBox(x,z,y0,13.6,11.6,h,FACADE.bronze);
 for(const sx of [-1,1])for(const sz of [-1,1])meshBox(staticRoot,.8,h+.2,.8,bronzeFinMat,x+sx*6.7,y0+h/2,z+sz*5.7);
 for(let k=1;k<=3;k++){const yy=y0+k*14.5;meshBox(staticRoot,14.0,.5,12.0,bronzeFinMat,x,yy,z);}
 // vertical center rib on the front
 meshBox(staticRoot,.75,h, .5,bronzeFinMat,x,y0+h/2,z+5.92);
 meshBox(staticRoot,5.6,h,.4,bronzeFinMat,x-4,y0+h/2,z-5.92);
 // roof
 meshBox(staticRoot,14.0,.36,12.0,roofMat,x,y0+h+.18,z,false);
 addParapet(x,z,y0+h+.36,14.0,12.0,bronzeFinMat,.75,.3);
 addRoofMech(x,z,y0+h+.36,4.4,3.8,1.8);
 // rooftop sign panel
 const signTex=canvasTex(256,96,(g,w,h)=>{g.fillStyle='#2a1c0d';g.fillRect(0,0,w,h);g.fillStyle='#ffd88a';g.font='bold 54px Outfit, sans-serif';g.textAlign='center';g.textBaseline='middle';g.fillText('PACIFIC',w/2,h/2+2);});
 const sm=new THREE.MeshStandardMaterial({map:signTex,emissiveMap:signTex,emissive:0xffffff,emissiveIntensity:.85,roughness:.5});
 const sg=new THREE.Group();sg.position.set(x,y0+h+.5,z+5.2);staticRoot.add(sg);
 meshBox(sg,8.2,2.9,.3,metalPole,0,3.0,0);
 const sp=new THREE.Mesh(new THREE.PlaneGeometry(7.6,2.5),sm);sp.position.set(0,3.0,.17);sg.add(sp);
 for(const sx of [-3,-1.5,0,1.5,3])meshBox(sg,.16,1.9,.16,metalPole,sx,.95,-.05);
 addColliderBox(x,z,7.0,6.0);
}

// --- Block A4: art-deco civic tower (City Hall-inspired) ---
{
 const x=36.5,z=31,base=CITY_Y+.225;
 // stepped base block
 facadeBox(x,z,base,15,13,19,FACADE.stone);
 // colonnaded portico facing the avenue (south, +z)
 const pz=z+6.5+1.4;
 for(let i=0;i<6;i++){const px=x-5.5+i*2.2;meshCyl(staticRoot,.34,.42,6.6,12,concreteLight,px,base+3.5,pz);meshBox(staticRoot,.86,.34,.86,concreteLight,px,base+6.95,pz);}
 meshBox(staticRoot,13.6,1.15,2.8,concreteLight,x,base+7.75,pz-.1);
 meshBox(staticRoot,14.4,.4,3.3,concreteLight,x,base+8.45,pz-.15);
 meshBox(staticRoot,6.4,5.6,.3,storefrontGlass,x,base+2.9,z+6.56,false);
 // central tower, stepped
 const y1=base+19;
 facadeBox(x,z,y1,9.6,9.2,17,FACADE.stone);
 // corner buttress piers on upper tower
 for(const sx of [-1,1])for(const sz of [-1,1])meshBox(staticRoot,1.0,19.5,1.0,concreteLight,x+sx*4.6,y1+9.4,z+sz*4.4);
 // stepped deco crown
 facadeBox(x,z,y1+17,7.2,7.0,6.5,FACADE.stone);
 meshBox(staticRoot,8.2,.55,8.0,concreteLight,x,y1+23.7,z);
 facadeBox(x,z,y1+24,4.8,4.6,5.2,FACADE.stone);
 meshBox(staticRoot,5.8,.5,5.6,concreteLight,x,y1+29.4,z);
 // pyramid roof (4-sided cone rotated 45deg)
 const pyr=new THREE.Mesh(new THREE.ConeGeometry(3.7,7.2,4,1),new THREE.MeshStandardMaterial({color:0xb8a893,roughness:.75,metalness:.12,envMapIntensity:.5}));
 pyr.rotation.y=Math.PI/4;pyr.position.set(x,y1+29.6+3.6,z);pyr.castShadow=true;staticRoot.add(pyr);
 meshBox(staticRoot,.8,1.5,.8,concreteLight,x,y1+36.6,z);
 addSpire(x,z,y1+37.3,6.2,.1,.04,goldMat,false);
 // front steps
 for(let i=0;i<3;i++)meshBox(staticRoot,15.4+i*1.1,.32,1.2+i*1.1,concreteLight,x,base+.16+i*.29,z+7.4+i*.55,false);
 addColliderBox(x,z,7.7,6.7);
}

// --- Block B1: stepped dark-glass tower ---
{
 const x=65.5,z=-54,base=CITY_Y+.225;
 addPodium(x,z,15.2,14.4,6.2,{mat:FACADE.stone,canopyMat:canopyDarkMat,unit:8});
 let y=base+6.2;
 facadeBox(x,z,y,13,12.4,28,FACADE.dark);
 y+=28;
 meshBox(staticRoot,13.7,.4,13.1,concreteLight,x,y+.2,z,false);
 y+=.4;
 facadeBox(x,z,y,11,10.2,36,FACADE.dark);
 y+=36;
 meshBox(staticRoot,11.7,.4,10.9,concreteLight,x,y+.2,z,false);
 y+=.4;
 facadeBox(x,z,y,8.6,8.0,22,FACADE.blue);
 y+=22;
 // corner and mid-face fins on the lower tiers
 for(const sx of [-1,1])for(const sz of [-1,1]){
  meshBox(staticRoot,.55,27.6,.55,whiteFinMat,x+sx*6.5,base+6.2+14,z+sz*6.2);
  meshBox(staticRoot,.5,35.6,.5,whiteFinMat,x+sx*5.5,base+6.2+28.4+18,z+sz*5.1);
 }
 for(const sz of [-1,1])meshBox(staticRoot,.5,35.8,.5,whiteFinMat,x,base+6.2+28.4+18,z+sz*5.1);
 // roof crown
 meshBox(staticRoot,9.4,.5,8.8,whiteFinMat,x,y+.25,z,false);
 addParapet(x,z,y+.5,9.4,8.8,whiteFinMat,.8,.32);
 addRoofMech(x,z,y+.5,4.2,3.6,1.9);
 addSpire(x,z,y+.5,17,.4,.07,whiteFinMat,true);
 addColliderBox(x,z,7.4,7.0);
}

// --- Block B2: elliptical glass tower with sweeping white fin ---
{
 const x=65.5,z=-26,base=CITY_Y+.225;
 addPodium(x,z,15.2,14.2,7.0,{mat:FACADE.stone,canopyMat:canopyDarkMat,unit:8});
 const y0=base+7.0,cx=x-.7,H=80;
 facadeCyl(cx,z,y0,5.05,6.35,H,FACADE.blue,{seg:32,sx:1.2,sz:.86});
 // white horizontal belts
 for(const hh of [22,42,62]){
  const t=hh/H,r=6.35-(6.35-5.05)*t;
  const belt=new THREE.Mesh(new THREE.TorusGeometry(r+.08,.22,6,36),whiteFinMat);
  belt.rotation.x=Math.PI/2;belt.position.set(cx,y0+hh,z);belt.scale.set(1.2,.86,1);belt.castShadow=true;staticRoot.add(belt);
 }
 // sweeping white fin on the east flank
 meshBox(staticRoot,1.0,H+7,5.6,whiteFinMat,x+6.55,y0+(H+7)/2,z+.2);
 meshBox(staticRoot,.72,H+13,3.2,whiteFinMat,x+6.85,y0+(H+13)/2-.5,z-1.6);
 const finCap=meshBox(staticRoot,.62,9,3.8,whiteFinMat,x+6.55,y0+H+10.4,z+.2);finCap.rotation.z=-.16;
 // cap, parapet & crown drum
 const cap=meshCyl(staticRoot,5.2,5.2,.36,32,roofMat,cx,y0+H+.18,z);cap.scale.set(1.2,1,.86);cap.castShadow=false;
 addRoundParapet(cx,z,y0+H+.36,5.08,whiteFinMat,.6,.24,1.2,.86);
 meshCyl(staticRoot,3.3,3.6,2.2,24,whiteFinMat,cx,y0+H+1.46,z);
 meshCyl(staticRoot,3.4,3.4,.25,24,roofMat,cx,y0+H+2.58,z);
 addSpire(cx,z,y0+H+2.7,13,.26,.05,whiteFinMat,true);
 addColliderBox(cx,z,7.9,5.8);
}

// --- Block B3: glass tower with sweeping sail crown & spire ---
{
 const x=65.5,z=2,base=CITY_Y+.225;
 addPodium(x,z,15.2,14.2,7.6,{mat:FACADE.stone,canopyMat:canopyBronzeMat,unit:8});
 const y0=base+7.6;
 facadeBox(x,z,y0,13,12,64,FACADE.blue);
 for(const sx of [-1,1])for(const sz of [-1,1])meshBox(staticRoot,.62,64.2,.62,whiteFinMat,x+sx*6.5,y0+32.1,z+sz*6.0);
 const y1=y0+64;
 meshBox(staticRoot,13.5,.5,12.5,whiteFinMat,x,y1+.25,z,false);
 facadeBox(x,z,y1+.5,11.4,10.4,26,FACADE.blue);
 for(const sx of [-1,1])for(const sz of [-1,1])meshBox(staticRoot,.5,26.2,.5,whiteFinMat,x+sx*5.7,y1+.5+13.1,z+sz*5.2);
 const yTop=y1+.5+26;
 meshBox(staticRoot,11.9,.42,10.9,whiteFinMat,x,yTop+.21,z,false);
 // glowing crown band
 meshBox(staticRoot,12.0,.26,11.0,crownGlowMat,x,yTop+.55,z,false);
 // sail crown (extruded silhouette facing the skyline)
 const shape=new THREE.Shape();
 shape.moveTo(-5.6,0);shape.lineTo(5.6,0);shape.lineTo(5.6,2.7);shape.quadraticCurveTo(1.2,7.0,-5.6,9.6);shape.lineTo(-5.6,0);
 const sailGeo=new THREE.ExtrudeGeometry(shape,{depth:9.8,bevelEnabled:false,curveSegments:14});
 sailGeo.translate(0,0,-4.9);
 const sail=new THREE.Mesh(sailGeo,whiteFinMat);sail.position.set(x,yTop+.65,z);sail.castShadow=true;sail.receiveShadow=true;staticRoot.add(sail);
 // glowing slope edge along the sail
 const glowBar=meshBox(staticRoot,10.3,.24,9.2,crownGlowMat,x-.1,yTop+6.5,z+.0,false);glowBar.rotation.z=-.6;
 // spire
 addSpire(x-.2,z,yTop+10.2,17,.36,.06,whiteFinMat,true);
 addColliderBox(x,z,7.02,6.42);
}

// --- Block B4: setback glass tower with rooftop billboard ---
{
 const x=65.5,z=31,base=CITY_Y+.225;
 addPodium(x,z,15.2,15.6,6.2,{mat:FACADE.stone,canopyMat:canopyDarkMat,unit:8});
 const y0=base+6.2;
 facadeBox(x,z,y0,13,12,46,FACADE.silver);
 for(const sx of [-1,1])for(const sz of [-1,1])meshBox(staticRoot,.6,46.2,.6,whiteFinMat,x+sx*6.5,y0+23.1,z+sz*6.0);
 meshBox(staticRoot,13.5,.4,12.5,whiteFinMat,x,y0+46.2,z,false);
 facadeBox(x,z,y0+46.2,10.4,9.4,22,FACADE.blue);
 meshBox(staticRoot,10.9,.4,9.9,whiteFinMat,x,y0+68.4,z,false);
 facadeBox(x,z,y0+68.4,5.9,5.3,8,FACADE.silver);
 meshBox(staticRoot,6.5,.4,5.9,whiteFinMat,x,y0+76.6,z,false);
 addRoofMech(x,z,y0+76.6,3.2,2.8,1.5);
 addSpire(x-1.6,z-1.4,y0+76.6,9,.14,.05,metalPole,true);
 addSpire(x+1.7,z+1.3,y0+76.6,6,.12,.04,metalPole,false);
 // billboard perched on the first setback, facing south
 addBillboard(x,y0+46.9,z+5.85,8.4,4.2,0,makeBillboardTexture('downtown'));
 addColliderBox(x,z,7.02,6.22);
}

// --- Block C1: tallest stepped tower with circular crown (US Bank-inspired) ---
{
 const x=93.25,z=-54,base=CITY_Y+.225;
 addPodium(x,z,15,14.6,7.0,{mat:FACADE.stone,canopyMat:canopyDarkMat,unit:8});
 let y=base+7.0;
 facadeBox(x,z,y,14,13.4,16,FACADE.dark);
 // giant-order vertical pilasters around the base
 for(const sx of [-1,1])for(const sz of [-1,1])meshBox(staticRoot,.8,76.3,.8,concreteLight,x+sx*6.65,y+38.2,z+sz*6.35);
 for(const sx of [-1,1])for(const sz of [-1,1])meshBox(staticRoot,.5,76.2,.62,concreteLight,x+sx*3.1,y+38.2,z+sz*6.25);
 for(const sz of [-1,1])for(const sx of [-1,1])meshBox(staticRoot,.62,76.2,.5,concreteLight,x+sx*6.6,y+38.2,z+sz*3.0);
 y+=16;
 meshBox(staticRoot,14.6,.4,14.0,concreteLight,x,y+.2,z,false);
 y+=.4;
 facadeBox(x,z,y,12.4,11.8,60,FACADE.silver);
 y+=60;
 meshBox(staticRoot,13.2,.45,12.6,concreteLight,x,y+.22,z,false);
 y+=.45;
 facadeBox(x,z,y,9.8,9.2,6,FACADE.blue);
 y+=6;
 meshBox(staticRoot,10.3,.4,9.7,whiteFinMat,x,y+.2,z,false);
 y+=.4;
 // circular stepped crown
 const tiers=[[5.0,3.2,FACADE.silver],[4.1,3.3,FACADE.blue],[3.0,3.5,FACADE.silver],[1.7,1.4,whiteFinMat]];
 for(const [r,hh,mat] of tiers){
  facadeCyl(x,z,y,r,r,hh,mat,{seg:28,unit:10});
  y+=hh;
  const disc=meshCyl(staticRoot,r+.22,r+.22,.24,28,whiteFinMat,x,y+.12,z);disc.castShadow=false;
  y+=.24;
 }
 addSpire(x,z,y,15,.3,.05,metalPole,true);
 addColliderBox(x,z,7.8,7.5);
}

// --- Block C2: blue curtain-wall tower with horizontal sunshades ---
{
 const x=93.25,z=-26,base=CITY_Y+.225;
 const pTop=addPodium(x,z,15.2,14.4,6.6,{mat:FACADE.terracotta,canopyMat:canopyDarkMat,unit:8});
 const y0=base+6.6;
 facadeBox(x,z,y0,13.6,12.2,80,FACADE.blue);
 for(const sx of [-1,1])for(const sz of [-1,1])meshBox(staticRoot,.6,80.2,.6,whiteFinMat,x+sx*6.8,y0+40.1,z+sz*6.1);
 for(const hh of [24,48,72]){
  meshBox(staticRoot,14.2,.55,12.8,whiteFinMat,x,y0+hh,z);
  meshBox(staticRoot,14.28,.14,12.88,bronzeFinMat,x,y0+hh-.35,z,false);
 }
 const y1=y0+80;
 meshBox(staticRoot,14.2,.42,12.8,whiteFinMat,x,y1+.21,z,false);
 addParapet(x,z,y1+.42,14.2,12.8,whiteFinMat,.8,.3);
 facadeBox(x,z,y1+.42,8.4,7.4,7,FACADE.silver);
 meshBox(staticRoot,9.2,.45,8.2,whiteFinMat,x,y1+7.65,z,false);
 // angled architectural blade
 const blade=meshBox(staticRoot,.42,12,2.6,whiteFinMat,x+1.5,y1+12.8,z-1.0);blade.rotation.z=-.22;
 addSpire(x-1.2,z+1.0,y1+8.1,11,.22,.05,metalPole,true);
 addBillboard(x-2.4,pTop+.55,z+6.9,6.8,3.4,0,makeBillboardTexture('downtown'));
 addColliderBox(x,z,7.1,6.4);
}

// --- Block C3: twin glass towers on a shared podium ---
{
 const x=93.25,z=2,base=CITY_Y+.225;
 addPodium(x,z,15.2,14.4,5.8,{mat:FACADE.stone,canopyMat:canopyBronzeMat,unit:8});
 const y0=base+5.8;
 // west tower
 facadeBox(x-3.6,z,y0,7.3,11,60,FACADE.silver);
 for(const sx of [-1,1])for(const sz of [-1,1])meshBox(staticRoot,.48,60.2,.48,whiteFinMat,x-3.6+sx*3.55,y0+30.1,z+sz*5.4);
 meshBox(staticRoot,7.8,.4,11.5,whiteFinMat,x-3.6,y0+60.2,z,false);
 addParapet(x-3.6,z,y0+60.6,7.8,11.5,whiteFinMat,.75,.28);
 addRoofMech(x-3.6,z,y0+60.6,3.0,2.6,1.5);
 addSpire(x-3.6,z,y0+60.6,10,.18,.05,metalPole,true);
 // east tower
 facadeBox(x+3.6,z,y0,7.4,10.4,52,FACADE.blue);
 for(const sx of [-1,1])for(const sz of [-1,1])meshBox(staticRoot,.48,52.2,.48,whiteFinMat,x+3.6+sx*3.6,y0+26.1,z+sz*5.1);
 meshBox(staticRoot,7.9,.4,10.9,whiteFinMat,x+3.6,y0+52.2,z,false);
 addParapet(x+3.6,z,y0+52.6,7.9,10.9,whiteFinMat,.75,.28);
 addRoofMech(x+3.6,z,y0+52.6,2.8,2.4,1.6);
 // shared center spine
 meshBox(staticRoot,.6,64,.9,whiteFinMat,x+.02,y0+32,z);
 addColliderBox(x,z,7.6,5.9);
}

// --- Block C4: terracotta boutique hotel with rooftop pool & sign ---
{
 const x=93.25,z=31,base=CITY_Y+.225;
 const w=14.6,d=15.6,h=26,lobbyH=4.5;
 // terracotta upper body over a transparent glazed lobby
 facadeBox(x,z,base+lobbyH,w,d,h-lobbyH,FACADE.terracotta,{unit:8});
 meshBox(staticRoot,w+.1,.34,d+.1,concreteDark,x,base+.17,z,false);
 {
  const lobbyG=new THREE.Group();lobbyG.position.set(x,base,z);staticRoot.add(lobbyG);
  addLobbyGlazing(lobbyG,w,d,lobbyH);
 }
 // cornice bands
 for(const hh of [8.6,17.6,h])meshBox(staticRoot,w+.5,.42,d+.5,concreteLight,x,base+hh,z,false);
 for(const sx of [-1,1])for(const sz of [-1,1])meshBox(staticRoot,.85,8.8,.85,concreteLight,x+sx*(w/2-.25),base+4.4,z+sz*(d/2-.25));
 const ent=new THREE.Group();ent.position.set(x,base,z+d/2);staticRoot.add(ent);
 meshBox(ent,1.2,4.4,.5,concreteLight,-3.4,2.5,.2);meshBox(ent,1.2,4.4,.5,concreteLight,3.4,2.5,.2);
 meshBox(ent,8.4,.55,2.6,concreteLight,0,4.95,1.2);
 meshBox(ent,8.8,.22,2.9,canopyBronzeMat,0,5.32,1.25,false);
 meshBox(ent,5.8,.14,.16,interiorDarkMat,0,3.55,.16);
 for(const sx of [-1,0,1])meshBox(ent,.14,3.35,.16,interiorDarkMat,sx*1.9,1.85,.16);
 for(let i=0;i<5;i++)meshBox(ent,2.6,.2,.16,awningMats[i%awningMats.length],-5.2+i*2.4,3.75,.72,false);
 // upper setback block
 const y1=base+h;
 facadeBox(x,z-1.2,y1,10.4,10.4,8,FACADE.terracotta,{unit:8});
 meshBox(staticRoot,11.1,.42,11.1,concreteLight,x,y1+8.2,z-1.2,false);
 // rooftop pool on the terrace
 meshBox(staticRoot,5.0,.42,2.5,poolTileMat,x+2.0,y1+.42,z+5.6);
 const pool=meshBox(staticRoot,4.4,.08,1.9,poolWaterMat,x+2.0,y1+.68,z+5.6,false);pool.receiveShadow=true;
 for(const sx of [-1,1])for(const sz of [-1,1]){const um=meshCyl(staticRoot,.06,.06,2.4,6,metalPole,x+2.0+sx*2.0,y1+1.7,z+5.6+sz*.8);um.castShadow=false;}
 const canopy=meshCyl(staticRoot,.9,2.2,2.5,10,awningMats[2],x+2.0,y1+2.4,z+5.6);canopy.castShadow=true;
 // roof mechanical + hotel sign
 const y2=y1+8.4;
 addParapet(x,z-1.2,y2,10.6,10.6,concreteLight,.75,.28);
 addRoofMech(x,z-1.2,y2,4.2,3.8,1.7);
 addBillboard(x,y2,z-1.2+4.9,8.2,4.0,0,makeBillboardTexture('hotel'));
 addColliderBox(x,z-0.2,w/2+.15,d/2+.15);
}

// ===== Expanded metro: procedural high-rises, offices & residential blocks =====
const CITY_BASE=CITY_Y+.225;
function addShopBase(cx,cz,y0,w,d,h){
 meshBox(staticRoot,w+.12,.36,d+.12,concreteDark,cx,y0+.18,cz,false);
 const bandH=h-.62,by=y0+.34+bandH/2;
 shopBand(staticRoot,w-.18,bandH,.16,cx,by,cz+d/2-.03,shopMat);
 shopBand(staticRoot,w-.18,bandH,.16,cx,by,cz-d/2+.03,shopMat);
 shopBand(staticRoot,.16,bandH,d-.18,cx+w/2-.03,by,cz,shopMat);
 shopBand(staticRoot,.16,bandH,d-.18,cx-w/2+.03,by,cz,shopMat);
 meshBox(staticRoot,w+.55,.24,1.05,concreteLight,cx,y0+h+.02,cz+d/2+.32,false);
 meshBox(staticRoot,w+.2,.28,.5,concreteLight,cx,y0+h+.02,cz-d/2-.1,false);
 meshBox(staticRoot,w+.7,.2,d+.7,roofMat,cx,y0+h+.1,cz,false);
 for(const sx of [-1,1])for(const sz of [-1,1])meshBox(staticRoot,.52,h,.52,concreteLight,cx+sx*(w/2-.22),y0+h/2,cz+sz*(d/2-.22));
 const awN=Math.max(2,Math.floor(w/5.5));
 for(let i=0;i<awN;i++){
  const ax=cx-w/2+(i+.5)*w/awN,am=awningMats[(i+Math.floor(Math.abs(cz)))%awningMats.length];
  const aw=meshBox(staticRoot,w/awN*.68,.08,.95,am,ax,y0+h-.55,cz+d/2+.42,false);aw.rotation.x=.24;
 }
}
function buildMidrise(cx,cz,w,d,floors,kind,rng,opts={}){
 const y0=CITY_BASE,hBase=4.0,upH=Math.max(3.2,(floors-1)*3.15);
 addShopBase(cx,cz,y0,w,d,hBase);
 facadeBox(cx,cz,y0+hBase,w,d,upH,FACADE[kind],{unit:12,interior:false});
 const top=y0+hBase+upH;
 meshBox(staticRoot,w+.34,.08,d+.34,roofMat,cx,top+.36,cz,false);
 meshBox(staticRoot,w+.42,.34,d+.42,opts.trimMat||concreteLight,cx,top+.17,cz,false);
 addParapet(cx,cz,top+.34,w+.42,d+.42,concreteLight,.7,.26);
 // decorative string courses every few storeys
 if(floors>5){
  const mids=floors>9?[.34,.67]:[.5];
  for(const t of mids)meshBox(staticRoot,w+.16,.2,d+.16,opts.trimMat||concreteLight,cx,y0+hBase+upH*t,cz,false);
 }
 // corner pilasters on masonry buildings
 if(kind==='stone'||kind==='terracotta'){
  for(const sx of [-1,1])for(const sz of [-1,1])meshBox(staticRoot,.48,upH+.2,.48,concreteLight,cx+sx*(w/2-.16),y0+hBase+upH/2,cz+sz*(d/2-.16));
 }
 // balconies & awnings give the block human scale next to the car
 if(opts.balconies!==false&&floors>=4){
  const bFloors=Math.min(floors-1,7),cols=w>14?2:1;
  for(let f=1;f<=bFloors;f++){
   if(f>3&&rng()<.25)continue;
   const fy=y0+hBase+(f-1)*3.15+.95;
   for(let c=0;c<cols;c++){
    const bx=cols===1?cx:cx+(c===0?-1:1)*w*.24;
    for(const side of [-1,1]){
     if(side<0&&rng()<.55)continue;
     const bz=cz+side*(d/2+.38);
     meshBox(staticRoot,2.0,.1,.78,concreteLight,bx,fy,bz,false);
     meshBox(staticRoot,2.02,.07,.06,metalPole,bx,fy+.62,bz+side*.37,false);
     for(const ox of [-.96,0,.96])meshBox(staticRoot,.055,.62,.055,metalPole,bx+ox,fy+.31,bz+side*.37,false);
    }
   }
  }
 }
 // rooftop clutter: water tanks, AC units, antennas
 const roofs=opts.flatRoof?1:2+Math.floor(rng()*2);
 for(let i=0;i<roofs;i++){
  const rx=cx+(rng()-.5)*w*.45,rz=cz+(rng()-.5)*d*.42;
  if(rng()<.42){
   const rt=meshCyl(staticRoot,.42+rng()*.18,.5+rng()*.18,1.2+rng()*.7,10,metalMat,rx,top+1.15,rz);
   rt.castShadow=true;
   for(const a of [0,2.1,4.2])meshBox(staticRoot,.08,.85,.08,metalPole,rx+Math.cos(a)*.35,top+.63,rz+Math.sin(a)*.35);
  }else addRoofMech(rx,rz,top+.34,1.3+rng()*1.8,1.0+rng()*1.4,.6+rng()*.5,concreteDark);
 }
 if(rng()<.3)addSpire(cx+w*.22,cz-d*.18,top+.5,3.5+rng()*4,.08,.03,metalPole,false);
 addColliderBox(cx,cz,w/2+.15,d/2+.15);
 return top;
}
function buildGlassTower(cx,cz,w,d,floors,kind,rng,opts={}){
 const y0=CITY_BASE,useInterior=!!opts.interior;
 let top=y0,w0=w,d0=d;
 if(opts.podium){
  const podW=Math.min(w+2.4,opts.availW||w+2.4),podD=Math.min(d+2.0,opts.availD||d+2.0);
  const podH=opts.podH||6.2;
  top=addPodium(cx,cz,podW,podD,podH,{mat:opts.podMat||FACADE.stone,canopyMat:opts.canopyMat||canopyDarkMat,unit:8});
  w0=Math.min(w,podW-3.0);d0=Math.min(d,podD-3.0);
 }else{
  addShopBase(cx,cz,y0,w,d,5.2);top=y0+5.35;
 }
 const totalH=Math.max(22,floors*3.25-5.2);
 let y=top;
 // optional setback tiers split the silhouette like real downtown offices
 if(opts.setback&&totalH>58){
  const h1=totalH*.60,h2=totalH*.40;
  facadeBox(cx,cz,y,w0,d0,h1,FACADE[kind],{unit:10,interior:useInterior});
  y+=h1;
  const w1=w0*.84,d1=d0*.83;
  meshBox(staticRoot,w1+.35,.34,d1+.35,opts.finMat||whiteFinMat,cx,y+.17,cz,false);
  y+=.34;
  facadeBox(cx,cz,y,w1,d1,h2,FACADE[kind],{unit:10,interior:useInterior});
  w0=w1;d0=d1;y+=h2;
 }else{
  facadeBox(cx,cz,y,w0,d0,totalH,FACADE[kind],{unit:10,interior:useInterior});
  y+=totalH;
 }
 const finMat=opts.finMat||whiteFinMat;
 // corner fins & horizontal mechanical belts
 for(const sx of [-1,1])for(const sz of [-1,1])meshBox(staticRoot,.42,totalH+.1,.42,finMat,cx+sx*(w0/2-.08),top+totalH/2,cz+sz*(d0/2-.08));
 const beltStep=opts.setback?totalH*.6:totalH;
 for(const t of [0.34,0.68]){
  const yy=top+Math.min(beltStep, totalH*.95)*t;
  if(yy<y-.5)meshBox(staticRoot,w0+.22,.3,d0+.22,finMat,cx,yy,cz,false);
 }
 // crown, parapet, mech & spire
 meshBox(staticRoot,w0+.46,.36,d0+.46,finMat,cx,y+.18,cz,false);
 addParapet(cx,cz,y+.36,w0+.46,d0+.46,finMat,.75,.28);
 meshBox(staticRoot,w0*.70,.20,d0*.70,crownGlowMat,cx,y+.62,cz,false);
 addRoofMech(cx,cz,y+.36,Math.min(4.2,w0*.34),Math.min(3.4,d0*.34),1.5,concreteDark);
 if(floors>=15){
  const sh=opts.spire||(9+floors*.16);
  addSpire(cx-w0*.15,cz-d0*.12,y+.36,sh,.22,.05,opts.spireMat||finMat,true);
 }
 if(!opts.podium)addColliderBox(cx,cz,w0/2+.25,d0/2+.25);
 return y;
}
function addTwinTowers(cx,cz,availW,availD){
 const podW=Math.min(availW+2.2,18.2),podD=Math.min(availD+2.4,15.4);
 const y0=addPodium(cx,cz,podW,podD,6.4,{mat:FACADE.stone,canopyMat:canopyBronzeMat,unit:8});
 const tw=6.6,td=10.0;
 facadeBox(cx-4.1,cz,y0,tw,td-1.1,118,FACADE.dark,{unit:10,interior:true});
 for(const sx of [-1,1])for(const sz of [-1,1])meshBox(staticRoot,.46,118.2,.46,whiteFinMat,cx-4.1+sx*(tw/2-.06),y0+59.1,cz+sz*((td-1.1)/2-.06));
 meshBox(staticRoot,tw+.5,.4,td-.6,whiteFinMat,cx-4.1,y0+118.2,cz,false);
 addParapet(cx-4.1,cz,y0+118.4,tw+.5,td-.6,whiteFinMat,.75,.28);
 addSpire(cx-4.1,cz,y0+118.4,15,.24,.05,whiteFinMat,true);
 facadeBox(cx+4.1,cz,y0,tw,td,136,FACADE.silver,{unit:10,interior:true});
 for(const sx of [-1,1])for(const sz of [-1,1])meshBox(staticRoot,.46,136.2,.46,bronzeFinMat,cx+4.1+sx*(tw/2-.06),y0+68.1,cz+sz*(td/2-.06));
 meshBox(staticRoot,tw+.5,.42,td+.4,bronzeFinMat,cx+4.1,y0+136.2,cz,false);
 meshBox(staticRoot,4.6,2.6,5.6,whiteFinMat,cx+4.1,y0+137.7,cz,false);
 addSpire(cx+4.1,cz,y0+139,21,.28,.05,whiteFinMat,true);
}
function addSpireLandmark(cx,cz,availW,availD){
 // Signature 170m stepped glass tower: MADAR ONE
 const y0=addPodium(cx,cz,17.2,13.0,7.4,{mat:FACADE.stone,canopyMat:canopyBronzeMat,unit:8});
 let y=y0;
 facadeBox(cx,cz,y,13.2,10.0,96,FACADE.blue,{unit:10,interior:true});
 for(const sx of [-1,1])for(const sz of [-1,1])meshBox(staticRoot,.62,96.2,.62,whiteFinMat,cx+sx*6.5,y+48.1,cz+sz*4.9);
 meshBox(staticRoot,13.8,.5,10.6,whiteFinMat,cx,y+96.2,cz,false);
 y+=96.5;
 facadeBox(cx,cz,y,10.6,8.0,42,FACADE.silver,{unit:10,interior:true});
 for(const sx of [-1,1])for(const sz of [-1,1])meshBox(staticRoot,.5,42.2,.5,whiteFinMat,cx+sx*5.2,y+21.1,cz+sz*3.9);
 meshBox(staticRoot,11.1,.45,8.5,whiteFinMat,cx,y+42.2,cz,false);
 y+=42.5;
 facadeBox(cx,cz,y,7.0,5.4,14,FACADE.blue,{unit:10,interior:false});
 meshBox(staticRoot,7.5,.3,5.9,crownGlowMat,cx,y+14.1,cz,false);
 y+=14.2;
 // stepped circular crown
 facadeCyl(cx,cz,y,2.5,3.2,4.0,FACADE.silver,{seg:20,interior:false});
 const disc=meshCyl(staticRoot,2.7,2.7,.28,20,whiteFinMat,cx,y+4.14,cz,false);disc.castShadow=false;
 addSpire(cx,cz,y+4.3,23,.28,.05,whiteFinMat,true);
}
function addCylLandmark(cx,cz,availW,availD){
 const y0=addPodium(cx,cz,Math.min(availW+2,17.4),Math.min(availD+2,14.4),6.4,{mat:FACADE.stone,canopyMat:canopyDarkMat,unit:8});
 facadeCyl(cx,cz,y0,5.8,7.2,86,FACADE.bronze,{seg:32,interior:true});
 for(const hh of [26,48,70]){
  const r=7.2-(7.2-5.8)*(hh/86);
  const belt=new THREE.Mesh(new THREE.TorusGeometry(r+.08,.22,6,34),whiteFinMat);
  belt.rotation.x=Math.PI/2;belt.position.set(cx,y0+hh,cz);belt.castShadow=true;staticRoot.add(belt);
 }
 const top=y0+86;
 const cap=meshCyl(staticRoot,6.0,6.0,.4,30,roofMat,cx,top+.2,cz);cap.castShadow=false;
 addRoundParapet(cx,cz,top+.4,5.8,whiteFinMat,.6,.22);
 facadeCyl(cx,cz,top+.4,3.4,4.2,10,FACADE.dark,{seg:22,interior:false});
 meshBox(staticRoot,7.6,.3,7.6,crownGlowMat,cx,top+10.55,cz,false);
 addSpire(cx,cz,top+10.7,18,.24,.05,whiteFinMat,true);
}
function addResidentialBlock(cx,cz,availW,availD,rng,floors){
 const pair=availW>=15&&rng()<.52;
 if(pair){
  const w=(availW-1.5)/2,d=availD-1.0+rng()*.6;
  const kinds=rng()<.5?['terracotta','stone']:['stone','terracotta'];
  buildMidrise(cx-w/2-.75,cz,w,d,floors+Math.floor(rng()*3),kinds[0],rng);
  buildMidrise(cx+w/2+.75,cz,w,d,Math.max(3,floors-1+Math.floor(rng()*4)),kinds[1],rng);
 }else{
  const w=availW-1.0+rng()*.6,d=availD-1.0+rng()*.5;
  const kind=rng()<.55?'stone':(rng()<.5?'terracotta':'silver');
  buildMidrise(cx,cz,w,d,floors,kind,rng);
 }
}
const NEW_BLOCK_STATS={towers:0,midrise:0,landmarks:0};
{
 const rng=seeded(91827);
 for(let ri=0;ri<CITY.rows.length;ri++){
  for(let ci=0;ci<CITY.cols.length;ci++){
   if(ci<3&&ri>=4)continue; // handcrafted old core towers stay untouched
   const col=CITY.cols[ci],row=CITY.rows[ri],cx=(col.x0+col.x1)/2,cz=(row.z0+row.z1)/2;
   const availW=col.x1-col.x0-3.5,availD=row.z1-row.z0-3.5;
   // iconic new skyline pieces
   if(ci===5&&ri===5){addSpireLandmark(cx,cz,availW,availD);NEW_BLOCK_STATS.landmarks++;continue;}
   if(ci===7&&ri===4){addTwinTowers(cx,cz,availW,availD);NEW_BLOCK_STATS.landmarks++;continue;}
   if(ci===4&&ri===6){
    const y0=addPodium(cx,cz,Math.min(availW+1.8,17.6),Math.min(availD+1.8,14),7.0,{mat:FACADE.stone,canopyMat:canopyDarkMat,unit:8});
    facadeBox(cx,cz,y0,13.4,10.4,54,FACADE.silver,{unit:10,interior:true});
    for(const sx of [-1,1])for(const sz of [-1,1])meshBox(staticRoot,.55,54.2,.55,whiteFinMat,cx+sx*6.6,y0+27.1,cz+sz*5.1);
    meshBox(staticRoot,14,.42,11,whiteFinMat,cx,y0+54.2,cz,false);
    facadeBox(cx,cz,y0+54.6,10.8,8.2,40,FACADE.blue,{unit:10,interior:true});
    meshBox(staticRoot,11.4,.42,8.8,whiteFinMat,cx,y0+94.8,cz,false);
    facadeBox(cx,cz,y0+95.2,7.4,5.6,17,FACADE.silver,{unit:10,interior:false});
    meshBox(staticRoot,8,.3,6.2,crownGlowMat,cx,y0+112.3,cz,false);
    addSpire(cx,cz,y0+112.5,16,.24,.05,whiteFinMat,true);
    NEW_BLOCK_STATS.landmarks++;continue;
   }
   if(ci===8&&ri===5){addCylLandmark(cx,cz,availW,availD);NEW_BLOCK_STATS.landmarks++;continue;}
   if(ci===3&&ri===5){
    const y0=addPodium(cx,cz,16.8,13.2,6.2,{mat:FACADE.stone,canopyMat:canopyDarkMat,unit:8});
    facadeBox(cx,cz,y0,13,10.2,72,FACADE.dark,{unit:10,interior:true});
    for(const sx of [-1,1])for(const sz of [-1,1])meshBox(staticRoot,.55,72.2,.55,bronzeFinMat,cx+sx*6.4,y0+36.1,cz+sz*5);
    meshBox(staticRoot,13.6,.46,10.8,whiteFinMat,cx,y0+72.2,cz,false);
    facadeBox(cx,cz,y0+72.6,8.8,6.8,22,FACADE.blue,{unit:10,interior:false});
    meshBox(staticRoot,9.4,.4,7.4,crownGlowMat,cx,y0+94.8,cz,false);
    addSpire(cx,cz,y0+95,20,.26,.05,whiteFinMat,true);
    NEW_BLOCK_STATS.landmarks++;continue;
   }
   // district character
   const north=ri<4,core=!north&&ci>=3&&ci<=6,east=north||ci>=7;
   const roll=rng();
   if(core&&roll<.62){
    const floors=17+Math.floor(rng()*21),kind=['blue','silver','dark','bronze'][Math.floor(rng()*4)];
    const w=availW-1.0+rng()*.5,d=availD-.8+rng()*.4,usePod=rng()<.5;
    buildGlassTower(cx,cz,w,d,floors,kind,rng,{interior:usePod&&floors>=24,podium:usePod,availW,availD,setback:floors>26&&rng()<.55,finMat:kind==='bronze'?bronzeFinMat:whiteFinMat,spire:7+rng()*10});
    NEW_BLOCK_STATS.towers++;
   }else if(east&&roll<.24){
    const floors=14+Math.floor(rng()*14),kind=['blue','silver','dark','bronze'][Math.floor(rng()*4)];
    buildGlassTower(cx,cz,availW-1.2,availD-1.0,floors,kind,rng,{setback:floors>22&&rng()<.4,finMat:kind==='bronze'?bronzeFinMat:whiteFinMat,spire:6+rng()*8});
    NEW_BLOCK_STATS.towers++;
   }else if(north&&ci<=2&&roll<.55){
    addResidentialBlock(cx,cz,availW,availD,rng,4+Math.floor(rng()*5));
    NEW_BLOCK_STATS.midrise+=2;
   }else if(roll<.68){
    const floors=east?4+Math.floor(rng()*6):6+Math.floor(rng()*6);
    const kind=rng()<.45?'stone':(rng()<.55?'terracotta':(rng()<.5?'silver':'blue'));
    buildMidrise(cx,cz,availW-.8+rng()*.5,availD-.8+rng()*.4,floors,kind,rng);
    NEW_BLOCK_STATS.midrise++;
   }else{
    const floors=east?5+Math.floor(rng()*6):8+Math.floor(rng()*10);
    const kind=['blue','silver','dark','bronze'][Math.floor(rng()*4)];
    buildGlassTower(cx,cz,availW-1.4,availD-1.1,floors,kind,rng,{podium:floors>=16&&rng()<.35,availW,availD,setback:floors>=20&&rng()<.4,finMat:kind==='bronze'?bronzeFinMat:whiteFinMat,spire:5+rng()*7});
    NEW_BLOCK_STATS.towers++;
   }
  }
 }
 window.__cityStats={newBlocks:NEW_BLOCK_STATS,totalBlocks:CITY.cols.length*CITY.rows.length-oldCountOld(),cols:CITY.cols.length,rows:CITY.rows.length};
 function oldCountOld(){return 12;}
}
// ===== Civic plaza row east of the old core: pocket parks, reflecting ponds & market halls =====
{
 const rng=seeded(44219);
 const lawnTex=groundDetailTex.clone();lawnTex.repeat.set(1,1);lawnTex.needsUpdate=true;
 const lawnMat=new THREE.MeshStandardMaterial({map:lawnTex,color:0x63884a,normalMap:DETAIL_N.foliage,normalScale:new THREE.Vector2(.5,.5),roughness:.95,metalness:0,envMapIntensity:.2});
 const pondMat=new THREE.MeshPhysicalMaterial({color:0x2e7188,roughness:.08,metalness:.12,clearcoat:1,clearcoatRoughness:.04,envMapIntensity:1.5});
 const baseY=CITY_Y+.225;
 for(let ci=3;ci<CITY.cols.length;ci++){
  const col=CITY.cols[ci],cx=(col.x0+col.x1)/2,cz=(CITY.plaza.z0+CITY.plaza.z1)/2;
  const w=col.x1-col.x0,d=CITY.plaza.z1-CITY.plaza.z0;
  if(ci%3===2){
   // low market hall / cultural pavilion keeps the plaza row active without walling off the skyline
   const band=ci%2===0?'stone':'terracotta',fl=ci%2===0?2:3;
   buildMidrise(cx,cz,w-7,d-7.5,fl,band,rng,{balconies:false,flatRoof:true});
   NEW_BLOCK_STATS.midrise++;
   continue;
  }
  // pocket park: lawn, crossing paths, pond, hedges & palms
  const lw=w-5.2,ld=d-6.4,gy=baseY+.012;
  const lg=tileUV(new THREE.PlaneGeometry(lw,ld),lw/4.5,ld/4.5);lg.rotateX(-Math.PI/2);
  const lm=new THREE.Mesh(lg,lawnMat);lm.position.set(cx,gy,cz);lm.receiveShadow=true;staticRoot.add(lm);
  for(const [pw,pd,px,pz] of [[lw,2.2,cx,cz],[2.2,ld,cx,cz]]){
   const pg=tileUV(new THREE.PlaneGeometry(pw,pd),pw/2.6,pd/2.6);pg.rotateX(-Math.PI/2);
   const pm=new THREE.Mesh(pg,sidewalkMat);pm.position.set(px,baseY+.024,pz);pm.receiveShadow=true;staticRoot.add(pm);
  }
  const pr=Math.min(lw,ld)*.19;
  meshCyl(staticRoot,pr+.62,pr+.82,.34,26,concreteLight,cx,baseY+.17,cz);
  const pond=meshCyl(staticRoot,pr+.5,pr+.5,.05,28,pondMat,cx,baseY+.36,cz);pond.castShadow=false;
  const jet=meshCyl(staticRoot,.08,.2,.85,10,pondMat,cx,baseY+.8,cz);jet.castShadow=false;
  addColliderCircle(cx,cz,pr+.82);
  // clipped hedges along the short edges, with gaps at the paths
  for(const sz of [-1,1]){
   meshBox(staticRoot,lw*.28,.62,.55,hedgeMat,cx-lw*.31,baseY+.31,cz+sz*(ld/2-.8));
   meshBox(staticRoot,lw*.28,.62,.55,hedgeMat,cx+lw*.31,baseY+.31,cz+sz*(ld/2-.8));
  }
  for(const [px,pz] of [[-1,-1],[1,-1],[-1,1],[1,1]])
   addPalm(cx+px*lw*.4,cz+pz*ld*.38,{y:baseY+.04,h:6.4+rng()*2.6,coconuts:rng()<.45});
  for(const sx of [-1,1]){
   const bx=cx+sx*lw*.3,bz=cz-ld*.22;
   const g=new THREE.Group();g.position.set(bx,baseY+.02,bz);g.rotation.y=sx>0?Math.PI/2:-Math.PI/2;staticRoot.add(g);
   meshBox(g,1.8,.09,.5,benchWoodMat,0,.48,0);meshBox(g,1.8,.42,.08,benchWoodMat,0,.75,-.24);
   for(const ox of [-.75,.75])meshBox(g,.08,.48,.46,metalPole,ox,.24,0);
   addColliderCircle(bx,bz,.5);
  }
 }
}

// ===== Downtown gateway sign, fountain & plazas =====
{
 // Gateway monument sign on the southern plaza
 const sx=36.5,sz=-76.0;
 meshBox(staticRoot,9.6,.7,1.6,concreteMat,sx,CITY_Y+.57,sz);
 meshBox(staticRoot,9.9,.14,1.9,concreteLight,sx,CITY_Y+.97,sz,false);
 const signTex=canvasTex(1024,256,(g,w,h)=>{
  const gr=g.createLinearGradient(0,0,w,h);gr.addColorStop(0,'#101c22');gr.addColorStop(1,'#1d3138');g.fillStyle=gr;g.fillRect(0,0,w,h);
  g.strokeStyle='#d4bd91';g.lineWidth=4;g.strokeRect(12,12,w-24,h-24);
  g.fillStyle='#f2ead8';g.font='bold 108px Outfit, sans-serif';g.textAlign='center';g.textBaseline='middle';g.letterSpacing='10px';
  g.fillText('DOWNTOWN',w/2,h*.42);
  g.fillStyle='#d4bd91';g.font='600 40px "IBM Plex Sans Arabic", sans-serif';g.fillText('وسط المدينة  ·  مدار',w/2,h*.76);
 });
 const sm=new THREE.MeshStandardMaterial({map:signTex,emissiveMap:signTex,emissive:0xffffff,emissiveIntensity:.55,roughness:.55,metalness:.15});
 const panel=new THREE.Mesh(new THREE.PlaneGeometry(9.0,2.25),sm);panel.position.set(sx,CITY_Y+2.35,sz+.82);staticRoot.add(panel);
 meshBox(staticRoot,9.3,2.55,.3,metalPole,sx,CITY_Y+2.35,sz+.64);
 addColliderBox(sx,sz,4.8,.85);
 // planters at the sign base
 for(const ox of [-5.6,5.6]){
  meshBox(staticRoot,1.4,.55,1.4,concreteMat,sx+ox,CITY_Y+.5,sz);
  const hg=meshSph(staticRoot,.66,10,hedgeMat,sx+ox,CITY_Y+1.0,sz);hg.scale.set(1,.85,1);
 }
 // Fountain on the central plaza
 const fx=65.5,fz=-78.4,fy=CITY_Y+.225;
 const basin=new THREE.Mesh(new THREE.CylinderGeometry(3.9,4.05,.95,36,1,true),concreteMat);basin.position.set(fx,fy+.48,fz);basin.castShadow=true;basin.receiveShadow=true;staticRoot.add(basin);
 const rim=new THREE.Mesh(new THREE.TorusGeometry(3.95,.2,8,40),concreteLight);rim.rotation.x=Math.PI/2;rim.position.set(fx,fy+.98,fz);rim.castShadow=true;staticRoot.add(rim);
 const baseDisc=meshCyl(staticRoot,3.9,3.9,.2,36,concreteDark,fx,fy+.1,fz,false);
 const fw=new THREE.Mesh(new THREE.CircleGeometry(3.72,36),poolWaterMat);fw.rotation.x=-Math.PI/2;fw.position.set(fx,fy+.82,fz);fw.receiveShadow=true;staticRoot.add(fw);
 meshCyl(staticRoot,.62,.85,1.3,16,concreteLight,fx,fy+1.45,fz);
 const bowl=meshCyl(staticRoot,1.55,.55,.42,24,concreteLight,fx,fy+2.25,fz);
 const bw=new THREE.Mesh(new THREE.CircleGeometry(1.3,24),poolWaterMat);bw.rotation.x=-Math.PI/2;bw.position.set(fx,fy+2.47,fz);staticRoot.add(bw);
 meshCyl(staticRoot,.18,.28,1.5,10,concreteLight,fx,fy+2.9,fz);
 addColliderCircle(fx,fz,4.2);
 // palm groves on neighbouring plazas
 for(const [px,pz,hh] of [[30.2,-79.5,8.5],[43.5,-77.2,7.4],[32.6,-75.0,6.4],[41.2,-81.2,9.2],
  [87.0,-79.6,8.2],[99.8,-76.2,7.2],[91.4,-75.2,6.6],[97.8,-81.4,9.4]]){
  addPalm(px,pz,{y:fy,h:hh,coconuts:rand()<.5});
 }
 // benches & planters around the fountain
 for(let i=0;i<6;i++){
  const a=i/6*Math.PI*2+.5,bx=fx+Math.cos(a)*6.2,bz=fz+Math.sin(a)*5.2;
  if(Math.abs(bx-56.5)<1.2||Math.abs(bx-74.5)<1.2)continue;
  const g=new THREE.Group();g.position.set(bx,fy,bz);g.rotation.y=-a+Math.PI/2;staticRoot.add(g);
  meshBox(g,1.8,.09,.5,benchWoodMat,0,.48,0);meshBox(g,1.8,.42,.08,benchWoodMat,0,.75,-.24);
  for(const s of [-.75,.75])meshBox(g,.08,.48,.46,metalPole,s,.24,0);
  addColliderCircle(bx,bz,.5);
 }
}

// ===== City street furniture: lamps, palms, hydrants & bins =====
const hydrantMat=new THREE.MeshStandardMaterial({color:0xb6422f,roughness:.55,metalness:.25,envMapIntensity:.6});
const binMat=new THREE.MeshStandardMaterial({color:0x394447,roughness:.6,metalness:.5,envMapIntensity:.7});
const cityLampSpots=[];
for(const col of CITY.cols)for(const row of CITY.rows){
 const xs=[col.x0+.85,col.x1-.85],zs=[row.z0+.85,row.z1-.85];
 for(const lx of xs)for(const lz of zs){
  const outwardX=lx< (col.x0+col.x1)/2?-1:1,outwardZ=lz<(row.z0+row.z1)/2?-1:1;
  addStreetLamp(lx,CITY_Y+.225,lz,Math.atan2(outwardX,outwardZ),'modern');
  addColliderCircle(lx,lz,.32);
  cityLampSpots.push({x:lx,z:lz});
 }
 // palms along the block perimeter (mid-edges)
 const edgePalms=(ax,az,bx2,bz2,n)=>{
  for(let k=0;k<n;k++){
   const t=(k+.5)/n;const px=ax+(bx2-ax)*t,pz=az+(bz2-az)*t;
   if(rand()<.18)continue;
   addPalm(px,pz,{y:CITY_Y+.225,h:6.8+rand()*3.6,coconuts:rand()<.45});
  }
 };
 edgePalms(col.x0+3.0,row.z0+1.0,col.x1-3.0,row.z0+1.0,2);
 edgePalms(col.x0+3.0,row.z1-1.0,col.x1-3.0,row.z1-1.0,2);
 edgePalms(col.x0+1.0,row.z0+3.4,col.x0+1.0,row.z1-3.4,2);
 edgePalms(col.x1-1.0,row.z0+3.4,col.x1-1.0,row.z1-3.4,2);
 // small street details: hydrant + litter bin
 const hx=col.x0+2.4,hz=row.z0+1.15;
 if(!cityLampSpots.some(p=>Math.hypot(p.x-hx,p.z-hz)<2.2)){
  const hyd=new THREE.Group();hyd.position.set(hx,CITY_Y+.225,hz);staticRoot.add(hyd);
  meshCyl(hyd,.14,.17,.62,10,hydrantMat,0,.31,0);meshSph(hyd,.15,10,hydrantMat,0,.66,0);meshCyl(hyd,.07,.07,.42,8,hydrantMat,0,.4,0).rotation.z=Math.PI/2;
  addColliderCircle(hx,hz,.3);
 }
 const bx=col.x1-3.6,bz=row.z1-1.15;
 const bin=new THREE.Group();bin.position.set(bx,CITY_Y+.225,bz);staticRoot.add(bin);
 meshCyl(bin,.34,.3,.92,12,binMat,0,.46,0);meshCyl(bin,.36,.36,.08,12,metalPole,0,.94,0);
 addColliderCircle(bx,bz,.36);
}

// ===== Rocks, boulders & riverbank reeds =====
const rockGeos=ROCK_GEOS;
// Shared tileable stone grain: coarse weathering, mineral pits and a network of seams give boulders
// close-up surface relief (albedo + normal map) while all rocks still merge into five draw calls.
function rockRelief(u,v){
 const strata=tileFbm(u,v,6,51.3,4);
 const grit=tileNoise(u,v,34,53.7);
 const seam=Math.abs(tileNoise(u,v,6,57.1)-.5);
 const crack=Math.max(0,1-seam/.05);
 return strata*.56+grit*.24-crack*crack*.40;
}
const rockTexSize=isMobile?96:192;
const rockDetailTex=canvasTex(rockTexSize,rockTexSize,(g,w,h)=>{
 const img=g.createImageData(w,h),d=img.data;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const u=(x+.5)/w,v=(y+.5)/h;
  const relief=rockRelief(u,v)+(tileNoise(u,v,90,61.2)-.5)*.11;
  const val=Math.max(.32,Math.min(1.12,.84+(relief-.36)*.78));
  const i=(y*w+x)*4;
  d[i]=Math.min(255,val*255);d[i+1]=Math.min(255,val*247);d[i+2]=Math.min(255,val*232);d[i+3]=255;
 }
 g.putImageData(img,0,0);
});
const rockNormalTex=normalTexFromHeight(rockTexSize,rockTexSize,(x,y,w,h)=>rockRelief((x+.5)/w,(y+.5)/h),TREE_HQ?3.6:2.2);
const rockMats=[0x8e8573,0x797165,0x9a917d,0x686155,0x817a69].map((c,i)=>{
 const m=new THREE.MeshStandardMaterial({color:c,map:rockDetailTex,normalMap:rockNormalTex,normalScale:new THREE.Vector2(TREE_HQ?1.05:.75),roughness:.95,metalness:0,envMapIntensity:.16});
 m.name='rock-'+i;return m;
});
function addRock(x,y,z,sx,sy,sz,matIdx=0,geoIdx=0,rotY=rand()*Math.PI*2){
 const m=new THREE.Mesh(rockGeos[geoIdx%rockGeos.length],rockMats[matIdx%rockMats.length]);
 m.position.set(x,y+sy*.35,z);m.rotation.set((rand()-.5)*.3,rotY,(rand()-.5)*.3);m.scale.set(sx,sy,sz);
 m.castShadow=true;m.receiveShadow=true;staticRoot.add(m);return m;
}
// Boulders and stones along the river channel
for(let i=1;i<RIVER_N;i+=3){
 const p=riverPts[i];
 for(const side of [-1,1]){
  if(rand()>.52)continue;
  const d=p.half+7.2+rand()*6.8,ex=p.tz*side,ez=-p.tx*side;
  const x=p.x+ex*d,z=p.z+ez*d,g=groundHeight(x,z);
  const y=Math.max(g,seaLevel-.4);
  const s=.35+rand()*1.15;
  addRock(x,y+.05,z,s*(.8+rand()*.5),s*(.55+rand()*.45),s*(.8+rand()*.5),Math.floor(rand()*5),rand()<.3?1:0);
 }
}
// Coastal boulders around the shoreline
for(let i=0;i<86;i++){
 const a=rand()*Math.PI*2,rf=.9+rand()*.17;
 const x=Math.cos(a)*islandRx*rf,z=Math.sin(a)*islandRz*rf;
 const h=groundHeight(x,z);
 const s=.5+rand()*2.1;
 addRock(x,Math.max(seaLevel-.45,h+.1),z,s*(.8+rand()*.5),s*(.5+rand()*.45),s*(.8+rand()*.6),Math.floor(rand()*5),rand()<.55?1:0);
}
// Reeds & marsh grass at the water's edge
const reedsTex=canvasTex(64,128,(g,w,h)=>{
 g.clearRect(0,0,w,h);
 const rng=seeded(2207);
 const cols=['#6f7f45','#7f8f4f','#5c6e3b','#8a9857','#4f6135','#75884a'];
 for(let i=0;i<30;i++){
  const x=2+rng()*(w-4),top=4+rng()*40,lean=(rng()-.5)*16;
  g.strokeStyle=cols[i%cols.length];g.lineWidth=1.3+rng()*1.7;g.lineCap='round';
  g.beginPath();g.moveTo(x,h);g.quadraticCurveTo(x+lean*.3,h*.55,x+lean,top);g.stroke();
  if(rng()<.22){g.fillStyle='#93804e';g.beginPath();g.ellipse(x+lean,top-3,2.1,6,lean*.03,0,Math.PI*2);g.fill();}
 }
});
reedsTex.wrapS=reedsTex.wrapT=THREE.ClampToEdgeWrapping;
const reedsMat=new THREE.MeshStandardMaterial({map:reedsTex,alphaTest:.42,side:THREE.DoubleSide,roughness:.9,metalness:0,envMapIntensity:.2});
reedsMat.name='reeds';
const reedGeo=new THREE.PlaneGeometry(1.7,1.9,1,1);reedGeo.translate(0,.95,0);
for(let i=2;i<RIVER_N-1;i+=2){
 const p=riverPts[i];
 for(const side of [-1,1]){
  if(rand()>.58)continue;
  const d=p.half+7.0+rand()*5.4;
  const x=p.x+p.tz*side*d+(rand()-.5)*2.2,z=p.z-p.tx*side*d+(rand()-.5)*2.2;
  const y=groundHeight(x,z);
  if(y<seaLevel-.5||y>seaLevel+2.0)continue;
  const n=1+(rand()<.5?1:0);
  for(let k=0;k<n;k++){
   const s=.7+rand()*.75,yaw=rand()*Math.PI;
   for(let c=0;c<2;c++){
    const m=new THREE.Mesh(reedGeo,reedsMat);
    m.position.set(x+(rand()-.5)*.5,y-.05,z+(rand()-.5)*.5);m.rotation.y=yaw+c*Math.PI/2;m.scale.set(s,s*(.85+rand()*.4),s);
    m.castShadow=false;m.receiveShadow=false;staticRoot.add(m);
   }
  }
 }
}

// ===== Trees, shrubs & island vegetation =====
const barkMat=new THREE.MeshStandardMaterial({color:0x5d4630,normalMap:DETAIL_N.bark,normalScale:new THREE.Vector2(.85,.85),roughness:.95,metalness:0,envMapIntensity:.15});barkMat.name='bark';
const barkGrayMat=new THREE.MeshStandardMaterial({color:0x77695a,normalMap:DETAIL_N.bark,normalScale:new THREE.Vector2(.75,.75),roughness:.95,metalness:0,envMapIntensity:.15});barkGrayMat.name='bark-gray';
const leafMats=[0x4c6b36,0x5c7c3f,0x6b8a47,0x42602f,0x789350,0x557338].map((c,i)=>{const m=new THREE.MeshStandardMaterial({color:c,normalMap:DETAIL_N.foliage,normalScale:new THREE.Vector2(.62,.62),roughness:.9,metalness:0,envMapIntensity:.22});m.name='leaf-'+i;return m;});
const leafDarkMats=[0x3a5530,0x466339,0x31492b].map((c,i)=>{const m=new THREE.MeshStandardMaterial({color:c,normalMap:DETAIL_N.foliage,normalScale:new THREE.Vector2(.58,.58),roughness:.92,metalness:0,envMapIntensity:.2});m.name='leaf-dark-'+i;return m;});
const treeSpots=[];
function addBroadleaf(x,z,scale=1,opts={}){
 const y=groundHeight(x,z)-.15;
 const g=new THREE.Group();g.position.set(x,y,z);g.rotation.y=rand()*Math.PI*2;staticRoot.add(g);
 const H=(4.6+rand()*2.4)*scale,tr=(.34+rand()*.14)*scale;
 // flared root collar + tapered high-poly trunk
 meshCyl(g,tr*.66,tr*1.46,H*.16,TREE_HQ?12:9,opts.gray?barkGrayMat:barkMat,0,H*.08,0);
 meshCyl(g,tr*.68,tr*1.06,H,TREE_HQ?14:9,opts.gray?barkGrayMat:barkMat,0,H/2,0);
 // main boughs sweep out under the crown so the canopy has visible structure
 for(let i=0;i<4;i++){
  const br=meshCyl(g,tr*.24,tr*.48,H*.54,TREE_HQ?9:7,barkMat,0,0,0);br.castShadow=true;
  const a=i/4*Math.PI*2+rand();const tilt=.55+rand()*.32;
  br.position.set(Math.cos(a)*H*.16,H*(.52+rand()*.1),Math.sin(a)*H*.16);br.rotation.set(Math.sin(a)*tilt,0,-Math.cos(a)*tilt);
 }
 const mat=leafMats[Math.floor(rand()*leafMats.length)],mat2=leafMats[Math.floor(rand()*leafMats.length)],mat3=leafMats[Math.floor(rand()*leafMats.length)];
 // High-poly crown: 7–9 displaced icosphere clusters arranged in a flattened ovoid,
 // mixing three foliage tones so light catches the upper boughs and the underside stays deep
 const blobs=6+Math.floor(rand()*2);
 for(let i=0;i<blobs;i++){
  const phi=Math.acos(1-2*(i+.5)/blobs),theta=i*2.399963+rand()*.6;
  const rr=i===0?0:H*(.24+rand()*.18);
  const r=(i===0?H*.36:H*(.20+rand()*.13))*(.9+rand()*.25);
  const geo=CANOPY_GEOS[(i+Math.floor(rand()*4))%CANOPY_GEOS.length];
  const b=new THREE.Mesh(geo,i%3===0?mat2:(i%3===1?mat:mat3));
  b.position.set(Math.sin(phi)*Math.cos(theta)*rr,H*(.92+Math.cos(phi)*.2)+(i===0?H*.12:0),Math.sin(phi)*Math.sin(theta)*rr);
  b.scale.set(r,r*(.80+rand()*.26),r);b.rotation.set(rand()*.4,rand()*Math.PI*2,rand()*.4);
  b.castShadow=true;b.receiveShadow=true;g.add(b);
 }
 addColliderCircle(x,z,tr+0.32);
 treeSpots.push({x,z,r:1.2});
 return g;
}
function addPine(x,z,scale=1){
 const y=groundHeight(x,z)-.15;
 const g=new THREE.Group();g.position.set(x,y,z);g.rotation.y=rand()*Math.PI*2;staticRoot.add(g);
 const H=(8.5+rand()*4)*scale,tr=.32*scale;
 // flared base, tall tapered trunk showing through the lower boughs
 meshCyl(g,tr*.58,tr*1.45,H*.14,TREE_HQ?12:9,barkMat,0,H*.07,0);
 meshCyl(g,tr*.46,tr*.9,H*.82,TREE_HQ?14:9,barkMat,0,H*.41,0);
 // a few bare deadwood stubs low on the trunk
 for(let i=0;i<2;i++){
  const stub=meshCyl(g,tr*.16,tr*.3,H*.16,7,barkMat,0,0,0);stub.castShadow=true;
  const a=rand()*Math.PI*2;stub.position.set(Math.cos(a)*tr*1.1,H*(.16+rand()*.1),Math.sin(a)*tr*1.1);
  stub.rotation.set(Math.sin(a)*1.15,0,-Math.cos(a)*1.15);
 }
 const mat=leafDarkMats[Math.floor(rand()*leafDarkMats.length)],mat2=leafMats[Math.floor(rand()*leafMats.length)];
 const tiers=TREE_HQ?6:4;
 for(let i=0;i<tiers;i++){
  const t=i/(tiers-1),r=(2.05-i*.42)*scale*(0.9+rand()*.2),h=(2.9-i*.36)*scale;
  const cone=new THREE.Mesh(PINE_TIERS[i%PINE_TIERS.length],i%2===0?mat:mat2);
  cone.position.set((rand()-.5)*.3,H*(.26+.6*t)+h*.36,(rand()-.5)*.3);
  cone.rotation.set((rand()-.5)*.06,rand()*Math.PI,(rand()-.5)*.06);
  cone.scale.set(r,h,r);
  cone.castShadow=true;cone.receiveShadow=true;g.add(cone);
 }
 // slim leader tip
 const tip=new THREE.Mesh(PINE_TIERS[0],mat);tip.scale.set(.46*scale,1.35*scale,.46*scale);
 tip.position.y=H*.99;tip.castShadow=true;g.add(tip);
 addColliderCircle(x,z,tr+.3);
 treeSpots.push({x,z,r:1.1});
 return g;
}
function addCypress(x,z,scale=1){
 const y=groundHeight(x,z)-.1;
 const g=new THREE.Group();g.position.set(x,y,z);g.rotation.y=rand()*Math.PI*2;staticRoot.add(g);
 const H=(7.5+rand()*3.6)*scale;
 meshCyl(g,.13,.27,1.5,10,barkMat,0,.75,0);
 const mat=leafDarkMats[Math.floor(rand()*leafDarkMats.length)],mat2=leafMats[Math.floor(rand()*leafMats.length)];
 // three stacked sculpted lobes form the classic flame silhouette without hard cone facets
 const low=new THREE.Mesh(CANOPY_GEOS[1],mat);
 low.scale.set(.94*scale,H*.42,.94*scale);low.position.y=1.1+H*.32;low.castShadow=true;low.receiveShadow=true;g.add(low);
 const mid=new THREE.Mesh(CANOPY_GEOS[2],mat);
 mid.scale.set(.72*scale,H*.36,.72*scale);mid.position.set((rand()-.5)*.18,1.1+H*.60,(rand()-.5)*.18);mid.castShadow=true;mid.receiveShadow=true;g.add(mid);
 const top=new THREE.Mesh(CANOPY_GEOS[0],mat2);
 top.scale.set(.44*scale,H*.28,.44*scale);top.position.set((rand()-.5)*.14,1.1+H*.80,(rand()-.5)*.14);top.castShadow=true;top.receiveShadow=true;g.add(top);
 addColliderCircle(x,z,.4);
 treeSpots.push({x,z,r:.8});
 return g;
}
function addBush(x,z,s=1){
 const y=groundHeight(x,z);
 const g=new THREE.Group();g.position.set(x,y,z);g.rotation.y=rand()*Math.PI*2;staticRoot.add(g);
 const n=3+Math.floor(rand()*2);
 for(let i=0;i<n;i++){
  const r=(.45+rand()*.5)*s;
  const b=new THREE.Mesh(CANOPY_GEOS[Math.floor(rand()*CANOPY_GEOS.length)],leafMats[Math.floor(rand()*leafMats.length)]);
  b.position.set((rand()-.5)*r*1.7,r*.52,(rand()-.5)*r*1.7);b.scale.set(r*1.12,r*(.78+rand()*.2),r*1.05);
  b.rotation.y=rand()*Math.PI*2;
  b.castShadow=true;b.receiveShadow=true;g.add(b);
 }
 // occasional wildflowers
 if(rand()<.26){for(let i=0;i<5;i++){const f=meshSph(g,.085,8,flowerMats[Math.floor(rand()*flowerMats.length)],(rand()-.5)*1.4,.72+rand()*.34,(rand()-.5)*1.4);f.castShadow=false;}}
 return g;
}
function canPlaceTree(x,z,pad=3.2){
 if((x/islandRx)**2+(z/islandRz)**2>.78)return false;
 const h=groundHeight(x,z);if(h<seaLevel+2.55||beachAmount(x,z,h)>.25)return false;
 if(roadDist(x,z)<13.5)return false;
 const ri=riverInfo(x,z);
 let need=ri.half+ri.bank+4.5;
 if(z>-88&&z<46)need=ri.half+ri.bank+11;
 if(ri.d<need)return false;
 if(x>DT.x0-9&&x<DT.x1+2&&z>DT.z0-9&&z<DT.z1+9)return false;
 if(isOccupied(x,z,4))return false;
 for(const t of treeSpots){if(Math.hypot(x-t.x,z-t.z)<t.r+pad)return false;}
 return true;
}
// Groves & scattered trees across the hills and meadows
let placedPines=0,placedLeaf=0,placedCyp=0,placedBushes=0,attempts=0;
while((placedPines<132||placedLeaf<132||placedCyp<56||placedBushes<170)&&attempts<13000){
 attempts++;
 const x=(rand()-.5)*islandRx*1.72,z=(rand()-.5)*islandRz*1.72;
 const roll=rand();
 const wantBush=placedBushes<170&&roll<.3;
 if(wantBush){
  if((x/islandRx)**2+(z/islandRz)**2>.8)continue;
  const h=groundHeight(x,z);if(h<seaLevel+1.7||beachAmount(x,z,h)>.35)continue;
  if(roadDist(x,z)<8)continue;
  const ri=riverInfo(x,z);if(ri.d<ri.half+ri.bank+1.5)continue;
  if(x>DT.x0-5&&x<DT.x1+1&&z>DT.z0-6&&z<DT.z1+6)continue;
  if(isOccupied(x,z,1.5))continue;
  if(treeSpots.some(t=>Math.hypot(x-t.x,z-t.z)<t.r+.8))continue;
  addBush(x,z,.8+rand()*.65);treeSpots.push({x,z,r:.6});placedBushes++;continue;
 }
 if(!canPlaceTree(x,z))continue;
 const h=groundHeight(x,z);
 if(h>2.9&&placedPines<132&&(roll<.6||placedLeaf>=132)){addPine(x,z,.85+rand()*.45);placedPines++;}
 else if(placedLeaf<132&&(roll<.42||placedPines>=132)){addBroadleaf(x,z,.85+rand()*.5);placedLeaf++;}
 else if(placedCyp<56&&roll>.52){addCypress(x,z,.8+rand()*.4);placedCyp++;}
}
// Dense groves & woodland pockets add depth to the hills and read clearly from the air
{
 let groves=0,groveAttempts=0;
 while(groves<10&&groveAttempts<260){
  groveAttempts++;
  const a=rand()*Math.PI*2,rf=Math.sqrt(rand())*.71;
  const gx=Math.cos(a)*islandRx*rf,gz=Math.sin(a)*islandRz*rf;
  const gh=groundHeight(gx,gz);
  if(gh<seaLevel+2.6||beachAmount(gx,gz,gh)>.1)continue;
  if(!canPlaceTree(gx,gz,1.6))continue;
  const high=gh>2.6,count=11+Math.floor(rand()*8);
  let placed=0,guard=0;
  while(placed<count&&guard++<count*4){
   const ang=rand()*Math.PI*2,rad=3.5+rand()*16;
   const x=gx+Math.cos(ang)*rad,z=gz+Math.sin(ang)*rad;
   if(!canPlaceTree(x,z,2.0))continue;
   if(high?rand()<.72:rand()<.35){addPine(x,z,.8+rand()*.45);placedPines++;}
   else{addBroadleaf(x,z,.82+rand()*.5);placedLeaf++;}
   placed++;
  }
  if(placed>=5)groves++;
 }
}
// Palms dotted around the coast, village and meadows
let placedPalms=0;attempts=0;
while(placedPalms<64&&attempts<5000){
 attempts++;
 const a=rand()*Math.PI*2,rf=.5+rand()*.36;
 const x=Math.cos(a)*islandRx*rf,z=Math.sin(a)*islandRz*rf;
 const h=groundHeight(x,z);if(h<seaLevel+.8)continue;
 if(roadDist(x,z)<9.5)continue;
 const ri=riverInfo(x,z);if(ri.d<ri.half+ri.bank+4)continue;
 if(x>DT.x0-6&&x<DT.x1+1&&z>DT.z0-7&&z<DT.z1+7)continue;
 if(isOccupied(x,z,3))continue;
 if(treeSpots.some(t=>Math.hypot(x-t.x,z-t.z)<t.r+2.6))continue;
 addPalm(x,z,{h:6.4+rand()*4.4,coconuts:rand()<.5});
 treeSpots.push({x,z,r:.9});placedPalms++;
}
// A few cypress & palms accenting the coastal village entrance and road bends
for(let i=3;i<ROAD_N;i+=17){
 const s=ROAD_SAMPLES[i],side=(i%2===0)?1:-1,lat=side*(roadWidth/2+6.8);
 const px=s.x+s.sx*lat,pz=s.z+s.sz*lat;
 const ri=riverInfo(px,pz);if(ri.d<ri.half+ri.bank+2)continue;
 if(s.core||isDowntown(px,pz))continue;
 const ph=groundHeight(px,pz);if(ph<seaLevel+1.5||beachAmount(px,pz,ph)>.4)continue;
 if(treeSpots.some(t=>Math.hypot(px-t.x,pz-t.z)<t.r+2.2))continue;
 if(rand()<.55){addPalm(px,pz,{h:6.2+rand()*3.8,lean:(side*-1.0)+ (rand()-.5)*1.6});treeSpots.push({x:px,z:pz,r:1.0});}
 else{addCypress(px,pz,.75+rand()*.3);treeSpots.push({x:px,z:pz,r:.8});}
}
// Green belt framing the southern edge of downtown (breaks the city slab's hard edge into the meadow)
for(const col of CITY.cols){
 const xs=[col.x0+2.6,(col.x0+col.x1)/2,col.x1-2.6];
 for(let k=0;k<xs.length;k++){
  if(rand()<.22)continue;
  const x=xs[k]+(rand()-.5)*1.6,z=DT.z1+2.2+rand()*3.6;
  const ri=riverInfo(x,z);if(ri.d<ri.half+ri.bank+4)continue;
  if(treeSpots.some(t=>Math.hypot(x-t.x,z-t.z)<t.r+2.0))continue;
  if(k===1)addBroadleaf(x,z,.9+rand()*.4);
  else if(rand()<.4)addCypress(x,z,.8+rand()*.3);
  else addBroadleaf(x,z,.8+rand()*.35);
 }
}
// Palms lining the east approaches where city avenues meet the coastal ring road
for(const s of CITY.ew){
 const cross=ringCrossAtZ(s.c);if(!cross)continue;
 for(let x=386;x<cross.x-9;x+=13){
  for(const side of [-1,1]){
   if(rand()<.3)continue;
   const px=x+(rand()-.5)*2,pz=s.c+side*(s.w/2+2.1+rand()*1.2);
   const ph=groundHeight(px,pz);if(beachAmount(px,pz,ph)>.4)continue;
   if(treeSpots.some(t=>Math.hypot(px-t.x,pz-t.z)<t.r+2.4))continue;
   addPalm(px,pz,{h:6.2+rand()*3.4,coconuts:rand()<.4});
   treeSpots.push({x:px,z:pz,r:.9});
  }
 }
}

// Flowering roadside shrubs & verge boulders: low undergrowth frames the carriageway, breaks up
// the bare grass strip and adds near-field parallax when driving past. Shrubs share canopy
// geometry and bake into the static batches, so the whole belt costs only a few draw calls.
{
 let placedShrubs=0,placedStones=0;
 for(let k=2;k<ROAD_N&&placedShrubs<74;k+=3){
  const s=ROAD_SAMPLES[k];
  if(s.core||s.bridgeW>.05)continue;
  for(const side of [-1,1]){
   if(placedShrubs>=74)break;
   if(rand()<.26)continue;
   const lat=side*(roadWidth/2+4.7+rand()*4.4);
   const x=s.x+s.sx*lat+(rand()-.5)*2.6,z=s.z+s.sz*lat+(rand()-.5)*2.6;
   if(x>DT.x0-4&&x<DT.x1+1&&z>DT.z0-5&&z<DT.z1+5)continue;
   if(roadDist(x,z)<roadWidth/2+3.9)continue;
   const h=groundHeight(x,z);
   if(h<seaLevel+1.4||h>12.5||beachAmount(x,z,h)>.32)continue;
   const ri=riverInfo(x,z);if(ri.d<ri.half+ri.bank*.72)continue;
   if(isOccupied(x,z,1.0))continue;
   if(treeSpots.some(t=>Math.hypot(x-t.x,z-t.z)<t.r+.55))continue;
   addBush(x,z,.62+rand()*.52);
   treeSpots.push({x,z,r:.42});placedShrubs++;
  }
 }
 for(let k=1;k<ROAD_N&&placedStones<46;k+=5){
  const s=ROAD_SAMPLES[k];
  if(s.core||s.bridgeW>.05)continue;
  const side=rand()<.5?-1:1,lat=side*(roadWidth/2+3.7+rand()*4.8);
  const x=s.x+s.sx*lat+(rand()-.5)*2.2,z=s.z+s.sz*lat+(rand()-.5)*2.2;
  if(x>DT.x0-4&&x<DT.x1+1&&z>DT.z0-5&&z<DT.z1+5)continue;
  if(roadDist(x,z)<roadWidth/2+3.2)continue;
  const h=groundHeight(x,z);if(h<seaLevel+.9||beachAmount(x,z,h)>.35)continue;
  const ri=riverInfo(x,z);if(ri.d<ri.half+ri.bank*.6)continue;
  if(isOccupied(x,z,.8))continue;
  const sc=.22+rand()*.5;
  addRock(x,h+.02,z,sc*(.9+rand()*.6),sc*(.55+rand()*.4),sc*(.8+rand()*.5),Math.floor(rand()*5),rand()<.4?1:0);
  placedStones++;
 }
}

// ===== Distant islands for horizon depth: hazy twin-peak silhouettes rooted under the waterline =====
{
 const farMat=new THREE.MeshStandardMaterial({color:0x8ea7b2,roughness:1,metalness:0,envMapIntensity:.08});
 const farPeakGeo=new THREE.ConeGeometry(1,1,8,1),farBaseGeo=new THREE.IcosahedronGeometry(1,1);
 for(const [bx,bz,sx,sz,count] of [[-880,-590,240,135,4],[900,-730,260,150,4],[-800,620,190,110,3],[680,760,220,125,3]]){
  for(let i=0;i<count;i++){
   const px=bx+(rand()-.5)*sx*2.0,pz=bz+(rand()-.5)*sz*2.0;
   const w=55+rand()*70,h=26+rand()*28;
   const peak=new THREE.Mesh(farPeakGeo,farMat);
   peak.position.set(px,seaLevel-2+h*.42,pz);peak.rotation.y=rand()*Math.PI;peak.scale.set(w,h,.62+rand()*.32);
   peak.castShadow=false;peak.receiveShadow=false;staticRoot.add(peak);
   const foot=new THREE.Mesh(farBaseGeo,farMat);
   foot.position.set(px,seaLevel-2.2,pz);foot.rotation.y=rand()*Math.PI;foot.scale.set(w*1.12,6.5,w*(.72+rand()*.3));
   foot.castShadow=false;foot.receiveShadow=false;staticRoot.add(foot);
   if(rand()<.65){
    const w2=w*(.45+rand()*.3),h2=h*(.5+rand()*.35);
    const sub=new THREE.Mesh(farPeakGeo,farMat);
    sub.position.set(px+(rand()<.5?-1:1)*w*.55,seaLevel-2+h2*.42,pz+(rand()-.5)*sz*.9);
    sub.rotation.y=rand()*Math.PI;sub.scale.set(w2,h2,.65+rand()*.3);
    sub.castShadow=false;sub.receiveShadow=false;staticRoot.add(sub);
   }
  }
 }
}

// ===== Shoreline surf & shallows overlay around the island =====
{
 const S=1024,foamTex=canvasTex(S,S,(g,w,h)=>{
  g.clearRect(0,0,w,h);
  const rng=seeded(8803);
  const cx=w/2,cy=h/2,rx=w*islandRx/1500,ry=h*islandRz/1500;
  // turquoise shallow halo
  g.save();g.filter='blur(10px)';
  g.strokeStyle='rgba(150,224,220,.3)';g.lineWidth=46;g.beginPath();g.ellipse(cx,cy,rx+8,ry+8,0,0,Math.PI*2);g.stroke();
  g.restore();
  // layered broken foam lines
  for(let pass=0;pass<3;pass++){
   const baseR=1+(pass-1)*.012;
   for(let a=0;a<Math.PI*2;a+=.012){
    if(rng()<.22+pass*.16)continue;
    const jit=1+(rng()-.5)*.02;
    const x=cx+Math.cos(a)*rx*baseR*jit,y=cy+Math.sin(a)*ry*baseR*jit;
    g.fillStyle=`rgba(255,255,255,${.16+pass*.12+rng()*.22})`;
    const rr=2+rng()*(pass===1?5:3);
    g.beginPath();g.ellipse(x,y,rr*1.7,rr,0,0,Math.PI*2);g.fill();
   }
  }
 });
 foamTex.wrapS=foamTex.wrapT=THREE.ClampToEdgeWrapping;
 const foamMat=new THREE.MeshBasicMaterial({map:foamTex,transparent:true,depthWrite:false,opacity:.9,fog:true});
 const foamMesh=new THREE.Mesh(new THREE.PlaneGeometry(1500,1500),foamMat);
 foamMesh.rotation.x=-Math.PI/2;foamMesh.position.set(0,seaLevel+.035,0);foamMesh.renderOrder=1;islandRoot.add(foamMesh);
}

// ===== Realistic instanced grass tufts & wildflowers across the meadows =====
const grassUniforms={uTime:{value:0},uCarPos:{value:new THREE.Vector3(0,-999,0)},uCarSpeed:{value:0}};
{
 const makeGrassTuftTexture=()=>{
  const S=128,t=canvasTex(S,S,(g,w,h)=>{
   g.clearRect(0,0,w,h);
   const rng=seeded(6151);
   const greens=['#4c7a2b','#5d8c35','#6c9a3f','#7ba849','#56822f','#8ab152','#456f26'];
   const drawBlade=(bx,by,tx,ty,cx,cy,w0,col,tipCol)=>{
    const N=7,L=[],R=[];
    for(let i=0;i<=N;i++){
     const t=i/N,it=1-t;
     const px=it*it*bx+2*it*t*cx+t*t*tx, py=it*it*by+2*it*t*cy+t*t*ty;
     const dx=2*it*(cx-bx)+2*t*(tx-cx), dy=2*it*(cy-by)+2*t*(ty-cy);
     const l=Math.hypot(dx,dy)||1, nx=-dy/l, ny=dx/l;
     const ww=w0*(1-t)*(0.55+0.45*(1-t));
     L.push([px+nx*ww,py+ny*ww]);R.push([px-nx*ww,py-ny*ww]);
    }
    const gr=g.createLinearGradient(bx,by,tx,ty);gr.addColorStop(0,col);gr.addColorStop(1,tipCol||col);
    g.fillStyle=gr;g.beginPath();g.moveTo(L[0][0],L[0][1]);
    for(let i=1;i<=N;i++)g.lineTo(L[i][0],L[i][1]);
    for(let i=N;i>=0;i--)g.lineTo(R[i][0],R[i][1]);
    g.closePath();g.fill();
   };
   // back layer blades (slightly darker)
   for(let i=0;i<12;i++){
    const bx=26+rng()*76,lean=(rng()-.5)*62,tx=bx+lean,ty=14+rng()*44;
    const col=greens[Math.floor(rng()*greens.length)];
    drawBlade(bx,h+2,tx,ty,bx+lean*.28+(rng()-.5)*10,h*.48,2.5+rng()*1.6,col,greens[Math.floor(rng()*greens.length)]);
   }
   // front layer
   for(let i=0;i<15;i++){
    const bx=18+rng()*92,lean=(rng()-.5)*74,tx=bx+lean,ty=10+rng()*48;
    const col=greens[Math.floor(rng()*greens.length)];
    drawBlade(bx,h+2,tx,ty,bx+lean*.24+(rng()-.5)*12,h*.46,2.6+rng()*1.8,col,rng()<.25?'#a9bf62':greens[Math.floor(rng()*greens.length)]);
   }
   // a few dry stalks / seed heads
   for(let i=0;i<3;i++){
    const bx=22+rng()*84,tx=bx+(rng()-.5)*36,ty=8+rng()*26;
    g.strokeStyle='#b3a05d';g.lineWidth=1.3;g.beginPath();g.moveTo(bx,h);g.quadraticCurveTo(bx+(tx-bx)*.3,h*.5,tx,ty);g.stroke();
    g.fillStyle='#c9b56d';g.beginPath();g.ellipse(tx,ty,2.3,6.5,(tx-bx)*.02,0,Math.PI*2);g.fill();
   }
   // tiny wildflowers
   for(let i=0;i<4;i++){
    const bx=30+rng()*68,tx=bx+(rng()-.5)*40,ty=16+rng()*34;
    g.strokeStyle='#6d8a45';g.lineWidth=1.1;g.beginPath();g.moveTo(bx,h);g.lineTo(tx,ty);g.stroke();
    const cols=['#fff6dc','#ffe27a','#f6c7d4','#f2f0ff'];
    g.fillStyle=cols[Math.floor(rng()*cols.length)];
    for(let k=0;k<5;k++){const a=k/5*Math.PI*2;g.beginPath();g.arc(tx+Math.cos(a)*2.2,ty+Math.sin(a)*2.2,1.7,0,Math.PI*2);g.fill();}
    g.fillStyle='#e8b93c';g.beginPath();g.arc(tx,ty,1.3,0,Math.PI*2);g.fill();
   }
  });
  t.wrapS=t.wrapT=THREE.ClampToEdgeWrapping;t.anisotropy=Math.min(4,MAX_ANISO);return t;
 };
 const grassTex=makeGrassTuftTexture();
 const pg=new THREE.PlaneGeometry(1,1,1,1);pg.translate(0,.5,0);
 const pg2=pg.clone();pg2.rotateY(Math.PI/2);
 const tuftGeo=mergeGeometries([pg,pg2]);
 {
  const gp=tuftGeo.attributes.position,gc=new Float32Array(gp.count*3);
  for(let i=0;i<gp.count;i++){
   const t=clamp(gp.getY(i),0,1),b=.52+.48*Math.sqrt(t);
   gc[i*3]=b;gc[i*3+1]=b;gc[i*3+2]=b*.94;
  }
  tuftGeo.setAttribute('color',new THREE.Float32BufferAttribute(gc,3));
 }
 const grassMat=new THREE.MeshStandardMaterial({map:grassTex,alphaTest:.42,side:THREE.DoubleSide,roughness:.96,metalness:0,envMapIntensity:.16,vertexColors:true});
 grassMat.name='grass-tufts';
 grassMat.onBeforeCompile=sh=>{
  sh.uniforms.uTime=grassUniforms.uTime;
  sh.uniforms.uCarPos=grassUniforms.uCarPos;
  sh.uniforms.uCarSpeed=grassUniforms.uCarSpeed;
  sh.vertexShader='uniform float uTime;uniform vec3 uCarPos;uniform float uCarSpeed;\n'+sh.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
   #ifdef USE_INSTANCING
    vec2 ip=vec2(instanceMatrix[3][0],instanceMatrix[3][2]);
    float gust=0.74+0.26*sin(uTime*0.62+ip.x*.045+ip.y*.052);
    float sw=(sin(uTime*1.75+ip.x*.31+ip.y*.37)+0.55*sin(uTime*3.6+ip.x*.83-ip.y*.57))*gust;
    float tip=uv.y*uv.y;
    transformed.x+=sw*tip*0.17;
    transformed.z+=cos(uTime*1.45+ip.x*.27+ip.y*.43)*tip*0.11;
    // tyres part and flatten the blades as the car passes: radial bow away from the body
    vec2 tgRel=ip-uCarPos.xz;
    float tgD=length(tgRel);
    float tgNear=(1.0-smoothstep(0.55,3.45,tgD))*clamp(uCarSpeed*0.42,0.0,1.0);
    if(tgNear>0.001){
     vec2 tgDir=tgRel/max(tgD,0.001);
     vec2 tgX=normalize(instanceMatrix[0].xz+vec2(1e-5));
     vec2 tgZ=normalize(instanceMatrix[2].xz+vec2(1e-5));
     transformed.x+=(dot(tgDir,tgX)*0.42+0.10)*tgNear*tip;
     transformed.z+=(dot(tgDir,tgZ)*0.42+0.10)*tgNear*tip;
     transformed.y*=1.0-0.42*tgNear*(1.0-tip*0.35);
    }
   #endif`);
 };
 grassMat.customProgramCacheKey=()=>'grass-wind-v2';
 const GRASS_TARGET=isMobile?9400:26500;
 const grassMesh=new THREE.InstancedMesh(tuftGeo,grassMat,GRASS_TARGET);
 grassMesh.name='grass meadow';grassMesh.frustumCulled=false;grassMesh.castShadow=false;grassMesh.receiveShadow=true;
 const dummy=new THREE.Object3D(),colObj=new THREE.Color();
 let placed=0,attempts=0;
 while(placed<GRASS_TARGET&&attempts<GRASS_TARGET*30){
  attempts++;
  let x,z;
  const nearRoad=rand()<.72;
  if(nearRoad){
   const i=Math.floor(rand()*ROAD_N),s=ROAD_SAMPLES[i];
   const side=rand()<.5?-1:1,lat=side*(roadWidth/2+2.9+Math.pow(rand(),1.8)*19);
   x=s.x+s.sx*lat+(rand()-.5)*3.2;z=s.z+s.sz*lat+(rand()-.5)*3.2;
  }else{
   const a=rand()*Math.PI*2,rf=Math.sqrt(rand())*.93;
   x=Math.cos(a)*islandRx*rf;z=Math.sin(a)*islandRz*rf;
  }
  if((x/islandRx)**2+(z/islandRz)**2>.9)continue;
  const q=roadQuery(x,z);
  if(q.dist<roadWidth/2+2.5)continue;
  if(q.bridgeW>.05)continue;
  const ri=riverInfo(x,z);if(ri.d<ri.half+ri.bank*.62)continue;
  if(x>DT.x0-.5&&x<DT.x1+.5&&z>DT.z0-.5&&z<DT.z1+.5)continue;
  const y=groundHeight(x,z);if(y<seaLevel+.82||y>13.5)continue;
  if(beachAmount(x,z,y)>.28)continue;
  if(isOccupied(x,z,1.35))continue;
  const w=.68+rand()*1.22,h=.44+rand()*.66;
  dummy.position.set(x,y-.03,z);
  dummy.rotation.set(0,rand()*Math.PI*2,0);
  dummy.scale.set(w,h,w);
  dummy.updateMatrix();
  grassMesh.setMatrixAt(placed,dummy.matrix);
  const dry=rand(),g=rand();
  if(dry<.085)colObj.setRGB(.98,.9,.62);
  else if(dry<.17)colObj.setRGB(.66+.18*g,.78+.14*g,.4+.15*g);
  else colObj.setRGB(.54+.25*g,.72+.2*g,.33+.2*g);
  grassMesh.setColorAt(placed,colObj);
  placed++;
 }
 grassMesh.count=placed;
 grassMesh.instanceMatrix.needsUpdate=true;
 if(grassMesh.instanceColor)grassMesh.instanceColor.needsUpdate=true;
 islandRoot.add(grassMesh);
}

// ===== Alpine & mountain grass: slope-aligned, wind-blown tufts on the island's highlands =====
function makeTuftGeometry(planesCount){
 const pg=new THREE.PlaneGeometry(1,1,1,1);pg.translate(0,.5,0);
 const planes=[];
 for(let i=0;i<planesCount;i++){const p=pg.clone();p.rotateY(i*Math.PI/planesCount);planes.push(p);}
 const geo=mergeGeometries(planes,false);
 const gp=geo.attributes.position,gc=new Float32Array(gp.count*3);
 for(let i=0;i<gp.count;i++){
  const t=clamp(gp.getY(i),0,1),b=.46+.54*Math.sqrt(t);
  gc[i*3]=b;gc[i*3+1]=b*1.03;gc[i*3+2]=b*.88;
 }
 geo.setAttribute('color',new THREE.Float32BufferAttribute(gc,3));
 return geo;
}
{
 const rng=seeded(9341);
 const alpineTex=canvasTex(128,128,(g,w,h)=>{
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
  const greens=['#3f5e2d','#4f6d33','#5e7839','#6f8642','#526d32','#7d9048','#8d9a50','#a79d5d','#b3a460'];
  // dense back layer — fine mountain fescue / ryegrass blades
  for(let i=0;i<22;i++){
   const bx=12+rng()*104,lean=(rng()-.5)*56,tx=bx+lean,ty=15+rng()*52;
   const c0=greens[Math.floor(rng()*greens.length)],c1=greens[Math.floor(rng()*greens.length)];
   drawBlade(bx,h+3,tx,ty,bx+lean*.22+(rng()-.5)*9,h*(.44+rng()*.1),1.5+rng()*1.4,c0,c1);
  }
  // front layer with sun-bleached tips & bent seed stalks
  for(let i=0;i<26;i++){
   const bx=10+rng()*108,lean=(rng()-.5)*68,tx=bx+lean,ty=9+rng()*42;
   const c0=greens[Math.floor(rng()*greens.length)],tip=rng()<.35?'#c7bf7b':greens[Math.floor(rng()*greens.length)];
   drawBlade(bx,h+3,tx,ty,bx+lean*.27+(rng()-.5)*11,h*(.42+rng()*.12),1.7+rng()*1.6,c0,tip);
  }
  for(let i=0;i<5;i++){
   const bx=14+rng()*100,tx=bx+(rng()-.5)*44,ty=8+rng()*28;
   const col=rng()<.5?'rgba(199,183,121,.95)':'rgba(165,158,101,.92)';
   g.strokeStyle=col;g.lineWidth=1.15;
   g.beginPath();g.moveTo(bx,h);g.quadraticCurveTo(bx+(tx-bx)*.3,h*.48,tx,ty);g.stroke();
   g.fillStyle=col;g.beginPath();g.ellipse(tx,ty,1.7+rng()*1.3,4.5+rng()*2.4,(tx-bx)*.018,0,Math.PI*2);g.fill();
  }
 });
 alpineTex.wrapS=alpineTex.wrapT=THREE.ClampToEdgeWrapping;alpineTex.anisotropy=Math.min(4,MAX_ANISO);
 const mountainMat=new THREE.MeshStandardMaterial({map:alpineTex,alphaTest:.36,side:THREE.DoubleSide,roughness:.97,metalness:0,envMapIntensity:.13,vertexColors:true});
 mountainMat.name='mountain-grass-tufts';
 mountainMat.onBeforeCompile=sh=>{
  sh.uniforms.uTime=grassUniforms.uTime;
  sh.uniforms.uCarPos=grassUniforms.uCarPos;
  sh.uniforms.uCarSpeed=grassUniforms.uCarSpeed;
  sh.vertexShader='uniform float uTime;uniform vec3 uCarPos;uniform float uCarSpeed;\n'+sh.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
   #ifdef USE_INSTANCING
    vec2 ip=vec2(instanceMatrix[3][0],instanceMatrix[3][2]);
    float gust=0.72+0.28*sin(uTime*0.47+ip.x*0.043+ip.y*0.037);
    float sw=(sin(uTime*1.92+ip.x*.27+ip.y*.34)+0.46*sin(uTime*4.15+ip.x*.88-ip.y*.57))*gust;
    float tip=uv.y*uv.y;
    transformed.x+=sw*tip*0.22;
    transformed.z+=cos(uTime*1.58+ip.x*.23+ip.y*.39)*tip*0.14;
    vec2 tgRel=ip-uCarPos.xz;
    float tgD=length(tgRel);
    float tgNear=(1.0-smoothstep(0.55,3.35,tgD))*clamp(uCarSpeed*0.42,0.0,1.0);
    if(tgNear>0.001){
     vec2 tgDir=tgRel/max(tgD,0.001);
     vec2 tgX=normalize(instanceMatrix[0].xz+vec2(1e-5));
     vec2 tgZ=normalize(instanceMatrix[2].xz+vec2(1e-5));
     transformed.x+=(dot(tgDir,tgX)*0.4+0.08)*tgNear*tip;
     transformed.z+=(dot(tgDir,tgZ)*0.4+0.08)*tgNear*tip;
     transformed.y*=1.0-0.34*tgNear*(1.0-tip*0.35);
    }
   #endif`);
 };
 mountainMat.customProgramCacheKey=()=>'mountain-grass-wind-v2';
 const MTN_TARGET=isMobile?3400:9200;
 const mGeo=makeTuftGeometry(isMobile?2:3);
 const mtnMesh=new THREE.InstancedMesh(mGeo,mountainMat,MTN_TARGET);
 mtnMesh.name='mountain grass';mtnMesh.frustumCulled=false;mtnMesh.castShadow=false;mtnMesh.receiveShadow=true;
 const dummy=new THREE.Object3D(),colObj=new THREE.Color();
 const up=new THREE.Vector3(0,1,0),nrm=new THREE.Vector3(),qSlope=new THREE.Quaternion(),qYaw=new THREE.Quaternion();
 const hillCentres=[[-72,-26],[118,82],[-155,-82],[-298,185],[290,-80]];
 let placed=0,attempts=0;
 while(placed<MTN_TARGET&&attempts<MTN_TARGET*42){
  attempts++;
  let x,z;
  if(rng()<.74){
   const hs=hillCentres[Math.floor(rng()*hillCentres.length)];
   const a=rng()*Math.PI*2,rr=Math.sqrt(rng());
   const spread=62+rng()*78;
   x=hs[0]+Math.cos(a)*rr*spread;z=hs[1]+Math.sin(a)*rr*spread*.82;
  }else{
   const a=rng()*Math.PI*2,rf=Math.sqrt(rng())*.9;
   x=Math.cos(a)*islandRx*rf;z=Math.sin(a)*islandRz*rf;
  }
  if((x/islandRx)**2+(z/islandRz)**2>.9)continue;
  const y=groundHeight(x,z);
  if(y<seaLevel+1.35||y>23)continue;
  if(beachAmount(x,z,y)>.22)continue;
  const q=roadQuery(x,z,y);
  if(q.dist<roadWidth/2+1.9||q.bridgeW>.05)continue;
  if(x>DT.x0-.5&&x<DT.x1+.5&&z>DT.z0-.5&&z<DT.z1+.5)continue;
  const ri=riverInfo(x,z);if(ri.d<ri.half+ri.bank*.58)continue;
  const e=1.25;
  const gx=(groundHeight(x+e,z)-groundHeight(x-e,z))/(2*e);
  const gz=(groundHeight(x,z+e)-groundHeight(x,z-e))/(2*e);
  const slope=Math.hypot(gx,gz);
  if(slope>1.5)continue;
  const alt=clamp((y-(seaLevel+1.35))/11.5,0,1);
  const hillW=alt*.68+clamp(slope/.52,0,1)*.7;
  if(slope<.045&&alt<.18)continue;
  if(rng()>hillW*.9+.08)continue;
  if(isOccupied(x,z,.75))continue;
  nrm.set(-gx,1,-gz).normalize();
  qSlope.setFromUnitVectors(up,nrm);
  qYaw.setFromAxisAngle(up,rng()*Math.PI*2);
  dummy.quaternion.copy(qSlope).multiply(qYaw);
  const slopeShort=clamp(1-slope*.24,.62,1.08);
  const w=(.5+rng()*.9)*(1+alt*.2);
  const hh=(.46+rng()*.72)*slopeShort*(1+alt*.3);
  dummy.position.set(x,y-.055,z);
  dummy.scale.set(w,hh,w);
  dummy.updateMatrix();
  mtnMesh.setMatrixAt(placed,dummy.matrix);
  // meadow-green in hollows -> olive & golden straw on high sun-baked ridges
  const dry=clamp(rng()*.35+alt*.48+slope*.14,0,1);
  const tone=rng();
  if(dry>.8)colObj.setRGB(.98,.86,.58);
  else colObj.setRGB(.53+.28*tone+dry*.16,.66+.2*tone+dry*.07,.35+.19*tone+dry*.09);
  mtnMesh.setColorAt(placed,colObj);
  placed++;
 }
 mtnMesh.count=placed;
 mtnMesh.instanceMatrix.needsUpdate=true;
 if(mtnMesh.instanceColor)mtnMesh.instanceColor.needsUpdate=true;
 islandRoot.add(mtnMesh);
}

// ===== Static batching: merge all static meshes by material to keep draw calls low =====
function bakeStatic(){
 staticRoot.updateMatrixWorld(true);
 const list=[];
 staticRoot.traverse(o=>{if(o.isMesh&&o.geometry&&o.material&&!Array.isArray(o.material))list.push(o);});
 const buckets=new Map();
 for(const m of list){
  const g=m.geometry.clone().applyMatrix4(m.matrixWorld);
  const key=[m.material.uuid,m.castShadow?1:0,m.receiveShadow?1:0,g.index?1:0].join('|');
  let b=buckets.get(key);
  if(!b){b={mat:m.material,cast:m.castShadow,receive:m.receiveShadow,geos:[]};buckets.set(key,b);}
  b.geos.push(g);
 }
 staticRoot.clear();
 let mergedCount=0,keptCount=0;
 for(const b of buckets.values()){
  let merged=null;
  if(b.geos.length===1)merged=b.geos[0];
  else{try{merged=mergeGeometries(b.geos,false);}catch(e){merged=null;}}
  if(merged){
   const mesh=new THREE.Mesh(merged,b.mat);mesh.castShadow=b.cast;mesh.receiveShadow=b.receive;staticRoot.add(mesh);mergedCount++;
  }else{
   for(const g of b.geos){const mesh=new THREE.Mesh(g,b.mat);mesh.castShadow=b.cast;mesh.receiveShadow=b.receive;staticRoot.add(mesh);keptCount++;}
  }
 }
 window.__bakeInfo={before:list.length,after:staticRoot.children.length,mergedCount,keptCount};
}
bakeStatic();

// ===== Vehicle: realistic sports coupe (smooth lofted body, flush greenhouse, detailed alloys & lighting) =====
const carPaintColors=[0x9e241c,0x17365f,0xc9ccd0,0x14171b,0x8f6f42,0x143c2f];
const carPaintMats=carPaintColors.map((color,i)=>{const m=new THREE.MeshPhysicalMaterial({color,metalness:.50,roughness:.36,clearcoat:.92,clearcoatRoughness:.045,envMapIntensity:1.06,reflectivity:.84,normalMap:DETAIL_N.paint,normalScale:new THREE.Vector2(.13,.13),clearcoatNormalMap:DETAIL_N.paint,clearcoatNormalScale:new THREE.Vector2(.08,.08)});m.name='car-paint-'+i;return m;});
let paintIdx=0,carPaint=carPaintMats[0];
// real tinted automotive glass: dark dielectric base (not metal), crisp clearcoat reflections,
// slight transparency so the cabin interior reads through the side/rear glass instead of a mirror blob
const carGlassMat=new THREE.MeshPhysicalMaterial({
 color:0x0b151c,metalness:0,roughness:.045,clearcoat:1,clearcoatRoughness:.018,
 ior:1.52,reflectivity:1,specularIntensity:1,envMapIntensity:1.5,
 transparent:true,opacity:.78,depthWrite:false,side:THREE.FrontSide
});
carGlassMat.name='car-glass';
const pillarMat=new THREE.MeshPhysicalMaterial({color:0x080a0c,metalness:.42,roughness:.1,clearcoat:1,clearcoatRoughness:.035,envMapIntensity:1.45});
pillarMat.name='pillar-gloss';
const interiorMat=new THREE.MeshStandardMaterial({color:0x14171a,roughness:.82,metalness:.08,envMapIntensity:.45,side:THREE.DoubleSide});interiorMat.name='car-interior';
const seatMat=new THREE.MeshStandardMaterial({color:0x24262a,normalMap:DETAIL_N.leather,normalScale:new THREE.Vector2(.4,.4),roughness:.68,metalness:.06,envMapIntensity:.55});seatMat.name='car-seat';
const seatAccentMat=new THREE.MeshStandardMaterial({color:0x7c1f18,roughness:.62,metalness:.08,envMapIntensity:.6});seatAccentMat.name='car-seat-accent';
const interiorTrimMat=new THREE.MeshStandardMaterial({color:0x3b4046,roughness:.36,metalness:.75,envMapIntensity:1.1});interiorTrimMat.name='car-interior-trim';
const carTrimMat=new THREE.MeshStandardMaterial({color:0x101316,roughness:.62,metalness:.25,envMapIntensity:.7});carTrimMat.name='car-trim';
const grilleMat=new THREE.MeshStandardMaterial({color:0x090b0d,roughness:.5,metalness:.55,envMapIntensity:.85});grilleMat.name='grille';
const carChromeMat=new THREE.MeshStandardMaterial({color:0xdadde0,roughness:.11,metalness:.97,envMapIntensity:1.75});carChromeMat.name='car-chrome';
const mirrorMat=new THREE.MeshStandardMaterial({color:0xb4bfca,roughness:.04,metalness:1,envMapIntensity:2.0});mirrorMat.name='mirror-glass';
const tireMat=new THREE.MeshStandardMaterial({color:0x0c0d0e,normalMap:DETAIL_N.rubber,normalScale:new THREE.Vector2(.55,.55),roughness:.92,metalness:.02});tireMat.name='tire';
const rimMat=new THREE.MeshStandardMaterial({color:0x737b83,roughness:.26,metalness:.96,envMapIntensity:1.5});rimMat.name='rim';
const rimDarkMat=new THREE.MeshStandardMaterial({color:0x15181b,roughness:.44,metalness:.78,envMapIntensity:1.0});rimDarkMat.name='rim-dark';
const brakeMat=new THREE.MeshStandardMaterial({color:0x6d7278,roughness:.34,metalness:.9,envMapIntensity:1.1,emissive:new THREE.Color(0xff4a10),emissiveIntensity:0});brakeMat.name='brake-disc';
const caliperMat=new THREE.MeshStandardMaterial({color:0xb52117,roughness:.38,metalness:.35,envMapIntensity:.8});caliperMat.name='caliper';
const archLinerMat=new THREE.MeshStandardMaterial({color:0x090b0d,roughness:.96,metalness:0,side:THREE.DoubleSide});archLinerMat.name='arch-liner';
const headMat=new THREE.MeshStandardMaterial({color:0xeef8ff,emissive:0xcfeaff,emissiveIntensity:2.35,roughness:.12,metalness:.15});headMat.name='headlight';
const drlMat=new THREE.MeshStandardMaterial({color:0xe9f8ff,emissive:0xb7e0ff,emissiveIntensity:2.65,roughness:.18,metalness:.1});drlMat.name='drl';
const tailMat=new THREE.MeshStandardMaterial({color:0xa51009,emissive:0xff160b,emissiveIntensity:1.35,roughness:.28,metalness:.1});tailMat.name='taillight';
const amberMat=new THREE.MeshStandardMaterial({color:0xff9a2e,emissive:0xff7a12,emissiveIntensity:.95,roughness:.3,metalness:.1});amberMat.name='indicator';
const reflectorMat=new THREE.MeshStandardMaterial({color:0x6e0d08,roughness:.35,metalness:.1});reflectorMat.name='reflector';
const plateTex=canvasTex(128,40,(g,w,h)=>{g.fillStyle='#e9e6dc';g.fillRect(0,0,w,h);g.strokeStyle='#2a3238';g.lineWidth=3;g.strokeRect(2,2,w-4,h-4);g.fillStyle='#1c252b';g.font='bold 24px Outfit, sans-serif';g.textAlign='center';g.textBaseline='middle';g.fillText('MDR · 24',w/2,h/2+1);});
plateTex.wrapS=plateTex.wrapT=THREE.ClampToEdgeWrapping;
const plateMat=new THREE.MeshStandardMaterial({map:plateTex,roughness:.5,metalness:.1});plateMat.name='plate';

const carRoot=new THREE.Group();scene.add(carRoot);
const tiltGroup=new THREE.Group();carRoot.add(tiltGroup);

// ---- geometry helpers ----
const carParts=new Map();
function addPart(geo,mat){if(!carParts.has(mat))carParts.set(mat,[]);carParts.get(mat).push(geo);return geo;}
function addBox(w,h,d,mat,x,y,z,rx=0,ry=0,rz=0){
 const g=new THREE.BoxGeometry(w,h,d);
 if(rz)g.rotateZ(rz);if(rx)g.rotateX(rx);if(ry)g.rotateY(ry);
 g.translate(x,y,z);addPart(g,mat);return g;
}
function addCyl(rt,rb,h,seg,mat,x,y,z,rx=0,ry=0,rz=0,open=false){
 const g=new THREE.CylinderGeometry(rt,rb,h,seg,1,open);
 if(rz)g.rotateZ(rz);if(rx)g.rotateX(rx);if(ry)g.rotateY(ry);
 g.translate(x,y,z);addPart(g,mat);return g;
}
// high-poly detail budget: desktop gets dense tessellation, phones a lighter (but still smooth) mesh
const CAR_HQ=isMobile?.55:1;
function addEllipsoid(r,sx,sy,sz,mat,x,y,z){
 const g=new THREE.SphereGeometry(r,Math.max(14,Math.round(36*CAR_HQ)),Math.max(10,Math.round(26*CAR_HQ)));g.scale(sx,sy,sz);g.translate(x,y,z);addPart(g,mat);return g;
}
const _va=new THREE.Vector3(),_vb=new THREE.Vector3(),_vd=new THREE.Vector3(),_vq=new THREE.Quaternion(),_vm=new THREE.Matrix4(),_vz=new THREE.Vector3(0,0,1);
function addBeam(a,b,w,t,mat){
 _va.set(a[0],a[1],a[2]);_vb.set(b[0],b[1],b[2]);
 _vd.subVectors(_vb,_va);const len=_vd.length();
 const g=new THREE.BoxGeometry(w,t,len);
 _vq.setFromUnitVectors(_vz,_vd.clone().normalize());
 _vm.compose(_va.clone().add(_vb).multiplyScalar(.5),_vq,new THREE.Vector3(1,1,1));
 g.applyMatrix4(_vm);addPart(g,mat);return g;
}
function cr(p0,p1,p2,p3,t){
 const t2=t*t,t3=t2*t;
 return .5*((2*p1)+(-p0+p2)*t+(2*p0-5*p1+4*p2-p3)*t2+(-p0+3*p1-3*p2+p3)*t3);
}
function crSample(keys,z,col){
 let i=0;while(i<keys.length-2&&z<keys[i+1][0])i++;
 const p1=keys[i],p2=keys[i+1],p0=keys[Math.max(0,i-1)],p3=keys[Math.min(keys.length-1,i+2)];
 const t=clamp((p1[0]-z)/(p1[0]-p2[0]),0,1);
 return cr(p0[col],p1[col],p2[col],p3[col],t);
}
function stationsFromKeys(keys,per){
 const zs=[];
 for(let i=0;i<keys.length-1;i++)for(let j=0;j<per;j++)zs.push(mix(keys[i][0],keys[i+1][0],j/per));
 zs.push(keys[keys.length-1][0]);
 return zs;
}
function loftShell(stations,ringFn,ringN,mat,cut=null){
 const pos=[],idx=[],uv=[];
 const ns=stations.length;
 for(let i=0;i<ns;i++){
  const z=stations[i];
  for(let k=0;k<ringN;k++){const p=ringFn(z,k,ringN);pos.push(p[0],p[1],z);uv.push(k/ringN,i/(ns-1));}
 }
 for(let i=0;i<ns-1;i++)for(let k=0;k<ringN;k++){
  const k2=(k+1)%ringN;
  const a=i*ringN+k,b=i*ringN+k2,c=(i+1)*ringN+k,d=(i+1)*ringN+k2;
  if(cut){
   const cx=(pos[a*3]+pos[b*3]+pos[c*3]+pos[d*3])*.25;
   const cy=(pos[a*3+1]+pos[b*3+1]+pos[c*3+1]+pos[d*3+1])*.25;
   const cz=(pos[a*3+2]+pos[b*3+2]+pos[c*3+2]+pos[d*3+2])*.25;
   if(cut(cx,cy,cz))continue;
  }
  idx.push(a,c,b,b,c,d);
 }
 for(const [si,flip] of [[0,false],[ns-1,true]]){
  let cx=0,cy=0;
  for(let k=0;k<ringN;k++){cx+=pos[(si*ringN+k)*3];cy+=pos[(si*ringN+k)*3+1];}
  cx/=ringN;cy/=ringN;
  const ci=pos.length/3;pos.push(cx,cy,stations[si]);uv.push(.5,.5);
  for(let k=0;k<ringN;k++){
   const k2=(k+1)%ringN,a=si*ringN+k,b=si*ringN+k2;
   if(flip)idx.push(ci,b,a);else idx.push(ci,a,b);
  }
 }
 const geo=new THREE.BufferGeometry();
 geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
 geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
 geo.setIndex(idx);geo.computeVertexNormals();
 addPart(geo,mat);return geo;
}

// ---- lower body shell: sculpted coupe proportions (long hood, set-back cabin, wide haunches) ----
const BODY_KEYS=[
 // z, half-width, y-bottom, y-top (centreline)
 [ 2.30, .56, .45,  .625],
 [ 2.26, .70, .395, .665],
 [ 2.14, .84, .32,  .715],
 [ 1.97, .915,.265, .755],
 [ 1.75, .948,.238, .795],
 [ 1.48, .960,.222, .830],
 [ 1.05, .954,.212, .858],
 [ 0.62, .946,.208, .877],
 [ 0.15, .946,.208, .890],
 [-0.32, .950,.211, .900],
 [-0.78, .956,.216, .907],
 [-1.18, .963,.225, .914],
 [-1.46, .966,.235, .914],
 [-1.76, .956,.252, .904],
 [-2.02, .936,.283, .890],
 [-2.20, .885,.323, .870],
 [-2.29, .77, .372, .832],
 [-2.33, .54, .435, .778]
];
{
 const bodyStations=stationsFromKeys(BODY_KEYS,isMobile?10:18);
 // real wheel-well openings cut out of the shell so steered/compressed wheels never slice through the fenders
 const WHEEL_AXLES=[1.42,-1.40];
 const CUT_R=.445,ARCH_CY=.36;
 // High-poly body: the superellipse section is resampled at equal arc length so the flat flanks,
 // fenders and hood get evenly dense quads (clean arch cut-outs, smooth reflections, no long stretched faces).
 const bodyRingN=isMobile?96:168;
 let _bodyZ=null,_bodyRing=null;
 const bodyRing=(z,k,ringN)=>{
  const w=crSample(BODY_KEYS,z,1),yb=crSample(BODY_KEYS,z,2),yt=crSample(BODY_KEYS,z,3);
  if(z!==_bodyZ){
   const yc=(yb+yt)/2,hh=(yt-yb)/2;
   const point=(th)=>{
    const c=Math.cos(th),s=Math.sin(th),top=s>=0,n=top?8.5:8.0;
    const xN=Math.sign(c)*Math.pow(Math.abs(c),2/n),yN=Math.sign(s)*Math.pow(Math.abs(s),2/n);
    // flat, crowned hood/deck with crisp shoulders and a gentle tumblehome — reads as stamped metal
    const crown=top?.030*(1-xN*xN)*yN:0;
    const tumble=top?1-.05*yN:1-.04*Math.pow(-yN,1.4);
    return [w*xN*tumble,yc+hh*yN+crown];
   };
   const M=Math.max(256,ringN*4),raw=[],cum=[0];
   for(let i=0;i<=M;i++)raw.push(point(i/M*Math.PI*2));
   for(let i=1;i<=M;i++)cum[i]=cum[i-1]+Math.hypot(raw[i][0]-raw[i-1][0],raw[i][1]-raw[i-1][1]);
   const total=cum[M]||1,pts=[];
   let j=0;
   for(let kk=0;kk<ringN;kk++){
    const target=total*kk/ringN;
    while(j<M-1&&cum[j+1]<target)j++;
    const seg=(cum[j+1]-cum[j])||1,t=clamp((target-cum[j])/seg,0,1);
    pts.push([raw[j][0]+(raw[j+1][0]-raw[j][0])*t,raw[j][1]+(raw[j+1][1]-raw[j][1])*t]);
   }
   _bodyZ=z;_bodyRing=pts;
  }
  return _bodyRing[k];
 };
 loftShell(bodyStations,bodyRing,bodyRingN,carPaint,(x,y,z)=>{
  for(const az of WHEEL_AXLES){
   const dz=z-az,dy=y-ARCH_CY;
   if(dz*dz+dy*dy<CUT_R*CUT_R)return true;
  }
  return false;
 });
}

// ---- greenhouse: flush dark-tinted canopy with painted roof and gloss-black pillars ----
const CABIN_KEYS=[
 // z, wBase, wTop, yBase, yTop
 [ 1.06, .70, .66, .842, .868],
 [ 0.82, .755,.625,.855, .955],
 [ 0.54, .78, .595,.865, 1.085],
 [ 0.24, .795,.575,.876, 1.215],
 [-0.06, .80, .565,.886, 1.305],
 [-0.34, .805,.565,.895, 1.335],
 [-0.62, .805,.58, .902, 1.31],
 [-0.90, .805,.605,.908, 1.245],
 [-1.18, .80, .64, .913, 1.13],
 [-1.42, .79, .675,.916, 1.02],
 [-1.62, .765,.705,.914, .935],
 [-1.72, .72, .70, .908, .885]
];
{
 const cabinStations=stationsFromKeys(CABIN_KEYS,isMobile?5:9);
 loftShell(cabinStations,(z,k,ringN)=>{
  const wB=crSample(CABIN_KEYS,z,1),wT=crSample(CABIN_KEYS,z,2),yB=crSample(CABIN_KEYS,z,3),yT=crSample(CABIN_KEYS,z,4);
  const th=k/ringN*Math.PI*2,c=Math.cos(th),s=Math.sin(th),n=2.95;
  const xN=Math.sign(c)*Math.pow(Math.abs(c),2/n),yN=Math.sign(s)*Math.pow(Math.abs(s),2/n);
  const yc=(yB+yT)/2,hh=(yT-yB)/2,y=yc+hh*yN;
  const f=clamp((y-yB)/(yT-yB),0,1),hw=mix(wB,wT,Math.pow(f,.82));
  return [hw*xN,y];
 },isMobile?44:72,carGlassMat);
 // painted roof panel hugging the canopy crown (extends over the cabin, leaving a fastback rear screen)
 const roofStations=[];{const rn=isMobile?24:56;for(let i=0;i<=rn;i++)roofStations.push(mix(.34,-1.16,i/rn));}
 loftShell(roofStations,(z,k,ringN)=>{
  const w=crSample(CABIN_KEYS,z,2)+.030,yT=crSample(CABIN_KEYS,z,4);
  const th=k/ringN*Math.PI*2,c=Math.cos(th),s=Math.sin(th),n=3.0;
  const xN=Math.sign(c)*Math.pow(Math.abs(c),2/n),yN=Math.sign(s)*Math.pow(Math.abs(s),2/n);
  return [w*xN,(yT-.026)+.034*yN];
 },isMobile?36:64,carPaint);
 // dark headliner just under the roof skin so the cabin reads solid when looking through the glass
 const linerStations=[];{const rn=isMobile?14:32;for(let i=0;i<=rn;i++)linerStations.push(mix(.26,-1.08,i/rn));}
 loftShell(linerStations,(z,k,ringN)=>{
  const w=Math.max(.1,crSample(CABIN_KEYS,z,2)-.055),yT=crSample(CABIN_KEYS,z,4);
  const th=k/ringN*Math.PI*2,c=Math.cos(th),s=Math.sin(th),n=3.0;
  const xN=Math.sign(c)*Math.pow(Math.abs(c),2/n),yN=Math.sign(s)*Math.pow(Math.abs(s),2/n);
  return [w*xN,(yT-.085)+.024*yN];
 },isMobile?24:48,interiorMat);

 // point on the canopy skin at station z (yN = normalised height) pushed slightly outward
 const canopyEdge=(z,yN,out=.012)=>{
  const wB=crSample(CABIN_KEYS,z,1),wT=crSample(CABIN_KEYS,z,2),yB=crSample(CABIN_KEYS,z,3),yT=crSample(CABIN_KEYS,z,4);
  const n=2.95,xN=Math.pow(Math.max(0,1-Math.pow(yN,n)),1/n);
  const yc=(yB+yT)/2,hh=(yT-yB)/2,y=yc+hh*yN;
  const f=clamp((y-yB)/(yT-yB),0,1),hw=mix(wB,wT,Math.pow(f,.82));
  return [hw*xN+out,y+out*.18,z];
 };
 // gloss-black A-pillars hugging the windshield edge (sampled on the glass surface so they sit flush)
 const aPts=[[1.015,.58],[.79,.58],[.53,.58],[.29,.60]].map(([z,yn])=>canopyEdge(z,yn,.010));
 for(const sx of [-1,1]){
  for(let i=0;i<aPts.length-1;i++){
   const a=aPts[i],b=aPts[i+1];
   addBeam([sx*a[0],a[1],a[2]],[sx*b[0],b[1],b[2]],.046-i*.004,.034,pillarMat);
  }
  // gloss-black C-pillars hugging the canopy edge and sweeping into the rear deck
  const cp=[[-.80,.86],[-1.08,.76],[-1.56,.52]].map(([z,yn])=>canopyEdge(z,yn,.005));
  addBeam([sx*cp[0][0],cp[0][1],cp[0][2]],[sx*cp[1][0],cp[1][1],cp[1][2]],.05,.034,pillarMat);
  addBeam([sx*cp[1][0],cp[1][1],cp[1][2]],[sx*cp[2][0],cp[2][1],cp[2][2]],.054,.038,pillarMat);
  // B-pillar separating the door glass from the quarter window (from beltline up to the roof rail)
  addBeam([sx*.742,.885,-.02],[sx*.60,1.16,-.06],.048,.034,pillarMat);
  addBeam([sx*.60,1.16,-.06],[sx*.455,1.268,-.10],.048,.034,pillarMat);
  // beltline chrome trim
  const belt=[[1.02,.857,.755],[.62,.868,.788],[.14,.881,.80],[-.36,.894,.806],[-.86,.908,.812],[-1.32,.916,.814],[-1.56,.916,.792]];
  for(let i=0;i<belt.length-1;i++){
   const a=belt[i],b=belt[i+1];
   addBeam([sx*(a[2]+.016),a[1],a[0]],[sx*(b[2]+.016),b[1],b[0]],.022,.018,carChromeMat);
  }
  // slim chrome window surround hugging the top edge of the side glass
  const rail=[[.24,.84],[0,.86],[-.34,.87],[-.68,.87],[-1.00,.88],[-1.30,.88]].map(([z,yn])=>canopyEdge(z,yn,.012));
  for(let i=0;i<rail.length-1;i++)addBeam([sx*rail[i][0],rail[i][1],rail[i][2]],[sx*rail[i+1][0],rail[i+1][1],rail[i+1][2]],.015,.012,carChromeMat);
 }
 // windshield wipers resting at the cowl
 addBeam([-.56,.874,1.045],[.02,.885,1.02],.016,.014,carTrimMat);
 addBeam([.78,.874,1.045],[.20,.885,1.02],.016,.014,carTrimMat);
 // ---- cabin interior: dashboard, binnacle, console, steering wheel, sport seats & rear shelf ----
 addBox(1.40,.095,.30,interiorMat,0,.905,.73,-.10,0,0);
 addBox(.40,.07,.16,interiorMat,-.36,.985,.63,-.16,0,0);
 addBox(.21,.105,.028,interiorMat,0,.958,.585,-.22,0,0);
 addBox(.17,.008,.024,interiorTrimMat,0,.925,.57,-.22,0,0);
 addBox(.18,.14,.72,interiorMat,0,.875,.08);
 addBox(.14,.03,.34,seatMat,0,.958,.02);
 addBox(.03,.012,.62,interiorTrimMat,0,.952,.08);
 // steering wheel (torus in the XY plane faces the driver), column and hub
 {
  const sw=new THREE.TorusGeometry(.142,.017,isMobile?8:12,isMobile?24:40);
  sw.rotateX(-.34);sw.translate(-.36,.99,.335);addPart(sw,interiorMat);
  addCyl(.055,.06,.03,isMobile?12:20,interiorMat,-.36,.985,.35,Math.PI/2*.94,0,0);
  addBeam([-.36,.975,.35],[-.36,.925,.58],.045,.045,interiorMat);
  for(const a of [0,Math.PI*.5,Math.PI,Math.PI*1.5]){
   const g=new THREE.BoxGeometry(.20,.024,.018);g.rotateZ(a);g.rotateX(-.34);g.translate(-.36,.99,.335);addPart(g,interiorTrimMat);
  }
 }
 // front bucket seats with accent inserts & headrests (kept below the headliner)
 for(const sx of [-1,1]){
  const x=sx*.365;
  addEllipsoid(1,.245,.075,.265,seatMat,x,.875,-.21);
  addEllipsoid(1,.235,.075,.22,seatMat,x,.88,.02);
  addBox(.44,.38,.12,seatMat,x,1.015,-.47,-.17,0,0);
  addBox(.13,.32,.015,seatAccentMat,x,1.015,-.408,-.17,0,0);
  addEllipsoid(1,.12,.062,.07,seatMat,x,1.205,-.51);
  addBox(.05,.16,.05,interiorTrimMat,x*.72,.96,.1);
 }
 // rear bench/parcel shelf and door cards
 addBox(1.30,.10,.46,seatMat,0,.935,-1.08);
 addBox(1.22,.17,.09,seatMat,0,.935,-1.31,-.28,0,0);
 for(const sx of [-1,1])addBox(.045,.29,1.05,interiorMat,sx*.68,.985,-.12,-.02,0,0);
 // rear-view mirror hanging from the windshield header
 addBeam([0,1.155,.29],[0,1.205,.225],.018,.018,interiorMat);
 addBox(.19,.058,.022,interiorTrimMat,0,1.115,.268,-.05,0,0);
 addBox(.168,.045,.012,mirrorMat,0,1.115,.255,-.05,0,0);
 // interior footwell floor so the dark glass never reveals the road underneath
 addBox(1.34,.04,1.62,interiorMat,0,.805,-.12);
}

// ---- wheel arches: sculpted painted lips, dark liners & inner wells ----
for(const sx of [-1,1])for(const az of [1.42,-1.40]){
 // painted arch lip closing the cut-out edge cleanly
 const flare=new THREE.TorusGeometry(.445,.028,isMobile?10:16,isMobile?40:72,Math.PI);
 flare.rotateY(Math.PI/2);
 flare.scale(1,1,1.03);
 flare.translate(sx*.935,.36,az);addPart(flare,carPaint);
 // dark well liner + inner backing wall so you never see through the body
 const liner=new THREE.CylinderGeometry(.432,.432,.37,isMobile?36:56,1,true);
 liner.rotateZ(Math.PI/2);
 liner.translate(sx*.785,.36,az);addPart(liner,archLinerMat);
 const back=new THREE.CylinderGeometry(.431,.431,.02,isMobile?36:56,1,false);
 back.rotateZ(Math.PI/2);
 back.translate(sx*.595,.36,az);addPart(back,archLinerMat);
}

// ---- front fascia: slim LED headlights, wide intakes, splitter ----
{
 // lower splitter & front lip
 addBox(1.56,.042,.30,carTrimMat,0,.205,2.07);
 addBox(.32,.03,.22,carTrimMat,.86,.225,1.98,0,.35,0);
 addBox(.32,.03,.22,carTrimMat,-.86,.225,1.98,0,-.35,0);
 // upper grille slit + surround + badge
 addBox(.82,.105,.055,grilleMat,0,.622,2.245);
 addBox(.86,.018,.06,carChromeMat,0,.678,2.246);
 addBox(.05,.045,.02,carChromeMat,0,.622,2.285);
 // lower intake with horizontal slats
 addBox(1.08,.175,.07,grilleMat,0,.462,2.205);
 for(const yy of [.412,.462,.512])addBox(1.0,.014,.075,carTrimMat,0,yy,2.213);
 for(const sx of [-1,1]){
  // side intakes in the bumper corners
  addBox(.30,.155,.07,grilleMat,sx*.665,.415,2.085,0,sx*.46,0);
  addBox(.24,.018,.07,carTrimMat,sx*.665,.472,2.105,0,sx*.46,0);
  // headlight housing set into the fender
  addBox(.36,.095,.20,carTrimMat,sx*.595,.702,2.125,0,sx*.34,.04);
  addBox(.235,.048,.11,headMat,sx*.635,.706,2.165,0,sx*.34,.04);
  addBox(.055,.062,.115,headMat,sx*.495,.704,2.208,0,sx*.34,.04);
  addBox(.26,.016,.035,drlMat,sx*.585,.664,2.196,0,sx*.34,.04);
  // amber side marker on the bumper corner
  addBox(.06,.028,.11,amberMat,sx*.80,.675,2.055,0,sx*.62,0);
  // slim hood vents
  addBox(.20,.014,.34,grilleMat,sx*.355,.862,1.30,.095,0,sx*-.04);
  for(const vz of [1.20,1.31,1.42])addBox(.18,.010,.028,carTrimMat,sx*.355,.869-(vz-1.30)*.095,1.30+(vz-1.30),.095,0,sx*-.04);
  // projector lens stack inside each headlight housing (visible up close)
  addCyl(.034,.038,.032,isMobile?16:26,carChromeMat,sx*.718,.708,2.178,Math.PI/2,0,sx*.28);
  addCyl(.026,.028,.034,isMobile?14:24,headMat,sx*.718,.708,2.196,Math.PI/2,0,sx*.28);
  addCyl(.030,.034,.030,isMobile?14:24,carChromeMat,sx*.760,.707,2.145,Math.PI/2,0,sx*.28);
  addCyl(.023,.025,.032,isMobile?12:20,headMat,sx*.760,.707,2.161,Math.PI/2,0,sx*.28);
  addBox(.012,.060,.085,carChromeMat,sx*.445,.702,2.206,0,sx*.34,.04);
  // horizontal DRL blades tucked under the main lens
  addBox(.19,.010,.028,drlMat,sx*.615,.650,2.196,0,sx*.34,.04);
  // twin canards on the bumper shoulder
  addBox(.17,.014,.07,carTrimMat,sx*.805,.385,2.055,0,sx*.42,.08);
  addBox(.13,.012,.055,carTrimMat,sx*.825,.325,2.03,0,sx*.42,.05);
  // front parking sensors & tow-hook cover
  addCyl(.013,.013,.02,isMobile?10:16,carChromeMat,sx*.36,.555,2.245,Math.PI/2,0,0);
  addCyl(.013,.013,.02,isMobile?10:16,carChromeMat,sx*.53,.555,2.19,Math.PI/2,0,0);
  // splitter support stay
  addBeam([sx*.42,.228,2.21],[sx*.44,.335,2.16],.014,.012,carTrimMat);
  // mirrors: stem, painted cap, mirror glass
  addBeam([sx*.805,.878,.72],[sx*.90,.952,.68],.045,.032,carTrimMat);
  addEllipsoid(1,.105,.055,.07,carPaint,sx*.955,.965,.665);
  addBox(.125,.072,.016,mirrorMat,sx*.958,.968,.596,0,sx*.14,0);
  addBox(.14,.028,.02,carTrimMat,sx*.955,.925,.61,0,sx*.14,0);
 }
 // hood shut line at the cowl
 addBox(1.30,.010,.014,carTrimMat,0,.885,1.02,.06,0,0);
}

// ---- side details: skirts, door seams, handles, fender vent, fuel flap ----
for(const sx of [-1,1]){
 // gloss-black sill blade under the doors
 addBox(.05,.08,1.94,carTrimMat,sx*.895,.245,-.01);
 addBox(.03,.024,1.78,carPaint,sx*.92,.286,-.01);
 // fender vent behind the front wheel
 addBox(.03,.135,.30,grilleMat,sx*.925,.585,.92,0,0,sx*-.10);
 addBox(.018,.02,.28,carChromeMat,sx*.944,.635,.92,0,0,sx*-.10);
 addBox(.018,.02,.28,carChromeMat,sx*.941,.545,.92,0,0,sx*-.10);
 // door shut lines following the body shoulder
 for(const dz of [.76,-.42]){
  addBeam([sx*.882,.265,dz],[sx*.937,.58,dz],.012,.015,carTrimMat);
  addBeam([sx*.937,.58,dz],[sx*.868,.855,dz],.012,.015,carTrimMat);
 }
 // flush door handle set into the door skin
 addBox(.024,.03,.16,carChromeMat,sx*.922,.792,-.23,0,0,sx*-.05);
 addBox(.022,.055,.19,carTrimMat,sx*.912,.792,-.23,0,0,sx*-.05);
}
// fuel filler flap on the rear right quarter
{
 const ring=new THREE.TorusGeometry(.082,.005,isMobile?6:10,isMobile?24:44);
 ring.rotateY(Math.PI/2);ring.translate(.951,.69,-1.16);addPart(ring,carTrimMat);
 addCyl(.082,.082,.004,isMobile?24:44,carPaint,.949,.69,-1.16,0,0,Math.PI/2);
}

// ---- rear fascia: wrap-around LED lamps, ducktail lip, diffuser & quad tips ----
{
 // dark rear valance / diffuser
 addBox(1.44,.18,.15,carTrimMat,0,.325,-2.225);
 for(const fx of [-.48,-.16,.16,.48])addBox(.032,.19,.27,carTrimMat,fx,.325,-2.205);
 // exhaust tips (outer chrome shell with dark recessed bore)
 for(const ex of [-.53,-.40,.40,.53]){
  addCyl(.040,.045,.115,isMobile?20:32,carChromeMat,ex,.355,-2.258,Math.PI/2,0,0,true);
  addCyl(.034,.034,.10,isMobile?18:28,carTrimMat,ex,.355,-2.245,Math.PI/2,0,0,false);
 }
 // taillight bar + main lamps + corner wraps
 addBox(1.28,.085,.045,carTrimMat,0,.792,-2.30);
 addBox(1.02,.024,.028,tailMat,0,.792,-2.325);
 for(const sx of [-1,1]){
  addBox(.34,.056,.032,tailMat,sx*.51,.792,-2.323,0,sx*.03,0);
  addBox(.16,.058,.06,tailMat,sx*.765,.790,-2.205,0,sx*-.52,0);
  addBox(.10,.115,.025,reflectorMat,sx*.74,.42,-2.235,0,sx*-.42,0);
 }
 // ducktail lip spoiler blended into the trunk edge
 addBox(1.24,.030,.13,carPaint,0,.908,-2.135,.14,0,0);
 addBox(1.18,.018,.10,carTrimMat,0,.892,-2.125,.14,0,0);
 // plate recess, plate & badge
 addBox(.54,.18,.04,carTrimMat,0,.565,-2.315);
 addBox(.44,.135,.025,plateMat,0,.565,-2.342,0,Math.PI,0);
 addBox(.075,.026,.02,carChromeMat,0,.712,-2.33);
 // trunk shut line + high-mount stop lamp
 addBox(1.28,.010,.014,carTrimMat,0,.906,-1.98,.05,0,0);
 addBox(.32,.02,.03,tailMat,0,1.246,-.855);
 // undertray (flat floor closing the underside)
 addBox(1.60,.09,3.92,carTrimMat,0,.178,-.02);
}

// commit merged car body parts (one mesh per material → very low draw calls)
for(const [mat,geos] of carParts){
 const merged=geos.length===1?geos[0]:mergeGeometries(geos,false);
 const mesh=new THREE.Mesh(merged,mat);
 mesh.castShadow=mat!==carGlassMat;mesh.receiveShadow=mat!==carGlassMat;
 if(mat===carGlassMat){mesh.renderOrder=4;mesh.frustumCulled=false;}
 if(mat===headMat||mat===drlMat||mat===tailMat||mat===plateMat||mat===amberMat||mat===mirrorMat)mesh.castShadow=false;
 tiltGroup.add(mesh);
}

// ---- wheels: low-profile tyres, ten-spoke alloys, brake discs & painted calipers ----
// Wheels live under carRoot (not the body tilt group): the sprung body rolls/pitches/dives over the
// planted tyres, while each corner follows its own patch of terrain for proper suspension travel.
const wheelRoot=new THREE.Group();carRoot.add(wheelRoot);
const WHEEL_R=.358;
// Lathe cross-section of the tyre: chamfered shoulder, curved sidewall and four circumferential tread
// grooves cut into the crown so close-up wheels show real tread channels instead of a smooth hoop.
const tireProfile=[
 [.252,-.132],[.286,-.131],[.314,-.122],[.336,-.103],[.350,-.076],
 [.358,-.066],[.358,-.056],[.352,-.052],[.352,-.048],[.358,-.044],
 [.358,-.034],[.352,-.030],[.352,-.026],[.358,-.022],
 [.358,.022],[.352,.026],[.352,.030],[.358,.034],
 [.358,.044],[.352,.048],[.352,.052],[.358,.056],[.358,.066],
 [.350,.076],[.336,.103],[.314,.122],[.286,.131],[.252,.132]
].map(([r,y])=>new THREE.Vector2(r,y));
const tireGeoBase=new THREE.LatheGeometry(tireProfile,isMobile?64:96);tireGeoBase.rotateZ(Math.PI/2);
const wheels=[];
for(const [sx,wz,front] of [[-1,1.42,true],[1,1.42,true],[-1,-1.40,false],[1,-1.40,false]]){
 const wx=sx*.84;
 const steer=new THREE.Group();steer.position.set(wx,WHEEL_R,wz);wheelRoot.add(steer);
 const spin=new THREE.Group();steer.add(spin);
 const buckets=new Map();
 const put=(g,m)=>{if(!buckets.has(m))buckets.set(m,[]);buckets.get(m).push(g);};
 put(tireGeoBase.clone(),tireMat);
 // staggered tread blocks on the crown give the tyres a visible block pattern up close
 {
  const n=isMobile?28:44;
  for(const [lx,ph] of [[-.066,0],[.066,Math.PI/n]]){
   for(let i=0;i<n;i++){
    const a=ph+i/n*Math.PI*2;
    const g=new THREE.BoxGeometry(.036,.017,.058);
    g.rotateX(a);g.translate(lx,Math.cos(a)*.3585,Math.sin(a)*.3585);
    put(g,tireMat);
   }
  }
 }
 const outer=sx*.130;
 // wheel barrel + dark inner backing
 {const g=new THREE.CylinderGeometry(.262,.262,.225,isMobile?44:64,1,true);g.rotateZ(Math.PI/2);put(g,rimDarkMat);}
 {const g=new THREE.CylinderGeometry(.257,.257,.03,isMobile?40:56,1,false);g.rotateZ(Math.PI/2);g.translate(outer-sx*.16,0,0);put(g,rimDarkMat);}
 // machined rim lip
 {const g=new THREE.TorusGeometry(.262,.013,isMobile?12:20,isMobile?52:96);g.rotateY(Math.PI/2);g.translate(outer-sx*.004,0,0);put(g,rimMat);}
 // ten split twin-spokes sitting flush with the rim face (20 slim blades)
 for(let i=0;i<10;i++){
  const a=i/10*Math.PI*2+Math.PI/2;
  for(const off of [-.015,.015]){
   const g=new THREE.BoxGeometry(.020,.226,.017);
   g.translate(0,.148,off);g.rotateX(a);g.translate(outer-sx*.026,0,0);
   put(g,rimMat);
  }
 }
 // hub, centre cap & lug nuts
 {const g=new THREE.CylinderGeometry(.07,.078,.06,isMobile?36:56);g.rotateZ(Math.PI/2);g.translate(outer-sx*.016,0,0);put(g,rimMat);}
 {const g=new THREE.CylinderGeometry(.034,.034,.016,isMobile?28:42);g.rotateZ(Math.PI/2);g.translate(outer-sx*.002,0,0);put(g,rimDarkMat);}
 for(let i=0;i<5;i++){
  const a=i/5*Math.PI*2,lx=outer-sx*.004,ly=Math.cos(a)*.052,lz=Math.sin(a)*.052;
  const g=new THREE.CylinderGeometry(.011,.011,.02,isMobile?12:16);g.rotateZ(Math.PI/2);g.translate(lx,ly,lz);put(g,carChromeMat);
 }
 // brake disc + painted caliper visible between the spokes
 {const g=new THREE.CylinderGeometry(.205,.205,.026,isMobile?48:72);g.rotateZ(Math.PI/2);g.translate(outer-sx*.072,0,0);put(g,brakeMat);}
 {const g=new THREE.BoxGeometry(.042,.15,.075);g.translate(0,.132,0);g.rotateX(2.25);g.translate(outer-sx*.072,0,0);put(g,caliperMat);}
 for(const [mat,geos] of buckets){
  const merged=geos.length===1?geos[0]:mergeGeometries(geos,false);
  const mesh=new THREE.Mesh(merged,mat);
  mesh.castShadow=mat!==caliperMat&&mat!==brakeMat;mesh.receiveShadow=true;
  spin.add(mesh);
 }
 wheels.push({steer,spin,front,localX:wx,localZ:wz,restY:WHEEL_R,travel:0});
}
const WHEEL_TRACK_HALF=.84,WHEEL_FRONT_Z=1.42,WHEEL_REAR_Z=-1.40;

// ---- soft contact shadow hugging the tyres (grounds the car even in flat overcast light) ----
const contactShadowTex=(()=>{
 const c=document.createElement('canvas');c.width=c.height=128;
 const g=c.getContext('2d');
 const grd=g.createRadialGradient(64,64,6,64,64,62);
 grd.addColorStop(0,'rgba(0,0,0,.88)');grd.addColorStop(.42,'rgba(0,0,0,.72)');
 grd.addColorStop(.72,'rgba(0,0,0,.32)');grd.addColorStop(1,'rgba(0,0,0,0)');
 g.fillStyle=grd;g.fillRect(0,0,128,128);
 const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t;
})();
const contactShadowMat=new THREE.MeshBasicMaterial({map:contactShadowTex,transparent:true,opacity:.82,depthWrite:false,toneMapped:false,polygonOffset:true,polygonOffsetFactor:-4});
const contactShadow=new THREE.Mesh(new THREE.PlaneGeometry(3.35,6.1),contactShadowMat);
contactShadow.rotation.x=-Math.PI/2;contactShadow.position.y=.045;contactShadow.renderOrder=1;
// tilt group lets the soft shadow lie flat on a hillside instead of clipping through the slope
const contactShadowTilt=new THREE.Group();contactShadowTilt.add(contactShadow);carRoot.add(contactShadowTilt);

// ===== Motorcycle: litre-class four-cylinder sport bike (sculpted fairing, alloy twin-spar frame, rider) =====
// Built with the same one-mesh-per-material batching as the coupe so the whole bike stays a handful of draw calls.
const bikeEngineMat=new THREE.MeshStandardMaterial({color:0x24282d,metalness:.84,roughness:.40,envMapIntensity:1.0});bikeEngineMat.name='bike-engine';
const bikeFrameMat=new THREE.MeshStandardMaterial({color:0xa9b1ba,metalness:.92,roughness:.28,envMapIntensity:1.25});bikeFrameMat.name='bike-frame';
const bikeCarbonMat=new THREE.MeshPhysicalMaterial({color:0x0d1014,metalness:.28,roughness:.24,clearcoat:.86,clearcoatRoughness:.12,envMapIntensity:1.15});bikeCarbonMat.name='bike-carbon';
const bikeGoldMat=new THREE.MeshStandardMaterial({color:0xc89b3e,metalness:.93,roughness:.26,envMapIntensity:1.38});bikeGoldMat.name='bike-gold';
const bikeTitaniumMat=new THREE.MeshStandardMaterial({color:0x8d9196,metalness:.95,roughness:.24,envMapIntensity:1.45});bikeTitaniumMat.name='bike-titanium';
const bikeHeatMat=new THREE.MeshStandardMaterial({color:0x5c4a47,metalness:.86,roughness:.40,envMapIntensity:1.0});bikeHeatMat.name='bike-header';
const bikeSeatMat=new THREE.MeshStandardMaterial({color:0x141619,normalMap:DETAIL_N.leather,normalScale:new THREE.Vector2(.42,.42),roughness:.72,metalness:.04,envMapIntensity:.48});bikeSeatMat.name='bike-seat';
const bikeScreenMat=new THREE.MeshPhysicalMaterial({color:0x0c161d,metalness:0,roughness:.05,clearcoat:1,clearcoatRoughness:.02,transparent:true,opacity:.46,depthWrite:false,envMapIntensity:1.55,side:THREE.DoubleSide});bikeScreenMat.name='bike-screen';
const bikeRiderMat=new THREE.MeshStandardMaterial({color:0x171b20,normalMap:DETAIL_N.leather,normalScale:new THREE.Vector2(.32,.32),roughness:.64,metalness:.06,envMapIntensity:.55});bikeRiderMat.name='bike-rider';
const bikeHelmetMat=new THREE.MeshPhysicalMaterial({color:0xd9dde0,metalness:.22,roughness:.20,clearcoat:1,clearcoatRoughness:.04,envMapIntensity:1.2});bikeHelmetMat.name='bike-helmet';
const bikeAccentMat=new THREE.MeshStandardMaterial({color:0xb52619,roughness:.46,metalness:.18,envMapIntensity:.7});bikeAccentMat.name='bike-accent';

const BIKE_WHEEL_R=.32,BIKE_FRONT_Z=.73,BIKE_REAR_Z=-.72;
const bikeRoot=new THREE.Group();bikeRoot.name='sportbike';bikeRoot.visible=false;carRoot.add(bikeRoot);
const bikeLean=new THREE.Group();bikeLean.name='bike-lean';bikeRoot.add(bikeLean);
const bikeWheels=[];
const bikePaintMeshes=[];
{
 const parts=new Map();
 const put=(g,m)=>{if(!parts.has(m))parts.set(m,[]);parts.get(m).push(g);return g;};
 const bx=(w,h,d,m,x,y,z,rx=0,ry=0,rz=0)=>{
  const g=new THREE.BoxGeometry(w,h,d);if(rz)g.rotateZ(rz);if(rx)g.rotateX(rx);if(ry)g.rotateY(ry);g.translate(x,y,z);put(g,m);return g;
 };
 const cl=(rt,rb,h,seg,m,x,y,z,rx=0,ry=0,rz=0,open=false)=>{
  const g=new THREE.CylinderGeometry(rt,rb,h,seg,1,open);if(rz)g.rotateZ(rz);if(rx)g.rotateX(rx);if(ry)g.rotateY(ry);g.translate(x,y,z);put(g,m);return g;
 };
 const el=(sx,sy,sz,m,x,y,z,rx=0,ry=0,rz=0)=>{
  const g=new THREE.SphereGeometry(1,Math.max(10,Math.round(22*CAR_HQ)),Math.max(8,Math.round(16*CAR_HQ)));
  g.scale(sx,sy,sz);if(rz)g.rotateZ(rz);if(rx)g.rotateX(rx);if(ry)g.rotateY(ry);g.translate(x,y,z);put(g,m);return g;
 };
 const _bv1=new THREE.Vector3(),_bv2=new THREE.Vector3(),_bd=new THREE.Vector3(),_bq=new THREE.Quaternion(),_bm=new THREE.Matrix4(),_bmz=new THREE.Vector3(0,0,1),_bmy=new THREE.Vector3(0,1,0);
 const beam=(a,b,w,t,m)=>{
  _bv1.set(a[0],a[1],a[2]);_bv2.set(b[0],b[1],b[2]);_bd.subVectors(_bv2,_bv1);const len=_bd.length();
  const g=new THREE.BoxGeometry(w,t,len);_bq.setFromUnitVectors(_bmz,_bd.clone().normalize());
  _bm.compose(_bv1.clone().add(_bv2).multiplyScalar(.5),_bq,new THREE.Vector3(1,1,1));g.applyMatrix4(_bm);put(g,m);return g;
 };
 const pipe=(a,b,r,m,seg=isMobile?8:12)=>{
  _bv1.set(a[0],a[1],a[2]);_bv2.set(b[0],b[1],b[2]);_bd.subVectors(_bv2,_bv1);const len=_bd.length();
  const g=new THREE.CylinderGeometry(r*.94,r,len,seg,1,false);_bq.setFromUnitVectors(_bmy,_bd.clone().normalize());
  _bm.compose(_bv1.clone().add(_bv2).multiplyScalar(.5),_bq,new THREE.Vector3(1,1,1));g.applyMatrix4(_bm);put(g,m);return g;
 };
 // ---- engine, gearbox & frame ----
 bx(.33,.27,.44,bikeEngineMat,0,.40,.03);
 el(.18,.16,.20,bikeEngineMat,0,.38,.00);
 cl(.115,.115,.055,isMobile?16:24,bikeEngineMat,.17,.38,-.08,0,0,Math.PI/2);
 cl(.095,.095,.05,isMobile?16:24,bikeEngineMat,-.17,.38,-.05,0,0,Math.PI/2);
 // forward-canted cylinder block with cooling fins
 bx(.39,.21,.30,bikeEngineMat,0,.57,.13,-.28,0,0);
 for(let i=0;i<4;i++){
  const fy=.49+i*.048,fz=.06+i*.016;
  bx(.43,.014,.26,bikeFrameMat,0,fy,fz,-.28,0,0);
 }
 bx(.30,.10,.16,bikeCarbonMat,0,.70,.06,-.28,0,0);
 // twin-spar alloy frame & subframe
 for(const sx of [-1,1]){
  beam([sx*.11,.83,.50],[sx*.135,.49,.05],.042,.075,bikeFrameMat);
  beam([sx*.135,.49,.05],[sx*.125,.42,-.14],.038,.06,bikeFrameMat);
  beam([sx*.125,.45,-.10],[sx*.10,.80,-.58],.028,.042,bikeFrameMat);
  beam([sx*.10,.80,-.58],[sx*.075,.91,-.86],.026,.035,bikeFrameMat);
 }
 beam([0,.85,.50],[-.11,.85,.50],.038,.05,bikeFrameMat);
 beam([0,.85,.50],[.11,.85,.50],.038,.05,bikeFrameMat);
 // swingarm, chain & rear hugger
 for(const sx of [-1,1]){
  beam([sx*.135,.44,-.04],[sx*.135,.32,-.72],.046,.085,bikeFrameMat);
 }
 beam([0,.36,-.38],[-.135,.36,-.38],.035,.06,bikeFrameMat);
 beam([0,.36,-.38],[.135,.36,-.38],.035,.06,bikeFrameMat);
 beam([-.12,.46,-.08],[-.115,.37,-.72],.018,.024,bikeCarbonMat);
 beam([-.12,.40,-.08],[-.115,.30,-.72],.018,.024,bikeCarbonMat);
 el(.14,.10,.22,bikeCarbonMat,0,.50,-.58,-.16,0,0);
 bx(.20,.02,.38,bikeCarbonMat,0,.46,-.63,-.20,0,0);
 // compact lithium battery / ECU box under seat
 bx(.22,.13,.16,bikeCarbonMat,0,.66,-.22);
 // ---- suspension: upside-down forks, triple clamps, clip-ons ----
 for(const sx of [-1,1]){
  pipe([sx*.105,.90,.46],[sx*.105,.55,.64],.027,bikeGoldMat,isMobile?10:14);
  pipe([sx*.105,.55,.64],[sx*.105,.32,.73],.024,bikeCarbonMat,isMobile?10:14);
  cl(.036,.036,.035,10,bikeCarbonMat,sx*.105,.90,.46,Math.PI/2-.42,0,0);
  // bar-end clip-on and rubber grip
  beam([sx*.095,.875,.455],[sx*.285,.845,.385],.026,.028,bikeCarbonMat);
  pipe([sx*.255,.850,.40],[sx*.295,.842,.385],.021,bikeSeatMat,10);
  cl(.024,.024,.012,10,bikeGoldMat,sx*.30,.842,.382,0,0,Math.PI/2);
 }
 bx(.28,.038,.075,bikeFrameMat,0,.885,.47,-.30,0,0);
 bx(.25,.032,.065,bikeFrameMat,0,.755,.545,-.30,0,0);
 // steering damper
 pipe([-.08,.895,.45],[.08,.895,.45],.018,bikeGoldMat,8);
 // ---- wheels: cast alloy rims, twin front discs, rear sprocket ----
 const buildBikeWheel=(front)=>{
  const spin=new THREE.Group();
  const tubeR=front?.060:.070,ringR=BIKE_WHEEL_R-tubeR,width=front?.125:.185;
  const wb=new Map();
  const wp=(g,m)=>{if(!wb.has(m))wb.set(m,[]);wb.get(m).push(g);return g;};
  const tire=new THREE.TorusGeometry(ringR,tubeR,isMobile?8:12,isMobile?32:56);
  tire.rotateY(Math.PI/2);tire.scale(width> .15?1.16:1,1,1);
  wp(tire,tireMat);
  // circumferential tread grooves cut with dark strips riding the crown
  for(const gx of [-width*.26,width*.26]){
   const groove=new THREE.TorusGeometry(BIKE_WHEEL_R-.004,.009,4,isMobile?26:44);
   groove.rotateY(Math.PI/2);groove.translate(gx,0,0);wp(groove,bikeCarbonMat);
  }
  // rim barrel, inner lip & hub
  {const g=new THREE.CylinderGeometry(.205,.205,width*.66,isMobile?24:40,1,true);g.rotateZ(Math.PI/2);wp(g,rimDarkMat);}
  for(const sx of [-1,1]){
   const lip=new THREE.TorusGeometry(.203,.012,6,isMobile?28:48);lip.rotateY(Math.PI/2);lip.translate(sx*width*.31,0,0);wp(lip,rimMat);
  }
  const sw=.24;
  {const g=new THREE.CylinderGeometry(.042,.046,sw,isMobile?14:22);g.rotateZ(Math.PI/2);wp(g,rimMat);}
  for(const sx of [-1,1]){
   const cap=new THREE.CylinderGeometry(.023,.023,.012,isMobile?12:18);cap.rotateZ(Math.PI/2);cap.translate(sx*(sw/2+.004),0,0);wp(cap,bikeGoldMat);
  }
  // forged split spokes
  const spokeN=front?6:7;
  for(let i=0;i<spokeN;i++){
   const a=i/spokeN*Math.PI*2+Math.PI/2;
   for(const off of [-.012,.012]){
    const g=new THREE.BoxGeometry(.016,.158,.014);
    g.translate(0,.115,off);g.rotateX(a);g.translate(0,0,0);wp(g,rimMat);
   }
  }
  // brake discs (twin floating front, single rear) & rear sprocket
  const discR=front?.138:.118;
  const discXs=front?[-width*.38,width*.38]:[width*.40];
  for(const dx of discXs){
   const g=new THREE.CylinderGeometry(discR,discR,.010,isMobile?28:46);g.rotateZ(Math.PI/2);g.translate(dx,0,0);wp(g,brakeMat);
   const carrier=new THREE.TorusGeometry(discR*.62,.009,5,isMobile?22:36);carrier.rotateY(Math.PI/2);carrier.translate(dx,0,0);wp(carrier,rimDarkMat);
  }
  if(!front){
   const sp=new THREE.CylinderGeometry(.112,.112,.008,isMobile?28:44);sp.rotateZ(Math.PI/2);sp.translate(-width*.42,0,0);wp(sp,rimDarkMat);
   const spc=new THREE.TorusGeometry(.112,.008,5,isMobile?24:40);spc.rotateY(Math.PI/2);spc.translate(-width*.42,0,0);wp(spc,rimMat);
  }
  for(const [mat,geos] of wb){
   const merged=geos.length===1?geos[0]:mergeGeometries(geos,false);
   const mesh=new THREE.Mesh(merged,mat);mesh.castShadow=mat!==brakeMat;mesh.receiveShadow=true;spin.add(mesh);
  }
  return spin;
 };
 const frontWheel=buildBikeWheel(true);
 const frontSteer=new THREE.Group();frontSteer.position.set(0,BIKE_WHEEL_R,BIKE_FRONT_Z);frontSteer.add(frontWheel);bikeLean.add(frontSteer);
 const rearWheel=buildBikeWheel(false);rearWheel.position.set(0,BIKE_WHEEL_R,BIKE_REAR_Z);bikeLean.add(rearWheel);
 bikeWheels.push({spin:frontWheel,front:true,steer:frontSteer},{spin:rearWheel,front:false});
 // front & rear brake calipers mounted inboard on the fork/swingarm
 for(const sx of [-1,1])bx(.045,.095,.075,bikeGoldMat,sx*.095,.43,.605,.52,0,0);
 bx(.05,.085,.07,bikeGoldMat,.10,.38,-.625,.45,0,0);
 // ---- front fender, nose fairing, ram-air duct, twin LED headlights & winglets ----
 el(.125,.035,.30,carPaint,0,.685,.73,-.10,0,0);
 el(.145,.022,.24,bikeCarbonMat,0,.655,.72,-.08,0,0);
 el(.205,.205,.30,carPaint,0,.755,.61,-.08,0,0);
 el(.165,.155,.20,bikeCarbonMat,0,.665,.73,-.12,0,0);
 bx(.28,.105,.06,grilleMat,0,.692,.875);
 bx(.13,.035,.03,bikeCarbonMat,0,.752,.893);
 for(const sx of [-1,1]){
  // angular LED headlights set into the nose
  bx(.115,.062,.045,carTrimMat,sx*.078,.785,.865,0,sx*.16,.08);
  bx(.088,.036,.028,headMat,sx*.080,.788,.888,0,sx*.16,.08);
  bx(.10,.012,.023,drlMat,sx*.086,.754,.884,0,sx*.16,.04);
  bx(.035,.022,.095,amberMat,sx*.196,.760,.67,0,sx*.35,0);
  // aerodynamic winglets
  bx(.15,.014,.12,carPaint,sx*.205,.665,.675,0,sx*.28,sx*.10);
  bx(.11,.012,.09,bikeCarbonMat,sx*.235,.635,.685,0,sx*.28,sx*.14);
  // mirrors: carbon stalk, painted cap & mirror glass
  beam([sx*.16,.855,.52],[sx*.29,.925,.50],.022,.024,bikeCarbonMat);
  el(.075,.040,.030,carPaint,sx*.305,.940,.495,0,sx*.10,0);
  bx(.105,.050,.010,mirrorMat,sx*.306,.944,.468,0,sx*.10,0);
 }
 // smoked windscreen over the nose
 bx(.285,.205,.014,bikeScreenMat,0,.935,.545,-.66,0,0);
 bx(.245,.095,.012,bikeScreenMat,0,1.015,.468,-.96,0,0);
 // ---- fuel tank, airbox cover, seat & tail ----
 el(.205,.150,.36,carPaint,0,.805,.215,-.05,0,0);
 el(.170,.075,.23,carPaint,0,.905,.19,-.02,0,0);
 el(.145,.095,.22,bikeCarbonMat,0,.785,.40,-.15,0,0);
 for(const sx of [-1,1]){
  el(.095,.045,.23,carPaint,sx*.155,.805,.17,0,0,sx*.10);
  el(.065,.070,.18,bikeCarbonMat,sx*.198,.705,.20,.05,0,sx*.10);
 }
 cl(.038,.044,.022,isMobile?16:24,carChromeMat,0,.958,.24);
 bx(.18,.03,.10,bikeCarbonMat,0,.94,.06);
 // rider seat & raised pillion cowl
 el(.155,.047,.25,bikeSeatMat,0,.808,-.34,-.05,0,0);
 el(.135,.070,.22,carPaint,0,.858,-.65,-.12,0,0);
 el(.10,.036,.16,bikeSeatMat,0,.840,-.63,-.10,0,0);
 el(.085,.075,.16,carPaint,0,.925,-.81,-.18,0,0);
 bx(.14,.022,.03,tailMat,0,.905,-.945,.0,0,0);
 bx(.085,.030,.018,bikeCarbonMat,0,.855,-.955);
 bx(.05,.010,.045,amberMat,-.10,.865,-.90,0,-.25,0);
 bx(.05,.010,.045,amberMat,.10,.865,-.90,0,.25,0);
 // rear hugger & plate bracket
 el(.11,.028,.17,bikeCarbonMat,0,.575,-.76,-.22,0,0);
 beam([0,.78,-.91],[0,.56,-1.01],.035,.05,bikeCarbonMat);
 bx(.19,.13,.012,plateMat,0,.525,-1.015,0,Math.PI,0);
 bx(.20,.035,.025,tailMat,0,.65,-1.005);
 // ---- four-into-one titanium exhaust: headers, collector canister & upswept muffler ----
 for(const [hx,hz] of [[-.12,.26],[-.055,.29],[.055,.29],[.12,.26]]){
  pipe([hx,.47,hz],[hx*.72,.32,.24],.021,bikeHeatMat,8);
  pipe([hx*.72,.32,.24],[hx*.34,.235,.05],.022,bikeHeatMat,8);
 }
 pipe([-.08,.24,.06],[.06,.24,.06],.040,bikeHeatMat,10);
 pipe([.06,.24,.06],[.17,.33,-.22],.036,bikeTitaniumMat,10);
 pipe([.17,.33,-.22],[.235,.53,-.58],.036,bikeTitaniumMat,10);
 // muffler can with carbon end cap & heat shield
 pipe([.235,.53,-.58],[.285,.67,-.91],.062,bikeTitaniumMat,isMobile?12:16);
 pipe([.285,.67,-.91],[.292,.688,-.957],.064,bikeCarbonMat,isMobile?12:16);
 pipe([.255,.575,-.64],[.275,.635,-.79],.048,bikeCarbonMat,isMobile?10:14);
 // ---- rider: leather-clad sport rider in a tucked crouch ----
 // hips, torso and back hump leaning over the tank
 el(.19,.13,.16,bikeRiderMat,0,.865,-.27,-.10,0,0);
 beam([0,.89,-.22],[0,1.15,.06],.30,.19,bikeRiderMat);
 el(.20,.14,.15,bikeRiderMat,0,1.08,-.055,.42,0,0);
 el(.12,.075,.14,bikeRiderMat,0,1.20,-.025,.35,0,0);
 bx(.09,.036,.20,bikeAccentMat,0,1.13,-.10,.28,0,0);
 // helmet & dark visor
 el(.135,.145,.158,bikeHelmetMat,0,1.335,.135,.10,0,0);
 bx(.205,.085,.085,bikeCarbonMat,0,1.325,.245,.08,0,0);
 bx(.12,.026,.02,bikeAccentMat,0,1.405,.21,.35,0,0);
 el(.055,.060,.095,bikeCarbonMat,0,1.26,.09,.35,0,0);
 // arms reaching the clip-ons
 for(const sx of [-1,1]){
  beam([sx*.205,1.185,.015],[sx*.285,1.075,.235],.085,.085,bikeRiderMat);
  beam([sx*.285,1.075,.235],[sx*.268,.865,.405],.068,.068,bikeRiderMat);
  el(.050,.045,.065,bikeCarbonMat,sx*.268,.86,.415,0,0,0);
 }
 // knees gripping the tank, boots on the pegs
 for(const sx of [-1,1]){
  beam([sx*.125,.855,-.27],[sx*.205,.655,.015],.11,.115,bikeRiderMat);
  beam([sx*.205,.655,.015],[sx*.195,.405,-.11],.085,.090,bikeRiderMat);
  bx(.095,.085,.22,bikeCarbonMat,sx*.195,.365,-.135,.06,0,0);
  bx(.07,.035,.12,bikeSeatMat,sx*.225,.365,-.12);
 }
 // footpegs & heel guards
 for(const sx of [-1,1]){
  beam([sx*.13,.37,-.08],[sx*.27,.365,-.12],.024,.022,bikeFrameMat);
  bx(.014,.075,.13,bikeFrameMat,sx*.265,.39,-.12);
 }
 // merge one mesh per material
 for(const [mat,geos] of parts){
  const merged=geos.length===1?geos[0]:mergeGeometries(geos,false);
  const mesh=new THREE.Mesh(merged,mat);
  mesh.castShadow=mat!==bikeScreenMat&&mat!==headMat&&mat!==drlMat&&mat!==tailMat&&mat!==plateMat&&mat!==amberMat&&mat!==mirrorMat;
  mesh.receiveShadow=mat!==bikeScreenMat;
  if(mat===bikeScreenMat)mesh.renderOrder=4;
  bikeLean.add(mesh);
  if(carPaintMats.includes(mat))bikePaintMeshes.push(mesh);
 }
}


// ===== Local reflection probe: real-time city & sky reflections on the car paint, glass and chrome =====
// A tiny 6-face cube camera re-captures the street around the car every few tenths of a second (cheaper on phones).
// Its cube render target is PMREM-filtered by three.js and assigned only to vehicle materials, so building façades,
// trees, road signage and the sky visibly slide across the clearcoat as you drive — while world lighting stays on the HDRI.
const carReflection=(()=>{
 const size=isMobile?48:128;
 const cubeHDR=renderer.capabilities.isWebGL2&&(renderer.extensions.has('EXT_color_buffer_half_float')||renderer.extensions.has('EXT_color_buffer_float'));
 const cubeRT=new THREE.WebGLCubeRenderTarget(size,{
  type:cubeHDR?THREE.HalfFloatType:THREE.UnsignedByteType,generateMipmaps:false,minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter
 });
 cubeRT.texture.name='car-local-reflection';
 const cubeCam=new THREE.CubeCamera(.35,900,cubeRT);
 scene.add(cubeCam);
 const mats=[
  ...carPaintMats.map(m=>[m,.86]),[carGlassMat,.88],[pillarMat,1.0],[carChromeMat,1.12],[rimMat,1.08],
  [rimDarkMat,.92],[brakeMat,.85],[carTrimMat,.82],[grilleMat,.8],[mirrorMat,1.05],
  [bikeEngineMat,.94],[bikeFrameMat,1.16],[bikeCarbonMat,1.08],[bikeGoldMat,1.28],[bikeTitaniumMat,1.26],
  [bikeHeatMat,.94],[bikeSeatMat,.68],[bikeScreenMat,1.25],[bikeRiderMat,.62],[bikeHelmetMat,1.16],[bikeAccentMat,.8]
 ];
 for(const [m,k] of mats){m.userData.envBase=m.envMapIntensity;m.envMap=cubeRT.texture;m.envMapIntensity=m.userData.envBase*k;m.needsUpdate=true;}
 const interval=isMobile?.85:.26;
 let lastT=-99,force=true,captures=0;
 const lastPos=new THREE.Vector3(1e9,0,1e9);
 function update(time){
  if(!force&&time-lastT<interval)return false;
  const dx=car.x-lastPos.x,dz=car.z-lastPos.z;
  if(!force&&dx*dx+dz*dz<1.0&&time-lastT<1.35)return false;
  lastT=time;force=false;captures++;lastPos.set(car.x,car.y,car.z);
  cubeCam.position.set(car.x,car.y+1.02,car.z);
  const prevVis=carRoot.visible;carRoot.visible=false;
  const prevShadow=renderer.shadowMap.autoUpdate;renderer.shadowMap.autoUpdate=false;
  const prevTarget=renderer.getRenderTarget(),prevFace=renderer.getActiveCubeFace(),prevMip=renderer.getActiveMipmapLevel();
  cubeCam.update(renderer,scene);
  renderer.shadowMap.autoUpdate=prevShadow;
  renderer.setRenderTarget(prevTarget,prevFace,prevMip);
  carRoot.visible=prevVis;
  // three's WebGLCubeUVMaps sees this flag and refreshes the PMREM mip chain for the new cube capture
  cubeRT.texture.needsPMREMUpdate=true;
  return true;
 }
 function markDirty(){force=true;}
 return {update,markDirty,cubeRT,cubeCam,interval,get captures(){return captures;},get lastTime(){return lastT;}};
})();

// ===== VFX: layered particles — soft smoke/dust + hard chips, rock, grass clippings, sand grains, sparks & spray =====
// One draw call. aShape selects the sprite silhouette; aRot spins angular chips & blades; floor/bounce integrate
// lightweight ground collisions so gravel, rock fragments, grass and sand bounce and settle on the surface they came from.
const MAXP=isMobile?360:780;
const pPos=new Float32Array(MAXP*3),pColArr=new Float32Array(MAXP*3),pSize=new Float32Array(MAXP),pAlphaArr=new Float32Array(MAXP);
const pRotArr=new Float32Array(MAXP),pShapeArr=new Float32Array(MAXP);
const pState=new Array(MAXP).fill(null);
const pGeo=new THREE.BufferGeometry();
pGeo.setAttribute('position',new THREE.BufferAttribute(pPos,3));
pGeo.setAttribute('aColor',new THREE.BufferAttribute(pColArr,3));
pGeo.setAttribute('aSize',new THREE.BufferAttribute(pSize,1));
pGeo.setAttribute('aAlpha',new THREE.BufferAttribute(pAlphaArr,1));
pGeo.setAttribute('aRot',new THREE.BufferAttribute(pRotArr,1));
pGeo.setAttribute('aShape',new THREE.BufferAttribute(pShapeArr,1));
const pMat=new THREE.ShaderMaterial({
 transparent:true,depthWrite:false,
 uniforms:{uPixelRatio:{value:renderer.getPixelRatio()}},
 vertexShader:`attribute float aSize;attribute float aAlpha;attribute float aRot;attribute float aShape;attribute vec3 aColor;
  varying float vA;varying vec3 vC;varying float vRot;varying float vShape;uniform float uPixelRatio;
  void main(){
   vA=aAlpha;vC=aColor;vRot=aRot;vShape=aShape;
   vec4 mv=modelViewMatrix*vec4(position,1.0);
   float sz=aSize*uPixelRatio*(230.0/max(1.0,-mv.z));
   gl_PointSize=clamp(sz,1.0,190.0*uPixelRatio);
   gl_Position=projectionMatrix*mv;
  }`,
 fragmentShader:`varying float vA;varying vec3 vC;varying float vRot;varying float vShape;
  void main(){
   vec2 p=gl_PointCoord-0.5;
   float cs=cos(vRot),sn=sin(vRot);
   p=vec2(p.x*cs-p.y*sn,p.x*sn+p.y*cs);
   float a=0.0;vec3 col=vC;
   if(vShape<0.5){
    // wispy smoke / dust puff: procedural turbulence breaks up the circular sprite so it reads as billowing vapour
    float d=length(p);
    float n1=sin(p.x*9.0+p.y*6.0+vRot*4.0)*0.5+0.5;
    float n2=sin(p.x*17.0-p.y*13.0-vRot*6.0)*0.5+0.5;
    float wisp=(n1*n2-0.25)*0.3;
    a=smoothstep(0.5,0.07,d+wisp);
    a*=0.68+0.32*n2;
    col*=0.84+0.2*(1.0-d*2.0)+0.1*(n1-0.5);
   }else if(vShape<1.5){
    // angular rock fragment / soil clod with a lit facet
    vec2 q=abs(p);
    float edge=max(max(q.x*1.12,q.y*1.35),q.x*.55+q.y*.72+0.06);
    a=1.0-smoothstep(0.36,0.44,edge);
    float shade=clamp(0.74+(-p.x*0.85-p.y*0.65)*1.45,0.42,1.28);
    col*=shade;
   }else if(vShape<2.5){
    // curved grass blade / leaf clipping
    vec2 q=vec2(p.x+p.y*p.y*0.85,p.y);
    float d=length(vec2(q.x*4.2,q.y*1.3));
    a=1.0-smoothstep(0.26,0.42,d);
    col*=0.72+0.46*smoothstep(-0.5,0.45,p.y)-0.22*abs(q.x)*3.0;
   }else if(vShape<3.5){
    // sand grain / water bead / mineral glint
    vec2 q=abs(p);
    float d=q.x+q.y;
    a=1.0-smoothstep(0.25,0.43,d);
    col*=1.08;
   }else{
    // elongated spark / ember streak
    vec2 q=vec2(p.x*4.6,p.y*1.25);
    float d=length(q);
    a=1.0-smoothstep(0.3,0.5,d);
    col=mix(col,vec3(1.0,0.96,0.78),0.42);
   }
   a*=vA;
   if(a<0.012)discard;
   gl_FragColor=vec4(col,a);
  }`
});
const pPoints=new THREE.Points(pGeo,pMat);pPoints.frustumCulled=false;pPoints.renderOrder=5;scene.add(pPoints);
let pCursor=0;
function spawnParticle(x,y,z,vx,vy,vz,size,life,r,g,b,gravity=-1.2,drag=1.2,grow=1.6,alpha=.55,opts){
 const i=pCursor;pCursor=(pCursor+1)%MAXP;
 const o=opts||{};
 const rot=o.rot!==undefined?o.rot:rand()*Math.PI*2;
 pState[i]={x,y,z,vx,vy,vz,size,life,maxLife:life,r,g,b,gravity,drag,grow,alpha,
  shape:o.shape||0,rot,spin:o.spin||0,bounce:o.bounce||0,floor:o.floor!==undefined?o.floor:-1e9,
  fadeIn:o.fadeIn||14};
}
function updateParticles(dt){
 for(let i=0;i<MAXP;i++){
  const p=pState[i];
  if(!p){pAlphaArr[i]=0;pSize[i]=0;continue;}
  p.life-=dt;
  if(p.life<=0){pState[i]=null;pAlphaArr[i]=0;pSize[i]=0;continue;}
  const dr=Math.exp(-p.drag*dt);
  p.vx*=dr;p.vz*=dr;p.vy=p.vy*dr+p.gravity*dt;
  p.x+=p.vx*dt;p.z+=p.vz*dt;
  const prevY=p.y;
  p.y+=p.vy*dt;
  // lightweight ground collision for chips, clippings, grains & water beads
  if(p.floor>-1e8){
   const rest=p.floor+p.size*.22;
   if(p.y<rest&&p.vy<0){
    p.y=rest;
    if(p.bounce>.04&&p.life>.12&&Math.abs(p.vy)>.45){
     p.vy=-p.vy*p.bounce;p.vx*=.62;p.vz*=.62;p.spin*=.5;
    }else{
     p.vy=0;p.gravity=0;p.vx*=.35;p.vz*=.35;p.spin=0;
     if(p.life>.4)p.life=.4;
    }
   }
  }
  if(p.spin)p.rot+=p.spin*dt;
  p.size+=p.grow*dt;
  const t=clamp(p.life/p.maxLife,0,1);
  const age=1-t;
  pPos[i*3]=p.x;pPos[i*3+1]=p.y;pPos[i*3+2]=p.z;
  pColArr[i*3]=p.r;pColArr[i*3+1]=p.g;pColArr[i*3+2]=p.b;
  pRotArr[i]=p.rot;pShapeArr[i]=p.shape;
  pSize[i]=p.size;
  pAlphaArr[i]=p.alpha*Math.min(1,t*2.5)*Math.min(1,age*p.fadeIn);
 }
 pGeo.attributes.position.needsUpdate=true;pGeo.attributes.aColor.needsUpdate=true;pGeo.attributes.aSize.needsUpdate=true;
 pGeo.attributes.aAlpha.needsUpdate=true;pGeo.attributes.aRot.needsUpdate=true;pGeo.attributes.aShape.needsUpdate=true;
}
// Tyre skid marks (ring buffer of quads in one geometry)
const SKID_MAX=720;
const skidPos=new Float32Array(SKID_MAX*4*3);
const skidIdx=[];
for(let i=0;i<SKID_MAX;i++){const o=i*4;skidIdx.push(o,o+2,o+1,o+1,o+2,o+3);}
for(let i=0;i<SKID_MAX;i++){skidPos[i*12+1]=-100;skidPos[i*12+4]=-100;skidPos[i*12+7]=-100;skidPos[i*12+10]=-100;}
const skidGeo=new THREE.BufferGeometry();
skidGeo.setAttribute('position',new THREE.BufferAttribute(skidPos,3));skidGeo.setIndex(skidIdx);
// Opaque dark rubber: overlapping track quads stay a single even mark instead of stacking alpha into
// a dark checkerboard on drift curves. Polygon offset keeps the ribbon seated on road paint, too.
const skidMat=new THREE.MeshBasicMaterial({color:0x121316,polygonOffset:true,polygonOffsetFactor:-4,polygonOffsetUnits:-2});
const skidMesh=new THREE.Mesh(skidGeo,skidMat);skidMesh.frustumCulled=false;skidMesh.renderOrder=1;scene.add(skidMesh);
let skidCursor=0;
const skidPrev=[null,null,null,null];
function addSkidSeg(ax,az,bx,bz,y,halfW){
 // Each mark spans the previous contact point to the current one so consecutive segments meet edge to
 // edge and form one clean ribbon through a drift (no overlapping end caps or scalloped edges).
 const dx=bx-ax,dz=bz-az,l=Math.hypot(dx,dz)||1;
 const px=-dz/l*halfW,pz=dx/l*halfW;
 const o=skidCursor*12;skidCursor=(skidCursor+1)%SKID_MAX;
 // each corner samples the ground so rubber marks hug crests, cambers and kerbs instead of floating
 const putV=(k,cx,cz)=>{skidPos[o+k*3]=cx;skidPos[o+k*3+1]=surfaceInfo(cx,cz,y).y+.042;skidPos[o+k*3+2]=cz;};
 putV(0,ax+px,az+pz);putV(1,ax-px,az-pz);
 putV(2,bx+px,bz+pz);putV(3,bx-px,bz-pz);
 skidGeo.attributes.position.needsUpdate=true;
}
function addSkidContact(idx,wx,wz,dirX,dirZ,segLen,y,halfW){
 const p=skidPrev[idx],minD=.025,maxJump=segLen*4+1.8;
 if(p){
  const d=Math.hypot(wx-p.x,wz-p.z);
  if(d<minD)return;
  if(d>maxJump)addSkidSeg(wx-dirX*segLen,wz-dirZ*segLen,wx,wz,y,halfW);
  else addSkidSeg(p.x,p.z,wx,wz,y,halfW);
 }else{
  addSkidSeg(wx-dirX*segLen,wz-dirZ*segLen,wx,wz,y,halfW);
 }
 skidPrev[idx]={x:wx,z:wz};
}
// Soft-soil wheel ruts: darker tracks pressed into grass, wet mud & sand (ring buffer, same quad layout)
const TRACK_MAX=360;
const trackPos=new Float32Array(TRACK_MAX*4*3);
const trackIdx=[];
for(let i=0;i<TRACK_MAX;i++){const o=i*4;trackIdx.push(o,o+2,o+1,o+1,o+2,o+3);}
for(let i=0;i<TRACK_MAX;i++){trackPos[i*12+1]=-100;trackPos[i*12+4]=-100;trackPos[i*12+7]=-100;trackPos[i*12+10]=-100;}
const trackGeo=new THREE.BufferGeometry();
trackGeo.setAttribute('position',new THREE.BufferAttribute(trackPos,3));trackGeo.setIndex(trackIdx);
const trackMat=new THREE.MeshBasicMaterial({color:0x2c2016,transparent:true,opacity:.48,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2});
const trackMesh=new THREE.Mesh(trackGeo,trackMat);trackMesh.frustumCulled=false;trackMesh.renderOrder=1;scene.add(trackMesh);
let trackCursor=0,trackDist=0;
function addTrackQuad(x,y,z,dirX,dirZ,len,halfW){
 const px=-dirZ,pz=dirX,o=trackCursor*12;trackCursor=(trackCursor+1)%TRACK_MAX;
 const ax=x-dirX*len/2,az=z-dirZ*len/2,bx=x+dirX*len/2,bz=z+dirZ*len/2;
 const putV=(k,cx,cz)=>{trackPos[o+k*3]=cx;trackPos[o+k*3+1]=surfaceInfo(cx,cz,y).y+.036;trackPos[o+k*3+2]=cz;};
 putV(0,ax+px*halfW,az+pz*halfW);putV(1,ax-px*halfW,az-pz*halfW);
 putV(2,bx+px*halfW,bz+pz*halfW);putV(3,bx-px*halfW,bz-pz*halfW);
 trackGeo.attributes.position.needsUpdate=true;
}

// ===== Game state, controls, HUD, minimap, audio & main loop =====
let START=ROAD_SAMPLES[9];
const startSurf=islandSurfaceInfo(START.x,START.z);
const car={
 x:START.x,z:START.z,y:startSurf.y,yaw:Math.atan2(START.tx,START.tz),
 vx:0,vz:0,yawRate:0,speedF:0,speedR:0,slip:0,slipF:0,slipR:0,slipAngle:0,
 steer:0,steerAngle:0,wheelSpin:0,wheelSpinR:0,rearWheelSpeed:0,
 pitch:0,roll:0,pitchDyn:0,rollDyn:0,pitchVel:0,rollVel:0,bounce:0,bounceVel:0,yVel:0,prevAvgH:undefined,terrainVy:0,
 terrainRumble:0,wheelImpact:0,
 shake:0,onRoad:true,offRoad:false,onDirt:false,onGrass:false,onSand:false,
 throttle:0,brake:0,handbrake:0,rpm:900,gear:1,shiftTimer:0,
 aLong:0,aLat:0,wheelSlip:0,driftAmount:0,brakeHard:0,hitTimer:0,longSlip:0,
 tireTemp:.34,surfMu:1.07,surfaceTempGrip:1,brakeTemp:0,vibAmp:0,
 surfaceGrip:1,surfaceType:'asphalt',surfaceLabel:'أسفلت',surfaceTrack:0,surfaceDust:'',
 slopeF:0,slopeR:0,slopeGrip:1,revTimer:0,
 absActive:false,tcsActive:false,absPhase:0,sinkage:0,speedKmh:0,
 // airborne / stunt physics, bike lean & wheelie state
 airborne:false,airTime:0,airPitch:0,airRoll:0,airPitchVel:0,airRollVel:0,airVy:0,airLaunchSpd:0,
 jumpCooldown:0,rampVy:0,rawTerrainVyPrev:undefined,rampArmed:false,hitLaunch:false,
 lean:0,leanVel:0,wheelie:0,wheelieVel:0,wheelieWobble:0,steerVisual:0,bikeSlide:0,landImpact:0
};
const input={gas:false,brake:false,left:false,right:false,drift:false};
const keys=new Set();
let paused=false,elapsed=0,stepImpact=0,pendingSpray=0,smokeAcc=0,dustAcc=0,skidDist=0,lastCrashToast=-99,lastDriftToast=-99,jumpQueued=false;
const zone={dt:false,bridge:false,la:null};

const speedEl=document.querySelector('#speed');
const speedBarEl=document.querySelector('#speedBar');
const driveStateEl=document.querySelector('#driveState');
const gearEl=document.querySelector('.gear');
const toastEl=document.querySelector('#toast');
const pauseScreenEl=document.querySelector('#pauseScreen');
const pauseBtnEl=document.querySelector('#pauseBtn');
const resumeBtnEl=document.querySelector('#resumeBtn');
const soundBtnEl=document.querySelector('#soundBtn');
const colorBtnEl=document.querySelector('#colorBtn');
const vehBtnEl=document.querySelector('#vehBtn'),vehBtnLabelEl=document.querySelector('#vehBtnLabel');
const vehicleNameEl=document.querySelector('#vehicleName'),vehicleSubEl=document.querySelector('#vehicleSub');
const touchDriftLabelEl=document.querySelector('#touchDrift small');
const swatchEl=document.querySelector('.vehicle-swatch');
const fullBtnEl=document.querySelector('#fullBtn');
const surfaceHudEl=document.querySelector('#surfaceHud');
const surfaceNameEl=document.querySelector('#surfaceName');
const surfaceGripEl=document.querySelector('#surfaceGripLabel');
let lastSurfaceShown='',lastGripShown=-1;
let toastTimer=0;
function showToast(text,ms=2400){
 if(!toastEl)return;
 toastEl.textContent=text;toastEl.classList.add('show');
 clearTimeout(toastTimer);toastTimer=setTimeout(()=>toastEl.classList.remove('show'),ms);
}

// Camera modes: low, close Forza-style chase, wide cinematic and hood
const cam={mode:0,pos:new THREE.Vector3(),look:new THREE.Vector3(),init:false,yaw:0,roll:0,lat:0,accel:0,zoom:1,zoomCur:1,orbitYaw:0,orbitYawT:0,orbitPitch:0,orbitPitchT:0,dragging:false,lastDragT:-99};
const CAM_MODES=[
 {type:'chase',name:'كاميرا المطاردة',dist:5.55,height:2.12,look:1.02,ahead:4.05,fov:57,fovSpeed:18.5,side:0,roll:.075,zoom:.24},
 {type:'chase',name:'كاميرا واسعة',dist:11.4,height:4.85,look:.72,ahead:3.1,fov:52,fovSpeed:13,side:0,roll:.038,zoom:.14},
 {type:'hood',name:'كاميرا الكبوت',dist:.34,height:1.2,look:1.02,ahead:24,fov:68,fovSpeed:10.5,side:0,roll:.075,zoom:0}
];
const _angDiff=(a,b)=>{let d=a-b;while(d>Math.PI)d-=Math.PI*2;while(d<-Math.PI)d+=Math.PI*2;return d;};
function snapCamera(){cam.init=false;cam.roll=0;cam.lat=0;cam.accel=0;}
function resetCameraView(announce=true){
 cam.zoom=1;cam.orbitYawT=0;cam.orbitPitchT=0;snapCamera();
 if(announce)showToast('تمت إعادة ضبط الكاميرا',1300);
}
function cycleCamera(){
 cam.mode=(cam.mode+1)%CAM_MODES.length;cam.orbitYawT=0;cam.orbitPitchT=0;snapCamera();
 showToast(CAM_MODES[cam.mode].name,1600);
}
function updateCamera(dt){
 const cdt=clamp(dt,0,.05);
 const fx=Math.sin(car.yaw),fz=Math.cos(car.yaw);
 const baseCfg=CAM_MODES[cam.mode];
 // the bike sits lower and closer; a slightly higher eye keeps the rider and road in frame
 const cfg=vehicleMode==='bike'?{...baseCfg,dist:baseCfg.dist*.90,height:baseCfg.height*.90,look:baseCfg.look+.10,ahead:baseCfg.ahead*.97}:baseCfg;
 const spd=Math.hypot(car.vx,car.vz),sf=clamp(spd/55,0,1);
 // user camera controls: smooth zoom + orbit, easing back behind the car once you drive off
 cam.zoomCur+=(cam.zoom-cam.zoomCur)*(1-Math.exp(-cdt*11));
 const ok=1-Math.exp(-cdt*10);
 cam.orbitYaw+=(cam.orbitYawT-cam.orbitYaw)*ok;
 cam.orbitPitch+=(cam.orbitPitchT-cam.orbitPitch)*ok;
 if(!paused&&!cam.dragging&&spd>4&&performance.now()-cam.lastDragT>1800){
  const rec=Math.exp(-cdt*1.6);
  cam.orbitYawT*=rec;cam.orbitPitchT*=rec;
 }
 // Travel heading lets the camera frame a drift naturally instead of snapping around the nose.
 const travelYaw=spd>2.5?Math.atan2(car.vx,car.vz):car.yaw;
 const diff=_angDiff(travelYaw,car.yaw);
 const latG=clamp((car.aLat||0)/9.81,-1.35,1.35);
 let fovTarget,rollTarget;
 if(cfg.type==='hood'){
  // bonnet view: low on the bonnet, slight steering lean and velocity-based look-ahead
  const lean=clamp(car.steerAngle||0,-.55,.55)*.055;
  const hoodYaw=car.yaw+lean;
  cam.pos.set(car.x+fx*.34,car.y+car.bounce+cfg.height-Math.abs(car.pitchDyn||0)*.18,car.z+fz*.34);
  const lookYaw=car.yaw+clamp(diff,-.52,.52)*.44+cam.orbitYaw*.85;
  cam.look.set(car.x+Math.sin(lookYaw)*cfg.ahead,car.y+car.bounce*.35+cfg.look+cam.orbitPitch*1.4,car.z+Math.cos(lookYaw)*cfg.ahead);
  cam.yaw=hoodYaw;
  fovTarget=cfg.fov-(cam.zoomCur-1)*16+sf*cfg.fovSpeed+Math.pow(sf,3)*5.0+(car.throttle&&spd>10?1.6:0);
  if(!cam.init)camera.fov=cfg.fov;
  camera.fov+=(fovTarget-camera.fov)*(1-Math.exp(-cdt*4.6));
  rollTarget=clamp(latG*.03+(car.roll||0)*.55+(car.rollDyn||0)*.55-(vehicleMode==='bike'?(car.lean||0)*.028:0),-.095,.095);
  cam.roll+=(rollTarget-cam.roll)*(1-Math.exp(-cdt*6.2));
  cam.init=true;
 }else{
  // Forza-style chase: damped heading, low pivot, drift swing, speed pull-back & FOV expansion
  const driftPull=clamp(Math.abs(car.slipAngle||0)*.95,0,.4);
  const targetYaw=car.yaw+clamp(diff,-.55,.55)*clamp(.24+driftPull,.24,.64)+cam.orbitYaw;
  if(!cam.init||cdt<=0)cam.yaw=targetYaw;
  else cam.yaw+=_angDiff(targetYaw,cam.yaw)*(1-Math.exp(-cdt*(cam.dragging?15:6.4+sf*.8)));
  const cy=Math.sin(cam.yaw),cz=Math.cos(cam.yaw),crx=Math.cos(cam.yaw),crz=-Math.sin(cam.yaw);
  // portrait phones get a little extra breathing room so the car never fills the narrow frame
  const aspectBoost=clamp((1.12-camera.aspect)*.5,0,.26);
  const zoom=(1+sf*cfg.zoom)*(1+aspectBoost);
  // slide gently to the outside of a corner / opposite the drift so the car stays framed
  const latTarget=clamp((car.steer||0)*sf*.72-(car.slipAngle||0)*.85,-.62,.62);
  cam.lat+=(latTarget-cam.lat)*(1-Math.exp(-cdt*4.8));
  // weight transfer through the camera: fall back slightly under hard acceleration, ease in on the brakes
  cam.accel+=(clamp((car.aLong||0)*.02,-.16,.24)-cam.accel)*(1-Math.exp(-cdt*3.6));
  // airborne pitch/roll is conveyed subtly through framing instead of spinning the camera itself
  const airLift=car.airborne?clamp(car.y-Math.max(groundHeight(car.x,car.z),seaLevel),0,8):0;
  // spherical rig: presets keep their exact framing, orbit pitch raises/lowers the eye, zoom dollies in/out
  const baseDist=cfg.dist+cam.accel,baseHeight=(cfg.height+sf*sf*.60)*(1+aspectBoost*.45)+airLift*.08;
  const baseElev=Math.atan2(baseHeight,Math.max(baseDist,1));
  const elev=clamp(baseElev+cam.orbitPitch,.06,1.22);
  const radius=Math.hypot(baseDist,baseHeight)*zoom*cam.zoomCur;
  const chaseDist=Math.cos(elev)*radius;
  const dx=car.x-cy*chaseDist+crx*(cfg.side+cam.lat),dz=car.z-cz*chaseDist+crz*(cfg.side+cam.lat);
  let dy=car.y+Math.sin(elev)*radius;
  // never let the chase camera sink through the road, terrain or a bridge deck
  let floorY=Math.max(groundHeight(dx,dz),seaLevel)+.62;
  if(!cam.init||cdt>0){
   const cs=surfaceInfo(dx,dz,car.y+1.3);
   if(cs&&Math.abs(cs.y-car.y)<6.5)floorY=Math.max(floorY,cs.y+.62);
  }
  if(dy<floorY)dy=floorY;
  const k=cam.init?1-Math.exp(-cdt*7.8):1;
  const ky=cam.init?1-Math.exp(-cdt*4.6):1;
  cam.pos.x+=(dx-cam.pos.x)*k;cam.pos.z+=(dz-cam.pos.z)*k;cam.pos.y+=(dy-cam.pos.y)*ky;
  // look ahead of the nose, with a touch of slip angle, and keep the horizon slightly low (Forza framing)
  const lookYaw=car.yaw+clamp(diff,-.5,.5)*.3+cam.orbitYaw;
  const lfx=Math.sin(lookYaw),lfz=Math.cos(lookYaw);
  const ahead=cfg.ahead+sf*2.5+(car.throttle&&spd>10?.5:0);
  const lx=car.x+lfx*ahead,ly=car.y+cfg.look+sf*.18,lz=car.z+lfz*ahead;
  const kl=cam.init?1-Math.exp(-cdt*10.5):1;
  cam.look.x+=(lx-cam.look.x)*kl;cam.look.y+=(ly-cam.look.y)*kl;cam.look.z+=(lz-cam.look.z)*kl;
  fovTarget=cfg.fov+sf*cfg.fovSpeed*(.36+.64*sf)+Math.pow(sf,3)*6.2+(car.throttle&&spd>10?1.6:0);
  if(!cam.init)camera.fov=cfg.fov;
  camera.fov+=(fovTarget-camera.fov)*(1-Math.exp(-cdt*3.8));
  rollTarget=clamp((-latG*.036+(car.rollDyn||0)*.42+(car.slipAngle||0)*.045-(vehicleMode==='bike'?(car.lean||0)*.018:0))*(cfg.roll/.075),-.105,.105);
  cam.roll+=(rollTarget-cam.roll)*(1-Math.exp(-cdt*5.4));
  if(cdt>0)cam.init=true;
 }
 const t=performance.now()*.001;
 const sh=car.shake;let ox=0,oy=0,oz=0;
 if(sh>.003){
  ox=(Math.sin(t*57.3)+Math.sin(t*131.7)*.5)*sh*.64;
  oy=(Math.sin(t*73.1+1.3)+Math.sin(t*97.3)*.4)*sh*.58;
  oz=Math.cos(t*61.9)*sh*.46;
  if(dt>0)car.shake=sh*Math.exp(-4.3*dt);
 }else car.shake=0;
 // strong high-speed wind tremor and aero buffeting (not tied to chassis shake)
 const wind=sf*sf*.052*(cfg.type==='hood'?.55:1);
 ox+=Math.sin(t*113.7)*wind;oy+=Math.sin(t*91.3+.7)*wind*.72;
 const buf=sf*sf*sf;
 oy+=Math.sin(t*23.4+1.7)*buf*.032;ox+=Math.sin(t*19.1)*buf*.022;
 // engine / drivetrain vibration transmitted through the chassis to the camera, rpm & load dependent
 const rpmC=clamp((car.rpm||900)/7400,0,1),thrC=car.throttle||0;
 const engCam=(.009+.027*rpmC)*(.55+.45*thrC)*(cfg.type==='hood'?1.3:1);
 ox+=Math.sin(t*(128.3+rpmC*70))*engCam*.65;
 oy+=Math.sin(t*(149.7+rpmC*55)+1.1)*engCam*.95;
 // speed-dependent tyre / road buzz
 const roadCam=sf*sf*.0055;
 oy+=Math.sin(t*167.3)*roadCam;ox+=Math.sin(t*141.9+2.2)*roadCam*.62;
 camera.position.set(cam.pos.x+ox,cam.pos.y+oy,cam.pos.z+oz);
 camera.up.set(0,1,0);
 camera.lookAt(cam.look.x+ox*.42,cam.look.y+oy*.45,cam.look.z+oz*.42);
 if(Math.abs(cam.roll)>.0002)camera.rotateZ(cam.roll);
 camera.updateProjectionMatrix();
}
// initialise camera behind the car
carRoot.position.set(car.x,car.y,car.z);carRoot.rotation.y=car.yaw;
updateCamera(.016);updateCamera(.016);

// ===== Procedural audio: engine, tyres, impacts & living island ambience (WebAudio, created on first input) =====
let audioCtx=null,oscA=null,oscB=null,oscC=null,oscD=null,engFilter=null,engGain=null,soundOn=true;
let audio=null;
function makeNoiseBuffer(ctx,seconds){
 const len=Math.floor(ctx.sampleRate*seconds),buf=ctx.createBuffer(2,len,ctx.sampleRate);
 for(let ch=0;ch<2;ch++){
  const d=buf.getChannelData(ch);let b0=0,b1=0,b2=0;
  for(let i=0;i<len;i++){
   const w=Math.random()*2-1;
   b0=.99765*b0+w*.099046;b1=.963*b1+w*.2965164;b2=.57*b2+w*1.0526913;
   d[i]=clamp((b0+b1+b2+w*.1848)*.2,-1,1);
  }
 }
 return buf;
}
function unlockAudio(){
 if(audioCtx){if(audioCtx.state==='suspended'){try{audioCtx.resume();}catch(e){}}return;}
 try{
  const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
  audioCtx=new AC();
  buildAudio(audioCtx);
  if(audioCtx.state==='suspended'){try{audioCtx.resume();}catch(e){}}
 }catch(e){audioCtx=null;audio=null;}
}
function buildAudio(ctx){
 const noiseBuf=makeNoiseBuffer(ctx,4);
 const A=audio={noiseBuf,nextBird:.8,nextGull:1.8};
 const master=ctx.createGain();master.gain.value=1.18;
 const comp=ctx.createDynamicsCompressor();
 comp.threshold.value=-18;comp.knee.value=18;comp.ratio.value=5.5;comp.attack.value=.004;comp.release.value=.2;
 master.connect(comp);comp.connect(ctx.destination);
 A.master=master;
 const sfx=ctx.createGain();sfx.gain.value=1;sfx.connect(master);A.sfx=sfx;
 const amb=ctx.createGain();amb.gain.value=1;amb.connect(master);A.amb=amb;
 const addLfo=(param,rate,depth)=>{
  const o=ctx.createOscillator();o.type='sine';o.frequency.value=rate;o.start();
  const g=ctx.createGain();g.gain.value=depth;o.connect(g);g.connect(param);
 };
 // noise chain: source -> filters -> inner (LFO modulated) -> level (per-frame proximity/control) -> bus
 const noiseChain=(dest,filters,lfos=[])=>{
  const src=ctx.createBufferSource();src.buffer=noiseBuf;src.loop=true;
  let node=src;const fl=[];
  for(const [type,freq,q] of filters){const f=ctx.createBiquadFilter();f.type=type;f.frequency.value=freq;if(q!=null)f.Q.value=q;node.connect(f);node=f;fl.push(f);}
  const inner=ctx.createGain();inner.gain.value=1;node.connect(inner);
  for(const [rate,depth] of lfos)addLfo(inner.gain,rate,depth);
  const level=ctx.createGain();level.gain.value=0;inner.connect(level);level.connect(dest);
  src.start(0,Math.random()*3.5);
  return {src,filters:fl,inner,level};
 };
 // --- nature & city ambience beds ---
 A.wind=noiseChain(amb,[['bandpass',430,.45],['highpass',120]],[[.083,.42],[.031,.22]]);
 A.surf=noiseChain(amb,[['lowpass',540,.5],['highpass',60]],[[.105,.58],[.043,.28]]);
 A.surfHiss=noiseChain(amb,[['bandpass',1700,.4]],[[.105,.62]]);
 A.river=noiseChain(amb,[['bandpass',1500,.85],['highpass',520]],[[.57,.22]]);
 A.city=noiseChain(amb,[['lowpass',150,.5]],[[.071,.16]]);
 A.leaves=noiseChain(amb,[['bandpass',3300,.35],['highpass',1300]],[[.19,.48]]);
 // --- vehicle: tyres, gravel, skid & speed wind ---
 A.tyre=noiseChain(amb,[['bandpass',400,.75]]);
 A.gravel=noiseChain(amb,[['bandpass',950,.55],['highpass',300]]);
 A.skid=noiseChain(amb,[['bandpass',1200,6],['highpass',600]]);
 A.rush=noiseChain(amb,[['highpass',650,.4],['lowpass',2800,.4]]);
 A.rumble=noiseChain(amb,[['lowpass',150,.7],['highpass',32]],[[.17,.42],[.29,.2]]);
 // --- engine: high-revving flat-plane sports V8 ---
 // Twin-bank saw stack + sub-octave triangle + square bark + upper harmonic saw + sub sine are summed
 // into an asymmetric soft clipper, then shaped by a low body peak, a mid rasp peak, a 2 kHz presence
 // peak and a rev-dependent low-pass. Exhaust turbulence, intake induction and a high-rpm scream layer
 // give the car the hard-edged, motorsport character of a modern GT race engine.
 const shaper=ctx.createWaveShaper();
 {
  const curve=new Float32Array(1024);
  for(let i=0;i<1024;i++){
   const x=i/511.5-1;
   const y=Math.tanh(x*2.35+.12*x*x+.42*x*x*x);
   curve[i]=clamp(y/Math.tanh(2.95),-1,1);
  }
  shaper.curve=curve;shaper.oversample='4x';
 }
 oscA=ctx.createOscillator();oscA.type='sawtooth';
 oscB=ctx.createOscillator();oscB.type='sawtooth';
 oscC=ctx.createOscillator();oscC.type='triangle';
 oscD=ctx.createOscillator();oscD.type='square';
 const oscE=ctx.createOscillator();oscE.type='sawtooth';
 const oscF=ctx.createOscillator();oscF.type='sine';
 const gA=ctx.createGain();gA.gain.value=.38;
 const gB=ctx.createGain();gB.gain.value=.24;
 const gC=ctx.createGain();gC.gain.value=.27;
 const gD=ctx.createGain();gD.gain.value=.048;
 const gE=ctx.createGain();gE.gain.value=.085;
 const gF=ctx.createGain();gF.gain.value=.17;
 oscA.connect(gA);oscB.connect(gB);oscC.connect(gC);oscD.connect(gD);oscE.connect(gE);oscF.connect(gF);
 gA.connect(shaper);gB.connect(shaper);gC.connect(shaper);gD.connect(shaper);gE.connect(shaper);gF.connect(shaper);
 // slight cam-lope vibrato on the firing oscillators
 const vib=ctx.createOscillator();vib.type='sine';vib.frequency.value=4.3;
 const vibAmt=ctx.createGain();vibAmt.gain.value=3.2;
 vib.connect(vibAmt);vibAmt.connect(oscA.detune);vibAmt.connect(oscB.detune);vibAmt.connect(oscD.detune);vibAmt.connect(oscE.detune);vib.start();
 // resonant exhaust shaping: deep body -> mid rasp -> metallic presence -> rev-dependent low-pass
 const engBody=ctx.createBiquadFilter();engBody.type='peaking';engBody.frequency.value=105;engBody.Q.value=.95;engBody.gain.value=6.0;
 const engRasp=ctx.createBiquadFilter();engRasp.type='peaking';engRasp.frequency.value=780;engRasp.Q.value=1.12;engRasp.gain.value=4.0;
 const engPresence=ctx.createBiquadFilter();engPresence.type='peaking';engPresence.frequency.value=2100;engPresence.Q.value=1.0;engPresence.gain.value=3.0;
 engFilter=ctx.createBiquadFilter();engFilter.type='lowpass';engFilter.frequency.value=520;engFilter.Q.value=1.15;
 const engHP=ctx.createBiquadFilter();engHP.type='highpass';engHP.frequency.value=26;engHP.Q.value=.6;
 engGain=ctx.createGain();engGain.gain.value=0;
 shaper.connect(engBody);engBody.connect(engRasp);engRasp.connect(engPresence);engPresence.connect(engFilter);engFilter.connect(engHP);engHP.connect(engGain);engGain.connect(sfx);
 // exhaust turbulence: noise band amplitude-modulated at half firing order (lumpy V8 burble)
 const exSrc=ctx.createBufferSource();exSrc.buffer=noiseBuf;exSrc.loop=true;
 const exF=ctx.createBiquadFilter();exF.type='bandpass';exF.frequency.value=120;exF.Q.value=.62;
 const exAM=ctx.createGain();exAM.gain.value=.44;
 const exAMOsc=ctx.createOscillator();exAMOsc.type='triangle';exAMOsc.frequency.value=30;
 const exAMDepth=ctx.createGain();exAMDepth.gain.value=.38;
 exAMOsc.connect(exAMDepth);exAMDepth.connect(exAM.gain);
 const exG=ctx.createGain();exG.gain.value=.55;
 exSrc.connect(exF);exF.connect(exAM);exAM.connect(exG);exG.connect(engGain);
 exSrc.start(0,1.3);exAMOsc.start();
 // intake induction roar
 const inSrc=ctx.createBufferSource();inSrc.buffer=noiseBuf;inSrc.loop=true;
 const inF=ctx.createBiquadFilter();inF.type='bandpass';inF.frequency.value=520;inF.Q.value=.85;
 const inG=ctx.createGain();inG.gain.value=0;
 inSrc.connect(inF);inF.connect(inG);inG.connect(engGain);inSrc.start(0,2.1);
 // upper exhaust/induction scream layer: hard-edged motorsport bark on throttle
 const hiSrc=ctx.createBufferSource();hiSrc.buffer=noiseBuf;hiSrc.loop=true;
 const hiF=ctx.createBiquadFilter();hiF.type='bandpass';hiF.frequency.value=1800;hiF.Q.value=.7;
 const hiAM=ctx.createGain();hiAM.gain.value=.58;
 const hiAMOsc=ctx.createOscillator();hiAMOsc.type='sawtooth';hiAMOsc.frequency.value=90;
 const hiAMDepth=ctx.createGain();hiAMDepth.gain.value=.34;
 hiAMOsc.connect(hiAMDepth);hiAMDepth.connect(hiAM.gain);hiAMOsc.start();
 const hiG=ctx.createGain();hiG.gain.value=0;
 hiSrc.connect(hiF);hiF.connect(hiAM);hiAM.connect(hiG);hiG.connect(engGain);hiSrc.start(0,2.9);
 // turbo spool whistle (band-passed sine) and gearbox whine (triangle) — both follow rpm/speed/load
 const turbo=ctx.createOscillator();turbo.type='sine';turbo.frequency.value=1500;
 const turboF=ctx.createBiquadFilter();turboF.type='bandpass';turboF.frequency.value=2500;turboF.Q.value=5.5;
 const turboG=ctx.createGain();turboG.gain.value=0;
 turbo.connect(turboF);turboF.connect(turboG);turboG.connect(sfx);turbo.start();
 const whine=ctx.createOscillator();whine.type='triangle';whine.frequency.value=120;
 const whineF=ctx.createBiquadFilter();whineF.type='bandpass';whineF.frequency.value=1300;whineF.Q.value=1.6;
 const whineG=ctx.createGain();whineG.gain.value=0;
 whine.connect(whineF);whineF.connect(whineG);whineG.connect(sfx);whine.start();
 A.eng={body:engBody,rasp:engRasp,presence:engPresence,exF,exAM,exAMOsc,exG,inF,inG,hiF,hiAMOsc,hiG,gA,gB,gC,gD,gE,gF,turbo,turboF,turboG,whine,whineF,whineG,load:0,vib,vibAmt,oscE,oscF,lastThr:0,lastBov:-99,nextCrackle:0,nextLimiter:0,startAt:0};
 oscA.start();oscB.start();oscC.start();oscD.start();oscE.start();oscF.start();
 // ignition + starter + cold-start rev flare (played once when audio is unlocked)
 {
  const t=ctx.currentTime+.02;
  A.eng.startAt=t;
  const st=ctx.createOscillator(),stG=ctx.createGain(),stF=ctx.createBiquadFilter();
  st.type='sawtooth';st.frequency.setValueAtTime(54,t);st.frequency.linearRampToValueAtTime(96,t+.34);st.frequency.linearRampToValueAtTime(120,t+.42);
  stF.type='bandpass';stF.frequency.value=390;stF.Q.value=2.2;
  stG.gain.setValueAtTime(.0001,t);stG.gain.exponentialRampToValueAtTime(.045,t+.05);stG.gain.setValueAtTime(.045,t+.3);stG.gain.exponentialRampToValueAtTime(.0001,t+.44);
  st.connect(stF);stF.connect(stG);stG.connect(sfx);st.start(t);st.stop(t+.46);
  const crankSrc=ctx.createBufferSource();crankSrc.buffer=noiseBuf;crankSrc.loop=true;crankSrc.loopStart=Math.random()*2;
  const crankF=ctx.createBiquadFilter();crankF.type='bandpass';crankF.frequency.value=680;crankF.Q.value=1.1;
  const crankG=ctx.createGain();crankG.gain.setValueAtTime(.0001,t);crankG.gain.exponentialRampToValueAtTime(.018,t+.06);crankG.gain.exponentialRampToValueAtTime(.0001,t+.36);
  crankSrc.connect(crankF);crankF.connect(crankG);crankG.connect(sfx);crankSrc.start(t);crankSrc.stop(t+.4);
  // cold-start rev bark: a short, sharp exhaust flare right after the engine catches
  const rv=ctx.createOscillator(),rvG=ctx.createGain(),rvF=ctx.createBiquadFilter();
  rv.type='sawtooth';rv.frequency.setValueAtTime(54,t+.34);rv.frequency.exponentialRampToValueAtTime(196,t+.58);rv.frequency.exponentialRampToValueAtTime(118,t+.94);
  rvF.type='lowpass';rvF.frequency.setValueAtTime(900,t+.34);rvF.frequency.exponentialRampToValueAtTime(2300,t+.56);rvF.frequency.exponentialRampToValueAtTime(700,t+.96);rvF.Q.value=1.2;
  rvG.gain.setValueAtTime(.0001,t+.34);rvG.gain.exponentialRampToValueAtTime(.075,t+.46);rvG.gain.exponentialRampToValueAtTime(.0001,t+.98);
  rv.connect(rvF);rvF.connect(rvG);rvG.connect(sfx);rv.start(t+.34);rv.stop(t+1.0);
  const barkSrc=ctx.createBufferSource();barkSrc.buffer=noiseBuf;barkSrc.loop=true;
  const barkF=ctx.createBiquadFilter();barkF.type='bandpass';barkF.frequency.setValueAtTime(420,t+.36);barkF.frequency.exponentialRampToValueAtTime(1250,t+.56);barkF.frequency.exponentialRampToValueAtTime(350,t+.95);barkF.Q.value=.9;
  const barkG=ctx.createGain();barkG.gain.setValueAtTime(.0001,t+.34);barkG.gain.exponentialRampToValueAtTime(.045,t+.47);barkG.gain.exponentialRampToValueAtTime(.0001,t+.92);
  barkSrc.connect(barkF);barkF.connect(barkG);barkG.connect(sfx);barkSrc.start(t+.34);barkSrc.stop(t+.96);
 }
 // --- motorcycle: high-revving inline-four — urgent induction howl, brassy exhaust crackle & gear whine ---
 // Separate synthesis chain from the V8 so switching vehicles swaps the whole engine character with no bleed.
 {
  const bShaper=ctx.createWaveShaper();
  const bCurve=new Float32Array(1024);
  for(let i=0;i<1024;i++){
   const x=i/511.5-1;
   bCurve[i]=Math.tanh(x*1.95+.26*x*x*x+.14*x*x);
  }
  bShaper.curve=bCurve;bShaper.oversample='4x';
  const bOsc1=ctx.createOscillator();bOsc1.type='sawtooth';
  const bOsc2=ctx.createOscillator();bOsc2.type='sawtooth';
  const bOsc3=ctx.createOscillator();bOsc3.type='triangle';
  const bOsc4=ctx.createOscillator();bOsc4.type='square';
  const bG1=ctx.createGain();bG1.gain.value=.35;
  const bG2=ctx.createGain();bG2.gain.value=.21;
  const bG3=ctx.createGain();bG3.gain.value=.22;
  const bG4=ctx.createGain();bG4.gain.value=.055;
  bOsc1.connect(bG1);bOsc2.connect(bG2);bOsc3.connect(bG3);bOsc4.connect(bG4);
  bG1.connect(bShaper);bG2.connect(bShaper);bG3.connect(bShaper);bG4.connect(bShaper);
  // short cam-chain / crank snatch modulation gives the idle a lumpy, mechanical flutter
  const bVib=ctx.createOscillator();bVib.type='sine';bVib.frequency.value=7.6;
  const bVibAmt=ctx.createGain();bVibAmt.gain.value=2.0;
  bVib.connect(bVibAmt);bVibAmt.connect(bOsc1.detune);bVibAmt.connect(bOsc2.detune);bVib.start();
  // exhaust can resonance: chesty low-mid -> woody 1.6 kHz howl -> metallic upper scream -> rev-dependent LPF
  const bBody=ctx.createBiquadFilter();bBody.type='peaking';bBody.frequency.value=110;bBody.Q.value=1.0;bBody.gain.value=5.5;
  const bHowl=ctx.createBiquadFilter();bHowl.type='peaking';bHowl.frequency.value=1350;bHowl.Q.value=2.1;bHowl.gain.value=7.5;
  const bScream=ctx.createBiquadFilter();bScream.type='peaking';bScream.frequency.value=3400;bScream.Q.value=1.5;bScream.gain.value=4.5;
  const bLP=ctx.createBiquadFilter();bLP.type='lowpass';bLP.frequency.value=850;bLP.Q.value=1.35;
  const bHP=ctx.createBiquadFilter();bHP.type='highpass';bHP.frequency.value=32;bHP.Q.value=.7;
  const bGain=ctx.createGain();bGain.gain.value=0;
  bShaper.connect(bBody);bBody.connect(bHowl);bHowl.connect(bScream);bScream.connect(bLP);bLP.connect(bHP);bHP.connect(bGain);bGain.connect(sfx);
  // induction roar / airbox honk tracked to rpm and throttle
  const bInSrc=ctx.createBufferSource();bInSrc.buffer=noiseBuf;bInSrc.loop=true;
  const bInF=ctx.createBiquadFilter();bInF.type='bandpass';bInF.frequency.value=720;bInF.Q.value=1.25;
  const bInG=ctx.createGain();bInG.gain.value=0;
  bInSrc.connect(bInF);bInF.connect(bInG);bInG.connect(bGain);bInSrc.start(0,Math.random()*2.5);
  // exhaust turbulence rasp shaped by firing order
  const bExSrc=ctx.createBufferSource();bExSrc.buffer=noiseBuf;bExSrc.loop=true;
  const bExF=ctx.createBiquadFilter();bExF.type='bandpass';bExF.frequency.value=220;bExF.Q.value=.75;
  const bExAM=ctx.createGain();bExAM.gain.value=.42;
  const bExOsc=ctx.createOscillator();bExOsc.type='sawtooth';bExOsc.frequency.value=90;
  const bExDepth=ctx.createGain();bExDepth.gain.value=.35;
  bExOsc.connect(bExDepth);bExDepth.connect(bExAM.gain);
  const bExG=ctx.createGain();bExG.gain.value=0;
  bExSrc.connect(bExF);bExF.connect(bExAM);bExAM.connect(bExG);bExG.connect(bGain);bExSrc.start(0,Math.random()*2.5);bExOsc.start();
  // primary gear / cam drive whine
  const bWhine=ctx.createOscillator();bWhine.type='triangle';bWhine.frequency.value=420;
  const bWhineF=ctx.createBiquadFilter();bWhineF.type='bandpass';bWhineF.frequency.value=2400;bWhineF.Q.value=3.0;
  const bWhineG=ctx.createGain();bWhineG.gain.value=0;
  bWhine.connect(bWhineF);bWhineF.connect(bWhineG);bWhineG.connect(sfx);bWhine.start();
  A.bike={osc1:bOsc1,osc2:bOsc2,osc3:bOsc3,osc4:bOsc4,g1:bG1,g2:bG2,g3:bG3,g4:bG4,
   body:bBody,howl:bHowl,scream:bScream,lp:bLP,hp:bHP,gain:bGain,
   inF:bInF,inG:bInG,exF:bExF,exG:bExG,exOsc:bExOsc,
   whine:bWhine,whineF:bWhineF,whineG:bWhineG,vib:bVib,vibAmt:bVibAmt,
   load:0,lastThr:0,nextPop:0,startAt:0};
  bOsc1.start();bOsc2.start();bOsc3.start();bOsc4.start();
 }
 // --- bird / gull bus with a light forest echo ---
 const birdBus=ctx.createGain();birdBus.gain.value=.55;
 const birdDelay=ctx.createDelay(.6);birdDelay.delayTime.value=.19;
 const birdFb=ctx.createGain();birdFb.gain.value=.24;
 const birdTone=ctx.createBiquadFilter();birdTone.type='lowpass';birdTone.frequency.value=3000;
 birdBus.connect(sfx);birdBus.connect(birdDelay);birdDelay.connect(birdTone);birdTone.connect(sfx);birdTone.connect(birdFb);birdFb.connect(birdDelay);
 A.birdBus=birdBus;
}
function synthChirp(ctx,bus,t0,f0,f1,f2,dur,vol,type='sine'){
 const o=ctx.createOscillator();o.type=type;
 const g=ctx.createGain();
 let dest=bus;
 try{
  if(ctx.createStereoPanner){const p=ctx.createStereoPanner();p.pan.value=Math.random()*1.7-.85;p.connect(bus);dest=p;}
 }catch(e){}
 o.frequency.setValueAtTime(f0,t0);
 o.frequency.exponentialRampToValueAtTime(Math.max(40,f1),t0+dur*.45);
 o.frequency.exponentialRampToValueAtTime(Math.max(40,f2),t0+dur);
 g.gain.setValueAtTime(.0001,t0);
 g.gain.exponentialRampToValueAtTime(Math.max(.0002,vol),t0+Math.min(.025,dur*.3));
 g.gain.exponentialRampToValueAtTime(.0001,t0+dur);
 o.connect(g);g.connect(dest);o.start(t0);o.stop(t0+dur+.04);
}
function birdCall(ctx,bus,t,kind){
 try{
  if(kind==='gull'){
   const n=1+(Math.random()<.5?1:0);
   for(let i=0;i<n;i++){
    const t0=t+i*(.34+Math.random()*.14);
    synthChirp(ctx,bus,t0,1450+Math.random()*300,2550,1480,.22+Math.random()*.08,.055,'triangle');
    synthChirp(ctx,bus,t0+.04,2150,2700,1680,.18,.032,'sine');
   }
  }else if(kind==='whistle'){
   const t0=t,f=1900+Math.random()*700;
   synthChirp(ctx,bus,t0,f,f*1.34,f*1.1,.28+Math.random()*.14,.052,'sine');
   synthChirp(ctx,bus,t0+.34,f*1.12,f*1.42,f*1.24,.22,.04,'sine');
  }else{
   const notes=2+Math.floor(Math.random()*3),f=2450+Math.random()*1250;
   for(let i=0;i<notes;i++){
    const t0=t+i*(.085+Math.random()*.03),up=Math.random()<.6;
    synthChirp(ctx,bus,t0,f*(.9+Math.random()*.25),up?f*1.46:f*.7,up?f*1.05:f*.95,.055+Math.random()*.04,.042+Math.random()*.026,'sine');
   }
  }
 }catch(e){}
}
let lastHapticAt=0;
// Short, throttled vibration patterns for phones: impacts, shifts and ABS pulses only — never continuous rumble.
function pulseHaptic(pattern){
 if(!isMobile&&!coarsePointer)return;
 if(typeof navigator==='undefined'||!navigator.vibrate)return;
 const now=performance.now();
 if(now-lastHapticAt<50)return;
 lastHapticAt=now;
 try{navigator.vibrate(pattern);}catch(e){}
}
function playImpactSound(power){
 pulseHaptic(power>11?[34,26,68]:[22,20,40]);
 if(!audioCtx||!audio||!soundOn||paused)return;
 try{
  const t=audioCtx.currentTime,p=clamp(power/22,0,1);
  const o=audioCtx.createOscillator(),og=audioCtx.createGain();
  o.type='sine';o.frequency.setValueAtTime(115-45*p,t);o.frequency.exponentialRampToValueAtTime(36,t+.24);
  og.gain.setValueAtTime(.0001,t);og.gain.exponentialRampToValueAtTime(.30*(.4+p),t+.012);og.gain.exponentialRampToValueAtTime(.0001,t+.38);
  o.connect(og);og.connect(audio.sfx);o.start(t);o.stop(t+.42);
  const src=audioCtx.createBufferSource();src.buffer=audio.noiseBuf;src.loop=true;
  const bp=audioCtx.createBiquadFilter();bp.type='bandpass';bp.frequency.value=850+Math.random()*750;bp.Q.value=.8;
  const ng=audioCtx.createGain();ng.gain.setValueAtTime(.0001,t);ng.gain.exponentialRampToValueAtTime(.24*(.35+p),t+.008);ng.gain.exponentialRampToValueAtTime(.0001,t+.3);
  src.connect(bp);bp.connect(ng);ng.connect(audio.sfx);src.start(t,Math.random()*2);src.stop(t+.34);
 }catch(e){}
}
function playBlowOff(){
 if(!audioCtx||!audio||!soundOn||paused)return;
 try{
  const t=audioCtx.currentTime;
  for(let i=0;i<2;i++){
   const t0=t+i*.05;
   const src=audioCtx.createBufferSource();src.buffer=audio.noiseBuf;src.loop=true;
   const bp=audioCtx.createBiquadFilter();bp.type='bandpass';bp.frequency.setValueAtTime(2500+i*650,t0);bp.Q.value=1.2;
   const g=audioCtx.createGain();
   g.gain.setValueAtTime(.0001,t0);g.gain.exponentialRampToValueAtTime(.085-i*.018,t0+.014);g.gain.exponentialRampToValueAtTime(.0001,t0+.19+i*.06);
   src.connect(bp);bp.connect(g);g.connect(audio.sfx);src.start(t0,Math.random()*3);src.stop(t0+.24+i*.05);
  }
 }catch(e){}
}
function playGearShiftSound(up=true){
 if(!audioCtx||!audio||!soundOn||paused)return;
 try{
  const t=audioCtx.currentTime;
  // mechanical thunk from the transmission + brief exhaust cut bark
  const o=audioCtx.createOscillator(),og=audioCtx.createGain();
  o.type='triangle';o.frequency.setValueAtTime(up?155:120,t);o.frequency.exponentialRampToValueAtTime(48,t+.09);
  og.gain.setValueAtTime(.0001,t);og.gain.exponentialRampToValueAtTime(.24,t+.008);og.gain.exponentialRampToValueAtTime(.0001,t+.16);
  o.connect(og);og.connect(audio.sfx);o.start(t);o.stop(t+.18);
  const src=audioCtx.createBufferSource();src.buffer=audio.noiseBuf;src.loop=true;
  const bp=audioCtx.createBiquadFilter();bp.type='bandpass';bp.frequency.setValueAtTime(up?1700:1250,t);bp.Q.value=2.2;
  const g=audioCtx.createGain();g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(.14,t+.006);g.gain.exponentialRampToValueAtTime(.0001,t+.09);
  src.connect(bp);bp.connect(g);g.connect(audio.sfx);src.start(t,Math.random()*2);src.stop(t+.1);
 }catch(e){}
}
function playSuspensionThump(strength=1,surface='asphalt'){
 if(!audioCtx||!audio||!soundOn||paused)return;
 try{
  const t=audioCtx.currentTime,p=clamp(strength,.12,1.5),soft=(surface==='sand'||surface==='grass'||surface==='dirt');
  const o=audioCtx.createOscillator(),og=audioCtx.createGain();
  o.type='sine';o.frequency.setValueAtTime(soft?74:96,t);o.frequency.exponentialRampToValueAtTime(soft?34:40,t+.16);
  og.gain.setValueAtTime(.0001,t);og.gain.exponentialRampToValueAtTime((soft?.19:.23)*p,t+.008);og.gain.exponentialRampToValueAtTime(.0001,t+.2);
  o.connect(og);og.connect(audio.sfx);o.start(t);o.stop(t+.22);
  const src=audioCtx.createBufferSource();src.buffer=audio.noiseBuf;src.loop=true;
  const lp=audioCtx.createBiquadFilter();lp.type='lowpass';lp.frequency.value=soft?280:520;lp.Q.value=.8;
  const g=audioCtx.createGain();g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime((soft?.10:.075)*p,t+.006);g.gain.exponentialRampToValueAtTime(.0001,t+.12);
  src.connect(lp);lp.connect(g);g.connect(audio.sfx);src.start(t,Math.random()*2.5);src.stop(t+.16);
 }catch(e){}
}
function playBikePop(power=.4,rpm=9000){
 if(!audioCtx||!audio||!soundOn||paused)return;
 try{
  const t=audioCtx.currentTime,p=clamp(power,.15,1.2),r=clamp((rpm||9000)/10000,.5,1.45);
  const src=audioCtx.createBufferSource();src.buffer=audio.noiseBuf;src.loop=true;
  const bp=audioCtx.createBiquadFilter();bp.type='bandpass';bp.frequency.value=(1100+Math.random()*900)*r;bp.Q.value=1.7;
  const hp=audioCtx.createBiquadFilter();hp.type='highpass';hp.frequency.value=420;
  const g=audioCtx.createGain();g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(.20*p,t+.004);g.gain.exponentialRampToValueAtTime(.0001,t+.065+Math.random()*.04);
  src.connect(bp);bp.connect(hp);hp.connect(g);g.connect(audio.sfx);src.start(t,Math.random()*3);src.stop(t+.14);
  const o=audioCtx.createOscillator();o.type='sawtooth';o.frequency.setValueAtTime(230*r,t);o.frequency.exponentialRampToValueAtTime(65,t+.06);
  const og=audioCtx.createGain();og.gain.setValueAtTime(.0001,t);og.gain.exponentialRampToValueAtTime(.12*p,t+.004);og.gain.exponentialRampToValueAtTime(.0001,t+.085);
  o.connect(og);og.connect(audio.sfx);o.start(t);o.stop(t+.1);
 }catch(e){}
}
function playBikeShiftSound(up=true){
 if(!audioCtx||!audio||!soundOn||paused)return;
 try{
  const t=audioCtx.currentTime;
  // quick-shifter: brief ignition cut, sharp exhaust bark & light mechanical click
  const src=audioCtx.createBufferSource();src.buffer=audio.noiseBuf;src.loop=true;
  const bp=audioCtx.createBiquadFilter();bp.type='bandpass';bp.frequency.value=up?2600:1900;bp.Q.value=1.4;
  const g=audioCtx.createGain();g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(up?.16:.09,t+.005);g.gain.exponentialRampToValueAtTime(.0001,t+.075);
  src.connect(bp);bp.connect(g);g.connect(audio.sfx);src.start(t,Math.random()*2);src.stop(t+.11);
  const o=audioCtx.createOscillator();o.type='square';o.frequency.setValueAtTime(up?680:440,t);o.frequency.exponentialRampToValueAtTime(140,t+.045);
  const og=audioCtx.createGain();og.gain.setValueAtTime(.0001,t);og.gain.exponentialRampToValueAtTime(.07,t+.004);og.gain.exponentialRampToValueAtTime(.0001,t+.06);
  o.connect(og);og.connect(audio.sfx);o.start(t);o.stop(t+.08);
 }catch(e){}
}
function playBikeStartFlare(){
 if(!audioCtx||!audio||!soundOn||paused)return;
 try{
  const t=audioCtx.currentTime;
  if(audio.bike)audio.bike.startAt=t;
  // starter whirr then a crisp inline-four rev blip
  const o=audioCtx.createOscillator(),og=audioCtx.createGain(),of=audioCtx.createBiquadFilter();
  o.type='sawtooth';o.frequency.setValueAtTime(95,t);o.frequency.linearRampToValueAtTime(210,t+.16);o.frequency.linearRampToValueAtTime(120,t+.34);
  of.type='bandpass';of.frequency.value=680;of.Q.value=1.5;
  og.gain.setValueAtTime(.0001,t);og.gain.exponentialRampToValueAtTime(.055,t+.035);og.gain.exponentialRampToValueAtTime(.0001,t+.36);
  o.connect(of);of.connect(og);og.connect(audio.sfx);o.start(t);o.stop(t+.38);
 }catch(e){}
}
function updateBikeEngineAudio(t,dt,spd,spdN){
 const B=audio&&audio.bike;if(!B)return;
 const rpm=car.rpm||1500,thr=car.throttle||0,shiftCut=car.shiftTimer>0;
 const rpmN=clamp((rpm-1500)/13000,0,1);
 const limiter=rpm>14200?(Math.sin(t*170)>0?.28:1):1;
 const cut=(shiftCut?.22:1)*limiter;
 let startup=1;
 if(B.startAt){
  const since=t-B.startAt;
  if(since<.16)startup=0;else if(since<.62)startup=clamp((since-.16)/.46,0,1);else B.startAt=0;
 }
 const f=rpm/30; // 50 Hz at idle → ~483 Hz at redline, with octave + half-order partials
 B.osc1.frequency.setTargetAtTime(f,t,.022);
 B.osc2.frequency.setTargetAtTime(f*1.007,t,.022);
 B.osc3.frequency.setTargetAtTime(Math.max(28,f*.5),t,.026);
 B.osc4.frequency.setTargetAtTime(f*1.996,t,.028);
 B.vib.frequency.setTargetAtTime(5.5+rpm*.0009+thr*2.4,t,.1);
 B.vibAmt.gain.setTargetAtTime(1.8+(1-rpmN)*2.2+thr*.9,t,.1);
 B.body.frequency.setTargetAtTime(86+rpm*.010+thr*36,t,.05);
 B.body.gain.setTargetAtTime(5.0+rpmN*2.6+thr*2.0,t,.05);
 B.howl.frequency.setTargetAtTime(720+rpm*.105+thr*920,t,.05);
 B.howl.gain.setTargetAtTime(5.0+rpmN*4.5+thr*4.2,t,.06);
 B.scream.frequency.setTargetAtTime(2300+rpm*.150+thr*1050,t,.06);
 B.scream.gain.setTargetAtTime(2.0+rpmN*4.1+thr*3.0,t,.07);
 B.lp.frequency.setTargetAtTime((420+rpm*.34+thr*2350+spd*5)*(shiftCut?.36:1)*(rpm>14250?.55:1),t,.04);
 B.lp.Q.setTargetAtTime(1.15+thr*.5+rpmN*.35,t,.08);
 if(dt>0)B.load+=((car.throttle||0)-B.load)*Math.min(1,dt*11);
 const ld=clamp(B.load*.62+thr*.38,0,1);
 B.g1.gain.setTargetAtTime(.28+.14*ld+rpmN*.04,t,.05);
 B.g2.gain.setTargetAtTime(.16+.12*ld+rpmN*.07,t,.05);
 B.g3.gain.setTargetAtTime(.32-.16*rpmN+ld*.06,t,.05);
 B.g4.gain.setTargetAtTime(.02+rpmN*.095*ld,t,.06);
 B.inF.frequency.setTargetAtTime(520+rpm*.16+thr*900,t,.05);
 B.inG.gain.setTargetAtTime((.05+thr*(.20+.20*rpmN))*cut,t,.05);
 B.exF.frequency.setTargetAtTime(85+rpm*.024+thr*110,t,.05);
 B.exOsc.frequency.setTargetAtTime(Math.max(30,f*.5),t,.04);
 B.exG.gain.setTargetAtTime((.25+rpmN*.42+thr*.38)*cut,t,.045);
 const whf=140+rpm*.055+spd*4.2;
 B.whine.frequency.setTargetAtTime(whf,t,.08);
 B.whineF.frequency.setTargetAtTime(whf*3.1,t,.08);
 B.whineG.gain.setTargetAtTime((.008+.045*rpmN*rpmN*(.4+.6*ld))*(shiftCut?.4:1),t,.09);
 const eGain=(.105+rpmN*.145+thr*(.20+.215*rpmN)+spdN*.036)*cut*startup;
 B.gain.gain.setTargetAtTime(eGain,t,.035);
 if(dt>0){
  if(rpm>14150&&thr>.25&&t>B.nextPop&&Math.random()<.45){B.nextPop=t+.09+Math.random()*.11;playBikePop(.35+Math.random()*.3,rpm);}
  else if(thr<.05&&rpm>6500&&spd>6&&t>B.nextPop&&Math.random()<.02){B.nextPop=t+.55+Math.random();playBikePop(.2+Math.random()*.15,rpm);}
  B.lastThr=thr;
 }
}
function updateAudio(dt=0){
 if(!audioCtx||!audio||!oscA||!engGain||!engFilter)return;
 const t=audioCtx.currentTime;
 const on=soundOn&&!paused;
 audio.master.gain.setTargetAtTime(on?1.0:0,t,.12);
 if(!on)return;
 const bikeMode=vehicleMode==='bike';
 const spd=Math.hypot(car.vx,car.vz),spdN=clamp(spd/(bikeMode?82:62),0,1);
 if(bikeMode){
  // motorcycle inline-four takes over; silence the coupe V8 and its turbo layers
  updateBikeEngineAudio(t,dt,spd,spdN);
  if(audio.eng&&audio.eng.turboG)audio.eng.turboG.gain.setTargetAtTime(0,t,.05);
  if(audio.eng&&audio.eng.whineG)audio.eng.whineG.gain.setTargetAtTime(0,t,.05);
  engGain.gain.setTargetAtTime(0,t,.035);
 }else{
  if(audio.bike)audio.bike.gain.gain.setTargetAtTime(0,t,.035);
 // engine note follows rpm: high-revving flat-plane V8 — chesty low-end growl, hard induction
 // honk and a metallic upper scream on throttle.
 const rpm=car.rpm||900,thr=car.throttle||0,shiftCut=car.shiftTimer>0;
 // rev-limiter bounce: rapid fuel-cut stutter near redline instead of a smooth scream
 const limiter=rpm>7660?(Math.sin(t*125)>0?.32:1):1;
 const cut=(shiftCut?.3:1)*limiter,rpmN=clamp((rpm-900)/6800,0,1);
 let startup=1;
 if(audio.eng&&audio.eng.startAt){
  const since=t-audio.eng.startAt;
  if(since<.32)startup=0;
  else if(since<.86)startup=clamp((since-.32)/.54,0,1);
  else audio.eng.startAt=0;
 }
 const f=13+rpm*.041; // ~50 Hz at idle, ~317 Hz at redline
 oscA.frequency.setTargetAtTime(f,t,.032);
 oscB.frequency.setTargetAtTime(f*1.006,t,.032);
 oscC.frequency.setTargetAtTime(Math.max(31,f*.5),t,.034);
 if(oscD)oscD.frequency.setTargetAtTime(f*2.003+spd*.12,t,.036);
 if(audio.eng){
  const E=audio.eng;
  if(E.oscE)E.oscE.frequency.setTargetAtTime(f*2.012,t,.034);
  if(E.oscF)E.oscF.frequency.setTargetAtTime(Math.max(26,f*.5*.996),t,.04);
  engFilter.frequency.setTargetAtTime((300+rpm*.23+thr*1750+spd*10)*(shiftCut?.4:1),t,.045);
  engFilter.Q.setTargetAtTime(1.05+thr*.35+rpmN*.22,t,.08);
  E.body.frequency.setTargetAtTime(88+rpm*.016+thr*32,t,.06);
  E.body.gain.setTargetAtTime(6.6+rpmN*2.9+thr*2.5,t,.06);
  E.rasp.frequency.setTargetAtTime(420+rpm*.17+thr*520,t,.06);
  E.rasp.gain.setTargetAtTime(3.0+rpmN*3.5+thr*4.8,t,.07);
  if(E.presence){E.presence.frequency.setTargetAtTime(1550+rpm*.11+thr*780,t,.07);E.presence.gain.setTargetAtTime(1.9+rpmN*2.7+thr*3.4,t,.08);}
  E.exF.frequency.setTargetAtTime(55+rpm*.032+thr*65,t,.05);
  E.exAMOsc.frequency.setTargetAtTime(Math.max(24,f*.5),t,.04);
  E.exG.gain.setTargetAtTime((.3+rpmN*.46+thr*.34)*cut,t,.05);
  E.inF.frequency.setTargetAtTime(320+rpm*.15+thr*360,t,.05);
  E.inG.gain.setTargetAtTime((.03+thr*(.1+.125*rpmN))*cut,t,.055);
  if(E.hiF){
   E.hiF.frequency.setTargetAtTime(1000+rpm*.21+thr*880,t,.055);
   E.hiG.gain.setTargetAtTime((thr*.145+rpmN*.066)*(shiftCut?.22:1),t,.055);
  }
  if(E.hiAMOsc)E.hiAMOsc.frequency.setTargetAtTime(Math.max(34,f),t,.04);
  if(E.vibAmt)E.vibAmt.gain.setTargetAtTime(2.4+(1-rpmN)*2.8+thr*1.3,t,.12);
  if(E.vib)E.vib.frequency.setTargetAtTime(3.6+rpm*.0016+thr*.7,t,.08);
  // engine-load tracking: throttle transients settle through the intake rather than stepping instantly
  if(dt>0)E.load+=((car.throttle||0)-E.load)*Math.min(1,dt*10);
  const ld=clamp(E.load*.65+thr*.35,0,1);
  // live harmonic balance: deep sub-octave & body at low rpm, harder square/upper-saw scream up top
  if(E.gA){
   E.gA.gain.setTargetAtTime(.32+.16*ld,t,.06);
   E.gB.gain.setTargetAtTime(.20+.11*ld+rpmN*.05,t,.06);
   E.gC.gain.setTargetAtTime(.36-.17*rpmN+ld*.07,t,.06);
   E.gD.gain.setTargetAtTime(.020+rpmN*.09*ld,t,.07);
   E.gE.gain.setTargetAtTime(.035+.16*rpmN*rpmN*(.30+.70*ld),t,.07);
   E.gF.gain.setTargetAtTime(.22-.09*rpmN,t,.06);
  }
  // turbo spool rises with load/rpm; gearbox whine follows road speed
  if(E.turboG){
   const boost=clamp((rpmN-.22)/.78,0,1)*ld*(shiftCut?.25:1);
   E.turboF.frequency.setTargetAtTime(1300+rpmN*2300+ld*700,t,.12);
   E.turbo.frequency.setTargetAtTime(900+rpmN*1700+ld*450,t,.10);
   E.turboG.gain.setTargetAtTime(.038*boost,t,.09);
  }
  if(E.whineG){
   const whf=65+spd*15+rpm*.035;
   E.whine.frequency.setTargetAtTime(whf,t,.08);
   E.whineF.frequency.setTargetAtTime(700+whf*2.1,t,.08);
   E.whineG.gain.setTargetAtTime((.003+.026*spdN*spdN)*(shiftCut?.35:1),t,.10);
  }
 }
 const eGain=(.118+rpmN*.118+thr*(.168+.152*rpmN)+spdN*.038)*cut*startup;
 engGain.gain.setTargetAtTime(eGain,t,.04);
 // lift-off turbo blow-off and overrun crackles from the sport exhaust
 if(dt>0&&audio.eng){
  const E=audio.eng;
  // limiter spits the odd flame/pop from the exhaust while bouncing off the redline
  if(rpm>7660&&thr>.25&&t>=(E.nextLimiter||0)){
   E.nextLimiter=t+.085+Math.random()*.08;
   if(Math.random()<.82)playBackfireSound(.4+Math.random()*.35,rpm);
  }
  const lift=E.lastThr>.55&&thr<.12&&rpm>2800&&spd>6;
  if(lift&&t-E.lastBov>1.1){E.lastBov=t;playBlowOff();}
  E.lastThr=thr;
  const overrun=thr<.06&&!shiftCut&&rpm>2700&&spd>4;
  if(overrun){
   if(t>=(E.nextCrackle||0)){E.nextCrackle=t+.11+Math.random()*.38;if(Math.random()<.92)playBackfireSound(.5+Math.random()*.5,rpm);}
  }else E.nextCrackle=Math.max(E.nextCrackle||0,t+.4);
 }
 }
 // location-aware ambience (island vs Los Angeles)
 let coast,river,city,land,nature;
 if(activeMapId==='la'&&LA){
  const b=LA.audioZones(car.x,car.z);coast=b.coast;river=b.river;city=b.city;land=b.land;nature=b.nature;
 }else{
  const er=Math.sqrt((car.x/islandRx)**2+(car.z/islandRz)**2);
  coast=smoothstep(.6,.98,er);
  const rv=islandRiverInfo(car.x,car.z);
  river=1-smoothstep(rv.half+rv.bank*.4,rv.half+rv.bank+30,rv.d);
  const dtEdge=Math.max(DT.x0-car.x,car.x-DT.x1,DT.z0-car.z,car.z-DT.z1,0);
  city=1-smoothstep(0,42,dtEdge);
  land=smoothstep(seaLevel-.2,seaLevel+.9,islandGroundHeight(car.x,car.z));
  nature=clamp((1-city*.92)*(1-coast*.35)*land,0,1);
 }
 const set=(layer,v,tc=.4)=>{if(layer)layer.level.gain.setTargetAtTime(v,t,tc);};
 set(audio.wind,.05+.075*nature+.02*(1-city),.6);
 set(audio.surf,.25*coast,.5);set(audio.surfHiss,.085*coast,.5);
 set(audio.river,.16*river*(1-city*.5),.35);
 set(audio.city,.11*city*(1-spdN*.45),.5);
 set(audio.leaves,.032*nature*(1-spdN*.6),.5);
 // tyres, gravel, skid squeal & wind rush — each surface has its own noise colour
 const st=car.surfaceType||'asphalt';
 const off=(st==='grass'||st==='sand'||st==='dirt')?1:0;
 const sand=st==='sand'?1:0,grass=st==='grass'?1:0;
 audio.tyre.filters[0].frequency.setTargetAtTime(240+spd*17+off*120-sand*90,t,.08);
 set(audio.tyre,spdN*(off?.15:.09)*(1-.25*spdN),.08);
 set(audio.gravel,spdN*(off?(sand?.25:(grass?.125:.18)):.018),.09);
 if(audio.gravel&&audio.gravel.filters[0])audio.gravel.filters[0].frequency.setTargetAtTime(sand?360:grass?780:960,t,.1);
 const skidAmt=clamp((car.driftAmount||0)*.85+(car.wheelSlip||0)*.45+(car.longSlip||0)*.32+(car.brakeHard?.35:0),0,1)*clamp(spd/8,0,1)*(off?(sand?.12:(grass?.2:.6)):1);
 set(audio.skid,.36*skidAmt,.05);
 audio.skid.filters[0].frequency.setTargetAtTime(950+Math.min(520,spd*9),t,.1);
 set(audio.rush,.46*spdN*spdN+.035*spdN,.14);
 if(audio.rumble){
  const terr=clamp(car.terrainRumble||0,0,1.4);
  set(audio.rumble,clamp((off?.14:.015)*spdN+terr*.24*(.3+spdN),0,.5),.07);
  if(audio.rumble.filters[0])audio.rumble.filters[0].frequency.setTargetAtTime(off?(sand?110:150):90,t,.1);
 }
 // wildlife scheduling (nature birds inland, gulls along the coast)
 if(dt>0){
  if(t>=audio.nextBird){
   const active=nature>.28&&city<.62;
   audio.nextBird=t+(active?(.55+Math.random()*2.6)/(.35+nature):2.5);
   if(active){
    birdCall(audioCtx,audio.birdBus,t+.04,Math.random()<.3?'whistle':'tweet');
    if(Math.random()<.28)birdCall(audioCtx,audio.birdBus,t+.5+Math.random()*.35,'tweet');
   }
  }
  if(t>=audio.nextGull){
   audio.nextGull=t+(coast>.2?(1.4+Math.random()*3.2):3.6);
   if(coast>.2&&city<.6)birdCall(audioCtx,audio.birdBus,t+.03,'gull');
  }
 }
}
let hornOsc1=null,hornOsc2=null,hornGain=null;
function startHorn(){
 if(!soundOn||paused)return;
 unlockAudio();
 if(!audioCtx||!audio)return;
 try{
  if(!hornGain){
   const out=audioCtx.createGain();out.gain.value=0;
   const sum=audioCtx.createGain();sum.gain.value=.5;
   const lp=audioCtx.createBiquadFilter();lp.type='lowpass';lp.frequency.value=2500;lp.Q.value=.85;
   const sh=audioCtx.createWaveShaper();
   const curve=new Float32Array(256);
   for(let i=0;i<256;i++){const x=i/127.5-1;curve[i]=Math.tanh(x*1.75)/Math.tanh(1.75);}
   sh.curve=curve;
   hornOsc1=audioCtx.createOscillator();hornOsc1.type='sawtooth';hornOsc1.frequency.value=392;
   hornOsc2=audioCtx.createOscillator();hornOsc2.type='square';hornOsc2.frequency.value=494;
   const g1=audioCtx.createGain();g1.gain.value=.55;
   const g2=audioCtx.createGain();g2.gain.value=.32;
   hornOsc1.connect(g1);hornOsc2.connect(g2);g1.connect(sum);g2.connect(sum);
   sum.connect(lp);lp.connect(sh);sh.connect(out);out.connect(audio.sfx);
   hornOsc1.start();hornOsc2.start();
   hornGain=out;
  }
  const t=audioCtx.currentTime;
  hornGain.gain.cancelScheduledValues(t);
  hornGain.gain.setTargetAtTime(.085,t,.015);
 }catch(e){}
}
function stopHorn(){
 if(!hornGain||!audioCtx)return;
 try{const t=audioCtx.currentTime;hornGain.gain.cancelScheduledValues(t);hornGain.gain.setTargetAtTime(0,t,.045);}catch(e){}
}
if(soundBtnEl)soundBtnEl.addEventListener('click',()=>{
 unlockAudio();soundOn=!soundOn;
 if(!soundOn)stopHorn();
 soundBtnEl.style.opacity=soundOn?'1':'.45';soundBtnEl.textContent=soundOn?'♫':'♪';showToast(soundOn?'الصوت مفعّل':'الصوت مكتوم',1300);
});

// ===== Input handling =====
// Touch devices get the compact landscape HUD + fullscreen/orientation helpers.
const rootEl=document.documentElement;
if(coarsePointer||(navigator.maxTouchPoints>0&&Math.min(innerWidth,innerHeight)<=820))rootEl.classList.add('touch');
function requestGameLandscape(){
 const el=rootEl;
 const go=()=>{
  try{const p=screen.orientation&&screen.orientation.lock?screen.orientation.lock('landscape'):null;if(p&&p.catch)p.catch(()=>{});}catch(e){}
 };
 if(!document.fullscreenElement&&el.requestFullscreen){
  const p=el.requestFullscreen({navigationUI:'hide'});
  if(p&&p.then)p.then(()=>setTimeout(go,120)).catch(()=>go());else setTimeout(go,120);
 }else go();
}
if(fullBtnEl)fullBtnEl.addEventListener('click',()=>{
 unlockAudio();
 if(document.fullscreenElement){try{document.exitFullscreen();}catch(e){}}
 else requestGameLandscape();
});
if(rootEl.classList.contains('touch')&&innerHeight>innerWidth){
 setTimeout(()=>showToast('أدر هاتفك أفقياً ثم اضغط زر ملء الشاشة',3800),700);
}
function setPaused(v){
 paused=v;
 if(pauseScreenEl)pauseScreenEl.classList.toggle('open',paused);
 if(paused){keys.clear();input.gas=input.brake=input.left=input.right=input.drift=false;jumpQueued=false;stopHorn();}
}
function resetCar(quiet=false){
 const s=START;const sfy=s.y!==undefined?s.y:groundHeight(s.x,s.z);
 const sf=surfaceInfo(s.x,s.z,sfy);
 car.x=s.x;car.z=s.z;car.y=sf.y;car.yaw=s.yaw!==undefined?s.yaw:Math.atan2(s.tx,s.tz);
 car.onRoad=true;car.offRoad=false;car.onDirt=false;car.onGrass=false;car.onSand=false;
 car.vx=car.vz=car.yawRate=car.speedF=car.speedR=car.slip=car.slipF=car.slipR=car.slipAngle=0;
 car.steer=car.steerAngle=car.wheelSpin=car.wheelSpinR=car.rearWheelSpeed=0;
 car.pitch=car.roll=car.pitchDyn=car.rollDyn=car.pitchVel=car.rollVel=car.bounce=car.bounceVel=car.yVel=0;
 car.prevAvgH=undefined;car.terrainVy=0;
 car.terrainRumble=car.wheelImpact=0;
 for(const w of wheels){w.travel=w.travelVel=w.vib=w.phase=0;w.lastRel=undefined;w.lastGroundY=undefined;}
 car.shake=0;car.throttle=car.brake=car.handbrake=0;car.rpm=(vehicleMode==='bike'?BIKE_VEH.idleRpm:VEH.idleRpm);car.gear=1;car.shiftTimer=0;car.hitTimer=0;
 car.aLong=car.aLat=car.wheelSlip=car.driftAmount=car.brakeHard=car.longSlip=0;
 car.tireTemp=.34;car.surfMu=1.07;car.surfaceTempGrip=1;car.brakeTemp=0;car.vibAmp=0;
 car.absActive=car.tcsActive=false;car.absPhase=0;car.sinkage=0;car.slopeF=car.slopeR=0;car.slopeGrip=1;car.revTimer=0;
 // clear airborne, jump and motorcycle balance state
 car.airborne=false;car.airTime=0;car.airPitch=car.airRoll=car.airPitchVel=car.airRollVel=car.airVy=0;car.airLaunchSpd=0;
 car.jumpCooldown=0;car.rawTerrainVyPrev=undefined;car.rampVy=0;car.rampArmed=false;car.hitLaunch=false;car.landImpact=0;
 car.lean=car.leanVel=car.wheelie=car.wheelieVel=car.wheelieWobble=car.bikeSlide=0;jumpQueued=false;
 snapCamera();if(!quiet)showToast('تمت إعادة التموضع على الطريق',1800);
}
// ===== Vehicle switch: GT-R coupe ⇄ CBR-1000R sportbike =====
function syncVehicleUI(){
 const bike=vehicleMode==='bike';
 rootEl.classList.toggle('bike',bike);
 bikeRoot.visible=bike;tiltGroup.visible=!bike;wheelRoot.visible=!bike;
 contactShadowTilt.scale.set(bike?.58:1,1,bike?.50:1);
 if(vehBtnLabelEl)vehBtnLabelEl.textContent=bike?'سيارة':'دراجة';
 if(vehBtnEl){
  vehBtnEl.classList.toggle('bike',bike);vehBtnEl.setAttribute('aria-pressed',bike?'true':'false');
  vehBtnEl.title=bike?'العودة إلى السيارة (B)':'تبديل إلى الدراجة النارية (B)';
 }
 if(vehicleNameEl)vehicleNameEl.textContent=bike?'CBR—1000R':'GT—R';
 if(vehicleSubEl)vehicleSubEl.textContent=bike?'دراجة رياضية · 1000cc':'كوبيه رياضية · 2025';
 if(touchDriftLabelEl)touchDriftLabelEl.textContent=bike?'ويلي':'انجراف';
}
function toggleVehicle(announce=true){
 if(mapSwapBusy)return;
 vehicleMode=vehicleMode==='bike'?'car':'bike';
 const isBike=vehicleMode==='bike',V=isBike?BIKE_VEH:VEH;
 // land any jump first, keep forward momentum, clear transient slide/air state so the new chassis starts clean
 const fx=Math.sin(car.yaw),fz=Math.cos(car.yaw);
 let vf=car.vx*fx+car.vz*fz;
 if(car.airborne)vf=Math.hypot(car.vx,car.vz)*(car.speedF>=0?1:-1);
 const gy=surfaceInfo(car.x,car.z,car.y).y;
 car.y=gy;vf*=.9;
 car.vx=fx*vf;car.vz=fz*vf;car.speedF=vf;car.speedR=0;car.slip=car.slipAngle=car.slipF=car.slipR=0;
 car.yawRate=0;car.steer=car.steerAngle=0;car.pitch=car.roll=car.pitchDyn=car.rollDyn=car.pitchVel=car.rollVel=0;
 car.bounce=car.bounceVel=car.yVel=0;car.prevAvgH=undefined;car.terrainVy=0;car.rawTerrainVyPrev=undefined;
 car.airborne=false;car.airTime=0;car.airPitch=car.airRoll=car.airPitchVel=car.airRollVel=car.airVy=0;car.airLaunchSpd=0;car.landImpact=0;car.hitLaunch=false;
 car.jumpCooldown=.12;car.lean=car.leanVel=car.wheelie=car.wheelieVel=car.wheelieWobble=car.bikeSlide=0;
 car.gear=1;car.rpm=V.idleRpm;car.shiftTimer=.2;car.throttle=car.brake=car.handbrake=0;car.hitTimer=0;
 car.wheelSlip=car.longSlip=car.driftAmount=car.revTimer=0;car.wheelSpin=car.wheelSpinR=0;
 snapCamera();syncVehicleUI();
 if(typeof carReflection!=='undefined')carReflection.markDirty();
 if(audioCtx&&soundOn){
  try{const t=audioCtx.currentTime;if(isBike){if(audio.bike)audio.bike.startAt=t;}else if(audio.eng){audio.eng.startAt=t;}}catch(e){}
 }
 pulseHaptic(isBike?[12,26,14]:10);
 if(announce)showToast(isBike?'دراجة رياضية CBR—1000R · W تسارع · Space ويلي · J قفز':'سيارة رياضية GT—R · B للتبديل',2400);
}
addEventListener('keydown',e=>{
 if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(e.code))e.preventDefault();
 if(e.repeat)return;
 keys.add(e.code);unlockAudio();
 if(e.code==='KeyC')cycleCamera();
 else if(e.code==='KeyP'||e.code==='Escape')setPaused(!paused);
 else if(e.code==='KeyR')resetCar();
 else if(e.code==='KeyM')switchMap(activeMapId==='island'?'la':'island');
 else if(e.code==='KeyF')setFXEnabled(!fxEnabled);
 else if(e.code==='KeyN')toggleNight();
 else if(e.code==='KeyB')toggleVehicle();
 else if(e.code==='KeyJ')jumpQueued=true;
 else if(e.code==='KeyH')startHorn();
});
addEventListener('keyup',e=>{if(e.code==='KeyH')stopHorn();keys.delete(e.code);});
addEventListener('blur',()=>{keys.clear();input.gas=input.brake=input.left=input.right=input.drift=false;jumpQueued=false;stopHorn();});
// ===== Camera controls: wheel / pinch to zoom, drag to orbit, double-click to reset =====
const camPointers=new Map();
let camPinchDist=0;
canvas.style.touchAction='none';canvas.style.cursor='grab';
canvas.addEventListener('wheel',e=>{
 e.preventDefault();unlockAudio();
 const unit=e.deltaMode===1?16:e.deltaMode===2?innerHeight:1;
 const d=clamp(e.deltaY*unit,-160,160)/120;
 cam.zoom=clamp(cam.zoom*Math.exp(d*.24),.62,1.75);
},{passive:false});
canvas.addEventListener('pointerdown',e=>{
 if(e.pointerType==='mouse'&&e.button!==0)return;
 unlockAudio();
 camPointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
 try{canvas.setPointerCapture(e.pointerId);}catch(err){}
 cam.lastDragT=performance.now();
 if(camPointers.size===1){cam.dragging=true;canvas.style.cursor='grabbing';}
 else if(camPointers.size===2){
  const pts=[...camPointers.values()];camPinchDist=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y)||1;cam.dragging=false;
 }
});
canvas.addEventListener('pointermove',e=>{
 const p=camPointers.get(e.pointerId);if(!p)return;
 const dx=e.clientX-p.x,dy=e.clientY-p.y;p.x=e.clientX;p.y=e.clientY;
 cam.lastDragT=performance.now();
 if(camPointers.size===1&&cam.dragging){
  cam.orbitYawT=clamp(cam.orbitYawT-dx*.0052,-Math.PI,Math.PI);
  cam.orbitPitchT=clamp(cam.orbitPitchT-dy*.0042,-.34,.78);
 }else if(camPointers.size===2){
  const pts=[...camPointers.values()];
  const d=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);
  if(camPinchDist>0&&d>0)cam.zoom=clamp(cam.zoom*(camPinchDist/d),.62,1.75);
  camPinchDist=d;
 }
});
const endCamPointer=e=>{
 if(!camPointers.has(e.pointerId))return;
 camPointers.delete(e.pointerId);
 if(camPointers.size<2)camPinchDist=0;
 if(camPointers.size===0){cam.dragging=false;canvas.style.cursor='grab';}
 else if(camPointers.size===1){const p=[...camPointers.values()][0];cam.dragging=true;cam.lastDragT=performance.now();}
};
canvas.addEventListener('pointerup',endCamPointer);
canvas.addEventListener('pointercancel',endCamPointer);
canvas.addEventListener('lostpointercapture',endCamPointer);
canvas.addEventListener('dblclick',()=>resetCameraView());
canvas.addEventListener('contextmenu',e=>e.preventDefault());
addEventListener('keydown',e=>{
 if(e.repeat)return;
 if(e.code==='Equal'||e.code==='NumpadAdd')cam.zoom=clamp(cam.zoom*.9,.62,1.75);
 else if(e.code==='Minus'||e.code==='NumpadSubtract')cam.zoom=clamp(cam.zoom*1.1,.62,1.75);
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)setPaused(true);});
if(pauseBtnEl)pauseBtnEl.addEventListener('click',()=>setPaused(!paused));
if(resumeBtnEl)resumeBtnEl.addEventListener('click',()=>setPaused(false));
if(colorBtnEl)colorBtnEl.addEventListener('click',()=>{
 const old=paintIdx;paintIdx=(paintIdx+1)%carPaintMats.length;
 carRoot.traverse(o=>{if(o.isMesh&&o.material===carPaintMats[old])o.material=carPaintMats[paintIdx];});
 carPaint=carPaintMats[paintIdx];
 if(swatchEl)swatchEl.style.background='#'+carPaintColors[paintIdx].toString(16).padStart(6,'0');
 showToast('لون جديد: '+['أحمر غروب','أزرق محيطي','أبيض لؤلؤي','أسود أوبسيديان','ذهبي صحراوي','أخضر ساحل'][paintIdx],1500);
});
function bindHold(el,onDown,onUp){
 if(!el)return;
 let active=false;
 const down=e=>{e.preventDefault();if(active)return;active=true;el.classList.add('pressed');try{el.setPointerCapture(e.pointerId);}catch(err){}onDown();unlockAudio();};
 const up=e=>{if(!active)return;active=false;el.classList.remove('pressed');onUp();};
 el.addEventListener('pointerdown',down);
 el.addEventListener('pointerup',up);
 el.addEventListener('pointercancel',up);
 el.addEventListener('lostpointercapture',up);
 el.addEventListener('contextmenu',e=>e.preventDefault());
}
bindHold(document.querySelector('#touchGas'),()=>{input.gas=true;},()=>{input.gas=false;});
bindHold(document.querySelector('#touchBrake'),()=>{input.brake=true;},()=>{input.brake=false;});
bindHold(document.querySelector('#touchLeft'),()=>{input.left=true;},()=>{input.left=false;});
bindHold(document.querySelector('#touchRight'),()=>{input.right=true;},()=>{input.right=false;});
bindHold(document.querySelector('#touchDrift'),()=>{input.drift=true;},()=>{input.drift=false;});
bindHold(document.querySelector('#touchJump'),()=>{jumpQueued=true;},()=>{});
if(vehBtnEl)vehBtnEl.addEventListener('click',()=>{unlockAudio();toggleVehicle();});
function onViewportChange(){
 // keep phone GPUs responsive: slightly lower pixel cap while the on-screen controls are active
 renderer.setPixelRatio(computePixelRatio());
 renderer.setSize(innerWidth,innerHeight);
 postFX.setSize(innerWidth,innerHeight,renderer.getPixelRatio());
 camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();
 pMat.uniforms.uPixelRatio.value=renderer.getPixelRatio();
}
addEventListener('resize',onViewportChange);
addEventListener('orientationchange',()=>setTimeout(onViewportChange,180));
document.addEventListener('fullscreenchange',()=>setTimeout(onViewportChange,120));

// ===== Vehicle physics: dynamic bicycle model with tyre slip, load transfer, torque curve, gearbox & suspension =====
const VEH={
 mass:1480, g:9.81, wheelbase:2.82, lf:1.28, lr:1.54, track:1.62, cgHeight:.46,
 wheelRadius:.37, yawInertia:2450,
 idleRpm:900, redline:7400, upshiftRpm:6850, downshiftRpm:2550,
 gears:[3.35,2.12,1.52,1.18,.95,.78], reverse:3.18, finalDrive:3.9, efficiency:.9,
 brakeForce:22000, handbrakeForce:8800, maxSpeed:72.5, maxReverse:15,
 dragK:.5*1.225*0.32*2.08, rollRes:.014,
 downforceK:.62, loadSens:.14,
 maxSteerLow:.54, maxSteerHigh:.085, steerVisualScale:1.0
};
// collision footprint: four circles at the body corners ([lateral, longitudinal] offsets, radius .66 → 1.94 × 4.32 m)
const CAR_RADIUS=.66,CAR_PTS=[[.31,1.5],[-.31,1.5],[.31,-1.5],[-.31,-1.5]];
// motorcycle footprint: two compact contact discs along the centreline
const BIKE_RADIUS=.36,BIKE_PTS=[[0,.70],[0,-.64]];
const TORQUE_CURVE=[[800,300],[1500,382],[2500,440],[3500,480],[4500,504],[5500,498],[6500,452],[7400,372],[7900,280]];
function engineTorque(rpm){
 const c=TORQUE_CURVE;
 if(rpm<=c[0][0])return c[0][1];
 for(let i=0;i<c.length-1;i++){
  if(rpm<=c[i+1][0]){const t=(rpm-c[i][0])/(c[i+1][0]-c[i][0]);return mix(c[i][1],c[i+1][1],t);}
 }
 return c[c.length-1][1]*Math.max(.2,1-(rpm-c[c.length-1][0])/1800);
}
// ---- motorcycle (1000cc inline-four) dynamics: ~210 kg wet, 112 Nm peak, 6-speed close-ratio box ----
const BIKE_VEH={
 mass:236, g:9.81, wheelbase:1.45, lf:.73, lr:.72, track:.44, cgHeight:.60,
 wheelRadius:BIKE_WHEEL_R, yawInertia:210,
 idleRpm:1500, redline:14200, upshiftRpm:12850, downshiftRpm:5200,
 gears:[2.72,1.98,1.56,1.30,1.10,.94], reverse:2.6, finalDrive:3.12, efficiency:.93,
 brakeForce:5600, handbrakeForce:1900, maxSpeed:83, maxReverse:7.5,
 dragK:.5*1.225*.30*.72, rollRes:.017,
 downforceK:0, loadSens:.08,
 maxSteerLow:.42, maxSteerHigh:.052, steerVisualScale:1.0
};
const BIKE_TORQUE_CURVE=[[1500,58],[3000,70],[5500,86],[8000,98],[10000,107],[11500,112],[12800,108],[13800,96],[14500,72],[15000,40]];
function bikeTorque(rpm){
 const c=BIKE_TORQUE_CURVE;
 if(rpm<=c[0][0])return c[0][1]*.7;
 for(let i=0;i<c.length-1;i++){
  if(rpm<=c[i+1][0]){const t=(rpm-c[i][0])/(c[i+1][0]-c[i][0]);return mix(c[i][1],c[i+1][1],t);}
 }
 return 20;
}
// Pacejka Magic Formula lateral tyre curve: peak grip near ~8-9° slip, then a progressive fall-off
// that keeps slides catchable while still rewarding smooth steering inputs.
function tireLateralCurve(alpha){
 const B=9,C=2.2,E=.9;
 const bx=B*alpha;
 return Math.sin(C*Math.atan(bx-E*(bx-Math.atan(bx))))*1.04;
}
function surfaceGrip(surf,x,z){
 if(activeMapId==='la'&&LA)return LA.surfaceGrip(surf,x,z);
 if(surf.onRoad){
  if(surf.dirt)return {mu:.80,roll:3.9,bump:.009,soft:1.2,type:'dirt',label:'طريق ترابي',dust:'mud',track:1};
  if(surf.q&&surf.q.bridgeW>.55&&surf.q.dist<roadWidth/2+.55)return {mu:1.08,roll:1.25,bump:.0016,soft:0,type:'bridge',label:'جسر',track:0};
  if(surf.cityStreet)return {mu:1.11,roll:1.05,bump:.0008,soft:0,type:'city',label:'شارع المدينة',track:0};
  return {mu:1.12,roll:1.0,bump:.0005,soft:0,type:'asphalt',label:'أسفلت',track:0};
 }
 if(surf.slab)return {mu:1.03,roll:1.1,bump:.0007,soft:0,type:'slab',label:'رصيف',track:0};
 const gh=groundHeight(x,z);
 if(beachAmount(x,z,gh)>.4)return {mu:.50,roll:8.6,bump:.015,soft:12.5,type:'sand',label:'رمل',dust:'sand',track:1};
 const ri=riverInfo(x,z);
 if(ri.d<ri.half+ri.bank*.55)return {mu:.57,roll:6.5,bump:.011,soft:5.0,type:'grass',label:'عشب رطب',dust:'mud',track:1};
 return {mu:.66,roll:4.8,bump:.009,soft:3.8,type:'grass',label:'عشب',dust:'grass',track:1};
}
// Airborne integration: ballistic vertical motion lives in updateVehicle; this handles horizontal travel,
// reduced air drag, light collision reflection and keeping the vehicle inside the world while it flies.
function stepAirborne(h,thr,brk,driftKey,steerIn){
 const isBike=vehicleMode==='bike',V=isBike?BIKE_VEH:VEH;
 let fx=Math.sin(car.yaw),fz=Math.cos(car.yaw),rx=Math.cos(car.yaw),rz=-Math.sin(car.yaw);
 let vf=car.vx*fx+car.vz*fz,vl=car.vx*rx+car.vz*rz;
 vf+=(-V.dragK*vf*Math.abs(vf)/V.mass)*h;
 vl*=Math.exp(-h*.22);
 car.yaw=car.yaw+car.yawRate*h;
 fx=Math.sin(car.yaw);fz=Math.cos(car.yaw);rx=Math.cos(car.yaw);rz=-Math.sin(car.yaw);
 car.vx=fx*vf+rx*vl;car.vz=fz*vf+rz*vl;
 car.speedF=vf;car.speedR=vl;car.slip=vl;car.slipAngle=Math.atan2(vl,Math.max(Math.abs(vf),1.2));
 car.aLong*=Math.exp(-h*2);car.aLat*=Math.exp(-h*2);
 car.wheelSlip*=Math.exp(-h*5);car.longSlip*=Math.exp(-h*5);car.driftAmount*=Math.exp(-h*3);
 car.absActive=false;car.tcsActive=false;car.handbrake=0;
 let nx=car.x+car.vx*h,nz=car.z+car.vz*h;
 const bodyPts=isBike?BIKE_PTS:CAR_PTS,bodyR=isBike?BIKE_RADIUS:CAR_RADIUS;
 for(const [pLat,pLon] of bodyPts){
  const cx=nx+fx*pLon+rx*pLat,cz=nz+fz*pLon+rz*pLat;
  for(const c of (activeMapId==='la'&&LA?LA.colliders:colliders)){
   const ddx0=c.x-nx,ddz0=c.z-nz;if(ddx0*ddx0+ddz0*ddz0>150)continue;
   let nX=0,nZ=0,pen=0;
   if(c.type==='circle'){
    const ddx=cx-c.x,ddz=cz-c.z,d=Math.hypot(ddx,ddz),min=bodyR+c.r;
    if(d<min){if(d>1e-4){nX=ddx/d;nZ=ddz/d;}else{nX=-fx;nZ=-fz;}pen=min-d;}
   }else{
    const cr=Math.cos(c.rot||0),sr=Math.sin(c.rot||0);
    const ddx=cx-c.x,ddz=cz-c.z;
    const lx=clamp(ddx*cr-ddz*sr,-c.hw,c.hw),lz=clamp(ddx*sr+ddz*cr,-c.hd,c.hd);
    const qx=c.x+lx*cr+lz*sr,qz=c.z-lx*sr+lz*cr;
    const ex=cx-qx,ez=cz-qz,d=Math.hypot(ex,ez);
    if(d<bodyR){if(d>1e-4){nX=ex/d;nZ=ez/d;pen=bodyR-d;}else{nX=-fx;nZ=-fz;pen=.1;}}
   }
   if(pen>0){
    nx+=nX*pen;nz+=nZ*pen;
    const vn=car.vx*nX+car.vz*nZ;
    if(vn<0){
     const j=-1.18*vn;
     car.vx+=j*nX;car.vz+=j*nZ;
     car.yawRate=clamp(car.yawRate+(rand()-.5)*1.6,-3.4,3.4);
     car.airRollVel+=clamp((rand()-.5)*2.2,-2,2);
     car.airPitchVel+=clamp((rand()-.5)*1.2,-1.4,1.4);
     if(-vn>3){car.shake=Math.min(1.1,car.shake+clamp(-vn*.035,0,.35));if(typeof playImpactSound==='function'&&-vn>5)playImpactSound(Math.min(-vn,8));stepImpact=Math.max(stepImpact,-vn*.7);}
    }
   }
  }
 }
 let blockedAir=false;
 if(activeMapId==='la'&&LA&&LA.outOfBounds(nx,nz))blockedAir=true;
 if(groundHeight(nx,nz)<seaLevel-.9&&car.y<seaLevel+1.2)blockedAir=true;
 if(blockedAir){nx=car.x;nz=car.z;car.vx*=-.22;car.vz*=-.22;car.yawRate*=.5;car.airRollVel*=.4;}
 car.x=nx;car.z=nz;
}
function stepVehicle(h,thr,brk,driftKey,steerIn){
 const V=vehicleMode==='bike'?BIKE_VEH:VEH;
 const isBike=vehicleMode==='bike';
 let fx=Math.sin(car.yaw),fz=Math.cos(car.yaw),rx=Math.cos(car.yaw),rz=-Math.sin(car.yaw);
 let vf=car.vx*fx+car.vz*fz,vl=car.vx*rx+car.vz*rz;
 const speed=Math.hypot(vf,vl),aspeed=Math.abs(vf);
 const surf=surfaceInfo(car.x,car.z,car.y);
 const ginfo=surfaceGrip(surf,car.x,car.z);
 // hillside physics: gravity pulls along the local terrain plane and steep/loose slopes shed grip
 const slopeF=clamp(car.slopeF||0,-1.6,1.6),slopeR=clamp(car.slopeR||0,-1.6,1.6);
 const slopeMag=Math.hypot(slopeF,slopeR);
 const offRoadNow=!surf.onRoad&&!surf.slab;
 const steep=clamp((slopeMag-.16)/.78,0,1);
 // loose hillsides shed a little grip, but tread and AWD still find purchase to climb canyon trails
 const slopeGrip=1-(offRoadNow?.14:.08)*steep;
 // surface pick-up: when crossing onto grass, sand or a wet patch the tyres blend to the new
 // friction level over a fraction of a second instead of snapping between mu values.
 car.surfMu+=(ginfo.mu-car.surfMu)*Math.min(1,h*7);
 // tyre thermal window: cold rubber is a touch slippery, optimal temperature peaks grip,
 // sustained wheelspin / drifting overheats the tread and makes it greasy until it cools.
 const tt=clamp(car.tireTemp||0,0,1.2);
 const tempGrip=tt<.42?.94+.068*(tt/.42):tt<.72?1.008+.025*((tt-.42)/.30):Math.max(.91,1.033-.155*((tt-.72)/.48));
 car.surfaceTempGrip=tempGrip;
 const mu=car.surfMu*slopeGrip*tempGrip;
 // forward component of gravity along the chassis (positive = facing downhill)
 const gradeF=-slopeF/Math.sqrt(1+slopeF*slopeF);
 const descending=clamp(gradeF*Math.sign(vf||1),0,.75);
 car.slopeGrip=slopeGrip;
 // Slight front-biased understeer balance (front axle steers, rear axle puts power down).
 const FRONT_GRIP=.97,REAR_GRIP=1.03;
 car.onRoad=!!(surf.onRoad&&surf.dirt!==true);car.onDirt=!!surf.dirt;
 car.offRoad=offRoadNow;car.onGrass=!car.onRoad&&ginfo.type==='grass';car.onSand=ginfo.type==='sand';
 car.surfaceGrip=mu;car.surfaceType=ginfo.type;car.surfaceLabel=ginfo.label||'أسفلت';car.surfaceTrack=ginfo.track||0;car.surfaceDust=ginfo.dust||'';
 car.sinkage+=((car.offRoad?1:0)-car.sinkage)*Math.min(1,h*3.5);
 const bikeWheelieKey=isBike&&driftKey&&thr>.35&&vf>2;
 const handbrake=driftKey&&!bikeWheelieKey?1:0;car.handbrake=handbrake;
 // ---- steering angle: speed-sensitive lock, opening up to full lock for counter-steer while drifting ----
 const slipAbs=Math.abs(car.slipAngle||0);
 const driftAssist=clamp((driftKey?1:0)+smoothstep(.07,.22,slipAbs),0,1);
 const gripAngle=Math.atan(V.wheelbase*mu*V.g*1.08/Math.max(aspeed*aspeed,6));
 let steerLock=Math.min(V.maxSteerLow,mix(Math.max(V.maxSteerHigh,gripAngle*1.12),V.maxSteerLow,driftAssist));
 if(isBike&&car.wheelie>.10)steerLock*=1-clamp(car.wheelie/.55,0,1)*.34;
 const steerTarget=car.steer*steerLock;
 car.steerAngle+=(steerTarget-car.steerAngle)*Math.min(1,h*(driftAssist>.5?13:10));
 // loose ground tugs the front wheels along ruts — subtle bump-steer on grass, sand & dirt
 const rutPull=car.offRoad?clamp(aspeed/7,0,1)*(Math.sin(car.x*.83+car.z*1.17)*.0075+Math.sin(car.z*.37-car.x*.29)*.0035):0;
 const delta=car.steerAngle+rutPull;
 // ---- gear selection & auto shift ----
 if(car.shiftTimer>0)car.shiftTimer=Math.max(0,car.shiftTimer-h);
 if(car.gear===-1){
  if(thr&&!brk&&car.speedF>=-0.6&&car.shiftTimer<=0){car.gear=1;car.shiftTimer=isBike?.10:.24;}
  car.revTimer=0;
 }else if(brk&&!thr&&car.speedF<=0.55&&car.shiftTimer<=0){
  // brief brake-hold before reverse engages so slowing to a stop on a hill does not lurch backwards
  car.revTimer=(car.revTimer||0)+h;
  if(car.revTimer>.24){car.gear=-1;car.shiftTimer=isBike?.16:.28;car.revTimer=0;}
 }else car.revTimer=0;
 let driveIn=0,brakeIn=0;
 if(car.gear===-1){driveIn=brk?1:0;brakeIn=(thr&&!brk)?1:0;}
 else{driveIn=thr?1:0;brakeIn=brk?1:0;}
 const ratio=car.gear===-1?-V.reverse:V.gears[car.gear-1];
 const totalRatio=ratio*V.finalDrive;
 const absRatio=Math.abs(totalRatio);
 const wheelRpm=aspeed/V.wheelRadius*60/(2*Math.PI)*absRatio;
 // engine speed follows drivetrain with clutch slip at launch / lag on shifts
 let targetRpm;
 if(car.gear===-1){
  targetRpm=V.idleRpm+Math.min(1,aspeed/V.maxReverse)*(V.redline-V.idleRpm)*.80+(driveIn?320:0);
 }else{
  const launch=car.gear===1?driveIn*(1-smoothstep(0,isBike?13:9,aspeed))*(isBike?3100:1450):0;
  targetRpm=Math.max(V.idleRpm+(driveIn?(isBike?180:110):0),wheelRpm,V.idleRpm+launch);
 }
 if(car.shiftTimer>0&&car.gear>0)targetRpm=Math.max(V.idleRpm,wheelRpm*.98);
 if(driveIn>.2)targetRpm+=clamp(car.wheelSlip||0,0,1.4)*(isBike?1400:820);
 car.rpm+=(targetRpm-car.rpm)*Math.min(1,h*(isBike?(car.shiftTimer>0?17:14):(car.shiftTimer>0?10.5:9.0)));
 car.rpm=clamp(car.rpm,V.idleRpm,V.redline+450);
 if(car.shiftTimer<=0&&car.gear>0){
  const lowerRpmFor=g=>aspeed/V.wheelRadius*60/(2*Math.PI)*V.gears[g-1]*V.finalDrive;
  if(car.rpm>V.upshiftRpm&&car.gear<V.gears.length&&driveIn>.05){car.gear++;car.shiftTimer=isBike?.085:.19;}
  else if(car.gear>1&&(car.rpm<V.downshiftRpm||(driveIn>.82&&car.rpm<V.redline*.45)||(driveIn<.06&&descending>.12&&car.rpm<V.redline*.47))&&lowerRpmFor(car.gear-1)<V.upshiftRpm*.97){car.gear--;car.shiftTimer=isBike?.07:.15;}
 }
 // ---- engine torque, drive force & engine braking ----
 const torqueFn=isBike?bikeTorque:engineTorque;
 const torque=torqueFn(car.rpm)*driveIn;
 const cut=car.shiftTimer>0?.08:1;
 let driveForce=torque*totalRatio*V.efficiency/V.wheelRadius*cut;
 // low-range torque multiplication for trail work — lets the car pull cleanly up steep loose grades
 const trailLow=offRoadNow?1+.26*(1-smoothstep(3,18,aspeed)):1;
 driveForce*=trailLow;
 if(car.gear>0&&vf>V.maxSpeed)driveForce=Math.min(0,driveForce);
 if(car.gear===-1&&vf<-V.maxReverse)driveForce=Math.max(0,driveForce);
 // engine braking is boosted on descents so the car stays composed on long hill drops
 if(driveIn<.05&&aspeed>.6)driveForce-=Math.sign(vf)*torqueFn(car.rpm)*(isBike?.075:.115)*absRatio*V.efficiency/V.wheelRadius*(1+descending*2.35);
 if(isBike&&car.wheelie>.08)driveForce*=1-clamp(car.wheelie/.62,0,1)*.22;
 // ---- vertical loads: static + aerodynamic downforce + longitudinal weight transfer ----
 const mg=V.mass*V.g,L=V.wheelbase;
 const downforce=V.downforceK*aspeed*aspeed; // plants the car at speed like a real GT
 let Fzf=mg*V.lr/L-V.mass*car.aLong*V.cgHeight/L+downforce*.44;
 let Fzr=mg*V.lf/L+V.mass*car.aLong*V.cgHeight/L+downforce*.56;
 Fzf=clamp(Fzf,mg*.14,mg*.86+downforce*.5);Fzr=clamp(Fzr,mg*.14,mg*.86+downforce*.5);
 // tyre load sensitivity: grip is slightly sub-linear with load, so weight transfer makes the
 // outside tyre work harder while the light inside tyre gives up earlier — this is what gives
 // the car its weighty, progressive breakaway instead of infinite arcade grip.
 const refF=mg*V.lr/L,refR=mg*V.lf/L;
 // lateral load transfer: weight rolls onto the outside tyres as lateral g builds. Because tyre
 // grip is load-sensitive, the loaded outside gains less than the light inside loses, so each
 // axle sheds a little total grip — more at the front (stiffer roll bar) for a progressive slide.
 const latTr=isBike?0:V.mass*Math.abs(car.aLat)*V.cgHeight/Math.max(V.track,1);
 const latF=clamp(latTr*.54/refF,0,.62),latR=clamp(latTr*.46/refR,0,.62);
 const muF=mu*FRONT_GRIP*(1-V.loadSens*clamp(Fzf/refF-1,-.55,.8))*(1-V.loadSens*latF*latF*1.9);
 const muR=mu*REAR_GRIP*(1-V.loadSens*clamp(Fzr/refR-1,-.55,.8))*(1-V.loadSens*latR*latR*1.9);
 // ---- brakes, ABS & handbrake ----
 // brake thermal model: repeated hard stops heat the discs and slightly fade line pressure,
 // while airflow at speed cools them back down
 const brakeHeat=(brakeIn>0?brakeIn*aspeed:0)*.012;
 car.brakeTemp=clamp((car.brakeTemp||0)+(brakeHeat-(.10+aspeed*.03)*(car.brakeTemp||0))*h,0,1);
 const brakeFade=1-.16*car.brakeTemp;
 let FxBf=0,FxBr=0;car.absActive=false;
 if(brakeIn>0&&aspeed>.15){
  // electronic brake distribution: front share tracks the current axle loads, moving forward under
  // braking and on descents so the car stays straight and uses all available grip
  const bf=brakeIn*V.brakeForce*brakeFade,frontShare=isBike?clamp(Fzf/(Fzf+Fzr)*(1.6+descending*.35),.70,.88):clamp(Fzf/(Fzf+Fzr)*(1.12+descending*.30),.56,.78),wantF=bf*frontShare,wantR=bf*(1-frontShare);
  // ABS: when requested brake torque would lock a tyre, pulse line pressure so the front keeps steering
  car.absActive=brakeIn>.55&&aspeed>4.5&&(wantF>muF*Fzf*.92||wantR>muR*Fzr*.92);
  if(car.absActive){
   car.absPhase=(car.absPhase||0)+h*58;
   const mod=.9+.1*Math.sin(car.absPhase*2.3);
   FxBf=-Math.sign(vf)*Math.min(wantF*mod,muF*Fzf*.95);
   FxBr=-Math.sign(vf)*Math.min(wantR*mod,muR*Fzr*.93);
  }else{
   FxBf=-Math.sign(vf)*Math.min(wantF,muF*Fzf*.98);
   FxBr=-Math.sign(vf)*Math.min(wantR,muR*Fzr*.98);
  }
 }
 let FxHand=0;
 if(handbrake&&aspeed>.4)FxHand=-Math.sign(vf)*Math.min(V.handbrakeForce,muR*Fzr*.72);
 // ---- rear traction limit / wheelspin (stability control trims torque under cornering & slides unless drifting) ----
 // Slight front-biased understeer balance (front axle does the steering, rear axle puts power down).
 const rearGripMul=handbrake?(isBike?.55:.44):(driftKey&&!isBike?.87:mix(1,isBike?.98:.95,smoothstep(.16,.5,slipAbs)));
 // low-grip terrain sends some torque forward like an AWD system so loose hills stay climbable;
 // sealed asphalt keeps the rear-biased balance that makes power-on drifts work
 const frontAssist=isBike?0:(car.offRoad?.85:.18);
 const drivenLoad=Fzr+Fzf*frontAssist;
 const maxRearTrac=muR*drivenLoad*(handbrake?.9:.97);
 const cornering=smoothstep(.03,.16,Math.abs(delta))*smoothstep(3,16,aspeed);
 const slide=smoothstep(.045,.19,slipAbs);
 const yawTarget=vf*Math.tan(delta)/V.wheelbase;
 const yawErr=Math.abs(car.yawRate-yawTarget);
 // Stability control steps aside when the driver is holding a slide on throttle or counter-steering,
 // so drift entry (handbrake / Scandinavian flick) and throttle-on drifts stay controllable.
 const counter=(-Math.sign(car.slipAngle||0)*steerIn)>.25;
 let tcCut=(driftKey&&!isBike)?0:clamp(.42*cornering+.64*slide+.24*smoothstep(.18,.6,yawErr)+.30*clamp(car.wheelSlip||0,0,1.2),0,.90);
 if(isBike)tcCut*=.55;
 if(slide>.22&&thr>.35&&counter)tcCut*=.35;
 const driveForceEff=driveForce*(1-tcCut);
 let FxRdrive=clamp(driveForceEff,-maxRearTrac,maxRearTrac);
 let spinExcess=0;
 if(Math.abs(driveForceEff)>maxRearTrac){
  spinExcess=clamp((Math.abs(driveForceEff)-maxRearTrac)/Math.max(maxRearTrac,400),0,1.5);
  if(driftKey&&driveIn>.2)FxRdrive=Math.sign(driveForceEff)*maxRearTrac*(1+.10*Math.min(1,spinExcess));
  else FxRdrive=Math.sign(driveForceEff)*maxRearTrac;
 }
 car.wheelSlip+=(spinExcess-car.wheelSlip)*Math.min(1,h*12);
 // combined longitudinal slip estimate (drive wheelspin + brake lock + handbrake lock) used by
 // traction effects, judder, audio and tyre heating
 car.longSlip=clamp(spinExcess*.55+(brakeIn>.85&&aspeed>5?(car.absActive?.22:mu*.18):0)+(handbrake&&aspeed>3?.35:0),0,1.6);
 car.tcsActive=driveIn>.25&&(spinExcess>.02||tcCut>.3)&&!(driftKey&&driveIn>.2);
 const FxF=FxBf;
 const FxR=FxRdrive+FxBr+FxHand;
 // ---- lateral tyre forces from slip angles ----
 const vDen=Math.max(aspeed,1.1);
 const alphaF=(vl+car.yawRate*V.lf-vf*delta)/vDen;
 const alphaR=(vl-car.yawRate*V.lr)/vDen;
 const latCapF=Math.sqrt(Math.max(0,(muF*Fzf)**2-FxF*FxF));
 const latCapR=Math.sqrt(Math.max(0,(muR*Fzr*rearGripMul)**2-(FxR*.82)**2));
 const fade=clamp(speed/1.5,0,1);
 const FyF=clamp(-muF*Fzf*tireLateralCurve(alphaF),-latCapF,latCapF)*fade;
 const FyR=clamp(-muR*Fzr*rearGripMul*tireLateralCurve(alphaR),-latCapR,latCapR)*fade;
 // tyre thermal model: tread heats with cornering/braking slip and drive wheelspin, then cools in
 // airflow. Normal road driving settles in the optimal window; sustained slides overheat the rubber.
 {
  const slipPower=(Math.abs(alphaF*FyF)+Math.abs(alphaR*FyR)+Math.abs(alphaR*FxRdrive*.35))*speed;
  const heatIn=slipPower*3.8e-5+clamp(car.wheelSlip||0,0,1.5)*aspeed*.007+aspeed*.0035;
  const cool=(.055+aspeed*.011)*clamp(car.tireTemp||0,0,1.2);
  car.tireTemp=clamp((car.tireTemp||0)+(heatIn*(1.3-(car.tireTemp||0))-cool+.018)*h,0,1.2);
 }
 // ---- yaw dynamics + stability assist (off while drifting or right after an impact so collisions can deflect the car) ----
 let Mz=V.lf*FyF*Math.cos(delta)-V.lr*FyR;
 // aerodynamic yaw damping + weathervane stability: air loads grow with speed², gently resisting
 // rapid rotation so fast sweepers feel planted without dulling low-speed rotation
 const aeroDamp=V.yawInertia*(isBike?.72:.46)*smoothstep(14,52,speed)*(smoothstep(20,60,speed)*.5+.5);
 Mz-=car.yawRate*aeroDamp;
 const yawAssistOn=isBike?!handbrake:!driftKey;
 if(yawAssistOn&&vf>2.5&&speed>3){
  const assist=mix(1,.10,clamp(car.hitTimer/.24,0,1));
  const gripMax=mu*V.g*(isBike?.96:.90);
  const maxYaw=gripMax/Math.max(speed,5);
  let target=vf*Math.tan(delta)/V.wheelbase;
  target=clamp(target,-maxYaw,maxYaw)*mix(1,isBike?.94:.9,smoothstep(6,50,speed));
  Mz+=V.yawInertia*(target-car.yawRate)*(isBike?9.2:2.85)*assist;
  const beta=Math.atan2(vl,Math.max(vf,2));
  const betaLim=isBike?.072:.058;
  if(vf>4&&Math.abs(beta)>betaLim)Mz+=Math.sign(beta)*V.yawInertia*Math.min(1.6,Math.abs(beta)-betaLim)*(isBike?8.5:2.7)*assist;
 }
 // ---- aerodynamic drag, cornering scrub & rolling resistance ----
 const FxDrag=-V.dragK*vf*Math.abs(vf);
 // rolling resistance rises slightly with speed (tyre hysteresis + bearing drag)
 const FxRoll=aspeed>.12?-Math.sign(vf)*(V.rollRes*mg*ginfo.roll*(1+aspeed*.0022)+aspeed*.55):0;
 // tyre scrub: sliding the front/rear contact patches sideways bleeds speed like real slip angles do
 const scrub=(Math.abs(alphaF)*Math.abs(FyF)+Math.abs(alphaR)*Math.abs(FyR))*.5;
 const FxScrub=aspeed>.5?-Math.sign(vf)*Math.min(scrub,mg*.45):0;
 // soft ground (grass, sand, mud): speed-squared sinkage drag caps off-road top speed naturally
 const FxSoft=(ginfo.soft&&aspeed>.4)?-Math.sign(vf)*ginfo.soft*vf*vf*(1+car.wheelSlip*.55+car.sinkage*.25):0;
 // downhill pull along both axes of the chassis frame (makes hills feel heavy and lets steep banks slide)
 const sinSlopeF=-slopeF/Math.sqrt(1+slopeF*slopeF),sinSlopeR=-slopeR/Math.sqrt(1+slopeR*slopeR);
 const FxSlope=V.mass*V.g*sinSlopeF;
 const FySlope=V.mass*V.g*sinSlopeR;
 const FxTotal=FxF+FxR+FxDrag+FxRoll+FxScrub+FxSoft+FxSlope;
 const FyTotal=FyF+FyR+FySlope;
 // ---- integrate local velocities in the rotating body frame ----
 vf+=(FxTotal/V.mass+car.yawRate*vl)*h;
 vl+=(FyTotal/V.mass-car.yawRate*vf)*h;
 car.yawRate=clamp(car.yawRate+(Mz/V.yawInertia)*h,-3.4,3.4);
 car.aLong+=(FxTotal/V.mass-car.aLong)*Math.min(1,h*7);
 car.aLat+=(FyTotal/V.mass-car.aLat)*Math.min(1,h*9);
 car.brakeHard=brakeIn>.7&&aspeed>6?1:0;
 // static friction / driveline hold a parked car on moderate grades; brakes or handbrake hold it on steep ones
 if(Math.hypot(vf,vl)<.35&&!driveIn&&(brakeIn>.05||handbrake||slopeMag<.34)){vf=0;vl=0;car.yawRate*=.55;}
 vf=clamp(vf,-V.maxReverse-.5,V.maxSpeed+1.5);
 car.yaw+=car.yawRate*h;
 fx=Math.sin(car.yaw);fz=Math.cos(car.yaw);rx=Math.cos(car.yaw);rz=-Math.sin(car.yaw);
 car.vx=fx*vf+rx*vl;car.vz=fz*vf+rz*vl;
 car.speedF=vf;car.speedR=vl;car.slip=vl;
 car.slipAngle=Math.atan2(vl,Math.max(aspeed,1.2));
 car.slipF=alphaF;car.slipR=alphaR;
 car.driftAmount=smoothstep(.11,.34,Math.abs(alphaR))*smoothstep(3,9,aspeed);
 // ---- move & resolve static collisions with real impulses (4-corner body so glancing hits deflect & spin the car) ----
 let nx=car.x+car.vx*h,nz=car.z+car.vz*h;
 let hit=false,impact=0,contactX=0,contactZ=0;
 const contacts=[];let pushX=0,pushZ=0,maxPen=0;
 const bodyPts=isBike?BIKE_PTS:CAR_PTS,bodyR=isBike?BIKE_RADIUS:CAR_RADIUS;
 for(const [pLat,pLon] of bodyPts){
  const cx=nx+fx*pLon+rx*pLat,cz=nz+fz*pLon+rz*pLat,R=bodyR;
  for(const c of (activeMapId==='la'&&LA?LA.colliders:colliders)){
   const ddx0=c.x-nx,ddz0=c.z-nz;if(ddx0*ddx0+ddz0*ddz0>150)continue;
   let nX=0,nZ=0,pen=0;
   if(c.type==='circle'){
    const ddx=cx-c.x,ddz=cz-c.z,d=Math.hypot(ddx,ddz),min=R+c.r;
    if(d<min){if(d>1e-4){nX=ddx/d;nZ=ddz/d;}else{nX=fx;nZ=fz;}pen=min-d;}
   }else{
    const cr=Math.cos(c.rot||0),sr=Math.sin(c.rot||0);
    const ddx=cx-c.x,ddz=cz-c.z;
    const lx=clamp(ddx*cr-ddz*sr,-c.hw,c.hw),lz=clamp(ddx*sr+ddz*cr,-c.hd,c.hd);
    const qx=c.x+lx*cr+lz*sr,qz=c.z-lx*sr+lz*cr;
    const ex=cx-qx,ez=cz-qz,d=Math.hypot(ex,ez);
    if(d<R){
     if(d>1e-4){nX=ex/d;nZ=ez/d;pen=R-d;}
     else{
      const px=c.hw-Math.abs(lx),pz=c.hd-Math.abs(lz);
      if(px<pz){const sg=lx>=0?1:-1;nX=sg*cr;nZ=-sg*sr;pen=px+R;}
      else{const sg=lz>=0?1:-1;nX=sg*sr;nZ=sg*cr;pen=pz+R;}
     }
    }
   }
   if(pen>0){
    contacts.push({px:cx-nX*R,pz:cz-nZ*R,nX,nZ});
    pushX+=nX*pen;pushZ+=nZ*pen;if(pen>maxPen)maxPen=pen;
   }
  }
 }
 // apply one combined positional correction (so symmetric contacts don't over-push or hide each other)
 if(contacts.length){
  const pl=Math.hypot(pushX,pushZ);
  if(pl>1e-6){const sc=Math.min(1,maxPen*1.25/pl);nx+=pushX*sc;nz+=pushZ*sc;}
  hit=true;
 }
 // group contacts by surface normal into manifolds: symmetric corners share one impulse → no phantom spin
 if(contacts.length){
  const invM=1/V.mass,invI=1/V.yawInertia;
  const mans=[];
  for(const ct of contacts){
   let man=null;
   for(const m of mans)if(m.nX*ct.nX+m.nZ*ct.nZ>.95){man=m;break;}
   if(!man){man={nX:0,nZ:0,pts:[]};mans.push(man);}
   man.pts.push(ct);man.nX+=ct.nX;man.nZ+=ct.nZ;
  }
  const fresh=car.hitTimer<=.05;
  for(const m of mans){
   const nl=Math.hypot(m.nX,m.nZ)||1;m.nX/=nl;m.nZ/=nl;
   let ax=0,az=0;for(const p of m.pts){ax+=p.px;az+=p.pz;}
   m.px=ax/m.pts.length;m.pz=az/m.pts.length;
   m.relX=m.px-nx;m.relZ=m.pz-nz;
   m.rcn=m.relZ*m.nX-m.relX*m.nZ;
   m.denom=invM+m.rcn*m.rcn*invI;
   m.tx=-m.nZ;m.tz=m.nX;
   const vcx=car.vx+car.yawRate*m.relZ,vcz=car.vz-car.yawRate*m.relX;
   m.vn=vcx*m.nX+vcz*m.nZ;m.vt=vcx*m.tx+vcz*m.tz;
   m.e=(fresh&&m.vn<-1.0)?.14:0;
   const im=Math.max(0,-m.vn);
   if(im>1.2)car.hitTimer=Math.max(car.hitTimer,.34);
   if(im>impact){impact=im;contactX=m.px;contactZ=m.pz;}
  }
  for(let it=0;it<8;it++){
   for(const m of mans){
    const vcx=car.vx+car.yawRate*m.relZ,vcz=car.vz-car.yawRate*m.relX;
    const vn=vcx*m.nX+vcz*m.nZ;
    if(vn>=0)continue;
    const j=-(1+m.e)*vn/m.denom;
    const vt=vcx*m.tx+vcz*m.tz;
    // Coulomb-ish friction, weaker than the normal impulse so glancing hits scrape & deflect instead of sticking
    const jt=clamp(-vt/m.denom,-j*.24,j*.24);
    const dvx=(j*m.nX+jt*m.tx)*invM,dvz=(j*m.nZ+jt*m.tz)*invM;
    car.vx+=dvx;car.vz+=dvz;
    car.yawRate=clamp(car.yawRate+(m.relZ*dvx-m.relX*dvz)*V.mass*invI,-3.4,3.4);
    m.e=0;
   }
  }
 }
 if(hit){
  const vf2=car.vx*fx+car.vz*fz,vl2=car.vx*rx+car.vz*rz;
  car.speedF=vf2;car.speedR=vl2;car.slip=vl2;
  car.vx*=.995;car.vz*=.995;
 }
 // hard impacts pop the vehicle into the air with a tumble: convert some collision energy into lift and spin
 if(impact>4.4&&!car.airborne){
  car.airborne=true;car.airTime=0;car.airLaunchSpd=Math.hypot(car.vx,car.vz);
  car.airVy=clamp(impact*(isBike?.62:.56)+(isBike?.4:0),2.4,11);
  const sideV=Math.sign(car.speedR||vl||1)||1;
  car.airPitch=0;car.airRoll=0;
  car.airPitchVel=clamp((rand()-.5)*1.5+impact*(isBike?.10:.065),-2.0,2.0);
  car.airRollVel=clamp(-sideV*impact*(isBike?.16:.11)+(rand()-.5)*1.4,-2.2,2.2);
  car.yVel=0;car.jumpCooldown=0;car.terrainVy=impact*.4;car.y+=.05;
  car.hitLaunch=true;
 }
 if(impact>1.5){
  stepImpact=Math.max(stepImpact,impact);
  car.shake=Math.min(1.1,car.shake+Math.min(.7,impact*.045));
  car.bounceVel-=Math.min(1.6,impact*.055);
  const n=Math.min(16,Math.floor(4+impact*.9));
  for(let i=0;i<n;i++){
   const a=rand()*Math.PI*2,sp=2+rand()*impact*.6;
   spawnParticle(contactX,car.y+.55+rand()*.4,contactZ,Math.cos(a)*sp+car.vx*.3,1.5+rand()*3.5,Math.sin(a)*sp+car.vz*.3,.34+rand()*.34,.24+rand()*.28,1,.72,.3,9,.8,0,.95,{shape:4,rot:rand()*6.283,spin:(rand()-.5)*4});
  }
  // paint flakes, stone chips and tarmac crumbs kicked off the contact point
  const chipCount=Math.min(10,Math.floor(2+impact*.4));
  for(let i=0;i<chipCount;i++){
   const a=rand()*Math.PI*2,sp=1.4+rand()*impact*.55;
   const stone=rand()<.55;
   spawnParticle(contactX+(rand()-.5)*.4,car.y+.35+rand()*.35,contactZ+(rand()-.5)*.4,Math.cos(a)*sp+car.vx*.32,1.6+rand()*3.2,Math.sin(a)*sp+car.vz*.32,
    stone?.08+rand()*.08:.07+rand()*.06,.55+rand()*.5,
    stone?.42+rand()*.1:.62+rand()*.12,stone?.4+rand()*.08:.14+rand()*.05,stone?.36+rand()*.08:.07+rand()*.03,
    11,.35,0,.98,{shape:1,rot:rand()*6.283,spin:(rand()-.5)*11,bounce:.34,floor:car.y});
  }
  for(let i=0;i<4;i++)spawnParticle(contactX,car.y+.6,contactZ,(rand()-.5)*3,1+rand()*2,(rand()-.5)*3,1.0+rand()*.6,.5+rand()*.4,.55,.55,.55,-.4,1.4,2.2,.35,{shape:0});
  if(impact>5&&typeof playImpactSound==='function')playImpactSound(impact);
 }
 // water edge & bridge parapet barrier: projected impulse + tangential scrape (never a dead stop)
 const blocked=(xx,zz)=>{
  if(activeMapId==='la'&&LA&&LA.outOfBounds(xx,zz))return true;
  const q=roadQuery(xx,zz,car.y);
  const rw=q.width||roadWidth;
  const lim=q.bridgeW>.04?rw/2-.62:(q.halfW||rw/2)+.55;
  if(q.dist<lim)return false;
  if(activeMapId==='la'&&LA&&LA.isBlocked(xx,zz,q,car.y))return true;
  return groundHeight(xx,zz)<seaLevel-.16;
 };
 // full-body boundary test: all four fenders must stay on the safe side of sea walls, bridge parapets & map edges
 const blockedPose=(xx,zz)=>{
  if(blocked(xx,zz))return true;
  for(const [pLat,pLon] of bodyPts)if(blocked(xx+fx*pLon+rx*pLat,zz+fz*pLon+rz*pLat))return true;
  return false;
 };
 if(blockedPose(nx,nz)){
  const ox=car.x,oz=car.z;
  // locate the boundary on this substep's move, then average the open directions → smooth inward normal
  let lo=0,hi=1;
  for(let it=0;it<7;it++){const md=(lo+hi)/2;if(blockedPose(ox+(nx-ox)*md,oz+(nz-oz)*md))hi=md;else lo=md;}
  const bx=ox+(nx-ox)*lo,bz=oz+(nz-oz)*lo;
  let nX=0,nZ=0;
  for(let k=0;k<12;k++){
   const a=k*Math.PI/6,ux=Math.cos(a),uz=Math.sin(a);
   if(!blocked(bx+ux*.85,bz+uz*.85)){nX+=ux;nZ+=uz;}
  }
  let nl=Math.hypot(nX,nZ);
  if(nl<1e-3){nX=ox-bx;nZ=oz-bz;nl=Math.hypot(nX,nZ)||1;}
  nX/=nl;nZ/=nl;
  const spd=Math.hypot(car.vx,car.vz);
  const vn=car.vx*nX+car.vz*nZ;
  let impact=0;
  if(vn<0){
   impact=-vn;
   // reflect the normal component (low restitution) and scrape off some tangential speed
   car.vx-=1.14*vn*nX;car.vz-=1.14*vn*nZ;
   const tx=-nZ,tz=nX,vt=car.vx*tx+car.vz*tz;
   const scr=clamp(.05+impact*.02,.05,.26);
   car.vx-=tx*vt*scr;car.vz-=tz*vt*scr;
   // guardrail guides the nose along the tangent while scraping
   const rxx=Math.cos(car.yaw),rzz=-Math.sin(car.yaw);
   const dirX=vt*tx,dirZ=vt*tz;
   const targetYaw=clamp((dirX*rxx+dirZ*rzz)/2.2,-1.4,1.4);
   car.yawRate=mix(car.yawRate,targetYaw,clamp(.16+impact*.025,0,.5))*0.92;
   if(impact>.8)car.hitTimer=Math.max(car.hitTimer,.3);
   if(impact>2.2){car.shake=Math.min(.9,car.shake+Math.min(.45,impact*.035));car.bounceVel-=Math.min(.8,impact*.035);}
   if(impact>4.6&&!car.airborne){
    car.airborne=true;car.airTime=0;car.airLaunchSpd=Math.hypot(car.vx,car.vz);
    car.airVy=clamp(impact*.5,2.2,9.5);
    const latN=nX*rx+nZ*rz;
    car.airPitch=0;car.airRoll=0;
    car.airPitchVel=clamp((rand()-.5)*1.4+impact*.055,-2.0,2.0);
    car.airRollVel=clamp((latN>=0?-1:1)*(.7+impact*.09)+(rand()-.5)*1.2,-2.2,2.2);
    car.yVel=0;car.jumpCooldown=0;car.terrainVy=impact*.4;car.y+=.05;
   }
   if(impact>5.5&&typeof playImpactSound==='function')playImpactSound(Math.min(impact,9));
  }
  // slide along the tangent: project the step onto the barrier tangent, keep it only if the result is valid
  const dxs=nx-bx,dzs=nz-bz,txs=-nZ,tzs=nX;
  const ts=dxs*txs+dzs*tzs;
  let sx2=bx+txs*ts+nX*.03,sz2=bz+tzs*ts+nZ*.03;
  if(blockedPose(sx2,sz2)){sx2=bx+nX*.03;sz2=bz+nZ*.03;}
  if(blockedPose(sx2,sz2)){sx2=ox;sz2=oz;}
  nx=sx2;nz=sz2;
  const qb=roadQuery(bx,bz);
  const rail=qb.bridgeW>.04&&qb.dist>(qb.width||roadWidth)/2-.8;
  if(rail){
   if(impact>1.2){
    const n=Math.min(10,Math.floor(2+impact*.55));
    for(let i=0;i<n;i++)spawnParticle(bx+(rand()-.5)*.5,car.y+car.bounce+.35+rand()*.45,bz+(rand()-.5)*.5,car.vx*.55+(rand()-.5)*4,1.2+rand()*3.2,car.vz*.55+(rand()-.5)*4,.13+rand()*.13,.2+rand()*.28,1,.74,.32,8.5,.7,0,.95,{shape:4,rot:rand()*6.283,spin:(rand()-.5)*5});
    // hot metal flecks that bounce and cool on the deck
    for(let i=0;i<Math.min(4,Math.floor(1+impact*.28));i++)spawnParticle(bx,car.y+.4,bz,car.vx*.4+(rand()-.5)*5,1.4+rand()*2.6,car.vz*.4+(rand()-.5)*5,.055+rand()*.045,.35+rand()*.35,1,.62,.24,12.5,.5,0,.95,{shape:4,rot:rand()*6.283,spin:(rand()-.5)*7,bounce:.3,floor:car.y});
   }
  }else if(spd>4){pendingSpray+=Math.min(12,spd*.62);car.shake=Math.max(car.shake,Math.min(.35,spd*.011));}
 }
 car.x=nx;car.z=nz;
}
function springStep(val,vel,target,k,c,h){
 vel+=((target-val)*k-vel*c)*h;
 return [val+vel*h,vel];
}
let prevGearSm=1,prevThrSm=0,exhaustAcc=0,popCooldown=-99,lastSurfaceToast=-99,lastSuspensionThump=-99,absWasActive=false;
function playBackfireSound(power=1,rpm=0){
 if(!audioCtx||!audio||!soundOn||paused)return;
 try{
  const t=audioCtx.currentTime,p=clamp(power,.25,1.4);
  const r=clamp((rpm||4200)/5200,.55,1.45);
  const pops=Math.random()<(p>.6?.58:.28)?2:1;
  for(let i=0;i<pops;i++){
   const t0=t+i*(.055+Math.random()*.05),v=(i?.58:1)*p;
   // sharp crackle burst from the exhaust tip
   const src=audioCtx.createBufferSource();src.buffer=audio.noiseBuf;src.loop=true;
   const bp=audioCtx.createBiquadFilter();bp.type='bandpass';bp.frequency.value=(480+Math.random()*760)*r;bp.Q.value=.95;
   const hp=audioCtx.createBiquadFilter();hp.type='highpass';hp.frequency.value=220;
   const g=audioCtx.createGain();g.gain.setValueAtTime(.0001,t0);g.gain.exponentialRampToValueAtTime(.24*v,t0+.005);g.gain.exponentialRampToValueAtTime(.0001,t0+.075+Math.random()*.045);
   src.connect(bp);bp.connect(hp);hp.connect(g);g.connect(audio.sfx);src.start(t0,Math.random()*3);src.stop(t0+.15);
   // chesty exhaust thump underneath
   const o=audioCtx.createOscillator();o.type='triangle';o.frequency.setValueAtTime(165+Math.random()*55,t0);o.frequency.exponentialRampToValueAtTime(38,t0+.095);
   const og=audioCtx.createGain();og.gain.setValueAtTime(.0001,t0);og.gain.exponentialRampToValueAtTime(.21*v,t0+.005);og.gain.exponentialRampToValueAtTime(.0001,t0+.14);
   o.connect(og);og.connect(audio.sfx);o.start(t0);o.stop(t0+.14);
  }
 }catch(e){}
}
function spawnExhaust(mode){
 const isBikeEx=vehicleMode==='bike';
 const fx=Math.sin(car.yaw),fz=Math.cos(car.yaw),rx=Math.cos(car.yaw),rz=-Math.sin(car.yaw);
 const tips=isBikeEx?[.30]:(mode==='pop'?[-.53,.40,.53,-.40]:[rand()<.5?-.40:.40]);
 const backOff=isBikeEx?-1.0:-2.33,tipY=isBikeEx?.69:.365;
 for(const ex of tips){
  const wx=car.x+fx*backOff+rx*ex,wz=car.z+fz*backOff+rz*ex,wy=car.y+car.bounce+tipY;
  if(mode==='pop'){
   for(let i=0;i<2;i++)spawnParticle(wx,wy,wz,car.vx*.5-fx*(4+rand()*3.5)+(rand()-.5)*.9,.25+rand()*.55,car.vz*.5-fz*(4+rand()*3.5)+(rand()-.5)*.9,.16+rand()*.14,.09+rand()*.12,1,.56+rand()*.2,.16+rand()*.1,-.15,2.8,.5,.95,{shape:4,rot:rand()*6.283,spin:(rand()-.5)*6});
  }else{
   spawnParticle(wx,wy,wz,car.vx*.35-fx*(1.2+rand()*1.2)+(rand()-.5)*.35,.45+rand()*.45,car.vz*.35-fz*(1.2+rand()*1.2)+(rand()-.5)*.35,.34+rand()*.22,.55+rand()*.35,.34,.35,.36,-.1,1.7,1.6,.16,{shape:0,fadeIn:6});
  }
 }
 if(mode==='pop'){if(isBikeEx)playBikePop(.5+Math.random()*.3,car.rpm);else playBackfireSound();}
}
function updateVehicle(dt,time){
 const isBike=vehicleMode==='bike';
 const V=isBike?BIKE_VEH:VEH;
 const thrRaw=(keys.has('KeyW')||keys.has('ArrowUp')||input.gas)?1:0;
 const brkRaw=(keys.has('KeyS')||keys.has('ArrowDown')||input.brake)?1:0;
 const driftKey=keys.has('Space')||input.drift;
 car.landImpact=0;
 // progressive pedal map: quick sport throttle tip-in, faster brake bite, gentle release
 const thrRate=thrRaw>car.throttle?(isBike?24:15):(isBike?12:8.5);
 const brkRate=brkRaw>car.brake?(isBike?26:20):(isBike?13:10);
 car.throttle+=(thrRaw-car.throttle)*Math.min(1,dt*thrRate);
 car.brake+=(brkRaw-car.brake)*Math.min(1,dt*brkRate);
 if(Math.abs(car.throttle-thrRaw)<.002)car.throttle=thrRaw;
 if(Math.abs(car.brake-brkRaw)<.002)car.brake=brkRaw;
 const thr=car.throttle,brk=car.brake;
 // Positive steer input must rotate the car toward screen-right (negative yaw in three.js): left key → +yaw, right key → −yaw.
 const steerIn=clamp(((keys.has('KeyA')||keys.has('ArrowLeft')||input.left)?1:0)-((keys.has('KeyD')||keys.has('ArrowRight')||input.right)?1:0),-1,1);
 if(car.hitTimer>0)car.hitTimer=Math.max(0,car.hitTimer-dt);
 const fastSteer=driftKey||Math.abs(car.slipAngle)>.08;
 const spdSteer=Math.hypot(car.vx,car.vz);
 // GTA-style steering weight: lock comes in a touch slower at speed, and releasing the key lets
 // caster/kingpin self-centre the front wheels (faster when sliding so counter-steer snaps back cleanly).
 const speedWeight=1-.42*clamp(spdSteer/(isBike?90:58),0,1);
 const steerRate=steerIn!==0?(fastSteer?(isBike?20:16):(isBike?13*speedWeight+3.6:8.4*speedWeight+2.5)):(fastSteer?(isBike?21:17):(isBike?15:12.5));
 car.steer+=(steerIn-car.steer)*Math.min(1,dt*steerRate);
 if(steerIn===0&&!fastSteer&&spdSteer>2)car.steerAngle*=Math.exp(-dt*((isBike?.7:.85)+spdSteer*.032));
 // ---- aerial control: throttle/brake pitch the nose, steering rolls the body, drift + steer spins yaw ----
 if(car.airborne){
  // Modest, damped air authority: throttle pushes the nose down, brake pulls it up, steering banks the body.
  // Rotation is clamped so long jumps and collision launches always stay recoverable for a safe touchdown.
  const pitchCtrl=thrRaw-brkRaw;
  const maxAirPitch=isBike?.58:.48,maxAirRoll=isBike?.56:.42;
  car.airPitchVel=clamp(car.airPitchVel+(pitchCtrl*(isBike?2.6:2.1)-car.airPitchVel*2.4)*dt,-2.0,2.0);
  car.airRollVel=clamp(car.airRollVel+(-steerIn*(isBike?3.6:3.0)-car.airRollVel*2.3)*dt,-2.2,2.2);
  if(driftKey&&steerIn)car.yawRate=clamp(car.yawRate+steerIn*2.4*dt,-3.4,3.4);
  car.airPitch+=car.airPitchVel*dt;
  car.airRoll+=car.airRollVel*dt;
  if(Math.abs(car.airPitch)>maxAirPitch){car.airPitch=clamp(car.airPitch,-maxAirPitch,maxAirPitch);car.airPitchVel*=.35;}
  if(Math.abs(car.airRoll)>maxAirRoll){car.airRoll=clamp(car.airRoll,-maxAirRoll,maxAirRoll);car.airRollVel*=.35;}
 }else{
  const settle=Math.exp(-dt*11);
  car.airPitch*=settle;car.airRoll*=settle;
  car.airPitchVel*=Math.exp(-dt*14);car.airRollVel*=Math.exp(-dt*14);
 }
 stepImpact=0;
 const substeps=Math.min(10,Math.max(1,Math.ceil(dt*180)));
 const h=dt/substeps;
 for(let s=0;s<substeps;s++){
  if(car.airborne)stepAirborne(h,thr,brk,driftKey,steerIn);
  else stepVehicle(h,thr,brk,driftKey,steerIn);
 }
 if(stepImpact>7&&time-lastCrashToast>4500){lastCrashToast=time;showToast('انتبه للطريق!',1500);}
 // vertical placement & terrain attitude: sample all four tyre contact patches on the car's tilted terrain plane.
 // Sampling the actual contact patches (rather than fixed horizontal offsets) keeps every wheel planted on steep
 // canyon roads and hillsides, where the contact points move inward along the slope.
 const surf=surfaceInfo(car.x,car.z,car.y);
 const fx=Math.sin(car.yaw),fz=Math.cos(car.yaw),rx=Math.cos(car.yaw),rz=-Math.sin(car.yaw);
 const cp0=Math.cos(car.pitch),sp0=Math.sin(car.pitch),cr0=Math.cos(car.roll),sr0=Math.sin(car.roll);
 const contactY=(w)=>{
  const x=w.localX,z=w.localZ;
  const lx=cr0*x,lz=sp0*sr0*x+cp0*z;
  return surfaceInfo(car.x+fx*lz+rx*lx,car.z+fz*lz+rz*lx,car.y).y;
 };
 const hFL=contactY(wheels[0]),hFR=contactY(wheels[1]),hRL=contactY(wheels[2]),hRR=contactY(wheels[3]);
 const avgH=(hFL+hFR+hRL+hRR)*.25;
 // ---- vertical dynamics: terrain-following spring on the ground, true ballistic flight in the air ----
 // While grounded the chassis follows the average contact plane with velocity feed-forward. When the road
 // crests/ramps faster than gravity can hold the car down, or the driver triggers a jump, the vehicle leaves
 // the ground and flies a ballistic arc with full pitch/roll rotation until the tyres touch down again.
 if(car.prevAvgH===undefined){car.prevAvgH=avgH;car.terrainVy=0;}
 const rawTerrainVy=dt>1e-5?clamp((avgH-car.prevAvgH)/dt,-24,24):0;
 const prevRaw=car.rawTerrainVyPrev;
 car.prevAvgH=avgH;
 if(car.jumpCooldown>0)car.jumpCooldown=Math.max(0,car.jumpCooldown-dt);
 if(!car.airborne){
  const spdVert=Math.hypot(car.vx,car.vz);
  let wantLaunch=false,launchVy=0;
  if(prevRaw!==undefined&&dt>0&&car.jumpCooldown<=0){
   const drop=prevRaw-rawTerrainVy;
   if(spdVert>8&&prevRaw>1.0&&drop>Math.max(1.3,spdVert*.042)){wantLaunch=true;launchVy=prevRaw*.96+.35;}
   else if(spdVert>16&&prevRaw>2.2&&rawTerrainVy<prevRaw*.35){wantLaunch=true;launchVy=prevRaw*.9+.3;}
  }
  if(jumpQueued&&car.jumpCooldown<=0){
   wantLaunch=true;launchVy=Math.max(launchVy,(isBike?7.6:6.7)+clamp(prevRaw||0,0,2.4)*.35);
  }
  if(wantLaunch){
   car.airborne=true;car.airTime=0;
   car.airVy=clamp(launchVy+Math.max(0,car.yVel)*.35,1.5,15);
   car.airLaunchSpd=spdVert;car.airPitch=0;car.airRoll=0;
   car.airPitchVel=isBike?-1.15:-.52;car.airRollVel=0;
   car.yVel=0;car.terrainVy=rawTerrainVy;car.jumpCooldown=0;
  }
 }
 jumpQueued=false;
 let landBurst=0;
 if(car.airborne){
  car.airTime+=dt;
  car.airVy-=9.81*dt;
  car.y+=car.airVy*dt;
  if(car.y<=avgH&&car.airVy<=0){
   const impact=clamp(-car.airVy,0,22);
   car.y=avgH;car.airborne=false;car.jumpCooldown=.34;car.airVy=0;car.yVel=0;
   car.terrainVy=rawTerrainVy;car.prevAvgH=avgH;
   const wrap=Math.PI*2;
   const ap=((car.airPitch+Math.PI)%wrap+wrap)%wrap-Math.PI;
   const ar=((car.airRoll+Math.PI)%wrap+wrap)%wrap-Math.PI;
   // fold the aerial attitude into the ground pitch/roll so landing hands over to terrain alignment smoothly
   car.pitch=clamp(car.pitch+ap,-1.04,1.04);
   car.roll=clamp(car.roll+ar,-.84,.84);
   car.airPitch=0;car.airRoll=0;car.airPitchVel=0;car.airRollVel=0;
   car.landImpact=impact;landBurst=impact;
   car.bounceVel=clamp(car.bounceVel-impact*.14,-3.4,1.3);
   car.shake=Math.min(1.2,car.shake+clamp(impact*.055,0,.55));
   const scrub=clamp((impact-2)*.013,0,.30);
   car.vx*=1-scrub;car.vz*=1-scrub;
   if(isBike){car.leanVel+=(rand()-.5)*impact*.08;car.wheelieVel-=impact*.45;car.bikeSlide=Math.min(1,car.bikeSlide+impact*.05);}
  }
 }else{
  car.terrainVy+=(rawTerrainVy-car.terrainVy)*Math.min(1,dt*14);
  car.yVel+=((avgH-car.y)*230-(car.yVel-car.terrainVy)*30)*dt;
  car.y+=car.yVel*dt;
  if(car.y<avgH-.13){car.y=avgH-.13;if(car.yVel<0)car.yVel=0;}
  if(car.y>avgH+.13){car.y=avgH+.13;if(car.yVel>0)car.yVel=0;}
 }
 car.rawTerrainVyPrev=rawTerrainVy;
 // terrain gradients along +forward / +right feed gravity, traction loss and the HUD next frame
 const cpC=Math.max(.45,cp0),crC=Math.max(.45,cr0);
 const rawSlopeF=((hFL+hFR)-(hRL+hRR))/(2*cpC*(WHEEL_FRONT_Z-WHEEL_REAR_Z));
 const rawSlopeR=((hFR+hRR)-(hFL+hRL))/(2*crC*(WHEEL_TRACK_HALF*2));
 const slopeBlend=Math.min(1,dt*16);
 if(car.airborne){
  car.slopeF+=(0-car.slopeF)*slopeBlend*.6;car.slopeR+=(0-car.slopeR)*slopeBlend*.6;
 }else{
  car.slopeF+=(clamp(rawSlopeF,-1.25,1.25)-car.slopeF)*slopeBlend;
  car.slopeR+=(clamp(rawSlopeR,-1.25,1.25)-car.slopeR)*slopeBlend;
 }
 // GTA-style hillside stance: the body tracks the actual slope plane, with enough range for LA's canyons
 const pitchT=clamp(-Math.atan2((hFL+hFR)*.5-(hRL+hRR)*.5,cpC*(WHEEL_FRONT_Z-WHEEL_REAR_Z)),-.90,.90);
 const rollT=clamp(Math.atan2((hFR+hRR)*.5-(hFL+hRL)*.5,crC*(WHEEL_TRACK_HALF*2)),-.70,.70);
 if(!car.airborne){
  car.pitch+=(pitchT-car.pitch)*Math.min(1,dt*16);
  car.roll+=(rollT-car.roll)*Math.min(1,dt*16);
 }
 // spring-damper body motion: throttle squat, brake dive, cornering roll and surface bounce.
 // Kept tight and sports-car stiff so the body leans without the fenders ever dropping onto the tyres.
 const rollTarget=clamp(car.aLat*.0074,-.064,.064);
 const pitchTarget=clamp(-car.aLong*.0060,-.044,.044);
 [car.rollDyn,car.rollVel]=springStep(car.rollDyn,car.rollVel,rollTarget,92,13,dt);
 [car.pitchDyn,car.pitchVel]=springStep(car.pitchDyn,car.pitchVel,pitchTarget,86,12.5,dt);
 const spd=Math.hypot(car.vx,car.vz),aspeed=Math.abs(car.speedF);
 const ginfo=surfaceGrip(surf,car.x,car.z);
 const pavedSurf=surf.onRoad&&!surf.dirt;
 const loose=car.offRoad||car.onDirt;
 // ---- motorcycle balance model: hangs into corners like a real bike, wheelies under power,
 // wobbles at walking pace and squirms on loose ground or when the rear starts to slide ----
 if(isBike){
  if(!car.airborne){
   const muNow=ginfo.mu||1;
   const latG=clamp((car.speedF||0)*(car.yawRate||0)/9.81,-1.4,1.4);
   let leanTarget=Math.atan(latG*1.05);
   leanTarget+=steerIn*(1-clamp(spd/10,0,1))*.085+steerIn*clamp(spd/65,0,1)*.04;
   const maxLean=clamp(.63*(.70+.30*clamp(muNow,0,1.15)),.32,.66);
   leanTarget=clamp(leanTarget,-maxLean,maxLean);
   car.bikeSlide=clamp((Math.abs(car.slipR||0)-.085)*2.8+clamp(car.wheelSlip||0,0,1)*.25,0,1);
   car.leanVel+=((leanTarget-car.lean)*(car.bikeSlide>.4?46:62)-car.leanVel*(car.bikeSlide>.4?8.5:10.5))*dt;
   car.lean=clamp(car.lean+car.leanVel*dt,-.86,.86);
   const wob=(1-clamp(spd/7,0,1))*Math.sin(time*9.4)*.032+car.bikeSlide*Math.sin(time*23.7)*.085+Math.abs(car.lean)*.016*Math.sin(time*17.1+1.2);
   car.wheelieWobble+=(wob-car.wheelieWobble)*Math.min(1,dt*10);
   let wheelieTarget=0;
   if(thr>.45&&spd>1.5&&car.gear<=2&&car.gear>0)wheelieTarget=clamp((thr-.45)*(car.gear===1?.23:.10),0,.13);
   const wheelieKey=driftKey&&thr>.35&&spd>2.5;
   if(wheelieKey)wheelieTarget=Math.max(wheelieTarget,clamp(.50+.14*clamp(spd/60,0,1),.42,.62));
   if(brk>.25)wheelieTarget=Math.min(wheelieTarget,-.06*clamp(spd/16,0,1));
   wheelieTarget=clamp(wheelieTarget*(1-clamp(spd/105,0,1)*.72),-.10,.66);
   const wk=wheelieKey?52:40,wc=wheelieKey?7.4:6.6;
   car.wheelieVel+=((wheelieTarget-car.wheelie)*wk-car.wheelieVel*wc)*dt;
   car.wheelie=clamp(car.wheelie+car.wheelieVel*dt,-.16,.72);
  }else{
   car.leanVel+=((-car.lean)*26-car.leanVel*8)*dt;car.lean=clamp(car.lean+car.leanVel*dt,-.86,.86);
   car.wheelieVel+=((-car.wheelie*.3)*18-car.wheelieVel*6)*dt;car.wheelie=clamp(car.wheelie+car.wheelieVel*dt,-.16,.72);
   car.wheelieWobble+=(0-car.wheelieWobble)*Math.min(1,dt*8);
   car.bikeSlide=Math.max(0,car.bikeSlide-dt*2.5);
  }
 }else{
  car.leanVel+=((-car.lean)*40-car.leanVel*11)*dt;car.lean=clamp(car.lean+car.leanVel*dt,-.86,.86);
  car.wheelie*=Math.exp(-dt*12);car.wheelieVel*=Math.exp(-dt*12);car.wheelieWobble*=Math.exp(-dt*10);car.bikeSlide*=Math.exp(-dt*5);
 }
 // engine / drivetrain vibration through the mounts: feeds body buzz and camera tremor
 const rpmNv=clamp((car.rpm||900)/(isBike?BIKE_VEH.redline:7400),0,1),engThr=car.throttle||0;
 const engShake=(.008+.024*rpmNv)*(.55+.45*engThr)+(car.shiftTimer>0?.02:0);
 // gear-change jolt through the driveline + mechanical shift clunk
 if(car.gear!==prevGearSm&&car.gear>0){
  car.bounceVel-=clamp(Math.abs(car.rpm/(isBike?BIKE_VEH.redline:7400)-.55)*(isBike?.10:.16)+.06,.06,.18);
  car.shake=Math.max(car.shake,isBike?.065:.10);
  if(isBike){if(typeof playBikeShiftSound==='function')playBikeShiftSound(car.gear>prevGearSm);}
  else if(typeof playGearShiftSound==='function')playGearShiftSound(car.gear>prevGearSm);
  pulseHaptic(isBike?8:12);
 }
 // per-wheel suspension: the wheel carriers follow the terrain plane, then each corner adds independent
 // spring-damper travel over its own patch, distance-driven micro-relief chatter (so bumps sweep past with speed
 // instead of buzzing in place), bridge expansion joints, wheelspin/ABS judder and landing impulses.
 const totalPitch=car.pitch+car.airPitch,totalRoll=car.roll+car.airRoll;
 wheelRoot.rotation.set(totalPitch,0,totalRoll);
 const cp1=Math.cos(car.pitch),sp1=Math.sin(car.pitch),cr1=Math.cos(car.roll),sr1=Math.sin(car.roll);
 // row 1 of Rx(pitch)*Rz(roll): world-y contribution of local (x, y, z)
 const e1=cp1*sr1,e5=Math.max(.45,cp1*cr1),e9=-sp1;
 const wheelH=[hFL,hFR,hRL,hRR];
 const roughClass=car.onSand?1.15:car.onDirt?.78:(car.onGrass?.9:0);
 let rumbleTarget=0,impactStrength=0,maxJoint=0;
 for(let wi=0;wi<wheels.length;wi++){
  const w=wheels[wi],h=wheelH[wi];
  if(car.airborne){
   // wheels droop to full extension while flying
   w.travelVel=(w.travelVel||0)+((-0.12-w.travel)*170-(w.travelVel||0)*24)*dt;
   w.travel=clamp(w.travel+(w.travelVel||0)*dt,-.22,.15);
   w.lastRel=undefined;w.contact=false;w.vib=w.travel;w.steer.position.y=w.restY+w.vib;
   continue;
  }
  // suspension travel measured along the car's local vertical keeps the tyre contact patch on the ground plane
  const planeOff=((h-car.y)-e1*w.localX-e9*w.localZ)/e5;
  const targetOff=clamp(planeOff,-.20,.14);
  w.travelVel=(w.travelVel||0)+((targetOff-w.travel)*320-(w.travelVel||0)*29)*dt;
  w.travel=clamp(w.travel+(w.travelVel||0)*dt,-.22,.15);
  // rising/falling contact relative to the chassis plane → bump/kerb impulse
  const rel=h-avgH;
  let jump=0;
  if(w.lastRel!==undefined)jump=rel-w.lastRel;
  w.lastRel=rel;
  // deterministic micro-relief that travels under the tyre as the car moves
  w.phase=(w.phase||0)+spd*dt;
  const px=w.localX+car.x*.73,pz=w.localZ+car.z*.61;
  const micro=Math.sin(w.phase*5.7+px*3.1+pz*1.7)*.55+Math.sin(w.phase*11.9-px*2.3+pz*4.1+wi*1.6)*.32+Math.sin(w.phase*23.3+wi*2.4+car.x*1.1)*.13;
  const chatterAmp=loose?clamp(spd/11,0,1.5)*(.011+.017*roughClass):clamp((spd-4)/35,0,1)*(ginfo.type==='bridge'?.0054:.0028);
  let bumpVis=micro*chatterAmp;
  // bridge expansion joints: periodic sharp thump every ~6.5 m
  let jointHit=0;
  if(ginfo.type==='bridge'&&spd>2){
   const jd=(((w.phase+wi*1.63)%6.5)+6.5)%6.5/6.5;
   jointHit=Math.exp(-jd*jd*150)*clamp(spd/26,0,1);
   bumpVis+=jointHit*.028;
  }
  maxJoint=Math.max(maxJoint,jointHit);
  if(loose)rumbleTarget=Math.max(rumbleTarget,clamp(spd/14,0,1.2)*clamp(.45+.4*roughClass,0,1.2));
  else rumbleTarget=Math.max(rumbleTarget,clamp((spd-12)/50,0,1)*(ginfo.type==='bridge'?.5:.16));
  // wheelspin / ABS judder
  const judderAmp=clamp(Math.max(car.wheelSlip||0,car.longSlip||0,car.absActive?.75:0),0,1.4);
  const judder=(spd>2&&(car.wheelSlip>.25||car.longSlip>.2||car.absActive))?Math.sin(w.phase*17.5+wi*2.3)*.013*judderAmp:0;
  const vis=clamp(w.travel+bumpVis+judder,-.22,.15);
  w.vib=vis;w.contact=Math.abs(planeOff-w.travel)<.10;
  w.steer.position.y=w.restY+vis;
  const hit=Math.max(0,jump*1.25)+jointHit*.02;
  if(hit>impactStrength)impactStrength=hit;
 }
 // suspension bottom-out / landing while the sprung body is still catching up with a rise
 if(avgH-car.y>.045&&car.yVel<-.2)impactStrength=Math.max(impactStrength,(avgH-car.y)*.55);
 if(impactStrength>.006&&spd>1.2){
  car.bounceVel=clamp(car.bounceVel-impactStrength*4.4,-2.6,2.6);
  car.shake=Math.max(car.shake,clamp(impactStrength*3.6,0,.30));
  if(impactStrength>.016&&time-lastSuspensionThump>.1){
   lastSuspensionThump=time;
   if(typeof playSuspensionThump==='function')playSuspensionThump(clamp(impactStrength*12,.25,1.1),ginfo.type);
  }
 }else if(maxJoint>.35&&spd>3&&time-lastSuspensionThump>.1){
  lastSuspensionThump=time;car.bounceVel-=maxJoint*.32;car.shake=Math.max(car.shake,maxJoint*.05);
  if(typeof playSuspensionThump==='function')playSuspensionThump(.35,ginfo.type);
 }
 car.wheelImpact+=(impactStrength-car.wheelImpact)*Math.min(1,dt*18);
 car.terrainRumble+=(rumbleTarget-car.terrainRumble)*Math.min(1,dt*8);
 if(loose){
  const rough=clamp(spd/18,0,1)*(car.onDirt?.6:car.onSand?.9:.85);
  const t=time*47+car.x*3.1+car.z*2.7;
  car.bounceVel+=(Math.sin(t)*.55+Math.sin(t*1.9+1.3)*.32)*rough*dt*13.5;
  car.shake=Math.max(car.shake,rough*.085+engShake*.8);
 }else if(pavedSurf&&spd>10){
  // faint chassis tremble from road texture; bridge expansion joints read a little firmer
  const hv=clamp((spd-10)/44,0,1)*(ginfo.type==='bridge'?.95:.42);
  car.bounceVel+=Math.sin(time*43+car.x*1.7+car.z*1.3)*hv*dt*4.8;
  car.shake=Math.max(car.shake,hv*.045+engShake);
 }
 // touchdown burst: dust ring, chassis thump and haptic kick proportional to fall speed
 if(landBurst>1.2){
  const n=Math.min(18,Math.floor(3+landBurst*1.1));
  for(let i=0;i<n;i++){
   const a=rand()*Math.PI*2,r=.25+rand()*.9,sp=1.2+rand()*landBurst*.36;
   spawnParticle(car.x+Math.cos(a)*r,avgH+.08,car.z+Math.sin(a)*r,Math.cos(a)*sp+car.vx*.1,.35+rand()*1.3,Math.sin(a)*sp+car.vz*.1,.55+rand()*.75,.5+rand()*.55,.64+rand()*.14,.58+rand()*.12,.46+rand()*.12,-.05,1.5,3.1,.34,{shape:0,fadeIn:6});
  }
  if(landBurst>3.2&&time-lastSuspensionThump>.08){
   lastSuspensionThump=time;
   if(typeof playSuspensionThump==='function')playSuspensionThump(clamp(landBurst*.13,.35,1.3),surf.type||'asphalt');
  }
  if(landBurst>6)pulseHaptic([20,30,26]);
 }
 if(car.absActive&&spd>4){car.bounceVel+=Math.sin(time*54)*dt*2.4*clamp(spd/25,0,1);car.shake=Math.max(car.shake,.14);}
 if(car.absActive&&!absWasActive)pulseHaptic([8,22,8]);
 absWasActive=!!car.absActive;
 // idle / rev vibration and wheelspin buzz always feed the camera, even standing still
 car.shake=Math.max(car.shake,engShake+clamp(car.wheelSlip||0,0,1)*.075+(car.longSlip>.25?.035:0));
 [car.bounce,car.bounceVel]=springStep(car.bounce,car.bounceVel,0,132,14,dt);
 car.bounce=clamp(car.bounce,-.10,.10);
 // contact shadow softens as the body lifts on its springs and lies flat on the slope
 contactShadowMat.opacity=clamp(.82+car.bounce*2.2,.55,.98);
 // glowing brake discs when the brakes are worked hard
 if(brakeMat.emissive)brakeMat.emissiveIntensity=clamp(((car.brakeTemp||0)-.12)*2.8,0,2.3);
 contactShadowTilt.rotation.x=totalPitch;contactShadowTilt.rotation.z=totalRoll;
 // apply transforms — dynamic lean stays tight so the arches always clear the tyres
 carRoot.position.set(car.x,car.y,car.z);carRoot.rotation.y=car.yaw;
 // high-frequency sprung-body buzz from engine, road texture, wheelspin and ABS
 const vibTarget=(.0014+.0046*rpmNv)*(.55+.45*engThr)+clamp(car.wheelSlip||0,0,1.2)*.0065+clamp(car.longSlip||0,0,1)*.0026+(car.absActive?.0038:0);
 car.vibAmp=(car.vibAmp||0)+(vibTarget-(car.vibAmp||0))*Math.min(1,dt*16);
 const vibY=(Math.sin(time*88.1+car.x*.7)*.62+Math.sin(time*131.7)*.38)*car.vibAmp*1.15;
 const vibX=(Math.sin(time*71.3)*.55+Math.sin(time*109.1+1.7)*.45)*car.vibAmp*.55;
 const vibZ=(Math.cos(time*66.9)*.5+Math.sin(time*97.3+.9)*.5)*car.vibAmp*.45;
 const attClamp=car.airborne?20:2.6;
 tiltGroup.position.set(vibX,clamp(car.bounce*.65,-.03,.03)+vibY,vibZ);
 tiltGroup.rotation.x=clamp(totalPitch+car.pitchDyn+Math.sin(time*97.3)*car.vibAmp*.75,-attClamp,attClamp);
 tiltGroup.rotation.z=clamp(totalRoll+car.rollDyn+Math.sin(time*83.9+1.2)*car.vibAmp*.65,-attClamp,attClamp);
 // motorcycle rig: lifts the nose around the rear contact patch, leans into bends and settles on touchdown
 bikeRoot.visible=isBike;tiltGroup.visible=!isBike;wheelRoot.visible=!isBike;
 if(isBike){
  const wheelieLift=Math.max(0,car.wheelie)*.72;
  bikeRoot.position.set(vibX*.55,wheelieLift+clamp(car.bounce*.6,-.03,.03)+vibY*.55,vibZ*.55);
  bikeRoot.rotation.x=totalPitch-clamp(car.wheelie,-.16,.72)+car.pitchDyn*.55+Math.sin(time*97.3)*car.vibAmp*.7;
  bikeRoot.rotation.z=totalRoll+car.rollDyn*.25;
  bikeLean.rotation.z=-car.lean+car.wheelieWobble+car.rollDyn*.35;
  const stVisual=car.steerAngle*(1.08+clamp(1-Math.hypot(car.vx,car.vz)/22,0,1)*.45);
  for(const bw of bikeWheels){
   bw.spin.rotation.x=bw.front?car.wheelSpin:car.wheelSpinR;
   if(bw.steer)bw.steer.rotation.y=(bw.front?stVisual:0);
  }
 }
 // brake / handbrake lamps brighten with pressure (ABS adds a faint shimmer)
 tailMat.emissiveIntensity=1.35+((car.brake||car.handbrake)?1.75:0)+(car.absActive?.3*Math.abs(Math.sin(time*44)):0);
 // wheels: front roll with road speed, rear roll with drivetrain/wheelspin
 car.wheelSpin+=(car.speedF/V.wheelRadius)*dt;
 // locked rear wheels under handbrake stop spinning; wheelspin shows up as extra rear wheel speed
 const rearWheelV=car.handbrake?0:car.speedF*(1+car.wheelSlip*(car.gear===-1?-1:1)*1.35)-car.speedR*.15;
 car.wheelSpinR+=(rearWheelV/V.wheelRadius)*dt;
 for(const w of wheels){w.spin.rotation.x=w.front?car.wheelSpin:car.wheelSpinR;if(w.front)w.steer.rotation.y=car.steerAngle*V.steerVisualScale;}
 // ===== VFX emission =====
 const paved=surf.onRoad&&!surf.dirt;
 // sporty lock-up / tyre smoke: drifts and handbrake slides, hard launches with wheelspin and ABS stops
 const drifting=paved&&spd>1.2&&((Math.abs(car.slipR)>.16&&spd>4)||((car.wheelSlip||0)>.24)||((car.longSlip||0)>.24)||(driftKey&&!isBike&&spd>7&&Math.abs(car.steerAngle)>.08)||(isBike&&car.handbrake&&spd>6));
 if(drifting){
  smokeAcc+=dt*(26+spd*.55+(car.wheelSlip||0)*38+(car.longSlip||0)*30);
  let guard=0;
  while(smokeAcc>=1&&guard++<8){
   smokeAcc-=1;
   const side=rand()<.5?-1:1;
   const frontLock=!isBike&&(car.brakeHard||car.absActive)&&(car.longSlip||0)>.24&&rand()<.5;
   const zSign=frontLock?1:-1;
   const trackX=isBike?0:side*.86,axleOff=isBike?.72:1.34;
   const wx=car.x+fx*axleOff*zSign+rx*trackX+(rand()-.5)*.32,wz=car.z+fz*axleOff*zSign+rz*trackX+(rand()-.5)*.32;
   const wy=frontLock?(side<0?hFL:hFR):(isBike?avgH+.06:(side<0?hRL:hRR));
   const g=rand();
   const warm=.80+g*.11,cool=.81+g*.12;
   // dense tyre smoke billowing up and trailing behind the car
   spawnParticle(wx,wy+.18+rand()*.22,wz,car.vx*-.18+(rand()-.5)*2.6,.5+rand()*1.9,car.vz*-.18+(rand()-.5)*2.6,.66+rand()*1.05,.85+rand()*1.0,warm,cool,cool+.02,-.08,1.45,2.7,.82,{shape:0,fadeIn:10});
   // shredded rubber granules sprayed off the sliding tyres (visible behind the smoke)
   if(rand()<.62)spawnParticle(wx,wy+.1,wz,car.vx*.25-fx*(2+rand()*3.5)+(rand()-.5)*2.4,.9+rand()*2.2,car.vz*.25-fz*(2+rand()*3.5)+(rand()-.5)*2.4,.08+rand()*.09,.55+rand()*.5,.10,.10,.11,11,.35,0,.95,{shape:1,rot:rand()*6.283,spin:(rand()-.5)*13,bounce:.32,floor:surf.y});
  }
  if((car.driftAmount>.55||(driftKey&&!isBike))&&spd>13&&time-lastDriftToast>9000){lastDriftToast=time;showToast('انجراف مثالي!',1500);pulseHaptic([16,30,24]);}
 }else smokeAcc=0;
 const dustKind=ginfo.dust||'mud',sliding=Math.abs(car.slipR||0)>.16;
 if((car.offRoad||car.onDirt)&&spd>3.0){
  dustAcc+=dt*(4+spd*.4+(sliding?spd*.35:0))*(dustKind==='sand'?1.15:car.onDirt?1.25:1);
  let guard=0;
  while(dustAcc>=1&&guard++<3){
   dustAcc-=1;
   const side=isBike?0:(rand()<.5?-1:1);
   const backOff=isBike?.72:1.3;
   const wx=car.x-fx*backOff+rx*side*.86+(rand()-.5)*.5,wz=car.z-fz*backOff+rz*side*.86+(rand()-.5)*.5;
   const wy=isBike?avgH+.06:(side<0?hRL:hRR);
   const base=dustKind==='sand'?[.86,.78,.6]:dustKind==='grass'?[.7,.66,.47]:dustKind==='water'?[.74,.88,.96]:[.62,.48,.34];
   const jitter=()=>(rand()-.5)*.08;
   const kick=clamp(spd/34,.25,1);
   spawnParticle(wx,wy+.2,wz,car.vx*-.08+(rand()-.5)*1.2-sliding*rx*side*.8,.55+rand()*1.0,car.vz*-.08+(rand()-.5)*1.2-sliding*rz*side*.8,dustKind==='sand'?1.25+rand()*.7:1.0+rand()*.55,.6+rand()*.5,base[0]+jitter(),base[1]+jitter(),base[2]+jitter(),-.1,1.55,2.6,.34,{shape:0,fadeIn:7});
   const gx=car.vx*(.16+rand()*.2)-fx*(1.2+rand()*2.4)*kick+(rand()-.5)*2.2;
   const gz=car.vz*(.16+rand()*.2)-fz*(1.2+rand()*2.4)*kick+(rand()-.5)*2.2;
   if(dustKind==='sand'){
    // individual sand grains & fine pebbles arcing out from under the tyre, bouncing back onto the beach
    const gn=rand()<.7?2:1;
    for(let k=0;k<gn;k++)spawnParticle(wx+(rand()-.5)*.35,wy+.06,wz+(rand()-.5)*.35,gx+(rand()-.5)*1.8,.9+rand()*2.4,gz+(rand()-.5)*1.8,.035+rand()*.055,.42+rand()*.5,.92+rand()*.06,.82+rand()*.07,.6+rand()*.08,10.5,.35,0,.96,{shape:3,rot:rand()*6.283,spin:(rand()-.5)*9,bounce:.24,floor:wy});
    if(rand()<.22)spawnParticle(wx,wy+.08,wz,gx*.8,1.0+rand()*1.8,gz*.8,.075+rand()*.07,.55+rand()*.4,.74+rand()*.08,.64+rand()*.08,.46+rand()*.08,11.5,.35,0,.97,{shape:1,rot:rand()*6.283,spin:(rand()-.5)*10,bounce:.3,floor:wy});
   }else if(dustKind==='grass'){
    // flung grass clippings & clods on meadow / wet bank
    if(rand()<.65){
     spawnParticle(wx,wy+.1,wz,gx*.7+(rand()-.5)*1.4,1.4+rand()*2.2,gz*.7+(rand()-.5)*1.4,.12+rand()*.11,.5+rand()*.45,.28+rand()*.13,.5+rand()*.17,.13+rand()*.06,7.2,.45,0,.96,{shape:2,rot:rand()*6.283,spin:(rand()-.5)*11,bounce:.18,floor:wy});
    }
    if(rand()<.2)spawnParticle(wx,wy+.08,wz,gx*.8,1.2+rand()*1.8,gz*.8,.08+rand()*.08,.5+rand()*.4,.4+rand()*.08,.31+rand()*.07,.2+rand()*.06,10.5,.35,0,.97,{shape:1,rot:rand()*6.283,spin:(rand()-.5)*10,bounce:.28,floor:wy});
   }else{
    // dirt / mud / water bank: stones, clods and mud flecks
    if(rand()<.42)spawnParticle(wx,wy+.08,wz,gx*.85,1.1+rand()*2.1,gz*.85,.075+rand()*.085,.5+rand()*.42,dustKind==='water'?.55+rand()*.12:.42+rand()*.1,dustKind==='water'?.66+rand()*.1:.34+rand()*.08,dustKind==='water'?.56+rand()*.1:.24+rand()*.07,11,.4,0,.97,{shape:1,rot:rand()*6.283,spin:(rand()-.5)*11,bounce:.32,floor:wy});
    if(dustKind==='water'&&rand()<.5)spawnParticle(wx,wy+.1,wz,gx+(rand()-.5)*1.6,1.4+rand()*2.2,gz+(rand()-.5)*1.6,.06+rand()*.07,.45+rand()*.35,.72+rand()*.1,.86+rand()*.08,.94+rand()*.04,9.8,.4,0,.9,{shape:3,bounce:.3,floor:wy});
   }
  }
 }else dustAcc=0;
 // soft-ground ruts pressed into grass & sand behind the tyres
 if((car.offRoad||car.onDirt)&&car.surfaceTrack&&spd>2.2){
  trackDist+=spd*dt;
  if(trackDist>.44){
   trackDist=0;
   const dirX=car.vx/spd,dirZ=car.vz/spd,my=surf.y+.035;
   const backOff=isBike?.72:1.34,halfW=isBike?.085:.15;
   for(const side of isBike?[0]:[-1,1]){
    const wx=car.x-fx*backOff+rx*side*.86,wz=car.z-fz*backOff+rz*side*.86;
    addTrackQuad(wx,my,wz,dirX,dirZ,.78,halfW);
   }
  }
 }else trackDist=0;
 if(paved&&spd>1.5&&(drifting||car.brakeHard||car.handbrake||(car.wheelSlip||0)>.24||(car.longSlip||0)>.24)){
  skidDist+=spd*dt;
  const segStep=clamp(.40-(car.driftAmount||0)*.12,.24,.40);
  if(skidDist>segStep){
   const segLen=clamp(skidDist,.24,.7);
   skidDist=0;
   const dirX=car.vx/spd,dirZ=car.vz/spd;
   const my=surfaceInfo(car.x,car.z,car.y).y+.04;
   const frontMark=!isBike&&(car.brakeHard||car.absActive||(car.longSlip||0)>.30)&&spd>6;
   const backOff=isBike?.72:1.34;
   for(const side of isBike?[0]:[-1,1]){
    const sx=side*.86,wi=side<0?0:1;
    const wx=car.x-fx*backOff+rx*sx,wz=car.z-fz*backOff+rz*sx;
    addSkidContact(wi,wx,wz,dirX,dirZ,segLen,my,isBike?.11:.15);
    // locked front tyres under hard braking / ABS leave their own twin tracks
    if(frontMark){
     const fwx=car.x+fx*1.34+rx*sx,fwz=car.z+fz*1.34+rz*sx;
     addSkidContact(2+wi,fwx,fwz,dirX,dirZ,segLen,my,.14);
    }
   }
   if(!frontMark){skidPrev[2]=null;skidPrev[3]=null;}
  }
 }else{skidDist=0;skidPrev[0]=skidPrev[1]=skidPrev[2]=skidPrev[3]=null;}
 // exhaust puffs under load and a brief flame/crackle on an aggressive upshift or lift-off
 const wasGear=prevGearSm,wasThr=prevThrSm;
 const upshiftPop=car.gear>wasGear&&aspeed>8&&car.rpm>(isBike?10800:5400)&&thr>.5;
 const liftPop=wasThr>.7&&thr<.2&&car.rpm>(isBike?7600:4500)&&aspeed>9;
 if((upshiftPop||liftPop)&&time-popCooldown>1.15){popCooldown=time;spawnExhaust('pop');}
 else if(thr>.35&&spd<10&&!paved){exhaustAcc+=dt*5;if(exhaustAcc>=1){exhaustAcc=0;spawnExhaust('puff');}}
 else exhaustAcc=0;
 prevGearSm=car.gear;prevThrSm=thr;
 // surface feedback toast the first time each loose surface is explored
 if(car.surfaceType!==car._lastSurfType){
  car._lastSurfType=car.surfaceType;
  if(time-lastSurfaceToast>8000){
   if(car.surfaceType==='grass'){lastSurfaceToast=time;showToast('عشب — تماسك أقل وعجلات تنزلق بسهولة',2000);}
   else if(car.surfaceType==='sand'){lastSurfaceToast=time;showToast('رمل — مقاومة عالية وغبار كثيف',2000);}
   else if(car.surfaceType==='water'){lastSurfaceToast=time;showToast('ماء — تماسك شبه معدوم ومقاومة شديدة',2000);}
  }
 }
 if(pendingSpray>0){
  const n=Math.min(20,Math.round(pendingSpray*1.6));
  for(let i=0;i<n;i++){
   const side=rand()<.5?-1:1;
   const wx=car.x+fx*1.9+rx*side*(.5+rand()*.6),wz=car.z+fz*1.9+rz*side*(.5+rand()*.6);
   spawnParticle(wx,seaLevel+.15+rand()*.2,wz,car.vx*.25+rx*side*(1.5+rand()*2.6)+(rand()-.5),3+rand()*4.2,car.vz*.25+rz*side*(1.5+rand()*2.6)+(rand()-.5),.5+rand()*.55,.5+rand()*.35,.78,.92,1.0,9.5,.6,1.1,.85,{shape:0,fadeIn:11});
   for(let k=0;k<2;k++)spawnParticle(wx+(rand()-.5)*.4,seaLevel+.1+rand()*.25,wz+(rand()-.5)*.4,car.vx*.2+rx*side*(1.2+rand()*3.2),2.4+rand()*4.8,car.vz*.2+rz*side*(1.2+rand()*3.2),.05+rand()*.075,.55+rand()*.5,.8+rand()*.12,.92+rand()*.06,1.0,10.5,.35,0,.92,{shape:3,bounce:.16,floor:seaLevel});
  }
  pendingSpray=0;
 }
 // zone notifications
 if(activeMapId==='la'&&LA){
  const zi=LA.zoneAt(car.x,car.z,car.y,surf);
  if(zi.id&&zi.id!==zone.la){zone.la=zi.id;showToast(zi.label,zi.ms||2200);}
 }else{
  const inDT=car.x>DT.x0&&car.x<DT.x1-4&&car.z>DT.z0&&car.z<DT.z1;
  if(inDT&&!zone.dt){zone.dt=true;showToast('وسط المدينة · مدار',3000);}
  else if(!inDT&&zone.dt&&(car.x<DT.x0-6||car.x>DT.x1+6||car.z>DT.z1+14)){zone.dt=false;showToast('طريق الساحل الغربي',2200);}
  const onBridge=surf.q&&surf.onRoad&&!surf.cityStreet&&surf.q.dist<(surf.q.width||roadWidth)/2+.6&&surf.q.bridgeW>.55;
  if(onBridge&&!zone.bridge){zone.bridge=true;showToast('جسر النهر',1700);}
  else if(!onBridge&&zone.bridge&&surf.q&&surf.q.dist>(surf.q.width||roadWidth)/2+4)zone.bridge=false;
 }
}
let lastKmh=-1,lastState='',lastGear='';
function updateHUD(){
 const spd=Math.hypot(car.vx,car.vz),kmh=Math.round(spd*3.6);
 car.speedKmh=kmh;
 if(kmh!==lastKmh){
  lastKmh=kmh;
  if(speedEl)speedEl.textContent=String(kmh).padStart(3,'0');
  if(speedBarEl)speedBarEl.style.width=clamp(kmh/(vehicleMode==='bike'?310:260)*100,0,100).toFixed(1)+'%';
 }
 const gear=car.gear===-1?'R':String(car.gear);
 if(gear!==lastGear&&gearEl){lastGear=gear;gearEl.textContent=gear;}
 const surfNow=paused?null:surfaceInfo(car.x,car.z,car.y);
 if(surfNow){
  const gi=surfaceGrip(surfNow,car.x,car.z),pct=Math.round((car.surfaceGrip||gi.mu)/1.07*100);
  if(car.surfaceLabel!==lastSurfaceShown){
   lastSurfaceShown=car.surfaceLabel;
   if(surfaceNameEl)surfaceNameEl.textContent=car.surfaceLabel;
   if(surfaceHudEl){surfaceHudEl.dataset.surface=gi.type;surfaceHudEl.classList.remove('pulse');void surfaceHudEl.offsetWidth;surfaceHudEl.classList.add('pulse');}
  }
  if(pct!==lastGripShown){lastGripShown=pct;if(surfaceGripEl)surfaceGripEl.textContent='تماسك '+pct+'٪';}
 }
 let state='جاهز للانطلاق';
 if(paused)state='متوقف مؤقتاً';
 else if(car.airborne)state='في الهواء';
 else if(vehicleMode==='bike'&&car.wheelie>.22)state='رفع المقدمة';
 else if(!keys.has('KeyA')&&!keys.has('KeyD')&&!input.left&&!input.right&&spd<.4&&!car.throttle&&!car.brake)state='جاهز للانطلاق';
 else if(car.speedF<-0.6)state='رجوع للخلف';
 else if(vehicleMode==='bike'&&car.bikeSlide>.42&&spd>5)state='انزلاق';
 else if((car.driftAmount>.42||((keys.has('Space')||input.drift)&&vehicleMode!=='bike'&&spd>8))&&spd>6)state='انجراف';
 else if(car.absActive)state='ABS يعمل';
 else if(car.brake&&car.speedF>1)state='فرملة';
 else if(car.tcsActive&&car.throttle)state='تحكم بالجر';
 else if(surfNow&&surfNow.dirt&&spd>3)state='طريق ترابي';
 else if(surfNow&&surfNow.water&&spd>1)state='ماء ضحل';
 else if(surfNow&&!surfNow.onRoad&&!surfNow.slab&&spd>3)state='خارج الطريق';
 else if(car.throttle&&kmh>=(vehicleMode==='bike'?292:245))state='سرعة قصوى';
 else if(car.throttle)state='تسارع';
 else state='انسياب';
 if(state!==lastState&&driveStateEl){lastState=state;driveStateEl.textContent=state;}
}

// ===== Minimap =====
const mapCanvas=document.querySelector('#map');
const mapCtx=mapCanvas?mapCanvas.getContext('2d'):null;
const MAP_S=220,MAP_SCALE=.18,MAP_C=110;
const w2m=(x,z)=>[MAP_C+x*MAP_SCALE,MAP_C+z*MAP_SCALE];
const mapBg=document.createElement('canvas');mapBg.width=MAP_S;mapBg.height=MAP_S;
{
 const g=mapBg.getContext('2d');
 const bg=g.createRadialGradient(MAP_C,MAP_C,10,MAP_C,MAP_C,120);
 bg.addColorStop(0,'#173a47');bg.addColorStop(1,'#0d222b');g.fillStyle=bg;g.fillRect(0,0,MAP_S,MAP_S);
 // island silhouette
 g.save();g.beginPath();g.ellipse(MAP_C,MAP_C,islandRx*MAP_SCALE*1.03,islandRz*MAP_SCALE*1.03,0,0,Math.PI*2);
 g.fillStyle='rgba(214,196,158,.35)';g.fill();
 const ig=g.createRadialGradient(MAP_C-20,MAP_C-20,8,MAP_C,MAP_C,100);
 ig.addColorStop(0,'#6f8a54');ig.addColorStop(.6,'#54704a');ig.addColorStop(1,'#476145');
 g.beginPath();g.ellipse(MAP_C,MAP_C,islandRx*MAP_SCALE*.97,islandRz*MAP_SCALE*.97,0,0,Math.PI*2);g.fillStyle=ig;g.fill();
 // downtown footprint
 const dtp=w2m(DT.x0,DT.z0),dte=w2m(DT.x1,DT.z1);
 g.fillStyle='rgba(120,130,128,.75)';g.fillRect(dtp[0],dtp[1],dte[0]-dtp[0],dte[1]-dtp[1]);
 g.strokeStyle='rgba(230,225,210,.35)';g.lineWidth=.7;
 for(const ew of CITY.ew){const a=w2m(17.5,ew.c),b=w2m(ew.x1||CITY.eastEnd,ew.c);g.beginPath();g.moveTo(a[0],a[1]);g.lineTo(b[0],b[1]);g.stroke();}
 for(const ns of CITY.ns){const a=w2m(ns.c,DT.z0),b=w2m(ns.c,DT.z1);g.beginPath();g.moveTo(a[0],a[1]);g.lineTo(b[0],b[1]);g.stroke();}
 // towers
 for(const c of CITY.cols)for(const r of CITY.rows){
  const m=w2m((c.x0+c.x1)/2,(r.z0+r.z1)/2);
  g.fillStyle='rgba(160,220,238,.92)';g.fillRect(m[0]-1.7,m[1]-1.7,3.4,3.4);
  g.fillStyle='rgba(255,255,255,.5)';g.fillRect(m[0]-1.7,m[1]-1.7,3.4,.9);
 }
 // river
 g.lineJoin='round';g.lineCap='round';
 g.beginPath();let first=true;
 for(const p of riverPts){const m=w2m(p.x,p.z);if(first){g.moveTo(m[0],m[1]);first=false;}else g.lineTo(m[0],m[1]);}
 g.strokeStyle='rgba(68,160,180,.35)';g.lineWidth=11;g.stroke();
 g.strokeStyle='#2f8aa3';g.lineWidth=6.4;g.stroke();
 g.strokeStyle='rgba(150,222,235,.55)';g.lineWidth=1.6;g.stroke();
 // ring road
 g.beginPath();first=true;
 for(let i=0;i<=ROAD_N;i++){const s=ROAD_SAMPLES[i%ROAD_N],m=w2m(s.x,s.z);if(first){g.moveTo(m[0],m[1]);first=false;}else g.lineTo(m[0],m[1]);}
 g.strokeStyle='rgba(30,42,46,.85)';g.lineWidth=5.6;g.stroke();
 g.strokeStyle='#eadcbe';g.lineWidth=3.1;g.stroke();
 // bridges highlight
 for(const sp of BRIDGE_SPANS){
  g.beginPath();let f2=true;
  for(let i=sp.a-2;i<=sp.b+2;i++){const s=RS(i),m=w2m(s.x,s.z);if(f2){g.moveTo(m[0],m[1]);f2=false;}else g.lineTo(m[0],m[1]);}
  g.strokeStyle='#fff4dc';g.lineWidth=4.0;g.stroke();
 }
 g.restore();
}
const islandMinimap={bg:mapBg,w2m};
function drawMinimap(){
 if(!mapCtx)return;
 const mm=activeMapId==='la'&&LA?LA.minimap:islandMinimap;
 mapCtx.clearRect(0,0,MAP_S,MAP_S);
 mapCtx.drawImage(mm.bg,0,0);
 const [px,py]=mm.w2m(car.x,car.z);
 mapCtx.save();mapCtx.translate(px,py);
 const pulse=8+Math.sin(performance.now()*.004)*1.7;
 mapCtx.strokeStyle='rgba(231,210,168,.5)';mapCtx.lineWidth=1.6;mapCtx.beginPath();mapCtx.arc(0,0,pulse,0,Math.PI*2);mapCtx.stroke();
 mapCtx.rotate(Math.PI-car.yaw);
 mapCtx.fillStyle='#f8e6bb';mapCtx.strokeStyle='#14232a';mapCtx.lineWidth=1.8;
 mapCtx.beginPath();mapCtx.moveTo(0,-8.2);mapCtx.lineTo(5.4,6.6);mapCtx.lineTo(0,3.6);mapCtx.lineTo(-5.4,6.6);mapCtx.closePath();mapCtx.fill();mapCtx.stroke();
 mapCtx.restore();
}

// ===== Map switcher: جزيرة السكون ⇄ لوس أنجلوس =====
const MAP_UI={
 island:{
  page:'مَدَار | قيادة حرة',btn:'لوس أنجلوس',locA:'طريق الساحل الغربي',locB:'جزيرة السكون',
  weatherT:'24°',weatherN:'غائم جزئياً',eyebrow:'استكشف على راحتك <i></i>',
  title:'الطريق <em>لك.</em>',text:'لا وجهة، لا توقيت. فقط أنت والطريق المفتوح.',
  metaA:'⌖ &nbsp; ١٢.٨ كم من الساحل',metaB:'وقت مثالي للقيادة',roadT:'الساحل الغربي',roadS:'طريق بانورامي · ١٨ كم',
  switchTitle:'انتقل إلى لوس أنجلوس (M)',enter:'ادخل لوس أنجلوس',enterSub:'خريطة كاملة: من المحيط إلى الداون تاون',
  enterAria:'ادخل خريطة لوس أنجلوس'
 },
 la:{
  page:'مَدَار | لوس أنجلوس',btn:'جزيرة السكون',locA:'لوس أنجلوس، كاليفورنيا',locB:'الخريطة الكاملة',
  weatherT:'26°',weatherN:'مشمس وضباب ساحلي',eyebrow:'مدينة الملائكة بانتظارك <i></i>',
  title:'المدينة <em>لك.</em>',text:'من كرنفال سانتا مونيكا إلى أضواء الداون تاون، ومن هوليوود إلى ميناء لونغ بيتش — الطريق كله أمامك.',
  metaA:'⌖ &nbsp; ٥ طرق سريعة · ١٤٠ كم طرق',metaB:'غروب المحيط الهادئ',roadT:'لوس أنجلوس',roadS:'من المحيط إلى الداون تاون · خريطة كاملة',
  switchTitle:'العودة إلى جزيرة السكون (M)',enter:'عد إلى جزيرة السكون',enterSub:'طريق ساحلي هادئ بلا نهاية',
  enterAria:'العودة إلى جزيرة السكون'
 }
};
const ISLAND_ATMOS={zenith:0x1a5fbe,mid:0x4c8cd8,horizon:0xd4e6f4,ground:0x8fb4ce,sunCol:0xfff0cd,fog:FOG_COLOR,fogDensity:.00050,exposure:1.05,water:0x0f5275,distortion:0.9};
const mapBtnEl=document.querySelector('#mapBtn'),mapBtnLabelEl=document.querySelector('#mapBtnLabel');
const enterMapBtnEl=document.querySelector('#enterMapBtn'),enterMapLabelEl=document.querySelector('#enterMapLabel'),enterMapSubEl=document.querySelector('#enterMapSub');
const mapLoadingEl=document.querySelector('#mapLoading'),mapLoadingTitleEl=document.querySelector('#mapLoadingTitle'),mapLoadingSubEl=document.querySelector('#mapLoadingSub');
function showMapLoading(open,title,sub){
 if(!mapLoadingEl)return;
 if(open){if(title)mapLoadingTitleEl.textContent=title;if(sub)mapLoadingSubEl.textContent=sub;mapLoadingEl.classList.add('open');}
 else mapLoadingEl.classList.remove('open');
 if(enterMapBtnEl){enterMapBtnEl.disabled=!!open;enterMapBtnEl.classList.toggle('is-loading',!!open);}
}
function applyMapUI(id){
 const u=MAP_UI[id];
 const set=(sel,txt)=>{const el=document.querySelector(sel);if(el)el.textContent=txt;};
 document.title=u.page;
 set('#mapBtnLabel',u.btn);set('#locPrimary',u.locA);set('#locSecondary',u.locB);
 set('#weatherTemp',u.weatherT);set('#weatherNote',u.weatherN);
 if(enterMapLabelEl)enterMapLabelEl.textContent=u.enter;
 if(enterMapSubEl)enterMapSubEl.textContent=u.enterSub;
 if(enterMapBtnEl)enterMapBtnEl.setAttribute('aria-label',u.enterAria);
 const eb=document.querySelector('#missionEyebrow');if(eb)eb.innerHTML=u.eyebrow;
 const mt=document.querySelector('#missionTitle');if(mt)mt.innerHTML=u.title;
 set('#missionText',u.text);set('#missionMetaA',u.metaA);set('#missionMetaB',u.metaB);
 set('#roadLabelTitle',u.roadT);set('#roadLabelSub',u.roadS);
 if(mapBtnEl){mapBtnEl.setAttribute('aria-pressed',id==='la'?'true':'false');mapBtnEl.title=u.switchTitle;mapBtnEl.setAttribute('aria-label',u.switchTitle);}
}
// Day / night lighting.  N toggles a smooth dusk transition; every lit window uses the
// façade emissive atlases, street lamps and signs glow, and the sky/IBL dim to blue hour.
let hdriActive=false,nightTarget=0,nightApplied=0,envDimApplied=1;
const NIGHT_COL={
 zenith:0x081226,mid:0x10203f,horizon:0x263859,ground:0x0a1020,sunCol:0x9bb2e2,
 fog:0x101a30,cloudLit:0x253655,cloudShade:0x0b1222
};
const _cA=new THREE.Color(),_cB=new THREE.Color();
function lerpColHex(uniform,dayHex,nightHex,n){
 _cA.setHex(dayHex);_cB.setHex(nightHex);uniform.value.copy(_cA.lerp(_cB,n));
}
function applyEnvDim(n,force){
 const k=1-n*.74;
 if(!force&&Math.abs(k-envDimApplied)<.002)return;
 envDimApplied=k;
 scene.traverse(o=>{
  const mats=o.material?(Array.isArray(o.material)?o.material:[o.material]):null;
  if(!mats)return;
  for(const m of mats){
   if(!m||typeof m.envMapIntensity!=='number')continue;
   if(m.userData.dayEnv===undefined)m.userData.dayEnv=m.envMapIntensity;
   m.envMapIntensity=m.userData.dayEnv*k;
  }
 });
}
function applyLighting(force=false){
 const id=activeMapId;
 const a=(id==='la'&&LA&&LA.atmosphere)?LA.atmosphere:ISLAND_ATMOS;
 const n=nightApplied;
 // sky dome palette
 lerpColHex(skyUniforms.uZenith,a.zenith,NIGHT_COL.zenith,n);
 lerpColHex(skyUniforms.uMid,a.mid,NIGHT_COL.mid,n);
 lerpColHex(skyUniforms.uHorizon,a.horizon,NIGHT_COL.horizon,n);
 lerpColHex(skyUniforms.uGround,a.ground,NIGHT_COL.ground,n);
 lerpColHex(skyUniforms.uSunCol,a.sunCol,NIGHT_COL.sunCol,n);
 lerpColHex(skyUniforms.uCloudLit,0xffffff,NIGHT_COL.cloudLit,n);
 lerpColHex(skyUniforms.uCloudShade,0x8fa9c4,NIGHT_COL.cloudShade,n);
 _cA.setHex(a.fog);_cB.setHex(NIGHT_COL.fog);scene.fog.color.copy(_cA.lerp(_cB,n));scene.background.copy(scene.fog.color);
 scene.fog.density=a.fogDensity*(1+n*.28);
 // key light, hemisphere, fill, bounce & ambient
 const daySun=4.35,dayHemi=hdriActive?.28:.60,dayAmb=hdriActive?.008:.036,dayFill=hdriActive?.060:.20;
 sunLight.intensity=daySun*(1-n)+n*.38;
 _cA.setHex(0xfff1d6);_cB.setHex(0x9bb2e2);sunLight.color.copy(_cA.lerp(_cB,n));
 hemi.intensity=dayHemi*(1-n)+n*.42;
 _cA.setHex(0xa3c8ef);_cB.setHex(0x4a6194);hemi.color.copy(_cA.lerp(_cB,n));
 _cA.setHex(0x7d765f);_cB.setHex(0x242b42);hemi.groundColor.copy(_cA.lerp(_cB,n));
 ambient.intensity=dayAmb*(1-n)+n*.11;
 fillLight.intensity=dayFill*(1-n)+n*.18;
 _cA.setHex(0xa8ccf2);_cB.setHex(0x4b62a0);fillLight.color.copy(_cA.lerp(_cB,n));
 bounceLight.intensity=(hdriActive?.14:.18)*(1-n)+n*.03;
 _cA.setHex(0xd6c19a);_cB.setHex(0x2a3350);bounceLight.color.copy(_cA.lerp(_cB,n));
 const exposure=a.exposure*(1+n*.24);
 renderer.toneMappingExposure=exposure;
 postFX.setGrade(id==='la'?'la':'island',exposure,n);
 if(water&&water.material&&water.material.uniforms.waterColor){
  _cA.setHex(a.water);_cB.setHex(0x081a2c);
  water.material.uniforms.waterColor.value.copy(_cA.lerp(_cB,n));
  water.material.uniforms.distortionScale.value=a.distortion;
 }
 if(LA&&LA.setNight)LA.setNight(id==='la'?n:0);
 applyEnvDim(n,force);
}
function applyMapAtmosphere(id){
 applyLighting(true);
}
function setNight(on){
 nightTarget=on?1:0;
}
function toggleNight(){
 setNight(!nightTarget);
 syncNightBtn();
 showToast(nightTarget?'أضواء المدينة تشتعل — وضع الليل':'أشعة الشمس تعود — وضع النهار',2100);
}
function resetTransientFX(){
 for(let i=0;i<MAXP;i++)pState[i]=null;
 for(let i=0;i<SKID_MAX;i++){const o=i*12;skidPos[o+1]=skidPos[o+4]=skidPos[o+7]=skidPos[o+10]=-100;}
 for(let i=0;i<TRACK_MAX;i++){const o=i*12;trackPos[o+1]=trackPos[o+4]=trackPos[o+7]=trackPos[o+10]=-100;}
 if(typeof skidGeo!=='undefined'){skidGeo.attributes.position.needsUpdate=true;trackGeo.attributes.position.needsUpdate=true;}
 skidCursor=0;trackCursor=0;skidDist=0;trackDist=0;pendingSpray=0;
 skidPrev[0]=skidPrev[1]=skidPrev[2]=skidPrev[3]=null;
}
let mapSwapBusy=false;
async function switchMap(id){
 if(id!==activeMapId&&!mapSwapBusy){
  mapSwapBusy=true;
  try{
   if(id==='la'&&!LA){
    showMapLoading(true,'جاري بناء لوس أنجلوس…','نمدّ الطرق السريعة، ونرفع الأبراج من المحيط إلى هوليوود');
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    await new Promise(r=>setTimeout(r,40));
    LA=buildLosAngelesWorld({canvasTex,seeded,clamp,smoothstep,MAX_ANISO,isMobile,seaLevel,SUN_DIR,FOG_COLOR,makeWaterNormalTexture,Water});
    scene.add(LA.root);LA.root.visible=false;
    showMapLoading(false);
   }
   setPaused(false);
   activeMapId=id;
   islandRoot.visible=id==='island';
   if(LA)LA.root.visible=id==='la';
   START=id==='la'?LA.start:ROAD_SAMPLES[9];
   zone.dt=false;zone.bridge=false;zone.la=null;
   resetTransientFX();carReflection.markDirty();
   applyMapAtmosphere(id);
   applyMapUI(id);
   resetCar(true);lastKmh=-1;lastSurfaceShown='';lastGripShown=-1;lastState='';
   updateWorld(0,elapsed);drawMinimap();
   showToast(id==='la'?'أهلاً بك في لوس أنجلوس — استكشف المدينة من المحيط إلى الداون تاون':'عدت إلى جزيرة السكون — استمتع بالطريق الساحلي',3600);
  }catch(err){
   console.error('Map switch failed:',err);
   showMapLoading(false);showToast('تعذّر فتح الخريطة الجديدة، حاول مجدداً',2600);
  }finally{mapSwapBusy=false;}
 }
}
const requestMapToggle=()=>{unlockAudio();switchMap(activeMapId==='island'?'la':'island');};
if(mapBtnEl)mapBtnEl.addEventListener('click',requestMapToggle);
if(enterMapBtnEl)enterMapBtnEl.addEventListener('click',requestMapToggle);

// ===== World FX & main loop =====
function updateWorld(dt,time){
 riverUniforms.uTime.value=time;
 skyUniforms.uTime.value=time;
 skyDome.position.copy(camera.position);
 if(typeof grassUniforms!=='undefined'){
  grassUniforms.uTime.value=time;
  grassUniforms.uCarPos.value.set(car.x,car.y,car.z);
  grassUniforms.uCarSpeed.value=Math.hypot(car.vx,car.vz);
 }
 water.material.uniforms.time.value=time*.55;
 if(activeMapId==='la'&&LA)LA.update(dt,time,camera);
 if(nightApplied!==nightTarget&&dt>0){
  const step=dt*.85;
  nightApplied+=clamp(nightTarget-nightApplied,-step,step);
  if(Math.abs(nightTarget-nightApplied)<.003)nightApplied=nightTarget;
  applyLighting();
 }
 // Shadow frustum follows ahead of the car (further at speed) so the road being approached keeps
 // crisp contact shadows, and its focus is snapped in light space so texels never crawl.
 {
  const spd0=Math.hypot(car.vx,car.vz);
  const ahead=12+clamp(spd0*.42,0,16);
  const fx=car.x+Math.sin(car.yaw)*ahead,fy=car.y,fz=car.z+Math.cos(car.yaw)*ahead;
  if(!shadowFocusInit||dt<=0||Math.hypot(fx-shadowFocus.x,fz-shadowFocus.z)>40){
   shadowFocus.set(fx,fy,fz);shadowFocusInit=true;
  }else{
   const k=1-Math.exp(-dt*8);
   shadowFocus.x+=(fx-shadowFocus.x)*k;shadowFocus.y+=(fy-shadowFocus.y)*k;shadowFocus.z+=(fz-shadowFocus.z)*k;
  }
  const texel=SHADOW_SPAN/shadowRes;
  const pr=Math.round(shadowFocus.dot(_shRight)/texel)*texel;
  const pu=Math.round(shadowFocus.dot(_shUp)/texel)*texel;
  const pf=shadowFocus.dot(SUN_DIR);
  const tx=_shRight.x*pr+_shUp.x*pu+SUN_DIR.x*pf;
  const ty=_shRight.y*pr+_shUp.y*pu+SUN_DIR.y*pf;
  const tz=_shRight.z*pr+_shUp.z*pu+SUN_DIR.z*pf;
  sunLight.position.set(tx+SUN_OFFSET.x,ty+SUN_OFFSET.y,tz+SUN_OFFSET.z);
  sunLight.target.position.set(tx,ty,tz);sunLight.target.updateMatrixWorld();
 }
 carReflection.update(time);
 updateAudio(dt);
}
const gameClock=new THREE.Clock();
function animate(){
 requestAnimationFrame(animate);
 const dt=Math.min(gameClock.getDelta(),.05);
 const active=!paused&&!document.hidden;
 if(active){
  elapsed+=dt;
  updateVehicle(dt,elapsed);
  updateParticles(dt);
  updateCamera(dt);
  updateWorld(dt,elapsed);
 }else{
  updateCamera(.0001);
  updateWorld(0,elapsed);
 }
 updateHUD();
 drawMinimap();
 const spdNow=Math.hypot(car.vx,car.vz);
 const focusDist=cam.mode===2?16:Math.max(3.5,camera.position.distanceTo(carRoot.position));
 postFX.render(scene,camera,{focus:focusDist,speed01:clamp((spdNow-3)/30,0,1.22),throttle:car.throttle||0,time:elapsed});
}
// ===== Post-FX toggle: blur, bloom and colour grade =====
const fxBtnEl=document.querySelector('#fxBtn'),fxPauseBtnEl=document.querySelector('#fxPauseBtn');
let fxEnabled=true;
function syncFXButtons(){
 if(fxBtnEl){fxBtnEl.classList.toggle('active',fxEnabled);fxBtnEl.setAttribute('aria-pressed',fxEnabled?'true':'false');}
 if(fxPauseBtnEl){fxPauseBtnEl.classList.toggle('active',fxEnabled);fxPauseBtnEl.setAttribute('aria-pressed',fxEnabled?'true':'false');fxPauseBtnEl.textContent=fxEnabled?'المؤثرات السينمائية: مفعّلة ✦':'المؤثرات السينمائية: متوقفة';}
}
function setFXEnabled(v,announce=true){
 fxEnabled=!!v;
 postFX.setEnabled(fxEnabled);
 syncFXButtons();
 if(announce)showToast(fxEnabled?'المؤثرات السينمائية: تشغيل (ضباب عدسة، توهج، تصحيح ألوان)':'المؤثرات السينمائية: إيقاف',1900);
}
if(fxBtnEl)fxBtnEl.addEventListener('click',()=>{unlockAudio();setFXEnabled(!fxEnabled);});
const nightBtnEl=document.querySelector('#nightBtn');
function syncNightBtn(){if(!nightBtnEl)return;nightBtnEl.classList.toggle('active',nightTarget===1);nightBtnEl.setAttribute('aria-pressed',nightTarget===1?'true':'false');nightBtnEl.title=nightTarget?'وضع النهار (N)':'وضع الليل (N)';nightBtnEl.textContent=nightTarget?'☀':'☾';}
if(nightBtnEl)nightBtnEl.addEventListener('click',()=>{unlockAudio();toggleNight();syncNightBtn();});
if(fxPauseBtnEl)fxPauseBtnEl.addEventListener('click',()=>{unlockAudio();setFXEnabled(!fxEnabled,false);});
applyMapAtmosphere('island');
syncNightBtn();
showToast('استمتع بالطريق، لا يوجد أحد غيرك هنا.',3600);
syncVehicleUI();
window.__game={scene,camera,renderer,postFX,car,cam,carReflection,snapCamera,resetCameraView,carRoot,wheels,wheelRoot,tiltGroup,contactShadowTilt,bikeRoot,bikeLean,bikeWheels,colliders,ROAD_SAMPLES,palmSpots,treeSpots,surfaceInfo,groundHeight,roadQuery,riverInfo,setPaused,resetCar,updateCamera,DT,input,keys,VEH,BIKE_VEH,updateVehicle,updateHUD,stepVehicle,surfaceGrip,updateParticles,updateAudio,updateWorld,getAudio:()=>audio,getAudioCtx:()=>audioCtx,playImpactSound,switchMap,islandRoot,getActiveMap:()=>({id:activeMapId,la:LA}),setFXEnabled,isFXEnabled:()=>fxEnabled,setNight,toggleNight,getNight:()=>nightApplied,getNightTarget:()=>nightTarget,toggleVehicle,getVehicleMode:()=>vehicleMode,queueJump:()=>{jumpQueued=true;},getJumpQueued:()=>jumpQueued};
animate();
if(new URLSearchParams(location.search).get('map')==='la')setTimeout(()=>switchMap('la'),120);
