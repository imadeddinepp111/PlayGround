import * as THREE from 'three';

// =====================================================================================
// MADAR — cinematic post processing
// 1) HDR scene pass (linear HalfFloat target with depth)
// 2) Bright-pass + separable gaussian bloom (soft highlight glow / halation)
// 3) Very subtle far-field lens feathering (keeps distant city/hills crisp) + edge speed streaks
// 4) Filmic ACES tone map, white balance, split-tone colour grade, gentle vignette & fine grain
// 5) Lightweight FXAA pass so geometry/foliage edges stay smooth on phones and desktops
// A compact, dependency-free pipeline designed to stay fast on phones.
// =====================================================================================

const VERT = /* glsl */`
varying vec2 vUv;
void main(){
  vUv=uv;
  gl_Position=vec4(position.xy,0.0,1.0);
}`;

const BRIGHT_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform vec2 uTexel;
uniform float uThreshold;
uniform float uKnee;
vec3 brightTap(vec2 uv){
  vec3 c=texture2D(tDiffuse,uv).rgb;
  c=min(c,vec3(14.0));
  float br=max(c.r,max(c.g,c.b));
  float soft=clamp((br-uThreshold+uKnee)/(2.0*uKnee+1e-4),0.0,1.0);
  float contrib=max(soft*soft*uKnee,br-uThreshold)/max(br,1e-4);
  return c*max(contrib,0.0);
}
void main(){
  vec2 d=uTexel*0.75;
  vec3 c=brightTap(vUv+vec2(-d.x,-d.y))+brightTap(vUv+vec2(d.x,-d.y))
        +brightTap(vUv+vec2(-d.x,d.y))+brightTap(vUv+vec2(d.x,d.y));
  gl_FragColor=vec4(c*0.25,1.0);
}`;

const BLUR_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform vec2 uStep;
void main(){
  vec3 c=texture2D(tDiffuse,vUv).rgb*0.227027;
  c+=(texture2D(tDiffuse,vUv+uStep*1.384615).rgb+texture2D(tDiffuse,vUv-uStep*1.384615).rgb)*0.316216;
  c+=(texture2D(tDiffuse,vUv+uStep*3.230769).rgb+texture2D(tDiffuse,vUv-uStep*3.230769).rgb)*0.070270;
  gl_FragColor=vec4(c,1.0);
}`;

const FXAA_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform vec2 uTexel;
float fxaaLuma(vec3 c){return dot(c,vec3(0.299,0.587,0.114));}
void main(){
  vec3 rgbM=texture2D(tDiffuse,vUv).rgb;
  vec3 rgbNW=texture2D(tDiffuse,vUv+vec2(-1.0,-1.0)*uTexel).rgb;
  vec3 rgbNE=texture2D(tDiffuse,vUv+vec2( 1.0,-1.0)*uTexel).rgb;
  vec3 rgbSW=texture2D(tDiffuse,vUv+vec2(-1.0, 1.0)*uTexel).rgb;
  vec3 rgbSE=texture2D(tDiffuse,vUv+vec2( 1.0, 1.0)*uTexel).rgb;
  float lumaM=fxaaLuma(rgbM),lumaNW=fxaaLuma(rgbNW),lumaNE=fxaaLuma(rgbNE),lumaSW=fxaaLuma(rgbSW),lumaSE=fxaaLuma(rgbSE);
  float lumaMin=min(lumaM,min(min(lumaNW,lumaNE),min(lumaSW,lumaSE)));
  float lumaMax=max(lumaM,max(max(lumaNW,lumaNE),max(lumaSW,lumaSE)));
  // Flat / low-contrast pixels skip the directional search entirely (saves work on phones and keeps textures crisp).
  if(lumaMax-lumaMin<max(0.031,lumaMax*0.115)){gl_FragColor=vec4(rgbM,1.0);return;}
  vec2 dir;
  dir.x=-((lumaNW+lumaNE)-(lumaSW+lumaSE));
  dir.y=((lumaNW+lumaSW)-(lumaNE+lumaSE));
  float dirReduce=max((lumaNW+lumaNE+lumaSW+lumaSE)*0.03125,0.0078125);
  float rcpDirMin=1.0/(min(abs(dir.x),abs(dir.y))+dirReduce);
  dir=clamp(dir*rcpDirMin,vec2(-8.0),vec2(8.0))*uTexel;
  vec3 rgbA=0.5*(texture2D(tDiffuse,vUv+dir*(1.0/3.0-0.5)).rgb+texture2D(tDiffuse,vUv+dir*(2.0/3.0-0.5)).rgb);
  vec3 rgbB=rgbA*0.5+0.25*(texture2D(tDiffuse,vUv+dir*-0.5).rgb+texture2D(tDiffuse,vUv+dir*0.5).rgb);
  float lumaB=fxaaLuma(rgbB);
  gl_FragColor=vec4((lumaB<lumaMin||lumaB>lumaMax)?rgbA:rgbB,1.0);
}`;

const COMPOSITE_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform sampler2D tBloom0;
uniform sampler2D tBloom1;
uniform sampler2D tBloom2;
#if BLOOM_LEVELS > 3
uniform sampler2D tBloom3;
uniform vec2 uBloomTexel3;
#endif
uniform mat4 uProj;
uniform mat4 uInvProj;
uniform mat4 uCamWorld;
uniform mat4 uView;
uniform vec2 uTexel;
uniform float uSSR;
uniform vec2 uResolution;
uniform vec2 uBloomTexel0;
uniform vec2 uBloomTexel1;
uniform vec2 uBloomTexel2;
uniform float uNear;
uniform float uFar;
uniform float uFocus;
uniform float uFocusRange;
uniform float uDof;
uniform float uSpeedBlur;
uniform float uTime;
uniform float uBloom;
uniform float uExposure;
uniform float uTemp;
uniform float uTint;
uniform float uContrast;
uniform float uSaturation;
uniform float uVibrance;
uniform float uHighlightDesat;
uniform float uLift;
uniform float uFade;
uniform float uVignette;
uniform float uGrain;
uniform float uChroma;
uniform float uSharpen;
uniform float uSSAO;
uniform vec2 uSunScreen;
uniform float uSunGlare;
uniform vec3 uShadowTint;
uniform vec3 uHighlightTint;

float linDepth(float d){
  float z=d*2.0-1.0;
  return (2.0*uNear*uFar)/max(uFar+uNear-z*(uFar-uNear),1e-4);
}
float hash21(vec2 p){
  p=fract(p*vec2(123.34,456.21));
  p+=dot(p,p+45.32);
  return fract(p.x*p.y);
}
vec3 RRTAndODTFit(vec3 v){
  vec3 a=v*(v+0.0245786)-0.000090537;
  vec3 b=v*(0.983729*v+0.4329510)+0.238081;
  return a/b;
}
vec3 acesFilmic(vec3 color){
  const mat3 ACESInputMat=mat3(
    vec3(0.59719,0.07600,0.02840),
    vec3(0.35458,0.90834,0.13383),
    vec3(0.04823,0.01566,0.83777));
  const mat3 ACESOutputMat=mat3(
    vec3(1.60475,-0.10208,-0.00327),
    vec3(-0.53108,1.10813,-0.07276),
    vec3(-0.07367,-0.00605,1.07602));
  color=ACESInputMat*color;
  color=RRTAndODTFit(color);
  color=ACESOutputMat*color;
  return clamp(color,0.0,1.0);
}
vec3 linearToSRGB(vec3 c){
  vec3 lo=c*12.92;
  vec3 hi=1.055*pow(max(c,vec3(0.0)),vec3(1.0/2.4))-0.055;
  return mix(lo,hi,step(vec3(0.0031308),c));
}
vec3 sampleSceneCA(vec2 uv,vec2 caOff){
  vec3 c;
  c.r=texture2D(tScene,uv+caOff).r;
  c.g=texture2D(tScene,uv).g;
  c.b=texture2D(tScene,uv-caOff).b;
  return c;
}
vec3 sampleBloomMip(sampler2D tex,vec2 uv,vec2 d){
  vec3 b=texture2D(tex,uv).rgb*0.36;
  b+=(texture2D(tex,uv+vec2(d.x,0.0)).rgb+texture2D(tex,uv-vec2(d.x,0.0)).rgb
     +texture2D(tex,uv+vec2(0.0,d.y)).rgb+texture2D(tex,uv-vec2(0.0,d.y)).rgb)*0.16;
  return b;
}
vec3 viewFromDepth(vec2 uvp,float d){
  vec4 p=uInvProj*vec4(uvp*2.0-1.0,d*2.0-1.0,1.0);
  return p.xyz/max(p.w,1e-5);
}
#if SSAO_TAPS > 0
// Compact depth-only screen-space ambient occlusion: darkens contact creases under cars, kerbs,
// tree trunks, palm crowns and building bases without any extra geometry pass. Uses view-space
// distance falloff and a depth-discontinuity guard so silhouettes against the sky stay clean.
float computeSSAO(vec2 uv,float centerD){
  if(uSSAO<0.001||centerD>130.0) return 1.0;
  vec3 vp=viewFromDepth(uv,centerD);
  float dR=texture2D(tDepth,uv+vec2(uTexel.x,0.0)).x;
  float dU=texture2D(tDepth,uv+vec2(0.0,uTexel.y)).x;
  if(dR>=0.99999||dU>=0.99999) return 1.0;
  vec3 vpR=viewFromDepth(uv+vec2(uTexel.x,0.0),dR);
  vec3 vpU=viewFromDepth(uv+vec2(0.0,uTexel.y),dU);
  float depthSpan=max(-vp.z,0.5);
  if(length(vpR-vp)>max(1.4,depthSpan*0.09)||length(vpU-vp)>max(1.4,depthSpan*0.09)) return 1.0;
  vec3 Nv=normalize(cross(vpR-vp,vpU-vp));
  if(dot(Nv,vp)>0.0) Nv=-Nv;
  if(Nv.z<0.12) return 1.0;
  float ign=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
  float rot=ign*6.2831853;
  float focal=uProj[1][1]*uResolution.y*0.5;
  float radiusPx=min(focal*0.95/depthSpan,46.0);
  float occ=0.0;
  for(int i=0;i<SSAO_TAPS;i++){
    float fi=float(i)+0.5;
    float ang=fi*2.39996323+rot;
    float rr=sqrt(fi/float(SSAO_TAPS))*radiusPx;
    vec2 suv=uv+vec2(cos(ang),sin(ang))*rr*uTexel;
    if(suv.x<0.0||suv.x>1.0||suv.y<0.0||suv.y>1.0) continue;
    float sd=texture2D(tDepth,suv).x;
    if(sd>=0.99999) continue;
    vec3 sp=viewFromDepth(suv,sd);
    vec3 dv=sp-vp;
    float dl=length(dv);
    if(dl<0.045||dl>1.75) continue;
    float nd=dot(dv,Nv);
    float nearW=1.0-smoothstep(0.65,1.75,dl);
    occ+=clamp((nd-0.035)/0.34,0.0,1.0)*nearW;
  }
  float ao=1.0-clamp(occ/float(SSAO_TAPS)*uSSAO*2.05,0.0,0.62);
  return mix(1.0,ao,1.0-smoothstep(95.0,130.0,centerD));
}
#endif
// Lightweight depth-driven SSR for up-facing surfaces (roads, roofs, bonnets and water).
// It starts from the reconstructed world normal, marches the reflection ray in screen space
// and fades out toward the edges so it layers cleanly over HDRI / local-probe reflections.
vec4 traceSSR(vec2 uv,float centerD,float aspect){
  if(uSSR<0.001) return vec4(0.0);
  float d=texture2D(tDepth,uv).x;
  if(d>=0.99999) return vec4(0.0);
  float linD=linDepth(d);
  if(linD>120.0) return vec4(0.0);
  vec3 vp=viewFromDepth(uv,d);
  vec2 tx=vec2(uTexel.x*1.25,0.0),ty=vec2(0.0,uTexel.y*1.25);
  float dR=texture2D(tDepth,uv+tx).x, dU=texture2D(tDepth,uv+ty).x;
  float lR=linDepth(dR), lU=linDepth(dU);
  if(abs(lR-linD)>max(2.4,linD*0.16)||abs(lU-linD)>max(2.4,linD*0.16)) return vec4(0.0);
  vec3 vpR=viewFromDepth(uv+tx,dR), vpU=viewFromDepth(uv+ty,dU);
  vec3 Nv=normalize(cross(vpR-vp,vpU-vp));
  vec3 Nw=normalize(mat3(uCamWorld)*Nv);
  if(Nw.y<0.0) Nw=-Nw;
  float upMask=smoothstep(0.52,0.82,Nw.y);
  if(upMask<0.01) return vec4(0.0);
  vec3 wp=(uCamWorld*vec4(vp,1.0)).xyz;
  vec3 V=normalize(uCamWorld[3].xyz-wp);
  float NoV=clamp(dot(Nw,V),0.0,1.0);
  vec3 R=reflect(-V,Nw);
  if(R.y<0.015) return vec4(0.0);
  float fresnel=0.025+0.46*pow(1.0-NoV,4.6);
  float stepLen=max(0.34,linD*0.028);
  vec3 rayPos=wp+Nw*0.07+R*0.10;
  vec3 hitCol=vec3(0.0);
  float hitW=0.0;
  for(int i=0;i<SSR_STEPS;i++){
    stepLen*=1.34;
    rayPos+=R*stepLen;
    vec4 vp4=uView*vec4(rayPos,1.0);
    if(vp4.z>-0.2) break;
    vec4 cp=uProj*vec4(vp4.xyz,1.0);
    vec2 suv=cp.xy/cp.w*0.5+0.5;
    if(suv.x<0.0||suv.x>1.0||suv.y<0.0||suv.y>1.0) break;
    float sd=linDepth(texture2D(tDepth,suv).x);
    if(sd>1000.0) continue;
    float rd=-vp4.z;
    float diff=rd-sd;
    float thick=max(0.55,rd*0.052+stepLen*1.25);
    if(diff>0.07&&diff<thick){
      vec3 sc=min(texture2D(tScene,suv).rgb,vec3(5.5));
      float edge=smoothstep(0.0,0.085,min(min(suv.x,1.0-suv.x),min(suv.y,1.0-suv.y)));
      hitCol=sc;
      hitW=edge*(1.0-0.68*float(i)/float(SSR_STEPS));
      break;
    }
  }
  if(hitW<0.001) return vec4(0.0);
  float distFade=1.0-smoothstep(44.0,82.0,linD);
  // Roughness proxy: flat glossy tarmac / paint has little local contrast, while grass, trees and
  // clutter carry strong high-frequency luminance detail. Organic surfaces therefore receive only a
  // faint grazing sheen instead of a mirror-like wash, keeping their texture crisp.
  vec2 ox=vec2(uTexel.x*2.5,0.0),oy=vec2(0.0,uTexel.y*2.5);
  vec3 cC=texture2D(tScene,uv).rgb;
  vec3 cR=texture2D(tScene,uv+ox).rgb+texture2D(tScene,uv-ox).rgb;
  vec3 cU=texture2D(tScene,uv+oy).rgb+texture2D(tScene,uv-oy).rgb;
  float grad=length(cR-cC*2.0)+length(cU-cC*2.0);
  float lumaC=max(max(cC.r,cC.g),cC.b)+0.06;
  float detail=clamp(grad/max(lumaC,0.06)*0.55,0.0,1.0);
  // green-dominant receivers (lawns, meadows, hedges) are matte dielectrics, not wet tarmac
  float greenish=clamp((cC.g-max(cC.r,cC.b))/max(lumaC,0.05)*2.6,0.0,1.0);
  float smoothMask=(1.0-smoothstep(0.16,0.7,detail)*0.94)*(1.0-greenish*0.95);
  // dry tarmac is a rough dielectric: keep only a trace of SSR on dark surfaces so streets read
  // sunlit and matte, while glossy paint, glass and water still pick up crisp reflections
  smoothMask*=mix(0.22,1.0,smoothstep(0.055,0.16,lumaC));
  float weight=clamp(fresnel*upMask*uSSR*hitW*distFade*smoothMask,0.0,0.30);
  return vec4(hitCol,weight);
}
void main(){
  vec2 uv=vUv;
  vec2 centered=uv-0.5;
  float aspect=uResolution.x/uResolution.y;
  float r2=dot(centered,centered);
  // lens chromatic aberration, strongest toward the corners and opening up with speed
  vec2 caOff=centered*r2*(uChroma+uSpeedBlur*0.0125);
  vec3 sharp=sampleSceneCA(uv,caOff);
#if SHARPEN > 0
  if(uSharpen>0.001){
    vec2 px=uTexel*1.05;
    vec3 n=texture2D(tScene,uv+vec2(px.x,0.0)).rgb+texture2D(tScene,uv-vec2(px.x,0.0)).rgb
          +texture2D(tScene,uv+vec2(0.0,px.y)).rgb+texture2D(tScene,uv-vec2(0.0,px.y)).rgb;
    vec3 detail=clamp(sharp-n*0.25,vec3(-0.30),vec3(0.30));
    sharp=sharp+detail*uSharpen;
  }
#endif

  // ---- subtle far-field lens feathering: only the extreme horizon softens, the city & hills stay crisp ----
  float centerD=linDepth(texture2D(tDepth,uv).x);
  float farStart=uFocus+uFocusRange*3.2;
  float farEnd=uFocus+uFocusRange*7.5;
  float coc=smoothstep(farStart,farEnd,centerD)*uDof;
  float radius=coc*(uResolution.y/900.0)*0.95;
  vec3 col=sharp;
  if(radius>0.06){
    vec3 acc=sharp;float wsum=1.0;
    for(int i=0;i<TAPS;i++){
      float fi=float(i)+0.5;
      float rr=sqrt(fi/float(TAPS))*radius;
      float a=fi*2.39996323;
      vec2 suv=uv+vec2(cos(a),sin(a))*rr/uResolution;
      float sd=linDepth(texture2D(tDepth,suv).x);
      // keep sharp foreground (e.g. the car) from bleeding into defocused areas
      float dw=1.0-smoothstep(0.0,1.0,(centerD-sd)/max(centerD*0.32,4.0));
      acc+=texture2D(tScene,suv).rgb*dw;
      wsum+=dw;
    }
    col=acc/wsum;
  }

  // ---- screen-space reflections (desktop): glossy roads, roofs, glass & car bodywork ----
#if SSR_STEPS > 0
  {
    vec4 ssr=traceSSR(uv,centerD,aspect);
    // controlled sheen over the base radiance: road paint and roof tiles stay readable under the reflection
    col=mix(col,ssr.rgb,ssr.a*0.55);
  }
#endif
#if SSAO_TAPS > 0
  col*=computeSSAO(uv,centerD);
#endif
#if SUN_GLARE > 0
  // soft photographic sun glare + a faint horizontal anamorphic streak, occluded by real depth
  if(uSunGlare>0.001){
    float vis=0.0;
    vec2 st=uTexel*(uResolution.y*0.010);
    vis+=step(0.99990,texture2D(tDepth,uSunScreen).x)*0.40;
    vis+=step(0.99990,texture2D(tDepth,uSunScreen+vec2(st.x,0.0)).x)*0.15;
    vis+=step(0.99990,texture2D(tDepth,uSunScreen-vec2(st.x,0.0)).x)*0.15;
    vis+=step(0.99990,texture2D(tDepth,uSunScreen+vec2(0.0,st.y)).x)*0.15;
    vis+=step(0.99990,texture2D(tDepth,uSunScreen-vec2(0.0,st.y)).x)*0.15;
    if(vis>0.001){
      vec2 gd=uv-uSunScreen;
      gd.x*=aspect;
      float d=length(gd);
      float core=exp(-d*d*300.0);
      float halo=exp(-d*12.0)*0.26+exp(-d*3.4)*0.05;
      float streak=exp(-abs(gd.y)*110.0)*exp(-abs(gd.x)*2.6)*0.20;
      col+=vec3(1.0,0.86,0.67)*(core*0.55+halo*0.24+streak*0.14)*uSunGlare*vis;
    }
  }
#endif

  // ---- radial speed blur + anime-style speed lines toward the frame edges while driving fast ----
  if(uSpeedBlur>0.002){
    float edge=smoothstep(0.08,0.70,length(centered*vec2(aspect,1.0))*1.32);
    vec2 dir=centered/vec2(uResolution.x/uResolution.y,1.0);
    vec2 streak=vec2(dir.x,dir.y)*edge*uSpeedBlur*27.0/uResolution.y;
    vec3 acc=col;float ws=1.0;
    for(int i=1;i<=SPEED_TAPS;i++){
      float t=float(i)/float(SPEED_TAPS);
      float w=1.0-0.42*t;
      acc+=texture2D(tScene,uv+streak*t).rgb*w;ws+=w;
      acc+=texture2D(tScene,uv-streak*t*0.82).rgb*w;ws+=w;
    }
    col=mix(col,acc/ws,clamp(edge*uSpeedBlur*1.18,0.0,0.92));
    // thin radial speed-lines shooting past the camera near the edges of the frame
    float rEdge=length(centered*vec2(aspect,1.0));
    if(uSpeedBlur>0.05){
      float th=atan(centered.y*aspect,centered.x);
      float lanes=56.0;
      float lane=floor((th+3.14159265)/6.2831853*lanes);
      float lf=abs(fract((th+3.14159265)/6.2831853*lanes)-0.5);
      float seed=hash21(vec2(lane,floor(uTime*24.0)+lane*0.173));
      float dash=0.55+0.45*sin(rEdge*46.0-uTime*34.0+seed*19.0);
      float line=step(0.80,seed)*smoothstep(0.11,0.0,lf)*smoothstep(0.20,0.72,rEdge)*dash;
      col+=vec3(1.0,0.97,0.92)*line*uSpeedBlur*0.16;
    }
  }

  // ---- bloom / halation: tight emissive core + medium glow + wide cinematic atmosphere ----
  vec3 bloom=sampleBloomMip(tBloom0,uv,uBloomTexel0)*0.50;
  bloom+=sampleBloomMip(tBloom1,uv,uBloomTexel1)*0.30;
  bloom+=sampleBloomMip(tBloom2,uv,uBloomTexel2)*0.20;
#if BLOOM_LEVELS > 3
  // very wide desktop-only mip wraps bright sun, chrome and neon in a soft photographic veil
  bloom+=sampleBloomMip(tBloom3,uv,uBloomTexel3)*0.10;
#endif
  col+=bloom*uBloom*vec3(1.0,0.945,0.875);

  // ---- white balance & exposure in linear light ----
  col*=vec3(1.0+uTemp*0.78,1.0+uTemp*0.08+uTint*0.55,1.0-uTemp*0.82-uTint*0.35);
  col*=uExposure;
  col=acesFilmic(col);

  // ---- colour grading in display space ----
  vec3 c=linearToSRGB(col);
  c=clamp((c-0.5)*uContrast+0.5,0.0,1.0);
  float luma=dot(c,vec3(0.2126,0.7152,0.0722));
  // vibrance: lift muted colours a little more than already-saturated ones
  c=mix(vec3(luma),c,uSaturation);
  float mx=max(c.r,max(c.g,c.b)),mn=min(c.r,min(c.g,c.b));
  c=mix(vec3(luma),c,1.0+uVibrance*(1.0-clamp(mx-mn,0.0,1.0)));
  // split toning: cool shadows, warm highlights
  float l2=clamp(dot(c,vec3(0.2126,0.7152,0.0722)),0.0,1.0);
  float sw=pow(1.0-l2,2.6),hw=pow(l2,2.4);
  c+=uShadowTint*sw+uHighlightTint*hw;
  // highlight desaturation: bright sunlit walls & neon keep shape instead of clipping to saturated white/yellow
  c=mix(c,vec3(l2),uHighlightDesat*smoothstep(0.66,1.0,l2));
  // filmic lift / faded blacks
  c=c*(1.0-uFade)+uLift*(1.0-smoothstep(0.0,0.42,l2));
  c=clamp(c,0.0,1.0);
  // gentle S-curve for punch without crushing
  c=mix(c,c*c*(3.0-2.0*c),0.10);
  // vignette (elliptical, soft) with an extra speed-tunnel darkening at the edges
  vec2 vuv=centered;vuv.x*=mix(aspect,1.0,0.25);
  float vr=smoothstep(0.34,0.86,length(vuv));
  c*=1.0-uVignette*vr*vr;
  c*=1.0-uSpeedBlur*vr*0.42;
  // fine animated film grain, mostly in shadows/mids
  float gr=hash21(uv*uResolution+fract(uTime)*vec2(37.7,19.3))-0.5;
  c+=gr*uGrain*(1.0-0.55*l2);
  gl_FragColor=vec4(clamp(c,0.0,1.0),1.0);
}`;

// Per-map grading presets. Exposure multiplies the atmosphere exposure.
const GRADES = {
  island: {
    exposure: 1.03, temp: 0.020, tint: -0.004,
    contrast: 1.185, saturation: 1.10, vibrance: 0.34,
    lift: 0.012, fade: 0.006,
    shadowTint: [-0.026, 0.006, 0.050], highlightTint: [0.040, 0.021, -0.012],
    highlightDesat: 0.17,
    bloom: 0.56, bloomThreshold: 0.94, bloomKnee: 0.56, nightBloom: 0.95, nightThreshold: 0.18,
    vignette: 0.25, grain: 0.0075, chroma: 0.0010,
    dof: 1.0, focusRange: 12.5, ssr: 0.62, ssao: 0.52
  },
  la: {
    // sun-drenched, photoreal LA look: clean warm daylight, deep cerulean sky, cool lifted shadows,
    // confident colour and wide sun / neon halation without clipping bright facades & signs
    exposure: 1.04, temp: 0.024, tint: -0.002,
    contrast: 1.19, saturation: 1.10, vibrance: 0.38,
    lift: 0.012, fade: 0.004,
    shadowTint: [-0.029, 0.004, 0.052], highlightTint: [0.036, 0.019, -0.010],
    highlightDesat: 0.24,
    bloom: 0.56, bloomThreshold: 0.92, bloomKnee: 0.56, nightBloom: 0.85, nightThreshold: 0.15,
    vignette: 0.22, grain: 0.0065, chroma: 0.0009,
    dof: 1.0, focusRange: 13.5, ssr: 0.68, ssao: 0.58
  }
};

export function createPostFX(renderer, { isMobile=false, width=1, height=1, pixelRatio=1 } = {}) {
  const gl = renderer.getContext();
  const isWebGL2 = renderer.capabilities.isWebGL2;
  const hdrOK = isWebGL2 && (renderer.extensions.has('EXT_color_buffer_half_float') || renderer.extensions.has('EXT_color_buffer_float'));
  const colorType = hdrOK ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const maxSamples = isMobile ? 0 : Math.min(4, renderer.capabilities.maxSamples || 0);
  const bloomMipCount = isMobile ? 3 : 4;

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadScene = new THREE.Scene();
  const quad = new THREE.Mesh(quadGeo, null);
  quad.frustumCulled = false;
  quadScene.add(quad);

  const baseMatOpts = { depthTest: false, depthWrite: false, toneMapped: false, vertexColors: false };
  const brightMat = new THREE.ShaderMaterial({
    ...baseMatOpts, vertexShader: VERT, fragmentShader: BRIGHT_FRAG,
    uniforms: {
      tDiffuse: { value: null }, uTexel: { value: new THREE.Vector2() },
      uThreshold: { value: 0.9 }, uKnee: { value: 0.55 }
    }
  });
  const blurMat = new THREE.ShaderMaterial({
    ...baseMatOpts, vertexShader: VERT, fragmentShader: BLUR_FRAG,
    uniforms: { tDiffuse: { value: null }, uStep: { value: new THREE.Vector2() } }
  });
  const compositeMat = new THREE.ShaderMaterial({
    ...baseMatOpts, vertexShader: VERT, fragmentShader: COMPOSITE_FRAG,
    defines: { TAPS: isMobile ? 6 : 12, SSR_STEPS: isMobile ? 0 : 12, BLOOM_LEVELS: bloomMipCount, SPEED_TAPS: isMobile ? 5 : 8, SSAO_TAPS: isMobile ? 0 : 10, SUN_GLARE: isMobile ? 0 : 1, SHARPEN: isMobile ? 0 : 1 },
    uniforms: {
      tScene: { value: null }, tDepth: { value: null },
      tBloom0: { value: null }, tBloom1: { value: null }, tBloom2: { value: null }, tBloom3: { value: null },
      uProj: { value: new THREE.Matrix4() }, uInvProj: { value: new THREE.Matrix4() },
      uCamWorld: { value: new THREE.Matrix4() }, uView: { value: new THREE.Matrix4() },
      uTexel: { value: new THREE.Vector2(1, 1) }, uSSR: { value: 0.65 },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uBloomTexel0: { value: new THREE.Vector2(1, 1) },
      uBloomTexel1: { value: new THREE.Vector2(1, 1) },
      uBloomTexel2: { value: new THREE.Vector2(1, 1) },
      uBloomTexel3: { value: new THREE.Vector2(1, 1) },
      uNear: { value: 0.1 }, uFar: { value: 1700 },
      uFocus: { value: 9 }, uFocusRange: { value: 11 },
      uDof: { value: 1 }, uSpeedBlur: { value: 0 },
      uTime: { value: 0 },
      uBloom: { value: 0.42 },
      uExposure: { value: 1.02 }, uTemp: { value: 0.03 }, uTint: { value: 0 },
      uContrast: { value: 1.05 }, uSaturation: { value: 1.08 }, uVibrance: { value: 0.2 },
      uHighlightDesat: { value: 0.08 },
      uLift: { value: 0.02 }, uFade: { value: 0.01 },
      uVignette: { value: 0.27 }, uGrain: { value: 0.022 }, uChroma: { value: 0.002 },
      uSharpen: { value: 0.16 }, uSSAO: { value: isMobile ? 0 : 0.52 },
      uSunScreen: { value: new THREE.Vector2(-1, -1) }, uSunGlare: { value: 0 },
      uShadowTint: { value: new THREE.Vector3(-0.014, 0.008, 0.03) },
      uHighlightTint: { value: new THREE.Vector3(0.03, 0.016, -0.01) }
    }
  });
  const fxaaMat = new THREE.ShaderMaterial({
    ...baseMatOpts, vertexShader: VERT, fragmentShader: FXAA_FRAG,
    uniforms: { tDiffuse: { value: null }, uTexel: { value: new THREE.Vector2(1, 1) } }
  });

  const sceneRT = new THREE.WebGLRenderTarget(1, 1, {
    type: colorType, format: THREE.RGBAFormat, depthBuffer: true,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    stencilBuffer: false, samples: maxSamples
  });
  const depthTex = new THREE.DepthTexture(1, 1);
  depthTex.type = THREE.UnsignedIntType;
  depthTex.format = THREE.DepthFormat;
  depthTex.minFilter = THREE.NearestFilter;
  depthTex.magFilter = THREE.NearestFilter;
  sceneRT.depthTexture = depthTex;
  // Final graded LDR frame: FXAA reads this so edges of geometry, foliage & specular highlights stay smooth.
  const ldrRT = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    stencilBuffer: false, samples: 0, generateMipmaps: false
  });
  ldrRT.texture.colorSpace = THREE.NoColorSpace;

  const bloomOpts = {
    type: colorType, format: THREE.RGBAFormat, depthBuffer: false,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    stencilBuffer: false, samples: 0
  };
  // mip levels (1/2, 1/4, 1/8 — plus 1/16 on desktop) of separable gaussian blur give the bloom
  // both a bright emissive core and a wide, soft halation around sun, headlights, neon and windows
  const bloomMips = Array.from({ length: bloomMipCount }, () => ({
    a: new THREE.WebGLRenderTarget(1, 1, bloomOpts),
    b: new THREE.WebGLRenderTarget(1, 1, bloomOpts),
    w: 1, h: 1
  }));

  let pixelW = 1, pixelH = 1;
  let enabled = true;
  let gradeName = 'island';
  let gradeExposure = 1.0;
  let gradeNight = 0.0;
  const _sunDir = new THREE.Vector3(0.684, 0.470, 0.558).normalize();
  const _sunV = new THREE.Vector3(), _sunP = new THREE.Vector3();
  function setSun(v) {
    if (v && typeof v.x === 'number') _sunDir.set(v.x, v.y, v.z).normalize();
  }

  function applyGradeUniforms() {
    const g = GRADES[gradeName] || GRADES.island;
    const u = compositeMat.uniforms;
    const n = gradeNight;
    u.uExposure.value = g.exposure * gradeExposure;
    u.uTemp.value = g.temp * (1 - n * 0.38); u.uTint.value = g.tint;
    u.uContrast.value = g.contrast * (1 + n * 0.025); u.uSaturation.value = g.saturation * (1 - n * 0.045); u.uVibrance.value = g.vibrance;
    u.uLift.value = g.lift; u.uFade.value = g.fade;
    u.uShadowTint.value.fromArray(g.shadowTint);
    u.uHighlightTint.value.fromArray(g.highlightTint);
    u.uHighlightDesat.value = (g.highlightDesat || 0) * (1 + n * 0.55);
    u.uBloom.value = g.bloom * (1 + n * (g.nightBloom ?? 0.85));
    u.uVignette.value = g.vignette * (1 + n * 0.16); u.uGrain.value = g.grain * (1 - n * 0.22); u.uChroma.value = g.chroma;
    u.uDof.value = g.dof; u.uFocusRange.value = g.focusRange * (1 + n * 0.12);
    u.uSSR.value = isMobile ? 0.0 : (g.ssr || 0);
    u.uSSAO.value = isMobile ? 0.0 : (g.ssao || 0);
    u.uSharpen.value = isMobile ? 0.0 : 0.16;
    brightMat.uniforms.uThreshold.value = g.bloomThreshold * (1 - n * (g.nightThreshold ?? 0.20));
    brightMat.uniforms.uKnee.value = g.bloomKnee;
  }

  function setGrade(name, exposure = 1.0, night = 0.0) {
    if (GRADES[name]) gradeName = name;
    gradeExposure = exposure;
    gradeNight = Math.min(1, Math.max(0, +night || 0));
    applyGradeUniforms();
  }

  function setSize(w, h, pr) {
    const dpr = pr || renderer.getPixelRatio();
    pixelW = Math.max(2, Math.floor(w * dpr));
    pixelH = Math.max(2, Math.floor(h * dpr));
    sceneRT.setSize(pixelW, pixelH);
    ldrRT.setSize(pixelW, pixelH);
    fxaaMat.uniforms.uTexel.value.set(1 / pixelW, 1 / pixelH);
    for (let i = 0; i < bloomMips.length; i++) {
      const m = bloomMips[i];
      const div = 2 << i;
      m.w = Math.max(2, Math.floor(pixelW / div));
      m.h = Math.max(2, Math.floor(pixelH / div));
      m.a.setSize(m.w, m.h);
      m.b.setSize(m.w, m.h);
      const texel = compositeMat.uniforms['uBloomTexel' + i].value;
      texel.set(1 / m.w, 1 / m.h);
    }
    compositeMat.uniforms.uResolution.value.set(pixelW, pixelH);
    brightMat.uniforms.uTexel.value.set(1 / pixelW, 1 / pixelH);
    compositeMat.uniforms.uTexel.value.set(1 / pixelW, 1 / pixelH);
  }

  // ---- passes ----
  function drawQuad(mat, target) {
    quad.material = mat;
    renderer.setRenderTarget(target);
    renderer.render(quadScene, quadCam);
  }
  const _size = new THREE.Vector2();

  function render(scene, camera, state = {}) {
    if (!enabled) {
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
      return;
    }
    const u = compositeMat.uniforms;
    // 1) scene -> linear HDR target. Three applies tone mapping even to render targets, so
    // switch it off for the HDR pass and let the composite shader do exposure + ACES once.
    const prevToneMapping = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setRenderTarget(sceneRT);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.toneMapping = prevToneMapping;

    u.uProj.value.copy(camera.projectionMatrix);
    u.uInvProj.value.copy(camera.projectionMatrixInverse);
    u.uCamWorld.value.copy(camera.matrixWorld);
    u.uView.value.copy(camera.matrixWorldInverse);
    // project the sun into screen space for the subtle photographic glare pass
    _sunV.copy(_sunDir).transformDirection(camera.matrixWorldInverse);
    if (_sunV.z < -0.05) {
      _sunP.copy(camera.position).addScaledVector(_sunDir, 600).project(camera);
      const ex = Math.abs(_sunP.x), ey = Math.abs(_sunP.y);
      const edge = Math.max(ex, ey);
      u.uSunScreen.value.set(_sunP.x * 0.5 + 0.5, _sunP.y * 0.5 + 0.5);
      u.uSunGlare.value = Math.max(0, 1 - Math.max(0, (edge - 0.92) / 0.35));
    } else {
      u.uSunGlare.value = 0;
    }

    // 2) bright pass + 3-level blur pyramid (half → quarter → eighth resolution)
    brightMat.uniforms.tDiffuse.value = sceneRT.texture;
    drawQuad(brightMat, bloomMips[0].a);
    for (let i = 0; i < bloomMips.length; i++) {
      const m = bloomMips[i];
      const tw = 1 / m.w, th = 1 / m.h;
      if (i === 0) {
        blurMat.uniforms.tDiffuse.value = m.a.texture;
        blurMat.uniforms.uStep.value.set(tw * 1.0, 0);
        drawQuad(blurMat, m.b);
        blurMat.uniforms.tDiffuse.value = m.b.texture;
        blurMat.uniforms.uStep.value.set(0, th * 1.0);
        drawQuad(blurMat, m.a);
        if (!isMobile) {
          // second, wider pass gives the core a softer cinematic halation
          blurMat.uniforms.tDiffuse.value = m.a.texture;
          blurMat.uniforms.uStep.value.set(tw * 2.4, 0);
          drawQuad(blurMat, m.b);
          blurMat.uniforms.tDiffuse.value = m.b.texture;
          blurMat.uniforms.uStep.value.set(0, th * 2.4);
          drawQuad(blurMat, m.a);
        }
      } else {
        const prev = bloomMips[i - 1];
        // downsample the previous mip with a horizontal blur, then blur vertically
        blurMat.uniforms.tDiffuse.value = prev.a.texture;
        blurMat.uniforms.uStep.value.set((1 / prev.w) * 1.15, 0);
        drawQuad(blurMat, m.b);
        blurMat.uniforms.tDiffuse.value = m.b.texture;
        blurMat.uniforms.uStep.value.set(0, th * 1.55);
        drawQuad(blurMat, m.a);
      }
    }

    // 3) composite to screen
    u.tScene.value = sceneRT.texture;
    u.tDepth.value = depthTex;
    u.tBloom0.value = bloomMips[0].a.texture;
    u.tBloom1.value = bloomMips[1].a.texture;
    u.tBloom2.value = bloomMips[2].a.texture;
    if (bloomMips[3]) u.tBloom3.value = bloomMips[3].a.texture;
    u.uNear.value = camera.near;
    u.uFar.value = camera.far;
    if (state.focus !== undefined) u.uFocus.value = state.focus;
    const s01 = state.speed01 !== undefined ? Math.min(1, Math.max(0, state.speed01)) : 0;
    u.uSpeedBlur.value = s01 * s01;
    u.uTime.value = state.time || 0;
    // 4) composite into an LDR target, then 5) FXAA to the screen
    drawQuad(compositeMat, ldrRT);
    fxaaMat.uniforms.tDiffuse.value = ldrRT.texture;
    drawQuad(fxaaMat, null);
  }

  function setEnabled(v) {
    enabled = !!v;
    renderer.setRenderTarget(null);
  }

  applyGradeUniforms();
  setSize(width, height, pixelRatio);

  // release the HDR target if the GL context is lost (three will re-init on restore)
  return {
    render, setSize, setGrade, setEnabled, setSun,
    get enabled() { return enabled; },
    get grade() { return gradeName; },
    get hdr() { return hdrOK; },
    get samples() { return maxSamples; },
    uniforms: compositeMat.uniforms,
    targets: { sceneRT, bloomMips },
    dispose() {
      sceneRT.dispose(); ldrRT.dispose(); bloomMips.forEach(m => { m.a.dispose(); m.b.dispose(); }); depthTex.dispose();
      quadGeo.dispose(); brightMat.dispose(); blurMat.dispose(); compositeMat.dispose(); fxaaMat.dispose();
    }
  };
}
