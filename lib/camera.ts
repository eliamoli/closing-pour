// The encoded frame is the retained source photo. Bound it before uploading to Vercel.
export async function captureCameraPhoto(video:HTMLVideoElement):Promise<Blob>{
  if(!video.videoWidth||!video.videoHeight)throw new Error('Wait for the camera to become ready.');
  const ratio=Math.min(1,2560/Math.max(video.videoWidth,video.videoHeight));
  const canvas=document.createElement('canvas');canvas.width=Math.round(video.videoWidth*ratio);canvas.height=Math.round(video.videoHeight*ratio);
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Camera capture is unavailable.');ctx.drawImage(video,0,0,canvas.width,canvas.height);
  const photo=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('Camera capture failed.')),'image/jpeg',.9));
  if(photo.size>4*1024*1024)throw new Error('Photo exceeds the 4 MB upload limit. Reduce camera resolution and retake.');
  return photo;
}

export type TorchTrack={
 readyState?:string;
 getCapabilities?:()=>MediaTrackCapabilities&{torch?:boolean};
 getSettings?:()=>MediaTrackSettings&{torch?:boolean};
 applyConstraints?:(constraints:MediaTrackConstraints)=>Promise<void>;
};
export type TorchResult={supported:boolean;enabled:boolean;message:string};
export function cameraHasTorch(track:TorchTrack|null|undefined):boolean{
 if(!track||track.readyState==='ended'||!track.applyConstraints)return false;
 try{return track.getCapabilities?.().torch===true;}catch{return false;}
}
/** Torch is an optional enhancement: a rejected constraint must never stop capture. */
export async function setCameraTorch(track:TorchTrack|null|undefined,enabled:boolean):Promise<TorchResult>{
 if(!cameraHasTorch(track))return {supported:false,enabled:false,message:'Torch is not supported by this camera or browser. You can still take photos.'};
 try{
  await track!.applyConstraints!({advanced:[{torch:enabled} as MediaTrackConstraintSet]});
  if(track!.readyState==='ended')return {supported:false,enabled:false,message:'Camera is closed.'};
  let actual=enabled;try{actual=track!.getSettings?.().torch??enabled;}catch{}
  return {supported:true,enabled:actual,message:actual?'Torch on':'Torch off'};
 }catch{
  let actual=false;try{actual=track?.getSettings?.().torch??false;}catch{}
  return {supported:true,enabled:actual,message:'Torch could not be changed. Camera capture is still available.'};
 }
}
