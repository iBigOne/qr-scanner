import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'QR scanner',
  description: 'Read QR codes and barcodes from a photo, a screenshot or the camera, entirely in the browser.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">
        {/* Brave on iPhone reopened the page scrolled down, hiding the top: always start at the top. */}
        <script
          dangerouslySetInnerHTML={{
            __html: "history.scrollRestoration='manual';addEventListener('pageshow',function(){scrollTo(0,0)});",
          }}
        />
        {children}
      </body>
    </html>
  );
}
