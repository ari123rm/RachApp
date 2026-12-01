// src/types/index.ts

export interface UserProfile {
  id: string;
  name: string;
  nome?: string;
  email: string;
  phone: string;
  pix_key?: string;
  pix?: string;
  avatar_url?: string | null;
  phone_verified?: boolean;
  friend_code?: string | null;
  auto_accept_expenses?: boolean;
}

export interface Amigo {
  id: string;
  nome: string;
  name?: string;
  telefone: string;
  phone?: string;
  pix_key?: string;
  pix?: string;
  avatar_url?: string | null;
  cor: string;
  color?: string;
  favorito: boolean;
  is_favorite?: boolean;
  auto_accept_rule?: 'DEFAULT' | 'AUTO_ACCEPT' | 'MANUAL';
  divida?: string | number;
  dividaNumerica?: number;
  voceDeve?: string | number;
  voceDeveNumerico?: number;
  saldoLiquido?: number;
  pendingExpensesCount?: number;
  has_account?: boolean;
  is_registered?: boolean;
}

export interface Corrida {
  id: string;
  titulo: string;
  title?: string;
  valorTotal: number;
  total_amount?: number;
  selfAmountOwed?: number;
  selfAmountPaid?: number;
  data: string; // YYYY-MM-DD
  expense_date?: string;
  tag: string;
  groupId?: string | null;
  groupName?: string | null;
  paidByFriendId?: string | null;
  paidByName?: string | null;
  payerPhone?: string | null;
  payerPixKey?: string | null;
  participantesIds: string[];
  isPaied?: boolean;
  pagamentos?: Record<string, number>; // { amigoId: valorPago }
  valoresDevidos?: Record<string, number>; // { amigoId: valorDevido }
  selfReceiptUrl?: string | null;
  comprovantes?: Record<string, string>; // { amigoId: base64ReceiptUrl }
  isCreator?: boolean;
  createdByName?: string | null;
  created_by_user_id?: string | null;
  original_owner_id?: string | null;
  selfStatus?: 'PENDING' | 'ACCEPTED' | 'REJECTED';
  statusParticipantes?: Record<string, 'PENDING' | 'ACCEPTED' | 'REJECTED'>;
  recusados?: Array<{ id: string; nome: string; valor: number }>;
}

export interface Transferencia {
  fromId: string;
  fromName: string;
  fromPhone?: string | null;
  fromColor?: string;
  toId: string;
  toName: string;
  toPhone?: string | null;
  toPixKey?: string | null;
  toColor?: string;
  amount: number;
}

export interface MembroSaldo {
  friendId: string;
  name: string;
  phone?: string | null;
  pix_key?: string | null;
  avatar_url?: string | null;
  color: string;
  netBalance: number;
  owesYou: number;
  pendingCount: number;
  has_account?: boolean;
  is_registered?: boolean;
}

export interface Grupo {
  id: string;
  name: string;
  avatar_url?: string | null;
  invite_code?: string | null;
  created_by: string;
  created_at: string;
  members: {
    id?: string;
    user?: { id: string; name: string; pix_key?: string | null; phone?: string | null; avatar_url?: string | null } | null;
    friend?: {
      id: string;
      name: string;
      phone?: string | null;
      pix_key?: string | null;
      avatar_url?: string | null;
      color: string;
      has_account?: boolean;
      is_registered?: boolean;
    } | null;
  }[];
  expenses?: any[];
  _count?: {
    members: number;
    expenses: number;
  };
  userNetBalance?: number;
  memberBalances?: MembroSaldo[];
  transfers?: Transferencia[];
}

export interface SyncStatus {
  state: 'synced' | 'syncing' | 'offline' | 'pending';
  pendingCount: number;
  lastSyncedAt: string | null;
}

export interface AppNotification {
  id: string;
  user_id: string;
  type:
    | 'EXPENSE_ADDED'
    | 'EXPENSE_ACCEPTED'
    | 'EXPENSE_REJECTED'
    | 'PAYMENT_RECEIVED'
    | 'RECEIPT_UPLOADED'
    | 'GROUP_INVITE'
    | 'GROUP_INVITE_REJECTED'
    | 'GROUP_MEMBER_LEFT'
    | string;
  title: string;
  message: string;
  data?: Record<string, any> | null;
  read: boolean;
  read_at?: string | null;
  created_at: string;
}
