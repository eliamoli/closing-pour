import type { MetadataRoute } from 'next';
export default function manifest(): MetadataRoute.Manifest {
  return { id: '/', name: 'Closing Pour', short_name: 'Closing Pour', description: 'Bottle and scale measurement pilot', start_url: '/', scope: '/', display: 'standalone', background_color: '#111b24', theme_color: '#111b24', icons: [
    {src:'/icons/icon-192.png',sizes:'192x192',type:'image/png',purpose:'any'},
    {src:'/icons/icon-512.png',sizes:'512x512',type:'image/png',purpose:'any'},
    {src:'/icons/maskable-512.png',sizes:'512x512',type:'image/png',purpose:'maskable'}
  ] };
}
