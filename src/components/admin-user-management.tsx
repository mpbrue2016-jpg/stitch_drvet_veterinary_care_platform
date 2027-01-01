'use client';

import { useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Select,
} from '@/components/ui';
import {
  formatCnpj,
  formatCpf,
  formatCpfOrCnpj,
  maskDocumentForDisplay,
  onlyDigits,
} from '@/lib/documents';
import type { AdminOverviewPayload } from '@/services/admin.service';
import type { AccountStatus, UserRole } from '@/types/database';
import type { UserProfile } from '@/types/entities';

const roleLabels: Record<UserRole, string> = {
  tutor: 'Tutor',
  veterinarian: 'Veterinário',
  partner: 'Parceiro B2B',
  admin: 'Admin Master',
};

const accountStatusMeta: Record<
  AccountStatus,
  { label: string; variant: 'success' | 'warning' | 'danger' }
> = {
  active: { label: 'Ativo', variant: 'success' },
  suspended: { label: 'Suspenso', variant: 'warning' },
  blocked: { label: 'Bloqueado', variant: 'danger' },
};

export interface AdminUserEditInput {
  userId: string;
  displayName: string;
  email?: string | null;
  phone?: string | null;
  role?: UserRole;
  documentType?: 'cpf' | 'cnpj' | null;
  documentNumber?: string | null;
  crmvNumber?: string | null;
  crmvRegion?: string | null;
  specialty?: string | null;
}

export interface AdminUserLifecycleHandlers {
  currentAdminId?: string;
  busy: boolean;
  onSetAccountStatus: (
    userId: string,
    status: AccountStatus,
    reason?: string,
  ) => Promise<void>;
  onUpdateProfile: (input: AdminUserEditInput) => Promise<void>;
  onDeleteUser: (userId: string) => Promise<void>;
}

interface EditDraft {
  displayName: string;
  email: string;
  phone: string;
  role: UserRole;
  documentType: 'cpf' | 'cnpj';
  documentNumber: string;
  crmvNumber: string;
  crmvRegion: string;
  specialty: string;
}

export function AdminUsersManagementSection({
  users,
  veterinarians,
  currentAdminId,
  busy,
  onRoleChange,
  onSetAccountStatus,
  onUpdateProfile,
  onDeleteUser,
}: {
  users: UserProfile[];
  veterinarians: AdminOverviewPayload['veterinarians'];
  onRoleChange: (userId: string, nextRole: UserRole) => Promise<void>;
} & AdminUserLifecycleHandlers) {
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<UserRole | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<AccountStatus | 'all'>('all');
  const [editingUserId, setEditingUserId] = useState('');
  const [editDraft, setEditDraft] = useState<EditDraft | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState('');
  const [localError, setLocalError] = useState('');

  const vetByUserId = useMemo(
    () => new Map(veterinarians.map((vet) => [vet.user_id, vet])),
    [veterinarians],
  );

  const normalizedQuery = search.trim().toLowerCase();

  const filteredUsers = useMemo(() => {
    return users.filter((user) => {
      const status = user.account_status ?? 'active';
      if (roleFilter !== 'all' && user.role !== roleFilter) return false;
      if (statusFilter !== 'all' && status !== statusFilter) return false;
      if (!normalizedQuery) return true;
      const vet = vetByUserId.get(user.id);
      return [
        user.display_name,
        user.email ?? '',
        user.phone ?? '',
        user.document_number ?? '',
        vet?.registration_number ?? '',
        vet?.registration_region ?? '',
        vet?.specialty ?? '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(normalizedQuery);
    });
  }, [users, roleFilter, statusFilter, normalizedQuery, vetByUserId]);

  function openEdit(user: UserProfile) {
    const vet = vetByUserId.get(user.id);
    const inferredDocType: 'cpf' | 'cnpj' =
      user.document_type === 'cnpj' || user.role === 'partner' ? 'cnpj' : 'cpf';
    setLocalError('');
    setConfirmDeleteUserId('');
    setEditingUserId(user.id);
    setEditDraft({
      displayName: user.display_name || '',
      email: user.email || '',
      phone: user.phone || '',
      role: user.role,
      documentType: inferredDocType,
      documentNumber: maskDocumentForDisplay(
        user.document_type ?? inferredDocType,
        user.document_number,
      ),
      crmvNumber: vet?.registration_number ?? '',
      crmvRegion: vet?.registration_region ?? '',
      specialty: vet?.specialty ?? '',
    });
  }

  async function handleSaveEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingUserId || !editDraft) return;
    setLocalError('');
    const digits = onlyDigits(editDraft.documentNumber);
    const isVet =
      editDraft.role === 'veterinarian' || vetByUserId.has(editingUserId);

    try {
      await onUpdateProfile({
        userId: editingUserId,
        displayName: editDraft.displayName.trim(),
        email: editDraft.email.trim() || null,
        phone: editDraft.phone.trim() || null,
        role: editDraft.role,
        documentType: digits
          ? digits.length === 14
            ? 'cnpj'
            : 'cpf'
          : null,
        documentNumber: digits,
        ...(isVet
          ? {
              crmvNumber: editDraft.crmvNumber.trim() || null,
              crmvRegion: editDraft.crmvRegion.trim().toUpperCase() || null,
              specialty: editDraft.specialty.trim(),
            }
          : {}),
      });
      setEditingUserId('');
      setEditDraft(null);
    } catch (error) {
      setLocalError(
        error instanceof Error ? error.message : 'Erro ao salvar cadastro.',
      );
    }
  }

  return (
    <Card
      title={`Usuários da plataforma (${filteredUsers.length} de ${users.length})`}
      description="Gerencie tutores, veterinários e parceiros: edite cadastros, suspenda temporariamente, bloqueie ou exclua contas."
    >
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Input
          id="admin-users-search"
          label="Buscar usuário"
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Nome, e-mail, CPF, CNPJ ou CRMV..."
          value={search}
        />
        <Select
          id="admin-users-role-filter"
          label="Filtrar por perfil"
          onChange={(e) => setRoleFilter(e.target.value as UserRole | 'all')}
          value={roleFilter}
        >
          <option value="all">Todos os perfis</option>
          <option value="tutor">Tutores</option>
          <option value="veterinarian">Veterinários</option>
          <option value="partner">Parceiros B2B</option>
          <option value="admin">Admin Master</option>
        </Select>
        <Select
          id="admin-users-status-filter"
          label="Filtrar por status"
          onChange={(e) =>
            setStatusFilter(e.target.value as AccountStatus | 'all')
          }
          value={statusFilter}
        >
          <option value="all">Todos os status</option>
          <option value="active">Ativos</option>
          <option value="suspended">Suspensos</option>
          <option value="blocked">Bloqueados</option>
        </Select>
      </div>

      {localError && (
        <p
          className="mb-3 rounded-xl bg-red-50 p-3 text-xs font-semibold text-red-800"
          role="alert"
        >
          {localError}
        </p>
      )}

      {filteredUsers.length === 0 ? (
        <EmptyState
          title="Nenhum usuário encontrado"
          description="Ajuste a busca ou os filtros para listar outras contas."
        />
      ) : (
        <ul className="grid gap-3">
          {filteredUsers.map((user) => {
            const status: AccountStatus = user.account_status ?? 'active';
            const statusBadge = accountStatusMeta[status];
            const vet = vetByUserId.get(user.id);
            const isSelf = Boolean(currentAdminId && user.id === currentAdminId);
            const isEditing = editingUserId === user.id && editDraft !== null;
            const isConfirmingDelete = confirmDeleteUserId === user.id;

            return (
              <li
                className="grid gap-3 rounded-2xl border border-slate-200 bg-[#f6faff] p-4"
                key={user.id}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-bold text-[#153b50]">
                        {user.display_name || user.email || 'Usuário'}
                      </p>
                      <Badge variant={user.role === 'admin' ? 'success' : 'info'}>
                        {roleLabels[user.role]}
                      </Badge>
                      <Badge variant={statusBadge.variant}>
                        {statusBadge.label}
                      </Badge>
                      {vet && (
                        <Badge variant="neutral">
                          CRMV-{vet.registration_region} {vet.registration_number}
                        </Badge>
                      )}
                      {isSelf && <Badge variant="info">Sua conta</Badge>}
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      {user.email ?? user.id}
                      {user.phone ? ` · ${user.phone}` : ''}
                      {user.document_number
                        ? ` · ${(user.document_type ?? 'cpf').toUpperCase()}: ${maskDocumentForDisplay(user.document_type, user.document_number)}`
                        : ''}
                    </p>
                    {user.status_reason && status !== 'active' && (
                      <p className="mt-1 text-xs font-medium text-amber-800">
                        Motivo: {user.status_reason}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`Alterar perfil de ${user.display_name || user.email}`}
                      className="min-h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-[#153b50]"
                      disabled={busy || isSelf}
                      onChange={(event) =>
                        void onRoleChange(
                          user.id,
                          event.target.value as UserRole,
                        )
                      }
                      value={user.role}
                    >
                      <option value="tutor">Tutor</option>
                      <option value="veterinarian">Veterinário</option>
                      <option value="partner">Parceiro B2B</option>
                      {user.role === 'admin' && (
                        <option value="admin">Admin Master (Exclusivo)</option>
                      )}
                    </select>

                    <Button
                      className="min-h-9 px-3 text-xs"
                      disabled={busy}
                      onClick={() =>
                        isEditing
                          ? (setEditingUserId(''), setEditDraft(null))
                          : openEdit(user)
                      }
                      type="button"
                      variant={isEditing ? 'primary' : 'outline'}
                    >
                      {isEditing ? 'Fechar edição' : 'Editar cadastro'}
                    </Button>

                    {!isSelf && (
                      <>
                        {status !== 'active' && (
                          <Button
                            className="min-h-9 px-3 text-xs"
                            disabled={busy}
                            onClick={() =>
                              void onSetAccountStatus(user.id, 'active')
                            }
                            type="button"
                            variant="secondary"
                          >
                            Reativar acesso
                          </Button>
                        )}
                        {status !== 'suspended' && (
                          <Button
                            className="min-h-9 px-3 text-xs"
                            disabled={busy}
                            onClick={() =>
                              void onSetAccountStatus(
                                user.id,
                                'suspended',
                                'Conta suspensa temporariamente pelo Administrador Master.',
                              )
                            }
                            type="button"
                            variant="outline"
                          >
                            Suspender
                          </Button>
                        )}
                        {status !== 'blocked' && (
                          <Button
                            className="min-h-9 px-3 text-xs"
                            disabled={busy}
                            onClick={() =>
                              void onSetAccountStatus(
                                user.id,
                                'blocked',
                                'Conta bloqueada pelo Administrador Master.',
                              )
                            }
                            type="button"
                            variant="danger"
                          >
                            Bloquear
                          </Button>
                        )}
                        <Button
                          className="min-h-9 px-3 text-xs"
                          disabled={busy}
                          onClick={() => {
                            setEditingUserId('');
                            setEditDraft(null);
                            setConfirmDeleteUserId(
                              isConfirmingDelete ? '' : user.id,
                            );
                          }}
                          type="button"
                          variant="danger"
                        >
                          Excluir
                        </Button>
                      </>
                    )}
                  </div>
                </div>

                {isConfirmingDelete && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-900">
                    <div>
                      <p className="font-bold">
                        Confirmar exclusão de {user.display_name || user.email}?
                      </p>
                      <p className="mt-0.5 text-red-800">
                        Contas sem histórico clínico são removidas permanentemente (liberando CPF/CNPJ/e-mail). Contas com prontuários/consultas são bloqueadas e anonimizadas preservando os laudos legais.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        className="min-h-8 px-3 text-xs"
                        disabled={busy}
                        onClick={() => setConfirmDeleteUserId('')}
                        type="button"
                        variant="outline"
                      >
                        Cancelar
                      </Button>
                      <Button
                        className="min-h-8 px-3 text-xs"
                        disabled={busy}
                        onClick={() => {
                          setConfirmDeleteUserId('');
                          void onDeleteUser(user.id);
                        }}
                        type="button"
                        variant="danger"
                      >
                        Confirmar exclusão
                      </Button>
                    </div>
                  </div>
                )}

                {isEditing && editDraft && (
                  <form
                    className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2"
                    onSubmit={(event) => void handleSaveEdit(event)}
                  >
                    <Input
                      id={`edit-name-${user.id}`}
                      label="Nome completo"
                      maxLength={120}
                      onChange={(e) =>
                        setEditDraft((prev) =>
                          prev ? { ...prev, displayName: e.target.value } : prev,
                        )
                      }
                      required
                      value={editDraft.displayName}
                    />
                    <Input
                      id={`edit-email-${user.id}`}
                      label="E-mail"
                      onChange={(e) =>
                        setEditDraft((prev) =>
                          prev ? { ...prev, email: e.target.value } : prev,
                        )
                      }
                      type="email"
                      value={editDraft.email}
                    />
                    <Input
                      id={`edit-phone-${user.id}`}
                      label="Telefone / WhatsApp"
                      maxLength={32}
                      onChange={(e) =>
                        setEditDraft((prev) =>
                          prev ? { ...prev, phone: e.target.value } : prev,
                        )
                      }
                      placeholder="(11) 99999-9999"
                      value={editDraft.phone}
                    />
                    <Input
                      id={`edit-doc-${user.id}`}
                      inputMode="numeric"
                      label={
                        editDraft.role === 'partner'
                          ? 'CNPJ'
                          : editDraft.role === 'tutor'
                            ? 'CPF'
                            : 'CPF ou CNPJ'
                      }
                      maxLength={editDraft.role === 'tutor' ? 14 : 18}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const formatted =
                          editDraft.role === 'partner'
                            ? formatCnpj(raw)
                            : editDraft.role === 'tutor'
                              ? formatCpf(raw)
                              : formatCpfOrCnpj(raw);
                        setEditDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                documentType:
                                  onlyDigits(formatted).length > 11
                                    ? 'cnpj'
                                    : 'cpf',
                                documentNumber: formatted,
                              }
                            : prev,
                        );
                      }}
                      placeholder={
                        editDraft.role === 'partner'
                          ? '00.000.000/0001-00'
                          : '000.000.000-00'
                      }
                      value={editDraft.documentNumber}
                    />
                    <Select
                      disabled={isSelf}
                      id={`edit-role-${user.id}`}
                      label="Perfil de acesso (RBAC)"
                      onChange={(e) =>
                        setEditDraft((prev) =>
                          prev
                            ? { ...prev, role: e.target.value as UserRole }
                            : prev,
                        )
                      }
                      value={editDraft.role}
                    >
                      <option value="tutor">Tutor</option>
                      <option value="veterinarian">Veterinário</option>
                      <option value="partner">Parceiro B2B</option>
                      {editDraft.role === 'admin' && (
                        <option value="admin">Admin Master (Exclusivo)</option>
                      )}
                    </Select>

                    {(editDraft.role === 'veterinarian' || Boolean(vet)) && (
                      <>
                        <div className="grid grid-cols-[1fr_84px] gap-2">
                          <Input
                            id={`edit-crmv-${user.id}`}
                            label="Número CRMV"
                            maxLength={32}
                            onChange={(e) =>
                              setEditDraft((prev) =>
                                prev
                                  ? { ...prev, crmvNumber: e.target.value }
                                  : prev,
                              )
                            }
                            value={editDraft.crmvNumber}
                          />
                          <Input
                            id={`edit-uf-${user.id}`}
                            label="UF"
                            maxLength={2}
                            onChange={(e) =>
                              setEditDraft((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      crmvRegion: e.target.value.toUpperCase(),
                                    }
                                  : prev,
                              )
                            }
                            value={editDraft.crmvRegion}
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <Input
                            id={`edit-spec-${user.id}`}
                            label="Especialidade"
                            maxLength={120}
                            onChange={(e) =>
                              setEditDraft((prev) =>
                                prev
                                  ? { ...prev, specialty: e.target.value }
                                  : prev,
                              )
                            }
                            placeholder="Clínica Geral, Dermatologia, Cardiologia..."
                            value={editDraft.specialty}
                          />
                        </div>
                      </>
                    )}

                    <div className="flex justify-end gap-2 sm:col-span-2">
                      <Button
                        disabled={busy}
                        onClick={() => {
                          setEditingUserId('');
                          setEditDraft(null);
                        }}
                        type="button"
                        variant="outline"
                      >
                        Cancelar
                      </Button>
                      <Button disabled={busy} type="submit" variant="secondary">
                        {busy ? 'Salvando...' : 'Salvar alterações'}
                      </Button>
                    </div>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

export function AdminQuickAccountActions({
  userId,
  displayName,
  email,
  phone,
  role,
  documentType,
  documentNumber,
  accountStatus = 'active',
  crmvNumber,
  crmvRegion,
  specialty,
  currentAdminId,
  busy,
  onSetAccountStatus,
  onUpdateProfile,
  onDeleteUser,
}: {
  userId: string;
  displayName: string;
  email?: string | null;
  phone?: string | null;
  role: UserRole;
  documentType?: 'cpf' | 'cnpj' | null;
  documentNumber?: string | null;
  accountStatus?: AccountStatus;
  crmvNumber?: string | null;
  crmvRegion?: string | null;
  specialty?: string | null;
} & AdminUserLifecycleHandlers) {
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [draftName, setDraftName] = useState(displayName);
  const [draftEmail, setDraftEmail] = useState(email ?? '');
  const [draftPhone, setDraftPhone] = useState(phone ?? '');
  const [draftDoc, setDraftDoc] = useState(
    maskDocumentForDisplay(documentType, documentNumber),
  );
  const [draftCrmv, setDraftCrmv] = useState(crmvNumber ?? '');
  const [draftUf, setDraftUf] = useState(crmvRegion ?? '');
  const [draftSpec, setDraftSpec] = useState(specialty ?? '');

  const isSelf = Boolean(currentAdminId && userId === currentAdminId);

  async function handleQuickSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const digits = onlyDigits(draftDoc);
    await onUpdateProfile({
      userId,
      displayName: draftName.trim(),
      email: draftEmail.trim() || null,
      phone: draftPhone.trim() || null,
      role,
      documentType: digits ? (digits.length === 14 ? 'cnpj' : 'cpf') : null,
      documentNumber: digits,
      ...(role === 'veterinarian'
        ? {
            crmvNumber: draftCrmv.trim() || null,
            crmvRegion: draftUf.trim().toUpperCase() || null,
            specialty: draftSpec.trim(),
          }
        : {}),
    });
    setEditing(false);
  }

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          className="min-h-8 px-2.5 text-[11px]"
          disabled={busy}
          onClick={() => {
            setConfirmDelete(false);
            setEditing((prev) => !prev);
          }}
          type="button"
          variant={editing ? 'primary' : 'outline'}
        >
          {editing ? 'Fechar' : 'Editar cadastro'}
        </Button>

        {!isSelf && (
          <>
            {accountStatus !== 'active' && (
              <Button
                className="min-h-8 px-2.5 text-[11px]"
                disabled={busy}
                onClick={() => void onSetAccountStatus(userId, 'active')}
                type="button"
                variant="secondary"
              >
                Reativar
              </Button>
            )}
            {accountStatus !== 'suspended' && (
              <Button
                className="min-h-8 px-2.5 text-[11px]"
                disabled={busy}
                onClick={() =>
                  void onSetAccountStatus(
                    userId,
                    'suspended',
                    'Conta suspensa temporariamente pelo Administrador Master.',
                  )
                }
                type="button"
                variant="outline"
              >
                Suspender
              </Button>
            )}
            {accountStatus !== 'blocked' && (
              <Button
                className="min-h-8 px-2.5 text-[11px]"
                disabled={busy}
                onClick={() =>
                  void onSetAccountStatus(
                    userId,
                    'blocked',
                    'Conta bloqueada pelo Administrador Master.',
                  )
                }
                type="button"
                variant="danger"
              >
                Bloquear
              </Button>
            )}
            <Button
              className="min-h-8 px-2.5 text-[11px]"
              disabled={busy}
              onClick={() => {
                setEditing(false);
                setConfirmDelete((prev) => !prev);
              }}
              type="button"
              variant="danger"
            >
              Excluir
            </Button>
          </>
        )}
      </div>

      {confirmDelete && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-300 bg-red-50 p-2.5 text-xs text-red-900">
          <span className="font-semibold">
            Confirmar exclusão de {displayName}?
          </span>
          <div className="flex gap-1.5">
            <Button
              className="min-h-7 px-2.5 text-[11px]"
              disabled={busy}
              onClick={() => setConfirmDelete(false)}
              type="button"
              variant="outline"
            >
              Cancelar
            </Button>
            <Button
              className="min-h-7 px-2.5 text-[11px]"
              disabled={busy}
              onClick={() => {
                setConfirmDelete(false);
                void onDeleteUser(userId);
              }}
              type="button"
              variant="danger"
            >
              Confirmar
            </Button>
          </div>
        </div>
      )}

      {editing && (
        <form
          className="grid gap-2.5 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-2"
          onSubmit={(event) => void handleQuickSave(event)}
        >
          <Input
            label="Nome"
            maxLength={120}
            onChange={(e) => setDraftName(e.target.value)}
            required
            value={draftName}
          />
          <Input
            label="E-mail"
            onChange={(e) => setDraftEmail(e.target.value)}
            type="email"
            value={draftEmail}
          />
          <Input
            label="Telefone"
            maxLength={32}
            onChange={(e) => setDraftPhone(e.target.value)}
            value={draftPhone}
          />
          <Input
            inputMode="numeric"
            label={
              role === 'partner'
                ? 'CNPJ'
                : role === 'tutor'
                  ? 'CPF'
                  : 'CPF ou CNPJ'
            }
            maxLength={role === 'tutor' ? 14 : 18}
            onChange={(e) =>
              setDraftDoc(
                role === 'partner'
                  ? formatCnpj(e.target.value)
                  : role === 'tutor'
                    ? formatCpf(e.target.value)
                    : formatCpfOrCnpj(e.target.value),
              )
            }
            value={draftDoc}
          />
          {role === 'veterinarian' && (
            <>
              <div className="grid grid-cols-[1fr_72px] gap-2">
                <Input
                  label="CRMV"
                  maxLength={32}
                  onChange={(e) => setDraftCrmv(e.target.value)}
                  value={draftCrmv}
                />
                <Input
                  label="UF"
                  maxLength={2}
                  onChange={(e) => setDraftUf(e.target.value.toUpperCase())}
                  value={draftUf}
                />
              </div>
              <Input
                label="Especialidade"
                maxLength={120}
                onChange={(e) => setDraftSpec(e.target.value)}
                value={draftSpec}
              />
            </>
          )}
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button
              className="min-h-8 px-3 text-xs"
              disabled={busy}
              onClick={() => setEditing(false)}
              type="button"
              variant="outline"
            >
              Cancelar
            </Button>
            <Button
              className="min-h-8 px-3 text-xs"
              disabled={busy}
              type="submit"
              variant="secondary"
            >
              Salvar
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
