import {derive} from './physics.js';

const finite = r => Number.isFinite(r.t) && Number.isFinite(r.x) && Number.isFinite(r.y);
const wrap = angle => ((angle % 360) + 360) % 360;
export function crossingFrequency(rows,key){
  let first=null,last=null,count=0;
  for(let i=1;i<rows.length;i++){
    const a=rows[i-1],b=rows[i];
    if(!Number.isFinite(a[key])||!Number.isFinite(b[key])||!Number.isFinite(a.t)||!Number.isFinite(b.t))continue;
    if(a[key]<0&&b[key]>=0&&b[key]!==a[key]){
      const t=a.t+(b.t-a.t)*(-a[key])/(b[key]-a[key]);
      if(first===null)first=t;last=t;count++;
    }
  }
  return count>=2?(count-1)/(last-first):null;
}
function rms(rows,key){let s=0,n=0;for(const r of rows)if(Number.isFinite(r[key])){s+=r[key]*r[key];n++}return n?Math.sqrt(s/n):0}
function ratioFraction(ratio,maxDenominator=12){let best=null;for(let q=1;q<=maxDenominator;q++){const p=Math.round(ratio*q);if(p<1||p>24)continue;const error=Math.abs(ratio-p/q)/ratio;if(!best||error<best.error)best={p,q,error}}return best}
function recurrence(rows,lag,rate,scale){if(!lag||!rate)return null;const shift=Math.round(lag*rate),count=rows.length-shift;if(count<20)return null;let sum=0,n=0;const stride=Math.max(1,Math.floor(count/3000));for(let i=0;i<count;i+=stride){const a=rows[i],b=rows[i+shift];if(!finite(a)||!finite(b))continue;const dx=(a.x-b.x)/scale,dy=(a.y-b.y)/scale;let error=dx*dx+dy*dy;if(Number.isFinite(a.vx)&&Number.isFinite(b.vx)&&Number.isFinite(a.vy)&&Number.isFinite(b.vy)){const omega=2*Math.PI/lag;error+=.25*((a.vx-b.vx)**2+(a.vy-b.vy)**2)/(scale*scale*omega*omega)}sum+=error;n++}return n>=10?Math.sqrt(sum/n):null}
export function analyzePattern(rows,rate){
  const valid=rows.filter(finite),fx=crossingFrequency(rows,'x'),fy=crossingFrequency(rows,'y'),rx=rms(valid,'x'),ry=rms(valid,'y'),scale=Math.max(rx,ry,1e-5),ratio=fx&&fy?fx/fy:null,fraction=ratio?ratioFraction(ratio):null;
  const candidate=fraction&&fraction.error<.015?((fraction.p/fx+fraction.q/fy)/2):null;
  const mismatch=candidate?recurrence(rows,candidate,rate,scale):null;
  let category='Insufficient motion';
  if(rx<1e-4&&ry<1e-4)category='Stationary';
  else if(rx<scale*.04||ry<scale*.04)category='Single-axis swing';
  else if(!fx||!fy)category='Too short to classify';
  else if(fraction&&fraction.error<.015){
    if(fraction.p===1&&fraction.q===1){let xx=0,yy=0,xy=0;for(const r of valid){xx+=r.x*r.x;yy+=r.y*r.y;xy+=r.x*r.y}const linear=1-(xy*xy)/(xx*yy||1);category=linear<.04?'1:1 line':'1:1 ellipse';}
    else category=`${fraction.p}:${fraction.q} multi-loop`;
    if(mismatch!==null&&mismatch>.12)category+=' · drifting';
  }else category='Non-commensurate / drifting';
  if(valid.length>100){const span=Math.max(20,Math.floor(valid.length*.2)),head=valid.slice(0,span),tail=valid.slice(-span),headMotion=Math.hypot(rms(head,'x'),rms(head,'y')),tailMotion=Math.hypot(rms(tail,'x'),rms(tail,'y'));if(headMotion>1e-4&&tailMotion/headMotion<.6)category='Decaying amplitude';}
  const cycle=candidate&&mismatch!==null&&mismatch<.12?candidate:null;
  return {fx,fy,ratio,fraction,candidate,cycle,mismatch,category,xPeriod:fx?1/fx:null,yPeriod:fy?1/fy:null,valid:valid.length};
}
function harmonic(rows,key,f){
  let cc=0,ss=0,cs=0,cy=0,sy=0,n=0;
  const start=rows.find(finite)?.t??0;
  for(const r of rows){if(!Number.isFinite(r[key])||!Number.isFinite(r.t))continue;const angle=2*Math.PI*f*(r.t-start),c=Math.cos(angle),s=Math.sin(angle);cc+=c*c;ss+=s*s;cs+=c*s;cy+=c*r[key];sy+=s*r[key];n++}
  const det=cc*ss-cs*cs;if(n<8||Math.abs(det)<1e-10)return null;
  const a=(cy*ss-sy*cs)/det,b=(sy*cc-cy*cs)/det;
  return {amplitude:Math.hypot(a,b),phase:wrap(Math.atan2(-b,a)*180/Math.PI)};
}
export function reconstruct(rows,known){
  const result=analyzePattern(rows,known.sampleRate);
  if(!result.fx||!result.fy)throw Error('Record at least two complete oscillations on each axis.');
  const x=harmonic(rows,'x',result.fx),y=harmonic(rows,'y',result.fy);
  if(!x||!y)throw Error('Could not fit both oscillations from these samples.');
  const lower=known.gravity/(2*Math.PI*result.fx)**2;
  const total=known.gravity/(2*Math.PI*result.fy)**2;
  const h=total-lower;
  if(!(h>0))throw Error('Measured frequencies imply an invalid Y geometry; check calibration, axes and timing.');
  const upper=Math.hypot(h,known.supportSpacing/2);
  if(lower<.1||lower>2||upper<.31||upper>2)throw Error('Inferred string lengths lie outside the simulator controls. Check gravity, timing or camera calibration.');
  const ampX=Math.asin(Math.min(1,x.amplitude/lower))*180/Math.PI;
  const ampY=Math.asin(Math.min(1,y.amplitude/total))*180/Math.PI;
  if(ampX>40||ampY>40)throw Error('Inferred release angles exceed the simulator range. Check distance calibration.');
  const parameters={...known,lowerLength:lower,upperLength:upper,ampX,ampY,phaseX:x.phase,phase:wrap(y.phase-x.phase)};
  return {parameters,analysis:result,fit:{x,y},assumptions:'Small-angle inverse; known gravity and support spacing; calibrated, time-ordered x/y positions. Damping, mass and exact nonlinear geometry cannot be uniquely inferred from a trace alone.'};
}
export function parsePositionCsv(content){
  const lines=content.trim().split(/\r?\n/),header=lines.shift()?.split(',').map(x=>x.trim().toLowerCase())||[];
  const t=header.indexOf('time_s'),x=header.indexOf('x_m'),y=header.indexOf('y_m');
  if(t<0||x<0||y<0)throw Error('CSV needs time_s, x_m and y_m columns.');
  const rows=[];for(const line of lines){const cells=line.split(','),r={t:Number(cells[t]),x:cells[x]===''?NaN:Number(cells[x]),y:cells[y]===''?NaN:Number(cells[y])};if(Number.isFinite(r.t)&&Number.isFinite(r.x)&&Number.isFinite(r.y))rows.push(r)}
  if(rows.length<16)throw Error('CSV has fewer than 16 valid position samples.');
  for(let i=1;i<rows.length;i++)if(rows[i].t<=rows[i-1].t)throw Error('CSV times must increase.');
  return rows;
}
