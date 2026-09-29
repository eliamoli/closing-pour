import sharp from 'sharp';
export async function inspectPhoto(bytes:Buffer) {
  const {data,info}=await sharp(bytes).resize({width:192,height:192,fit:'inside'}).greyscale().raw().toBuffer({resolveWithObject:true});
  const pixels=[...data]; const mean=pixels.reduce((a,b)=>a+b,0)/pixels.length;
  const sorted=[...pixels].sort((a,b)=>a-b); const p95=sorted[Math.floor((sorted.length-1)*.95)];
  let sum=0,squared=0,n=0;
  for(let y=1;y<info.height-1;y++) for(let x=1;x<info.width-1;x++) {
    const i=y*info.width+x;const lap=4*data[i]-data[i-1]-data[i+1]-data[i-info.width]-data[i+info.width];sum+=lap;squared+=lap*lap;n++;
  }
  const laplacian_variance=n?squared/n-(sum/n)**2:0;
  return {version:'basic-quality-v1',mean_luma:mean,p95_luma:p95,laplacian_variance,
    extremely_dark:mean<2&&p95<5,low_detail_warning:laplacian_variance<8,
    scale_visibility:'not_assessed' as const};
}
