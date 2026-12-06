// Bunker Sentinel by claude-opus-5-5
// Hides in the cell farthest from every enemy by maze path, faces the approach to its hideout, and dodges every projectile by simulating its own movement plans. It fires plain shells only at direct targets when a simulation shows a hit with no ricochet back, takes only boxes it can reach first in safe areas, and uses each special weapon only when a simulation confirms the hit.
function makeBot(info){
const K=info.constants,MZ=info.maze,W=MZ.width,HT=MZ.height,CS=MZ.cell,NC=MZ.cols,NR=MZ.rows,N=NC*NR;
const TR=K.TANK_R,TURN=K.TURN_RATE,FSP=K.TANK_SPEED,RSP=K.TANK_REVERSE,PI=Math.PI,H=48;
const clamp=(v,a,b)=>v<a?a:v>b?b:v,hyp=Math.hypot;
const norm=a=>{while(a>PI)a-=2*PI;while(a<=-PI)a+=2*PI;return a;};
function mkMask(r){const m=new Uint8Array(W*HT);for(const w of MZ.walls){const x0=Math.max(0,Math.floor(w.x-r)),x1=Math.min(W,Math.ceil(w.x+w.w+r)),y0=Math.max(0,Math.floor(w.y-r)),y1=Math.min(HT,Math.ceil(w.y+w.h+r));for(let y=y0;y<y1;y++){const o=y*W;for(let x=x0;x<x1;x++)m[o+x]=1;}}return m;}
const MS=mkMask(K.SHELL_R),MT=mkMask(TR),MP=mkMask(K.PELLET_R),MB=mkMask(K.BURST_R),MM=mkMask(K.MISSILE_R);
function solid(m,x,y){if(!(x>=0&&y>=0&&x<W&&y<HT))return true;return m[(y|0)*W+(x|0)]===1;}
function los(m,x0,y0,x1,y1,skip){const dx=x1-x0,dy=y1-y0,d=hyp(dx,dy),n=Math.max(1,Math.ceil(d/4));for(let i=skip||1;i<=n;i++){if(solid(m,x0+dx*i/n,y0+dy*i/n))return false;}return true;}
const adj=[];
for(let r=0;r<NR;r++)for(let c=0;c<NC;c++){const o=MZ.cells[r][c],i=r*NC+c,a=[];if(!o.n&&r>0)a.push(i-NC);if(!o.s&&r<NR-1)a.push(i+NC);if(!o.w&&c>0)a.push(i-1);if(!o.e&&c<NC-1)a.push(i+1);adj.push(a);}
const cellOf=(x,y)=>clamp(Math.floor(y/CS),0,NR-1)*NC+clamp(Math.floor(x/CS),0,NC-1);
const cx=i=>(i%NC)*CS+CS/2,cy=i=>Math.floor(i/NC)*CS+CS/2;
function bfs(src){const d=new Int16Array(N).fill(999);d[src]=0;const q=[src];for(let h=0;h<q.length;h++){const b=q[h];for(const n of adj[b])if(d[n]>d[b]+1){d[n]=d[b]+1;q.push(n);}}return d;}
function step(s,m,t){s.a=norm(s.a+t*TURN);const sp=m>0?m*FSP:m*RSP;const c=Math.cos(s.a)*sp,d=Math.sin(s.a)*sp;const was=solid(MT,s.x,s.y);const nx=s.x+c;if(was||!solid(MT,nx,s.y))s.x=nx;const ny=s.y+d;if(was||!solid(MT,s.x,ny))s.y=ny;}
function simShell(x,y,vx,vy,m,steps,fn){for(let t=1;t<=steps;t++){for(let h=0;h<2;h++){const dx=vx/2;x+=dx;if(solid(m,x,y)){x-=dx;vx=-vx;}const dy=vy/2;y+=dy;if(solid(m,x,y)){y-=dy;vy=-vy;}}if(fn(t,x,y))return t;}return -1;}
function beam(x,y,a,cb){const mz=TR+K.SHELL_R+1;let px=x+Math.cos(a)*mz,py=y+Math.sin(a)*mz;if(solid(MS,px,py)){px=x;py=y;}
  let vx=Math.cos(a)*2,vy=Math.sin(a)*2,len=0,b=0;
  while(len<K.LASER_RANGE){px+=vx;if(solid(MS,px,py)){px-=vx;vx=-vx;b++;}py+=vy;if(solid(MS,px,py)){py-=vy;vy=-vy;b++;}if(b>K.LASER_BOUNCES)return;len+=2;if(cb(px,py,b))return;}}
let goal=-1,D=new Float64Array(N),NH=new Int16Array(N).fill(-1),minE=new Float64Array(N),edArr=[],ensIds=[],lastStrat=-100,lastW=null,lastPk=-1;
const prevPos={},prevW={},ev={};let sus=[];let stuckT=0,unstick=0,unTurn=1,lastX=-1,lastY=-1;
let me,ens,T,BL,MN,BM,forced,aimAng;
function strategy(obs){
  const mc=cellOf(me.x,me.y);
  edArr=ens.map(e=>bfs(cellOf(e.x,e.y)));ensIds=ens.map(e=>e.id);
  minE=new Float64Array(N).fill(30);const secE=new Float64Array(N).fill(30);
  for(let c=0;c<N;c++)for(const d of edArr){const v=d[c];if(v<minE[c]){secE[c]=minE[c];minE[c]=v;}else if(v<secE[c])secE[c]=v;}
  const myD=bfs(mc);const mineCell=new Uint8Array(N);
  for(const m of obs.mines)mineCell[cellOf(m.x,m.y)]=1;for(const s of sus)mineCell[cellOf(s.x,s.y)]=1;
  const mis=obs.missiles.find(m=>m.target===me.id);const md=mis?bfs(cellOf(mis.x,mis.y)):null;
  let best=-1,bs=-1e9;
  if(!me.weapon&&!mis){for(const p of obs.pickups){const pc=cellOf(p.x,p.y);if(myD[pc]<=8&&myD[pc]<minE[pc]-1&&minE[pc]>=2&&!mineCell[pc]){const s=100-myD[pc]*5;if(s>bs){bs=s;best=pc;}}}}
  if(best<0){const pkc=obs.pickups.map(p=>cellOf(p.x,p.y));
    for(let c=0;c<N;c++){if(myD[c]>=999)continue;const dg=adj[c].length;
      let s=12*Math.min(minE[c],8)+3*Math.min(secE[c],8)-2.5*myD[c]-4*dg+(dg===1?5:0);
      if(mineCell[c])s-=80;for(const pc of pkc){if(pc===c)s-=15;else if(adj[c].includes(pc))s-=6;}
      if(md)s+=15*Math.min(md[c],12);if(c===goal)s+=6;if(s>bs){bs=s;best=c;}}}
  goal=best<0?mc:best;
  const cost=new Float64Array(N);
  for(let c=0;c<N;c++){cost[c]=64+150*Math.max(0,3-minE[c])+(mineCell[c]?600:0);if(md&&md[c]<3)cost[c]+=200;}
  D=new Float64Array(N).fill(1e9);const done=new Uint8Array(N);D[goal]=0;
  for(;;){let b=-1,bv=1e9;for(let i=0;i<N;i++)if(!done[i]&&D[i]<bv){bv=D[i];b=i;}if(b<0)break;done[b]=1;for(const n of adj[b]){const v=bv+cost[n];if(v<D[n])D[n]=v;}}
  NH=new Int16Array(N).fill(-1);for(let c=0;c<N;c++){let bb=-1,bv=D[c];for(const n of adj[c])if(D[n]<bv){bv=D[n];bb=n;}NH[c]=bb;}
}
function navCost(x,y){const c=cellOf(x,y);if(c===goal)return hyp(x-cx(c),y-cy(c));let b=1e9;for(const n of adj[c]){const v=D[n]+hyp(x-cx(n),y-cy(n));if(v<b)b=v;}return b>=1e9?0:b;}
function steerTarget(x,y){const c=cellOf(x,y);if(c===goal)return[cx(c),cy(c)];const n1=NH[c];if(n1<0)return[cx(c),cy(c)];
  const n2=n1===goal?-1:NH[n1];if(n2>=0&&los(MT,x,y,cx(n2),cy(n2),2))return[cx(n2),cy(n2)];
  if(los(MT,x,y,cx(n1),cy(n1),2))return[cx(n1),cy(n1)];const dx=(cx(c)+cx(n1))/2,dy=(cy(c)+cy(n1))/2;
  if(los(MT,x,y,dx,dy,2))return[dx,dy];return[cx(c),cy(c)];}
function ctrl(x,y,a){
  if(unstick>0)return[-1,unTurn];
  if(forced!==null)return[0,clamp(norm(forced-a)/TURN,-1,1)];
  const c=cellOf(x,y);
  if(c===goal&&hyp(x-cx(c),y-cy(c))<10)return[0,aimAng===null?0:clamp(norm(aimAng-a)/TURN,-1,1)];
  const[tx,ty]=steerTarget(x,y);const dx=tx-x,dy=ty-y,d=hyp(dx,dy);if(d<3)return[0,0];
  const diff=norm(Math.atan2(dy,dx)-a),ad=Math.abs(diff);let mv=ad<0.3?1:ad<0.9?0.5:0;if(d<12)mv=Math.min(mv,d/12);
  return[mv,clamp(diff/TURN,-1,1)];}
function buildThreats(obs){
  T=[];BL=[];BM=[];
  const rel=(xs,ys,r,t0,t1)=>{for(let t=t0;t<=t1;t++)if(hyp(xs[t]-me.x,ys[t]-me.y)<TR+r+FSP*t+14)return true;return false;};
  for(const s of obs.shells){
    const r=s.kind==='pellet'?K.PELLET_R:s.kind==='burst'?K.BURST_R:K.SHELL_R,m=s.kind==='pellet'?MP:s.kind==='burst'?MB:MS;
    const own=s.owner===me.id,t0=own?Math.max(1,K.SELF_GRACE-s.age):1,t1=Math.min(H,s.ttl);
    const xs=new Float32Array(H+1),ys=new Float32Array(H+1);xs[0]=s.x;ys[0]=s.y;let lx=s.x,ly=s.y;
    simShell(s.x,s.y,s.vx,s.vy,m,Math.max(1,t1),(t,x,y)=>{xs[t]=x;ys[t]=y;lx=x;ly=y;return false;});
    if(t1>=t0&&rel(xs,ys,r,t0,t1))T.push({xs,ys,r,t0,t1});
    if(s.kind==='burst'&&s.ttl<=H)BL.push({x:lx,y:ly,te:Math.max(1,s.ttl)});}
  const straight=(o,r,t0,t1,stopM)=>{const xs=new Float32Array(H+1),ys=new Float32Array(H+1);let e=t1;
    for(let t=0;t<=H;t++){xs[t]=o.x+o.vx*t;ys[t]=o.y+o.vy*t;if(stopM&&t>0&&t<=e&&solid(stopM,xs[t],ys[t]))e=t-1;}
    if(e>=t0&&rel(xs,ys,r,t0,e))T.push({xs,ys,r,t0,t1:e});};
  for(const r of obs.rockets)straight(r,K.ROCKET_R,r.owner===me.id?Math.max(1,K.ROCKET_GRACE-r.age):1,H,null);
  for(const f of obs.fragments)straight(f,K.FRAG_R,1,Math.min(H,f.ttl),null);
  for(const m of obs.missiles){const t0=m.owner===me.id?Math.max(1,K.MISSILE_GRACE-m.age):1,t1=Math.min(H,m.ttl);
    if(m.target===me.id){const xs=new Float32Array(H+1),ys=new Float32Array(H+1);let x=m.x,y=m.y,a=m.angle;
      for(let t=0;t<=H;t++){if(t>0){const da=norm(Math.atan2(me.y-y,me.x-x)-a);a+=clamp(da,-K.MISSILE_TURN,K.MISSILE_TURN);x+=Math.cos(a)*m.speed;y+=Math.sin(a)*m.speed;}xs[t]=x;ys[t]=y;}
      T.push({xs,ys,r:K.MISSILE_R+3,t0,t1});}
    else straight(m,K.MISSILE_R,t0,t1,MM);}
  for(const e of ens){if(hyp(e.x-me.x,e.y-me.y)>620)continue;
    if(e.weapon==='laser'){const q=[];let k=0;beam(e.x,e.y,e.angle,(px,py)=>{if((k++&3)===0)q.push(px,py);return false;});BM.push(q);}
    else if(e.weapon==='rocket'){const q=[];for(let d=20;d<700;d+=8)q.push(e.x+Math.cos(e.angle)*d,e.y+Math.sin(e.angle)*d);BM.push(q);}}
}
function evalPlan(kind,p){
  const s={x:me.x,y:me.y,a:me.angle};let pen=0,first=null;
  for(let t=1;t<=H;t++){let m,u;
    if(kind===0){const r=ctrl(s.x,s.y,s.a);m=r[0];u=r[1];}else if(kind===1||t<=12){m=p[0];u=p[1];}else{m=p[2];u=p[3];}
    if(t===1)first=[m,u];step(s,m,u);const dead=1e6*(2-t/H);
    for(const th of T){if(t<th.t0||t>th.t1)continue;const d=hyp(th.xs[t]-s.x,th.ys[t]-s.y),lim=TR+th.r;if(d<lim+1.5)return{pen:pen+dead,first};if(d<lim+10)pen+=(lim+10-d)*40;}
    for(const b of BL){const dt=t-b.te;if(dt<0||dt>K.FRAG_LIFE)continue;const d=hyp(b.x-s.x,b.y-s.y);if(d>K.FRAG_SPEED_MIN*dt-TR-4&&d<K.FRAG_SPEED_MAX*dt+TR+4)pen+=dead*0.4;}
    for(const mn of MN){if(t<mn.armAt)continue;const d=hyp(mn.x-s.x,mn.y-s.y);if(d<K.MINE_TRIGGER+3)return{pen:pen+dead,first};if(d<K.MINE_BLAST+5)pen+=30;}
    if(BM.length&&(t===3||t===10||t===20))for(const q of BM){for(let i=0;i<q.length;i+=2)if(hyp(q[i]-s.x,q[i+1]-s.y)<TR+5){pen+=1500;break;}}}
  for(const e of ens)if(hyp(e.x-s.x,e.y-s.y)<28)pen+=300;
  pen+=navCost(s.x,s.y);if(kind===0)pen-=25;return{pen,first};}
const PLANS=[];const MV=[1,0,-1],TN=[-1,0,1];
for(const m of MV)for(const t of TN)PLANS.push([1,[m,t]]);
for(const m of MV)for(const t of TN)for(const m2 of MV)for(const t2 of TN)if(m!==m2||t!==t2)PLANS.push([2,[m,t,m2,t2]]);
function lead(e,spd){const v=ev[e.id]||{vx:0,vy:0};let px=e.x,py=e.y;for(let i=0;i<2;i++){const t=hyp(px-me.x,py-me.y)/spd;px=e.x+v.vx*t*0.6;py=e.y+v.vy*t*0.6;}return Math.atan2(py-me.y,px-me.x);}
function shellEval(x,y,a){const mz=TR+K.SHELL_R+1,sx=x+Math.cos(a)*mz,sy=y+Math.sin(a)*mz;if(solid(MS,sx,sy))return false;let hit=false,bad=false;
  simShell(sx,sy,Math.cos(a)*K.SHELL_SPEED,Math.sin(a)*K.SHELL_SPEED,MS,220,(t,px,py)=>{
    if(!hit&&t<=80)for(const e of ens){const v=ev[e.id],k=Math.min(t,30)*0.5;if(hyp(px-e.x-v.vx*k,py-e.y-v.vy*k)<TR+K.SHELL_R-2){hit=true;break;}}
    if(t>=K.SELF_GRACE&&hyp(px-x,py-y)<TR+K.SHELL_R+10){bad=true;return true;}return false;});return hit&&!bad;}
function laserEval(x,y,a){let res=0;beam(x,y,a,(px,py,b)=>{for(const e of ens)if(hyp(px-e.x,py-e.y)<TR-0.5){res=1;return true;}if(b>0&&hyp(px-x,py-y)<TR+3){res=-1;return true;}return false;});return res;}
function shotgunEval(x,y,a){let hits=0,bad=false;const mz=TR+K.PELLET_R+1;
  for(let i=0;i<K.PELLETS;i++){const g=a-K.PELLET_SPREAD/2+i*K.PELLET_SPREAD/(K.PELLETS-1);let sx=x+Math.cos(g)*mz,sy=y+Math.sin(g)*mz;if(solid(MP,sx,sy)){sx=x;sy=y;}let h=false;
    simShell(sx,sy,Math.cos(g)*K.PELLET_SPEED,Math.sin(g)*K.PELLET_SPEED,MP,140,(t,px,py)=>{if(!h&&t<=70)for(const e of ens)if(hyp(px-e.x,py-e.y)<TR){h=true;hits++;return true;}
      if(t>=K.SELF_GRACE&&hyp(px-x,py-y)<TR+K.PELLET_R+8){bad=true;return true;}return false;});if(bad)return false;}
  let nd=1e9;for(const e of ens)nd=Math.min(nd,hyp(e.x-x,e.y-y));return hits>=2||(hits>=1&&nd<130);}
function burstEval(x,y,a){const mz=TR+K.BURST_R+1,sx=x+Math.cos(a)*mz,sy=y+Math.sin(a)*mz;if(solid(MB,sx,sy))return false;let ok=false;
  simShell(sx,sy,Math.cos(a)*K.BURST_SPEED,Math.sin(a)*K.BURST_SPEED,MB,150,(t,px,py)=>{
    if(t>=K.SELF_GRACE&&hyp(px-x,py-y)<TR+K.BURST_R+8)return true;
    for(const e of ens)if(hyp(px-e.x,py-e.y)<TR+K.BURST_R-1){ok=hyp(px-x,py-y)>170;return true;}return false;});return ok;}
const SCAN=[0];for(let d=0.03;d<0.76;d+=0.03)SCAN.push(d,-d);
return{tick(obs){
  const idle={move:0,turn:0,fire:false,special:false};
  me=obs.self;if(me.frozen)return idle;const tk=obs.tick;ens=obs.enemies.filter(e=>e.alive);
  for(const e of ens){const p=prevPos[e.id];ev[e.id]=p?{vx:e.x-p.x,vy:e.y-p.y}:{vx:0,vy:0};if(e.frozen)ev[e.id]={vx:0,vy:0};
    if(prevW[e.id]==='mine'&&e.weapon!=='mine')sus.push({x:p?p.x:e.x,y:p?p.y:e.y,arm:tk+K.MINE_ARM,exp:tk+K.MINE_LIFE});
    prevPos[e.id]={x:e.x,y:e.y};prevW[e.id]=e.weapon;}
  sus=sus.filter(s=>s.exp>tk);if(!ens.length)return idle;
  if(tk-lastStrat>=10||me.weapon!==lastW||obs.pickups.length!==lastPk||goal<0){strategy(obs);lastStrat=tk;lastW=me.weapon;lastPk=obs.pickups.length;}
  MN=obs.mines.map(m=>({x:m.x,y:m.y,armAt:m.armed?0:m.armsIn})).concat(sus.map(s=>({x:s.x,y:s.y,armAt:s.arm-tk})));
  buildThreats(obs);
  const mc=cellOf(me.x,me.y);
  // sentinel aim
  aimAng=null;let bd=1e9,nearE=null,nearPD=999;
  for(let i=0;i<ens.length;i++){const e=ens[i],d=hyp(e.x-me.x,e.y-me.y);if(d<450&&d<bd&&los(MS,me.x,me.y,e.x,e.y)){bd=d;aimAng=lead(e,K.SHELL_SPEED);}}
  for(let i=0;i<ensIds.length;i++){const e=ens.find(q=>q.id===ensIds[i]);if(e&&edArr[i][mc]<nearPD){nearPD=edArr[i][mc];nearE=i;}}
  if(aimAng===null&&nearE!==null){const d=edArr[nearE];for(const n of adj[mc])if(d[n]<d[mc]){aimAng=Math.atan2(cy(n)-me.y,cx(n)-me.x);break;}}
  // weapon aiming
  forced=null;const w=me.weapon;let losE=null,ld=1e9,eucE=null,ed=1e9;
  for(const e of ens){const d=hyp(e.x-me.x,e.y-me.y);if(d<ed){ed=d;eucE=e;}if(d<ld&&d<460&&los(MS,me.x,me.y,e.x,e.y)){ld=d;losE=e;}}
  if(w==='laser'&&ed<520){for(const da of SCAN){if(laserEval(me.x,me.y,me.angle+da)===1){forced=norm(me.angle+da);break;}}}
  else if(w==='rocket'&&ed<380)forced=lead(eucE,K.ROCKET_SPEED);
  else if(w==='shotgun'&&losE&&ld<260)forced=Math.atan2(losE.y-me.y,losE.x-me.x);
  else if(w==='burst'&&losE&&ld<380&&ld>150)forced=lead(losE,K.BURST_SPEED);
  // stuck detection
  if(unstick>0)unstick--;
  // choose action
  let act;const need=T.length||BL.length||BM.length||unstick>0||MN.some(m=>hyp(m.x-me.x,m.y-me.y)<110);
  if(!need)act=ctrl(me.x,me.y,me.angle);
  else{let best=evalPlan(0,null);if(best.pen>-20){for(const p of PLANS){const r=evalPlan(p[0],p[1]);if(r.pen<best.pen)best=r;}}act=best.first;}
  if(act[0]>0.5&&hyp(me.x-lastX,me.y-lastY)<0.2){if(++stuckT>40){unstick=30;unTurn=Math.random()<0.5?-1:1;stuckT=0;}}else stuckT=0;
  lastX=me.x;lastY=me.y;
  const s={x:me.x,y:me.y,a:me.angle};step(s,act[0],act[1]);
  let fire=false,special=false;
  if(me.cooldown===0&&me.shellsLive<3&&shellEval(s.x,s.y,s.a))fire=true;
  if(w==='laser')special=laserEval(s.x,s.y,s.a)===1;
  else if(w==='rocket'&&eucE){const d=hyp(eucE.x-s.x,eucE.y-s.y);if(d<380){const g=lead(eucE,K.ROCKET_SPEED);if(Math.abs(norm(g-s.a))<Math.atan2(6,d)+0.01)special=true;}}
  else if(w==='shotgun'&&ld<300)special=shotgunEval(s.x,s.y,s.a);
  else if(w==='burst'&&ld<420)special=burstEval(s.x,s.y,s.a);
  else if(w==='missile'){const clear=[12,20,28,36].every(d=>!solid(MM,s.x+Math.cos(s.a)*(TR+d),s.y+Math.sin(s.a)*(TR+d)));
    const calm=!T.some(th=>hyp(th.xs[0]-me.x,th.ys[0]-me.y)<180);if(nearPD<=4&&clear&&calm)special=true;}
  else if(w==='mine'){if(nearPD<=2&&act[0]!==0)special=true;}
  if(special)fire=false;
  return{move:act[0],turn:act[1],fire,special};
}};
}
