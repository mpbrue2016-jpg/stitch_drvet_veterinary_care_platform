'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { QrCodeBox } from '@/components/qr-code-box';
import {
  AdminQuickAccountActions,
  type AdminUserLifecycleHandlers,
} from '@/components/admin-user-management';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Select,
} from '@/components/ui';
import { buildPartnerQrAbsoluteUrl, buildPartnerQrPath } from '@/lib/partner-qr';
import { maskDocumentForDisplay } from '@/lib/documents';
import { useResetOnNavigation } from '@/hooks/use-reset-on-navigation';
import type {
  AdminOverviewPayload,
  AdminOverviewPet,
} from '@/services/admin.service';

const brl = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

function formatDateTime(value: string | null | undefined) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(parsed);
}

function formatDateOnly(value: string | null | undefined) {
  if (!value) return 'Não informada';
  const parsed = new Date(value.includes('T') ? value : `${value}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium' }).format(parsed);
}

const sexLabel: Record<AdminOverviewPet['sex'], string> = {
  female: 'Fêmea',
  male: 'Macho',
  unknown: 'Não informado',
};

const appointmentStatusLabel: Record<string, string> = {
  pending: 'Pendente',
  confirmed: 'Confirmado',
  completed: 'Concluído',
  cancelled: 'Cancelado',
};

const quickModules = [
  { href: '/pets', label: 'Meus Pets / Pacientes', detail: 'Cadastro e gestão de animais' },
  { href: '/agendamento', label: 'Agendamentos', detail: 'Consultas e teleconsultas' },
  { href: '/agenda', label: 'Agenda Semanal', detail: 'Slots e disponibilidade clínica' },
  { href: '/teleconsulta', label: 'Sala de Teleconsulta', detail: 'Vídeo, chat e consentimento' },
  { href: '/prontuarios', label: 'Prontuários SOAP', detail: 'Evoluções e sinais vitais' },
  { href: '/carteira/vacinas', label: 'Carteira de Vacinas', detail: 'Imunizações e reforços' },
  { href: '/exames', label: 'Exames & Laudos', detail: 'Pedidos laboratoriais e imagem' },
  { href: '/receitas', label: 'Receitas Digitais', detail: 'Prescrições com QR Code' },
  { href: '/comissoes', label: 'Comissões & Repasses', detail: 'Extrato financeiro e NFSe' },
  { href: '/parceiros', label: 'Portal de Parceiros', detail: 'Pet shops, farmácias e cupons' },
  { href: '/anuncios', label: 'DrVet Ads', detail: 'Campanhas patrocinadas' },
  { href: '/admin/integracoes', label: 'Integrações & Schema', detail: 'Status Supabase e webhooks' },
];

export function AdminOverviewTab({
  overview,
}: {
  overview: AdminOverviewPayload;
}) {
  return (
    <div className="grid gap-5">
      <Card
        title="Controle total da plataforma DrVet"
        description="Acesse diretamente qualquer área operacional do ecossistema com permissão de Administrador Master."
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {quickModules.map((mod) => (
            <Link
              className="group rounded-xl border border-slate-200 bg-[#f6faff] p-4 transition hover:border-[#087a68] hover:bg-white"
              href={mod.href}
              key={mod.href}
            >
              <p className="text-sm font-bold text-[#153b50] group-hover:text-[#087a68]">
                {mod.label} →
              </p>
              <p className="mt-1 text-xs text-slate-600">{mod.detail}</p>
            </Link>
          ))}
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card
          title={`Teleconsultas recentes (${overview.teleconsultations.length})`}
          description="Salas remotas criadas entre tutores e médicos-veterinários."
        >
          {overview.teleconsultations.length === 0 ? (
            <EmptyState
              title="Nenhuma teleconsulta registrada"
              description="As sessões abertas aparecerão aqui."
            />
          ) : (
            <ul className="grid gap-2.5">
              {overview.teleconsultations.slice(0, 8).map((tc) => (
                <li
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#f6faff] p-3 text-xs"
                  key={tc.id}
                >
                  <div>
                    <p className="font-bold text-[#153b50]">
                      Sala {tc.room_code} · {tc.veterinarian_name}
                    </p>
                    <p className="mt-0.5 text-slate-600">
                      Tutor: {tc.tutor_name} · Criada em {formatDateTime(tc.created_at)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge
                      variant={
                        tc.status === 'in_progress'
                          ? 'success'
                          : tc.status === 'waiting'
                            ? 'warning'
                            : 'neutral'
                      }
                    >
                      {tc.status}
                    </Badge>
                    <Link
                      className="font-bold text-[#087a68] hover:underline"
                      href={`/teleconsulta?appointmentId=${tc.appointment_id}`}
                    >
                      Abrir
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card
          title={`Pagamentos recentes (${overview.paymentOrders.length})`}
          description="Pedidos PIX, cartão e assinaturas do Clube DrVet."
        >
          {overview.paymentOrders.length === 0 ? (
            <EmptyState
              title="Nenhum pagamento registrado"
              description="Os pedidos financeiros aparecerão aqui."
            />
          ) : (
            <ul className="grid gap-2.5">
              {overview.paymentOrders.slice(0, 8).map((order) => (
                <li
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#f6faff] p-3 text-xs"
                  key={order.id}
                >
                  <div>
                    <p className="font-bold text-[#153b50]">{order.description}</p>
                    <p className="mt-0.5 text-slate-600">
                      {order.user_name} · {order.method.toUpperCase()} ·{' '}
                      {formatDateTime(order.paid_at ?? order.created_at)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-[#153b50]">
                      {brl.format(order.net_amount_cents / 100)}
                    </span>
                    <Badge
                      variant={
                        order.status === 'paid'
                          ? 'success'
                          : order.status === 'pending'
                            ? 'warning'
                            : 'danger'
                      }
                    >
                      {order.status}
                    </Badge>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

export function AdminPetsTutorsTab({
  overview,
  currentAdminId,
  busy,
  onSetAccountStatus,
  onUpdateProfile,
  onDeleteUser,
}: {
  overview: AdminOverviewPayload;
} & AdminUserLifecycleHandlers) {
  const [search, setSearch] = useState('');
  const [expandedPetId, setExpandedPetId] = useState<string>(
    overview.pets[0]?.id ?? '',
  );

  const normalizedQuery = search.trim().toLowerCase();

  const filteredPets = useMemo(() => {
    if (!normalizedQuery) return overview.pets;
    return overview.pets.filter((pet) =>
      [
        pet.name,
        pet.species,
        pet.breed ?? '',
        pet.owner_name,
        pet.owner_email ?? '',
        pet.owner_referral_partner_name ?? '',
        pet.owner_referral_coupon_code ?? '',
        pet.notes ?? '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(normalizedQuery),
    );
  }, [normalizedQuery, overview.pets]);

  const filteredTutors = useMemo(() => {
    if (!normalizedQuery) return overview.tutors;
    return overview.tutors.filter((tutor) =>
      [
        tutor.display_name,
        tutor.email ?? '',
        tutor.phone ?? '',
        tutor.document_number ?? '',
        tutor.referral_partner_name ?? '',
        tutor.referral_coupon_code ?? '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(normalizedQuery),
    );
  }, [normalizedQuery, overview.tutors]);

  return (
    <div className="grid gap-5">
      <Card
        title="Buscar tutores e animais"
        description="Filtre por nome do animal, espécie, raça, nome ou e-mail do tutor para abrir o dossiê clínico completo."
      >
        <Input
          id="admin-pets-search"
          label="Busca global de animais e tutores"
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Ex.: Pipoca, Bulldog, Mariana, cachorro..."
          value={search}
        />
      </Card>

      <Card
        title={`Dossiê completo dos animais (${filteredPets.length})`}
        description="Todos os animais cadastrados na plataforma com consultas, prontuários SOAP, vacinas, exames, receitas e planos Clube DrVet."
      >
        {filteredPets.length === 0 ? (
          <EmptyState
            title="Nenhum animal encontrado"
            description="Ajuste a busca ou aguarde novos cadastros de tutores."
          />
        ) : (
          <ul className="grid gap-4">
            {filteredPets.map((pet) => {
              const isExpanded = expandedPetId === pet.id;
              return (
                <li
                  className="rounded-2xl border border-slate-200 bg-[#f6faff] p-4"
                  key={pet.id}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-extrabold text-[#153b50]">
                          {pet.name}
                        </h3>
                        <Badge variant="info">{pet.species}</Badge>
                        {pet.breed && <Badge variant="neutral">{pet.breed}</Badge>}
                        <Badge variant="neutral">{sexLabel[pet.sex]}</Badge>
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        <strong>Tutor:</strong> {pet.owner_name}
                        {pet.owner_email ? ` (${pet.owner_email})` : ''}
                        {pet.owner_phone ? ` · ${pet.owner_phone}` : ''} ·{' '}
                        <strong>Nascimento:</strong> {formatDateOnly(pet.birth_date)}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {pet.owner_referral_partner_name ? (
                          <Badge variant="success">
                            Veio de: {pet.owner_referral_partner_name}
                            {pet.owner_referral_coupon_code
                              ? ` (${pet.owner_referral_coupon_code})`
                              : ''}
                          </Badge>
                        ) : (
                          <Badge variant="neutral">Origem: Cadastro direto</Badge>
                        )}
                      </div>
                      {pet.notes && (
                        <p className="mt-1 text-xs text-slate-600">
                          <strong>Observações:</strong> {pet.notes}
                        </p>
                      )}
                      <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-semibold">
                        <span className="rounded-full bg-white px-2.5 py-0.5 text-[#153b50]">
                          {pet.appointments.length} consulta(s)
                        </span>
                        <span className="rounded-full bg-white px-2.5 py-0.5 text-[#153b50]">
                          {pet.clinical_records.length} prontuário(s)
                        </span>
                        <span className="rounded-full bg-white px-2.5 py-0.5 text-[#153b50]">
                          {pet.vaccinations.length} vacina(s)
                        </span>
                        <span className="rounded-full bg-white px-2.5 py-0.5 text-[#153b50]">
                          {pet.exams.length} exame(s)
                        </span>
                        <span className="rounded-full bg-white px-2.5 py-0.5 text-[#153b50]">
                          {pet.prescriptions.length} receita(s)
                        </span>
                        <span className="rounded-full bg-white px-2.5 py-0.5 text-[#153b50]">
                          {pet.subscriptions.length} plano(s)
                        </span>
                      </div>
                    </div>
                    <Button
                      className="min-h-9 px-3 text-xs"
                      onClick={() =>
                        setExpandedPetId(isExpanded ? '' : pet.id)
                      }
                      type="button"
                      variant={isExpanded ? 'outline' : 'secondary'}
                    >
                      {isExpanded ? 'Recolher dossiê' : 'Ver tudo do animal'}
                    </Button>
                  </div>

                  {isExpanded && (
                    <div className="mt-4 grid gap-4 border-t border-slate-200 pt-4 lg:grid-cols-2">
                      {/* Consultas */}
                      <div className="rounded-xl bg-white p-3.5">
                        <h4 className="text-xs font-bold uppercase tracking-wide text-[#087a68]">
                          Consultas &amp; Agendamentos ({pet.appointments.length})
                        </h4>
                        {pet.appointments.length === 0 ? (
                          <p className="mt-2 text-xs text-slate-500">
                            Nenhuma consulta registrada.
                          </p>
                        ) : (
                          <ul className="mt-2 grid gap-2 text-xs">
                            {pet.appointments.map((apt) => (
                              <li
                                className="rounded-lg bg-[#f6faff] p-2.5"
                                key={apt.id}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-1">
                                  <span className="font-bold text-[#153b50]">
                                    {formatDateTime(apt.starts_at)} ·{' '}
                                    {apt.kind === 'teleconsultation'
                                      ? 'Teleconsulta'
                                      : 'Presencial'}
                                  </span>
                                  <Badge
                                    variant={
                                      apt.status === 'completed'
                                        ? 'success'
                                        : apt.status === 'confirmed'
                                          ? 'info'
                                          : apt.status === 'cancelled'
                                            ? 'danger'
                                            : 'warning'
                                    }
                                  >
                                    {appointmentStatusLabel[apt.status] ?? apt.status}
                                  </Badge>
                                </div>
                                <p className="mt-1 text-slate-600">
                                  Vet: {apt.veterinarian_name}
                                  {apt.reason ? ` · ${apt.reason}` : ''}
                                </p>
                                <Link
                                  className="mt-1 inline-block font-bold text-[#087a68] hover:underline"
                                  href={`/prontuarios/${apt.id}`}
                                >
                                  Abrir prontuário deste atendimento →
                                </Link>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      {/* Prontuários SOAP */}
                      <div className="rounded-xl bg-white p-3.5">
                        <h4 className="text-xs font-bold uppercase tracking-wide text-[#087a68]">
                          Prontuários Clínicos SOAP ({pet.clinical_records.length})
                        </h4>
                        {pet.clinical_records.length === 0 ? (
                          <p className="mt-2 text-xs text-slate-500">
                            Nenhum prontuário registrado.
                          </p>
                        ) : (
                          <ul className="mt-2 grid gap-2 text-xs">
                            {pet.clinical_records.map((rec) => (
                              <li
                                className="rounded-lg bg-[#f6faff] p-2.5"
                                key={rec.id}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-1">
                                  <span className="font-bold text-[#153b50]">
                                    {rec.veterinarian_name} ·{' '}
                                    {formatDateTime(rec.updated_at)}
                                  </span>
                                  <Badge
                                    variant={
                                      rec.status === 'finalized'
                                        ? 'success'
                                        : 'warning'
                                    }
                                  >
                                    {rec.status === 'finalized'
                                      ? 'Finalizado'
                                      : 'Rascunho'}
                                  </Badge>
                                </div>
                                <p className="mt-1 text-slate-700">
                                  <strong>Avaliação:</strong>{' '}
                                  {rec.assessment || 'Não informada'}
                                </p>
                                <p className="mt-0.5 text-slate-600">
                                  <strong>Plano:</strong> {rec.plan || 'Não informado'}
                                </p>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      {/* Vacinas */}
                      <div className="rounded-xl bg-white p-3.5">
                        <h4 className="text-xs font-bold uppercase tracking-wide text-[#087a68]">
                          Carteira de Vacinação ({pet.vaccinations.length})
                        </h4>
                        {pet.vaccinations.length === 0 ? (
                          <p className="mt-2 text-xs text-slate-500">
                            Nenhuma vacina registrada.
                          </p>
                        ) : (
                          <ul className="mt-2 grid gap-2 text-xs">
                            {pet.vaccinations.map((vac) => (
                              <li
                                className="rounded-lg bg-[#f6faff] p-2.5"
                                key={vac.id}
                              >
                                <p className="font-bold text-[#153b50]">
                                  {vac.vaccine_name}
                                </p>
                                <p className="mt-0.5 text-slate-600">
                                  Aplicada: {formatDateOnly(vac.administered_on)} ·
                                  Próxima: {formatDateOnly(vac.next_due_on)}
                                </p>
                                {(vac.manufacturer || vac.batch_number) && (
                                  <p className="mt-0.5 text-slate-500">
                                    {vac.manufacturer ?? 'Fabricante N/I'} · Lote:{' '}
                                    {vac.batch_number ?? 'N/I'}
                                  </p>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      {/* Exames */}
                      <div className="rounded-xl bg-white p-3.5">
                        <h4 className="text-xs font-bold uppercase tracking-wide text-[#087a68]">
                          Exames Laboratoriais &amp; Imagem ({pet.exams.length})
                        </h4>
                        {pet.exams.length === 0 ? (
                          <p className="mt-2 text-xs text-slate-500">
                            Nenhum exame solicitado.
                          </p>
                        ) : (
                          <ul className="mt-2 grid gap-2 text-xs">
                            {pet.exams.map((exam) => (
                              <li
                                className="rounded-lg bg-[#f6faff] p-2.5"
                                key={exam.id}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-1">
                                  <span className="font-bold text-[#153b50]">
                                    {exam.exam_name}
                                  </span>
                                  <Badge
                                    variant={
                                      exam.status === 'resulted'
                                        ? 'success'
                                        : 'warning'
                                    }
                                  >
                                    {exam.status === 'resulted'
                                      ? 'Laudo pronto'
                                      : 'Solicitado'}
                                  </Badge>
                                </div>
                                <p className="mt-0.5 text-slate-600">
                                  {exam.modality === 'imaging'
                                    ? 'Imagem'
                                    : 'Laboratório'}
                                  {exam.laboratory_name
                                    ? ` · ${exam.laboratory_name}`
                                    : ''}
                                </p>
                                {exam.result_summary && (
                                  <p className="mt-1 text-slate-700">
                                    <strong>Resumo:</strong> {exam.result_summary}
                                  </p>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      {/* Receitas */}
                      <div className="rounded-xl bg-white p-3.5">
                        <h4 className="text-xs font-bold uppercase tracking-wide text-[#087a68]">
                          Receitas Digitais ({pet.prescriptions.length})
                        </h4>
                        {pet.prescriptions.length === 0 ? (
                          <p className="mt-2 text-xs text-slate-500">
                            Nenhuma receita registrada.
                          </p>
                        ) : (
                          <ul className="mt-2 grid gap-2 text-xs">
                            {pet.prescriptions.map((rx) => (
                              <li
                                className="rounded-lg bg-[#f6faff] p-2.5"
                                key={rx.id}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-1">
                                  <span className="font-bold text-[#153b50]">
                                    {rx.veterinarian_name} · {rx.items_count}{' '}
                                    item(ns)
                                  </span>
                                  <Badge
                                    variant={
                                      rx.status === 'issued'
                                        ? 'success'
                                        : 'warning'
                                    }
                                  >
                                    {rx.status === 'issued'
                                      ? 'Emitida'
                                      : 'Rascunho'}
                                  </Badge>
                                </div>
                                {rx.verification_code && (
                                  <Link
                                    className="mt-1 inline-block font-mono font-bold text-[#087a68] hover:underline"
                                    href={`/receitas/verificar?code=${encodeURIComponent(rx.verification_code)}`}
                                  >
                                    Validar QR: {rx.verification_code} →
                                  </Link>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      {/* Assinaturas Clube DrVet */}
                      <div className="rounded-xl bg-white p-3.5">
                        <h4 className="text-xs font-bold uppercase tracking-wide text-[#087a68]">
                          Clube DrVet ({pet.subscriptions.length})
                        </h4>
                        {pet.subscriptions.length === 0 ? (
                          <p className="mt-2 text-xs text-slate-500">
                            Sem assinatura preventiva vinculada.
                          </p>
                        ) : (
                          <ul className="mt-2 grid gap-2 text-xs">
                            {pet.subscriptions.map((sub) => (
                              <li
                                className="rounded-lg bg-[#f6faff] p-2.5"
                                key={sub.id}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-1">
                                  <span className="font-bold text-[#153b50]">
                                    {sub.plan_name} ({sub.discount_percent}% OFF)
                                  </span>
                                  <Badge
                                    variant={
                                      sub.status === 'active'
                                        ? 'success'
                                        : 'warning'
                                    }
                                  >
                                    {sub.status}
                                  </Badge>
                                </div>
                                <p className="mt-0.5 text-slate-600">
                                  Próxima cobrança:{' '}
                                  {formatDateTime(sub.next_billing_at)}
                                </p>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card
        title={`Diretório de Tutores (${filteredTutors.length})`}
        description="Tutores cadastrados no site, quantidade de animais e identificação de qual parceiro (QR Code) indicou cada tutor."
      >
        {filteredTutors.length === 0 ? (
          <EmptyState
            title="Nenhum tutor localizado"
            description="Tutores cadastrados aparecerão aqui."
          />
        ) : (
          <ul className="grid gap-3">
            {filteredTutors.map((tutor) => (
              <li
                className="grid gap-3 rounded-xl border border-slate-200 bg-[#f6faff] p-3.5 text-xs"
                key={tutor.id}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate font-bold text-[#153b50]">
                        {tutor.display_name}
                      </p>
                      <Badge
                        variant={
                          tutor.account_status === 'blocked'
                            ? 'danger'
                            : tutor.account_status === 'suspended'
                              ? 'warning'
                              : 'success'
                        }
                      >
                        {tutor.account_status === 'blocked'
                          ? 'Bloqueado'
                          : tutor.account_status === 'suspended'
                            ? 'Suspenso'
                            : 'Ativo'}
                      </Badge>
                    </div>
                    <p className="mt-0.5 truncate text-slate-600">
                      {tutor.email ?? tutor.id}
                      {tutor.phone ? ` · ${tutor.phone}` : ''}
                      {tutor.document_number
                        ? ` · ${(tutor.document_type ?? 'cpf').toUpperCase()}: ${maskDocumentForDisplay(tutor.document_type, tutor.document_number)}`
                        : ''}
                    </p>
                    <div className="mt-1.5">
                      {tutor.referral_partner_name ? (
                        <Badge variant="success">
                          Veio de: {tutor.referral_partner_name}
                          {tutor.referral_coupon_code
                            ? ` · QR ${tutor.referral_coupon_code}`
                            : ''}
                        </Badge>
                      ) : (
                        <Badge variant="neutral">Cadastro direto</Badge>
                      )}
                    </div>
                  </div>
                  <Badge variant="info">{tutor.pets_count} pet(s)</Badge>
                </div>
                <AdminQuickAccountActions
                  accountStatus={tutor.account_status ?? 'active'}
                  busy={busy}
                  currentAdminId={currentAdminId}
                  displayName={tutor.display_name}
                  documentNumber={tutor.document_number}
                  documentType={tutor.document_type}
                  email={tutor.email}
                  onDeleteUser={onDeleteUser}
                  onSetAccountStatus={onSetAccountStatus}
                  onUpdateProfile={onUpdateProfile}
                  phone={tutor.phone}
                  role={tutor.role}
                  userId={tutor.id}
                />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

export function AdminVetsTab({
  overview,
  currentAdminId,
  busy,
  onChangeVetStatus,
  onChangeVetPricingTier,
  onSetAccountStatus,
  onUpdateProfile,
  onDeleteUser,
}: {
  overview: AdminOverviewPayload;
  onChangeVetStatus: (
    organizationId: string,
    userId: string,
    status: 'approved' | 'pending' | 'suspended',
  ) => Promise<void>;
  onChangeVetPricingTier: (
    organizationId: string,
    userId: string,
    isGeneralPractitioner: boolean,
  ) => Promise<void>;
} & AdminUserLifecycleHandlers) {
  const [search, setSearch] = useState('');
  const normalized = search.trim().toLowerCase();

  const filtered = useMemo(() => {
    if (!normalized) return overview.veterinarians;
    return overview.veterinarians.filter((vet) =>
      [
        vet.display_name,
        vet.email ?? '',
        vet.document_number ?? '',
        vet.registration_number,
        vet.registration_region,
        vet.specialty ?? '',
        vet.organization_name,
      ]
        .join(' ')
        .toLowerCase()
        .includes(normalized),
    );
  }, [normalized, overview.veterinarians]);

  return (
    <div className="grid gap-5">
      <Card
        title={`Médicos-Veterinários da Plataforma (${filtered.length})`}
        description="Gerencie aprovações de CRMV, suspensões, clínicas vinculadas, valores de consulta e volume de atendimentos."
      >
        <div className="mb-4">
          <Input
            id="admin-vets-search"
            label="Filtrar veterinários"
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Nome, CRMV, UF, especialidade ou clínica..."
            value={search}
          />
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            title="Nenhum veterinário encontrado"
            description="Profissionais credenciados e pendentes aparecem nesta lista."
          />
        ) : (
          <ul className="grid gap-3">
            {filtered.map((vet) => (
              <li
                className="grid gap-3 rounded-2xl border border-slate-200 bg-[#f6faff] p-4"
                key={`${vet.organization_id}-${vet.user_id}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-bold text-[#153b50]">
                        {vet.display_name}
                      </p>
                      <Badge variant="info">
                        CRMV-{vet.registration_region} {vet.registration_number}
                      </Badge>
                      <Badge
                        variant={
                          vet.status === 'approved'
                            ? 'success'
                            : vet.status === 'pending'
                              ? 'warning'
                              : 'danger'
                        }
                      >
                        {vet.status === 'approved'
                          ? 'Aprovado'
                          : vet.status === 'pending'
                            ? 'Pendente'
                            : 'Suspenso'}
                      </Badge>
                      {vet.account_status && vet.account_status !== 'active' && (
                        <Badge variant="danger">
                          Conta {vet.account_status === 'blocked' ? 'Bloqueada' : 'Suspensa'}
                        </Badge>
                      )}
                      {vet.is_online_now && (
                        <Badge variant="success">Online agora</Badge>
                      )}
                      <Badge
                        variant={
                          vet.is_general_practitioner === false ? 'success' : 'info'
                        }
                      >
                        {vet.is_general_practitioner === false
                          ? 'Especialista (Preço próprio)'
                          : 'Clínico Geral (Preço Admin)'}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      {vet.specialty ?? 'Clínica Geral'} · Clínica:{' '}
                      <strong>{vet.organization_name}</strong> · Consulta:{' '}
                      <strong>{brl.format(vet.consultation_fee_cents / 100)}</strong> ·{' '}
                      {vet.appointments_count} atendimento(s)
                    </p>
                    {(vet.email || vet.document_number) && (
                      <p className="mt-0.5 text-xs text-slate-500">
                        {vet.email ?? ''}
                        {vet.document_number
                          ? `${vet.email ? ' · ' : ''}${(vet.document_type ?? 'cpf').toUpperCase()}: ${maskDocumentForDisplay(vet.document_type, vet.document_number)}`
                          : ''}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      className="min-h-9 px-3 text-xs"
                      disabled={busy}
                      onClick={() =>
                        void onChangeVetPricingTier(
                          vet.organization_id,
                          vet.user_id,
                          vet.is_general_practitioner === false,
                        )
                      }
                      type="button"
                      variant="outline"
                    >
                      {vet.is_general_practitioner === false
                        ? 'Passar p/ Clínico Geral'
                        : 'Liberar preço Especialista'}
                    </Button>
                    {vet.status !== 'approved' && (
                      <Button
                        className="min-h-9 px-3 text-xs"
                        disabled={busy}
                        onClick={() =>
                          void onChangeVetStatus(
                            vet.organization_id,
                            vet.user_id,
                            'approved',
                          )
                        }
                        type="button"
                        variant="secondary"
                      >
                        Aprovar CRMV
                      </Button>
                    )}
                  </div>
                </div>

                <div className="border-t border-slate-200/80 pt-2.5">
                  <AdminQuickAccountActions
                    accountStatus={vet.account_status ?? 'active'}
                    busy={busy}
                    crmvNumber={vet.registration_number}
                    crmvRegion={vet.registration_region}
                    currentAdminId={currentAdminId}
                    displayName={vet.display_name}
                    documentNumber={vet.document_number}
                    documentType={vet.document_type}
                    email={vet.email}
                    onDeleteUser={onDeleteUser}
                    onSetAccountStatus={onSetAccountStatus}
                    onUpdateProfile={onUpdateProfile}
                    phone={vet.phone}
                    role="veterinarian"
                    specialty={vet.specialty}
                    userId={vet.user_id}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

export function AdminPartnersAdsTab({
  overview,
  currentAdminId,
  busy,
  onTogglePartner,
  onToggleCampaign,
  onSetAccountStatus,
  onUpdateProfile,
  onDeleteUser,
}: {
  overview: AdminOverviewPayload;
  onTogglePartner: (partnerId: string, active: boolean) => Promise<void>;
  onToggleCampaign: (
    campaignId: string,
    status: 'active' | 'paused',
  ) => Promise<void>;
} & AdminUserLifecycleHandlers) {
  const [expandedQrPartnerId, setExpandedQrPartnerId] = useState<string>('');
  const [copiedPartnerId, setCopiedPartnerId] = useState<string>('');

  async function handleCopyPartnerLink(partnerId: string, url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedPartnerId(partnerId);
      setTimeout(() => setCopiedPartnerId(''), 2500);
    } catch {
      setCopiedPartnerId('');
    }
  }

  return (
    <div className="grid gap-5">
      <Card
        title={`Pet Shops & Farmácias Parceiras (${overview.partners.length})`}
        description="Cada parceiro possui QR Code próprio de indicação para rastrear exatamente de onde cada tutor veio. Baixe ou copie o QR Code aqui."
      >
        {overview.partners.length === 0 ? (
          <EmptyState
            title="Nenhum pet shop ou farmácia parceira"
            description="Os estabelecimentos parceiros aparecerão aqui."
          />
        ) : (
          <ul className="grid gap-3">
            {overview.partners.map((partner) => {
              const isQrOpen = expandedQrPartnerId === partner.id;
              const referredCount = partner.referred_tutors_count ?? 0;
              const referredList = partner.referred_tutors ?? [];
              const qrPath = buildPartnerQrPath({
                couponCode: partner.coupon_code,
                tradeName: partner.trade_name,
              });
              const qrUrl = buildPartnerQrAbsoluteUrl({
                couponCode: partner.coupon_code,
                tradeName: partner.trade_name,
              });

              return (
                <li
                  className="grid gap-3 rounded-2xl border border-slate-200 bg-[#f6faff] p-4"
                  key={partner.id}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-bold text-[#153b50]">
                          {partner.trade_name}
                        </p>
                        <Badge variant="info">
                          {partner.kind === 'pharmacy' ? 'Farmácia' : 'Pet Shop'}
                        </Badge>
                        <Badge variant={partner.active ? 'success' : 'warning'}>
                          {partner.active ? 'Ativo' : 'Pausado'}
                        </Badge>
                        <Badge variant={referredCount > 0 ? 'success' : 'neutral'}>
                          {referredCount} tutor(es) indicado(s)
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        {partner.city}/{partner.state} · Código QR:{' '}
                        <span className="font-mono font-bold text-[#087a68]">
                          {partner.coupon_code}
                        </span>{' '}
                        ({partner.discount_percent}% OFF) · Org: {partner.organization_name}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        className="min-h-9 px-3 text-xs"
                        onClick={() =>
                          setExpandedQrPartnerId(isQrOpen ? '' : partner.id)
                        }
                        type="button"
                        variant={isQrOpen ? 'primary' : 'outline'}
                      >
                        {isQrOpen ? 'Ocultar QR Code' : 'Ver QR Code & Indicados'}
                      </Button>
                      <Button
                        className="min-h-9 px-3 text-xs"
                        disabled={busy}
                        onClick={() =>
                          void onTogglePartner(partner.id, !partner.active)
                        }
                        type="button"
                        variant={partner.active ? 'outline' : 'secondary'}
                      >
                        {partner.active ? 'Pausar parceiro' : 'Ativar parceiro'}
                      </Button>
                    </div>
                  </div>

                  {partner.owner_user_id && (
                    <div className="border-t border-slate-200/80 pt-2.5">
                      <p className="mb-1.5 text-[11px] font-semibold text-slate-600">
                        Conta do responsável:{' '}
                        <strong className="text-[#153b50]">
                          {partner.owner_display_name || partner.owner_email || 'Parceiro'}
                        </strong>
                        {partner.owner_account_status &&
                        partner.owner_account_status !== 'active'
                          ? ` (${partner.owner_account_status === 'blocked' ? 'Bloqueado' : 'Suspenso'})`
                          : ''}
                      </p>
                      <AdminQuickAccountActions
                        accountStatus={partner.owner_account_status ?? 'active'}
                        busy={busy}
                        currentAdminId={currentAdminId}
                        displayName={
                          partner.owner_display_name || partner.trade_name
                        }
                        email={partner.owner_email}
                        onDeleteUser={onDeleteUser}
                        onSetAccountStatus={onSetAccountStatus}
                        onUpdateProfile={onUpdateProfile}
                        role="partner"
                        userId={partner.owner_user_id}
                      />
                    </div>
                  )}

                  {isQrOpen && (
                    <div className="grid gap-4 border-t border-slate-200 pt-3 sm:grid-cols-[auto_1fr]">
                      <QrCodeBox
                        compact
                        downloadName={`qr-parceiro-${partner.coupon_code.toLowerCase()}.png`}
                        size={150}
                        subtitle={`QR ${partner.coupon_code} · ${partner.discount_percent}% OFF`}
                        title={partner.trade_name}
                        value={qrUrl}
                      />
                      <div className="grid content-start gap-3">
                        <div>
                          <p className="text-xs font-bold text-[#153b50]">
                            Link exclusivo de indicação deste parceiro
                          </p>
                          <p className="mt-1 break-all rounded-lg border border-slate-200 bg-white p-2 font-mono text-[11px] text-slate-700">
                            {qrUrl}
                          </p>
                          <div className="mt-2 flex flex-wrap gap-2">
                            <Button
                              className="min-h-8 px-3 text-xs"
                              onClick={() => void handleCopyPartnerLink(partner.id, qrUrl)}
                              type="button"
                              variant="secondary"
                            >
                              {copiedPartnerId === partner.id
                                ? 'Link copiado!'
                                : 'Copiar link QR'}
                            </Button>
                            <Link
                              className="inline-flex min-h-8 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-[#153b50] hover:bg-slate-50"
                              href={qrPath}
                            >
                              Abrir tela de cadastro →
                            </Link>
                          </div>
                        </div>

                        <div>
                          <p className="text-xs font-bold text-[#153b50]">
                            Tutores que vieram por este parceiro ({referredList.length})
                          </p>
                          {referredList.length === 0 ? (
                            <p className="mt-1 text-xs text-slate-500">
                              Nenhum tutor cadastrado via este QR Code ainda.
                            </p>
                          ) : (
                            <ul className="mt-1.5 grid gap-1.5">
                              {referredList.slice(0, 10).map((ref) => (
                                <li
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-3 py-1.5 text-xs"
                                  key={`${partner.id}-${ref.tutor_id}`}
                                >
                                  <span className="font-semibold text-[#153b50]">
                                    {ref.display_name}
                                    {ref.email ? ` (${ref.email})` : ''}
                                  </span>
                                  <span className="text-[11px] text-slate-500">
                                    {formatDateTime(ref.created_at)}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card
        title={`Campanhas DrVet Ads (${overview.adCampaigns.length})`}
        description="Modere anúncios patrocinados de pet shops e clínicas parceiras."
      >
        {overview.adCampaigns.length === 0 ? (
          <EmptyState
            title="Nenhuma campanha DrVet Ads"
            description="Campanhas criadas por parceiros aparecerão aqui."
          />
        ) : (
          <ul className="grid gap-3">
            {overview.adCampaigns.map((ad) => (
              <li
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-[#f6faff] p-4"
                key={ad.id}
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-bold text-[#153b50]">{ad.title}</p>
                    <Badge
                      variant={
                        ad.status === 'active'
                          ? 'success'
                          : ad.status === 'paused'
                            ? 'warning'
                            : 'neutral'
                      }
                    >
                      {ad.status}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    {ad.organization_name} · Posição: {ad.placement} · Orçamento:{' '}
                    <strong>{brl.format(ad.budget_cents / 100)}</strong> ·{' '}
                    {ad.clicks_count} clique(s)
                  </p>
                </div>
                <Button
                  className="min-h-9 px-3 text-xs"
                  disabled={busy}
                  onClick={() =>
                    void onToggleCampaign(
                      ad.id,
                      ad.status === 'active' ? 'paused' : 'active',
                    )
                  }
                  type="button"
                  variant={ad.status === 'active' ? 'outline' : 'secondary'}
                >
                  {ad.status === 'active' ? 'Pausar anúncio' : 'Ativar anúncio'}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card
        title={`Extrato global de comissões (${overview.commissions.length})`}
        description="Repasses de teleconsultas e split de farmácias/parceiros."
      >
        {overview.commissions.length === 0 ? (
          <EmptyState
            title="Nenhuma comissão registrada"
            description="Os repasses financeiros aparecerão aqui."
          />
        ) : (
          <ul className="grid gap-2.5">
            {overview.commissions.slice(0, 12).map((c) => (
              <li
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#f6faff] p-3 text-xs"
                key={c.id}
              >
                <div>
                  <p className="font-bold text-[#153b50]">
                    {c.reference} · {c.pet_name} (Tutor: {c.tutor_name})
                  </p>
                  <p className="mt-0.5 text-slate-600">
                    Origem: {c.origin} · Bruto: {brl.format(c.gross_amount_cents / 100)}{' '}
                    · Líquido: <strong>{brl.format(c.net_amount_cents / 100)}</strong>
                  </p>
                </div>
                <Badge
                  variant={
                    c.status === 'paid'
                      ? 'success'
                      : c.status === 'available'
                        ? 'info'
                        : 'warning'
                  }
                >
                  {c.status}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function parseBrlToCents(raw: string): number | null {
  const cleaned = raw.trim().replace(/\s+/g, '').replace(',', '.');
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 100);
}

export function AdminPricingPlansTab({
  overview,
  busy,
  onUpdateGpFee,
  onCreatePlan,
  onUpdatePlan,
}: {
  overview: AdminOverviewPayload;
  busy: boolean;
  onUpdateGpFee: (feeCents: number) => Promise<void>;
  onCreatePlan: (input: {
    name: string;
    description: string;
    priceCents: number;
    interval: 'monthly' | 'annual';
    discountPercent: number;
    benefits: string[];
    partnerListingId?: string | null;
    active?: boolean;
  }) => Promise<void>;
  onUpdatePlan: (input: {
    planId: string;
    priceCents?: number;
    discountPercent?: number;
    active?: boolean;
  }) => Promise<void>;
}) {
  const [gpFeeBrl, setGpFeeBrl] = useState(
    (overview.pricingSettings.general_practitioner_fee_cents / 100).toFixed(2),
  );
  const [gpLocalError, setGpLocalError] = useState('');

  const [planEdits, setPlanEdits] = useState<
    Record<string, { priceBrl: string; discount: string }>
  >(() =>
    Object.fromEntries(
      overview.subscriptionPlans.map((plan) => [
        plan.id,
        {
          priceBrl: (plan.price_cents / 100).toFixed(2),
          discount: String(plan.discount_percent),
        },
      ]),
    ),
  );

  const [newPlanName, setNewPlanName] = useState('');
  const [newPlanDesc, setNewPlanDesc] = useState('');
  const [newPlanPriceBrl, setNewPlanPriceBrl] = useState('59.90');
  const [newPlanInterval, setNewPlanInterval] = useState<'monthly' | 'annual'>(
    'monthly',
  );
  const [newPlanDiscount, setNewPlanDiscount] = useState('15');
  const [newPlanPartnerId, setNewPlanPartnerId] = useState('');
  const [newPlanBenefits, setNewPlanBenefits] = useState(
    'Desconto em teleconsultas\nBenefícios exclusivos na loja parceira',
  );
  const [planLocalError, setPlanLocalError] = useState('');

  useResetOnNavigation(() => {
    setNewPlanName('');
    setNewPlanDesc('');
    setNewPlanPriceBrl('59.90');
    setNewPlanInterval('monthly');
    setNewPlanDiscount('15');
    setNewPlanPartnerId('');
    setNewPlanBenefits(
      'Desconto em teleconsultas\nBenefícios exclusivos na loja parceira',
    );
    setPlanLocalError('');
    setGpLocalError('');
  });

  async function handleSaveGpFee(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setGpLocalError('');
    const cents = parseBrlToCents(gpFeeBrl);
    if (!cents || cents < 1000 || cents > 500000) {
      setGpLocalError(
        'Informe um valor válido entre R$ 10,00 e R$ 5.000,00.',
      );
      return;
    }
    await onUpdateGpFee(cents);
  }

  async function handleSavePlanPrice(planId: string) {
    setPlanLocalError('');
    const entry = planEdits[planId];
    if (!entry) return;
    const cents = parseBrlToCents(entry.priceBrl);
    const discount = Number(entry.discount);
    if (!cents || cents < 100 || cents > 5000000) {
      setPlanLocalError('Informe um preço válido para o plano (mínimo R$ 1,00).');
      return;
    }
    if (!Number.isInteger(discount) || discount < 0 || discount > 100) {
      setPlanLocalError('O desconto deve ser um número inteiro entre 0 e 100%.');
      return;
    }
    await onUpdatePlan({
      planId,
      priceCents: cents,
      discountPercent: discount,
    });
  }

  async function handleCreatePlanSubmit(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    setPlanLocalError('');
    const cents = parseBrlToCents(newPlanPriceBrl);
    const discount = Number(newPlanDiscount);
    if (!cents || cents < 100 || cents > 5000000) {
      setPlanLocalError('Informe um valor válido para o novo plano.');
      return;
    }
    if (!Number.isInteger(discount) || discount < 0 || discount > 100) {
      setPlanLocalError('O desconto deve estar entre 0 e 100%.');
      return;
    }
    const benefits = newPlanBenefits
      .split(/\r?\n|;/)
      .map((item) => item.trim())
      .filter(Boolean);

    await onCreatePlan({
      name: newPlanName.trim(),
      description: newPlanDesc.trim(),
      priceCents: cents,
      interval: newPlanInterval,
      discountPercent: discount,
      benefits,
      partnerListingId: newPlanPartnerId || null,
      active: true,
    });
    setNewPlanName('');
    setNewPlanDesc('');
    setNewPlanPartnerId('');
  }

  return (
    <div className="grid gap-5">
      <Card
        title="Valor Oficial — Veterinário Clínico Geral"
        description="Definido exclusivamente pelo Administrador Master. Ao salvar, todos os veterinários classificados como Clínico Geral passam a cobrar este valor automaticamente. Demais especialidades definem o próprio honorário no Painel do Veterinário."
      >
        <form
          className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end"
          onSubmit={(event) => void handleSaveGpFee(event)}
        >
          <div>
            <Input
              id="admin-gp-fee"
              label="Valor da consulta — Clínico Geral (R$)"
              onChange={(event) => setGpFeeBrl(event.target.value)}
              placeholder="149.00"
              required
              value={gpFeeBrl}
            />
            <p className="mt-1.5 text-xs text-slate-600">
              Valor vigente agora:{' '}
              <strong className="text-[#087a68]">
                {brl.format(
                  overview.pricingSettings.general_practitioner_fee_cents / 100,
                )}
              </strong>
              {overview.pricingSettings.updated_at
                ? ` · Atualizado em ${formatDateTime(overview.pricingSettings.updated_at)}`
                : ''}
            </p>
          </div>
          <Button disabled={busy} type="submit" variant="secondary">
            {busy ? 'Aplicando...' : 'Salvar valor Clínico Geral'}
          </Button>
        </form>
        {gpLocalError && (
          <p className="mt-3 text-xs font-semibold text-red-700" role="alert">
            {gpLocalError}
          </p>
        )}
      </Card>

      <Card
        title={`Planos de Parceiros & Clube DrVet (${overview.subscriptionPlans.length})`}
        description="Defina e ajuste os valores dos planos dos Pet Shops/Farmácias parceiros e do Clube DrVet. Os planos ativos aparecem automaticamente para pagamento pelo tutor em Assinaturas."
      >
        {planLocalError && (
          <p
            className="mb-3 rounded-xl bg-red-50 p-3 text-xs font-semibold text-red-800"
            role="alert"
          >
            {planLocalError}
          </p>
        )}

        {overview.subscriptionPlans.length === 0 ? (
          <EmptyState
            title="Nenhum plano cadastrado"
            description="Crie o primeiro plano de parceiro ou Clube DrVet no formulário abaixo."
          />
        ) : (
          <ul className="grid gap-3">
            {overview.subscriptionPlans.map((plan) => {
              const edit = planEdits[plan.id] ?? {
                priceBrl: (plan.price_cents / 100).toFixed(2),
                discount: String(plan.discount_percent),
              };
              return (
                <li
                  className="grid gap-3 rounded-2xl border border-slate-200 bg-[#f6faff] p-4"
                  key={plan.id}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-bold text-[#153b50]">{plan.name}</p>
                        <Badge
                          variant={plan.partner_listing_id ? 'info' : 'neutral'}
                        >
                          {plan.partner_name
                            ? `Parceiro: ${plan.partner_name}`
                            : 'Clube DrVet'}
                        </Badge>
                        <Badge variant={plan.active ? 'success' : 'warning'}>
                          {plan.active ? 'Ativo para tutores' : 'Pausado'}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        {plan.description} · Ciclo:{' '}
                        <strong>
                          {plan.interval === 'annual' ? 'Anual' : 'Mensal'}
                        </strong>
                      </p>
                    </div>
                    <Button
                      className="min-h-9 px-3 text-xs"
                      disabled={busy}
                      onClick={() =>
                        void onUpdatePlan({
                          planId: plan.id,
                          active: !plan.active,
                        })
                      }
                      type="button"
                      variant={plan.active ? 'outline' : 'secondary'}
                    >
                      {plan.active ? 'Pausar plano' : 'Ativar plano'}
                    </Button>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                    <Input
                      id={`plan-price-${plan.id}`}
                      label="Valor cobrado do tutor (R$)"
                      onChange={(event) =>
                        setPlanEdits((prev) => ({
                          ...prev,
                          [plan.id]: {
                            ...edit,
                            priceBrl: event.target.value,
                          },
                        }))
                      }
                      value={edit.priceBrl}
                    />
                    <Input
                      id={`plan-discount-${plan.id}`}
                      label="Desconto em consultas (%)"
                      max={100}
                      min={0}
                      onChange={(event) =>
                        setPlanEdits((prev) => ({
                          ...prev,
                          [plan.id]: {
                            ...edit,
                            discount: event.target.value,
                          },
                        }))
                      }
                      type="number"
                      value={edit.discount}
                    />
                    <Button
                      className="min-h-10 px-4 text-xs"
                      disabled={busy}
                      onClick={() => void handleSavePlanPrice(plan.id)}
                      type="button"
                      variant="primary"
                    >
                      Salvar valor
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card
        title="Criar Novo Plano de Parceiro ou Clube DrVet"
        description="Cadastre um plano exclusivo para um Pet Shop/Farmácia parceiro ou um novo plano preventivo oficial. O tutor poderá assinar e efetuar o pagamento imediatamente."
      >
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(event) => void handleCreatePlanSubmit(event)}
        >
          <Select
            id="new-plan-partner"
            label="Vincular a Parceiro (Pet Shop / Farmácia)"
            onChange={(event) => setNewPlanPartnerId(event.target.value)}
            value={newPlanPartnerId}
          >
            <option value="">
              Plano Oficial Clube DrVet (sem parceiro específico)
            </option>
            {overview.partners.map((partner) => (
              <option key={partner.id} value={partner.id}>
                {partner.trade_name} — {partner.city}/{partner.state} (
                {partner.kind === 'pharmacy' ? 'Farmácia' : 'Pet Shop'})
              </option>
            ))}
          </Select>

          <Input
            id="new-plan-name"
            label="Nome do plano"
            maxLength={120}
            onChange={(event) => setNewPlanName(event.target.value)}
            placeholder="Ex.: Plano Pet Shop Amigo Fiel"
            required
            value={newPlanName}
          />

          <div className="sm:col-span-2">
            <Input
              id="new-plan-desc"
              label="Descrição do plano"
              maxLength={400}
              onChange={(event) => setNewPlanDesc(event.target.value)}
              placeholder="Ex.: Benefícios exclusivos no pet shop parceiro + desconto em teleconsultas DrVet."
              required
              value={newPlanDesc}
            />
          </div>

          <Input
            id="new-plan-price"
            label="Valor do plano (R$)"
            onChange={(event) => setNewPlanPriceBrl(event.target.value)}
            placeholder="59.90"
            required
            value={newPlanPriceBrl}
          />

          <div className="grid grid-cols-2 gap-3">
            <Select
              id="new-plan-interval"
              label="Ciclo"
              onChange={(event) =>
                setNewPlanInterval(event.target.value as 'monthly' | 'annual')
              }
              value={newPlanInterval}
            >
              <option value="monthly">Mensal</option>
              <option value="annual">Anual</option>
            </Select>

            <Input
              id="new-plan-discount"
              label="Desconto (%)"
              max={100}
              min={0}
              onChange={(event) => setNewPlanDiscount(event.target.value)}
              required
              type="number"
              value={newPlanDiscount}
            />
          </div>

          <label className="grid gap-1.5 text-sm font-semibold text-slate-700 sm:col-span-2">
            Benefícios incluídos (um por linha)
            <textarea
              className="min-h-20 rounded-xl border border-slate-300 bg-white p-3 text-sm font-normal"
              onChange={(event) => setNewPlanBenefits(event.target.value)}
              value={newPlanBenefits}
            />
          </label>

          <div className="flex justify-end sm:col-span-2">
            <Button disabled={busy} type="submit" variant="secondary">
              {busy ? 'Criando plano...' : 'Publicar plano para tutores'}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
