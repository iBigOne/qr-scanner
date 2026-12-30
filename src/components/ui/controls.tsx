'use client';

import { useId, useState } from 'react';
import { copyText, COPY_FAILURE_MESSAGE } from '@/lib/clipboard';
import { useToast } from './toast';

/**
 * The building blocks the scanner uses, so fields, buttons, messages and
 * copy behaviour look and work the same throughout.
 */

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

export function Section({
  title,
  description,
  actions,
  children,
  className = '',
  id,
}: {
  title?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  id?: string;
}) {
  const headingId = useId();
  return (
    <section
      id={id}
      aria-labelledby={title ? headingId : undefined}
      className={`card p-4 sm:p-5 ${className}`}
    >
      {(title || actions) && (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            {title && (
              <h2 id={headingId} className="text-lg leading-tight">
                {title}
              </h2>
            )}
            {description && <p className="mt-1 text-sm text-muted">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Fields
// ---------------------------------------------------------------------------

export function Checkbox({
  label,
  checked,
  onChange,
  hint,
  id,
  disabled,
  testId,
}: {
  label: React.ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint?: React.ReactNode;
  id?: string;
  disabled?: boolean;
  testId?: string;
}) {
  const autoId = useId();
  const boxId = id ?? autoId;
  return (
    <div className="flex items-start gap-2">
      <input
        id={boxId}
        type="checkbox"
        className="mt-1 size-4 shrink-0 accent-[var(--accent)]"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        aria-describedby={hint ? `${boxId}-hint` : undefined}
        data-testid={testId}
      />
      <div>
        <label htmlFor={boxId} className="cursor-pointer text-sm font-semibold">
          {label}
        </label>
        {hint && (
          <p id={`${boxId}-hint`} className="text-[0.8125rem] text-muted">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}

/** An on/off switch (a checkbox with role="switch"). */
export function Switch({
  label,
  checked,
  onChange,
  testId,
}: {
  label: React.ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  testId?: string;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className="inline-flex cursor-pointer select-none items-center gap-2 text-sm font-semibold">
      <span className="relative inline-flex h-6 w-10 shrink-0 items-center">
        <input
          id={id}
          type="checkbox"
          role="switch"
          className="peer sr-only"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          data-testid={testId}
        />
        <span className="absolute inset-0 rounded-full border border-line-strong bg-surface-3 transition-colors peer-checked:border-accent peer-checked:bg-accent peer-focus-visible:outline peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--focus)]" />
        <span className="absolute left-1 size-4 rounded-full bg-ink transition-transform peer-checked:translate-x-4 peer-checked:bg-accent-on" />
      </span>
      {label}
    </label>
  );
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

export type CalloutTone = 'info' | 'warn' | 'danger' | 'ok' | 'neutral';

export function Callout({
  tone = 'info',
  title,
  children,
  className = '',
  role,
  testId,
}: {
  tone?: CalloutTone;
  title?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  role?: 'alert' | 'status';
  testId?: string;
}) {
  return (
    <div className={`callout callout-${tone} ${className}`} role={role} data-testid={testId}>
      {title && <p className="font-bold">{title}</p>}
      {children && <div className={title ? 'mt-0.5' : ''}>{children}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/** Copies exactly `text` and confirms with a short message. */
export function CopyButton({
  text,
  label = 'Copy',
  copiedMessage = 'Copied',
  disabled,
  testId,
  ariaLabel,
}: {
  text: string | (() => string);
  label?: string;
  copiedMessage?: string;
  disabled?: boolean;
  testId?: string;
  ariaLabel?: string;
}) {
  const toast = useToast();
  const [state, setState] = useState<'idle' | 'copied'>('idle');
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      disabled={disabled}
      data-testid={testId}
      aria-label={ariaLabel}
      onClick={async () => {
        const value = typeof text === 'function' ? text() : text;
        const outcome = await copyText(value);
        if (outcome === 'copied') {
          setState('copied');
          toast(copiedMessage, 'ok');
          setTimeout(() => setState('idle'), 1500);
        } else {
          toast(`${COPY_FAILURE_MESSAGE[outcome]} Select the text and copy it manually.`, 'warn');
        }
      }}
    >
      <CopyIcon />
      {state === 'copied' ? 'Copied' : label}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Icons (inline, decorative)
// ---------------------------------------------------------------------------

function Icon({ children }: { children: React.ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

export function CopyIcon() {
  return (
    <Icon>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V5a2 2 0 0 1 2-2h8" />
    </Icon>
  );
}

export function ResetIcon() {
  return (
    <Icon>
      <path d="M3 12a9 9 0 1 0 3-6.7" />
      <path d="M3 4v5h5" />
    </Icon>
  );
}

export function DownloadIcon() {
  return (
    <Icon>
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 21h14" />
    </Icon>
  );
}
