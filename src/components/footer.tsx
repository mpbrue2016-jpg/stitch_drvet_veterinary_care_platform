import Link from 'next/link';

export function Footer() {
  return (
    <footer className="hidden border-t border-slate-200 bg-white px-8 py-4 text-xs text-brand-muted lg:flex lg:items-center lg:justify-between print:hidden">
      <span>DrVet · Telemedicina Veterinária</span>
      <nav aria-label="Links institucionais" className="flex items-center gap-4">
        <Link className="hover:text-brand-ink hover:underline" href="/privacidade">
          Política de Privacidade (LGPD)
        </Link>
        <Link className="hover:text-brand-ink hover:underline" href="/termos">
          Termos de Uso
        </Link>
        <Link className="hover:text-brand-ink hover:underline" href="/receitas/verificar">
          Validar Receita
        </Link>
      </nav>
    </footer>
  );
}
