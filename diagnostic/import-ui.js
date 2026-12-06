(() => {
  const dialog=$('import-dialog');
  const form=$('import-form');
  const preview=$('import-preview');
  const previewButton=$('preview-data');
  const applyButton=$('apply-data');
  let staged=null;
  let revision=0;

  function clearPreview() {
    revision++;
    staged=null;
    preview.hidden=true;
    previewButton.disabled=false;
    applyButton.disabled=true;
    showError('import-error');
  }

  $('open-import').addEventListener('click',()=>{
    form.reset();
    clearPreview();
    dialog.showModal();
  });
  $('import-close').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',clearPreview);
  form.addEventListener('change',clearPreview);
  async function readRows(file,kind,label) {
    try {
      const source=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
      return metricRows(source,kind);
    } catch(error) {
      if(error instanceof TypeError)throw new Error(label+'无法读取，请另存为 UTF-8 CSV。');
      throw new Error(label+'：'+error.message);
    }
  }

  form.addEventListener('submit',async event=>{
    event.preventDefault();
    clearPreview();
    const token=revision;
    const dailyFile=form.elements.dailyFile.files[0];
    const hourFile=form.elements.hourFile.files[0];
    previewButton.disabled=true;
    try {
      const [daily,hours]=await Promise.all([
        readRows(dailyFile,'daily','日级表'),
        hourFile?readRows(hourFile,'hours','小时表'):[],
      ]);
      if(token!==revision||!dialog.open)return;
      const bounds={start:daily[0][0],end:daily.at(-1)[0]};
      if(hours.some(row=>!within(row[0].slice(0,10),bounds))) {
        throw new Error('小时表含有超出日级数据范围的记录，请检查两个文件的日期。');
      }
      staged={daily,hours,bounds,name:dailyFile.name};
      const missing=daysInRange(bounds)-daily.length;
      const lines=[
        '日期范围 '+rangeText(bounds),
        '日级记录 '+num(daily.length)+' 天'+(missing?'，缺少 '+num(missing)+' 天':''),
        hours.length?'小时记录 '+num(hours.length)+' 条，缺失小时会留空':'仅导入日级数据，小时诊断暂不可用',
      ];
      preview.replaceChildren(...lines.map(line=>el('p',line)));
      preview.hidden=false;
      applyButton.disabled=false;
    } catch(error) {
      if(token===revision&&dialog.open)showError('import-error',error.message);
    } finally {
      if(token===revision)previewButton.disabled=false;
    }
  });

  applyButton.addEventListener('click',()=>{
    if(!staged)return;
    const next=staged;
    dialog.close();
    activateDataset(next);
    notify('已应用 '+next.name);
  });
  $('restore-example').addEventListener('click',()=>activateDataset(exampleData));
  $('full-range').addEventListener('click',()=>updateRange(data.bounds));

  function downloadSample(filename,content) {
    const url=URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8'}));
    const link=el('a');
    link.href=url;
    link.download=filename;
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  $('daily-template').addEventListener('click',()=>downloadSample('daily_funnel_sample.csv',
    'cart_day,carted,purchased\r\n2025-05-01,100,50\r\n2025-05-02,100,50\r\n2025-05-03,100,40\r\n2025-05-04,300,60\r\n'));
  $('hour-template').addEventListener('click',()=>downloadSample('hourly_events_sample.csv',
    'hour_utc,cart_events,purchase_events\r\n2025-05-03 09:00:00,20,0\r\n2025-05-03 10:00:00,12,0\r\n2025-05-03 12:00:00,10,0\r\n2025-05-03 13:00:00,22,5\r\n'));
})();
