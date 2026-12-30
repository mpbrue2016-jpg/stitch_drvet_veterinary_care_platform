'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { QrCodeBox } from '@/components/qr-code-box';
import {
  Badge,
  Button,
  Card,
  DemoNotice,
  EmptyState,
  MetricCard,
  PageHeader,
  Skeleton,
  Table,
  TableCell,
  TableHead,
  Toast,
} from '@/components/ui';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { buildPartnerQrAbsoluteUrl, buildPartnerQrPath } from '@/lib/partner-qr';
import { buscarResumoFinanceiro, listarComissoes } from '@/services/commissions.service';
import {
  listarCampanhasAds,
  listarIndicacoesParceiro,
  listarParceirosAtivos,
} from '@/services/partners.service';
import type {
  AdCampaign,
  CommissionEntry,
  CommissionSummary,
  PartnerAttribution,
  PartnerListing,
} from '@/types/entities';

function formatCurrency(cents: number) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(cents / 100);
}

const placementLabels: Record<AdCampaign['placement'], string> = {
  home_banner: 'Banner na Home',
  booking_sidebar: 'Lateral do Agendamento',
  partner_coupon: 'Destaque de Cupom',
};

const campaignStatusLabels: Record<AdCampaign['status'], string> = {
  active: 'Ativa',
  paused: 'Pausada',
  draft: 'Rascunho',
  ended: 'Encerrada',
};

const commissionStatusLabels: Record<CommissionEntry['status'], string> = {
  available: 'Disponível',
  pending: 'Pendente D+1',
  paid: 'Repassado',
};

export function PartnerDashboard() {
  const configured = isSupabaseConfigured();
  const [partners, setPartners] = useState<PartnerListing[]>([]);
  const [campaigns, setCampaigns] = useState<AdCampaign[]>([]);
  const [commissions, setCommissions] = useState<CommissionEntry[]>([]);
  const [attributions, setAttributions] = useState<PartnerAttribution[]>([]);
  const [summary, setSummary] = useState<CommissionSummary | null>(null);
  const [selectedPartnerId, setSelectedPartnerId] = useState('');
  const [origin, setOrigin] = useState('');
  const [loading, setLoading] = useState(configured);
  const [notice, setNotice] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setOrigin(window.location.origin);
    }
  }, []);

  const loadData = useCallback(async () => {
    if (!configured) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMessage('');
    try {
      const [partnersRes, campaignsRes, commRes, sumRes, attrRes] = await Promise.all([
        listarParceirosAtivos(),
        listarCampanhasAds(),
        listarComissoes({ origin: 'pharmacy_split' }).catch(() => ({ entries: [] })),
        buscarResumoFinanceiro().catch(() => null),
        listarIndicacoesParceiro().catch(() => ({
          attributions: [] as PartnerAttribution[],
        })),
      ]);
      setPartners(partnersRes.partners);
      setCampaigns(campaignsRes.campaigns);
      setCommissions(commRes.entries);
      setSummary(sumRes);
      setAttributions(attrRes.attributions);
      setSelectedPartnerId((current) => current || partnersRes.partners[0]?.id || '');
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Não foi possível carregar o painel comercial B2B.',
      );
    } finally {
      setLoading(false);
    }
  }, [configured]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activePartner = partners.find((p) => p.id === selectedPartnerId) ?? partners[0];
  const qrInvitePath = activePartner
    ? buildPartnerQrPath({
        couponCode: activePartner.coupon_code,
        tradeName: activePartner.trade_name,
      })
    : '/cadastro';
  const qrAbsoluteUrl = activePartner
    ? buildPartnerQrAbsoluteUrl({
        origin,
        couponCode: activePartner.coupon_code,
        tradeName: activePartner.trade_name,
      })
    : qrInvitePath;

  const scopedAttributions = activePartner
    ? attributions.filter(
        (item) =>
          item.partner_listing_id === activePartner.id ||
          item.coupon_code.toUpperCase() === activePartner.coupon_code.toUpperCase(),
      )
    : attributions;

  const orgCampaigns = activePartner
    ? campaigns.filter((item) => item.organization_id === activePartner.organization_id)
    : campaigns;
  const scopedCampaigns = orgCampaigns.length > 0 ? orgCampaigns : campaigns;

  const totalClicks = scopedCampaigns.reduce((acc, item) => acc + item.clicks_count, 0);
  const activeCampaigns = scopedCampaigns.filter((c) => c.status === 'active').length;
  const pharmacySplitTotalCents = commissions.reduce(
    (acc, item) => acc + item.net_amount_cents,
    0,
  );

  async function handleCopyQrLink() {
    if (typeof window === 'undefined') return;
    const url = `${window.location.origin}${qrInvitePath}`;
    try {
      await navigator.clipboard.writeText(url);
      setNotice(`Link QR copiado: ${url}`);
    } catch {
      setNotice(`Compartilhe este endereço no balcão: ${url}`);
    }
  }

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        action={
          <div className="flex flex-wrap gap-2">
            <Link
              className="inline-flex min-h-10 items-center justify-center rounded-lg bg-brand-green px-4 text-sm font-bold text-white hover:bg-[#0f8a72]"
              href="/parceiros"
            >
              Gerenciar lojas &amp; cupons
            </Link>
            <Link
              className="inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-brand-ink hover:bg-brand-ice"
              href="/anuncios"
            >
              DrVet Ads
            </Link>
          </div>
        }
        description="Painel comercial B2B para Pet Shops, farmácias veterinárias e anunciantes acompanharem cupons QR, dispensação e ROI."
        title="Painel do Parceiro B2B & Farmácia"
      />

      {!configured && <DemoNotice />}
      {notice && (
        <div className="mb-4">
          <Toast message={notice} onDismiss={() => setNotice('')} variant="success" />
        </div>
      )}
      {errorMessage && (
        <div className="mb-4">
          <Toast message={errorMessage} onDismiss={() => setErrorMessage('')} variant="danger" />
        </div>
      )}

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          detail="Tutores captados pelo seu QR Code"
          icon="📲"
          label="Tutores Indicados"
          value={loading ? '…' : String(scopedAttributions.length)}
        />
        <MetricCard
          detail="Unidades B2B ativas na rede"
          icon="🏪"
          label="Lojas & Farmácias"
          value={loading ? '…' : String(partners.length)}
        />
        <MetricCard
          detail="Split de receitas e dispensação"
          icon="💊"
          label="Repasses Farmácia"
          value={loading ? '…' : formatCurrency(pharmacySplitTotalCents)}
        />
        <MetricCard
          detail={summary ? summary.period_label : `${activeCampaigns} campanhas · ${totalClicks} cliques`}
          icon="D+1"
          label="Saldo disponível"
          value={loading ? '…' : summary ? formatCurrency(summary.available_cents) : 'R$ 0,00'}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card
          description="Selecione o estabelecimento para gerar o link de balcão e QR Code oficial."
          title="Kit Balcão & QR Code Promocional"
        >
          {loading ? (
            <Skeleton className="h-44 w-full" />
          ) : partners.length === 0 ? (
            <EmptyState
              action={
                <Link
                  className="inline-flex min-h-10 items-center justify-center rounded-lg bg-brand-navy px-4 text-sm font-semibold text-white"
                  href="/parceiros"
                >
                  Credenciar Pet Shop
                </Link>
              }
              description="Nenhum parceiro cadastrado ainda."
              title="Sem lojas credenciadas"
            />
          ) : (
            <div className="grid gap-4">
              <label className="grid gap-1 text-xs font-bold uppercase tracking-wider text-slate-600">
                Unidade ativa
                <select
                  className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-brand-ink"
                  onChange={(e) => setSelectedPartnerId(e.target.value)}
                  value={activePartner?.id ?? ''}
                >
                  {partners.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.trade_name} ({p.coupon_code})
                    </option>
                  ))}
                </select>
              </label>

              {activePartner && (
                <div className="grid gap-3 rounded-2xl border border-emerald-200 bg-[#F0F8FB] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="success">
                      {activePartner.kind === 'pharmacy' ? 'Farmácia' : 'Pet Shop'}
                    </Badge>
                    <span className="text-xs font-extrabold text-brand-navy">
                      {activePartner.discount_percent}% OFF
                    </span>
                  </div>
                  <div>
                    <p className="font-bold text-brand-navy">{activePartner.trade_name}</p>
                    <p className="text-xs text-slate-600">
                      {activePartner.city}/{activePartner.state} · Cupom{' '}
                      <strong>{activePartner.coupon_code}</strong>
                    </p>
                  </div>
                  <div className="flex justify-center">
                    <QrCodeBox
                      compact
                      downloadName={`qr-balcao-${activePartner.coupon_code.toLowerCase()}.png`}
                      size={156}
                      subtitle={`Cupom ${activePartner.coupon_code} · ${activePartner.discount_percent}% OFF`}
                      title={`QR Balcão · ${activePartner.trade_name}`}
                      value={qrAbsoluteUrl}
                    />
                  </div>
                  <p className="break-all rounded-lg bg-white p-2 font-mono text-[11px] text-slate-700">
                    {qrInvitePath}
                  </p>
                  <div className="flex flex-wrap gap-2 print:hidden">
                    <Button onClick={() => void handleCopyQrLink()} type="button" variant="secondary">
                      Copiar link QR
                    </Button>
                    <Button
                      onClick={() => window.print()}
                      type="button"
                      variant="outline"
                    >
                      Imprimir placa QR
                    </Button>
                    <Link
                      className="inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-brand-ink hover:bg-brand-ice"
                      href={qrInvitePath}
                    >
                      Testar cadastro
                    </Link>
                  </div>
                </div>
              )}
            </div>
          )}
        </Card>

        <div className="grid gap-6 lg:col-span-2">
          <Card
            description="Tutores que escanearam o QR Code desta unidade e ficaram vinculados à sua indicação."
            title={`Tutores indicados pelo meu QR Code (${scopedAttributions.length})`}
          >
            {loading ? (
              <Skeleton className="h-32 w-full" />
            ) : scopedAttributions.length === 0 ? (
              <EmptyState
                description="Compartilhe ou imprima o QR Code ao lado. Assim que um tutor se cadastrar, a origem aparecerá automaticamente aqui."
                title="Nenhuma indicação registrada ainda"
              />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <TableHead>Identificador do Tutor</TableHead>
                    <TableHead>Código QR</TableHead>
                    <TableHead>Benefício</TableHead>
                    <TableHead>Data do vínculo</TableHead>
                    <TableHead>Status</TableHead>
                  </tr>
                </thead>
                <tbody>
                  {scopedAttributions.slice(0, 20).map((item) => (
                    <tr key={item.id}>
                      <TableCell className="font-mono text-xs font-semibold">
                        Tutor #{item.tutor_id.slice(0, 8).toUpperCase()}
                      </TableCell>
                      <TableCell className="font-mono text-xs font-bold text-[#087a68]">
                        {item.coupon_code}
                      </TableCell>
                      <TableCell>{item.discount_percent}% OFF</TableCell>
                      <TableCell className="text-xs text-slate-600">
                        {new Intl.DateTimeFormat('pt-BR', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        }).format(new Date(item.created_at ?? item.updated_at))}
                      </TableCell>
                      <TableCell>
                        <Badge variant={item.active ? 'success' : 'neutral'}>
                          {item.active ? 'Vinculado' : 'Histórico'}
                        </Badge>
                      </TableCell>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>

          <Card
            description="Lançamentos recentes de dispensação e performance de anúncios B2B da unidade."
            title="Dispensação & Campanhas Ativas"
          >
            {loading ? (
              <Skeleton className="h-44 w-full" />
            ) : scopedCampaigns.length === 0 && commissions.length === 0 ? (
              <EmptyState
                action={
                  <Link
                    className="inline-flex min-h-10 items-center justify-center rounded-lg bg-brand-navy px-4 text-sm font-semibold text-white"
                    href="/anuncios"
                  >
                    Criar campanha no DrVet Ads
                  </Link>
                }
                description="Crie sua primeira campanha ou aguarde dispensações vinculadas ao cupom."
                title="Sem movimentações comerciais"
              />
            ) : (
              <div className="grid gap-5">
                {scopedCampaigns.length > 0 && (
                  <Table>
                    <thead>
                      <tr>
                        <TableHead>Campanha Ads</TableHead>
                        <TableHead>Posição</TableHead>
                        <TableHead>Orçamento</TableHead>
                        <TableHead>Cliques</TableHead>
                        <TableHead>Status</TableHead>
                      </tr>
                    </thead>
                    <tbody>
                      {scopedCampaigns.map((camp) => (
                        <tr key={camp.id}>
                          <TableCell className="font-semibold">{camp.title}</TableCell>
                          <TableCell>{placementLabels[camp.placement]}</TableCell>
                          <TableCell>{formatCurrency(camp.budget_cents)}</TableCell>
                          <TableCell>{camp.clicks_count}</TableCell>
                          <TableCell>
                            <Badge variant={camp.status === 'active' ? 'success' : 'neutral'}>
                              {campaignStatusLabels[camp.status]}
                            </Badge>
                          </TableCell>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                )}

                {commissions.length > 0 && (
                  <Table>
                    <thead>
                      <tr>
                        <TableHead>Referência</TableHead>
                        <TableHead>Tutor / Pet</TableHead>
                        <TableHead>Líquido</TableHead>
                        <TableHead>Status</TableHead>
                      </tr>
                    </thead>
                    <tbody>
                      {commissions.slice(0, 6).map((entry) => (
                        <tr key={entry.id}>
                          <TableCell className="font-mono text-xs">{entry.reference}</TableCell>
                          <TableCell>
                            {entry.tutor_name} · {entry.pet_name}
                          </TableCell>
                          <TableCell className="font-bold">
                            {formatCurrency(entry.net_amount_cents)}
                          </TableCell>
                          <TableCell>
                            <Badge variant={entry.status === 'available' ? 'success' : 'info'}>
                              {commissionStatusLabels[entry.status]}
                            </Badge>
                          </TableCell>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                )}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
