
const exampleData=JSON.parse(document.getElementById('dataset').textContent);
const exampleBounds={start:MIN_DATE,end:MAX_DATE};
let data=exampleData;
const $=id=>document.getElementById(id);
const text=(id,value)=>{$(id).textContent=value;};
const nf=new Intl.NumberFormat('zh-CN');
const num=value=>value===null || value===undefined?'—':nf.format(value);
const pct=value=>value===null || value===undefined?'—':value.toFixed(2)+'%';
const diff=value=>value===null?'—':(value<0?'−':value>0?'+':'')+Math.abs(value).toFixed(2)+' 个百分点';
const rangeText=r=>r?r.start+' 至 '+r.end:'无完整历史对照';
const utc=ms=>new Date(ms).toISOString().slice(5,16).replace('T',' ');
const short=day=>day.slice(5).replace('-','/');
const runLabel=run=>utc(run.start)+' 至 '+utc(run.end)+' UTC';
const storage={};
let toastTimer;
let displayed='overview';
let range={...PRESETS.month};
let excluded={...HISTORICAL_EXCLUSION};
let result=analyse(data,range,excluded);
let chosenRun=result.runs[0] ?? null;
let activeDay=chosenRun?isoDay(chosenRun.start):range.start;
let draft=null;
let tickets=loadTickets();

function notify(message) {
  text('toast',message);$('toast').hidden=false;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>{$('toast').hidden=true;},3600);
}
function loadTickets() {
  try {
    const value=JSON.parse(localStorage.getItem(CASES_KEY)||'[]');
    storage.available=true;
    if(!Array.isArray(value))throw new Error('核查记录格式无效');
    return value.filter(x=>x && typeof x.id==='string' && typeof x.title==='string' &&
      typeof x.notes==='string' && x.snapshot && typeof x.snapshot==='object' && x.snapshot.current && x.snapshot.range);
  } catch {
    storage.available=false;
    return [];
  }
}
function el(tag,value,cls) {
  const item=document.createElement(tag);
  if(value!==undefined)item.textContent=value;
  if(cls)item.className=cls;
  return item;
}
function button(label,fn,kind='secondary') {
  const item=el('button',label,'button '+kind);
  item.type='button';item.addEventListener('click',fn);return item;
}
function showError(id,message='') {text(id,message);$(id).hidden=!message;}
function setPage(page,update=true,focus=true) {
  const names={overview:'经营总览',diagnostic:'异常诊断',cases:'核查单'};
  displayed=Object.hasOwn(names,page)?page:'overview';
  for(const name of Object.keys(names))$(name).hidden=name!==displayed;
  document.querySelectorAll('.nav').forEach(n=>{
    if(n.dataset.page===displayed)n.setAttribute('aria-current','page');
    else n.removeAttribute('aria-current');
  });
  text('crumb',names[displayed]);
  if(update && location.hash!=='#'+displayed)history.replaceState(null,'','#'+displayed);
  if(focus){
    $('app-scroll').scrollTo(0,0);
    window.scrollTo(0,0);
    $(displayed+'-title').setAttribute('tabindex','-1');
    $(displayed+'-title').focus({preventScroll:true});
  }
}
function syncInputs() {
  const f=$('filters');
  const bounds=data.bounds||exampleBounds;
  for(const field of [f.elements.start,f.elements.end]) {
    field.min=bounds.start;
    field.max=bounds.end;
  }
  f.elements.start.value=range.start;f.elements.end.value=range.end;
  $('example-presets').hidden=!!data.bounds;
  $('restore-example').hidden=!data.bounds;
  $('full-range').hidden=!data.bounds;
  text('sidebar-data-range',rangeText(bounds));
  text('dataset-label',(data.name||'内置示例')+' · '+data.daily.length+' 天 · '+(data.hours.length?data.hours.length+' 条小时记录':'仅日级数据'));
  const e=$('exclude-form');
  text('exclude-window','可排除日期：'+rangeText(range)+'（当前分析区间）');
  for(const [key,field] of [['start',e.elements.excludeStart],['end',e.elements.excludeEnd]]) {
    field.min=range.start;field.max=range.end;field.value=excluded?.[key]||'';
  }
  document.querySelectorAll('[data-preset]').forEach(b=>{
    const p=PRESETS[b.dataset.preset];b.setAttribute('aria-pressed',String(p.start===range.start && p.end===range.end));
  });
}
function renderMetrics(id,values) {
  $(id).replaceChildren(...values.map(([label,value,note,kind='',emphasis=false])=>{
    const card=el('div',undefined,'card metric'+(emphasis?' emphasis':''));
    card.append(el('div',label,'metric-label'),el('strong',value,kind),el('small',note));return card;
  }));
}
function valueGap(a,b) { return a===null || b===null || a===undefined || b===undefined ? null : a-b; }
function calendar(list) {
  const select=$('hour-date');select.replaceChildren();
  for(const row of list) {
    const o=el('option',row[0]);o.value=row[0];select.append(o);
  }
  select.value=activeDay;
}
function currentRuns(id,forOverview) {
  const root=$(id);root.replaceChildren();
  if(!result.runs.length) {
    root.append(el('div',result.hours.length?'已记录的小时内未发现零购买异常。':'所选范围没有小时记录，无法判断零购买异常。','empty'));
    return;
  }
  for(const run of result.runs) {
    const active=chosenRun===run;const item=el('div',undefined,'run'+(active?' active':''));
    const head=el('div',undefined,'run-head');
    head.append(el('strong','连续 '+run.count+' 小时'),el('span',active?'当前证据':'可核查','tag '+(active?'tag-amber':'tag-purple')));
    const open=button(forOverview?'查看时段':'定位到开始小时',()=>{
      chosenRun=run;activeDay=isoDay(run.start);
      $('hour-slider').value=new Date(run.start).getUTCHours();
      render();setPage('diagnostic',true,forOverview);
      if(!forOverview)$('hour-date').focus();
    });
    item.append(head,el('p',runLabel(run)),el('small','窗口内加购事件 '+num(run.cart)+'，购买事件 0'),open);
    root.append(item);
  }
}
function updateRange(next) {
  const bounds=data.bounds||exampleBounds;
  if(!dateRangeValid(next,bounds.start,bounds.end)){showError('filter-error','请输入 '+rangeText(bounds)+' 范围内且顺序正确的日期。');return;}
  range={...next};excluded=null;result=analyse(data,range);
  chosenRun=result.runs[0] ?? null;activeDay=chosenRun?isoDay(chosenRun.start):range.start;
  $('hour-slider').value=chosenRun?new Date(chosenRun.start).getUTCHours():0;
  showError('filter-error');showError('exclude-error');render();
}
function activateDataset(next) {
  data=next;
  hourIndex=new Map(data.hours.map(row=>[Date.parse(row[0]),row]));
  updateRange(data.bounds||PRESETS.month);
  if(!data.bounds)applyExclusion(HISTORICAL_EXCLUSION);
  setPage('overview');
}
const svgNS='http://www.w3.org/2000/svg';
function shape(svg,name,attrs) {
  const n=document.createElementNS(svgNS,name);
  for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));
  svg.append(n);return n;
}
function svgText(svg,x,y,value,anchor='start') {
  const n=shape(svg,'text',{x,y,fill:'#64677B','font-size':12,'text-anchor':anchor});n.textContent=value;return n;
}
function chartBase(host,w,h,desc) {
  const svg=document.createElementNS(svgNS,'svg');
  svg.setAttribute('viewBox','0 0 '+w+' '+h);
  svg.setAttribute('class','chart');svg.setAttribute('role','img');svg.setAttribute('aria-label',desc);
  $(host).replaceChildren(svg);return svg;
}
function strokeLine(svg,x1,y1,x2,y2,color='#E8E4EC') {return shape(svg,'line',{x1,y1,x2,y2,stroke:color});}
function plotted(svg,values,x,y,w,h,max,color,scale=i=>x+w*i/Math.max(1,values.length-1)) {
  let d='',open=false;
  for(const [i,value] of values.entries()) {
    if(value===null){open=false;continue;}
    const py=y+h-value*h/max;
    d+=(open?'L':'M')+scale(i)+' '+py+' ';open=true;
    if(values.length===1 || (values[i-1]==null && values[i+1]==null))shape(svg,'circle',{cx:scale(i),cy:py,r:4,fill:color});
  }
  if(d)shape(svg,'path',{d,stroke:color,'stroke-width':2.5,'stroke-linejoin':'round','stroke-linecap':'round',fill:'none'});
}
function renderDaily() {
  const rows=result.daily;
  const points=[];
  const first=parseDay(range.start);
  const totalDays=daysInRange(range);
  const dayIndex=day=>(parseDay(day)-first)/DAY;
  for(const [i,row] of rows.entries()) {
    const offset=dayIndex(row[0]);
    if(i>0&&offset-dayIndex(rows[i-1][0])>1)points.push([offset-1,null]);
    points.push([offset,row[1]?100*row[2]/row[1]:null]);
  }
  const svg=chartBase('daily-chart',690,231,'所选范围每日加购后购买转化率，选中排除日期时以浅黄色标识。');
  const x=43, y=13, w=628, h=177;
  const step=w/Math.max(1,totalDays-1);
  if(excluded){
    const dates=rows.filter(r=>within(r[0],excluded)).map(r=>dayIndex(r[0]));
    if(dates.length){
      const left=Math.max(0,dates[0]*step-step/2);
      const right=Math.min(w,dates.at(-1)*step+step/2);
      shape(svg,'rect',{x:x+left,y,width:right-left,height:h,fill:'#FFF0D5'});
    }
  }
  for(const v of [0,25,50,75,100]){
    const yy=y+h-h*v/100;
    strokeLine(svg,x,yy,x+w,yy);svgText(svg,x-6,yy+4,v+'%','end');
  }
  plotted(svg,points.map(p=>p[1]),x,y,w,h,100,'#6246C9',i=>x+points[i][0]*step);
  const ticks=[...new Set([0,.25,.5,.75,1].map(fraction=>Math.round((totalDays-1)*fraction)))];
  for(const i of ticks)svgText(svg,x+i*step,y+h+22,short(isoDay(first+i*DAY)),i===0?'start':i===totalDays-1?'end':'middle');
  const summary=el('p',excluded?'浅黄色为剔除队列。原始趋势保留全部日期。':'原始趋势包含所选日期的所有加购队列。','chart-summary');
  $('daily-chart').append(summary);
}
function plotHours() {
  if(!result.hours.length) {
    $('hour-chart').replaceChildren(el('div','所选日期范围没有小时记录。导入小时事件 CSV 后可查看。','empty'));
    $('hour-control').hidden=true;
    return;
  }
  const start=parseDay(activeDay);
  const rows=Array.from({length:24},(_,i)=>hourIndex.get(start+i*HR)??null);
  const svg=chartBase('hour-chart',690,251,'所选日期 24 小时加购和购买事件折线。零购买异常小时用浅黄色标出。');
  const x=54,w=614,step=w/23;
  const selection=Number($('hour-slider').value);
  const overlap=result.runs.filter(run=>run.start<start+DAY && run.end>start);
  for(const [series,title,color,y] of [[1,'加购','#6246C9',34],[2,'购买','#167968',145]]) {
    const values=rows.map(r=>r?r[series]:null);
    const max=Math.max(10,Math.ceil(Math.max(0,...values)/1000)*1000), h=71;
    for(const run of overlap) {
      const a=Math.max(0,(run.start-start)/HR-.5),b=Math.min(23,(run.end-start)/HR-.5);
      shape(svg,'rect',{x:x+a*step,y,width:(b-a)*step,height:h,fill:'#FFF0D5'});
    }
    svgText(svg,3,y-14,title);
    svgText(svg,x-6,y+4,max>=1000?max/1000+'k':String(max),'end');
    svgText(svg,x-6,y+h+4,'0','end');
    for(const i of [0,.5,1])strokeLine(svg,x,y+i*h,x+w,y+i*h);
    strokeLine(svg,x+selection*step,y,x+selection*step,y+h,'#987DBA');
    plotted(svg,values,x,y,w,h,max,color);
  }
  for(const i of [0,6,12,18,23])svgText(svg,x+i*step,238,String(i).padStart(2,'0')+':00',i===0?'start':i===23?'end':'middle');
  svg.addEventListener('click',event=>{
    const rect=svg.getBoundingClientRect();
    const i=Math.round(((event.clientX-rect.left)*690/rect.width-x)/step);
    $('hour-slider').value=Math.min(23,Math.max(0,i));plotHours();
  });
  $('hour-control').hidden=false;
  const row=rows[selection];
  text('hour-readout',activeDay+' '+String(selection).padStart(2,'0')+':00 UTC'+
    (row?' · 加购 '+num(row[1])+' · 购买 '+num(row[2]):' · 缺少小时记录'));
}
function table(target, headers, rows, numeric=[], emphasis=-1) {
  const tab=el('table');
  const head=el('thead'), hr=el('tr');
  headers.forEach((v,i)=>{const th=el('th',v,numeric.includes(i)?'numeric':'');th.scope='col';hr.append(th);});
  head.append(hr);
  const body=el('tbody');
  rows.forEach((cells,ri)=>{
    const tr=el('tr',undefined,ri===emphasis?'highlight-row':'');
    cells.forEach((v,i)=>{const td=el('td',typeof v==='string'?v:undefined,numeric.includes(i)?'numeric':'');if(v instanceof HTMLElement)td.append(v);tr.append(td);});body.append(tr);
  });
  tab.append(head,body);$(target).replaceChildren(tab);
}
function render() {
  syncInputs();
  const {ref,current,reference,revised,removed,runs}=result;
  const delta=result.missingDays?null:valueGap(current.rate,reference?.rate);
  const hasHours=result.hours.length>0;
  $('coverage-note').hidden=!result.missingDays;
  text('coverage-note','所选范围缺少 '+result.missingDays+' 天记录，指标仅汇总已有数据，暂不比较变化。');
  text('compare-period','对照：'+rangeText(ref));
  const lowSample=current.cart<100 || (reference!==null&&reference.cart<100);
  const needsReview=delta!==null&&delta<=-5&&!lowSample;
  const headlineTag=$('headline-tag');
  headlineTag.textContent=runs.length?'待核查':needsReview?'转化下降':hasHours?'历史回放':'日级分析';
  text('headline',runs.length?'发现 '+runs.length+' 段连续零购买记录':needsReview?'加购到购买转化下降 '+Math.abs(delta).toFixed(2)+' 个百分点':hasHours?'已记录的小时内未发现零购买异常':'已完成日级汇总');
  text('headline-copy',runs.length?'最长 '+runs[0].count+' 小时。先查看小时事件与数据完整性，再决定下一步。':needsReview?'变化已达到 5 个百分点的提示阈值，可进一步检查所选日期。':hasHours?'可打开诊断查看小时事件。':'可补充小时事件 CSV，查看热力图并检查连续零购买记录。');
  renderMetrics('overview-metrics',[
    ['有效加购会话',num(current.cart),'当前范围的分母'],
    ['购买会话',num(current.buy),'同会话且购买发生在加购后'],
    ['加购 → 购买',pct(current.rate),'历史对照 '+pct(reference?.rate),'text-violet',true],
    ['较对照变化',diff(delta),result.missingDays?'当前区间有缺失日期':ref?'按未四舍五入的比率计算':'无完整历史对照',delta<0?'text-red':'text-teal']
  ]);
  renderDaily();currentRuns('overview-runs',true);
  text('diagnostic-period',rangeText(range)+'  /  历史对照 '+rangeText(ref)+'  /  UTC');
  renderMetrics('diagnostic-metrics',[
    ['对照原始转化',pct(reference?.rate),ref?'有效加购 '+num(reference.cart):'无完整历史对照'],
    ['当前原始转化',pct(current.rate),'有效加购 '+num(current.cart),delta<0?'text-red':''],
    ['排除后转化',pct(revised?.rate),excluded?'剔除 '+short(excluded.start)+'–'+short(excluded.end)+' 加购队列':'设置排除日期后重算','text-violet',true],
    ['最长零购买记录',runs.length?runs[0].count+' 小时':hasHours?'未发现':'—',runs.length?'窗口内仍有加购事件':hasHours?'仅检查已有小时记录':'缺少小时记录']
  ]);
  const hourDays=[...new Set(result.hours.map(row=>row[0].slice(0,10)))];
  if(hourDays.length&&!hourDays.includes(activeDay))activeDay=hourDays[0];
  $('hour-date').disabled=!hourDays.length;
  calendar(hourDays.map(day=>[day]));plotHours();currentRuns('diagnostic-runs',false);
  text('evidence-note',chosenRun?'数据完整性待确认。对照订单源表、购买埋点和采集任务后再记录原因。':hasHours?'小时异常规则仅标记事件记录现象。转化变化可结合对照期和相关业务信号排查。':'导入小时数据后可查看证据。');
  const rows=[['历史对照',num(reference?.cart),num(reference?.buy),pct(reference?.rate)],['当前原始',num(current.cart),num(current.buy),pct(current.rate)]];
  if(excluded){
    rows.push(['剔除队列 '+short(excluded.start)+'–'+short(excluded.end),num(removed.cart),num(removed.buy),pct(removed.rate)]);
    rows.push(['排除后重算',num(revised.cart),num(revised.buy),pct(revised.rate)]);
  }
  table('comparison-table',['口径','有效加购会话','购买会话','加购 → 购买'],rows,[1,2,3],excluded?3:-1);
  text('recalc-hint',excluded?(revised.cart?'重算结果较原始值变化 '+diff(valueGap(revised.rate,current.rate))+'。剩余差异仍需核查。':'排除后没有有效加购会话，转化率不可计算。'):'排除日期以加购队列为单位。小时观察窗口作为证据单独保留。');
  $('clear-exclusion').disabled=!excluded;
  $('historical-exclusion').hidden=!!data.bounds||!dateRangeValid(HISTORICAL_EXCLUSION,range.start,range.end);
  renderTickets();
  window.updateVisualReference?.(data,range,result);
}
function formatSnapshot(snapshot) {
  const {range:r,referenceRange,observed,current,reference,excluded:e,removed,revised}=snapshot;
  const lines=['分析范围 '+rangeText(r),
    '原始 '+pct(current.rate)+'（'+num(current.buy)+' / '+num(current.cart)+' 会话）',
    '历史对照 '+rangeText(referenceRange)+(reference?' · '+pct(reference.rate):''),
    observed?'观察窗口 '+observed:'未选择小时异常证据'];
  if(snapshot.dataset)lines.unshift('数据来源 '+snapshot.dataset);
  if(e&&revised)lines.push('排除 '+rangeText(e)+' 的加购队列 · 去除 '+num(removed?.cart)+' 个有效加购会话 · 重算 '+pct(revised.rate)+'（'+num(revised.buy)+' / '+num(revised.cart)+' 会话）');
  return lines;
}
function openTicket(existing) {
  if(existing){draft=existing;} else {
    const observed=chosenRun?runLabel(chosenRun):null;
    draft={id:null,title:chosenRun?'核查连续 '+chosenRun.count+' 小时零购买记录':'核查所选时间的转化表现',status:'待核查',
      notes:chosenRun?'核对同一窗口订单源表是否有实付订单，检查购买埋点及采集任务。':'核对指标口径和数据完整性，结合历史对照判断是否进一步排查。',
      snapshot:{dataset:data.name||'内置示例',range:{...range},referenceRange:result.ref,observed,current:result.current,reference:result.reference,excluded:excluded?{...excluded}:null,removed:result.removed,revised:result.revised}};
  }
  const f=$('ticket-form');f.elements.title.value=draft.title;f.elements.status.value=draft.status;f.elements.notes.value=draft.notes;
  text('ticket-heading',draft.id?'查看核查单':'创建核查单');
  text('ticket-meta',draft.id?'更新于 '+new Date(draft.updated).toLocaleString('zh-CN'):'保留本次诊断的证据。');
  $('ticket-snapshot').replaceChildren(...formatSnapshot(draft.snapshot).map(line=>el('p',line)));
  showError('ticket-error',storage.available?'':'浏览器存储不可用，当前文件无法保存核查单。');
  $('ticket').showModal();
}
function renderTickets() {
  text('case-count',String(tickets.length));
  if(!tickets.length) {
    $('case-list').replaceChildren(el('div',storage.available?'还没有核查单。可以从异常诊断页保存一条。':'浏览器存储不可用。请用支持本地存储的浏览器打开文件。','empty'));return;
  }
  const list=[...tickets].sort((a,b)=>b.updated.localeCompare(a.updated));
  table('case-list',['核查标题','状态','分析范围','操作'],list.map(t=>[
    t.title,el('span',t.status,'tag '+(t.status==='已关闭'?'tag-green':t.status==='待核查'?'tag-amber':'tag-purple')),
    rangeText(t.snapshot.range),button('打开核查单',()=>openTicket(t))
  ]));
}
let hourIndex=new Map(data.hours.map(row=>[Date.parse(row[0]),row]));
document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>setPage(b.dataset.page)));
document.querySelectorAll('[data-preset]').forEach(b=>b.addEventListener('click',()=>{
  updateRange(PRESETS[b.dataset.preset]);
  if(b.dataset.preset==='month'){applyExclusion(HISTORICAL_EXCLUSION);}
}));
$('filters').addEventListener('submit',e=>{e.preventDefault();updateRange({start:e.currentTarget.elements.start.value,end:e.currentTarget.elements.end.value});});
$('hour-date').addEventListener('change',e=>{activeDay=e.target.value;$('hour-slider').value=0;plotHours();});
const hourSlider=$('hour-slider');
let touchHour=null;
hourSlider.addEventListener('pointerdown',event=>{
  if(event.pointerType==='touch')touchHour=hourSlider.value;
});
hourSlider.addEventListener('pointerup',()=>{
  if(touchHour===null)return;
  touchHour=null;
  plotHours();
});
hourSlider.addEventListener('pointercancel',()=>{
  if(touchHour===null)return;
  hourSlider.value=touchHour;
  touchHour=null;
  plotHours();
});
hourSlider.addEventListener('input',()=>{
  if(touchHour===null)plotHours();
});
function applyExclusion(next){
  if(next&&!dateRangeValid(next,range.start,range.end)){showError('exclude-error','请选择 '+rangeText(range)+' 内的日期，且起始日不能晚于结束日。');return;}
  excluded=next?{...next}:null;
  result={...analyse(data,range,excluded),runs:result.runs};
  showError('exclude-error');render();
}
$('exclude-form').addEventListener('submit',e=>{e.preventDefault();applyExclusion({start:e.currentTarget.elements.excludeStart.value,end:e.currentTarget.elements.excludeEnd.value});});
$('clear-exclusion').addEventListener('click',()=>applyExclusion(null));
$('historical-exclusion').addEventListener('click',()=>applyExclusion(HISTORICAL_EXCLUSION));
$('create-case').addEventListener('click',()=>openTicket());
for(const id of ['ticket-close','ticket-cancel']) {
  $(id).addEventListener('click',()=>$('ticket').close());
}
$('ticket-form').addEventListener('submit',event=>{
  event.preventDefault();const f=event.currentTarget;
  const title=f.elements.title.value.trim();
  if(!title){showError('ticket-error','请输入核查标题。');return;}
  const updated=new Date().toISOString();
  const next={...draft,id:draft.id||(globalThis.crypto?.randomUUID?.()||String(Date.now())+'-'+Math.random().toString(36).slice(2)),updated,title,status:f.elements.status.value,notes:f.elements.notes.value};
  const latest=loadTickets();
  if(!storage.available){showError('ticket-error','当前浏览器存储不可用或核查记录格式损坏，草稿保留在表单里。');return;}
  const retained=[...latest.filter(t=>t.id!==next.id),next];
  try{localStorage.setItem(CASES_KEY,JSON.stringify(retained));}
  catch{showError('ticket-error','保存失败。请检查浏览器存储权限，草稿保留在表单里。');return;}
  tickets=retained;$('ticket').close();renderTickets();setPage('cases');notify('核查单已保存到当前浏览器。');
});
window.addEventListener('hashchange',()=>setPage(location.hash.slice(1),false));
window.addEventListener('storage',event=>{if(event.key===CASES_KEY){tickets=loadTickets();renderTickets();}});
if(chosenRun)$('hour-slider').value=new Date(chosenRun.start).getUTCHours();
render();setPage(location.hash.slice(1),false,false);


