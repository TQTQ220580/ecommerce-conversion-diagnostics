function csvRecords(source) {
  const input=source.replace(/^\uFEFF/,'');
  const field=/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\r|\n|$)/y;
  const records=[];
  let cells=[], row=1, line=1, cursor=0;
  while(cursor<input.length) {
    field.lastIndex=cursor;
    const match=field.exec(input);
    if(!match)throw new Error('第 '+line+' 行的 CSV 引号或分隔符格式有误。');
    const value=match[1]===undefined?match[2]:match[1].replaceAll('""','"');
    cells.push(value.trim());
    line+=(value.match(/\r\n|\r|\n/g)||[]).length;
    cursor=field.lastIndex;
    if(match[3]===',') {
      if(cursor===input.length)cells.push('');
      else continue;
    }
    if(cells.length>1||cells[0])records.push({cells,line:row});
    cells=[];
    row=++line;
  }
  return records;
}

function metricRows(source,kind) {
  const daily=kind==='daily';
  const required=daily?['cart_day','carted','purchased']:['hour_utc','cart_events','purchase_events'];
  const records=csvRecords(source);
  const header=records.shift()?.cells;
  if(!header||required.some(key=>!header.includes(key)))throw new Error('表头必须包含 '+required.join('、')+'。');
  if(new Set(header).size!==header.length)throw new Error('表头有重复列名。');
  if(!records.length)throw new Error('文件只有表头，至少需要一条数据。');
  const positions=required.map(key=>header.indexOf(key));
  const keys=new Set();
  let totalCart=0,totalBuy=0;
  const rows=records.map(({cells,line})=>{
    const fail=message=>{throw new Error('第 '+line+' 行'+message+'。');};
    if(cells.length!==header.length)fail('的列数和表头不同');
    const [raw,cartText,buyText]=positions.map(i=>cells[i]);
    let key=raw;
    if(!daily) {
      const hour=/^(\d{4}-\d{2}-\d{2})[T ]([01]\d|2[0-3]):00(?::00)?Z?$/.exec(raw);
      if(!hour)fail('的 hour_utc 必须是 UTC 整点，例如 2025-05-01 09:00:00');
      key=hour[1]+'T'+hour[2]+':00:00Z';
    }
    const day=key.slice(0,10);
    if((daily&&key!==day)||!dateRangeValid({start:day,end:day},'1000-01-01','9999-12-31'))fail('的日期无效');
    if(keys.has(key))fail('重复记录了 '+key);
    keys.add(key);
    const cart=Number(cartText),buy=Number(buyText);
    if(!/^\d+$/.test(cartText)||!/^\d+$/.test(buyText)||!Number.isSafeInteger(cart)||!Number.isSafeInteger(buy))fail('的计数必须是非负整数');
    if(daily&&buy>cart)fail('的购买会话数超过加购会话数');
    totalCart+=cart;
    totalBuy+=buy;
    if(!Number.isSafeInteger(totalCart)||!Number.isSafeInteger(totalBuy))fail('使累计计数超出可精确表示的范围');
    return [key,cart,buy];
  });
  return rows.sort((a,b)=>a[0].localeCompare(b[0]));
}
