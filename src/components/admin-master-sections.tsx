'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
} from '@/components/ui';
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
}: {
  overview: AdminOverviewPayload;
}) {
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
      [tutor.display_name, tutor.email ?? '', tutor.phone ?? '']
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
        description="Tutores cadastrados no site e quantidade de animais vinculados."
      >
        {filteredTutors.length === 0 ? (
          <EmptyState
            title="Nenhum tutor localizado"
            description="Tutores cadastrados aparecerão aqui."
          />
        ) : (
          <ul className="grid gap-2.5 sm:grid-cols-2">
            {filteredTutors.map((tutor) => (
              <li
                className="flex items-center justify-between gap-3 rounded-xl bg-[#f6faff] p-3.5 text-xs"
                key={tutor.id}
              >
                <div className="min-w-0">
                  <p className="truncate font-bold text-[#153b50]">
                    {tutor.display_name}
                  </p>
                  <p className="truncate text-slate-600">
                    {tutor.email ?? tutor.id}
                    {tutor.phone ? ` · ${tutor.phone}` : ''}
                  </p>
                </div>
                <Badge variant="info">{tutor.pets_count} pet(s)</Badge>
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
  busy,
  onChangeVetStatus,
}: {
  overview: AdminOverviewPayload;
  busy: boolean;
  onChangeVetStatus: (
    organizationId: string,
    userId: string,
    status: 'approved' | 'pending' | 'suspended',
  ) => Promise<void>;
}) {
  const [search, setSearch] = useState('');
  const normalized = search.trim().toLowerCase();

  const filtered = useMemo(() => {
    if (!normalized) return overview.veterinarians;
    return overview.veterinarians.filter((vet) =>
      [
        vet.display_name,
        vet.email ?? '',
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
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-[#f6faff] p-4"
                key={`${vet.organization_id}-${vet.user_id}`}
              >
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
                    {vet.is_online_now && (
                      <Badge variant="success">Online agora</Badge>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    {vet.specialty ?? 'Clínica Geral'} · Clínica:{' '}
                    <strong>{vet.organization_name}</strong> · Consulta:{' '}
                    <strong>{brl.format(vet.consultation_fee_cents / 100)}</strong> ·{' '}
                    {vet.appointments_count} atendimento(s)
                  </p>
                  {vet.email && (
                    <p className="mt-0.5 text-xs text-slate-500">{vet.email}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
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
                  {vet.status !== 'suspended' && (
                    <Button
                      className="min-h-9 px-3 text-xs"
                      disabled={busy}
                      onClick={() =>
                        void onChangeVetStatus(
                          vet.organization_id,
                          vet.user_id,
                          'suspended',
                        )
                      }
                      type="button"
                      variant="danger"
                    >
                      Suspender
                    </Button>
                  )}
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
  busy,
  onTogglePartner,
  onToggleCampaign,
}: {
  overview: AdminOverviewPayload;
  busy: boolean;
  onTogglePartner: (partnerId: string, active: boolean) => Promise<void>;
  onToggleCampaign: (
    campaignId: string,
    status: 'active' | 'paused',
  ) => Promise<void>;
}) {
  return (
    <div className="grid gap-5">
      <Card
        title={`Pet Shops & Farmácias Parceiras (${overview.partners.length})`}
        description="Ative ou pause parceiros B2B, acompanhe cupons e descontos ativos na rede DrVet."
      >
        {overview.partners.length === 0 ? (
          <EmptyState
            title="Nenhum pet shop ou farmácia parceira"
            description="Os estabelecimentos parceiros aparecerão aqui."
          />
        ) : (
          <ul className="grid gap-3">
            {overview.partners.map((partner) => (
              <li
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-[#f6faff] p-4"
                key={partner.id}
              >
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
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    {partner.city}/{partner.state} · Cupom:{' '}
                    <span className="font-mono font-bold text-[#087a68]">
                      {partner.coupon_code}
                    </span>{' '}
                    ({partner.discount_percent}% OFF) · Org: {partner.organization_name}
                  </p>
                </div>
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
              </li>
            ))}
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
