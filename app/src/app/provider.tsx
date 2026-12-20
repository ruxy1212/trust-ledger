'use client';

import { type ReactNode } from 'react';
import { ProgressProvider } from '@bprogress/next/app';
import { Toaster } from 'sonner';

interface ProviderProps {
  children: ReactNode;
}

export function Provider({ children }: ProviderProps) {
  return (
    <ProgressProvider
      height="3px"
      color="var(--primary)"
      options={{ showSpinner: false }}
      shallowRouting
    >
      {children}
      <Toaster
        theme="dark"
        position="bottom-right"
        toastOptions={{
          style: {
            background: 'var(--bg-elevated)',
            color: 'var(--alter-primary)',
            border: '1px solid var(--border-bright)',
            borderRadius: 'var(--radius-md)',
            boxShadow: 'var(--shadow-md)',
            fontFamily: 'var(--font-body)',
          },
          classNames: {
            description: 'text-(--alter-secondary)',
            actionButton:
              '!bg-(--primary) !text-white hover:!bg-(--primary-hover) !font-medium',
            cancelButton:
              '!bg-(--bg-overlay) !text-(--alter-primary) !border !border-(--border-bright)',
          },
        }}
      />
    </ProgressProvider>
  );
}
