import { QrScanner } from '@/components/qr-scanner/QrScanner';

export default function Page() {
  return (
    <main className="mx-auto w-full max-w-5xl px-6 py-8">
      <h1 className="text-3xl font-bold leading-tight tracking-tight sm:text-4xl">QR scanner</h1>
      <p className="mt-1 text-muted">Read QR codes and barcodes from a photo, a screenshot or the camera.</p>
      <p className="mt-3 text-sm" data-testid="privacy-note">
        <strong>Nothing is stored on the server.</strong> Codes are read in your browser, and your images and results are never
        uploaded.
      </p>
      <div className="mt-6">
        <QrScanner />
      </div>
      <footer className="mt-8 text-sm text-muted">
        <a className="underline hover:text-accent-ink" href="https://github.com/iBigOne/qr-scanner" target="_blank" rel="noopener">
          Source code on GitHub
        </a>
      </footer>
    </main>
  );
}
