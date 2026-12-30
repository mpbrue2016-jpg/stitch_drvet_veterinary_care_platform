import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Política de Privacidade (LGPD)',
  description:
    'Política de Privacidade, proteção de dados pessoais, prontuários clínicos e biometria facial da plataforma DrVet conforme a LGPD.',
};

export default function PrivacidadePage() {
  return (
    <div className="mx-auto max-w-4xl space-y-6 py-4">
      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-10">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#087a68]">
          Conformidade LGPD · Lei nº 13.709/2018
        </p>
        <h1 className="mt-2 text-3xl font-extrabold text-[#153b50]">
          Política de Privacidade e Proteção de Dados
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Versão v3.2 · Atualizada para produção DrVet Telemedicina Veterinária.
        </p>

        <div className="mt-8 space-y-6 text-sm leading-7 text-slate-700">
          <section>
            <h2 className="text-lg font-bold text-[#153b50]">1. Dados coletados e finalidade</h2>
            <p className="mt-2">
              A DrVet coleta exclusivamente os dados necessários para autenticação de contas
              (nome, e-mail e telefone opcional), cadastro de pacientes animais, agendamentos,
              prontuários clínicos SOAP, carteira de vacinação, pedidos/laudos de exames,
              emissão de receitas digitais, faturamento e credenciamento de médicos-veterinários
              (CRMV) e estabelecimentos parceiros (CNPJ).
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-[#153b50]">
              2. Isolamento de acesso e segurança técnica
            </h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-5">
              <li>
                <strong>Row-Level Security (RLS) no PostgreSQL:</strong> tutores visualizam apenas
                seus próprios pets, agendamentos, vacinas, exames, receitas emitidas e prontuários
                finalizados; médicos-veterinários acessam somente pacientes vinculados aos seus
                atendimentos.
              </li>
              <li>
                <strong>Storage privado:</strong> fotos de pets, laudos de exames e anexos clínicos
                ficam em buckets privados acessados via URLs assinadas de curta duração e validação
                de assinatura binária (magic bytes) no envio.
              </li>
              <li>
                <strong>Auditoria e minimização em logs:</strong> eventos críticos são registrados
                com redação automática de senhas, tokens, chaves PIX, CPF/CNPJ e conteúdo clínico.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-bold text-[#153b50]">
              3. Dados biométricos faciais (dado pessoal sensível — Art. 5º, II e Art. 11 da LGPD)
            </h2>
            <p className="mt-2">
              O cadastro de biometria facial na DrVet é <strong>estritamente opcional</strong> e
              exige consentimento específico e destacado antes da captura pela câmera:
            </p>
            <ul className="mt-2 list-disc space-y-1.5 pl-5">
              <li>
                A plataforma não armazena fotos nem vídeos da câmera durante o cadastro ou
                validação facial — apenas um descritor matemático vetorial e seu hash SHA-256.
              </li>
              <li>
                O descritor biométrico é protegido por RLS restrito exclusivamente ao próprio
                titular (administradores não têm leitura sobre o vetor biométrico de terceiros).
              </li>
              <li>
                Em cumprimento ao Art. 18, VI da LGPD, ao revogar a biometria em{' '}
                <Link className="font-semibold text-[#087a68] underline" href="/perfil">
                  Meu Perfil
                </Link>
                , o registro e o vetor biométrico são <strong>eliminados fisicamente</strong> do
                banco de dados, preservando apenas o log mínimo de auditoria da revogação.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-bold text-[#153b50]">
              4. Teleconsulta e gravação
            </h2>
            <p className="mt-2">
              A sala de teleconsulta registra consentimento bilateral explícito (tutor e
              médico-veterinário). A gravação de vídeo permanece desabilitada por política padrão
              enquanto não houver consentimento bilateral ativo e repositório privado criptografado
              dedicado.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-[#153b50]">
              5. Direitos do titular e contato do Encarregado (DPO)
            </h2>
            <p className="mt-2">
              Você pode solicitar confirmação de tratamento, acesso, correção, portabilidade,
              revogação de consentimento ou eliminação de dados pessoais (respeitados os prazos
              legais de guarda de prontuário veterinário definidos pelo CFMV) pelo canal{' '}
              <a
                className="font-semibold text-[#087a68] underline"
                href="mailto:contato@drvets.com.br"
              >
                contato@drvets.com.br
              </a>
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
            href="/termos"
          >
            Ler Termos de Uso
          </Link>
        </div>
      </div>
    </div>
  );
}
