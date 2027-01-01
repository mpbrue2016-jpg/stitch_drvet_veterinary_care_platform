'use client';

import { useEffect, useRef } from 'react';

export const FORM_RESET_EVENT = 'drvet:form-reset';

function isBackForwardNavigation(): boolean {
  if (typeof window === 'undefined' || typeof performance === 'undefined') {
    return false;
  }
  const entries = performance.getEntriesByType?.('navigation');
  const navEntry = entries?.[0] as PerformanceNavigationTiming | undefined;
  return navEntry?.type === 'back_forward';
}

/**
 * Garante que um formulário seja reiniciado em branco quando o usuário:
 * - sai da página (`pagehide`)
 * - retorna via botão Voltar/Avançar do navegador (`pageshow` / `popstate` / bfcache)
 * - recebe o evento global de limpeza de formulários (`drvet:form-reset`).
 */
export function useResetOnNavigation(onReset: () => void) {
  const resetRef = useRef(onReset);
  resetRef.current = onReset;

  useEffect(() => {
    if (typeof window === 'undefined') return;

    if (isBackForwardNavigation()) {
      resetRef.current();
    }

    const handlePageHide = () => {
      resetRef.current();
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted || isBackForwardNavigation()) {
        resetRef.current();
      }
    };

    const handlePopState = () => {
      resetRef.current();
    };

    const handleGlobalReset = () => {
      resetRef.current();
    };

    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('popstate', handlePopState);
    window.addEventListener(FORM_RESET_EVENT, handleGlobalReset);

    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener(FORM_RESET_EVENT, handleGlobalReset);
    };
  }, []);
}
