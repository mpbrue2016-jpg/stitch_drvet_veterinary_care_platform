'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { FORM_RESET_EVENT } from '@/hooks/use-reset-on-navigation';

function resetAllNativeForms() {
  if (typeof document === 'undefined') return;
  const forms = document.querySelectorAll<HTMLFormElement>(
    'form:not([data-preserve-form="true"])',
  );
  forms.forEach((form) => {
    try {
      form.reset();
    } catch {
      // ignore
    }
  });
  window.dispatchEvent(new CustomEvent(FORM_RESET_EVENT));
}

export function FormNavigationResetGuard() {
  const pathname = usePathname();
  const previousPathname = useRef<string | null>(null);

  useEffect(() => {
    if (previousPathname.current !== null && previousPathname.current !== pathname) {
      resetAllNativeForms();
    }
    previousPathname.current = pathname;
  }, [pathname]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handlePageHide = () => {
      resetAllNativeForms();
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      const navEntry = performance.getEntriesByType?.('navigation')?.[0] as
        | PerformanceNavigationTiming
        | undefined;
      if (event.persisted || navEntry?.type === 'back_forward') {
        resetAllNativeForms();
      }
    };

    const handlePopState = () => {
      resetAllNativeForms();
    };

    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('popstate', handlePopState);

    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  return null;
}
