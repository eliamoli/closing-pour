const sharp=require('sharp');const fs=require('node:fs/promises');
(async()=>{
  await fs.mkdir('public/icons',{recursive:true});
  for(const size of [192,512])await sharp('public/icon.svg').resize(size,size).png().toFile(`public/icons/icon-${size}.png`);
  await sharp('public/icon.svg').resize(180,180).png().toFile('public/icons/apple-touch-icon.png');
  const mark=await sharp('public/icon.svg').resize(300,300).png().toBuffer();
  await sharp({create:{width:512,height:512,channels:4,background:'#111b24'}}).composite([{input:mark,gravity:'center'}]).png().toFile('public/icons/maskable-512.png');
})().catch(()=>{console.error('Icon generation failed');process.exit(1);});
