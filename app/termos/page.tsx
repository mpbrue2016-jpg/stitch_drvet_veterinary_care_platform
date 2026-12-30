import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Termos de Uso',
  description:
    'Termos de Uso, escopo da telemedicina veterinária (Resolução CFMV nº 1.465/2022) e regras da plataforma DrVet.',
};

export default function TermosPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-6 py-4">
      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-10">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#087a68]">
          Termos de Uso · Resolução CFMV nº 1.465/2022
        </p>
        <h1 className="mt-2 text-3xl font-extrabold text-[#153b50]">
          Termos de Uso da Plataforma DrVet
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Versão v2.5 · Condições de uso para tutores, médicos-veterinários e parceiros.
        </p>

        <div className="mt-8 space-y-6 text-sm leading-7 text-slate-700">
          <section>
            <h2 className="text-lg font-bold text-[#153b50]">1. Objeto e escopo clínico</h2>
            <p className="mt-2">
              A DrVet é uma plataforma tecnológica que conecta tutores de animais a
              médicos-veterinários credenciados para agendamento, teleconsulta, prontuário clínico
              SOAP, carteira digital de vacinação, pedidos de exames e emissão de receitas digitais.
              Em situações de emergência com risco iminente de vida, procure imediatamente um
              hospital veterinário presencial.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-[#153b50]">
              2. Credenciamento e conferência de CRMV
            </h2>
            <p className="mt-2">
              Médicos-veterinários somente recebem acesso às ferramentas clínicas e aparecem no
              catálogo público após análise e aprovação administrativa do registro profissional
              (CRMV e UF) informado no credenciamento. A responsabilidade técnica e ética pelos
              atos clínicos e prescrições é exclusiva do profissional habilitado.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-[#153b50]">
              3. Receitas digitais e assinatura eletrônica
            </h2>
            <p className="mt-2">
              As prescrições emitidas pela plataforma geram código verificador único, QR Code
              consultável em{' '}
              <Link className="font-semibold text-[#087a68] underline" href="/receitas/verificar">
                /receitas/verificar
              </Link>{' '}
              e manifesto de integridade SHA-256. A assinatura digital qualificada padrão
              ICP-Brasil em nuvem depende de integração ativa com Autoridade Certificadora
              homologada; medicamentos sujeitos a controle especial exigem cumprimento integral da
              normativa vigente do MAPA/CFMV.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-[#153b50]">
              4. Pagamentos, cupons e cancelamentos
            </h2>
            <p className="mt-2">
              Os valores de consulta são definidos pelo profissional/clínica, aplicando-se
              automaticamente descontos ativos do Clube DrVet ou cupons válidos de parceiros.
              Pagamentos via gateway (quando habilitado) são confirmados automaticamente mediante
              notificação autenticada do provedor financeiro.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-[#153b50]">5. Privacidade e LGPD</h2>
            <p className="mt-2">
              O tratamento de dados pessoais e sensíveis (incluindo biometria facial opcional)
              segue rigorosamente a{' '}
              <Link className="font-semibold text-[#087a68] underline" href="/privacidade">
                Política de Privacidade (LGPD)
              </Link>
              .
            </p>
          </section>
        </div>

        <div className="mt-8 flex flex-wrap items-center gap-3 border-t border-slate-200 pt-6 text-sm">
          <Link
            className="inline-flex min-h-10 items-center rounded-xl bg-[#087a68] px-4 font-semibold text-white hover:bg-[#066355]"
            href="/"
          >
            Voltar ao início
          </Link>
          <Link
            className="inline-flex min-h-10 items-center rounded-xl border border-slate-300 bg-white px-4 font-semibold text-[#153b50] hover:bg-slate-50"
            href="/privacidade"
          >
            Ler Política de Privacidade
          </Link>
        </div>
      </div>
    </div>
  );
}
