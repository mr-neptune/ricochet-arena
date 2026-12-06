// Ricochet Sentinel by claude-opus-5-5
// Plays a cautious, zone-aware game: it predicts every projectile and dodges with a short-horizon simulator, and fires only when a simulated ricochet path hits an enemy without coming back at itself. It values rockets, lasers and shotguns most, takes boxes only when it can reach them first, and spreads its aim scanning across ticks to stay within the time budget.
function makeBot(info){
  const K=info.constants,MZ=info.maze,CS=64,NC=15,NR=10,AW=960,AH=640,TR=K.TANK_R,PI=Math.PI,N=150,HZ=36,SA=36;
  const cells=MZ.cells,walls=MZ.walls,bk=[];
  for(let r=0;r<NR;r++)for(let c=0;c<NC;c++){const x0=c*CS-16,y0=r*CS-16,x1=x0+CS+32,y1=y0+CS+32,l=[];for(const w of walls)if(w.x<x1&&w.x+w.w>x0&&w.y<y1&&w.y+w.h>y0)l.push(w);bk.push(l);}
  function solid(x,y,r){
    if(x<r||y<r||x>AW-r||y>AH-r)return true;
    let c=Math.floor(x/CS),q=Math.floor(y/CS);if(c>14)c=14;if(q>9)q=9;if(c<0)c=0;if(q<0)q=0;
    const l=bk[q*NC+c];
    for(let i=0;i<l.length;i++){const w=l[i];const dx=Math.max(w.x-x,0,x-w.x-w.w),dy=Math.max(w.y-y,0,y-w.y-w.h);if(dx*dx+dy*dy<r*r)return true;}
    return false;
  }
  const NB=[];
  for(let i=0;i<N;i++){const r=(i/NC)|0,c=i%NC,ce=cells[r][c],l=[];if(!ce.n&&r>0)l.push(i-NC);if(!ce.e&&c<NC-1)l.push(i+1);if(!ce.s&&r<NR-1)l.push(i+NC);if(!ce.w&&c>0)l.push(i-1);NB.push(l);}
  const D=new Int16Array(N*N).fill(999);
  for(let s=0;s<N;s++){const q=[s];D[s*N+s]=0;for(let h=0;h<q.length;h++){const u=q[h];for(const v of NB[u])if(D[s*N+v]===999){D[s*N+v]=D[s*N+u]+1;q.push(v);}}}
  const cx=i=>(i%NC)*CS+32,cy=i=>((i/NC)|0)*CS+32;
  const cellOf=(x,y)=>{let c=Math.floor(x/CS),r=Math.floor(y/CS);c=c<0?0:c>14?14:c;r=r<0?0:r>9?9:r;return r*NC+c;};
  const depth=i=>{const r=(i/NC)|0,c=i%NC;return Math.min(r,c,NR-1-r,NC-1-c);};
  const ringsAt=t=>t<K.ZONE_START?0:Math.min(K.ZONE_MAX_RING,1+Math.floor((t-K.ZONE_START)/K.ZONE_STEP));
  const wrap=a=>{while(a>PI)a-=2*PI;while(a<=-PI)a+=2*PI;return a;};
  const clamp=(v,a,b)=>v<a?a:v>b?b:v;
  function step(p){for(let h=0;h<2;h++){const nx=p.x+p.vx*0.5;if(solid(nx,p.y,p.r))p.vx=-p.vx;else p.x=nx;const ny=p.y+p.vy*0.5;if(solid(p.x,ny,p.r))p.vy=-p.vy;else p.y=ny;}}
  function shootSim(sx,sy,ang,sp,r,maxT,ens){
    const ca=Math.cos(ang),sa=Math.sin(ang),p={x:sx+ca*(TR+r+1),y:sy+sa*(TR+r+1),vx:ca*sp,vy:sa*sp,r:r};
    if(solid(p.x,p.y,r)){p.x=sx;p.y=sy;}
    const hr=(TR+r-1)*(TR+r-1),sr=(TR+r+5)*(TR+r+5);
    for(let t=1;t<=maxT;t++){
      step(p);const tt=t<30?t:30;
      for(let i=0;i<ens.length;i++){const e=ens[i];const dx=p.x-e.x-e.vx*tt,dy=p.y-e.y-e.vy*tt;if(dx*dx+dy*dy<hr)return{id:e.id,t:t,x:p.x,y:p.y};}
      if(t>=6){const dx=p.x-sx,dy=p.y-sy;if(dx*dx+dy*dy<sr)return{id:-1,t:t};}
    }
    return null;
  }
  function laserSim(sx,sy,ang,ens){
    const ca=Math.cos(ang),sa=Math.sin(ang);let x=sx+ca*(TR+3.5),y=sy+sa*(TR+3.5),vx=ca*2,vy=sa*2,b=0;
    if(solid(x,y,0.5)){x=sx;y=sy;}
    const hr=(TR-1)*(TR-1);
    for(let L=0;L<480;L+=2){
      const nx=x+vx;if(solid(nx,y,0.5)){vx=-vx;b++;}else x=nx;
      const ny=y+vy;if(solid(x,ny,0.5)){vy=-vy;b++;}else y=ny;
      if(b>3)return null;
      for(let i=0;i<ens.length;i++){const e=ens[i];const dx=x-e.x,dy=y-e.y;if(dx*dx+dy*dy<hr)return{id:e.id,t:0};}
      if(b>0){const dx=x-sx,dy=y-sy;if(dx*dx+dy*dy<(TR+3)*(TR+3))return{id:-1,t:0};}
    }
    return null;
  }
  function simK(kind,sx,sy,ang,ens){
    if(kind==='shell')return shootSim(sx,sy,ang,K.SHELL_SPEED,K.SHELL_R,120,ens);
    if(kind==='shotgun')return shootSim(sx,sy,ang,K.PELLET_SPEED,K.PELLET_R,70,ens);
    if(kind==='burst'){const r=shootSim(sx,sy,ang,K.BURST_SPEED,K.BURST_R,200,ens);if(r&&r.id>=0&&(r.x-sx)*(r.x-sx)+(r.y-sy)*(r.y-sy)<190*190)return{id:-1,t:r.t};return r;}
    if(kind==='laser')return laserSim(sx,sy,ang,ens);
    return null;
  }
  const res={shell:new Array(SA).fill(null),spec:new Array(SA).fill(null)},ptr={shell:0,spec:0};
  function scanStep(key,kind,me,ens,n,tk){
    for(let k=0;k<n;k++){const i=ptr[key];ptr[key]=(i+1)%SA;const ang=-PI+i*2*PI/SA;const r=simK(kind,me.x,me.y,ang,ens);res[key][i]=(r&&r.id>=0)?{t:r.t,tk:tk}:null;}
  }
  function bestOf(key,me,tk,extra){
    let b=extra||null;const a=res[key];
    for(let i=0;i<SA;i++){const e=a[i];if(!e||tk-e.tk>14)continue;const ang=-PI+i*2*PI/SA,sc=e.t+Math.abs(wrap(ang-me.angle))/K.TURN_RATE;if(!b||sc<b.sc)b={ang:ang,sc:sc};}
    return b;
  }
  function blocked(x0,y0,x1,y1){for(let i=1;i<=8;i++){const f=i/8;if(solid(x0+(x1-x0)*f,y0+(y1-y0)*f,TR-1))return true;}return false;}
  const WV={laser:9,rocket:10,shotgun:7,burst:6,mine:4,missile:3};
  let prev={},prevW={},emines=[],goal=-1,stuckN=0,unstick=0,unTurn=1,lastX=-1,lastY=-1,lastW=null;
  return {tick(obs){
    const T0=Date.now();
    const me=obs.self,tk=obs.tick,out={move:0,turn:0,fire:false,special:false};
    if(me.frozen)return out;
    const ens=[];
    for(const e of obs.enemies){
      const p=prev[e.id];let vx=0,vy=0;
      if(p&&!e.frozen){vx=clamp(e.x-p.x,-1.6,1.6);vy=clamp(e.y-p.y,-1.6,1.6);}
      if(prevW[e.id]==='mine'&&e.weapon!=='mine')emines.push({x:e.x,y:e.y,arm:tk+88,end:tk+1500});
      ens.push({id:e.id,x:e.x,y:e.y,vx:vx,vy:vy,w:e.weapon});
    }
    prev={};prevW={};
    for(const t of obs.tanks){prev[t.id]={x:t.x,y:t.y};prevW[t.id]=t.alive?t.weapon:null;}
    emines=emines.filter(m=>tk<m.end&&!(tk>=m.arm&&ens.some(e=>(e.x-m.x)*(e.x-m.x)+(e.y-m.y)*(e.y-m.y)<15*15)));
    const F=[],B=[];
    const far=(x,y,sp)=>{const l=sp*HZ+50;return (x-me.x)*(x-me.x)+(y-me.y)*(y-me.y)>l*l;};
    for(const s of obs.shells){
      if(far(s.x,s.y,Math.hypot(s.vx,s.vy)))continue;
      const r=s.kind==='burst'?5:s.kind==='pellet'?1.5:2.5,xs=new Float32Array(HZ+1),ys=new Float32Array(HZ+1),p={x:s.x,y:s.y,vx:s.vx,vy:s.vy,r:r};
      for(let t=1;t<=HZ;t++){
        if(t>s.ttl){xs[t]=NaN;if(s.kind==='burst'&&t===s.ttl+1)B.push({x:p.x,y:p.y,t:t});continue;}
        step(p);xs[t]=p.x;ys[t]=p.y;
        if(s.owner===me.id&&s.age+t<6)xs[t]=NaN;
      }
      F.push({xs:xs,ys:ys,r:r});
    }
    for(const s of obs.rockets){
      if(far(s.x,s.y,5))continue;
      const xs=new Float32Array(HZ+1),ys=new Float32Array(HZ+1);
      for(let t=1;t<=HZ;t++){xs[t]=s.x+s.vx*t;ys[t]=s.y+s.vy*t;if(s.owner===me.id&&s.age+t<8)xs[t]=NaN;}
      F.push({xs:xs,ys:ys,r:3});
    }
    for(const s of obs.fragments){
      if(far(s.x,s.y,6))continue;
      const xs=new Float32Array(HZ+1),ys=new Float32Array(HZ+1);
      for(let t=1;t<=HZ;t++){xs[t]=t>s.ttl?NaN:s.x+s.vx*t;ys[t]=s.y+s.vy*t;}
      F.push({xs:xs,ys:ys,r:1.5});
    }
    for(const s of obs.missiles){
      if(far(s.x,s.y,2.4))continue;
      let vx=s.vx,vy=s.vy;
      if(s.target===me.id){const dx=me.x-s.x,dy=me.y-s.y,d=Math.hypot(dx,dy)||1;vx=dx/d*s.speed;vy=dy/d*s.speed;}
      const xs=new Float32Array(HZ+1),ys=new Float32Array(HZ+1);
      for(let t=1;t<=HZ;t++){xs[t]=t>s.ttl?NaN:s.x+vx*t;ys[t]=s.y+vy*t;if(s.owner===me.id&&s.age+t<45)xs[t]=NaN;}
      F.push({xs:xs,ys:ys,r:5});
    }
    const MN=[];
    for(const m of obs.mines)MN.push({x:m.x,y:m.y,a:m.armed?0:m.armsIn,e:m.ttl,r:22});
    for(const m of emines)MN.push({x:m.x,y:m.y,a:m.arm-tk,e:m.end-tk,r:34});
    function ev(mv,tn){
      let x=me.x,y=me.y,a=me.angle,minC=1e9;
      const sp=mv>=0?mv*K.TANK_SPEED:mv*K.TANK_REVERSE;
      for(let t=1;t<=HZ;t++){
        a+=tn*K.TURN_RATE;
        if(sp!==0){const nx=x+Math.cos(a)*sp;if(!solid(nx,y,TR-0.5))x=nx;const ny=y+Math.sin(a)*sp;if(!solid(x,ny,TR-0.5))y=ny;}
        for(let i=0;i<F.length;i++){const f=F[i],px=f.xs[t];if(px!==px)continue;const dx=px-x,dy=f.ys[t]-y,d=Math.sqrt(dx*dx+dy*dy)-TR-f.r;if(d<1.5)return{die:t,clr:0};if(d<minC)minC=d;}
        for(let i=0;i<B.length;i++){const b=B[i],dt=t-b.t;if(dt>0&&dt<=40){const d=Math.hypot(b.x-x,b.y-y);if(d>2*dt-14&&d<6*dt+14)return{die:t,clr:0};}}
        for(let i=0;i<MN.length;i++){const m=MN[i];if(t>=m.a&&t<m.e){const dx=m.x-x,dy=m.y-y;if(dx*dx+dy*dy<m.r*m.r)return{die:t,clr:0};}}
        if(depth(cellOf(x,y))<ringsAt(tk+t))return{die:t,clr:0};
      }
      return{die:0,clr:minC};
    }
    const mc=cellOf(me.x,me.y),ecs=ens.map(e=>cellOf(e.x,e.y));
    const ring=ringsAt(tk),nring=obs.zone.nextRing,tnext=obs.zone.ticksToNext,fr=ringsAt(tk+1500);
    const W=me.weapon,aggr=W==='rocket'||W==='laser'||W==='shotgun';
    if(W!==lastW){res.spec.fill(null);lastW=W;}
    const pv={};
    if(!W)for(const p of obs.pickups){const c=cellOf(p.x,p.y);let v=WV[p.type]||3;const md=D[mc*N+c];if(ecs.some(ec=>D[ec*N+c]<md))v*=0.35;pv[c]=Math.max(pv[c]||0,v);}
    const mineCells={};for(const m of MN)mineCells[cellOf(m.x,m.y)]=1;
    let bestJ=-1,bestS=-1e9,curS=-1e9;
    for(let j=0;j<N;j++){
      const dj=D[mc*N+j];if(dj>=999)continue;
      let s=-0.4*dj;const dep=depth(j);
      if(dep<ring)s-=1000;
      if(tnext!=null&&tnext<900&&dep<nring)s-=300;
      s-=3*Math.max(0,fr-dep);
      let mn=99;
      for(const ec of ecs){const d=D[ec*N+j];if(d<mn)mn=d;if(d===0)s-=12;else if(d===1)s-=8;else if(d===2)s-=3;}
      if(mn>=3&&mn<=5)s+=aggr?3:1.5;
      if(pv[j])s+=pv[j];
      if(NB[j].length===1)s-=1;
      if(mineCells[j]&&j!==mc)s-=6;
      if(j===goal)curS=s;
      if(s>bestS){bestS=s;bestJ=j;}
    }
    if(goal<0||curS<bestS-1.5)goal=bestJ;
    let near=ens.filter(e=>(e.x-me.x)*(e.x-me.x)+(e.y-me.y)*(e.y-me.y)<420*420);
    if(near.length>4){near.sort((a,b)=>((a.x-me.x)**2+(a.y-me.y)**2)-((b.x-me.x)**2+(b.y-me.y)**2));near=near.slice(0,4);}
    let specAim=null,shellAim=null;
    let nearE=null,nearD=999;
    for(let i=0;i<ens.length;i++){const d=D[mc*N+ecs[i]];if(d<nearD){nearD=d;nearE=i;}}
    const hasScanSpec=W==='laser'||W==='shotgun'||W==='burst';
    if(near.length){
      if(W==='rocket'){
        for(const e of near){const d=Math.hypot(e.x-me.x,e.y-me.y),t=d/5,ang=Math.atan2(e.y+e.vy*t-me.y,e.x+e.vx*t-me.x),sc=t+Math.abs(wrap(ang-me.angle))/K.TURN_RATE;if(d<450&&(!specAim||sc<specAim.sc))specAim={ang:ang,sc:sc};}
      }
      if(hasScanSpec&&tk%2===1)scanStep('spec',W,me,near,W==='burst'?2:4,tk);
      else if(me.shellsLive<4)scanStep('shell','shell',me,near,5,tk);
      // direct-angle candidate
      const e0=near[0],da=Math.atan2(e0.y-me.y,e0.x-me.x);let dsh=null;
      if(me.shellsLive<4){const r=simK('shell',me.x,me.y,da,near);if(r&&r.id>=0)dsh={ang:da,sc:r.t+Math.abs(wrap(da-me.angle))/K.TURN_RATE};}
      shellAim=me.shellsLive<4?bestOf('shell',me,tk,dsh):null;
      if(hasScanSpec)specAim=bestOf('spec',me,tk,null);
    }
    if(W==='missile'&&nearE!==null&&nearD<=4){
      const e=ens[nearE],ec=ecs[nearE];let ang;
      if(ec===mc)ang=Math.atan2(e.y-me.y,e.x-me.x);
      else{let n=-1;for(const nb of NB[mc])if(D[nb*N+ec]===D[mc*N+ec]-1){n=nb;break;}ang=Math.atan2(cy(n)-me.y,cx(n)-me.x);}
      specAim={ang:ang,sc:0,missile:true};
    }
    let dm=0,dt=0;
    const specOK=specAim&&specAim.sc<(W==='rocket'?200:150);
    const shellOK=shellAim&&shellAim.sc<110&&me.shellsLive<4;
    let navMode=false;
    if(unstick>0){unstick--;dm=-1;dt=unTurn;}
    else if(specOK||shellOK){const a=specOK?specAim.ang:shellAim.ang;dt=clamp(wrap(a-me.angle)/K.TURN_RATE,-1,1);dm=0;}
    else{
      navMode=true;
      let tx,ty;
      if(goal===mc){tx=cx(mc);ty=cy(mc);}
      else{let n=-1;for(const nb of NB[mc])if(D[nb*N+goal]===D[mc*N+goal]-1){n=nb;break;}
        if(n<0){tx=cx(mc);ty=cy(mc);}else{tx=cx(n);ty=cy(n);if(blocked(me.x,me.y,tx,ty)){tx=cx(mc);ty=cy(mc);}}}
      const dist=Math.hypot(tx-me.x,ty-me.y);
      if(goal===mc&&dist<6){
        dm=0;if(nearE!==null){const e=ens[nearE];dt=clamp(wrap(Math.atan2(e.y-me.y,e.x-me.x)-me.angle)/K.TURN_RATE,-1,1)*0.5;}
        navMode=false;
      }else{
        const ang=Math.atan2(ty-me.y,tx-me.x),diff=wrap(ang-me.angle);
        if(Math.abs(diff)>2.6&&dist<50){dm=-1;dt=clamp(wrap(ang+PI-me.angle)/K.TURN_RATE,-1,1);}
        else{dt=clamp(diff/K.TURN_RATE,-1,1);dm=Math.abs(diff)<0.5?1:Math.abs(diff)<1.0?0.4:0;if(dist<12)dm*=Math.max(0.3,dist/12);}
      }
    }
    if(navMode&&dm>0.5&&Math.hypot(me.x-lastX,me.y-lastY)<0.15){if(++stuckN>30){unstick=20;unTurn=Math.random()<0.5?-1:1;stuckN=0;}}else stuckN=0;
    lastX=me.x;lastY=me.y;
    const score=(r,mv,tn)=>(r.die?-10000+r.die*100:Math.min(r.clr,40)*0.1)-Math.abs(mv-dm)*2-Math.abs(tn-dt)*1.5;
    let bm=dm,bt=dt;const r0=ev(dm,dt);let safeHere=!r0.die&&r0.clr>40;
    if(r0.die||r0.clr<15){
      let bs=score(r0,dm,dt);
      outer:for(const mv of [1,-1,0,0.5,-0.5])for(const tn of [-1,1,0,-0.5,0.5]){
        if(Date.now()-T0>12)break outer;
        const r=ev(mv,tn),s=score(r,mv,tn);if(s>bs){bs=s;bm=mv;bt=tn;}
      }
    }
    out.move=bm;out.turn=bt;
    const a2=wrap(me.angle+bt*K.TURN_RATE),sp=bm>=0?bm*K.TANK_SPEED:bm*K.TANK_REVERSE;
    let x2=me.x,y2=me.y;{const nx=x2+Math.cos(a2)*sp;if(!solid(nx,y2,TR-0.5))x2=nx;const ny=y2+Math.sin(a2)*sp;if(!solid(x2,ny,TR-0.5))y2=ny;}
    if(near.length&&Date.now()-T0<15){
      if(me.cooldown===0&&me.shellsLive<4){const r=shootSim(x2,y2,a2,K.SHELL_SPEED,K.SHELL_R,120,near);if(r&&r.id>=0)out.fire=true;}
      if(W==='rocket'){
        for(const e of near){const d=Math.hypot(e.x-x2,e.y-y2),t=d/5,ang=Math.atan2(e.y+e.vy*t-y2,e.x+e.vx*t-x2);if(d<450&&Math.abs(wrap(ang-a2))<Math.atan2(TR-1,d)){out.special=true;break;}}
      }else if(W==='laser'||W==='burst'){
        const r=simK(W,x2,y2,a2,near);if(r&&r.id>=0)out.special=true;
      }else if(W==='shotgun'){
        let hits=0,bad=false;
        for(let i=0;i<7;i++){const r=shootSim(x2,y2,a2+(i/6-0.5)*K.PELLET_SPREAD,K.PELLET_SPEED,K.PELLET_R,70,near);if(r){if(r.id<0){bad=true;break;}hits++;}}
        if(!bad&&hits>0)out.special=true;
      }
    }
    if(W==='missile'&&specAim&&specAim.missile&&safeHere&&bm===0&&Math.abs(wrap(specAim.ang-a2))<0.15){
      const ca=Math.cos(a2),sa=Math.sin(a2);
      if(!solid(x2+ca*22,y2+sa*22,4)&&!solid(x2+ca*34,y2+sa*34,4))out.special=true;
    }
    if(W==='mine'&&nearD>=1&&nearD<=3&&NB[mc].length===2&&bm>0)out.special=true;
    if(W==='mine'&&tk>3000&&NB[mc].length<=2&&nearD<=6&&bm>0&&Math.random()<0.01)out.special=true;
    return out;
  }};
}
