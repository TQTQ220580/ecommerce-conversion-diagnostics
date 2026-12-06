
const MIN_DATE = '2019-10-01';
const MAX_DATE = '2019-11-30';
const HR = 3600000;
const DAY = HR * 24;
const CASES_KEY = 'conversion-diagnostics.v1.cases';
const PRESETS = {
  month:{start:'2019-11-01', end:'2019-11-30'},
  anomaly:{start:'2019-11-14', end:'2019-11-17'},
  normal:{start:'2019-11-04', end:'2019-11-10'}
};
const HISTORICAL_EXCLUSION = PRESETS.anomaly;
function parseDay(day) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day || '') ? Date.parse(day+'T00:00:00Z') : NaN;
}
function isoDay(ms) { return new Date(ms).toISOString().slice(0,10); }
function dateRangeValid(range,min=MIN_DATE,max=MAX_DATE) {
  const a=parseDay(range.start), b=parseDay(range.end);
  return Number.isFinite(a) && Number.isFinite(b) && isoDay(a)===range.start && isoDay(b)===range.end && range.start>=min && range.end<=max && a<=b;
}
function within(day,range) { return day>=range.start && day<=range.end; }
function comparisonRange(range,min=MIN_DATE,max=MAX_DATE,calendarMonth=true) {
  const start=parseDay(range.start), end=parseDay(range.end);
  const firstOfMonth=range.start.endsWith('-01');
  const nextDay=new Date(end+DAY);
  const nextIsFirst=nextDay.getUTCDate()===1;
  const referenceEnd=start-DAY;
  const referenceStart=calendarMonth && firstOfMonth && nextIsFirst && range.start.slice(0,7)===range.end.slice(0,7)
    ? Date.UTC(new Date(referenceEnd).getUTCFullYear(),new Date(referenceEnd).getUTCMonth(),1)
    : start-(end-start+DAY);
  const proposed={start:isoDay(referenceStart),end:isoDay(referenceEnd)};
  return dateRangeValid(proposed,min,max) ? proposed : null;
}
function totals(rows) {
  const count=rows.reduce((a,row)=>({cart:a.cart+row[1],buy:a.buy+row[2]}),{cart:0,buy:0});
  return {...count,rate:count.cart ? 100*count.buy/count.cart : null};
}
function runsFor(hours,range) {
  const start=parseDay(range.start), limit=parseDay(range.end)+DAY;
  const runs=[];
  let run=null;
  for(const row of hours) {
    const ts=Date.parse(row[0]);
    if(ts<start || ts>=limit)continue;
    if(row[1]>0 && row[2]===0) {
      if(!run || ts!==run.end) {
        run={start:ts,end:ts,count:0,cart:0};
        runs.push(run);
      }
      run.end=ts+HR;
      run.count+=1;
      run.cart+=row[1];
    } else {
      run=null;
    }
  }
  return runs.sort((a,b)=>b.count-a.count || a.start-b.start);
}
function analyse(data,range,excluded=null) {
  const daily=data.daily.filter(row=>within(row[0],range));
  const candidate=comparisonRange(range,data.bounds?.start,data.bounds?.end,!data.bounds);
  const referenceRows=candidate?data.daily.filter(row=>within(row[0],candidate)):[];
  const ref=candidate && referenceRows.length===daysInRange(candidate)?candidate:null;
  const current=totals(daily);
  const reference=ref?totals(referenceRows):null;
  const removed=excluded?totals(daily.filter(row=>within(row[0],excluded))):null;
  const revised=excluded?totals(daily.filter(row=>!within(row[0],excluded))):null;
  const runs=runsFor(data.hours,range);
  const hours=data.hours.filter(row=>within(row[0].slice(0,10),range));
  return {daily,ref,current,reference,removed,revised,runs,hours,missingDays:daysInRange(range)-daily.length};
}
function daysInRange(range) {return (parseDay(range.end)-parseDay(range.start))/DAY+1;}
if(typeof module!=='undefined')module.exports={analyse,comparisonRange,dateRangeValid,runsFor,PRESETS,HISTORICAL_EXCLUSION,HR};

