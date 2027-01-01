'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  PageHeader,
  PaginationControls,
  Skeleton,
} from '@/components/ui';
import { useResetOnNavigation } from '@/hooks/use-reset-on-navigation';
import type { PaginationMeta } from '@/lib/pagination';
import { createExamOrderSchema, recordExamResultSchema } from '@/lib/validations';
import { listarAgendamentos } from '@/services/appointments.service';
import {
  criarPedidoExame,
  listarPedidosExames,
  registrarResultadoExame,
} from '@/services/exam-orders.service';
import {
  excluirArquivoStorage,
  gerarCaminhoSeguroStorage,
  listarArquivosStorage,
  obterUrlAssinadaStorage,
  uploadArquivoStorage,
  type StorageFileEntry,
} from '@/services/storage.service';
import type { Appointment, ExamModality, ExamOrder } from '@/types/entities';

type OrderFields = {
  appointment_id: string;
  modality: ExamModality;
  exam_name: string;
  clinical_indication: string;
  instructions: string;
};
type ResultFields = {
  result_summary: string;
  laboratory_name: string;
  performed_at: string;
};

const initialOrder: OrderFields = {
  appointment_id: '',
  modality: 'laboratory',
  exam_name: '',
  clinical_indication: '',
  instructions: '',
};

function formatDate(value: string) {
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

export function ExamOrders({ appointmentId }: { appointmentId: string }) {
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [orders, setOrders] = useState<ExamOrder[]>([]);
  const [currentUserId, setCurrentUserId] = useState('');
  const [orderFields, setOrderFields] = useState<OrderFields>(initialOrder);
  const [resultFields, setResultFields] = useState<Record<string, ResultFields>>({});
  const [attachmentsByOrder, setAttachmentsByOrder] = useState<
    Record<string, Array<StorageFileEntry & { signedUrl: string }>>
  >({});
  const [uploadingOrderId, setUploadingOrderId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [notice, setNotice] = useState('');

  useResetOnNavigation(() => {
    setOrderFields(initialOrder);
    setResultFields({});
    setErrorMessage('');
    setNotice('');
  });
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);

  const loadOrderAttachments = useCallback(async (loadedOrders: ExamOrder[]) => {
    if (loadedOrders.length === 0) {
      setAttachmentsByOrder({});
      return;
    }

    const entries = await Promise.all(
      loadedOrders.map(async (order) => {
        try {
          const files = await listarArquivosStorage(
            'exam-reports',
            `${order.pet_id}/${order.id}`,
          );
          const withUrls = await Promise.all(
            files.map(async (file) => {
              const signedUrl = await obterUrlAssinadaStorage(
                'exam-reports',
                file.fullPath,
                600,
              ).catch(() => '');
              return { ...file, signedUrl };
            }),
          );
          return [order.id, withUrls] as const;
        } catch {
          return [order.id, []] as const;
        }
      }),
    );

    setAttachmentsByOrder(Object.fromEntries(entries));
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMessage('');
    try {
      const [appointmentsResult, ordersResult] = await Promise.all([
        listarAgendamentos({ limit: 100 }),
        listarPedidosExames({
          appointmentId: appointmentId || undefined,
          page,
          limit: 10,
          q: searchQuery || undefined,
          from: dateFrom || undefined,
          to: dateTo || undefined,
        }),
      ]);

      const loadedAppointments = appointmentsResult.appointments;
      setAppointments(loadedAppointments);
      setCurrentUserId(appointmentsResult.currentUserId);
      const loadedOrders = ordersResult.examOrders;
      setOrders(loadedOrders);
      setPagination(ordersResult.pagination ?? null);
      void loadOrderAttachments(loadedOrders);
      setResultFields((current) => {
        const next = { ...current };
        loadedOrders.forEach((order) => {
          next[order.id] ??= {
            result_summary: '',
            laboratory_name: '',
            performed_at: '',
          };
        });
        return next;
      });

      if (
        appointmentId &&
        loadedAppointments.some((appointment) => appointment.id === appointmentId)
      ) {
        setOrderFields((current) => ({ ...current, appointment_id: appointmentId }));
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Erro ao carregar solicitações de exames.',
      );
    } finally {
      setLoading(false);
    }
  }, [appointmentId, dateFrom, dateTo, loadOrderAttachments, page, searchQuery]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleUploadReport(order: ExamOrder, file: File | null) {
    if (!file) return;
    setErrorMessage('');
    setNotice('');
    setUploadingOrderId(order.id);
    try {
      const path = gerarCaminhoSeguroStorage(
        `${order.pet_id}/${order.id}`,
        file.name,
      );
      await uploadArquivoStorage({
        bucket: 'exam-reports',
        path,
        file,
      });
      await loadOrderAttachments(orders);
      setNotice('Arquivo anexado ao exame com sucesso.');
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Erro ao enviar o anexo do exame.',
      );
    } finally {
      setUploadingOrderId(null);
    }
  }

  async function handleDeleteReport(orderId: string, fullPath: string) {
    setErrorMessage('');
    setNotice('');
    setUploadingOrderId(orderId);
    try {
      await excluirArquivoStorage('exam-reports', [fullPath]);
      await loadOrderAttachments(orders);
      setNotice('Anexo removido do exame.');
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Erro ao remover o anexo.',
      );
    } finally {
      setUploadingOrderId(null);
    }
  }

  const eligibleAppointments = useMemo(
    () =>
      appointments.filter(
        (appointment) =>
          appointment.veterinarian_id === currentUserId &&
          (appointment.status === 'confirmed' ||
            appointment.status === 'completed') &&
          new Date(appointment.starts_at).getTime() <= Date.now(),
      ),
    [appointments, currentUserId],
  );

  async function createOrder(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage('');
    setNotice('');

    const parsed = createExamOrderSchema.safeParse({
      ...orderFields,
      instructions: orderFields.instructions.trim() || null,
    });
    if (!parsed.success) {
      setErrorMessage(
        parsed.error.issues[0]?.message ?? 'Preencha corretamente os dados do exame.',
      );
      return;
    }

    setSaving(true);
    try {
      await criarPedidoExame(parsed.data);
      setOrderFields((current) => ({
        ...initialOrder,
        appointment_id: current.appointment_id,
      }));
      setNotice('Solicitação registrada no histórico do paciente.');
      await loadData();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Erro ao solicitar o exame.',
      );
    } finally {
      setSaving(false);
    }
  }

  async function recordResult(
    event: React.FormEvent<HTMLFormElement>,
    orderId: string,
  ) {
    event.preventDefault();
    const values = resultFields[orderId];
    if (!values) return;

    setErrorMessage('');
    setNotice('');

    const parsed = recordExamResultSchema.safeParse({
      id: orderId,
      result_summary: values.result_summary,
      laboratory_name: values.laboratory_name.trim() || null,
      performed_at: values.performed_at
        ? new Date(values.performed_at).toISOString()
        : null,
    });
    if (!parsed.success) {
      setErrorMessage(
        parsed.error.issues[0]?.message ?? 'Confira os dados do resultado.',
      );
      return;
    }

    setSaving(true);
    try {
      await registrarResultadoExame(parsed.data);
      setNotice('Resultado registrado e bloqueado para alterações.');
      await loadData();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Erro ao registrar o resultado.',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-5">
      <PageHeader
        title="Solicitação de exames"
        description="Pedidos e resultados ficam vinculados ao paciente e ao atendimento."
      />

      {errorMessage && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-red-50 p-3 text-sm text-red-800"
          role="alert"
        >
          <p>{errorMessage}</p>
          <Button type="button" variant="outline" onClick={() => void loadData()}>
            Tentar novamente
          </Button>
        </div>
      )}
      {notice && (
        <p
          className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900"
          role="status"
        >
          {notice}
        </p>
      )}

      {!loading && eligibleAppointments.length > 0 && (
        <Card
          title="Novo pedido"
          description="Disponível ao veterinário designado a partir do início do atendimento."
        >
          <form className="grid gap-4" onSubmit={(event) => void createOrder(event)}>
            <label className="grid gap-1.5">
              <span className="text-sm font-semibold text-[#153b50]">
                Atendimento
              </span>
              <select
                className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm"
                onChange={(event) =>
                  setOrderFields((current) => ({
                    ...current,
                    appointment_id: event.target.value,
                  }))
                }
                required
                value={orderFields.appointment_id}
              >
                <option value="">Selecione paciente e atendimento</option>
                {eligibleAppointments.map((appointment) => (
                  <option key={appointment.id} value={appointment.id}>
                    {appointment.pet?.name ?? 'Paciente'} ·{' '}
                    {formatDate(appointment.starts_at)}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="grid gap-1.5">
                <span className="text-sm font-semibold text-[#153b50]">
                  Tipo de exame
                </span>
                <select
                  className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm"
                  onChange={(event) =>
                    setOrderFields((current) => ({
                      ...current,
                      modality: event.target.value as OrderFields['modality'],
                    }))
                  }
                  value={orderFields.modality}
                >
                  <option value="laboratory">Laboratorial</option>
                  <option value="imaging">Imagem</option>
                </select>
              </label>
              <label className="grid gap-1.5">
                <span className="text-sm font-semibold text-[#153b50]">
                  Nome do exame
                </span>
                <input
                  className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm"
                  maxLength={160}
                  onChange={(event) =>
                    setOrderFields((current) => ({
                      ...current,
                      exam_name: event.target.value,
                    }))
                  }
                  required
                  value={orderFields.exam_name}
                />
              </label>
            </div>
            <label className="grid gap-1.5">
              <span className="text-sm font-semibold text-[#153b50]">
                Indicação clínica
              </span>
              <textarea
                className="min-h-20 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                maxLength={2000}
                onChange={(event) =>
                  setOrderFields((current) => ({
                    ...current,
                    clinical_indication: event.target.value,
                  }))
                }
                required
                value={orderFields.clinical_indication}
              />
            </label>
            <label className="grid gap-1.5">
              <span className="text-sm font-semibold text-[#153b50]">
                Instruções para coleta/realização
              </span>
              <textarea
                className="min-h-20 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                maxLength={2000}
                onChange={(event) =>
                  setOrderFields((current) => ({
                    ...current,
                    instructions: event.target.value,
                  }))
                }
                value={orderFields.instructions}
              />
            </label>
            <div className="flex justify-end">
              <Button disabled={saving} type="submit" variant="secondary">
                {saving ? 'Salvando...' : 'Solicitar exame'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      <Card
        title="Pedidos e resultados"
        description="Resultados são adicionados uma vez e não podem ser alterados pela aplicação."
      >
        <form
          aria-label="Filtrar pedidos de exames"
          className="mb-5 grid gap-3 rounded-2xl border border-slate-100 bg-[#f6faff] p-4 sm:grid-cols-2 lg:grid-cols-4"
          onSubmit={(event) => {
            event.preventDefault();
            setPage(1);
            setSearchQuery(searchInput.trim());
          }}
        >
          <div className="lg:col-span-2">
            <Input
              label="Buscar por exame, indicação, laboratório ou pet"
              name="exams-search"
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Ex.: Hemograma, Ultrassom, Pipoca..."
              value={searchInput}
            />
          </div>
          <Input
            label="Solicitados de"
            name="exams-from"
            onChange={(event) => {
              setDateFrom(event.target.value);
              setPage(1);
            }}
            type="date"
            value={dateFrom}
          />
          <Input
            label="Até"
            name="exams-to"
            onChange={(event) => {
              setDateTo(event.target.value);
              setPage(1);
            }}
            type="date"
            value={dateTo}
          />
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-4">
            <Button type="submit" variant="primary">
              Buscar
            </Button>
            {(searchQuery || searchInput || dateFrom || dateTo) && (
              <Button
                onClick={() => {
                  setSearchInput('');
                  setSearchQuery('');
                  setDateFrom('');
                  setDateTo('');
                  setPage(1);
                }}
                type="button"
                variant="outline"
              >
                Limpar filtros
              </Button>
            )}
          </div>
        </form>

        {loading ? (
          <div className="grid gap-3" aria-busy="true">
            <Skeleton className="h-28 w-full rounded-2xl" />
            <Skeleton className="h-28 w-full rounded-2xl" />
          </div>
        ) : orders.length === 0 ? (
          <EmptyState
            title={
              searchQuery || dateFrom || dateTo
                ? 'Nenhum exame encontrado para os filtros'
                : 'Nenhum exame encontrado'
            }
            description={
              searchQuery || dateFrom || dateTo
                ? 'Limpe ou ajuste os filtros acima para visualizar outros exames.'
                : 'Os pedidos aparecerão após serem registrados para um atendimento.'
            }
          />
        ) : (
          <>
            <ul className="grid gap-4">
            {orders.map((order) => (
              <li className="rounded-2xl bg-[#f6faff] p-4" key={order.id}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-bold text-[#153b50]">{order.exam_name}</p>
                    <p className="mt-1 text-sm text-slate-700">
                      {order.pet
                        ? `${order.pet.name} · ${order.pet.species}`
                        : 'Paciente'}
                      {' · '}
                      {order.modality === 'laboratory' ? 'Laboratorial' : 'Imagem'}
                    </p>
                  </div>
                  <Badge variant={order.status === 'resulted' ? 'success' : 'warning'}>
                    {order.status === 'resulted' ? 'Resultado registrado' : 'Solicitado'}
                  </Badge>
                </div>
                <p className="mt-3 text-sm text-slate-700">
                  <span className="font-semibold">Indicação: </span>
                  {order.clinical_indication}
                </p>
                {order.instructions && (
                  <p className="mt-2 text-sm text-slate-600">
                    <span className="font-semibold">Instruções: </span>
                    {order.instructions}
                  </p>
                )}
                <p className="mt-2 text-xs text-slate-500">
                  Solicitado em {formatDate(order.requested_at)}
                </p>

                {order.status === 'resulted' && order.result_summary && (
                  <div className="mt-4 rounded-xl border border-emerald-100 bg-white p-4">
                    <p className="text-sm font-bold text-[#153b50]">
                      Resultado ·{' '}
                      {order.resulted_at ? formatDate(order.resulted_at) : ''}
                    </p>
                    <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">
                      {order.result_summary}
                    </p>
                    {order.laboratory_name && (
                      <p className="mt-2 text-xs text-slate-500">
                        Laboratório: {order.laboratory_name}
                      </p>
                    )}
                  </div>
                )}

                <div className="mt-4 rounded-xl border border-slate-200 bg-white p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold uppercase tracking-wide text-[#153b50]">
                      Anexos e laudos (PDF ou imagem)
                    </p>
                    <label className="inline-flex min-h-9 cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-[#153b50] hover:bg-[#ebf5ff]">
                      {uploadingOrderId === order.id ? 'Enviando...' : 'Anexar arquivo'}
                      <input
                        accept="application/pdf,image/jpeg,image/png,image/webp"
                        className="sr-only"
                        disabled={uploadingOrderId === order.id}
                        onChange={(event) => {
                          const file = event.target.files?.[0] ?? null;
                          event.target.value = '';
                          void handleUploadReport(order, file);
                        }}
                        type="file"
                      />
                    </label>
                  </div>
                  {(attachmentsByOrder[order.id] ?? []).length === 0 ? (
                    <p className="mt-2 text-xs text-slate-500">
                      Nenhum laudo anexado até o momento.
                    </p>
                  ) : (
                    <ul className="mt-2 grid gap-2">
                      {(attachmentsByOrder[order.id] ?? []).map((file) => (
                        <li
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#f6faff] px-3 py-2 text-xs"
                          key={file.fullPath}
                        >
                          <span className="min-w-0 truncate font-medium text-[#153b50]">
                            {file.name}
                          </span>
                          <div className="flex items-center gap-3">
                            {file.signedUrl && (
                              <a
                                className="font-semibold text-[#087a68] underline"
                                href={file.signedUrl}
                                rel="noopener noreferrer"
                                target="_blank"
                              >
                                Abrir arquivo
                              </a>
                            )}
                            {Boolean(currentUserId) && file.ownerId === currentUserId && (
                              <button
                                className="font-semibold text-red-700 hover:underline disabled:opacity-50"
                                disabled={uploadingOrderId === order.id}
                                onClick={() =>
                                  void handleDeleteReport(order.id, file.fullPath)
                                }
                                type="button"
                              >
                                Excluir
                              </button>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {order.status === 'requested' &&
                  order.veterinarian_id === currentUserId && (
                    <form
                      className="mt-4 grid gap-3 border-t border-slate-200 pt-4"
                      onSubmit={(event) => void recordResult(event, order.id)}
                    >
                      <label className="grid gap-1.5">
                        <span className="text-sm font-semibold text-[#153b50]">
                          Registrar resultado
                        </span>
                        <textarea
                          className="min-h-24 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                          maxLength={10000}
                          onChange={(event) =>
                            setResultFields((current) => ({
                              ...current,
                              [order.id]: {
                                result_summary: event.target.value,
                                laboratory_name:
                                  current[order.id]?.laboratory_name ?? '',
                                performed_at:
                                  current[order.id]?.performed_at ?? '',
                              },
                            }))
                          }
                          required
                          value={resultFields[order.id]?.result_summary ?? ''}
                        />
                      </label>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="grid gap-1.5">
                          <span className="text-sm font-semibold text-[#153b50]">
                            Laboratório
                          </span>
                          <input
                            className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
                            maxLength={160}
                            onChange={(event) =>
                              setResultFields((current) => ({
                                ...current,
                                [order.id]: {
                                  result_summary:
                                    current[order.id]?.result_summary ?? '',
                                  laboratory_name: event.target.value,
                                  performed_at:
                                    current[order.id]?.performed_at ?? '',
                                },
                              }))
                            }
                            value={resultFields[order.id]?.laboratory_name ?? ''}
                          />
                        </label>
                        <label className="grid gap-1.5">
                          <span className="text-sm font-semibold text-[#153b50]">
                            Data da realização
                          </span>
                          <input
                            className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
                            max={new Date().toISOString().slice(0, 16)}
                            onChange={(event) =>
                              setResultFields((current) => ({
                                ...current,
                                [order.id]: {
                                  result_summary:
                                    current[order.id]?.result_summary ?? '',
                                  laboratory_name:
                                    current[order.id]?.laboratory_name ?? '',
                                  performed_at: event.target.value,
                                },
                              }))
                            }
                            type="datetime-local"
                            value={resultFields[order.id]?.performed_at ?? ''}
                          />
                        </label>
                      </div>
                      <div className="flex justify-end">
                        <Button disabled={saving} type="submit" variant="outline">
                          {saving ? 'Salvando...' : 'Salvar resultado'}
                        </Button>
                      </div>
                    </form>
                  )}
              </li>
            ))}
            </ul>
            {pagination && (
              <PaginationControls
                disabled={loading}
                onPageChange={(nextPage) => setPage(nextPage)}
                page={pagination.page}
                total={pagination.total}
                totalPages={pagination.totalPages}
              />
            )}
          </>
        )}
      </Card>
      <p className="text-xs leading-5 text-slate-500">
        Resultados e laudos anexados (bucket privado exam-reports) permanecem vinculados ao pedido e ao histórico do paciente.
      </p>
    </div>
  );
}
