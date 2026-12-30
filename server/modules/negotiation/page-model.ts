/**
 * negotiation SSR 页面视图模型（纯函数，模板只展示；权限/状态判断全部在此预计算）。
 * 供应商隔离：供应商身份（isSupplierScoped）只看到自己的报价、公开日志、无内部会签/参与者管理入口。
 */
import type { NegotiationDetailView, NegotiationView, QuoteView, RoundView, SignoffView, ParticipantView, RecordingView, LogView } from './schema.js';
import { formatDateTime, statusTone, quoteStatusTone, participantStatusTone, recordingStatusTone, signoffDecisionTone, logActionLabel, participantRoleLabel } from './view-model.js';
import { NEGOTIATION_STATUS_LABELS, NEGOTIATION_STATUSES, type NegotiationStatus } from './constants.js';

export interface SelectOptionVm {
  readonly value: string;
  readonly label: string;
  readonly selected: boolean;
}

export interface NegotiationRowVm {
  readonly id: string;
  readonly title: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly hostName: string;
  readonly currentRoundNo: number;
  readonly roundOpen: boolean;
  readonly updatedAt: string;
  readonly href: string;
}

export interface PaginationVm {
  readonly page: number;
  readonly totalPages: number;
  readonly total: number;
  readonly hasPrev: boolean;
  readonly hasNext: boolean;
  readonly prevHref: string;
  readonly nextHref: string;
}

export interface QuoteVm extends QuoteView {
  readonly amountText: string;
  readonly createdAtText: string;
  readonly canReturn: boolean;
  readonly returnKey: string;
  readonly statusTone: string;
}

export interface RoundVm extends RoundView {
  readonly openedAtText: string;
  readonly closedAtText: string;
  readonly statusLabel: string;
  readonly statusTone: string;
}

export interface LogVm extends LogView {
  readonly actionLabel: string;
  readonly createdAtText: string;
  readonly visibilityLabel: string;
}

export interface SignoffVm extends SignoffView {
  readonly createdAtText: string;
  readonly isMine: boolean;
  readonly decisionTone: string;
}

export interface ParticipantVm extends ParticipantView {
  readonly roleLabel: string;
  readonly statusTone: string;
  readonly checkedInAtText: string;
  readonly canAdmit: boolean;
  readonly canMute: boolean;
  readonly muteLabel: string;
  readonly muteValue: string;
  readonly admitKey: string;
  readonly muteKey: string;
}

export interface RecordingVm extends RecordingView {
  readonly statusTone: string;
  readonly startedAtText: string;
  readonly endedAtText: string;
  readonly canStop: boolean;
  readonly stopKey: string;
}

export interface NegotiationDetailVm {
  readonly negotiation: NegotiationView & {
    readonly statusTone: string;
    readonly createdAtText: string;
    readonly updatedAtText: string;
    readonly pausedAtText: string;
    readonly endedAtText: string;
    readonly archivedAtText: string;
  };
  readonly rounds: readonly RoundVm[];
  readonly quotes: readonly QuoteVm[];
  readonly logs: readonly LogVm[];
  readonly signoffs: readonly SignoffVm[];
  readonly participants: readonly ParticipantVm[];
  readonly recordings: readonly RecordingVm[];
  readonly viewer: NegotiationDetailView['viewer'];
  readonly readOnlyNotice: string;
  readonly canEdit: boolean;
  readonly canHost: boolean;
  readonly canOpenRound: boolean;
  readonly canCloseRound: boolean;
  readonly canPause: boolean;
  readonly canResume: boolean;
  readonly canEnd: boolean;
  readonly canArchive: boolean;
  readonly canQuote: boolean;
  readonly canSignoff: boolean;
  readonly canRegister: boolean;
  readonly canStartRecording: boolean;
  readonly recordingNotice: string;
  readonly livekitNotice: string;
  readonly actionKey: {
    readonly openRound: string;
    readonly closeRound: string;
    readonly pause: string;
    readonly resume: string;
    readonly end: string;
    readonly archive: string;
    readonly quote: string;
    readonly signoff: string;
    readonly register: string;
    readonly recordingStart: string;
  };
  readonly quoteForm: {
    readonly amount: string;
    readonly note: string;
    readonly supplierOptions: readonly SelectOptionVm[];
    readonly defaultSupplierId: string;
    readonly needSupplier: boolean;
  };
  readonly signoffOptions: readonly SelectOptionVm[];
  readonly registerRoleOptions: readonly SelectOptionVm[];
  readonly supplierOptions: readonly SelectOptionVm[];
  readonly canSeeParticipants: boolean;
  readonly canSeeSignoffs: boolean;
  readonly canSeeRecordings: boolean;
  readonly canSeeInternal: boolean;
  readonly livekitUrl: string;
  readonly roomScript: string;
  readonly currentUserId: string;
}

export function buildNegotiationRowVm(v: NegotiationView): NegotiationRowVm {
  return {
    id: v.id,
    title: v.title,
    statusLabel: v.statusLabel,
    statusTone: statusTone(v.status),
    hostName: v.hostName,
    currentRoundNo: v.currentRoundNo,
    roundOpen: v.roundOpen,
    updatedAt: formatDateTime(v.updatedAt),
    href: `/negotiations/${v.id}`,
  };
}

export function buildNegotiationFilterSelects(filter: { status?: string }): { statusOptions: SelectOptionVm[] } {
  const statusOptions: SelectOptionVm[] = [{ value: '', label: '全部状态', selected: !filter.status }];
  for (const s of NEGOTIATION_STATUSES) {
    statusOptions.push({ value: s, label: NEGOTIATION_STATUS_LABELS[s], selected: filter.status === s });
  }
  return { statusOptions };
}

export function buildNegotiationPagination(input: { q?: string; status?: string; page: number; pageSize: number; total: number }): PaginationVm {
  const totalPages = Math.max(1, Math.ceil(input.total / input.pageSize));
  const base = (page: number): string => {
    const params = new URLSearchParams();
    if (input.q) params.set('q', input.q);
    if (input.status) params.set('status', input.status);
    params.set('page', String(page));
    params.set('pageSize', String(input.pageSize));
    return `/negotiations?${params.toString()}`;
  };
  return {
    page: input.page,
    totalPages,
    total: input.total,
    hasPrev: input.page > 1,
    hasNext: input.page < totalPages,
    prevHref: base(Math.max(1, input.page - 1)),
    nextHref: base(Math.min(totalPages, input.page + 1)),
  };
}

export interface NegotiationFormFieldVm {
  readonly name: string;
  readonly label: string;
  readonly type: 'text' | 'textarea';
  readonly required: boolean;
  readonly maxLength: number;
  readonly value: string;
  readonly readOnly: boolean;
  readonly placeholder: string;
}

export interface NegotiationFormVm {
  readonly mode: 'create' | 'edit';
  readonly title: string;
  readonly action: string;
  readonly cancelHref: string;
  readonly idempotencyKey: string;
  readonly expectedVersion: number | null;
  readonly fields: readonly NegotiationFormFieldVm[];
}

export function buildNegotiationForm(
  mode: 'create' | 'edit',
  negotiation: { id: string; title: string; description: string; version: number } | null,
  idempotencyKey: string,
): NegotiationFormVm {
  const isEdit = mode === 'edit' && negotiation !== null;
  return {
    mode: isEdit ? 'edit' : 'create',
    title: isEdit ? '编辑议价会话' : '新建议价会话',
    action: isEdit ? `/negotiations/${negotiation.id}` : '/negotiations',
    cancelHref: isEdit ? `/negotiations/${negotiation.id}` : '/negotiations',
    idempotencyKey,
    expectedVersion: isEdit ? negotiation.version : null,
    fields: [
      { name: 'title', label: '议价标题', type: 'text', required: true, maxLength: 200, value: negotiation?.title ?? '', readOnly: false, placeholder: '例如：检验试剂年度采购议价' },
      { name: 'description', label: '议价说明', type: 'textarea', required: false, maxLength: 5000, value: negotiation?.description ?? '', readOnly: false, placeholder: '议价背景、范围与规则说明' },
    ],
  };
}

export interface DetailVmInputs {
  readonly detail: NegotiationDetailView;
  readonly currentUserId: string;
  readonly livekitUrl: string;
  readonly supplierOptions: ReadonlyArray<{ id: string; name: string }>;
}

export function buildNegotiationDetailVm(input: DetailVmInputs): NegotiationDetailVm {
  const d = input.detail;
  const n = d.negotiation;
  const viewer = d.viewer;
  const version = n.version;
  const key = (action: string): string => `ssr-${n.id}-${input.currentUserId}-${action}-v${version}`;
  const readOnly = n.status === 'archived';

  const rounds: RoundVm[] = d.rounds.map((r) => ({
    ...r,
    openedAtText: formatDateTime(r.openedAt),
    closedAtText: formatDateTime(r.closedAt),
    statusLabel: r.status === 'open' ? '开放中' : '已关闭',
    statusTone: r.status === 'open' ? 'ok' : 'muted',
  }));

  const quotes: QuoteVm[] = d.quotes.map((q) => ({
    ...q,
    amountText: q.amount,
    createdAtText: formatDateTime(q.createdAt),
    canReturn: !readOnly && viewer.canHost && n.status === 'open' && q.status === 'submitted',
    statusTone: quoteStatusTone(q.status),
    returnKey: `ssr-${n.id}-${input.currentUserId}-quote-return-${q.id}-v${q.version}`,
  }));

  const logs: LogVm[] = d.logs.map((l) => ({
    ...l,
    actionLabel: logActionLabel(l.action),
    createdAtText: formatDateTime(l.createdAt),
    visibilityLabel: l.visibility === 'internal' ? '内部' : '公开',
  }));

  const signoffs: SignoffVm[] = d.signoffs.map((s) => ({
    ...s,
    createdAtText: formatDateTime(s.createdAt),
    isMine: s.signerId === input.currentUserId,
    decisionTone: signoffDecisionTone(s.decision),
  }));

  const participants: ParticipantVm[] = d.participants.map((p) => ({
    ...p,
    roleLabel: participantRoleLabel(p.role),
    statusTone: participantStatusTone(p.status),
    checkedInAtText: formatDateTime(p.checkedInAt),
    canAdmit: !readOnly && viewer.canHost && (p.status === 'waiting' || p.status === 'checked_in') && n.status !== 'signoff',
    canMute: !readOnly && viewer.canHost && (p.status === 'admitted' || p.status === 'waiting' || p.status === 'checked_in'),
    muteLabel: p.micMuted ? '解除静音' : '静音',
    muteValue: p.micMuted ? 'false' : 'true',
    admitKey: `ssr-${n.id}-${input.currentUserId}-admit-${p.userId}-v${version}`,
    muteKey: `ssr-${n.id}-${input.currentUserId}-mute-${p.userId}-${p.micMuted ? 'off' : 'on'}-v${version}`,
  }));

  const recordings: RecordingVm[] = d.recordings.map((r) => ({
    ...r,
    statusTone: recordingStatusTone(r.status),
    startedAtText: formatDateTime(r.startedAt),
    endedAtText: formatDateTime(r.endedAt),
    canStop: !readOnly && viewer.canHost && (r.status === 'pending' || r.status === 'active'),
    stopKey: `ssr-${n.id}-${input.currentUserId}-recording-stop-${r.id}-v${version}`,
  }));

  const activeRecording = d.recordings.some((r) => r.status === 'pending' || r.status === 'active');
  const supplierOptions: SelectOptionVm[] = input.supplierOptions.map((s) => ({
    value: s.id,
    label: s.name,
    selected: viewer.supplierId === s.id,
  }));

  const canRegister = !readOnly && (n.status === 'draft' || n.status === 'open' || n.status === 'paused');
  const canOpenRound = !readOnly && viewer.canHost && (n.status === 'draft' || n.status === 'open') && !n.roundOpen;
  const canCloseRound = !readOnly && viewer.canHost && n.status === 'open' && n.roundOpen;
  const canPause = !readOnly && viewer.canHost && n.status === 'open';
  const canResume = !readOnly && viewer.canHost && n.status === 'paused';
  const canEnd = !readOnly && viewer.canHost && (n.status === 'open' || n.status === 'paused');
  const canArchive = !readOnly && viewer.canArchive && n.status === 'signoff';
  const canQuote = !readOnly && viewer.canQuote && n.status === 'open' && n.roundOpen && (viewer.isSupplierScoped || supplierOptions.length > 0);
  const canSignoff = !readOnly && viewer.canSignoff && n.status === 'signoff';
  const canEdit = !readOnly && viewer.canEdit && n.status === 'draft';
  const canStartRecording = !readOnly && viewer.canHost && (n.status === 'open' || n.status === 'paused') && viewer.egressEnabled && !activeRecording;

  const readOnlyNotice = readOnly ? '该议价已归档，全部内容只读。' : '';
  const recordingNotice = !viewer.egressEnabled
    ? '录制不可用：服务端 Egress 未部署或未启用（不提供浏览器录屏降级）。'
    : activeRecording
      ? '录制进行中。'
      : '';
  const livekitNotice = viewer.livekitConfigured ? '' : '音视频服务未配置，当前为“仅信令议价”：报价、轮次、日志与会签可正常使用。';

  const signoffOptions: SelectOptionVm[] = [
    { value: 'agree', label: '同意', selected: false },
    { value: 'reject', label: '不同意', selected: false },
    { value: 'abstain', label: '弃权', selected: false },
  ];
  const registerRoleOptions: SelectOptionVm[] = [
    { value: 'member', label: '院内成员', selected: true },
    { value: 'supplier', label: '供应商代表', selected: false },
  ];

  return {
    negotiation: {
      ...n,
      statusTone: statusTone(n.status),
      createdAtText: formatDateTime(n.createdAt),
      updatedAtText: formatDateTime(n.updatedAt),
      pausedAtText: formatDateTime(n.pausedAt),
      endedAtText: formatDateTime(n.endedAt),
      archivedAtText: formatDateTime(n.archivedAt),
    },
    rounds,
    quotes,
    logs,
    signoffs,
    participants,
    recordings,
    viewer,
    readOnlyNotice,
    canEdit,
    canHost: !readOnly && viewer.canHost,
    canOpenRound,
    canCloseRound,
    canPause,
    canResume,
    canEnd,
    canArchive,
    canQuote,
    canSignoff,
    canRegister,
    canStartRecording,
    recordingNotice,
    livekitNotice,
    actionKey: {
      openRound: key('open-round'),
      closeRound: key('close-round'),
      pause: key('pause'),
      resume: key('resume'),
      end: key('end'),
      archive: key('archive'),
      quote: key('quote'),
      signoff: key('signoff'),
      register: key('register'),
      recordingStart: key('recording-start'),
    },
    quoteForm: {
      amount: '',
      note: '',
      supplierOptions,
      defaultSupplierId: viewer.supplierId ?? '',
      needSupplier: !viewer.isSupplierScoped && supplierOptions.length > 0,
    },
    signoffOptions,
    registerRoleOptions,
    supplierOptions,
    canSeeParticipants: true,
    canSeeSignoffs: !viewer.isSupplierScoped,
    canSeeRecordings: !viewer.isSupplierScoped,
    canSeeInternal: !viewer.isSupplierScoped,
    livekitUrl: input.livekitUrl,
    roomScript: '/public/js/negotiation-room.js',
    currentUserId: input.currentUserId,
  };
}
