import test from 'node:test';
import assert from 'node:assert/strict';
import {cameraHasTorch,setCameraTorch,type TorchTrack} from '../lib/camera';

test('Torch defaults off, toggles in both directions and reads actual settings',async()=>{
 let enabled=false;const requests:boolean[]=[];
 const track:TorchTrack={readyState:'live',getCapabilities:()=>({torch:true}),getSettings:()=>({torch:enabled}),applyConstraints:async c=>{enabled=(c.advanced?.[0] as {torch:boolean}).torch;requests.push(enabled);}};
 assert.equal(cameraHasTorch(track),true);
 assert.equal((await setCameraTorch(track,false)).enabled,false);
 assert.equal((await setCameraTorch(track,true)).enabled,true);
 assert.equal((await setCameraTorch(track,false)).enabled,false);
 assert.deepEqual(requests,[false,true,false]);
});
test('Unsupported, stopped and rejected torch control leave camera capture usable',async()=>{
 let attempted=false;
 for(const track of [null,{readyState:'ended',getCapabilities:()=>({torch:true})},{readyState:'live',getCapabilities:()=>({}),applyConstraints:async()=>{attempted=true;}},{getCapabilities:()=>{throw Error('Unsupported');},applyConstraints:async()=>{attempted=true;}}] as (TorchTrack|null)[]){
  const result=await setCameraTorch(track,true);assert.equal(result.supported,false);assert.equal(result.enabled,false);
 }
 assert.equal(attempted,false);
 const failed=await setCameraTorch({readyState:'live',getCapabilities:()=>({torch:true}),getSettings:()=>({torch:false}),applyConstraints:async()=>{throw Error('Device rejected constraint');}},true);
 assert.equal(failed.enabled,false);assert.match(failed.message,/capture is still available/);
});
test('Closing the camera while a torch request is pending never reports it on',async()=>{
 const track:TorchTrack={readyState:'live',getCapabilities:()=>({torch:true}),applyConstraints:async()=>{track.readyState='ended';}};
 assert.deepEqual(await setCameraTorch(track,true),{supported:false,enabled:false,message:'Camera is closed.'});
});
