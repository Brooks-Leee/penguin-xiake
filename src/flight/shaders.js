'use strict';
/* 火箭飞鼠：全部 GLSL。地形生成与烘焙、地形、天空、水、树、人物、光圈金币、粒子、后期 */
const SHF = {};
SHF.head = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DShadow;
`;

// ---------- 噪声：整数哈希的梯度噪声（带导数） ----------
SHF.noise = `
#define PI 3.14159265
uint pcg(uint v){ uint s=v*747796405u+2891336453u; uint w=((s>>((s>>28u)+4u))^s)*277803737u; return (w>>22u)^w; }
vec2 grad2(ivec2 c){ uint h=pcg(uint(c.x)*1597334677u^pcg(uint(c.y)*3812015801u+1013904223u)); float a=float(h)*(6.2831853/4294967296.0); return vec2(cos(a),sin(a)); }
vec3 gnoised(vec2 p){
  vec2 fl=floor(p); ivec2 i=ivec2(fl); vec2 f=p-fl;
  vec2 u=f*f*f*(f*(f*6.0-15.0)+10.0), du=30.0*f*f*(f*(f-2.0)+1.0);
  vec2 ga=grad2(i), gb=grad2(i+ivec2(1,0)), gc=grad2(i+ivec2(0,1)), gd=grad2(i+ivec2(1,1));
  float va=dot(ga,f), vb=dot(gb,f-vec2(1,0)), vc=dot(gc,f-vec2(0,1)), vd=dot(gd,f-vec2(1,1));
  float k=va-vb-vc+vd;
  return vec3(va+u.x*(vb-va)+u.y*(vc-va)+u.x*u.y*k,
              ga+u.x*(gb-ga)+u.y*(gc-ga)+u.x*u.y*(ga-gb-gc+gd)+du*(u.yx*k+vec2(vb,vc)-va));
}
float gnoise(vec2 p){ return gnoised(p).x; }
const mat2 ROT2=mat2(0.8,-0.6,0.6,0.8);
float decH(vec4 t){ vec3 c=floor(t.rgb*255.0+0.5); return (c.r*65536.0+c.g*256.0+c.b)*(5000.0/16777215.0)-500.0; }
`;

// ---------- 全屏三角形 ----------
SHF.fsVS = `
out vec2 vUV;
void main(){ vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2)); vUV=p; gl_Position=vec4(p*2.0-1.0,0.0,1.0); }
`;

// ---------- 地形生成：按航线算谷底和横剖面，远处并入群山 ----------
SHF.genFS = `
uniform sampler2D uPath;
uniform sampler2D uIdx;
uniform sampler2D uBaseN;
uniform sampler2D uBaseF;
uniform vec4 uMap;      // 目标覆盖：x0, z0, 每格米数, 分辨率
uniform vec4 uNearR;    // 最近点索引网格：x0, z0, 边长, 分辨率
uniform vec4 uBaseNR;   // 近处底座网格
uniform vec4 uBaseFR;   // 远处底座网格
uniform vec4 uLake;     // 湖心 x, z, 半径, 水面
uniform vec3 uFade;     // 远处落成平原：中心 x, z, 半径
uniform int uNS;
layout(location=0) out vec4 oH;
layout(location=1) out vec4 oI;
vec4 pathAt(int i,int row){ return texelFetch(uPath,ivec2(i,row),0); }
vec4 gridBilin(sampler2D t,vec4 R,vec2 xz){
  vec2 u=(xz-R.xy)/R.z*R.w-0.5; vec2 f=floor(u); vec2 w=u-f; ivec2 i=ivec2(f); int r=int(R.w)-1;
  ivec2 a=clamp(i,ivec2(0),ivec2(r)), b=clamp(i+1,ivec2(0),ivec2(r));
  return mix(mix(texelFetch(t,a,0),texelFetch(t,ivec2(b.x,a.y),0),w.x),mix(texelFetch(t,ivec2(a.x,b.y),0),texelFetch(t,b,0),w.x),w.y);
}
// 横剖面：r1=(岩壁高, 起壁, 壁顶, 壁外坡)  r2=(线性坡, 脊两侧下坠, 粗糙, 平台半宽)
float profile(float ad,vec4 r1,vec4 r2){
  float a=max(ad-r2.w,0.0);
  float p=r2.x*a+r1.x*smoothstep(r1.y,r1.z,ad)+r1.w*max(ad-r1.z,0.0);
  return p-r2.y*30.0*pow(a/60.0,1.6);
}
// 群山：大尺度上聚成几条山脉；域扭曲后叠尖锐的山脊多重分形和一点侵蚀感的导数 fbm，离航线越远越高峻
float mountains(vec2 p,float dist){
  float mass=gnoise(p/15000.0+vec2(1.7,-3.2))*0.7+0.5;
  float amp=(140.0+1250.0*smoothstep(250.0,3800.0,dist))*clamp(0.45+0.9*mass,0.3,1.4);
  vec2 wq=p/5600.0;
  vec2 q=(p+vec2(gnoise(wq+3.0),gnoise(wq-7.0))*1500.0)/3200.0;
  float rg=0.0,ra=0.62,rw=1.0;
  for(int i=0;i<7;i++){ float n=1.0-abs(gnoise(q)*1.45); n=n*n*n; rg+=n*ra*rw; rw=clamp(n*1.9,0.0,1.0); ra*=0.47; q=ROT2*q*2.07; }
  vec2 e=p/1900.0+vec2(5.1,2.3);
  float a=0.0,b=0.5; vec2 dd=vec2(0.0);
  for(int i=0;i<6;i++){ vec3 n=gnoised(e); dd+=n.yz; a+=b*n.x/(1.0+dot(dd,dd)); b*=0.5; e=ROT2*e*2.0; }
  return amp*(rg*1.35+a*0.45-0.42);
}
// 沉积岩的台阶：平台 + 陡坎，台阶高度带一点起伏
float terrace(float h,float st){ float k=h/st; float f=floor(k); return (f+smoothstep(0.22,0.78,k-f))*st; }
void main(){
  vec2 xz=uMap.xy+gl_FragCoord.xy*uMap.z;
  vec2 base=gridBilin(uBaseF,uBaseFR,xz).xy;
  vec2 rn=(xz-uBaseNR.xy)/uBaseNR.z;
  float en=min(min(rn.x,rn.y),min(1.0-rn.x,1.0-rn.y));
  if(en>0.0) base=mix(base,gridBilin(uBaseN,uBaseNR,xz).xy,smoothstep(0.0,0.04,en));
  float dist=base.y;
  float M=base.x+mountains(xz,dist);
  float H=M, forest=0.65, river=0.0, ad=dist;
  vec2 ri=(xz-uNearR.xy)/uNearR.z;
  if(dist<1400.0&&ri.x>=0.0&&ri.y>=0.0&&ri.x<1.0&&ri.y<1.0){
    int n=int(uNearR.w);
    int i0=int(texelFetch(uIdx,clamp(ivec2(ri*float(n)),ivec2(0),ivec2(n-1)),0).r+0.5);
    float bd=1e9,bt=0.0; int bi=i0;
    for(int k=-22;k<=22;k++){
      int i=clamp(i0+k,0,uNS-2);
      vec2 a=pathAt(i,0).xy, e=pathAt(i+1,0).xy-a;
      float t=clamp(dot(xz-a,e)/dot(e,e),0.0,1.0);
      float d=distance(xz,a+e*t);
      if(d<bd){ bd=d; bi=i; bt=t; }
    }
    ad=bd;
    vec4 r0=mix(pathAt(bi,0),pathAt(bi+1,0),bt), r1=mix(pathAt(bi,1),pathAt(bi+1,1),bt);
    vec4 r2=mix(pathAt(bi,2),pathAt(bi+1,2),bt), r3=mix(pathAt(bi,3),pathAt(bi+1,3),bt);
    // 中线附近保持干净的谷底，往外岩壁和坡面越来越粗糙
    float wall=smoothstep(r2.w+6.0,r2.w+6.0+max(r1.y,20.0)*1.2,ad);
    vec2 q=xz/95.0; float s=0.0,am=0.6;
    for(int i=0;i<5;i++){ s+=am*(1.0-abs(gnoise(q)*1.6)); am*=0.5; q=ROT2*q*2.1; }
    float wallH=profile(ad,r1,r2)+r2.z*(s-0.55)*wall*2.2;
    // 高岩壁（峡谷、风口、河谷）做成一层层台阶，台阶不完全水平
    float tw=smoothstep(60.0,140.0,r1.x)*wall;
    float tq=wallH+gnoise(xz/70.0)*9.0;
    wallH=mix(wallH,terrace(tq,17.0+5.0*gnoise(xz/400.0))-gnoise(xz/70.0)*9.0,0.62*tw);
    float C=r0.z+wallH+(gnoise(xz/48.0)*1.6+gnoise(xz/19.0)*0.6)*(1.0-wall*0.5);
    float w=smoothstep(r3.x,r3.y,ad);
    H=mix(C,M,w);
    forest=mix(r3.z,0.65,w);
    river=r3.w*(1.0-smoothstep(3.0,9.0,ad))*(1.0-w);
  }
  // 湖岸别是正圆：半径随方向抖一抖
  float lr=distance(xz,uLake.xy)*(1.0+0.17*gnoise(xz/230.0+3.3)+0.06*gnoise(xz/75.0+1.7));
  if(lr<uLake.z*1.6) H=min(H,uLake.w-16.0+48.0*smoothstep(0.45*uLake.z,1.4*uLake.z,lr));
  float fr=distance(xz,uFade.xy);
  H=mix(H,520.0+60.0*gnoise(xz/4000.0),smoothstep(uFade.z,uFade.z*1.35,fr));
  // 林木：树线以下、湖面以上、成片
  float fn=gnoise(xz/520.0+9.1)*0.65+gnoise(xz/150.0+2.7)*0.35;
  float tl=1780.0+160.0*gnoise(xz/1100.0+4.4);
  forest*=smoothstep(tl,tl-180.0,H)*smoothstep(uLake.w+2.0,uLake.w+12.0,H)*smoothstep(-0.18,0.2,fn);
  float hn=clamp((H+500.0)/5000.0,0.0,1.0);
  uint v=uint(hn*16777215.0+0.5);
  oH=vec4(float(v>>16u),float((v>>8u)&255u),float(v&255u),255.0)/255.0;
  oI=vec4(forest,river,clamp(ad/400.0,0.0,1.0),1.0);
}
`;

// ---------- 法线：中心差分，b 通道存曲率（>0.5 是沟，<0.5 是脊） ----------
SHF.normalFS = `
uniform sampler2D uH;
uniform vec4 uMap;
out vec4 o;
float Hc(ivec2 c){ int r=int(uMap.w)-1; return decH(texelFetch(uH,clamp(c,ivec2(0),ivec2(r)),0)); }
void main(){
  ivec2 c=ivec2(gl_FragCoord.xy);
  float hl=Hc(c+ivec2(-1,0)), hr=Hc(c+ivec2(1,0)), hd=Hc(c+ivec2(0,-1)), hu=Hc(c+ivec2(0,1)), h0=Hc(c);
  vec3 n=normalize(vec3(hl-hr,2.0*uMap.z,hd-hu));
  float cv=(hl+hr+hd+hu-4.0*h0)/uMap.z;
  o=vec4(n.x*0.5+0.5,n.z*0.5+0.5,clamp(cv*0.06+0.5,0.0,1.0),1.0);
}
`;

// ---------- 地形高度采样（近景与远景两张图，边缘平滑过渡） ----------
SHF.height = `
uniform sampler2D uHN;
uniform sampler2D uHF;
uniform vec4 uNearM;   // x0, z0, 每格米数, 分辨率
uniform vec4 uFarM;
float mapH(sampler2D t,vec4 M,vec2 xz){
  vec2 u=(xz-M.xy)/M.z-0.5; vec2 f=floor(u); vec2 w=u-f; ivec2 i=ivec2(f); int r=int(M.w)-1;
  ivec2 a=clamp(i,ivec2(0),ivec2(r)), b=clamp(i+1,ivec2(0),ivec2(r));
  float h00=decH(texelFetch(t,a,0)), h10=decH(texelFetch(t,ivec2(b.x,a.y),0)), h01=decH(texelFetch(t,ivec2(a.x,b.y),0)), h11=decH(texelFetch(t,b,0));
  return mix(mix(h00,h10,w.x),mix(h01,h11,w.x),w.y);
}
float nearW(vec2 xz){
  float S=uNearM.z*uNearM.w; vec2 u=(xz-uNearM.xy)/S;
  return smoothstep(16.0,200.0,min(min(u.x,u.y),min(1.0-u.x,1.0-u.y))*S);
}
float terrainH(vec2 xz){
  float hf=mapH(uHF,uFarM,xz), w=nearW(xz);
  return w>0.0?mix(hf,mapH(uHN,uNearM,xz),w):hf;
}
`;

// ---------- 烘焙：太阳可见度（一路往太阳方向量地平仰角）+ 八方向环境光遮蔽 ----------
SHF.bakeFS = `
uniform vec4 uMap;
uniform vec3 uSunDir;
out vec4 o;
void main(){
  vec2 xz=uMap.xy+gl_FragCoord.xy*uMap.z;
  float h0=terrainH(xz)+1.5;
  vec2 sd=normalize(uSunDir.xz); float sunTan=uSunDir.y/max(length(uSunDir.xz),1e-3);
  float mt=-10.0, t=uMap.z*0.7;
  for(int i=0;i<48;i++){ mt=max(mt,(terrainH(xz+sd*t)-h0)/t); t*=1.2; if(t>32000.0) break; }
  float vis=smoothstep(-0.03,0.03,sunTan-mt);
  float ao=0.0;
  for(int d=0;d<8;d++){
    float a=float(d)*0.7853982+0.37; vec2 dir=vec2(cos(a),sin(a));
    float m=0.0, tt=uMap.z*0.8;
    for(int i=0;i<10;i++){ m=max(m,(terrainH(xz+dir*tt)-h0)/tt); tt*=1.55; }
    ao+=1.0-m/sqrt(1.0+m*m);
  }
  o=vec4(vis,ao/8.0,0.0,1.0);
}
`;

// ---------- 场景公用：相机、太阳、天空 LUT、球谐环境光、空气透视、阴影 ----------
SHF.scene = `
uniform mat4 uVP;
uniform vec3 uCam;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunE;
uniform vec3 uSH[9];
uniform sampler2D uSky;
uniform vec3 uBetaR;
uniform float uBetaM;
uniform mat4 uShVP;
uniform sampler2DShadow uShadow;
uniform float uShOn;
vec2 skyUV(vec3 d){
  float el=asin(clamp(d.y,-1.0,1.0));
  float v=0.5+0.5*sign(el)*sqrt(abs(el)/1.5707963);
  vec2 sh=normalize(uSunDir.xz+vec2(1e-6)), dh=d.xz/max(length(d.xz),1e-5);
  return vec2(acos(clamp(dot(sh,dh),-1.0,1.0))/PI,v);
}
vec3 skyL(vec3 d){ return textureLod(uSky,skyUV(d),0.0).rgb; }
vec3 skyBlur(vec3 d,float lod){ return textureLod(uSky,skyUV(d),lod).rgb; }
vec3 shIrr(vec3 n){
  vec3 e=uSH[0]*0.282095+uSH[1]*(0.488603*n.y)+uSH[2]*(0.488603*n.z)+uSH[3]*(0.488603*n.x)
    +uSH[4]*(1.092548*n.x*n.y)+uSH[5]*(1.092548*n.y*n.z)+uSH[6]*(0.315392*(3.0*n.y*n.y-1.0))
    +uSH[7]*(1.092548*n.x*n.z)+uSH[8]*(0.546274*(n.x*n.x-n.z*n.z));
  return max(e,vec3(0.0));
}
float expAvg(float h0,float h1,float H){ float a=exp(-h0/H), b=exp(-h1/H), dh=h1-h0; return abs(dh)<1.0?a:H*(a-b)/dh; }
// 空气透视：瑞利（标高 8 千米）+ 米氏霾（标高 1.2 千米）沿视线解析积分，散进来的光取同方向的天空
vec3 aerial(vec3 c,vec3 wp){
  vec3 v=wp-uCam; float d=length(v); vec3 dir=v/max(d,1e-3);
  float oR=d*expAvg(uCam.y,wp.y,8000.0), oM=d*expAvg(uCam.y,wp.y,1200.0);
  vec3 T=exp(-(uBetaR*oR+uBetaM*1.11*oM));
  vec3 hz=skyL(normalize(vec3(dir.x,max(dir.y,0.012),dir.z)));
  return c*T+hz*(1.0-T);
}
float shadowDyn(vec3 wp,float bias){
  if(uShOn<0.5) return 1.0;
  vec4 lp=uShVP*vec4(wp,1.0); vec3 p=lp.xyz*0.5+0.5;
  if(p.x<0.0||p.y<0.0||p.x>1.0||p.y>1.0||p.z>1.0) return 1.0;
  float e=1.0/2048.0, z=p.z-bias;
  float s=texture(uShadow,vec3(p.xy+vec2(-e,-e),z))+texture(uShadow,vec3(p.xy+vec2(e,-e),z))+texture(uShadow,vec3(p.xy+vec2(-e,e),z))+texture(uShadow,vec3(p.xy+vec2(e,e),z));
  float edge=smoothstep(0.0,0.06,min(min(p.x,p.y),min(1.0-p.x,1.0-p.y)));
  return mix(1.0,s*0.25,edge);
}
float D_GGX(float NdH,float a){ float a2=a*a; float d=NdH*NdH*(a2-1.0)+1.0; return a2/(PI*d*d); }
float V_SmithGGX(float NdL,float NdV,float a){ float k=a*0.5; return 0.25/((NdL*(1.0-k)+k)*(NdV*(1.0-k)+k)); }
vec3 F_Schlick(vec3 f0,float c){ return f0+(1.0-f0)*pow(1.0-c,5.0); }
// 粗糙表面的环境菲涅尔：掠射角也不会亮成一面镜子
vec3 F_SchlickR(vec3 f0,float c,float r){ return f0+(max(vec3(1.0-r),f0)-f0)*pow(1.0-c,5.0); }
vec3 specSun(vec3 N,vec3 V,vec3 L,float rough,vec3 f0){
  vec3 H=normalize(L+V); float NdL=max(dot(N,L),0.0), NdV=max(dot(N,V),1e-3), NdH=max(dot(N,H),0.0);
  float a=max(rough*rough,0.002);
  return D_GGX(NdH,a)*V_SmithGGX(NdL,NdV,a)*F_Schlick(f0,max(dot(H,V),0.0))*NdL;
}
`;

// ---------- 地形：CDLOD 节点实例，顶点按距离向粗一级网格变形 ----------
SHF.terrainVS = `
layout(location=0) in vec2 aGrid;
layout(location=1) in vec4 aNode;   // x0, z0, 格距, 层级
uniform vec4 uMorph[14];
out vec3 vW;
void main(){
  vec2 p=aNode.xy+aGrid*aNode.z;
  float h=terrainH(p);
  vec4 mr=uMorph[int(aNode.w+0.5)];
  float k=clamp((distance(vec3(p.x,h,p.y),uCam)-mr.x)*mr.y,0.0,1.0);
  p-=fract(aGrid*0.5)*2.0*aNode.z*k;
  vW=vec3(p.x,terrainH(p),p.y);
  gl_Position=uVP*vec4(vW,1.0);
}
`;
SHF.terrainFS = `
uniform sampler2D uNN;
uniform sampler2D uNF;
uniform sampler2D uBN;
uniform sampler2D uBF;
uniform sampler2D uIN;
uniform sampler2D uIF;
uniform sampler2D uDet;
uniform sampler2D uNoise;
uniform float uTreeFar;
uniform float uLakeY;
uniform vec3 uFlyP;
uniform vec3 uFlyR;
uniform vec3 uFlyF;
in vec3 vW;
out vec4 oC;
// 翼装人的影子：地面点沿太阳方向找到人所在的平面，落在菱形剪影里就挡光；越远半影越宽越淡
float flyShadow(vec3 wp){
  float t=dot(uFlyP-wp,uSunDir);
  if(t<0.5||t>360.0) return 1.0;
  vec3 q=wp+uSunDir*t-uFlyP;
  float x=dot(q,uFlyR), z=dot(q,uFlyF);
  float k=(abs(x)/0.95+abs(z+0.05)/1.05-1.0)*0.9;
  float soft=0.12+t*0.0095;
  return 1.0-smoothstep(soft,-soft,k)*0.9*(1.0-smoothstep(90.0,360.0,t));
}
vec3 nDec(vec4 t){ vec3 n=vec3(t.x*2.0-1.0,0.0,t.y*2.0-1.0); n.y=sqrt(max(1.0-dot(n.xz,n.xz),0.0)); return n; }
// 细节法线：三向投影，陡壁也不拉伸
vec3 detail(vec3 p,vec3 N,float s,float k){
  vec3 w=pow(abs(N),vec3(4.0)); w/=w.x+w.y+w.z;
  vec2 a=texture(uDet,p.zy*s).xy*2.0-1.0, b=texture(uDet,p.xz*s).xy*2.0-1.0, c=texture(uDet,p.xy*s).xy*2.0-1.0;
  vec3 d=vec3(0.0,a.y,a.x)*w.x+vec3(b.x,0.0,b.y)*w.y+vec3(c.x,c.y,0.0)*w.z;
  return normalize(N+d*k);
}
void main(){
  vec3 wp=vW; vec2 xz=wp.xz;
  vec3 V=normalize(uCam-wp); float dist=length(uCam-wp);
  float S=uNearM.z*uNearM.w; vec2 un=(xz-uNearM.xy)/S;
  float wn=nearW(xz);
  vec2 uf=(xz-uFarM.xy)/(uFarM.z*uFarM.w);
  vec4 tn=mix(texture(uNF,uf),texture(uNN,un),wn);
  vec4 tb=mix(texture(uBF,uf),texture(uBN,un),wn);
  vec4 ti=mix(texture(uIF,uf),texture(uIN,un),wn);
  vec3 Ng=nDec(tn);
  float curv=tn.z-0.5, sunVis=tb.r, ao=tb.g, forest=ti.r, river=ti.g;
  float slope=1.0-Ng.y;
  vec3 tw3=pow(abs(Ng),vec3(4.0)); tw3/=tw3.x+tw3.y+tw3.z;
  float n1=texture(uNoise,xz*0.0013).r, n2=texture(uNoise,xz*0.0091).g;
  float n3=texture(uNoise,wp.zy*0.047).b*tw3.x+texture(uNoise,xz*0.047).b*tw3.y+texture(uNoise,wp.xy*0.047).b*tw3.z;
  float n4=texture(uNoise,wp.zy*0.21).a*tw3.x+texture(uNoise,xz*0.21).a*tw3.y+texture(uNoise,wp.xy*0.21).a*tw3.z;
  float n5=texture(uNoise,wp.zy*0.011).g*tw3.x+n2*tw3.y+texture(uNoise,wp.xy*0.011).g*tw3.z;
  // ---- 材质分层：岩 → 碎石/草甸 → 林地 → 雪 → 溪水 ----
  // 岩：灰色岩体，横着的岩层（用正弦，别有断边）+ 顺着岩壁往下流的暗色水痕
  float band=smoothstep(0.2,0.8,0.5+0.5*sin((wp.y+n5*60.0+n1*40.0)*0.15))*0.7+smoothstep(0.3,0.7,0.5+0.5*sin((wp.y+n3*14.0)*0.62))*0.3;
  vec3 rock=mix(vec3(0.165,0.155,0.145),vec3(0.105,0.102,0.104),band)*(0.82+0.36*n3);
  float wx=abs(Ng.x)/(abs(Ng.x)+abs(Ng.z)+1e-4);
  float streak=mix(texture(uNoise,vec2(wp.x*0.045,wp.y*0.004)).g,texture(uNoise,vec2(wp.z*0.045,wp.y*0.004)).g,wx);
  rock*=mix(1.0,0.62+0.55*streak,smoothstep(0.3,0.65,slope));
  rock=mix(rock,vec3(0.19,0.165,0.13),smoothstep(0.62,0.85,n1)*0.35);
  float rRough=0.82;
  // 雪线：北边的主峰群冰川多，往南（下游）雪线抬高；背阴面再低一些
  float snowLine=mix(1700.0,2180.0,smoothstep(-1500.0,-600.0,wp.z))+(n1-0.5)*260.0+Ng.z*120.0;
  float alpine=smoothstep(snowLine+120.0,snowLine-260.0,wp.y);
  float gentle=1.0-smoothstep(0.14,0.3,slope+(n2-0.5)*0.12);
  vec3 grass=mix(vec3(0.075,0.095,0.03),vec3(0.17,0.15,0.06),smoothstep(0.3,0.75,n2))*(0.8+0.4*n3);
  vec3 scree=vec3(0.2,0.19,0.18)*(0.8+0.4*n3);
  float wGrass=gentle*alpine;
  float wScree=gentle*(1.0-alpine)*0.8;
  vec3 alb=rock; float rough=rRough;
  alb=mix(alb,scree,wScree); rough=mix(rough,0.9,wScree);
  alb=mix(alb,grass,wGrass); rough=mix(rough,0.88,wGrass);
  // 林子：近处是树下的松针地，远处画不到树了就用深绿的林冠颜色顶上
  float canopy=forest*smoothstep(uTreeFar*0.55,uTreeFar,dist);
  float floorF=forest*(1.0-smoothstep(uTreeFar*0.55,uTreeFar,dist));
  alb=mix(alb,vec3(0.07,0.055,0.035)*(0.8+0.4*n3),floorF*gentle*0.85);
  alb=mix(alb,vec3(0.022,0.04,0.02)*(0.75+0.5*n3),canopy*0.92); rough=mix(rough,0.95,canopy);
  // 雪：海拔、坡度、凹处多积
  float snowAlt=smoothstep(snowLine-90.0,snowLine+90.0,wp.y);
  // 边界用高频噪声抖开，雪和岩的交界才像风吹出来的碎边
  // 高处雪厚，陡一点也挂得住；凸起的山肋露岩、凹进去的沟槽积雪
  float sTh=mix(0.17,0.27,smoothstep(snowLine+80.0,snowLine+520.0,wp.y))+(n5-0.5)*0.07;
  float snowSlope=1.0-smoothstep(sTh,sTh+0.085,slope-curv*2.0+(n3-0.5)*0.12+(n4-0.5)*0.07);
  float wSnow=clamp(snowAlt*snowSlope*(0.85+0.3*n2),0.0,1.0);
  vec3 snow=vec3(0.80,0.84,0.90)*(0.94+0.08*n4);
  alb=mix(alb,snow,wSnow); rough=mix(rough,0.62,wSnow);
  // 溪流与湖边湿地
  float wet=max(river*0.9,smoothstep(uLakeY+4.0,uLakeY+0.5,wp.y));
  alb=mix(alb,alb*0.45+vec3(0.0,0.01,0.015),wet); rough=mix(rough,0.18,wet*0.85);
  // ---- 法线细节 ----
  float dk=(0.55-0.3*wSnow)*(1.0-smoothstep(150.0,900.0,dist));
  vec3 N=detail(wp,Ng,0.035,(0.7-0.5*wSnow)*(1.0-smoothstep(400.0,2200.0,dist))*smoothstep(0.12,0.4,slope));
  N=detail(wp,N,0.11,dk);
  N=detail(wp,N,0.53,dk*0.6*(1.0-smoothstep(30.0,160.0,dist)));
  // ---- 光照 ----
  vec3 L=uSunDir;
  float NdL=dot(N,L);
  float sh=sunVis*shadowDyn(wp+N*0.3,0.0015)*flyShadow(wp);
  float wrap=mix(0.0,0.22,wSnow);
  float dif=clamp((NdL+wrap)/(1.0+wrap),0.0,1.0);
  vec3 E=shIrr(N)*mix(ao,1.0,0.15);
  // 对面被晒亮的岩壁反射过来的暖光（峡谷背阴面不至于死黑）
  E+=(1.0-ao)*(uSunE*max(uSunDir.y,0.0)*0.16+E*0.25)*vec3(1.0,0.88,0.72);
  vec3 col=alb/PI*(uSunE*dif*sh+E);
  col+=specSun(N,V,L,rough,vec3(0.03))*uSunE*sh*(0.6+0.8*wet);
  // 雪面闪光：随视角跳动的细小亮点
  if(wSnow>0.2&&dist<90.0){
    vec2 g=floor(wp.xz*9.0); float hsh=fract(sin(dot(g,vec2(12.9898,78.233)))*43758.5453);
    float tw=fract(hsh*31.7+dot(V,vec3(13.1,7.3,11.7))*2.0);
    col+=uSunE*sh*smoothstep(0.985,1.0,hsh)*smoothstep(0.9,1.0,tw)*wSnow*(1.0-dist/90.0)*1.5*max(NdL,0.0);
  }
  oC=vec4(aerial(col,wp),1.0);
#ifdef LDR
  oC.rgb*=0.25;
#endif
}
`;

// ---------- 天空：LUT + 太阳 + 高空薄云 ----------
SHF.skyFS = `
uniform mat4 uInvVP;
uniform sampler2D uNoise;
in vec2 vUV;
out vec4 oC;
float cloudDen(vec2 p){
  float a=texture(uNoise,p*0.000045+vec2(uTime*0.0004,0.0)).r*0.6+texture(uNoise,p*0.00013+vec2(0.3,uTime*0.0007)).g*0.3+texture(uNoise,p*0.00041).b*0.1;
  return smoothstep(0.5,0.78,a);
}
void main(){
  vec4 p=uInvVP*vec4(vUV*2.0-1.0,1.0,1.0);
  vec3 d=normalize(p.xyz/p.w-uCam);
  vec3 c=skyL(d);
  float cs=dot(d,uSunDir);
  c+=uSunE*smoothstep(0.99996,0.99999,cs)*4000.0;
  // 高空卷积云：投到 7 千米高的平面上
  if(d.y>0.0){
    float t=(7000.0-uCam.y)/d.y; vec2 q=uCam.xz+d.xz*t;
    float den=cloudDen(q)*smoothstep(0.0,0.12,d.y);
    float ph=0.6+2.4*pow(max(cs,0.0),12.0);
    vec3 cc=uSunE*0.09*ph+shIrr(vec3(0.0,-1.0,0.0))*0.25+skyL(vec3(d.x,0.02,d.z))*0.3;
    c=mix(c,cc,den*0.75);
  }
#ifdef LDR
  c*=0.25;
#endif
  oC=vec4(c,1.0);
}
`;

// ---------- 后期：泛光降采样（13 点）与升采样（帐篷滤波） ----------
SHF.downFS = `
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uFirst;
in vec2 vUV;
out vec4 o;
vec3 S(vec2 off){ return textureLod(uSrc,vUV+off*uTexel,0.0).rgb; }
void main(){
  vec3 a=S(vec2(-2,-2)),b=S(vec2(0,-2)),c=S(vec2(2,-2)),d=S(vec2(-1,-1)),e=S(vec2(1,-1)),f=S(vec2(-2,0)),g=S(vec2(0,0)),h=S(vec2(2,0)),i=S(vec2(-1,1)),j=S(vec2(1,1)),k=S(vec2(-2,2)),l=S(vec2(0,2)),m=S(vec2(2,2));
  vec3 r=(d+e+i+j)*0.125+(a+c+k+m)*0.03125+(b+f+h+l)*0.0625+g*0.125;
  if(uFirst>0.5){ float lu=dot(r,vec3(0.2126,0.7152,0.0722)); r*=1.0/(1.0+lu*0.25); }
  o=vec4(min(r,vec3(6e4)),1.0);
}
`;
SHF.upFS = `
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uK;
in vec2 vUV;
out vec4 o;
vec3 S(vec2 off){ return textureLod(uSrc,vUV+off*uTexel,0.0).rgb; }
void main(){
  vec3 r=S(vec2(0))*4.0+(S(vec2(-1,0))+S(vec2(1,0))+S(vec2(0,-1))+S(vec2(0,1)))*2.0+S(vec2(-1,-1))+S(vec2(1,-1))+S(vec2(-1,1))+S(vec2(1,1));
  o=vec4(r/16.0*uK,1.0);
}
`;

// ---------- 测光：中间加权的对数平均亮度，和上一帧按时间常数混合（相机的自动曝光） ----------
SHF.lumFS = `
uniform sampler2D uSrc;
uniform sampler2D uPrev;
uniform float uA;
in vec2 vUV;
out vec4 o;
void main(){
  float s=0.0,w=0.0;
  for(int j=0;j<8;j++) for(int i=0;i<12;i++){
    vec2 uv=vec2((float(i)+0.5)/12.0,(float(j)+0.5)/8.0);
    float l=dot(textureLod(uSrc,uv,0.0).rgb,vec3(0.2126,0.7152,0.0722));
    float k=max(1.0-0.75*length((uv-vec2(0.5,0.45))*vec2(1.3,1.7)),0.15);
    s+=log2(max(l,1e-4))*k; w+=k;
  }
#ifdef LDR
  float prev=texelFetch(uPrev,ivec2(0),0).r*32.0-16.0;
  o=vec4((mix(prev,s/w,uA)+16.0)/32.0,0.0,0.0,1.0);
#else
  o=vec4(mix(texelFetch(uPrev,ivec2(0),0).r,s/w,uA),0.0,0.0,1.0);
#endif
}
`;

// ---------- 合成：速度模糊、色差、泛光、曝光、AgX 色调映射、暗角、颗粒、闪白 ----------
SHF.compFS = `
uniform sampler2D uHdr;
uniform sampler2D uBloom;
uniform sampler2D uAdapt;
uniform vec3 uExpo;   // 系数, 最小, 最大
uniform float uExposure;
uniform float uBloomK;
uniform float uSpeedFx;
uniform vec4 uFlash;
uniform vec2 uRes;
uniform float uT;
in vec2 vUV;
out vec4 oC;
vec3 agx(vec3 c){
  const mat3 inM=mat3(0.842479062253094,0.0423282422610123,0.0423756549057051,0.0784335999999992,0.878468636469772,0.0784336,0.0792237451477643,0.0791661274605434,0.879142973793104);
  const mat3 outM=mat3(1.19687900512017,-0.0528968517574562,-0.0529716355144438,-0.0980208811401368,1.15190312990417,-0.0980434501171241,-0.0990297440797205,-0.0989611768448433,1.15107367264116);
  vec3 v=inM*c;
  v=clamp((log2(max(v,vec3(1e-10)))+12.47393)/16.5,0.0,1.0);
  vec3 x2=v*v, x4=x2*x2;
  v=15.5*x4*x2-40.14*x4*v+31.96*x4-6.868*x2*v+0.4298*x2+0.1191*v-0.00232;
  float l=dot(v,vec3(0.2126,0.7152,0.0722));
  v=l+(v-l)*1.22;
  v=pow(max(v,vec3(0.0)),vec3(1.06));
  return clamp(outM*v,0.0,1.0);
}
void main(){
  vec2 uv=vUV, dc=uv-0.5;
  float rr=length(dc*vec2(uRes.x/uRes.y,1.0));
  vec3 c;
  // 高速时四周沿径向拉丝，中间保持清楚
  float k=uSpeedFx*smoothstep(0.18,0.75,rr)*0.055;
  if(k>0.0005){
    vec3 acc=vec3(0.0); float ws=0.0;
    for(int i=0;i<8;i++){ float t=float(i)/7.0; float w=1.0-t*0.6; vec2 o=-dc*k*t;
      acc+=w*vec3(texture(uHdr,uv+o*1.04).r,texture(uHdr,uv+o).g,texture(uHdr,uv+o*0.96).b); ws+=w; }
    c=acc/ws;
  } else c=texture(uHdr,uv).rgb;
  c+=texture(uBloom,uv).rgb*uBloomK;
#ifdef LDR
  c*=4.0;
#endif
#ifdef LDR
  float avg=exp2(texelFetch(uAdapt,ivec2(0),0).r*32.0-16.0);
#else
  float avg=exp2(texelFetch(uAdapt,ivec2(0),0).r);
#endif
  c*=clamp(uExpo.x*pow(avg,-0.72),uExpo.y,uExpo.z)*uExposure;
  vec3 m=agx(c);
  m*=mix(1.0,smoothstep(1.25,0.35,rr),0.38+0.25*uSpeedFx);
  m=mix(m,uFlash.rgb,uFlash.a);
  float g=fract(sin(dot(gl_FragCoord.xy+uT*61.0,vec2(12.9898,78.233)))*43758.5453);
  m+=(g-0.5)*0.018;
  oC=vec4(m,1.0);
}
`;
