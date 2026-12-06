
(() => {
const host=document.querySelector('#overview'), ns='http://www.w3.org/2000/svg';
const make=(name,value,cls)=>{const e=document.createElement(name);if(value)e.textContent=value;if(cls)e.className=cls;return e;};
const sidebar=document.querySelector('.sidebar');
sidebar.insertBefore(make('p','交易分析','nav-heading'),sidebar.querySelector('nav'));
const metrics=host.querySelector('.metrics'),banner=host.querySelector('.banner');
metrics.after(banner);
const feature=make('div',null,'grid feature-grid');
feature.innerHTML='<section class="card"><div class="card-head"><div><h2>分时购买热力图</h2><p id="heat-period"></p></div><span class="tag tag-purple">购买事件量</span></div><div id="heat-chart"></div></section><section class="card"><div class="card-head"><div><h2>加购到购买漏斗</h2><p>同一会话中先加购、后购买</p></div></div><div id="funnel-bars"></div></section>';
banner.after(feature);
const embedded=JSON.parse(document.querySelector('#dataset').textContent);
const nf=new Intl.NumberFormat('zh-CN');
const palettes=['#f0effd','#deddfa','#c4c3f5','#a3a3ee','#8084e2','#6167d1','#444cb7'];
function shape(svg,name,a){const e=document.createElementNS(ns,name);Object.entries(a).forEach(([k,v])=>e.setAttribute(k,String(v)));svg.append(e);return e;}
function t(svg,s,x,y){const n=shape(svg,'text',{x,y,'font-size':12,fill:'#616B79','font-family':'Segoe UI'});n.textContent=s;return n;}
function bar(parent,label,quantity,fill,ratio) {
  const step=make('div',null,'mini-step'), cap=make('div',null,'mini-caption');
  cap.append(make('span',label),make('small',quantity));
  const track=make('div',null,'mini-track');
  for(let i=0;i<24;i++){const e=make('i');if(i<Math.round(24*ratio))e.style.background=fill;track.append(e);}
  step.append(cap,track);parent.append(step);
}
window.updateVisualReference=(dataset=embedded,selection=null,analysis=null)=>{
 document.querySelectorAll('.metric-label').forEach((el,i)=>{
   if(!el.querySelector('.metric-icon'))el.prepend(make('span',['▦','◈','◒','∿'][i%4],'metric-icon'));
 });
 const current=document.querySelector('#filters');
 const a=selection?.start||current.elements.start.value,z=selection?.end||current.elements.end.value;
 const ds=analysis?.daily||dataset.daily.filter(r=>r[0]>=a&&r[0]<=z);
 const hours=analysis?.hours||dataset.hours.filter(r=>r[0].slice(0,10)>=a&&r[0].slice(0,10)<=z);
 const idx=new Map(hours.map(r=>[r[0].slice(0,13),r]));
 const zeroDay=hours.find(r=>r[1]>0&&r[2]===0)?.[0].slice(0,10);
 const start=Math.max(0,Math.min(Math.max(0,ds.length-7),zeroDay?ds.findIndex(d=>d[0]===zeroDay)-2:ds.length-7));
 const selected=ds.slice(start,start+7);
 const matrix=selected.map(([day])=>Array.from({length:24},(_,hour)=>idx.get(day+'T'+String(hour).padStart(2,'0'))));
 const max=Math.max(1,...matrix.flat().map(r=>r?.[2]||0));
 const svg=document.createElementNS(ns,'svg');
 svg.setAttribute('class','heatmap');svg.setAttribute('viewBox','0 0 720 '+(selected.length*23+25));
 svg.setAttribute('role','img');svg.setAttribute('aria-label','按日期与 UTC 小时分布的购买事件热力图');
 matrix.forEach((hours,i)=>{
   t(svg,selected[i][0].slice(5).replace('-','/'),0,16+i*23);
   hours.forEach((r,j)=>{
    const zero=r&&r[1]>0&&r[2]===0;
    const level=Math.round(6*Math.sqrt((r?.[2]||0)/max));
    shape(svg,'rect',{x:43+j*28,y:3+i*23,width:24,height:18,rx:3,fill:zero?'#FFE7C1':r?palettes[level]:'#EEF0F3',stroke:zero?'#F2D29E':'none','stroke-width':.6});
   });
 });
 [0,4,8,12,16,20,23].forEach(hour=>t(svg,String(hour).padStart(2,'0'),47+hour*28,selected.length*23+14));
 const legend=make('div',null,'heat-legend');legend.append(make('span','较少'));
 [palettes[0],palettes[2],palettes[3],palettes[5],palettes[6]].forEach(c=>{const k=make('i',null,'heat-key');k.style.background=c;legend.append(k);});
 const zero=make('i',null,'heat-key');zero.style.background='#FFE7C1';
 legend.append(make('span','较多'),make('i',null,'legend-divider'),zero,make('span','有加购、零购买'));
 const missing=make('i',null,'heat-key');missing.style.background='#EEF0F3';
 legend.append(make('i',null,'legend-divider'),missing,make('span','缺少记录'));
 document.querySelector('#heat-chart').replaceChildren(...(hours.length?[svg,legend]:[make('p','导入覆盖此区间的小时事件 CSV 后可查看。','empty')]));
 document.querySelector('#heat-period').textContent=hours.length&&selected.length?selected[0][0].slice(5).replace('-','/')+' 至 '+selected.at(-1)[0].slice(5).replace('-','/')+'  /  UTC 小时':'所选范围无小时记录';
 const [cart,buy]=ds.reduce(([a,b],r)=>[a+r[1],b+r[2]],[0,0]);
 const funnel=document.querySelector('#funnel-bars');funnel.replaceChildren();
 bar(funnel,'有效加购会话',nf.format(cart)+'　'+(cart?'100%':'—'), '#969bee',cart?1:0);
 bar(funnel,'购买会话',nf.format(buy)+'　'+(cart?(100*buy/cart).toFixed(2)+'%':'—'), '#5561cf',cart?buy/cart:0);
 bar(funnel,'加购后未购买',nf.format(cart-buy)+'　'+(cart?(100*(cart-buy)/cart).toFixed(2)+'%':'—'), '#a6aae0',cart?(cart-buy)/cart:0);
 funnel.append(make('p','每条以有效加购会话数为基准。','mini-foot'));
};
window.updateVisualReference();
})();

