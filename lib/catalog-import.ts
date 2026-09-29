// RFC-style comma-separated fields: quoted commas, escaped quotes and multiline cells.
export function parseCsv(text:string,delimiter=','):string[][] {
  text=text.replace(/^\uFEFF/,'');
  const rows:string[][]=[]; let row:string[]=[],cell='',quoted=false,closed=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;}}else cell+=c;continue;}
    if(c==='"'){if(cell||closed)throw new Error('Unexpected quote in CSV field.');quoted=true;continue;}
    if(c===delimiter||c==='\n'||c==='\r'){
      row.push(cell);cell='';closed=false;
      if(c!==delimiter){if(c==='\r'&&text[i+1]==='\n')i++;if(row.some(v=>v.trim()))rows.push(row);row=[];}
      continue;
    }
    if(closed){if(c===' '||c==='\t')continue;throw new Error('Unexpected text after a quoted field.');}
    cell+=c;
  }
  if(quoted)throw new Error('Unclosed quoted CSV field.');
  row.push(cell);if(row.some(v=>v.trim()))rows.push(row);
  return rows;
}
