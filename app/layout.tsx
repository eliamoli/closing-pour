import type { Metadata, Viewport } from 'next';
import './globals.css';
import PwaSupport from './pwa';
export const metadata: Metadata = { title: 'Closing Pour — Bottle measurement pilot', description: 'Weigh. Photo. Confirm. A real bottle-and-scale measurement pilot.', manifest: '/manifest.webmanifest', applicationName:'Closing Pour', appleWebApp:{capable:true,title:'Closing Pour',statusBarStyle:'default'}, icons:{apple:'/icons/apple-touch-icon.png'}, formatDetection:{telephone:false} };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#111b24' };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}<PwaSupport/></body></html>;
}
