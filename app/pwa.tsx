'use client';
import {useEffect,useState} from 'react';
type InstallEvent=Event&{prompt:()=>Promise<void>;userChoice:Promise<{outcome:'accepted'|'dismissed'}>};
export default function PwaSupport(){
  const [prompt,setPrompt]=useState<InstallEvent|null>(null),[installed,setInstalled]=useState(false),[help,setHelp]=useState(false),[ios,setIos]=useState(false);
  useEffect(()=>{
    setInstalled(window.matchMedia('(display-mode: standalone)').matches||!!(navigator as Navigator&{standalone?:boolean}).standalone);
    setIos(/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1));
    const before=(event:Event)=>{event.preventDefault();setPrompt(event as InstallEvent);};
    const done=()=>{setInstalled(true);setPrompt(null);};
    window.addEventListener('beforeinstallprompt',before);window.addEventListener('appinstalled',done);
    if('serviceWorker' in navigator&&window.isSecureContext)navigator.serviceWorker.register('/sw.js',{scope:'/'}).catch(()=>console.warn('Offline screen registration unavailable; online app remains available.'));
    return()=>{window.removeEventListener('beforeinstallprompt',before);window.removeEventListener('appinstalled',done);};
  },[]);
  if(installed)return null;
  return <div className="pwa-install"><button className="text-button" aria-expanded={help} onClick={async()=>{
    if(prompt){await prompt.prompt();await prompt.userChoice;setPrompt(null);}else setHelp(v=>!v);
  }}>Install app</button>{help&&<p role="status">{ios?'Open in Safari, tap Share, then Add to Home Screen. Enable Open as Web App if shown.':'Open this site in Chrome or Edge and choose Install app / Add to Home screen from the browser menu. Installation needs HTTPS.'} An internet connection is required to recognize and save measurements.</p>}</div>;
}
