'use client';

import { ToastProvider } from '@/components/ui/toast';
import { QrReader } from './QrReader';

/** The scanner, ready to drop into any page: it brings its own toast messages. */
export function QrScanner() {
  return (
    <ToastProvider>
      <QrReader />
    </ToastProvider>
  );
}
