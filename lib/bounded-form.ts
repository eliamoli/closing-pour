import { ApiError } from './server';
import { MAX_IMAGE_BYTES } from './uploads';
export async function photoForm(request:Request) {
  const limit=MAX_IMAGE_BYTES+16384;
  if(Number(request.headers.get('content-length'))>limit) throw new ApiError(413,'Photo must be smaller than 4 MB.');
  if(!request.body) throw new ApiError(400,'A photo is required.');
  const reader=request.body.getReader();const chunks:Uint8Array[]=[];let total=0;
  while(true){const {value,done}=await reader.read();if(done)break;total+=value.length;if(total>limit){await reader.cancel();throw new ApiError(413,'Photo must be smaller than 4 MB.');}chunks.push(value);}
  try{return await new Response(Buffer.concat(chunks),{headers:{'content-type':request.headers.get('content-type')??''}}).formData();}
  catch{throw new ApiError(400,'Invalid photo upload.');}
}
