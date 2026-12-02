/* Browser-only color palette extraction. Never uploads photo pixels. */
function colorHex(r,g,b){return '#'+[r,g,b].map(n=>Math.max(0,Math.min(255,Math.round(n))).toString(16).padStart(2,'0')).join('').toUpperCase();}
export async function extractPalette(blob,limit=6){
  if(!(blob instanceof Blob))throw Error('이미지 파일을 확인할 수 없습니다.');
  const url=URL.createObjectURL(blob);
  const image=new Image();
  try{
    await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(Error('이미지를 읽을 수 없습니다.'));image.src=url;});
    const w=image.naturalWidth,h=image.naturalHeight;
    if(!w||!h)throw Error('이미지 크기를 확인할 수 없습니다.');
    const scale=Math.min(1,220/Math.max(w,h)),canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
    const context=canvas.getContext('2d',{willReadFrequently:true});
    if(!context)throw Error('이미지 색상 처리를 지원하지 않습니다.');
    context.clearRect(0,0,canvas.width,canvas.height);
    context.drawImage(image,0,0,canvas.width,canvas.height);
    const pixels=context.getImageData(0,0,canvas.width,canvas.height).data;
    const buckets=new Map();
    for(let i=0;i<pixels.length;i+=4){
      if(pixels[i+3]<128)continue;
      const r=pixels[i],g=pixels[i+1],b=pixels[i+2],key=(r>>5)<<6|(g>>5)<<3|(b>>5);
      let bucket=buckets.get(key);if(!bucket){bucket={r:0,g:0,b:0,count:0};buckets.set(key,bucket);}
      bucket.r+=r;bucket.g+=g;bucket.b+=b;bucket.count++;
    }
    canvas.width=canvas.height=1;
    const candidates=[...buckets.values()].sort((a,b)=>b.count-a.count);
    const colors=[];
    for(const bucket of candidates){
      const r=Math.round(bucket.r/bucket.count),g=Math.round(bucket.g/bucket.count),b=Math.round(bucket.b/bucket.count);
      if(colors.some(c=>(c.r-r)**2+(c.g-g)**2+(c.b-b)**2<55*55))continue;
      colors.push({hex:colorHex(r,g,b),r,g,b,weight:bucket.count});if(colors.length>=limit)break;
    }
    return colors;
  }finally{URL.revokeObjectURL(url);}
}
