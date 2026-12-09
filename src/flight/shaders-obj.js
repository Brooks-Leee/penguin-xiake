'use strict';
/* 火箭飞鼠：物体着色器——翼装人、光圈、道具晶体、金币（方孔金钱）、树、粒子、云海、湖面 */

// 世界坐标上取地形烘焙（太阳可见度、环境光遮蔽），近图优先
SHF.bakeAt = `
uniform sampler2D uBN;
uniform sampler2D uBF;
vec2 bakeAt(vec2 xz){
  float S=uNearM.z*uNearM.w; vec2 un=(xz-uNearM.xy)/S;
  vec2 uf=(xz-uFarM.xy)/(uFarM.z*uFarM.w);
  return mix(texture(uBF,uf).rg,texture(uBN,un).rg,nearW(xz));
}
#ifdef LDR
#define OUTK 0.25
#else
#define OUTK 1.0
#endif
`;

// ---------- 翼装人：布料 / 漆面 / 金属，翼膜随气流抖 ----------
SHF.objVS = `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNor;
layout(location=2) in vec3 aCol;
layout(location=3) in vec3 aMat;   // 材质, 颤动权重, 自发光
uniform mat4 uModel;
uniform float uFlex;
out vec3 vW; out vec3 vN; out vec3 vC; out vec3 vM;
void main(){
  vec3 p=aPos;
  p.y+=aMat.y*uFlex*(sin(uTime*41.0+aPos.z*11.0+aPos.x*7.0)*0.6+sin(uTime*23.0-aPos.x*5.0)*0.4)*0.03;
  vec4 w=uModel*vec4(p,1.0);
  vW=w.xyz; vN=mat3(uModel)*aNor; vC=aCol; vM=aMat;
  gl_Position=uVP*w;
}
`;
SHF.objFS = `
uniform float uSunVis;
uniform float uGlow;
in vec3 vW; in vec3 vN; in vec3 vC; in vec3 vM;
out vec4 oC;
void main(){
  vec3 N=normalize(vN); if(!gl_FrontFacing) N=-N;
  vec3 V=normalize(uCam-vW);
  float metal=step(0.5,vM.x), rough=clamp(metal>0.5?(vM.x-0.5)*2.0:vM.x*2.0,0.06,1.0);
  vec3 f0=mix(vec3(0.04),vC,metal), alb=vC*(1.0-metal);
  vec3 L=uSunDir; float NdL=dot(N,L);
  float wrap=metal>0.5?0.0:0.3;
  float dif=clamp((NdL+wrap)/(1.0+wrap),0.0,1.0);
  vec3 col=alb/PI*(uSunE*dif*uSunVis+shIrr(N)*(0.7+0.3*max(N.y,0.0)));
  col+=specSun(N,V,L,rough,f0)*uSunE*uSunVis;
  vec3 R=reflect(-V,N);
  vec3 F=F_SchlickR(f0,max(dot(N,V),0.0),rough);
  col+=mix(skyL(R),shIrr(R)/PI,rough*rough)*F*mix(0.45,1.0,uSunVis);
  col+=vC*vM.z*uGlow*24.0;
  oC=vec4(aerial(col,vW)*OUTK,1.0);
}
`;

// ---------- 光圈：发光的环管（加性混合），沿环流动的光带；下一个要穿的会呼吸闪 ----------
SHF.ringVS = `
layout(location=0) in vec2 aUV;
layout(location=1) in vec4 aI0;   // 圆心, 半径
layout(location=2) in vec4 aI1;   // 法线, 类型
layout(location=3) in vec4 aI2;   // 穿过后经过的秒数(<0 没穿), 错过, 是否下一个, 管粗
uniform float uPx;     // 一个像素对应的视角（弧度）
uniform float uShell;  // 0 = 环管本体，1 = 外面那层柔光
out vec3 vW; out vec3 vN; out vec2 vUV; flat out vec4 vI1; flat out vec4 vI2;
void main(){
  vec3 Z=normalize(aI1.xyz), X=normalize(cross(vec3(0.0,1.0,0.0),Z)), Y=cross(Z,X);
  float hit=aI2.x;
  float R=aI0.w*(1.0+(hit>=0.0?hit*hit*3.0+hit*0.9:0.0));
  // 远了管子也至少两三个像素粗，几公里外也看得见下一个光圈在哪
  float dc=length(uCam-aI0.xyz);
  float r=min(max(aI2.w,dc*uPx*1.4),aI0.w*0.4)*(hit>=0.0?max(1.0-hit*1.2,0.1):1.0);
  r*=1.0+uShell*(2.6+aI2.z*1.4);
  float u=aUV.x*6.2831853, v=aUV.y*6.2831853;
  vec3 rad=X*cos(u)+Y*sin(u);
  vec3 n=rad*cos(v)+Z*sin(v);
  vW=aI0.xyz+rad*R+n*r; vN=n; vUV=aUV; vI1=aI1; vI2=aI2;
  gl_Position=uVP*vec4(vW,1.0);
}
`;
SHF.ringFS = `
uniform vec3 uRingCol[5];
uniform float uShell;
in vec3 vW; in vec3 vN; in vec2 vUV; flat in vec4 vI1; flat in vec4 vI2;
out vec4 oC;
void main(){
  vec3 V=normalize(uCam-vW), N=normalize(vN);
  float f=abs(dot(N,V));
  int ty=int(vI1.w+0.5);
  vec3 c=uRingCol[ty];
  float pulse=0.5+0.5*sin(uTime*7.0);
  // 下一个要穿的亮、会呼吸；其余的暗一些，免得抢眼
  float k=vI2.z>0.5?1.25+0.45*pulse:0.8;
  float a=vI2.x>=0.0?max(1.0-vI2.x*1.4,0.0):1.0;
  float d=length(uCam-vW);
  float oR=d*expAvg(uCam.y,vW.y,8000.0), oM=d*expAvg(uCam.y,vW.y,1200.0);
  vec3 T=exp(-(uBetaR*oR+uBetaM*1.11*oM));
  bool missed=vI2.y>0.5;
  if(uShell>0.5){
    // 柔光：管子正中最亮，往外淡掉；颜色饱和，靠它显出“霓虹”的颜色
    if(missed) discard;
    float g=pow(f,2.2)*smoothstep(6.0,45.0,d);
    oC=vec4(c*g*0.32*k*a*T*OUTK,1.0);
    return;
  }
  float flow=0.5+0.5*sin(vUV.x*6.2831853*5.0-uTime*4.0);
  float core=pow(f,1.6);
  vec3 col=c*(0.45+1.3*core+0.9*flow*core)+vec3(1.0)*pow(f,14.0)*0.9;
  if(missed){ col=vec3(dot(c,vec3(0.3,0.5,0.2)))*0.25; k=0.5; }
  oC=vec4(col*k*a*T*1.5*OUTK,1.0);
}
`;
// 光圈中间那层“膜”：边缘亮、中间透，每种光圈花纹不同
SHF.discVS = `
layout(location=0) in vec2 aUV;
layout(location=1) in vec4 aI0;
layout(location=2) in vec4 aI1;
layout(location=3) in vec4 aI2;
out vec3 vW; out vec2 vL; flat out vec4 vI1; flat out vec4 vI2;
void main(){
  vec3 Z=normalize(aI1.xyz), X=normalize(cross(vec3(0.0,1.0,0.0),Z)), Y=cross(Z,X);
  float hit=aI2.x;
  float R=aI0.w*(1.0+(hit>=0.0?hit*hit*3.0+hit*0.9:0.0));
  float u=aUV.x*6.2831853;
  vec2 l=vec2(cos(u),sin(u))*aUV.y;
  vW=aI0.xyz+(X*l.x+Y*l.y)*R; vL=l; vI1=aI1; vI2=aI2;
  gl_Position=uVP*vec4(vW,1.0);
}
`;
SHF.discFS = `
uniform vec3 uRingCol[5];
in vec3 vW; in vec2 vL; flat in vec4 vI1; flat in vec4 vI2;
out vec4 oC;
void main(){
  if(vI2.y>0.5) discard;
  int ty=int(vI1.w+0.5); vec3 c=uRingCol[ty];
  float r=length(vL);
  float a=pow(r,4.0)*0.3;
  if(ty==1) a+=0.32*smoothstep(0.7,1.0,fract(r*3.0+uTime*1.8))*(0.3+0.7*r);
  else if(ty==2) a+=0.26*smoothstep(0.72,1.0,fract(vL.y*2.2-uTime*1.3))*(1.0-r*0.4);
  else if(ty==3){ float an=atan(vL.y,vL.x); a+=0.22*pow(0.5+0.5*sin(an*6.0+uTime*2.2),8.0)*(0.2+0.8*r); }
  else if(ty==4){ float an=atan(vL.y,vL.x); a+=0.16*pow(0.5+0.5*sin(an*12.0-uTime*1.5),6.0)*smoothstep(0.35,1.0,r); }
  else a+=0.14*smoothstep(0.8,1.0,fract(r*1.5-uTime*0.45))*r;
  float d=length(uCam-vW);
  a*=smoothstep(8.0,60.0,d)*mix(1.0,0.5,smoothstep(300.0,1500.0,d));
  if(vI2.x>=0.0) a*=max(1.0-vI2.x*3.0,0.0);
  a*=1.0+vI2.z*0.6;
  oC=vec4(c*a*1.5*OUTK,1.0);
}
`;

// ---------- 道具晶体：在道具光圈中间转 ----------
SHF.gemVS = `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNor;
layout(location=2) in vec4 aI0;   // 位置, 大小
layout(location=3) in vec4 aI1;   // 颜色, 相位
out vec3 vW; out vec3 vN; flat out vec4 vI1;
void main(){
  float a=uTime*1.6+aI1.w, c=cos(a), s=sin(a);
  vec3 p=vec3(aPos.x*c-aPos.z*s,aPos.y,aPos.x*s+aPos.z*c);
  vec3 n=vec3(aNor.x*c-aNor.z*s,aNor.y,aNor.x*s+aNor.z*c);
  vW=aI0.xyz+p*aI0.w+vec3(0.0,sin(uTime*2.1+aI1.w)*0.3,0.0); vN=n; vI1=aI1;
  gl_Position=uVP*vec4(vW,1.0);
}
`;
SHF.gemFS = `
in vec3 vW; in vec3 vN; flat in vec4 vI1;
out vec4 oC;
void main(){
  vec3 N=normalize(vN), V=normalize(uCam-vW);
  float f=1.0-abs(dot(N,V));
  vec3 col=vI1.rgb*(0.8+3.5*f*f)+specSun(N,V,uSunDir,0.12,vec3(0.25))*uSunE+skyL(reflect(-V,N))*0.25;
  oC=vec4(aerial(col*1.6,vW)*OUTK,1.0);
}
`;

// ---------- 金币：方孔金钱，绕竖轴转；拾到时一闪就没 ----------
SHF.coinVS = `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNor;
layout(location=2) in vec4 aI0;   // 位置, 相位
layout(location=3) in vec4 aI1;   // 拾到后经过的秒数(<0 没拾), 大小
uniform float uPx;
out vec3 vW; out vec3 vN; flat out float vPh;
void main(){
  float a=uTime*3.0+aI0.w, c=cos(a), s=sin(a);
  float sc=aI1.y*max(1.0,length(uCam-aI0.xyz)*uPx*2.2);   // 远处放大一点，免得只剩一个闪烁的点
  if(aI1.x>=0.0) sc*=max(1.0-aI1.x*6.0,0.0)*(1.0+aI1.x*3.0);
  vec3 p=vec3(aPos.x*c+aPos.z*s,aPos.y,-aPos.x*s+aPos.z*c)*sc;
  vec3 n=vec3(aNor.x*c+aNor.z*s,aNor.y,-aNor.x*s+aNor.z*c);
  vW=aI0.xyz+p+vec3(0.0,sin(uTime*2.0+aI0.w)*0.22,0.0); vN=n; vPh=aI0.w;
  gl_Position=uVP*vec4(vW,1.0);
}
`;
SHF.coinFS = `
in vec3 vW; in vec3 vN; flat in float vPh;
out vec4 oC;
void main(){
  vec3 N=normalize(vN); if(!gl_FrontFacing) N=-N;
  vec3 V=normalize(uCam-vW);
  vec3 f0=vec3(1.0,0.66,0.2);
  vec2 bk=bakeAt(vW.xz);
  float sv=mix(1.0,bk.r,0.9);
  float NdV=max(dot(N,V),0.0);
  vec3 col=specSun(N,V,uSunDir,0.22,f0)*uSunE*sv;
  vec3 R=reflect(-V,N);
  // 环境反射：天光偏冷、峡谷里四周是岩壁，压一压天空、掺一点暖色的地面反光，金子才显得金
  vec3 env=(shIrr(R)/PI*0.7+skyL(R)*0.16*clamp(R.y*1.5+0.6,0.0,1.0))*mix(0.35,1.0,bk.g);
  env=mix(env,vec3(dot(env,vec3(0.3,0.5,0.2)))*vec3(1.3,0.95,0.55),0.6);
  col+=env*F_Schlick(f0,NdV)*1.4;
  // 游戏里的金币要自己会发一点光：远处也是一串亮点（背阴处收一点，免得被自动曝光拉成白的）
  col+=vec3(1.0,0.55,0.12)*(0.1+0.2*sv)*(1.0+1.4*pow(1.0-NdV,2.0));
  // 一道扫过的高光
  float gl=pow(max(sin(uTime*2.6+vPh*1.7),0.0),60.0);
  col+=vec3(1.0,0.8,0.45)*gl*2.5*(0.4+0.6*sv);
  oC=vec4(aerial(col,vW)*OUTK,1.0);
}
`;

// ---------- 树：针叶（层层裙摆的锥）/ 阔叶（团块），按地形烘焙取光，远处抖动淡出接上林冠底色 ----------
SHF.treeVS = `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNor;
layout(location=2) in float aT;    // 0 树干，0.5~1 枝叶（越外越亮）
layout(location=3) in vec4 aI0;    // 位置, 高
layout(location=4) in vec4 aI1;    // 种类, 随机
out vec3 vW; out vec3 vN; out float vT; out float vH; flat out float vR;
void main(){
  float r=aI1.y, h=aI0.w;
  float a=r*43.98, c=cos(a), s=sin(a);
  float wd=0.88+0.28*fract(r*13.7);
  vec3 p=vec3(aPos.x*c-aPos.z*s,aPos.y,aPos.x*s+aPos.z*c)*vec3(h*wd,h,h*wd);
  p.xz+=vec2(sin(uTime*1.3+r*30.0),cos(uTime*1.1+r*17.0))*aPos.y*aPos.y*h*0.01;
  vN=vec3(aNor.x*c-aNor.z*s,aNor.y,aNor.x*s+aNor.z*c);
  vW=aI0.xyz+p; vT=aT; vH=aPos.y; vR=r;
  gl_Position=uVP*vec4(vW,1.0);
}
`;
SHF.treeFS = `
uniform float uFar;
in vec3 vW; in vec3 vN; in float vT; in float vH; flat in float vR;
out vec4 oC;
void main(){
  float d=length(uCam-vW);
  float fade=smoothstep(uFar*0.82,uFar,d);
  if(fade>0.0&&fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)<fade) discard;
  vec3 N=normalize(vN); if(!gl_FrontFacing) N=-N;
  vec3 V=normalize(uCam-vW);
  vec2 bk=bakeAt(vW.xz);
  vec3 alb=vT<0.25?vec3(0.08,0.06,0.045):mix(vec3(0.028,0.05,0.022),vec3(0.06,0.075,0.03),fract(vR*7.31))*(0.65+0.55*vT);
  float ao=mix(0.4,1.0,smoothstep(0.05,0.95,vH))*mix(1.0,bk.g,0.6);
  float NdL=dot(N,uSunDir);
  float dif=clamp((NdL+0.4)/1.4,0.0,1.0);
  float sv=bk.r*mix(0.5,1.0,smoothstep(0.1,0.8,vH));
  vec3 col=alb/PI*(uSunE*dif*sv+(shIrr(N)*0.75+shIrr(vec3(0.0,1.0,0.0))*0.35)*ao);
  col+=alb*uSunE*sv*pow(max(dot(-V,uSunDir),0.0),5.0)*0.35*vT;
  oC=vec4(aerial(col,vW)*OUTK,1.0);
}
`;

// ---------- 粒子：面向镜头的软圆片，或沿速度拉长的光丝；颜色预乘 ----------
SHF.partVS = `
uniform mat4 uVP;
uniform vec3 uCam;
layout(location=0) in vec4 aP;   // 位置, 大小
layout(location=1) in vec4 aC;   // 颜色(HDR), 不透明度
layout(location=2) in vec4 aV;   // 拉伸方向, 拉伸长度(0 = 圆片)
uniform vec3 uCamR;
uniform vec3 uCamU;
out vec2 vQ; out vec4 vC; flat out float vS;
void main(){
  float dc=length(uCam-aP.xyz);
  vec2 q=vec2(float(gl_VertexID&1),float(gl_VertexID>>1))*2.0-1.0;
  vec3 ax=uCamR, ay=uCamU; float sx=aP.w, sy=aP.w;
  if(aV.w>0.0){
    vec3 dd=normalize(aV.xyz), toC=normalize(uCam-aP.xyz);
    ax=normalize(cross(dd,toC)); ay=dd; sy=aP.w+aV.w;
  }
  vec3 p=aP.xyz+ax*q.x*sx*0.5+ay*q.y*sy*0.5;
  vQ=q; vC=aC; vS=aV.w;
  vC.a*=smoothstep(0.8,4.5,dc);   // 贴脸的粒子淡掉，免得糊满屏
  gl_Position=uVP*vec4(p,1.0);
}
`;
SHF.partFS = `
#ifdef LDR
#define OUTK 0.25
#else
#define OUTK 1.0
#endif
in vec2 vQ; in vec4 vC; flat in float vS;
out vec4 oC;
void main(){
  float a;
  if(vS>0.0){ float x=1.0-abs(vQ.x); a=x*x*smoothstep(1.0,0.55,abs(vQ.y)); }
  else { float r=dot(vQ,vQ); a=max(1.0-r,0.0); a*=a; }
  a*=vC.a;
  oC=vec4(vC.rgb*a*OUTK,a);
}
`;

// ---------- 云海：远离航线的山谷里铺一层“棉花包”。云顶当成高度场去找交点（像地形那样），再按法线打光；
// 离航线越近云顶越往下沉，航线上空是晴的。镜头在云层高度里时，再画一张云底平面接住往下看的视线 ----------
SHF.cloudVS = `
layout(location=0) in vec2 aXZ;
uniform float uTop;
uniform float uThick;
uniform float uPlane;   // 0 = 云顶平面，1 = 云底平面
out vec3 vW;
void main(){ vW=vec3(uCam.x+aXZ.x,uTop-uThick*uPlane,uCam.z+aXZ.y); gl_Position=uVP*vec4(vW,1.0); }
`;
SHF.cloudFS = `
uniform sampler2D uNoise;
uniform float uTop;
uniform float uThick;
uniform float uPlane;
uniform vec4 uBox;     // 航线包围盒中心 xz, 半宽 xz
uniform vec2 uSplit;   // 这一遍负责的距离段
in vec3 vW;
out vec4 oC;
float sdBox(vec2 p,vec2 b){ vec2 d=abs(p)-b; return length(max(d,0.0))+min(max(d.x,d.y),0.0); }
float cMask(vec2 xz){ return smoothstep(1100.0,2800.0,sdBox(xz-uBox.xy,uBox.zw)); }
const float PUFF=300.0;
float cTop(vec2 xz){
  float m=cMask(xz);
  if(m<=0.0) return -1e4;
  vec2 q=xz*0.0006+vec2(uTime*0.0012,uTime*0.0007);
  float b=texture(uNoise,q).r*0.55+texture(uNoise,q*2.9+0.37).g*0.28+texture(uNoise,q*8.7+0.71).b*0.17;
  float puff=smoothstep(0.12,0.92,b);
  // 偶尔有个云洞，透过去能看见谷底
  return uTop-PUFF*(1.0-sqrt(puff))-(1.0-m)*(uThick+80.0)-(1.0-smoothstep(0.1,0.2,b))*(uThick+40.0);
}
void main(){
  float dist=length(vW-uCam);
  if(dist<uSplit.x||dist>=uSplit.y) discard;
  float bot=uTop-uThick;
  bool inside=uCam.y>bot&&uCam.y<uTop;
  if(uPlane>0.5&&!inside) discard;
  vec3 dir=(vW-uCam)/dist;
  // 光线在云层厚度里的那一段
  float t1=(uTop-uCam.y)/dir.y, t2=(bot-uCam.y)/dir.y;
  float ta=max(min(t1,t2),0.0), tb=min(max(t1,t2),ta+7000.0);
  // 一路上都在晴空区就不用走了
  if(cMask((uCam+dir*ta).xz)+cMask((uCam+dir*tb).xz)+cMask((uCam+dir*(ta+tb)*0.5).xz)<0.001) discard;
  const int NS=10;
  float dt=(tb-ta)/float(NS);
  // 每个像素起点错开一点：步子大时不出成排的条纹，二分细化后又能贴准
  float jit=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453);
  float tPrev=ta, tHit=-1.0;
  for(int i=0;i<=NS;i++){
    float t=min(ta+dt*(float(i)+jit),tb);
    vec3 p=uCam+dir*t;
    if(p.y<terrainH(p.xz)) break;
    if(p.y<cTop(p.xz)&&p.y>bot-1.0){ tHit=t; break; }
    tPrev=t;
  }
  if(tHit<0.0) discard;
  float lo=tPrev, hi=tHit;
  for(int i=0;i<5;i++){ float mid=(lo+hi)*0.5; vec3 p=uCam+dir*mid; if(p.y<cTop(p.xz)&&p.y>bot-1.0) hi=mid; else lo=mid; }
  vec3 p=uCam+dir*hi;
  float h=cTop(p.xz), tg=terrainH(p.xz);
  vec3 N;
  if(p.y<bot+5.0) N=vec3(0.0,-1.0,0.0);
  else {
    float e=30.0; N=normalize(vec3(-(cTop(p.xz+vec2(e,0.0))-h),e,-(cTop(p.xz+vec2(0.0,e))-h)));
    // 再叠一层细小的起伏，云顶不至于像一张纸
    vec2 q=p.xz*0.006+uTime*0.002; vec4 nn=texture(uNoise,q);
    N=normalize(N+vec3(nn.r-0.5,0.0,nn.g-0.5)*0.5);
  }
  // 打光：云是半透的，背光面也不会黑；棉花包之间的凹处暗一点；逆光时边上亮一圈
  float k=clamp((p.y-(uTop-PUFF))/PUFF,0.0,1.0);
  float dif=clamp(dot(N,uSunDir)*0.85+0.3,0.12,1.0)*mix(0.6,1.0,k);
  float silver=pow(max(dot(dir,uSunDir),0.0),10.0)*0.8*(1.0-abs(N.y));
  vec3 c=(uSunE*dif*(1.0+silver)+shIrr(N)*mix(0.6,1.05,k))*0.88/PI;
  float a=smoothstep(0.0,35.0,h-tg)*smoothstep(0.0,50.0,h-bot);
  oC=vec4(aerial(c,p)*a*OUTK,a);
}
`;

// ---------- 湖面：镜湖。菲涅尔混合“折射”的湖底色和“反射”；反射沿高度场走几步，照出对面的山 ----------
SHF.waterVS = `
layout(location=0) in vec2 aXZ;
uniform vec4 uLakeP;   // 湖心 xz, 半径, 水面高
out vec3 vW;
void main(){ vW=vec3(uLakeP.x+aXZ.x*uLakeP.z,uLakeP.w,uLakeP.y+aXZ.y*uLakeP.z); gl_Position=uVP*vec4(vW,1.0); }
`;
SHF.waterFS = `
uniform sampler2D uNoise;
uniform sampler2D uNF;
uniform vec4 uLakeP;
in vec3 vW;
out vec4 oC;
vec3 hillCol(vec3 p){
  float S=uFarM.z*uFarM.w; vec2 uf=(p.xz-uFarM.xy)/S;
  vec4 t=texture(uNF,uf); vec3 n=vec3(t.x*2.0-1.0,0.0,t.y*2.0-1.0); n.y=sqrt(max(1.0-dot(n.xz,n.xz),0.0));
  vec2 bk=bakeAt(p.xz);
  float snow=smoothstep(2050.0,2250.0,p.y)*smoothstep(0.55,0.8,n.y);
  float forest=smoothstep(1800.0,1600.0,p.y)*smoothstep(0.6,0.85,n.y);
  vec3 alb=mix(vec3(0.12,0.11,0.1),vec3(0.03,0.05,0.025),forest);
  alb=mix(alb,vec3(0.8,0.84,0.9),snow);
  vec3 c=alb/PI*(uSunE*max(dot(n,uSunDir),0.0)*bk.r+shIrr(n)*bk.g);
  return aerial(c,p);
}
void main(){
  float h=terrainH(vW.xz);
  float depth=vW.y-h;
  if(depth<-0.3) discard;
  vec3 V=normalize(uCam-vW); float dist=length(uCam-vW);
  // 细浪：两层滚动噪声的梯度
  vec2 q=vW.xz*0.045;
  float e=0.004;
  float n0=texture(uNoise,q+uTime*vec2(0.006,0.004)).r+texture(uNoise,q*2.3-uTime*vec2(0.004,0.007)).g*0.5;
  float nx=texture(uNoise,q+vec2(e,0.0)+uTime*vec2(0.006,0.004)).r+texture(uNoise,(q+vec2(e,0.0))*2.3-uTime*vec2(0.004,0.007)).g*0.5;
  float nz=texture(uNoise,q+vec2(0.0,e)+uTime*vec2(0.006,0.004)).r+texture(uNoise,(q+vec2(0.0,e))*2.3-uTime*vec2(0.004,0.007)).g*0.5;
  float amp=0.06*mix(1.0,0.35,smoothstep(80.0,900.0,dist));
  vec3 N=normalize(vec3(-(nx-n0)/e*amp,1.0,-(nz-n0)/e*amp));
  vec3 R=reflect(-V,N); R.y=abs(R.y);
  // 反射：沿高度场找山
  vec3 refl=skyL(R);
  vec3 p=vW+R*4.0; float st=8.0;
  for(int i=0;i<28;i++){
    p+=R*st; st*=1.28;
    float th=terrainH(p.xz);
    if(p.y<th){ refl=hillCol(vec3(p.x,th,p.z)); break; }
    if(p.y>4200.0) break;
  }
  float fr=0.02+0.98*pow(1.0-max(dot(N,V),0.0),5.0);
  // 湖底：越深越蓝绿越暗
  vec3 deep=vec3(0.006,0.03,0.035);
  vec3 shallow=vec3(0.09,0.1,0.07)*(shIrr(vec3(0.0,1.0,0.0))*0.4+uSunE*uSunDir.y*0.1);
  vec3 refr=mix(shallow,deep*(shIrr(vec3(0.0,1.0,0.0))+uSunE*0.05),1.0-exp(-max(depth,0.0)*0.18));
  vec3 col=mix(refr,refl,fr);
  col+=specSun(N,V,uSunDir,0.06,vec3(0.02))*uSunE*bakeAt(vW.xz).r;
  // 岸边一圈湿痕和细白浪
  float shore=1.0-smoothstep(0.0,1.2,depth);
  col=mix(col,col*0.6+vec3(0.12)*shIrr(vec3(0.0,1.0,0.0)).g,shore*0.5);
  oC=vec4(aerial(col,vW)*OUTK,1.0);
}
`;
