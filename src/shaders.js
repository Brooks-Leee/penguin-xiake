'use strict';
/* 企鹅侠客：全部 GLSL（场景、交互贴图、水波模拟、移轴后期） */

const SH = {};
SH.head = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DShadow;
`;

// 场景通用：世界贴图、阴影、环境光、雾、哈希、交互与水波采样
SH.common = `
#define WS 96.0
#define WN 385.0
#define WL 0.0
#define TAU 6.2831853
#ifdef ENC8
#define DECA(v) vec4(((v).xy*2.0-1.0)*2.0,((v).zw*2.0-1.0)*20.0)
#define ENCA(v) vec4((v).xy*0.25+0.5,(v).zw*0.025+0.5)
#define DECB(v) vec4((v).xy,(v).zw*2.0-1.0)
#define ENCB(v) vec4((v).xy,(v).zw*0.5+0.5)
#else
#define DECA(v) (v)
#define ENCA(v) (v)
#define DECB(v) (v)
#define ENCB(v) (v)
#endif
uniform mat4 uVP;
uniform vec3 uCamPos;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uSkyCol;
uniform vec3 uGndCol;
uniform vec3 uFogCol;
uniform float uRain;
uniform vec3 uWind;
uniform vec4 uPlayer;
uniform mat4 uLightVP;
uniform sampler2DShadow uShadow;
uniform float uShadowTexel;
uniform sampler2D uWorld;
uniform sampler2D uNoise;
uniform sampler2D uInter;
uniform sampler2D uInter2;
uniform vec3 uInterW;
uniform sampler2D uSim;
uniform vec3 uSimW;
uniform float uSimOn;

vec4 worldAt(vec2 xz){ vec2 uv=((xz+WS*0.5)/WS*(WN-1.0)+0.5)/WN; return textureLod(uWorld,uv,0.0); }
// 云影：大块阴影顺风慢慢飘过草地，算进直射光里
float cloudAt(vec2 xz){
  float n=textureLod(uNoise,xz*0.0105+vec2(0.37,0.11)-uWind.xy*uTime*0.005,0.0).r;
#ifdef MARSH
  return 1.0-0.18*smoothstep(0.52,0.72,n)*(1.0-uRain*0.8);
#else
  return 1.0-0.4*smoothstep(0.52,0.72,n)*(1.0-uRain*0.8);
#endif
}
float shadowAt(vec3 wp,float bias){
  float cs=cloudAt(wp.xz);
  vec4 lp=uLightVP*vec4(wp,1.0);
  vec3 p=lp.xyz*0.5+0.5;
  if(p.x<0.0||p.x>1.0||p.y<0.0||p.y>1.0||p.z>1.0) return cs;
  // 阴影贴图开了线性比较，每次采样本身就是 2×2 混合，4 次就够软
  float e=uShadowTexel*0.9, z=p.z-bias;
  float s=texture(uShadow,vec3(p.xy+vec2(-e,-e),z))+texture(uShadow,vec3(p.xy+vec2(e,-e),z))+texture(uShadow,vec3(p.xy+vec2(-e,e),z))+texture(uShadow,vec3(p.xy+vec2(e,e),z));
  return s*0.25*cs;
}
vec3 hemi(vec3 n){ return mix(uGndCol,uSkyCol,clamp(n.y*0.5+0.5,0.0,1.0)); }
#ifdef MARSH
// 芦苇荡：夕照里一层金色的薄雾，越远越淡进天光
vec3 applyFog(vec3 c,vec3 wp){ float d=length(wp-uCamPos); float f=1.0-exp(-max(d-24.0,0.0)*0.028); return mix(c,uFogCol,f*0.62); }
#define TRC vec3(1.25,0.95,0.42)
#else
vec3 applyFog(vec3 c,vec3 wp){ float d=length(wp-uCamPos); float f=1.0-exp(-max(d-24.0,0.0)*0.03); return mix(c,uFogCol,f*0.55); }
#define TRC vec3(0.72,1.1,0.5)
#endif
float uwA(float y){ return clamp((WL-y)*0.5,0.0,1.0); }
uint pcg(uint v){ uint s=v*747796405u+2891336453u; uint w=((s>>((s>>28u)+4u))^s)*277803737u; return (w>>22u)^w; }
vec4 hash4(ivec2 c,uint salt){
  uint a=pcg(uint(c.x+70000)^pcg(uint(c.y+70000)+salt));
  uint b=pcg(a); uint d=pcg(b); uint e=pcg(d);
  return vec4(uvec4(a,b,d,e))*(1.0/4294967296.0);
}
vec4 interAt(vec2 xz){
  vec2 uv=(xz-uInterW.xy)/uInterW.z;
  if(uv.x<0.0||uv.y<0.0||uv.x>1.0||uv.y>1.0) return vec4(0.0);
  vec4 v=textureLod(uInter,uv,0.0); return DECA(v);
}
vec4 inter2At(vec2 xz){
  vec2 uv=(xz-uInterW.xy)/uInterW.z;
  if(uv.x<0.0||uv.y<0.0||uv.x>1.0||uv.y>1.0) return vec4(0.0);
  vec4 v=textureLod(uInter2,uv,0.0); return DECB(v);
}
float simAt(vec2 xz){
  vec2 uv=(xz-uSimW.xy)/uSimW.z;
  if(uv.x<0.0||uv.y<0.0||uv.x>1.0||uv.y>1.0) return 0.0;
  return textureLod(uSim,uv,0.0).r*uSimOn;
}
// 阵风：大块噪声顺风滚过草地
float gustAt(vec2 pos){ return smoothstep(0.26,0.86,textureLod(uNoise,pos*0.017-uWind.xy*uTime*(0.03+0.025*uWind.z),0.0).r); }
// 草、花、芦苇共用：风、角色贴身推开、弹簧场（推开后回弹晃动）、被剑割
vec2 bendAt(vec2 pos,float ground,float rnd,out float cut,out float gust){
  vec2 wd=uWind.xy; float ws=uWind.z;
  gust=gustAt(pos);
  float wave=sin(dot(pos,wd)*0.85-uTime*(2.0+ws*1.2)+rnd*0.6)*0.5+0.5;
  float fl=textureLod(uNoise,pos*0.09-wd*uTime*0.12,0.0).g;
  vec2 b=wd*ws*(0.14+0.8*gust+0.22*wave*(0.35+gust)+0.12*fl);
  vec2 pr=vec2(-wd.y,wd.x);
  b+=pr*sin(uTime*(2.6+rnd*1.7)+rnd*TAU)*0.06*(0.3+ws)+wd*sin(uTime*(3.4+rnd)+rnd*9.0)*0.06*ws*(0.4+gust);
  vec2 d=pos-uPlayer.xz; float dist=length(d);
  float near=1.0-smoothstep(uPlayer.w*0.3,uPlayer.w*1.15,dist);
  near*=1.0-smoothstep(0.4,0.95,uPlayer.y-ground);
  b+=d/max(dist,1e-3)*near*0.75;
  b+=interAt(pos).xy;
  cut=inter2At(pos).x;
  return b;
}
// 草色场：大块色斑、中等团块、零星枯黄。草和草下的地面共用，颜色才接得上。hm 是这一处草的高度倍数
vec3 grassTint(vec2 p,out float hm){
  float n1=textureLod(uNoise,p*0.0187+vec2(0.31,0.17),0.0).g;
  float n2=textureLod(uNoise,p*0.071+vec2(0.63,0.41),0.0).b;
  float n3=textureLod(uNoise,p*0.23+vec2(0.11,0.77),0.0).r;
  float n4=textureLod(uNoise,p*0.0093+vec2(0.83,0.59),0.0).r;
#ifdef MARSH
  vec3 lush=vec3(0.12,0.12,0.035), fresh=vec3(0.19,0.165,0.05), dry=vec3(0.3,0.22,0.075), cool=vec3(0.085,0.09,0.035);
#else
  vec3 lush=vec3(0.036,0.125,0.03), fresh=vec3(0.082,0.18,0.038), dry=vec3(0.2,0.19,0.075), cool=vec3(0.026,0.1,0.058);
#endif
  vec3 c=mix(lush,fresh,smoothstep(0.3,0.72,n1*0.75+n4*0.25));
  c=mix(c,cool,smoothstep(0.5,0.78,1.0-n2)*0.5);
  c=mix(c,dry,smoothstep(0.62,0.82,n2*0.5+n3*0.38+n4*0.18)*0.55);
  c*=0.9+0.2*n3;
  hm=(0.5+0.75*smoothstep(0.22,0.8,n2))*(0.7+0.6*smoothstep(0.3,0.76,n3))*(0.85+0.3*n4);
  return c;
}
`;

SH.fsq = `
out vec2 vUV;
void main(){ vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2)); vUV=p; gl_Position=vec4(p*2.0-1.0,0.0,1.0); }
`;

// ---------- 地形 ----------
SH.terrainVS = `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNor;
out vec3 vWP; out vec3 vN;
void main(){ vWP=aPos; vN=aNor; gl_Position=uVP*vec4(aPos,1.0); }
`;
SH.terrainFS = `
in vec3 vWP; in vec3 vN;
out vec4 o;
void main(){
  vec4 w=worldAt(vWP.xz);
  vec3 N=normalize(vN);
  float y=vWP.y;
  float n1=texture(uNoise,vWP.xz*0.07).r, n2=texture(uNoise,vWP.xz*0.45).g, n3=texture(uNoise,vWP.xz*1.7).b;
  float hmT; vec3 gt=grassTint(vWP.xz,hmT);
#ifdef MARSH
  vec3 soil=mix(mix(vec3(0.07,0.055,0.03),vec3(0.1,0.08,0.045),n1)*(0.85+0.3*n3),gt*vec3(0.55,0.55,0.45)*(0.85+0.3*n3),smoothstep(0.1,0.5,w.g));
  vec3 dirt=mix(vec3(0.17,0.125,0.072),vec3(0.23,0.17,0.1),n2)*(0.85+0.3*n3);
  vec3 sand=soil;
#else
  vec3 soil=mix(mix(vec3(0.045,0.04,0.02),vec3(0.06,0.05,0.026),n1),gt*vec3(0.5,0.56,0.45)*(0.85+0.3*n3),smoothstep(0.1,0.5,w.g));
  vec3 dirt=mix(vec3(0.13,0.085,0.048),vec3(0.19,0.135,0.078),n2)*(0.85+0.3*n3);
  vec3 sand=mix(vec3(0.26,0.2,0.12),vec3(0.34,0.27,0.17),n2)*(0.9+0.2*n3);
#endif
  float pe=texture(uNoise,vWP.xz*0.13+vec2(0.21,0.66)).g;
  float pb=smoothstep(0.22,0.62,w.b-(pe-0.5)*0.5+(n2-0.5)*0.16)*(1.0-smoothstep(0.12,0.45,w.g)*0.75);
  vec3 c=mix(soil,dirt,pb);
  float sandM=smoothstep(0.38,0.16,y+(n2-0.5)*0.12);
  c=mix(c,sand,sandM*(1.0-w.g*0.8));
  c=mix(c,vec3(0.16,0.15,0.13)*(0.8+0.4*n3),smoothstep(0.72,0.5,N.y));
  // 足印：压暗并按梯度做凹痕
  vec2 iu=(vWP.xz-uInterW.xy)/uInterW.z;
  float fp=0.0;
  if(iu.x>0.0&&iu.y>0.0&&iu.x<1.0&&iu.y<1.0){
    float e=1.0/640.0;
    fp=texture(uInter2,iu).y;
    float fx=texture(uInter2,iu+vec2(e,0.0)).y-texture(uInter2,iu-vec2(e,0.0)).y;
    float fz=texture(uInter2,iu+vec2(0.0,e)).y-texture(uInter2,iu-vec2(0.0,e)).y;
    N=normalize(N+vec3(fx,0.0,fz)*2.5);
    // 倒伏的草铺在地面上，盖住深色泥土
    float mat=smoothstep(0.7,1.35,length(DECA(texture(uInter,iu)).xy))*smoothstep(0.1,0.4,w.g);
    c=mix(c,gt*(0.8+0.3*n3),mat*0.85);
    float cutG=texture(uInter2,iu).x*smoothstep(0.1,0.4,w.g);
    c=mix(c,gt*vec3(0.95,0.9,0.7)+vec3(0.02,0.018,0.0),cutG*0.7);
  }
  c*=1.0-fp*0.3;
  // 湿沙与水下河床
  float dep=max(WL-y,0.0);
  c*=mix(1.0,0.55,smoothstep(0.14,0.0,y));
#ifdef MARSH
  // 清水底下是暖色的细沙，零星几块深色的泥斑
  vec3 bed=mix(vec3(0.2,0.14,0.07),vec3(0.09,0.065,0.033),smoothstep(0.1,0.5,dep)*(0.5+n1))*(0.82+0.3*n3);
  bed=mix(bed,vec3(0.06,0.045,0.025),smoothstep(0.66,0.8,n2)*0.6);
  c=mix(c,bed,smoothstep(0.0,0.08,dep)*0.6);
#else
  vec3 bed=mix(vec3(0.2,0.17,0.09),vec3(0.07,0.1,0.04),smoothstep(0.15,0.9,dep)*(0.5+n1));
#endif
  c=mix(c,bed,smoothstep(0.0,0.3,dep));
  vec3 V=normalize(uCamPos-vWP);
  float sh=shadowAt(vWP+N*0.03,0.002);
  float ndl=max(dot(N,uSunDir),0.0);
  vec3 col=c*(uSunCol*ndl*sh+hemi(N));
  if(dep>0.0){
    // 焦散：两层噪声相交的细线 + 水波曲率聚光
    vec2 q=vWP.xz;
    float c1=texture(uNoise,q*0.23+uTime*vec2(0.021,0.013)).g, c2=texture(uNoise,q*0.29-uTime*vec2(0.017,0.024)).g;
    float ca=pow(1.0-clamp(abs(c1-c2)*3.2,0.0,1.0),7.0);
    float lap=0.0;
    if(uSimOn>0.5){ float e=uSimW.z/512.0; lap=simAt(q+vec2(e,0.0))+simAt(q-vec2(e,0.0))+simAt(q+vec2(0.0,e))+simAt(q-vec2(0.0,e))-4.0*simAt(q); }
#ifdef MARSH
    float k=smoothstep(0.0,0.07,dep)*exp(-dep*0.9)*2.4;
#else
    float k=smoothstep(0.0,0.25,dep)*exp(-dep*0.9);
#endif
    col+=uSunCol*sh*k*(ca*0.16+clamp(-lap*45.0,0.0,1.0)*0.45)*vec3(0.85,1.0,0.95);
  }
  o=vec4(applyFog(col,vWP),uwA(y));
}
`;

// ---------- 草：每帧先逐片算一次参数（变换反馈写进缓冲），再按顶点拉成草叶 ----------
// 第一步：gl_VertexID 对应相机周围网格上的一片草，算出位置、弯折、宽度和颜色
SH.grassTF = `
uniform vec2 uOrigin; uniform float uSpacing; uniform int uGridN; uniform uint uSalt;
uniform vec2 uFocus; uniform float uInnerHalf; uniform vec2 uOuterC; uniform float uOuterHalf;
uniform int uLayer; uniform float uWidthMul;
out vec3 tP0; out vec3 tP1; out vec3 tP2; out vec2 tS; flat out uvec4 tA; flat out uint tB;
#define KILL { tP0=vec3(0.0); tP1=vec3(0.0); tP2=vec3(0.0); tS=vec2(0.0); tA=uvec4(0u); tB=0u; return; }
#define CLUMP 0.46
void main(){
  int id=gl_VertexID;
  int ix=id%uGridN; int iz=id/uGridN;
  vec2 cellW=uOrigin+vec2(float(ix),float(iz))*uSpacing;
  ivec2 ci=ivec2(floor(cellW/uSpacing+0.5));
  vec4 r1=hash4(ci,uSalt);
  vec2 pos=cellW+(r1.xy-0.5)*uSpacing;
  float m=max(abs(pos.x-uFocus.x),abs(pos.y-uFocus.y))/uInnerHalf;
  float k=smoothstep(0.62,1.0,m)*1.15;
  float s;
  if(uLayer==0) s=clamp((r1.z-k)/0.12+1.0,0.0,1.0);
  else {
    s=clamp((k-0.15-r1.z)/0.12+1.0,0.0,1.0);
    float mo=max(abs(pos.x-uOuterC.x),abs(pos.y-uOuterC.y))/uOuterHalf;
    s*=1.0-smoothstep(0.86,1.0,mo);
  }
  // 先剔除：不归这一层的、画面外的，后面的计算都省掉
  vec4 w=s<0.02?vec4(0.0):worldAt(pos);
  vec4 c0=uVP*vec4(pos.x,w.r+0.35,pos.y,1.0);
  if(s<0.02||w.g<0.004&&w.a<0.004||c0.w<0.05||abs(c0.x)>c0.w*1.12+1.3||abs(c0.y)>c0.w*1.12+1.3)KILL
  vec4 r2=hash4(ci,uSalt+7919u);
  // 草丛：找最近的丛心，叶子往里收、再朝外散开，同一丛高矮颜色相近
  ivec2 cb=ivec2(floor(pos/CLUMP-0.5));
  vec2 cc=pos; float cd=1e9; vec2 ch=vec2(0.5);
  for(int j=0;j<2;j++) for(int i=0;i<2;i++){
    ivec2 c=cb+ivec2(i,j);
    uint ha=pcg(uint(c.x+70000)^pcg(uint(c.y+70000)+977u)), hb=pcg(ha);
    vec2 hc=vec2(uvec2(ha,hb))*(1.0/4294967296.0);
    vec2 q=(vec2(c)+0.2+hc*0.6)*CLUMP; float d=dot(q-pos,q-pos);
    if(d<cd){ cd=d; cc=q; ch=hc; }
  }
  vec4 cr=vec4(ch,fract(ch*vec2(37.71,53.13)+ch.yx*17.37));
  float cl=0.4+0.5*textureLod(uNoise,pos*0.021+vec2(0.5,0.2),0.0).g;
  pos+=(cc-pos)*0.3*cl;
  vec2 fromC=pos-cc; float cdn=min(length(fromC)/CLUMP,1.0);
  w.r=worldAt(pos).r;
  bool reed=r2.x<w.a*0.5;
  // 路边：密度按细噪声忽进忽退，边缘才不会是一条直线
  float edge=smoothstep(0.0,0.2,w.b)*smoothstep(1.0,0.55,w.b);
  float gd=w.g+(textureLod(uNoise,pos*0.13+vec2(0.21,0.66),0.0).g-0.5)*0.6*edge;
  if(!reed) s*=clamp((gd-mix(r2.y,cr.y,0.6))*12.0+0.5,0.0,1.0);
  if(s<0.02)KILL
  float hm; vec3 tint=grassTint(pos,hm);
  tint*=mix(1.0,0.88+0.24*cr.w,cl);
  tint=mix(tint,tint*vec3(1.08,1.03,0.85),step(0.82,cr.w)*0.4*cl);
  float hgt=min(mix(0.29,0.66,r2.z)*hm,1.0)*(1.0-smoothstep(0.0,0.55,w.b)*0.6);
  hgt*=mix(1.0,(0.75+0.5*cr.z)*(1.08-0.4*cdn*cdn),cl);
  float wid=mix(0.03,0.05,r2.w)*uWidthMul;
#ifdef MARSH
  if(reed){ hgt=mix(1.05,1.85,r2.z)*(0.85+0.3*cr.z)*(0.75+0.25*smoothstep(0.0,0.5,w.a)); wid=0.032*uWidthMul; }
  float rl=reed?0.35:1.0, rk=0.55;
#else
  if(reed){ hgt=mix(0.75,1.3,r2.z); wid=0.028*uWidthMul; }
  float rl=1.0, rk=1.25;
#endif
  float cut, gust;
  vec2 b=bendAt(pos,w.r,r1.w,cut,gust)*(reed?rk:1.0);
  float Ld=length(b);
  // 叶面朝外，整丛像炸开的一蓬；路边的草往路上倒
  float th=mix(r1.w*TAU,atan(fromC.y,fromC.x)+1.5708+(r1.w-0.5)*1.3,cl);
  // 没风时叶子也自带弧度，往一侧弯下去
  b+=vec2(cos(th*1.7+1.3),sin(th*1.7+1.3))*(0.32+0.42*r2.y)*(1.0-cl*0.45)*rl;
  b+=fromC/CLUMP*(0.32+0.45*r2.y)*cl*rl;
#ifdef MARSH
  // 常年顺着风斜着长，整片苇海朝一个方向倒
  if(reed) b+=uWind.xy*(0.18+0.14*r2.y);
#endif
  if(w.b>0.002&&w.b<0.9){
    float e=0.25;
    vec2 gb=vec2(worldAt(pos+vec2(e,0.0)).b-worldAt(pos-vec2(e,0.0)).b,worldAt(pos+vec2(0.0,e)).b-worldAt(pos-vec2(0.0,e)).b);
    b+=gb/max(length(gb),1e-3)*(0.3+0.4*r2.y)*smoothstep(0.0,0.25,w.b);
  }
  float L=length(b); vec2 bd=b/max(L,1e-4);
  float phi=min(L,1.45)*0.97, phm=phi*0.46, phT=min(phi*1.2+0.1,1.52);
  vec3 dT=vec3(bd.x*sin(phT),cos(phT),bd.y*sin(phT));
  vec3 dM=vec3(bd.x*sin(phm),cos(phm),bd.y*sin(phm));
  float h=hgt*s*max(1.0-cut*0.86,0.1);
  vec3 P0=vec3(pos.x,w.r-0.02+smoothstep(0.9,1.4,Ld)*0.035,pos.y);
  vec3 P1=P0+dM*h*0.55;
  vec3 P2=P1+dT*h*0.5;
  P2.xz+=vec2(cos(th),sin(th))*sin(uTime*(6.0+r1.z*5.0)+r1.x*40.0)*0.018*h*(0.3+gust)*uWind.z;
  vec3 S0=vec3(cos(th),0.0,sin(th));
  vec3 Sb=vec3(-bd.y,0.0,bd.x); if(dot(S0,Sb)<0.0) Sb=-Sb;
  vec3 S=normalize(mix(S0,Sb,clamp(L*0.8,0.0,1.0)));
  vec3 tip=tint*(1.0+(r2.y-0.5)*0.3)*(0.84+0.32*r1.y);
  tip=mix(tip,vec3(0.36,0.31,0.12),step(0.955,fract(r2.w*13.7))*0.85);
  tip=mix(tip,tip*vec3(1.06,1.04,0.9),smoothstep(0.55,0.9,hgt));
  vec3 base=tint*vec3(0.2,0.24,0.18);
#ifdef MARSH
  if(reed){
    float rn=textureLod(uNoise,pos*0.031+vec2(0.2,0.7),0.0).r;
    tip=mix(vec3(0.38,0.28,0.095),vec3(0.2,0.2,0.065),smoothstep(0.35,0.75,rn)*0.7)*(0.78+0.44*r1.y);
    base=vec3(0.06,0.05,0.022);
  }
#else
  if(reed){ tip=vec3(0.15,0.25,0.055)*(0.8+0.4*r1.y); base=vec3(0.022,0.045,0.018); }
#endif
  // 被踩倒的草整片躺平，根部不再被遮挡，看上去是一条偏亮的倒伏带
  float fl=smoothstep(0.85,1.45,Ld);
  base=mix(base,tip*0.6,fl); tip*=1.0+fl*0.12;
  tP0=P0; tP1=P1; tP2=P2; tS=S.xz;
  tA=uvec4(packHalf2x16(tip.rg),packHalf2x16(vec2(tip.b,base.r)),packHalf2x16(base.gb),packHalf2x16(vec2(cut,fl)));
  tB=packHalf2x16(vec2(gust,wid*(0.6+0.4*s)*(reed?-1.0:1.0)));
}
`;
// 第二步：每片草按实例读回参数，顶点只沿贝塞尔取点、展宽、算法线
SH.grassVS = `
layout(location=1) in vec3 aP0; layout(location=2) in vec3 aP1; layout(location=3) in vec3 aP2; layout(location=4) in vec2 aS;
layout(location=5) in uvec4 aA; layout(location=6) in uint aB;
uniform int uVerts;
out vec3 vWP; out vec3 vN; out vec4 vInfo; out vec3 vBase; out vec3 vTip; out float vGust; out vec3 vT;
void main(){
  vec2 gw=unpackHalf2x16(aB); float wt0=gw.y;
  if(wt0==0.0){ gl_Position=vec4(0.0,0.0,-2.0,1.0); vWP=vec3(0.0); vN=vec3(0.0,1.0,0.0); vInfo=vec4(0.0); vBase=vec3(0.0); vTip=vec3(0.0); vGust=0.0; vT=vec3(0.0,1.0,0.0); return; }
  bool reed=wt0<0.0; wt0=abs(wt0);
  int vid=gl_VertexID, last=uVerts-1;
  float t=vid>=last?1.0:float(vid/2)/float(last/2);
  float side=vid>=last?0.0:float(vid%2)*2.0-1.0;
  float it=1.0-t;
  vec3 P=it*it*aP0+2.0*it*t*aP1+t*t*aP2;
  vec3 T=normalize(2.0*it*(aP1-aP0)+2.0*t*(aP2-aP1)+vec3(0.0,1e-4,0.0));
  vec3 S=vec3(aS.x,0.0,aS.y);
  float wt=wt0*mix(0.8,1.0,smoothstep(0.0,0.3,t))*(1.0-smoothstep(0.3,1.0,t)*0.55);
  P+=S*side*wt*0.5;
  vec3 N=normalize(cross(S,T));
  N=normalize(N+S*side*0.45);
  vec2 c0=unpackHalf2x16(aA.x), c1=unpackHalf2x16(aA.y), c2=unpackHalf2x16(aA.z), cf=unpackHalf2x16(aA.w);
  vWP=P; vN=N; vInfo=vec4(t,cf.x,cf.y,reed?1.0:0.0); vBase=vec3(c1.y,c2); vTip=vec3(c0,c1.x); vGust=gw.x; vT=T;
  gl_Position=uVP*vec4(P,1.0);
}
`;
SH.nullFS = `
out vec4 o;
void main(){ o=vec4(0.0); }
`;
SH.grassFS = `
in vec3 vWP; in vec3 vN; in vec4 vInfo; in vec3 vBase; in vec3 vTip; in float vGust; in vec3 vT;
out vec4 o;
void main(){
  vec3 N=normalize(vN); vec3 V=normalize(uCamPos-vWP); vec3 L=uSunDir;
  if(dot(N,V)<0.0) N=-N;
  float t=vInfo.x;
  vec3 alb=mix(vBase,vTip,smoothstep(0.0,0.9,t));
  alb=mix(alb,vec3(0.45,0.5,0.15),vInfo.y*smoothstep(0.4,1.0,t)*0.5);
  alb=mix(alb,alb*vec3(1.1,1.12,0.94),smoothstep(0.6,1.0,t)*0.35);
  alb=mix(alb,alb*vec3(1.3,1.27,1.05)+vec3(0.012,0.014,0.004),vGust*smoothstep(0.2,1.0,t)*0.45);
  float sh=shadowAt(vWP,0.003);
  // 太阳在叶片背后时透出暖黄绿，逆光看过去整片发亮
  float tr=clamp(-dot(N,L),0.0,1.0)*(0.45+0.55*pow(clamp(dot(-V,L)*0.5+0.5,0.0,1.0),2.0))*(0.25+0.75*t);
  vec3 Nu=normalize(N+vec3(0.0,0.3,0.0));
  float ndl=clamp(dot(Nu,L)*0.6+0.4,0.0,1.0);
  float ao=mix(0.24+vInfo.z*0.5,1.0,smoothstep(0.0,0.85,t));
  // 丝光沿叶片走向，风把叶子压弯的地方一片片反光
  vec3 T=normalize(vT); vec3 H=normalize(V+L);
  float th=dot(T,H);
  float sp=pow(sqrt(max(1.0-th*th,0.0)),64.0)*(0.07+0.18*vGust+uRain*0.35)*smoothstep(0.25,1.0,t)*clamp(dot(Nu,L)*0.5+0.6,0.0,1.0);
  sp+=pow(max(dot(Nu,H),0.0),28.0)*uRain*0.4*t;
  vec3 col=alb*(uSunCol*(ndl+tr*TRC*(0.9+0.9*tr*t))*sh+hemi(Nu)*ao)+uSunCol*mix(vec3(0.9,0.95,0.8),alb*5.0,0.35)*sp*sh;
  o=vec4(applyFog(col,vWP),uwA(vWP.y));
}
`;

// ---------- 野花：与草同一套弯折 ----------
SH.flowerVS = `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNor;
layout(location=2) in vec4 aCol;
layout(location=3) in vec4 aInst;
uniform float uPuff;
out vec3 vWP; out vec3 vN; out vec3 vC; out float vPuff;
const vec3 PAL[5]=vec3[5](vec3(0.62,0.6,0.55),vec3(0.75,0.42,0.03),vec3(0.7,0.2,0.34),vec3(0.36,0.27,0.7),vec3(0.75,0.24,0.04));
void main(){
  vec2 pos=aInst.xy; float sc=aInst.w;
  vec4 w=worldAt(pos);
  float cut, gust; vec2 b=bendAt(pos,w.r,fract(aInst.z*7.31),cut,gust);
  float L=length(b); vec2 bd=b/max(L,1e-4);
  float phi=min(L,1.4)*0.95, phm=phi*0.7;
  vec3 dT=vec3(bd.x*sin(phi),cos(phi),bd.y*sin(phi));
  vec3 dM=vec3(bd.x*sin(phm),cos(phm),bd.y*sin(phm));
  float blown=uPuff>0.5?aInst.z:0.0;
  float h=(0.4+0.2*fract(aInst.z*13.1+aInst.x))*sc*max(1.0-cut*0.85,0.12);
  vec3 P0=vec3(pos.x,w.r-0.02,pos.y), P1=P0+dM*h*0.55, P2=P1+dT*h*0.5;
  vec3 P; vec3 N;
  if(aCol.a<0.5){
    float t=aPos.y, it=1.0-t;
    P=it*it*P0+2.0*it*t*P1+t*t*P2;
    vec3 T=normalize(2.0*it*(P1-P0)+2.0*t*(P2-P1)+vec3(0.0,1e-4,0.0));
    vec3 S=normalize(cross(T,vec3(0.3,0.0,1.0)));
    P+=S*aPos.x*0.014; N=normalize(cross(S,T)+S*aPos.x*0.5);
    vC=vec3(0.06,0.16,0.03)*(0.6+0.6*t);
  } else {
    vec3 up=normalize(P2-P1);
    vec3 ax=normalize(cross(up,vec3(0.0,0.0,1.0)+up.zxy*0.1)); vec3 az=cross(ax,up);
    float hide=1.0-step(0.3,cut);
    vec3 lp=aPos*sc*0.062*hide*(uPuff>0.5?mix(1.0,0.28,blown):1.0);
    P=P2+ax*lp.x+up*lp.y+az*lp.z;
    N=normalize(ax*aNor.x+up*aNor.y+az*aNor.z);
    int hi=int(aInst.z*4.999);
    vC=aCol.r>0.5?PAL[hi]:vec3(0.6,0.38,0.03);
    if(uPuff>0.5) vC=mix(vec3(0.5,0.5,0.47),vec3(0.3,0.27,0.12),blown);
  }
  vWP=P; vN=N; vPuff=uPuff*(1.0-blown)*aCol.a;
  gl_Position=uVP*vec4(P,1.0);
}
`;
SH.flowerFS = `
in vec3 vWP; in vec3 vN; in vec3 vC; in float vPuff;
out vec4 o;
void main(){
  vec3 N=normalize(vN); vec3 V=normalize(uCamPos-vWP); if(dot(N,V)<0.0) N=-N;
  float sh=shadowAt(vWP,0.003);
  float ndl=clamp(dot(N,uSunDir)*0.6+0.4,0.0,1.0);
  vec3 col=vC*(uSunCol*ndl*sh+hemi(N));
  // 绒球透光：逆光时边缘发亮
  float rim=pow(1.0-abs(dot(N,V)),2.0);
  col+=vPuff*(uSunCol*sh*(0.05+0.2*pow(clamp(dot(-V,uSunDir)*0.5+0.5,0.0,1.0),3.0))*rim+uSkyCol*0.08*rim);
  o=vec4(applyFog(col,vWP),uwA(vWP.y));
}
`;

// ---------- 高芦苇：两片交叉的茎带 + 三片垂叶 + 顶端芦花 ----------
SH.reedVS = `
layout(location=0) in vec4 aA;   // 部件(0/1 茎, 2 叶), t, 侧, 叶序
layout(location=3) in vec4 aI;   // x z 高 种子
uniform int uKind;               // 0 芦苇, 1 狗尾巴草
out vec3 vWP; out vec3 vN; out vec4 vInfo;
void main(){
  bool fox=uKind==1;
  vec2 pos=aI.xy; float H=aI.z, sd=aI.w;
  vec4 w=worldAt(pos);
  float cut, gust; vec2 b=bendAt(pos,w.r,sd,cut,gust);
  b+=uWind.xy*uWind.z*0.24*sin(uTime*1.2+sd*TAU+dot(pos,uWind.xy)*0.35);
#ifdef MARSH
  b*=fox?1.1:0.6;
  if(!fox) b+=uWind.xy*(0.18+0.12*fract(sd*5.3));
#else
  b*=fox?1.1:1.3;
#endif
  float la=sd*TAU*3.7; b+=vec2(cos(la),sin(la))*(0.05+0.12*fract(sd*17.0));
  float L=length(b); vec2 bd=b/max(L,1e-4);
  float phi=min(L,1.5)*0.9;
  vec3 dM=vec3(bd.x*sin(phi*0.3),cos(phi*0.3),bd.y*sin(phi*0.3));
  vec3 dT=vec3(bd.x*sin(phi*1.15),cos(phi*1.15),bd.y*sin(phi*1.15));
  float h=H*max(1.0-cut*0.8,0.18);
  vec3 P0=vec3(pos.x,w.r-0.05,pos.y), P1=P0+dM*h*0.55, P2=P1+dT*h*0.5;
  int part=int(aA.x+0.5); float t=aA.y, side=aA.z;
  vec3 P, N; float plume=0.0;
  if(part<2){
    float it=1.0-t;
    P=it*it*P0+2.0*it*t*P1+t*t*P2;
    vec3 T=normalize(2.0*it*(P1-P0)+2.0*t*(P2-P1)+vec3(0.0,1e-4,0.0));
    vec3 R=vec3(cos(sd*31.0),0.0,sin(sd*31.0));
    vec3 Sa=normalize(cross(T,R)); vec3 Sb=normalize(cross(T,Sa));
    vec3 S=part==0?Sa:Sb;
    float p0=fox?0.7:0.76, pl=1.0-p0;
    float pk=smoothstep(p0,p0+0.04,t)*(1.0-step(0.3,cut));
    float pw=pk*(fox?0.03:0.038)*pow(max(sin(3.14159*(t-p0)/pl),0.0),fox?0.35:0.6);
    // 穗头低垂：朝弯折方向点头（狗尾巴草垂得更厉害）
    float nod=pow(max(t-p0+0.02,0.0)/pl,2.0)*h*((fox?0.42:0.07)+0.06*fract(sd*7.3)+min(L,1.5)*0.05);
    P+=vec3(bd.x,0.0,bd.y)*nod-vec3(0.0,nod*0.45,0.0);
    P+=S*side*(0.012*(1.0-t*0.45)+pw);
    N=normalize(cross(S,T)+S*side*0.7);
    plume=pk;
  } else {
    float k=aA.w, t0=0.06+0.1*k, it=1.0-t0;
    vec3 A0=it*it*P0+2.0*it*t0*P1+t0*t0*P2;
    float a=sd*TAU*2.0+k*2.3; vec3 o=vec3(cos(a),0.0,sin(a));
    float LL=h*(fox?0.24+0.05*k:0.32+0.08*k), s=t;
    vec3 wb=vec3(bd.x,0.0,bd.y)*min(L,1.5);
    P=A0+o*LL*s*0.5+vec3(0.0,LL*(s*0.95-s*s*0.7),0.0)+wb*LL*0.45*s*s;
    vec3 T=normalize(o*0.5+vec3(0.0,0.95-1.4*s,0.0)+wb*0.9*s);
    vec3 S=normalize(vec3(-o.z,0.0,o.x));
    P+=S*side*0.026*pow(1.0-s,0.6);
    N=normalize(cross(S,T));
  }
  vWP=P; vN=N; vInfo=vec4(plume,t,gust,float(part));
  gl_Position=uVP*vec4(P,1.0);
}
`;
SH.reedFS = `
in vec3 vWP; in vec3 vN; in vec4 vInfo;
uniform int uKind;
out vec4 o;
void main(){
  vec3 N=normalize(vN); vec3 V=normalize(uCamPos-vWP); if(dot(N,V)<0.0) N=-N;
  float t=vInfo.y, pl=vInfo.x;
  vec3 stem=vInfo.w>1.5?mix(vec3(0.04,0.075,0.02),vec3(0.17,0.21,0.06),t):mix(vec3(0.07,0.085,0.025),vec3(0.3,0.26,0.11),t);
  float fluff=texture(uNoise,vWP.xz*4.0+vWP.y*6.0).g;
  vec3 plC=mix(vec3(0.15,0.085,0.07),vec3(0.36,0.27,0.18),smoothstep(0.78,1.0,t)*0.7+fluff*0.3);
  if(uKind==1){
    stem=vInfo.w>1.5?mix(vec3(0.04,0.1,0.02),vec3(0.12,0.24,0.04),t):mix(vec3(0.05,0.11,0.022),vec3(0.14,0.25,0.045),t);
    plC=mix(vec3(0.26,0.33,0.08),vec3(0.52,0.52,0.2),fluff*0.5+smoothstep(0.75,1.0,t)*0.5);
  }
#ifdef MARSH
  // 夕照下的芦苇：杆子是麦秆色，穗头是带点粉的米白，逆光时整串发亮
  if(uKind==0){
    stem=vInfo.w>1.5?mix(vec3(0.07,0.065,0.025),vec3(0.3,0.24,0.08),t):mix(vec3(0.09,0.075,0.03),vec3(0.42,0.32,0.12),t);
    plC=mix(vec3(0.3,0.22,0.15),vec3(0.62,0.5,0.36),smoothstep(0.78,1.0,t)*0.6+fluff*0.4);
  } else {
    stem=vInfo.w>1.5?mix(vec3(0.06,0.07,0.02),vec3(0.2,0.2,0.06),t):mix(vec3(0.07,0.08,0.025),vec3(0.24,0.22,0.07),t);
    plC=mix(vec3(0.36,0.3,0.1),vec3(0.6,0.5,0.22),fluff*0.5+smoothstep(0.75,1.0,t)*0.5);
  }
  float bk=1.3;
#else
  float bk=0.45;
#endif
  vec3 alb=mix(stem,plC,pl);
  float sh=shadowAt(vWP,0.004);
  float ndl=clamp(dot(N,uSunDir)*0.6+0.4,0.0,1.0);
  float back=pow(clamp(dot(-V,uSunDir)*0.5+0.5,0.0,1.0),2.0);
  vec3 col=alb*(uSunCol*(ndl+back*(0.25+pl*bk))*sh+hemi(N));
  col*=1.0+vInfo.z*0.15;
  o=vec4(applyFog(col,vWP),uwA(vWP.y));
}
`;

// ---------- 树、石、竹（合并静态网格，顶点色 a = 摇摆权重，≥0.45 视为树冠） ----------
SH.propsVS = `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNor;
layout(location=2) in vec4 aCol;
out vec3 vWP; out vec3 vN; out vec4 vC;
void main(){
  vec3 p=aPos; float sw=aCol.a;
  float ph=uTime*1.3+aPos.x*0.23+aPos.z*0.19;
  vec2 off=vec2(sin(ph),cos(ph*0.87))*0.04+uWind.xy*uWind.z*(0.06+0.05*sin(uTime*0.7+aPos.x*0.1));
  p.xz+=off*sw*sw*1.4;
  vWP=p; vN=aNor; vC=aCol;
  gl_Position=uVP*vec4(p,1.0);
}
`;
SH.propsFS = `
in vec3 vWP; in vec3 vN; in vec4 vC;
uniform vec4 uPScr; uniform vec2 uRes;
out vec4 o;
const float BAYER[16]=float[16](0.0,8.0,2.0,10.0,12.0,4.0,14.0,6.0,3.0,11.0,1.0,9.0,15.0,7.0,13.0,5.0);
void main(){
  if(vC.a>0.45&&uPScr.w>0.5){
    vec2 d=(gl_FragCoord.xy/uRes-uPScr.xy)*vec2(uRes.x/uRes.y,1.0);
    float fade=1.0-smoothstep(0.06,0.13,length(d));
    if(fade>0.0&&length(vWP-uCamPos)<uPScr.z-0.4){
      ivec2 q=ivec2(gl_FragCoord.xy)&3;
      if((BAYER[q.y*4+q.x]+0.5)/16.0<fade*0.9) discard;
    }
  }
  vec3 N=normalize(vN); vec3 V=normalize(uCamPos-vWP); if(dot(N,V)<0.0) N=-N;
  float sh=shadowAt(vWP+N*0.06,0.004);
#ifdef MARSH
  float ndl=clamp(dot(N,uSunDir)*0.6+0.4,0.0,1.0);
#else
  float ndl=clamp(dot(N,uSunDir)*0.7+0.3,0.0,1.0);
#endif
  float rim=pow(1.0-max(dot(N,V),0.0),3.0);
  vec3 alb=vC.rgb;
  vec3 col=alb*(uSunCol*ndl*sh+hemi(N))+alb*rim*uSkyCol*0.8*step(0.45,vC.a);
#ifdef MARSH
  // 逆光的树冠边缘透出一圈金光
  col+=alb*uSunCol*pow(clamp(dot(-V,uSunDir)*0.5+0.5,0.0,1.0),3.0)*rim*1.3*step(0.45,vC.a);
#endif
  vec3 H=normalize(V+uSunDir);
  col+=uSunCol*pow(max(dot(N,H),0.0),30.0)*0.05*sh;
  o=vec4(applyFog(col,vWP),uwA(vWP.y));
}
`;

// ---------- 角色与小部件（每件一个模型矩阵） ----------
SH.partVS = `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNor;
uniform mat4 uModel;
out vec3 vWP; out vec3 vN; out vec3 vL;
void main(){
  vec4 wp=uModel*vec4(aPos,1.0);
  vWP=wp.xyz; vN=transpose(inverse(mat3(uModel)))*aNor; vL=aPos;
  gl_Position=uVP*wp;
}
`;
SH.partFS = `
in vec3 vWP; in vec3 vN; in vec3 vL;
uniform vec3 uColor; uniform vec4 uMat;   // 光泽, 花纹, 自发光, 湿度
out vec4 o;
void main(){
  vec3 N=normalize(vN); if(!gl_FrontFacing) N=-N;
  vec3 V=normalize(uCamPos-vWP);
  vec3 alb=uColor;
  int pat=int(uMat.y+0.5);
  if(pat==1){                       // 斗笠：竹篾编纹，内侧更暗
    float ang=atan(vL.z,vL.x), rr=length(vL.xz);
    float weave=0.5+0.5*sin(ang*44.0+sin(rr*30.0)*1.5);
    float ring=0.5+0.5*sin(rr*70.0);
    alb*=0.72+0.28*mix(weave,ring,0.45);
    alb*=mix(1.0,0.75,smoothstep(0.18,0.05,vL.y)*step(0.8,rr));
    if(!gl_FrontFacing) alb*=0.42;
  } else if(pat==2){                // 剑身：冷色金属，刃口更亮
    alb=mix(vec3(0.5,0.56,0.62),vec3(0.95,0.97,1.0),smoothstep(0.1,0.45,abs(vL.x)+abs(vL.z)));
  } else if(pat==3){                // 心魔的剑：乌黑剑身，刃口一线暗红
    alb=mix(vec3(0.03,0.025,0.03),vec3(0.42,0.04,0.03),smoothstep(0.1,0.45,abs(vL.x)+abs(vL.z)));
  }
  float sh=shadowAt(vWP+N*0.02,0.0015);
  float ndl=clamp(dot(N,uSunDir)*0.75+0.25,0.0,1.0);
  float rim=pow(1.0-max(dot(N,V),0.0),3.0);
  vec3 H=normalize(V+uSunDir);
  float gl=uMat.x+uMat.w*0.5;
  float sp=pow(max(dot(N,H),0.0),mix(16.0,90.0,gl))*gl*(pat>=2?3.0:1.2);
  vec3 em=pat==2?vec3(0.55,0.85,1.35):pat==3?vec3(2.2,0.16,0.06):alb;   // 剑身蓄力时发光：侠客冷蓝白，心魔暗红
  vec3 col=alb*(uSunCol*ndl*sh+hemi(N)*1.1)+uSunCol*sp*sh+rim*uSkyCol*0.35*(0.4+alb)+em*uMat.z;
  o=vec4(applyFog(col,vWP),uwA(vWP.y));
}
`;

// ---------- 锦鲤（实例化，尾巴摆动） ----------
SH.koiVS = `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNor;
layout(location=3) in vec4 aI;   // x y z 朝向
layout(location=4) in vec4 aJ;   // 相位 尺寸 种子 -
out vec3 vWP; out vec3 vN; out vec3 vL; out float vSeed;
void main(){
  vec3 p=aPos; float z=p.z;
  float sw=smoothstep(0.2,-0.55,z);
  p.x+=sin(aJ.x-z*6.0)*0.07*sw;
  p*=aJ.y;
  vec3 n=aNor;
  float c=cos(aI.w), s=sin(aI.w);
  vec3 wp=vec3(aI.x+p.x*c+p.z*s, aI.y+p.y, aI.z-p.x*s+p.z*c);
  vN=vec3(n.x*c+n.z*s,n.y,-n.x*s+n.z*c);
  vWP=wp; vL=aPos; vSeed=aJ.z;
  gl_Position=uVP*vec4(wp,1.0);
}
`;
SH.koiFS = `
in vec3 vWP; in vec3 vN; in vec3 vL; in float vSeed;
out vec4 o;
void main(){
  vec3 N=normalize(vN); if(!gl_FrontFacing) N=-N;
  vec3 V=normalize(uCamPos-vWP);
  float n=texture(uNoise,vL.xz*vec2(1.6,0.7)+vSeed*7.0).r;
  vec3 white=vec3(0.92,0.9,0.85), red=vec3(0.95,0.2,0.02), gold=vec3(1.0,0.55,0.05);
  vec3 alb=vSeed<0.25?mix(gold,white,smoothstep(0.55,0.62,n)):mix(white,red,smoothstep(0.42,0.5,n));
  if(vSeed>0.8) alb=mix(alb,vec3(0.03),smoothstep(0.66,0.72,texture(uNoise,vL.xz*2.3+vSeed*3.0).g));
  alb*=mix(1.0,0.7,smoothstep(-0.2,-0.45,vL.z));
  float ndl=clamp(dot(N,uSunDir)*0.6+0.4,0.0,1.0);
  vec3 H=normalize(V+uSunDir);
  vec3 col=alb*(uSunCol*ndl*0.9+hemi(N))+uSunCol*pow(max(dot(N,H),0.0),60.0)*0.4;
  o=vec4(col,uwA(vWP.y));
}
`;

// ---------- 睡莲（实例化，随水波起伏倾斜） ----------
SH.lilyVS = `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNor;
layout(location=2) in vec4 aCol;
layout(location=3) in vec4 aI;   // x z 旋转 尺寸
layout(location=4) in vec4 aJ;   // 有花 色调 相位 -
out vec3 vWP; out vec3 vN; out vec3 vC; out vec3 vL; out float vPat;
void main(){
  if(aCol.a<0.5&&aJ.x<0.5){ gl_Position=vec4(0.0,0.0,-2.0,1.0); vWP=vec3(0.0); vN=vec3(0.0); vC=vec3(0.0); vL=vec3(0.0); vPat=0.0; return; }
  float c=cos(aI.z), s=sin(aI.z);
  vec3 lp=aPos*aI.w;
  vec3 p=vec3(c*lp.x-s*lp.z,lp.y,s*lp.x+c*lp.z);
  vec3 n=vec3(c*aNor.x-s*aNor.z,aNor.y,s*aNor.x+c*aNor.z);
  float e=uSimW.z/256.0;
  float h0=simAt(aI.xy);
  vec2 g=vec2(simAt(aI.xy+vec2(e,0.0))-simAt(aI.xy-vec2(e,0.0)),simAt(aI.xy+vec2(0.0,e))-simAt(aI.xy-vec2(0.0,e)))/(2.0*e);
  g=clamp(g,-0.6,0.6);
  p.y+=dot(p.xz,g)*0.8;
  vec3 wp=vec3(aI.x,WL+0.012+h0*0.9+sin(uTime*1.3+aJ.z)*0.006,aI.y)+p;
  vN=normalize(n-vec3(g.x,0.0,g.y)*0.8);
  vWP=wp; vC=aCol.rgb*mix(0.82,1.18,aJ.y); vL=aPos; vPat=aCol.a;
  gl_Position=uVP*vec4(wp,1.0);
}
`;
SH.lilyFS = `
in vec3 vWP; in vec3 vN; in vec3 vC; in vec3 vL; in float vPat;
out vec4 o;
void main(){
  vec3 V=normalize(uCamPos-vWP);
  vec3 N=normalize(vN); if(dot(N,V)<0.0) N=-N;
  vec3 alb=vC;
  if(vPat>0.5){
    float r=length(vL.xz), a=atan(vL.z,vL.x);
    float vein=smoothstep(0.1,0.0,abs(fract(a*15.0/TAU)-0.5))*smoothstep(0.08,0.3,r);
    alb=mix(alb,alb*1.45+vec3(0.01,0.025,0.0),vein*0.45);
    alb=mix(alb,vec3(0.2,0.2,0.04),smoothstep(0.86,1.0,r)*0.45);
  }
  float sh=shadowAt(vWP+vec3(0.0,0.08,0.0),0.004);
  float ndl=clamp(dot(N,uSunDir)*0.7+0.3,0.0,1.0);
  vec3 H=normalize(V+uSunDir);
  float sp=pow(max(dot(N,H),0.0),70.0)*(vPat>0.5?0.6:0.15);
  vec3 col=alb*(uSunCol*ndl*sh+hemi(N))+uSunCol*sp*sh;
  o=vec4(applyFog(col,vWP),0.0);
}
`;

// ---------- 水面 ----------
SH.waterVS = `
layout(location=0) in vec2 aXZ;
out vec3 vWP;
void main(){ vWP=vec3(aXZ.x,WL,aXZ.y); gl_Position=uVP*vec4(vWP,1.0); }
`;
SH.waterFS = `
in vec3 vWP;
uniform sampler2D uScene; uniform vec2 uRes; uniform float uSwim;
out vec4 o;
void main(){
  vec4 w=worldAt(vWP.xz);
  float depth=WL-w.r;
  if(depth<-0.03) discard;
  vec2 p=vWP.xz;
  float cell=uSimW.z/512.0;
  vec2 g=vec2(simAt(p+vec2(cell,0.0))-simAt(p-vec2(cell,0.0)),simAt(p+vec2(0.0,cell))-simAt(p-vec2(0.0,cell)))/(2.0*cell);
  float t=uTime, ex=1.0/256.0;
  vec2 q1=p*0.11+vec2(t*0.013,t*0.008), q2=p*0.19+vec2(-t*0.01,t*0.015);
  float a0=texture(uNoise,q1).b, b0=texture(uNoise,q2).b;
  vec2 det=vec2(a0-texture(uNoise,q1+vec2(ex,0.0)).b,a0-texture(uNoise,q1+vec2(0.0,ex)).b)*1.6
          +vec2(b0-texture(uNoise,q2+vec2(ex,0.0)).b,b0-texture(uNoise,q2+vec2(0.0,ex)).b)*1.1;
  det*=0.5+uWind.z*0.6+uRain*0.8;
  vec3 N=normalize(vec3(-g.x+det.x,1.0,-g.y+det.y));
  vec3 V=normalize(uCamPos-vWP);
  vec2 suv=gl_FragCoord.xy/uRes;
  vec2 off=N.xz*0.045*smoothstep(0.0,0.4,depth);
  vec4 sc=texture(uScene,suv+off);
  if(sc.a<0.002) sc=texture(uScene,suv);
  float dB=sc.a*2.0;
  float path=dB*(1.0+0.7*(1.0-V.y));
  vec3 absorb=exp(-path*vec3(2.1,0.72,0.5));
  vec3 deepC=vec3(0.01,0.045,0.05)*(uSkyCol*1.3+uSunCol*0.22);
  vec3 col=sc.rgb*absorb+deepC*(1.0-absorb);
  vec3 R=reflect(-V,N);
  vec3 sky=mix(uFogCol*1.1,uSkyCol*1.7,clamp(R.y,0.0,1.0));
#ifdef MARSH
  // 夕阳下的浅水是一面暖色的镜子：低处映着金色的霞，高处是淡淡的玫瑰色，朝太阳那边最亮
  vec2 sd=normalize(uSunDir.xz+1e-4);
  float sunSide=pow(clamp(dot(normalize(R.xz+1e-4),sd)*0.5+0.5,0.0,1.0),2.0);
  vec3 hiSky=vec3(0.33,0.18,0.15)*(1.0-uRain*0.3);
  sky=mix(uFogCol*0.95,hiSky,smoothstep(0.1,0.8,R.y));
  sky=mix(sky,uFogCol*1.35,sunSide*sunSide*0.75);
  col*=vec3(0.9,0.8,0.66);   // 水底被水浸着，比干泥稍暗、稍暖
  float fr=0.07+0.93*pow(1.0-max(dot(N,V),0.0),5.0);
#else
  float fr=0.02+0.98*pow(1.0-max(dot(N,V),0.0),5.0);
#endif
  float sh=shadowAt(vWP,0.002);
  col=mix(col,sky,fr*(0.55+0.45*sh));
  vec3 H=normalize(V+uSunDir);
  float nh=max(dot(N,H),0.0);
  col+=uSunCol*(pow(nh,700.0)*10.0+pow(nh,90.0)*0.3)*sh;
  float sim=simAt(p);
  float fn=texture(uNoise,p*0.6+t*0.02).g;
#ifdef MARSH
  // 日光带：顺着太阳的方向从脚下铺开一条金路，越远越宽越亮；路上碎金一闪一闪，风大闪得更密
  vec2 vd=normalize(vWP.xz-uCamPos.xz+1e-4);
  float along=dot(vd,sd), far=smoothstep(4.0,30.0,length(vWP.xz-uCamPos.xz));
  float lane=smoothstep(0.7,0.99,along)*(0.35+0.65*far);
  float wk=0.6+0.4*min(uWind.z,1.5);
  float s1=texture(uNoise,p*0.35+N.xz*0.3+vec2(t*0.035,-t*0.02)).b, s2=texture(uNoise,p*0.47-N.xz*0.25-vec2(t*0.025,t*0.04)).b;
  float sv=s1*s2, th=mix(0.52,0.34,lane*wk);
  float spark=smoothstep(th,th+0.05,sv);
  float sheen=lane*(0.06+0.1*smoothstep(0.15,0.5,sv));
  col+=uSunCol*sh*(sheen+spark*(0.12+3.0*lane)*smoothstep(0.2,0.8,along));
  float foam=smoothstep(0.012,0.0,depth-(fn-0.5)*0.02)*0.2;
#else
  float foam=smoothstep(0.05,0.0,depth-(fn-0.5)*0.05)*0.35;
#endif
  foam+=smoothstep(0.03,0.08,sim)*0.45*fn;
  float pd=length(p-uPlayer.xz);
  foam+=uSwim*smoothstep(0.58,0.44,pd)*smoothstep(0.3,0.44,pd)*(0.4+0.6*fn)*0.8;
  col=mix(col,vec3(0.88,0.92,0.94)*(uSunCol*0.32*sh+uSkyCol*0.9),clamp(foam,0.0,1.0));
  vec3 base=texture(uScene,suv).rgb;
  col=mix(base,col,smoothstep(-0.03,0.03,depth));
  o=vec4(applyFog(col,vWP),0.0);
}
`;

// ---------- 粒子：水珠、草屑、花瓣、蝴蝶、雨丝 ----------
SH.particleVS = `
layout(location=0) in vec2 aQ;
layout(location=1) in vec4 aP;
layout(location=2) in vec4 aC;
layout(location=3) in vec4 aX;
uniform vec3 uCamR; uniform vec3 uCamU;
out vec2 vQ; out vec4 vC; out float vT;
void main(){
  float c=cos(aX.x), s=sin(aX.x);
  vec2 q=vec2(aQ.x*aX.z,aQ.y);
  q=vec2(c*q.x-s*q.y,s*q.x+c*q.y);
  vec3 wp=aP.xyz+(uCamR*q.x+uCamU*q.y)*aP.w;
  vQ=aQ; vC=aC; vT=aX.y;
  gl_Position=uVP*vec4(wp,1.0);
}
`;
SH.particleFS = `
in vec2 vQ; in vec4 vC; in float vT;
out vec4 o;
void main(){
  int ty=int(vT+0.5);
  vec2 q=vQ; float a; vec3 col=vC.rgb; float lit=1.0;
  if(ty==0){ float r=length(q); a=smoothstep(1.0,0.5,r); col+=smoothstep(0.45,0.0,length(q-vec2(-0.3,0.35)))*0.9; }
  else if(ty==1){ a=smoothstep(0.06,-0.06,abs(q.x)-(1.0-q.y*q.y)*0.95); col*=0.75+0.35*(q.x+1.0)*0.5; }
  else if(ty==2){ float e=length(q*vec2(1.0,0.78)); a=smoothstep(1.0,0.85,e)*(1.0-smoothstep(0.16,0.0,abs(q.x))*step(0.6,q.y)); col*=0.85+0.3*(1.0-e); }
  else if(ty==3){
    float w1=length(vec2(abs(q.x)-0.5,q.y-0.22))-0.48;
    float w2=length(vec2(abs(q.x)-0.36,q.y+0.42))-0.3;
    float wing=min(w1,w2);
    a=smoothstep(0.04,-0.04,wing);
    col=mix(col,col*0.25,smoothstep(-0.12,0.0,wing));
    float body=smoothstep(0.08,0.04,abs(q.x))*smoothstep(0.75,0.6,abs(q.y));
    col=mix(col,vec3(0.04),body); a=max(a,body);
  }
  else if(ty==4){ a=smoothstep(1.0,0.0,abs(q.x))*smoothstep(1.0,0.5,abs(q.y))*0.55; lit=0.0; }
  else if(ty==7){                   // 格挡星芒：十字光 + 亮心
    vec2 b=abs(q);
    a=max(exp(-b.x*11.0)*exp(-b.y*1.6),exp(-b.y*11.0)*exp(-b.x*1.6))+exp(-dot(q,q)*7.0)*0.9; lit=0.0;
  }
  else if(ty==8){ a=pow(max(1.0-abs(q.x),0.0),2.0)*smoothstep(1.0,0.15,abs(q.y)); lit=0.0; }   // 火星：顺着飞行方向拉长
  else if(ty==9){                   // 蓄满锐利剑芒：细长十字锐光 + 菱形亮心，无糊边
    vec2 b=abs(q);
    float rx=smoothstep(0.055*(1.0-b.y*0.92),0.008,b.x)*pow(max(1.0-b.y,0.0),1.3);
    float ry=smoothstep(0.055*(1.0-b.x*0.92),0.008,b.y)*pow(max(1.0-b.x,0.0),1.3);
    float core=smoothstep(0.14,0.02,b.x+b.y);
    a=max(max(rx,ry),core); lit=0.0;
  }
  else if(ty==6){
    float r=length(q), an=atan(q.y,q.x);
    float hair=smoothstep(0.5,1.0,0.5+0.5*cos(an*9.0))*smoothstep(1.0,0.35,r)*smoothstep(0.05,0.3,r);
    a=max(smoothstep(0.22,0.1,r),hair*0.55+smoothstep(1.0,0.0,r)*0.18);
  }
  else { a=exp(-dot(q,q)*3.5); lit=0.0; }
  a*=vC.a;
  if(a<0.01) discard;
  vec3 light=mix(vec3(1.0),uSunCol*0.55+uSkyCol*0.9,lit);
  o=vec4(col*light,a);
}
`;

// ---------- 剑气弧光 ----------
SH.arcVS = `
layout(location=0) in vec2 aUV;  // x: 0 尾 → 1 刀身；y: 0 内沿 → 1 剑尖
uniform vec4 uArc;   // 圆心 xyz, 每弧度升降（竖劈时是剑所在竖直面的朝向角）
uniform vec4 uArc2;  // 尾角, 头角, 内半径, 外半径
uniform float uShape; // 0 横扫刀光, 2 竖劈刀光, 3 落地冲击波整圈
out vec2 vUV;
void main(){
  float a=mix(uArc2.x,uArc2.y,aUV.x);
  float r=mix(uArc2.z,uArc2.w,aUV.y);
  vec3 wp;
  if(uShape>1.5&&uShape<2.5){ vec2 hd=vec2(-cos(uArc.w),sin(uArc.w)); wp=uArc.xyz+vec3(hd.x*cos(a)*r,sin(a)*r,hd.y*cos(a)*r); }
  else wp=uArc.xyz+vec3(-cos(a)*r,(a-uArc2.y)*uArc.w+(aUV.y-0.5)*0.05,sin(a)*r);
  vUV=aUV; gl_Position=uVP*vec4(wp,1.0);
}
`;
SH.arcFS = `
in vec2 vUV; uniform float uAlpha; uniform float uShape; uniform float uTint;   // 0 侠客冷白, 1 心魔暗红, 2 格挡金光
out vec4 o;
void main(){
  float x=vUV.x, y=vUV.y;
  // 冲击波整圈一样厚
  if(uShape>2.5) x=1.0;
  // 新月：越往尾部，内沿越往外收
  float inner=mix(0.96,0.32,pow(x,0.7));
  float body=smoothstep(inner,1.0,y)*smoothstep(1.0,0.94,y);
  float core=exp(-pow((1.0-y)*12.0,2.0))*smoothstep(0.0,0.5,x);
  float fade=pow(x,1.3);
  float streak=0.75+0.25*sin(y*52.0+x*4.0);
  float a=(body*body*0.5*streak+core*1.15)*fade*uAlpha;
  vec3 c=uShape>2.5?mix(vec3(0.75,0.7,0.55),vec3(1.25,1.22,1.12),core):mix(vec3(0.3,0.62,1.2),vec3(1.2,1.28,1.35),core);
  if(uTint>1.5) c=mix(vec3(1.2,0.7,0.25),vec3(2.4,2.0,1.4),core);
  else if(uTint>0.5) c=mix(vec3(0.55,0.02,0.015),vec3(1.8,0.28,0.1),core);
  o=vec4(c*a,0.0);
}
`;

// ---------- 心魔出招前地上的红色范围：贴着地形或水面铺一张网格 ----------
SH.zoneVS = `
layout(location=0) in vec2 aQ;
uniform vec4 uZ;    // 原点 x z, 朝向角, 0
uniform vec4 uZB;   // 网格中心(横, 前), 半宽, 半长
out vec2 vL; out vec3 vWP;
void main(){
  vec2 l=uZB.xy+aQ*uZB.zw;
  float c=cos(uZ.z), s=sin(uZ.z);
  vec2 xz=uZ.xy+vec2(c,-s)*l.x+vec2(s,c)*l.y;
  vWP=vec3(xz.x,max(worldAt(xz).r,0.0)+0.04,xz.y); vL=l;
  gl_Position=uVP*vec4(vWP,1.0);
}
`;
SH.zoneFS = `
in vec2 vL; in vec3 vWP;
uniform vec4 uZK;   // 形状(0 圆, 1 扇, 2 长条), 半宽, 半径/长度, 半角
uniform vec4 uZP;   // 进度, 透明度, 危招, 落刀闪光
uniform float uPass; // 0 先把底色压成红, 1 再叠发光的边和推进线
out vec4 o;
void main(){
  vec2 p=vL; float d, fill;
  if(uZK.x<0.5){ float r=length(p); d=r-uZK.z; fill=r/uZK.z; }
  else if(uZK.x<1.5){
    float r=length(p), h=uZK.w; vec2 q=vec2(abs(p.x),p.y);
    float side=dot(q,vec2(sin(h),cos(h)))>0.0?q.x*cos(h)-q.y*sin(h):r;
    d=max(r-uZK.z,side); fill=r/uZK.z;
  } else { d=max(abs(p.x)-uZK.y,max(-p.y,p.y-uZK.z)); fill=p.y/uZK.z; }
  // 干净利落：实心细边线 + 平整的半透明红底 + 一道锐利的推进线，都用像素宽度抗锯齿，亮度压在辉光阈值下，只有落刀那一下闪亮
  float aa=fwidth(d)*0.75+1e-4;
  float inside=1.0-smoothstep(-aa,aa,d);
  float prog=uZP.x, fa=fwidth(fill)*0.75+1e-5;
  float done=inside*(1.0-smoothstep(prog-fa,prog+fa,fill));
  float edge=inside*(1.0-smoothstep(0.05-aa,0.05+aa,-d));
  float fl=0.03/uZK.z;
  float front=inside*(1.0-smoothstep(fl-fa,fl+fa,abs(fill-prog)))*step(0.02,prog)*step(prog,0.985);
  float dz=uZP.z;
  float edge2=dz*inside*(1.0-smoothstep(0.025-aa,0.025+aa,abs(-d-0.17)));
  float sv=(vWP.x+vWP.z)*1.5-uTime*1.4, sw=fwidth(sv)*0.75+1e-4, tri=abs(fract(sv)-0.5);
  float st=dz*inside*(1.0-smoothstep(0.22-sw,0.22+sw,tri));
  float fx=uZP.w*inside;
  if(uPass<0.5){
    float m=clamp(inside*0.3+done*0.28+st*0.12+fx*0.3,0.0,0.85)*uZP.y;
    vec3 tint=dz>0.5?vec3(0.62,0.08,0.12):vec3(1.0,0.2,0.15);
    o=vec4(mix(vec3(1.0),tint,m),1.0);
  } else {
    vec3 cE=dz>0.5?vec3(0.95,0.05,0.12):vec3(1.0,0.17,0.08), cF=vec3(1.0,0.5,0.3);
    vec3 c=cE*(edge*0.95+edge2*0.6+inside*0.03+done*0.12+st*0.08)+cF*front*1.0+cE*fx*1.1;
    o=vec4(c*uZP.y,0.0);
  }
}
`;

// ---------- 交互贴图：A=弹簧场(位移xy,速度zw)  B=(割草,足印,残留倒伏xy) ----------
SH.interFS = `
in vec2 vUV;
uniform sampler2D uPrevA; uniform sampler2D uPrevB; uniform vec2 uShift; uniform float uDt;
uniform vec4 uSt[16]; uniform vec4 uSd[16]; uniform int uN;
layout(location=0) out vec4 oA;
layout(location=1) out vec4 oB;
void main(){
  vec2 puv=vUV+uShift;
  vec4 A=vec4(0.0), B=vec4(0.0);
  if(puv.x>=0.0&&puv.y>=0.0&&puv.x<=1.0&&puv.y<=1.0){ vec4 a=texture(uPrevA,puv); vec4 b=texture(uPrevB,puv); A=DECA(a); B=DECB(b); }
  vec2 disp=A.xy, vel=A.zw, rest=B.zw;
  float cut=max(B.x-uDt*0.03,0.0), fp=max(B.y-uDt*0.022,0.0);
  rest*=exp(-uDt*0.11);
  vec2 wp=uInterW.xy+vUV*uInterW.z;
  vec2 tgt=vec2(0.0); float kc=0.0;
  for(int i=0;i<16;i++){
    if(i>=uN) break;
    vec4 st=uSt[i], sd=uSd[i];
    vec2 dv=wp-st.xy; float d=length(dv);
    float f=1.0-smoothstep(st.z*0.35,st.z,d);
    if(f<=0.0) continue;
    vec2 rad=dv/max(d,1e-3);
    if(st.w<0.5){
      vec2 dir=sd.xy*2.0+rad*0.9;
      vec2 push=dir/max(length(dir),1e-3)*sd.z;
      tgt=mix(tgt,push,f/max(kc+f,1e-3)); kc=max(kc,f);
      rest=mix(rest,push*1.3,f*sd.w);
    } else if(st.w<1.5) cut=max(cut,f*sd.z);
    else if(st.w<2.5) fp=max(fp,f*sd.z);
    else vel+=rad*sd.z*f*smoothstep(0.0,st.z*0.25,d);
  }
  // 弹簧：被压住时快速跟随，松开后带过冲地回弹
  for(int k=0;k<2;k++){
    float h=uDt*0.5;
    vec2 acc=(rest-disp)*62.0+(tgt-disp)*kc*300.0-vel*(3.2+kc*18.0);
    vel+=acc*h; disp+=vel*h;
  }
  float dl=length(disp); if(dl>1.7) disp*=1.7/dl;
  oA=ENCA(vec4(disp,vel)); oB=ENCB(vec4(cut,fp,rest));
}
`;

// ---------- 水波：高度场波动方程（r=高度, g=速度） ----------
SH.simFS = `
in vec2 vUV;
uniform sampler2D uPrev; uniform vec2 uTx; uniform vec2 uShift;
uniform vec4 uDr[24]; uniform int uDN;
out vec4 o;
// 水波窗口跟着企鹅滚动时，按偏移读上一帧，窗口外当作静水
vec4 prev(vec2 uv){ uv+=uShift; return (uv.x<0.0||uv.y<0.0||uv.x>1.0||uv.y>1.0)?vec4(0.0):texture(uPrev,uv); }
void main(){
  vec4 c=prev(vUV);
  float h=c.r, v=c.g;
  float l=prev(vUV-vec2(uTx.x,0.0)).r, r=prev(vUV+vec2(uTx.x,0.0)).r;
  float d=prev(vUV-vec2(0.0,uTx.y)).r, u=prev(vUV+vec2(0.0,uTx.y)).r;
  float a=prev(vUV+uTx).r, b=prev(vUV-uTx).r;
  float e=prev(vUV+vec2(uTx.x,-uTx.y)).r, f=prev(vUV+vec2(-uTx.x,uTx.y)).r;
  float lap=(l+r+d+u)*0.5+(a+b+e+f)*0.25-3.0*h;
  v+=lap*0.42;
  v*=0.992;
  h+=v;
  h*=0.998;
  vec2 wp=uSimW.xy+vUV*uSimW.z;
  for(int i=0;i<24;i++){ if(i>=uDN) break; vec4 dr=uDr[i]; vec2 dd=wp-dr.xy; h+=dr.w*exp(-dot(dd,dd)/(dr.z*dr.z)); }
  float ground=worldAt(wp).r;
  float wet=smoothstep(WL+0.01,WL-0.05,ground);
  o=vec4(h*wet,v*wet,0.0,1.0);
}
`;

// ---------- 后期 ----------
SH.downFS = `
in vec2 vUV; uniform sampler2D uSrc; uniform vec2 uTx;
out vec4 o;
void main(){
  vec3 c=texture(uSrc,vUV+uTx*vec2(-0.5,-0.5)).rgb+texture(uSrc,vUV+uTx*vec2(0.5,-0.5)).rgb+texture(uSrc,vUV+uTx*vec2(-0.5,0.5)).rgb+texture(uSrc,vUV+uTx*vec2(0.5,0.5)).rgb;
  o=vec4(c*0.25,1.0);
}
`;
SH.bokehFS = `
in vec2 vUV; uniform sampler2D uSrc; uniform vec2 uTx; uniform vec4 uFocus;   // 焦点y, 带宽, 过渡, 最大半径(px)
out vec4 o;
float coc(float y){ float d=y-uFocus.x; d*=d>0.0?1.25:1.0; return smoothstep(uFocus.y,uFocus.y+uFocus.z,abs(d)); }
void main(){
  float R=coc(vUV.y)*uFocus.w;
  if(R<0.5){ o=vec4(texture(uSrc,vUV).rgb,1.0); return; }
  vec3 acc=vec3(0.0); float ws=0.0;
  for(int i=0;i<44;i++){
    float fi=float(i)+0.5;
    float r=sqrt(fi/44.0)*R, th=fi*2.39996323;
    vec2 uv=vUV+vec2(cos(th),sin(th))*r*uTx;
    vec3 s=texture(uSrc,uv).rgb;
    float cs=coc(uv.y)*uFocus.w;
    float w=clamp(cs-r+1.0,0.0,1.0);
    float lum=dot(s,vec3(0.3,0.59,0.11));
    w*=1.0+smoothstep(1.6,4.5,lum)*3.0;
    acc+=s*w; ws+=w;
  }
  o=vec4(acc/max(ws,1e-4),1.0);
}
`;
SH.blurFS = `
in vec2 vUV; uniform sampler2D uSrc; uniform vec2 uDir; uniform float uThresh;
out vec4 o;
vec3 tap(vec2 uv){ vec3 c=texture(uSrc,uv).rgb; return uThresh>0.0?max(c-uThresh,0.0):c; }
void main(){
  vec3 c=tap(vUV)*0.2;
  c+=(tap(vUV+uDir*1.4)+tap(vUV-uDir*1.4))*0.17;
  c+=(tap(vUV+uDir*3.3)+tap(vUV-uDir*3.3))*0.13;
  c+=(tap(vUV+uDir*5.3)+tap(vUV-uDir*5.3))*0.07;
  c+=(tap(vUV+uDir*7.3)+tap(vUV-uDir*7.3))*0.03;
  o=vec4(c,1.0);
}
`;
SH.compFS = `
in vec2 vUV;
uniform sampler2D uScene; uniform sampler2D uBlur; uniform sampler2D uBloom;
uniform vec4 uFocus; uniform vec4 uGrade;   // 饱和度, 曝光, 暗角, 颗粒
uniform vec4 uFx; uniform vec3 uFlashC;    // 闪光, 径向冲击, 受伤红边, 褪色
out vec4 o;
vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.0,1.0); }
void main(){
  float d=vUV.y-uFocus.x; d*=d>0.0?1.25:1.0;
  float c=smoothstep(uFocus.y,uFocus.y+uFocus.z,abs(d));
  vec3 sharp, blur;
  vec2 cc=vUV-0.5;
  if(uFx.y>0.002){
    // 格挡那一下：从中心往外的冲击，红蓝错开
    vec2 off=cc*uFx.y*0.022; sharp=vec3(0.0); blur=vec3(0.0);
    for(int i=0;i<5;i++){ float k=float(i)/4.0; vec2 uv=vUV-cc*uFx.y*0.05*k;
      sharp+=vec3(texture(uScene,uv+off).r,texture(uScene,uv).g,texture(uScene,uv-off).b);
      blur+=texture(uBlur,uv).rgb; }
    sharp*=0.2; blur*=0.2;
  } else { sharp=texture(uScene,vUV).rgb; blur=texture(uBlur,vUV).rgb; }
  vec3 col=mix(sharp,blur,smoothstep(0.0,0.3,c));
  col+=texture(uBloom,vUV).rgb*0.22;
  col*=uGrade.y;
  col=aces(col);
  float l=dot(col,vec3(0.2126,0.7152,0.0722));
  col=mix(vec3(l),col,uGrade.x);
  col=clamp(col,0.0,1.0);
  col=mix(col,col*col*(3.0-2.0*col),0.3);
  col*=mix(vec3(1.0),vec3(1.03,1.0,0.95),smoothstep(0.4,1.0,l));
#ifdef MARSH
  col*=mix(vec3(1.0,0.93,0.8),vec3(1.05,1.0,0.88),smoothstep(0.2,0.8,l));
  col=mix(col,col*vec3(1.04,0.96,0.86),smoothstep(0.4,0.0,l)*0.6);
#else
  col=mix(col,col*vec3(0.94,0.98,1.05),smoothstep(0.4,0.0,l)*0.6);
#endif
  float lf=dot(col,vec3(0.2126,0.7152,0.0722));
  col=mix(col,vec3(lf)*vec3(1.02,0.95,0.9),uFx.w);
  col=mix(col,col*vec3(1.0,0.28,0.22)+vec3(0.12,0.0,0.0),uFx.z*smoothstep(0.18,0.72,length(cc*vec2(1.3,1.0))));
  col+=uFlashC*uFx.x*(1.0-lf*0.6);
  vec2 v=vUV-0.5; col*=1.0-dot(v,v)*uGrade.z;
  col=pow(col,vec3(1.0/2.2));
  float n=fract(sin(dot(gl_FragCoord.xy+fract(uTime)*91.0,vec2(12.9898,78.233)))*43758.5453);
  col+=(n-0.5)*uGrade.w;
  o=vec4(col,1.0);
}
`;
SH.depthFS = `
void main(){}
`;

// ---------- GLB 静态场景模型 ----------
SH.modelVS = `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNor;
layout(location=2) in vec2 aUV;
uniform mat4 uModel;
uniform mat3 uNormalMatrix;
out vec3 vWP; out vec3 vN; out vec2 vUV;
void main(){
  vec4 wp=uModel*vec4(aPos,1.0);
  vWP=wp.xyz; vN=uNormalMatrix*aNor; vUV=aUV;
  gl_Position=uVP*wp;
}
`;

const MODEL_ALPHA = `
in vec2 vUV;
uniform sampler2D uAlbedo;
uniform vec4 uTint;
uniform float uAlphaCutoff;
`;

SH.modelDepthFS = MODEL_ALPHA + `
void main(){
  if(uAlphaCutoff>=0.0&&texture(uAlbedo,vUV).a*uTint.a<uAlphaCutoff) discard;
}
`;

SH.modelFS = MODEL_ALPHA + `
in vec3 vWP; in vec3 vN;
uniform sampler2D uNormalMap;
uniform sampler2D uMetalRough;
uniform vec3 uSurface; // 金属度、粗糙度、法线强度
uniform vec4 uPScr; uniform vec2 uRes;
out vec4 o;
const float BAYER[16]=float[16](0.0,8.0,2.0,10.0,12.0,4.0,14.0,6.0,3.0,11.0,1.0,9.0,15.0,7.0,13.0,5.0);
void main(){
  // 企鹅走到树后面时，挡在前面的那块树干按网点镂空，看得见企鹅
  if(uPScr.w>0.5){
    vec2 d=(gl_FragCoord.xy/uRes-uPScr.xy)*vec2(uRes.x/uRes.y,1.0);
    float fade=1.0-smoothstep(0.07,0.15,length(d));
    if(fade>0.0&&length(vWP-uCamPos)<uPScr.z-0.4){
      ivec2 q=ivec2(gl_FragCoord.xy)&3;
      if((BAYER[q.y*4+q.x]+0.5)/16.0<fade*0.9) discard;
    }
  }
  vec4 base=texture(uAlbedo,vUV)*uTint;
  if(base.a<uAlphaCutoff) discard;
  vec3 dx=dFdx(vWP), dy=dFdy(vWP);
  vec2 uvx=dFdx(vUV), uvy=dFdy(vUV);
  float facing=gl_FrontFacing?1.0:-1.0;
  vec3 N=dot(vN,vN)>0.0?normalize(vN):normalize(cross(dx,dy))*facing;
  // 用 UV 的屏幕导数构造切线，兼容没有导出切线的模型。
  float det=uvx.x*uvy.y-uvx.y*uvy.x;
  if(uSurface.z!=0.0&&det!=0.0){
    vec3 tangent=(dx*uvy.y-dy*uvx.y)*sign(det);
    vec3 bitangent=(dy*uvx.x-dx*uvy.x)*sign(det);
    vec3 T=normalize(tangent-N*dot(N,tangent));
    vec3 B=cross(N,T);
    B*=dot(B,bitangent)<0.0?-1.0:1.0;
    vec3 n=texture(uNormalMap,vUV).xyz*2.0-1.0;
    N=normalize(T*n.x*uSurface.z+B*n.y*uSurface.z+N*n.z);
  }
  N*=facing;
  vec2 mr=texture(uMetalRough,vUV).bg*uSurface.xy;
  float metal=clamp(mr.x,0.0,1.0), roughness=clamp(mr.y,0.045,1.0);
  vec3 L=uSunDir, V=normalize(uCamPos-vWP), H=normalize(V+L);
  float nl=max(dot(N,L),0.0), nv=max(dot(N,V),0.001), nh=max(dot(N,H),0.0);
  float shadow=shadowAt(vWP+N*0.025,0.002);
  vec3 f0=mix(vec3(0.04),base.rgb,metal);
  vec3 fresnel=f0+(1.0-f0)*pow(1.0-max(dot(V,H),0.0),5.0);
  float a2=pow(roughness,4.0), d=nh*nh*(a2-1.0)+1.0;
  float distribution=a2/(3.141593*d*d);
  float k=pow(roughness+1.0,2.0)*0.125;
  vec3 specular=distribution*fresnel/(4.0*mix(nv,1.0,k)*mix(nl,1.0,k));
  vec3 diffuse=base.rgb*(1.0-metal);
  vec3 col=(diffuse*(1.0-fresnel)+specular)*uSunCol*nl*shadow;
  col+=(diffuse+f0*metal*0.35)*hemi(N);
  o=vec4(applyFog(col,vWP),uwA(vWP.y));
}
`;
