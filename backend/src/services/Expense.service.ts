// src/services/Expense.service.ts
import { prisma } from '../config/db';
import { normalizePhoneBackend, phonesMatch } from './Auth.service';
import { FriendService } from './Friend.service';
import { NotificationService } from './Notification.service';
import { emitToUser, notifySync } from './socket.service';

function stripFriendAvatar(f: any) {
  if (!f) return null;
  const { avatar_url, ...rest } = f;
  return rest;
}

function parseReceiptUrlsBackend(raw?: string | string[] | null): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw
      .flatMap((item) => parseReceiptUrlsBackend(item))
      .filter((u, idx, arr) => Boolean(u) && arr.indexOf(u) === idx);
  }
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return [];
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) =>
            typeof item === 'string'
              ? item.trim()
              : item?.url
              ? String(item.url).trim()
              : ''
          )
          .filter((u, idx, arr) => Boolean(u) && arr.indexOf(u) === idx);
      }
    } catch {
      // Fallback string única
    }
  }
  return [trimmed];
}

function mergeReceiptUrlsBackend(
  existingRaw?: string | string[] | null,
  incomingRaw?: string | string[] | null
): string | null {
  const clean = [
    ...parseReceiptUrlsBackend(existingRaw),
    ...parseReceiptUrlsBackend(incomingRaw),
  ].filter((u, idx, arr) => Boolean(u) && arr.indexOf(u) === idx);
  if (clean.length === 0) return null;
  if (clean.length === 1) return clean[0];
  return JSON.stringify(clean);
}

export interface Transfer {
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

export class ExpenseService {
  /**
   * Transforma uma despesa criada por outro usuário (onde userId foi incluído pelo telefone)
   * para a perspectiva de userId ("Você" passa a ser userId, e o criador passa a ser um Friend local de userId).
   */
  static async transformExpenseForUser(
    exp: any,
    userId: string,
    reverseContext: Awaited<ReturnType<typeof FriendService.syncReverseLinks>>
  ) {
    if (exp.user_id === userId) {
      return {
        ...exp,
        self_status: 'ACCEPTED',
        owner: stripFriendAvatar(exp.owner),
        paidByFriend: stripFriendAvatar(exp.paidByFriend),
        participants: Array.isArray(exp.participants)
          ? exp.participants.map((p: any) => ({
              ...p,
              status: p.status || 'ACCEPTED',
              friend: stripFriendAvatar(p.friend),
            }))
          : [],
        is_creator: true,
        created_by_user_id: exp.user_id,
        original_owner_id: exp.user_id,
      };
    }

    const { reverseFriendIds, ensureLocalFriendForOwner, myFriends } = reverseContext;
    const reverseSet = new Set(reverseFriendIds);

    const myPart = (exp.participants || []).find((p: any) => reverseSet.has(p.friend_id));
    const partsSum = (exp.participants || []).reduce(
      (acc: number, p: any) => acc + Number(p.amount_owed || 0),
      0
    );
    const rawSelfOwed =
      exp.self_amount_owed !== null && exp.self_amount_owed !== undefined
        ? Number(exp.self_amount_owed)
        : null;
    const ownerExcluded =
      Boolean(exp.paid_by_friend_id) &&
      ((rawSelfOwed !== null && rawSelfOwed <= 0.005) ||
        partsSum >= Number(exp.total_amount || 0) - 0.1);
    const totalPeople = Math.max(1, (exp.participants?.length || 0) + (ownerExcluded ? 0 : 1));
    const defaultShare = Number((Number(exp.total_amount || 0) / totalPeople).toFixed(2));

    const ownerUser =
      exp.owner ||
      (await prisma.user.findUnique({
        where: { id: exp.user_id },
        select: { id: true, name: true, phone: true, pix_key: true, avatar_url: true },
      }));
    const ownerLocalFriend = ownerUser
      ? await ensureLocalFriendForOwner(ownerUser)
      : { id: exp.user_id, name: 'Amigo', color: 'bg-emerald-500', phone: null, pix_key: null };

    const iAmPayer = Boolean(exp.paid_by_friend_id && reverseSet.has(exp.paid_by_friend_id));

    const myOwed = myPart ? Number(myPart.amount_owed) : 0;
    const myPaid = iAmPayer ? myOwed : myPart ? Number(myPart.amount_paid || 0) : 0;
    const myStatus = iAmPayer && !myPart ? 'ACCEPTED' : (myPart?.status || 'ACCEPTED');

    let transformedPaidByFriend: any = null;
    let transformedPaidByFriendId: string | null = null;

    if (!exp.paid_by_friend_id) {
      // O criador da despesa pagou -> na minha visão, esse amigo pagou
      transformedPaidByFriend = stripFriendAvatar(ownerLocalFriend);
      transformedPaidByFriendId = ownerLocalFriend.id;
    } else if (iAmPayer) {
      // Eu paguei -> na minha visão, paid_by_friend_id é null ("Você")
      transformedPaidByFriend = null;
      transformedPaidByFriendId = null;
    } else if (exp.paidByFriend) {
      // Um terceiro amigo pagou (sem duplicar no banco de dados)
      const localMatch = exp.paidByFriend.phone
        ? myFriends.find((mf) => mf.phone && phonesMatch(mf.phone, exp.paidByFriend.phone))
        : null;
      const thirdLocal = localMatch || {
        id: exp.paidByFriend.id,
        name: exp.paidByFriend.name,
        phone: exp.paidByFriend.phone,
        pix_key: exp.paidByFriend.pix_key,
        color: exp.paidByFriend.color || 'bg-sky-500',
      };
      transformedPaidByFriend = stripFriendAvatar(thirdLocal);
      transformedPaidByFriendId = thirdLocal.id;
    }

    const ownerOwed = ownerExcluded
      ? 0
      : rawSelfOwed !== null && rawSelfOwed > 0
      ? rawSelfOwed
      : defaultShare;
    const ownerPaid = !exp.paid_by_friend_id ? ownerOwed : Number(exp.self_amount_paid || 0);

    const transformedParticipants: any[] = ownerExcluded
      ? []
      : [
          {
            expense_id: exp.id,
            friend_id: ownerLocalFriend.id,
            amount_owed: ownerOwed,
            amount_paid: ownerPaid,
            receipt_url: !exp.paid_by_friend_id ? null : exp.self_receipt_url || null,
            status: 'ACCEPTED',
            friend: stripFriendAvatar(ownerLocalFriend),
          },
        ];

    for (const p of exp.participants || []) {
      if (reverseSet.has(p.friend_id)) continue;
      if (p.friend) {
        const localMatch = p.friend.phone
          ? myFriends.find((mf) => mf.phone && phonesMatch(mf.phone, p.friend.phone))
          : myFriends.find(
              (mf) => !mf.phone && mf.name.trim().toLowerCase() === p.friend.name.trim().toLowerCase()
            );
        const participantFriend =
          localMatch ||
          (await ensureLocalFriendForOwner({
            id: p.friend.id,
            name: p.friend.name,
            phone: p.friend.phone,
            pix_key: p.friend.pix_key,
            avatar_url: p.friend.avatar_url || null,
            color: p.friend.color || 'bg-sky-500',
          }));
        if (participantFriend.id !== ownerLocalFriend.id) {
          const isThisParticipantPayer = Boolean(
            exp.paid_by_friend_id && exp.paid_by_friend_id === p.friend_id
          );
          transformedParticipants.push({
            expense_id: exp.id,
            friend_id: participantFriend.id,
            amount_owed: Number(p.amount_owed),
            amount_paid: Number(p.amount_paid),
            receipt_url: isThisParticipantPayer ? null : p.receipt_url || null,
            status: p.status || 'ACCEPTED',
            friend: stripFriendAvatar(participantFriend),
          });
        }
      }
    }

    return {
      ...exp,
      owner: stripFriendAvatar(exp.owner),
      user_id: userId,
      original_owner_id: exp.user_id,
      created_by_user_id: exp.user_id,
      is_creator: false,
      paid_by_friend_id: transformedPaidByFriendId,
      paidByFriend: transformedPaidByFriend,
      self_amount_owed: myOwed,
      self_amount_paid: myPaid,
      self_receipt_url: iAmPayer ? null : myPart?.receipt_url || null,
      self_status: myStatus,
      participants: transformedParticipants,
    };
  }

  // 1. Listar todas as despesas do utilizador (próprias e compartilhadas por amigos via telefone)
  static async listExpenses(
    userId: string,
    existingReverseContext?: Awaited<ReturnType<typeof FriendService.syncReverseLinks>>
  ) {
    const reverseContext = existingReverseContext || (await FriendService.syncReverseLinks(userId));
    const { reverseFriendIds } = reverseContext;
    const reverseSet = new Set(reverseFriendIds);

    const expenses = await prisma.expense.findMany({
      where: {
        OR: [
          { user_id: userId },
          ...(reverseFriendIds.length > 0
            ? [
                { participants: { some: { friend_id: { in: reverseFriendIds } } } },
                { paid_by_friend_id: { in: reverseFriendIds } },
              ]
            : []),
        ],
      },
      include: {
        owner: {
          select: { id: true, name: true, phone: true, pix_key: true },
        },
        participants: {
          include: {
            friend: {
              select: { id: true, name: true, phone: true, pix_key: true, color: true },
            },
          },
        },
        group: {
          select: {
            id: true,
            name: true,
            created_by: true,
            members: {
              select: { user_id: true, friend_id: true, status: true },
            },
          },
        },
        paidByFriend: {
          select: { id: true, name: true, phone: true, pix_key: true, color: true },
        },
      },
      orderBy: { expense_date: 'desc' },
    });

    const filteredExpenses = expenses.filter((exp) => {
      if (exp.user_id === userId) return true;
      const myPart = (exp.participants || []).find((p) => reverseSet.has(p.friend_id));
      const iAmPayer = Boolean(exp.paid_by_friend_id && reverseSet.has(exp.paid_by_friend_id));
      if (myPart && (myPart as any).status === 'REJECTED') {
        return false;
      }
      const isDirectParticipantOrPayer = iAmPayer || Boolean(myPart);
      if (isDirectParticipantOrPayer) return true;
      if (!exp.group_id || !exp.group) return true;
      if (exp.group.created_by === userId) return true;
      return exp.group.members.some(
        (m) =>
          (m.user_id === userId || (m.friend_id && reverseSet.has(m.friend_id))) &&
          m.status === 'ACCEPTED'
      );
    });

    const transformed = [];
    for (const exp of filteredExpenses) {
      transformed.push(await this.transformExpenseForUser(exp, userId, reverseContext));
    }

    return transformed;
  }

  /**
   * Garante vínculo de amizade aceito, amigo reverso criado e envia payload instantâneo do racha via WebSocket
   */
  private static async ensureParticipantLink(
    creator: { id: string; name: string; phone: string | null; pix_key: string | null; avatar_url?: string | null },
    targetUser: { id: string; name: string; phone: string | null },
    rawExpenseForRealtime?: any,
    matchingFriendId?: string
  ) {
    try {
      const existingReq = await prisma.friendshipRequest.findFirst({
        where: {
          OR: [
            { sender_id: creator.id, receiver_id: targetUser.id },
            { sender_id: targetUser.id, receiver_id: creator.id },
          ],
        },
      });

      if (existingReq) {
        if (existingReq.status !== 'ACCEPTED') {
          await prisma.friendshipRequest.update({
            where: { id: existingReq.id },
            data: { status: 'ACCEPTED' },
          });
        }
      } else {
        await prisma.friendshipRequest.create({
          data: {
            sender_id: creator.id,
            receiver_id: targetUser.id,
            status: 'ACCEPTED',
          },
        });
      }

      const targetCtx = await FriendService.syncReverseLinks(targetUser.id);
      if (creator.phone) {
        await targetCtx.ensureLocalFriendForOwner(creator);
      }

      if (rawExpenseForRealtime) {
        if (matchingFriendId && !targetCtx.reverseFriendIds.includes(matchingFriendId)) {
          targetCtx.reverseFriendIds.push(matchingFriendId);
        }
        const transformedExp = await this.transformExpenseForUser(
          { ...rawExpenseForRealtime, owner: creator },
          targetUser.id,
          targetCtx
        );
        emitToUser(targetUser.id, 'sync:expense_upsert', {
          expense: transformedExp,
          friends: targetCtx.myFriends,
        });
      }
    } catch (err) {
      console.warn('Aviso ao garantir vínculo de participante:', err);
    }
  }

  // 2. Criar uma despesa e dividir os valores (suporta divisão igual, por % ou valor personalizado)
  static async createExpense(data: {
    id?: string;
    userId: string;
    groupId?: string | null;
    paidByFriendId?: string | null;
    title: string;
    tag?: string;
    totalAmount: number;
    expenseDate?: string | Date;
    participantIds: string[];
    pagamentos?: Record<string, number>;
    valoresDevidos?: Record<string, number>;
    selfAmountOwed?: number;
    friendsMeta?: Record<string, any>;
  }) {
    let canUseProvidedId = Boolean(data.id);
    if (data.id) {
      const existing = await prisma.expense.findUnique({ where: { id: data.id } });
      if (existing) {
        if (existing.user_id === data.userId) {
          return this.updateExpense(data.userId, data.id, data);
        }
        canUseProvidedId = false;
      }
    }

    let validGroupId: string | null = data.groupId || null;
    if (validGroupId) {
      const grpExists = await prisma.group.findUnique({
        where: { id: validGroupId },
        select: { id: true },
      });
      if (!grpExists) {
        validGroupId = null;
      }
    }

    let rawParticipantIds = Array.from(new Set(data.participantIds || []));

    // Se tiver groupId mas participantIds veio vazio, puxa os membros do grupo automaticamente
    if (rawParticipantIds.length === 0 && validGroupId) {
      const grpMembers = await prisma.groupMember.findMany({
        where: { group_id: validGroupId, friend_id: { not: null } },
      });
      rawParticipantIds = grpMembers
        .map((m) => m.friend_id!)
        .filter(Boolean);
    }

    const allReferencedIds = Array.from(
      new Set([...rawParticipantIds, ...(data.paidByFriendId ? [data.paidByFriendId] : [])])
    );
    const resolvedFriendsMap = await FriendService.resolveFriendIdsForUser(
      data.userId,
      allReferencedIds,
      data.friendsMeta
    );

    const remappedValoresDevidos: Record<string, number> = {};
    if (data.valoresDevidos) {
      for (const [k, v] of Object.entries(data.valoresDevidos)) {
        const mappedKey = resolvedFriendsMap.get(k) || k;
        remappedValoresDevidos[mappedKey] = Number(v);
      }
    }

    const remappedPagamentos: Record<string, number> = {};
    if (data.pagamentos) {
      for (const [k, v] of Object.entries(data.pagamentos)) {
        const mappedKey = resolvedFriendsMap.get(k) || k;
        remappedPagamentos[mappedKey] = Number(v);
      }
    }

    const userFriends = await prisma.friend.findMany({
      where: { user_id: data.userId },
    });
    const validFriendSet = new Set(userFriends.map((f) => f.id));

    const mappedParticipantIds = Array.from(
      new Set(rawParticipantIds.map((id) => resolvedFriendsMap.get(id) || id))
    );
    const uniqueParticipantIds = mappedParticipantIds.filter((id) => validFriendSet.has(id));
    if (uniqueParticipantIds.length === 0 && rawParticipantIds.length > 0 && userFriends.length === 1) {
      // Fallback caso o único amigo local tenha sido deduplicado com novo ID no servidor
      uniqueParticipantIds.push(userFriends[0].id);
    }

    if (uniqueParticipantIds.length === 0) {
      throw new Error('A despesa precisa ter pelo menos um participante.');
    }

    const parsedDate = data.expenseDate ? new Date(data.expenseDate) : new Date();
    const mappedPaidBy = data.paidByFriendId
      ? resolvedFriendsMap.get(data.paidByFriendId) || data.paidByFriendId
      : null;
    const paidByFriendId =
      mappedPaidBy && validFriendSet.has(mappedPaidBy)
        ? mappedPaidBy
        : null;

    const isCreatorNotParticipant =
      data.selfAmountOwed !== undefined &&
      Number(data.selfAmountOwed) <= 0.005 &&
      Boolean(paidByFriendId);

    if (isCreatorNotParticipant) {
      if (!validGroupId) {
        throw new Error('Só é possível criar um racha sem você dentro de um grupo do qual você participa.');
      }
      const reverseContext = await FriendService.syncReverseLinks(data.userId);
      const reverseSet = new Set(reverseContext.reverseFriendIds);
      const groupRecord = await prisma.group.findUnique({
        where: { id: validGroupId },
        select: {
          id: true,
          created_by: true,
          members: { select: { user_id: true, friend_id: true, status: true } },
        },
      });
      const isMemberOfGroup =
        Boolean(groupRecord) &&
        (groupRecord!.created_by === data.userId ||
          groupRecord!.members.some(
            (m) =>
              (m.user_id === data.userId || (m.friend_id && reverseSet.has(m.friend_id))) &&
              m.status === 'ACCEPTED'
          ));
      if (!isMemberOfGroup) {
        throw new Error('Só é possível criar um racha sem você dentro de um grupo do qual você participa.');
      }
      if (uniqueParticipantIds.length < 2) {
        throw new Error('Selecione pelo menos 2 participantes quando você não participa do racha.');
      }
    }

    const totalPeople = isCreatorNotParticipant
      ? uniqueParticipantIds.length
      : uniqueParticipantIds.length + 1;
    const defaultSplitAmount = Number((Number(data.totalAmount) / totalPeople).toFixed(2));
    const selfOwed = isCreatorNotParticipant
      ? 0
      : data.selfAmountOwed !== undefined
      ? Number(Number(data.selfAmountOwed).toFixed(2))
      : defaultSplitAmount;

    const [allUsers, creator] = await Promise.all([
      prisma.user.findMany({
        select: { id: true, name: true, phone: true, auto_accept_expenses: true },
      }),
      prisma.user.findUnique({
        where: { id: data.userId },
        select: { id: true, name: true, phone: true, pix_key: true, avatar_url: true },
      }),
    ]);

    const matchedTargetUserIds = Array.from(
      new Set(
        uniqueParticipantIds
          .map((friendId) => {
            const friendObj = userFriends.find((f) => f.id === friendId);
            const target = friendObj?.phone
              ? allUsers.find((u) => u.id !== data.userId && phonesMatch(u.phone, friendObj.phone))
              : null;
            return target?.id || null;
          })
          .filter((id): id is string => Boolean(id))
      )
    );

    const reverseFriendsForAutoAccept =
      matchedTargetUserIds.length > 0
        ? await prisma.friend.findMany({
            where: { user_id: { in: matchedTargetUserIds } },
            select: { user_id: true, phone: true, name: true, auto_accept_rule: true },
          })
        : [];

    const expense = await prisma.expense.create({
      data: {
        ...(canUseProvidedId && data.id ? { id: data.id } : {}),
        user_id: data.userId,
        group_id: validGroupId,
        paid_by_friend_id: paidByFriendId,
        title: data.title.trim(),
        tag: (data.tag || 'Uber').trim(),
        total_amount: Number(data.totalAmount),
        self_amount_owed: selfOwed,
        self_amount_paid: paidByFriendId ? 0 : selfOwed,
        expense_date: isNaN(parsedDate.getTime()) ? new Date() : parsedDate,
        participants: {
          create: uniqueParticipantIds.map((friendId) => {
            const owedForFriend =
              remappedValoresDevidos[friendId] !== undefined
                ? Number(Number(remappedValoresDevidos[friendId]).toFixed(2))
                : defaultSplitAmount;
            const isFriendPayer = paidByFriendId === friendId;
            const customPaid = remappedPagamentos[friendId];
            const amountPaid = isFriendPayer
              ? owedForFriend
              : customPaid !== undefined
              ? Math.min(owedForFriend, Number(customPaid))
              : 0;
            const friendObj = userFriends.find((f) => f.id === friendId);
            const targetUser = friendObj?.phone
              ? allUsers.find((u) => u.id !== data.userId && phonesMatch(u.phone, friendObj.phone))
              : null;
            const initialStatus = this.resolveInitialParticipantStatus(
              isFriendPayer,
              targetUser,
              creator,
              reverseFriendsForAutoAccept,
              isCreatorNotParticipant
            );
            return {
              friend_id: friendId,
              amount_owed: owedForFriend,
              amount_paid: amountPaid,
              status: initialStatus,
            } as any;
          }),
        },
      },
      include: {
        participants: {
          include: { friend: true },
        },
        group: { select: { id: true, name: true } },
        paidByFriend: true,
      },
    });

    // Vincula e notifica os participantes cadastrados no RachApp antes de retornar
    try {
      const creatorName = creator?.name || 'Um amigo';

      for (const p of expense.participants) {
        const friendPhone = p.friend?.phone;
        if (!friendPhone) continue;

        const targetUser = allUsers.find(
          (u) => u.id !== data.userId && phonesMatch(u.phone, friendPhone)
        );

        if (targetUser) {
          if (creator) {
            await this.ensureParticipantLink(creator, targetUser, expense, p.friend_id);
          }

          const isTargetPayer = expense.paid_by_friend_id === p.friend_id;
          const isPending = (p as any).status === 'PENDING';
          const isAutoAccepted = !isTargetPayer && !isPending;
          const amountOwedNum = Number(p.amount_owed);
          const formatted = amountOwedNum.toFixed(2).replace('.', ',');
          await NotificationService.createNotification({
            userId: targetUser.id,
            type: 'EXPENSE_ADDED',
            title: isPending
              ? 'Novo racha pendente de aceite'
              : isTargetPayer
              ? 'Novo racha registrado'
              : 'Novo racha aceito automaticamente',
            message: isTargetPayer
              ? isPending
                ? `${creatorName} registrou o racha "${expense.title}" no grupo com você como pagador (sua parte: R$ ${formatted}). Toque para aceitar ou recusar.`
                : `${creatorName} registrou o racha "${expense.title}" com você como pagador (sua parte: R$ ${formatted}).`
              : isAutoAccepted
              ? `${creatorName} adicionou você ao racha "${expense.title}" (sua parte: R$ ${formatted}). Aceito automaticamente conforme sua configuração.`
              : `${creatorName} adicionou você ao racha "${expense.title}" (sua parte: R$ ${formatted}). Toque para aceitar ou recusar.`,
            data: {
              expenseId: expense.id,
              groupId: expense.group_id,
              amount: amountOwedNum,
            },
          });
        }
      }
    } catch (err) {
      console.warn('Erro ao disparar notificações de nova despesa:', err);
    }

    return expense;
  }

  /**
   * Determina o status inicial de participação (ACCEPTED vs PENDING) para um usuário cadastrado (targetUser)
   * quando o criador (creator) o adiciona em um racha, respeitando:
   * 0. Se forcePendingForRegistered for true (ex: racha de grupo sem o criador), exige aceite manual ('PENDING') de todos os participantes cadastrados.
   * 1. A configuração específica por amigo (auto_accept_rule no registro Friend de targetUser que aponta para creator):
   *    - 'AUTO_ACCEPT' => ACCEPTED
   *    - 'MANUAL' => PENDING
   * 2. Caso seja 'DEFAULT' (ou ainda não exista o registro Friend reverso), usa a configuração geral de targetUser (targetUser.auto_accept_expenses):
   *    - true => ACCEPTED
   *    - false => PENDING
   */
  private static resolveInitialParticipantStatus(
    isFriendPayer: boolean,
    targetUser: { id: string; auto_accept_expenses?: boolean | null } | null | undefined,
    creatorUser: { id: string; name?: string | null; phone?: string | null } | null | undefined,
    targetUserFriendsOfCreator: Array<{
      user_id: string;
      phone?: string | null;
      name?: string | null;
      auto_accept_rule?: string | null;
    }>,
    forcePendingForRegistered = false
  ): 'ACCEPTED' | 'PENDING' {
    if (!targetUser) {
      return 'ACCEPTED';
    }
    if (forcePendingForRegistered) {
      return 'PENDING';
    }
    if (isFriendPayer) {
      return 'ACCEPTED';
    }

    const creatorFriendRecord = targetUserFriendsOfCreator.find((f) => {
      if (f.user_id !== targetUser.id) return false;
      if (creatorUser?.phone && f.phone && phonesMatch(f.phone, creatorUser.phone)) return true;
      if (
        !creatorUser?.phone &&
        creatorUser?.name &&
        f.name &&
        f.name.trim().toLowerCase() === creatorUser.name.trim().toLowerCase()
      ) {
        return true;
      }
      return false;
    });

    const perFriendRule = creatorFriendRecord?.auto_accept_rule || 'DEFAULT';
    if (perFriendRule === 'AUTO_ACCEPT') {
      return 'ACCEPTED';
    }
    if (perFriendRule === 'MANUAL') {
      return 'PENDING';
    }

    return targetUser.auto_accept_expenses ? 'ACCEPTED' : 'PENDING';
  }

  // 3. Editar/Atualizar uma despesa existente (suporta divisão personalizada)
  static async updateExpense(
    userId: string,
    expenseId: string,
    data: {
      title?: string;
      tag?: string;
      totalAmount?: number;
      expenseDate?: string | Date;
      groupId?: string | null;
      paidByFriendId?: string | null;
      participantIds?: string[];
      pagamentos?: Record<string, number>;
      valoresDevidos?: Record<string, number>;
      selfAmountOwed?: number;
      friendsMeta?: Record<string, any>;
    }
  ) {
    const reverseContext = await FriendService.syncReverseLinks(userId);
    const { reverseFriendIds } = reverseContext;

    const existing = await prisma.expense.findFirst({
      where: {
        id: expenseId,
        OR: [
          { user_id: userId },
          ...(reverseFriendIds.length > 0
            ? [
                { participants: { some: { friend_id: { in: reverseFriendIds } } } },
                { paid_by_friend_id: { in: reverseFriendIds } },
              ]
            : []),
        ],
      },
      include: {
        owner: { select: { id: true, name: true, phone: true, pix_key: true } },
        participants: { include: { friend: true } },
      },
    });

    if (!existing) {
      throw new Error('Racha não encontrado.');
    }

    if (existing.user_id !== userId) {
      throw new Error('Apenas o criador do racha pode editá-lo.');
    }

    const totalAmount =
      data.totalAmount !== undefined ? Number(data.totalAmount) : Number(existing.total_amount);

    const rawParticipantIds = data.participantIds
      ? Array.from(new Set(data.participantIds))
      : existing.participants.map((p) => p.friend_id);

    const rawPaidBy =
      data.paidByFriendId !== undefined ? data.paidByFriendId || null : existing.paid_by_friend_id;

    const allReferencedIds = Array.from(
      new Set([...rawParticipantIds, ...(rawPaidBy ? [rawPaidBy] : [])])
    );
    const resolvedFriendsMap = await FriendService.resolveFriendIdsForUser(
      userId,
      allReferencedIds,
      data.friendsMeta
    );

    const remappedValoresDevidos: Record<string, number> = {};
    if (data.valoresDevidos) {
      for (const [k, v] of Object.entries(data.valoresDevidos)) {
        const mappedKey = resolvedFriendsMap.get(k) || k;
        remappedValoresDevidos[mappedKey] = Number(v);
      }
    }

    const remappedPagamentos: Record<string, number> = {};
    if (data.pagamentos) {
      for (const [k, v] of Object.entries(data.pagamentos)) {
        const mappedKey = resolvedFriendsMap.get(k) || k;
        remappedPagamentos[mappedKey] = Number(v);
      }
    }

    const userFriends = await prisma.friend.findMany({
      where: { user_id: userId },
    });
    const validFriendSet = new Set(userFriends.map((f) => f.id));

    const mappedParticipantIds = Array.from(
      new Set(rawParticipantIds.map((id) => resolvedFriendsMap.get(id) || id))
    );
    const participantIds = mappedParticipantIds.filter((id) => validFriendSet.has(id));
    if (participantIds.length === 0) {
      throw new Error('A despesa precisa ter pelo menos um participante.');
    }

    let validGroupId: string | null | undefined = undefined;
    if (data.groupId !== undefined) {
      if (!data.groupId) {
        validGroupId = null;
      } else {
        const grpExists = await prisma.group.findUnique({
          where: { id: data.groupId },
          select: { id: true },
        });
        validGroupId = grpExists ? data.groupId : null;
      }
    }

    const mappedPaidBy = rawPaidBy ? resolvedFriendsMap.get(rawPaidBy) || rawPaidBy : null;
    const paidByFriendId = mappedPaidBy && validFriendSet.has(mappedPaidBy) ? mappedPaidBy : null;

    const effectiveGroupId = validGroupId !== undefined ? validGroupId : existing.group_id;
    const wasCreatorNotParticipant =
      Number(existing.self_amount_owed || 0) <= 0.005 && Boolean(existing.paid_by_friend_id);
    const isCreatorNotParticipant =
      data.selfAmountOwed !== undefined
        ? Number(data.selfAmountOwed) <= 0.005 && Boolean(paidByFriendId)
        : wasCreatorNotParticipant && Boolean(paidByFriendId);

    if (isCreatorNotParticipant) {
      if (!effectiveGroupId) {
        throw new Error('Só é possível criar um racha sem você dentro de um grupo do qual você participa.');
      }
      const reverseSet = new Set(reverseFriendIds);
      const groupRecord = await prisma.group.findUnique({
        where: { id: effectiveGroupId },
        select: {
          id: true,
          created_by: true,
          members: { select: { user_id: true, friend_id: true, status: true } },
        },
      });
      const isMemberOfGroup =
        Boolean(groupRecord) &&
        (groupRecord!.created_by === userId ||
          groupRecord!.members.some(
            (m) =>
              (m.user_id === userId || (m.friend_id && reverseSet.has(m.friend_id))) &&
              m.status === 'ACCEPTED'
          ));
      if (!isMemberOfGroup) {
        throw new Error('Só é possível criar um racha sem você dentro de um grupo do qual você participa.');
      }
      if (participantIds.length < 2) {
        throw new Error('Selecione pelo menos 2 participantes quando você não participa do racha.');
      }
    }

    const totalPeople = isCreatorNotParticipant ? participantIds.length : participantIds.length + 1;
    const defaultSplitAmount = Number((totalAmount / totalPeople).toFixed(2));
    const selfOwed = isCreatorNotParticipant
      ? 0
      : data.selfAmountOwed !== undefined
      ? Number(Number(data.selfAmountOwed).toFixed(2))
      : defaultSplitAmount;

    const existingPaidMap = new Map<string, number>();
    const existingReceiptMap = new Map<string, string | null>();
    const existingStatusMap = new Map<string, string>();
    existing.participants.forEach((p: any) => {
      existingPaidMap.set(p.friend_id, Number(p.amount_paid));
      existingReceiptMap.set(p.friend_id, p.receipt_url || null);
      existingStatusMap.set(p.friend_id, p.status || 'ACCEPTED');
    });

    const [allUsers, creator] = await Promise.all([
      prisma.user.findMany({
        select: { id: true, name: true, phone: true, auto_accept_expenses: true },
      }),
      prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, name: true, phone: true, pix_key: true, avatar_url: true },
      }),
    ]);

    const matchedTargetUserIds = Array.from(
      new Set(
        participantIds
          .map((friendId) => {
            const friendObj = userFriends.find((f) => f.id === friendId);
            const target = friendObj?.phone
              ? allUsers.find((u) => u.id !== userId && phonesMatch(u.phone, friendObj.phone))
              : null;
            return target?.id || null;
          })
          .filter((id): id is string => Boolean(id))
      )
    );

    const reverseFriendsForAutoAccept =
      matchedTargetUserIds.length > 0
        ? await prisma.friend.findMany({
            where: { user_id: { in: matchedTargetUserIds } },
            select: { user_id: true, phone: true, name: true, auto_accept_rule: true },
          })
        : [];

    const parsedDate = data.expenseDate ? new Date(data.expenseDate) : existing.expense_date;

    await prisma.expenseParticipant.deleteMany({
      where: { expense_id: expenseId },
    });

    const updated = await prisma.expense.update({
      where: { id: expenseId },
      data: {
        ...(data.title !== undefined ? { title: data.title.trim() } : {}),
        ...(data.tag !== undefined ? { tag: data.tag.trim() } : {}),
        ...(validGroupId !== undefined ? { group_id: validGroupId } : {}),
        paid_by_friend_id: paidByFriendId,
        total_amount: totalAmount,
        self_amount_owed: selfOwed,
        self_amount_paid: paidByFriendId ? (isCreatorNotParticipant ? 0 : Number(existing.self_amount_paid)) : selfOwed,
        expense_date: isNaN(parsedDate.getTime()) ? existing.expense_date : parsedDate,
        participants: {
          create: participantIds.map((friendId) => {
            const owedForFriend =
              remappedValoresDevidos[friendId] !== undefined
                ? Number(Number(remappedValoresDevidos[friendId]).toFixed(2))
                : defaultSplitAmount;
            const isFriendPayer = paidByFriendId === friendId;
            const prevPaid =
              remappedPagamentos[friendId] !== undefined
                ? Number(remappedPagamentos[friendId])
                : existingPaidMap.get(friendId) || 0;
            const amountPaid = isFriendPayer ? owedForFriend : Math.min(owedForFriend, prevPaid);
            const friendObj = userFriends.find((f) => f.id === friendId);
            const targetUser = friendObj?.phone
              ? allUsers.find((u) => u.id !== userId && phonesMatch(u.phone, friendObj.phone))
              : null;
            const prevStatus = existingStatusMap.get(friendId);
            const shouldForcePendingNow =
              !wasCreatorNotParticipant && isCreatorNotParticipant && Boolean(targetUser);
            const nextStatus = shouldForcePendingNow
              ? 'PENDING'
              : prevStatus
              ? prevStatus
              : this.resolveInitialParticipantStatus(
                  isFriendPayer,
                  targetUser,
                  creator,
                  reverseFriendsForAutoAccept,
                  isCreatorNotParticipant
                );
            return {
              friend_id: friendId,
              amount_owed: owedForFriend,
              amount_paid: amountPaid,
              receipt_url: existingReceiptMap.get(friendId) || null,
              status: nextStatus,
            } as any;
          }),
        },
      },
      include: {
        participants: {
          include: { friend: true },
        },
        group: { select: { id: true, name: true } },
        paidByFriend: true,
      },
    });

    try {
      const creatorName = creator?.name || 'Um amigo';
      for (const p of updated.participants) {
        const friendPhone = p.friend?.phone;
        if (!friendPhone) continue;
        const targetUser = allUsers.find(
          (u) => u.id !== userId && phonesMatch(u.phone, friendPhone)
        );
        if (targetUser) {
          if (creator) {
            await this.ensureParticipantLink(creator, targetUser, updated, p.friend_id);
          }
          const isNewParticipant = !existingStatusMap.has(p.friend_id);
          const switchedToPending =
            !wasCreatorNotParticipant && isCreatorNotParticipant && (p as any).status === 'PENDING';
          const isNewPending = (isNewParticipant || switchedToPending) && (p as any).status === 'PENDING';
          const isTargetPayer = updated.paid_by_friend_id === p.friend_id;
          const isNewAutoAccepted =
            isNewParticipant &&
            !isTargetPayer &&
            (p as any).status === 'ACCEPTED';
          if (isNewPending || isNewAutoAccepted) {
            const formatted = Number(p.amount_owed).toFixed(2).replace('.', ',');
            await NotificationService.createNotification({
              userId: targetUser.id,
              type: 'EXPENSE_ADDED',
              title: isNewAutoAccepted
                ? 'Novo racha aceito automaticamente'
                : 'Novo racha pendente de aceite',
              message: isNewAutoAccepted
                ? `${creatorName} adicionou você ao racha "${updated.title}" (sua parte: R$ ${formatted}). Aceito automaticamente conforme sua configuração.`
                : isTargetPayer
                ? `${creatorName} registrou o racha "${updated.title}" no grupo com você como pagador (sua parte: R$ ${formatted}). Toque para aceitar ou recusar.`
                : `${creatorName} adicionou você ao racha "${updated.title}" (sua parte: R$ ${formatted}). Toque para aceitar ou recusar.`,
              data: {
                expenseId: updated.id,
                groupId: updated.group_id,
                amount: Number(p.amount_owed),
              },
            });
          } else {
            notifySync(targetUser.id, 'EXPENSE_UPDATED');
          }
        }
      }
    } catch (err) {
      console.warn('Erro ao notificar participantes na edição de racha:', err);
    }

    return updated;
  }

  // 3.1 Aceitar participação em um racha
  static async acceptExpense(userId: string, expenseId: string) {
    const reverseContext = await FriendService.syncReverseLinks(userId);
    const { reverseFriendIds, currentUser } = reverseContext;

    const expense: any = await prisma.expense.findUnique({
      where: { id: expenseId },
      include: {
        owner: { select: { id: true, name: true, phone: true } },
        participants: { include: { friend: true } },
      },
    });

    if (!expense) {
      throw new Error('Racha não encontrado.');
    }

    if (expense.user_id === userId) {
      return { message: 'Você é o criador deste racha.' };
    }

    const myPart = (expense.participants || []).find((p: any) =>
      reverseFriendIds.includes(p.friend_id)
    );

    if (!myPart) {
      throw new Error('Participação não encontrada neste racha.');
    }

    const wasAlreadyAccepted = myPart.status === 'ACCEPTED';

    await prisma.expenseParticipant.update({
      where: {
        expense_id_friend_id: {
          expense_id: expenseId,
          friend_id: myPart.friend_id,
        },
      },
      data: {
        status: 'ACCEPTED',
      } as any,
    });

    try {
      await NotificationService.markAsReadByExpense(userId, expenseId);
    } catch {
      // ignore
    }

    // Notifica o criador e sincroniza
    if (!wasAlreadyAccepted) {
      try {
        const acceptorName = currentUser?.name || myPart.friend?.name || 'Um participante';
        await NotificationService.createNotification({
          userId: expense.user_id,
          type: 'EXPENSE_ACCEPTED',
          title: 'Racha aceito',
          message: `${acceptorName} aceitou participar do racha "${expense.title}".`,
          data: {
            expenseId: expense.id,
            groupId: expense.group_id,
          },
        });
        await this.emitRealtimeExpenseToUser(expense.user_id, expense.id);

        const allUsers = await prisma.user.findMany({ select: { id: true, phone: true } });
        for (const p of expense.participants) {
          if (p.friend_id === myPart.friend_id || !p.friend?.phone) continue;
          const otherUser = allUsers.find(
            (u) => u.id !== userId && u.id !== expense.user_id && phonesMatch(u.phone, p.friend.phone)
          );
          if (otherUser) {
            await this.emitRealtimeExpenseToUser(otherUser.id, expense.id);
            notifySync(otherUser.id, 'EXPENSE_ACCEPTED');
          }
        }
      } catch (err) {
        console.warn('Erro ao notificar aceite de racha:', err);
      }
    }

    return { message: 'Racha aceito com sucesso!', expenseId };
  }

  // 3.2 Recusar participação em um racha (a parte fica pendente para o restante dos participantes, sem redistribuir)
  static async rejectExpense(userId: string, expenseId: string) {
    const reverseContext = await FriendService.syncReverseLinks(userId);
    const { reverseFriendIds, currentUser } = reverseContext;

    const expense: any = await prisma.expense.findUnique({
      where: { id: expenseId },
      include: {
        owner: { select: { id: true, name: true, phone: true } },
        paidByFriend: true,
        participants: { include: { friend: true } },
      },
    });

    if (!expense) {
      throw new Error('Racha não encontrado.');
    }

    if (expense.user_id === userId) {
      throw new Error('O criador do racha não pode recusá-lo; exclua ou edite o racha.');
    }

    const myPart = (expense.participants || []).find((p: any) =>
      reverseFriendIds.includes(p.friend_id)
    );

    if (!myPart) {
      throw new Error('Participação não encontrada neste racha.');
    }

    const iAmPayer = Boolean(
      expense.paid_by_friend_id && reverseFriendIds.includes(expense.paid_by_friend_id)
    );
    const isPendingInvite = myPart.status === 'PENDING';
    if (iAmPayer && !isPendingInvite) {
      throw new Error('Quem pagou o racha não possui parte pendente para recusar.');
    }

    const isAlreadySettled =
      Number(myPart.amount_paid || 0) >= Number(myPart.amount_owed || 0) - 0.01;

    if (!isPendingInvite && isAlreadySettled) {
      throw new Error('Não é possível recusar um racha que já foi quitado por você.');
    }

    if (myPart.status === 'REJECTED') {
      return { message: 'Racha já recusado anteriormente.', expenseId };
    }

    await prisma.expenseParticipant.update({
      where: {
        expense_id_friend_id: {
          expense_id: expenseId,
          friend_id: myPart.friend_id,
        },
      },
      data: {
        status: 'REJECTED',
      } as any,
    });

    try {
      await NotificationService.markAsReadByExpense(userId, expenseId);
    } catch {
      // ignore
    }

    try {
      const rejectorName = currentUser?.name || myPart.friend?.name || 'Um participante';
      const formattedShare = Number(myPart.amount_owed || 0)
        .toFixed(2)
        .replace('.', ',');

      await NotificationService.createNotification({
        userId: expense.user_id,
        type: 'EXPENSE_REJECTED',
        title: 'Participante recusou o racha',
        message: `${rejectorName} recusou o racha "${expense.title}". A parte de R$ ${formattedShare} ficou pendente para os demais participantes.`,
        data: {
          expenseId: expense.id,
          groupId: expense.group_id,
          amount: Number(myPart.amount_owed || 0),
        },
      });
      await this.emitRealtimeExpenseToUser(expense.user_id, expense.id);

      // Notifica outros participantes registrados (e credor/pagador, se distinto do criador)
      const allUsers = await prisma.user.findMany({ select: { id: true, phone: true } });
      const payerPhone = (expense as any).paidByFriend?.phone || null;
      const payerUser = payerPhone
        ? allUsers.find((u) => u.id !== userId && u.id !== expense.user_id && phonesMatch(u.phone, payerPhone))
        : null;

      if (payerUser) {
        await NotificationService.createNotification({
          userId: payerUser.id,
          type: 'EXPENSE_REJECTED',
          title: 'Participante recusou o racha',
          message: `${rejectorName} recusou o racha "${expense.title}". A parte de R$ ${formattedShare} ficou pendente para os demais participantes.`,
          data: {
            expenseId: expense.id,
            groupId: expense.group_id,
            amount: Number(myPart.amount_owed || 0),
          },
        });
        await this.emitRealtimeExpenseToUser(payerUser.id, expense.id);
      }

      for (const p of expense.participants) {
        if (p.friend_id === myPart.friend_id || !p.friend?.phone) continue;
        const otherUser = allUsers.find(
          (u) =>
            u.id !== userId &&
            u.id !== expense.user_id &&
            u.id !== payerUser?.id &&
            phonesMatch(u.phone, p.friend.phone)
        );
        if (otherUser) {
          await this.emitRealtimeExpenseToUser(otherUser.id, expense.id);
          notifySync(otherUser.id, 'EXPENSE_REJECTED');
        }
      }
    } catch (err) {
      console.warn('Erro ao notificar recusa de racha:', err);
    }

    return { message: 'Racha recusado. Sua parte ficou sinalizada como pendente no racha.', expenseId };
  }

  // 4. Excluir uma despesa
  static async deleteExpense(userId: string, expenseId: string) {
    const { reverseFriendIds } = await FriendService.syncReverseLinks(userId);
    const existing = await prisma.expense.findFirst({
      where: {
        id: expenseId,
        OR: [
          { user_id: userId },
          ...(reverseFriendIds.length > 0
            ? [
                { participants: { some: { friend_id: { in: reverseFriendIds } } } },
                { paid_by_friend_id: { in: reverseFriendIds } },
              ]
            : []),
        ],
      },
      include: {
        participants: {
          include: { friend: true },
        },
      },
    });
    if (!existing) throw new Error('Racha não encontrado.');

    if (existing.user_id !== userId) {
      throw new Error('Apenas o criador do racha pode excluí-lo.');
    }

    const participantPhones = existing.participants
      .map((p) => p.friend?.phone)
      .filter((ph): ph is string => Boolean(ph));

    await prisma.expense.delete({ where: { id: expenseId } });

    if (participantPhones.length > 0) {
      try {
        const allUsers = await prisma.user.findMany({
          select: { id: true, phone: true },
        });
        for (const ph of participantPhones) {
          const targetUser = allUsers.find(
            (u) => u.id !== userId && phonesMatch(u.phone, ph)
          );
          if (targetUser) {
            emitToUser(targetUser.id, 'sync:expense_deleted', { expenseId });
            notifySync(targetUser.id, 'EXPENSE_DELETED');
          }
        }
      } catch {
        // Ignora erro
      }
    }
  }

  static async emitRealtimeExpenseToUser(targetUserId: string, expenseId: string) {
    try {
      const freshExp = await prisma.expense.findUnique({
        where: { id: expenseId },
        include: {
          owner: { select: { id: true, name: true, phone: true, pix_key: true } },
          participants: { include: { friend: true } },
          group: { select: { id: true, name: true } },
          paidByFriend: true,
        },
      });
      if (!freshExp) return;
      const targetCtx = await FriendService.syncReverseLinks(targetUserId);
      const transformedExp = await this.transformExpenseForUser(freshExp, targetUserId, targetCtx);
      emitToUser(targetUserId, 'sync:expense_upsert', {
        expense: transformedExp,
        friends: targetCtx.myFriends,
      });
    } catch {
      // ignore
    }
  }

  // 5. Desfazer ou definir pagamento de um participante numa corrida específica
  // Regras:
  // - Quem pagou a conta ("lesado"/credor) pode confirmar ou desfazer o pagamento de qualquer participante sem precisar de comprovante.
  // - Quem criou o racha (mesmo não sendo o pagante) pode marcar outros participantes como pagos ou pendentes, mas NÃO pode voltar de pago para pendente quando há comprovante anexado.
  // - Quem deve (devedor) SÓ pode informar o pagamento da sua própria parte e MEDIANTE comprovante de pagamento (receiptUrl).
  static async setParticipantPayment(
    userId: string,
    expenseId: string,
    friendId: string,
    amountPaid?: number,
    receiptUrl?: string | null
  ) {
    const { reverseFriendIds, myFriends } = await FriendService.syncReverseLinks(userId);
    const expense: any = await prisma.expense.findFirst({
      where: {
        id: expenseId,
        OR: [
          { user_id: userId },
          ...(reverseFriendIds.length > 0
            ? [
                { participants: { some: { friend_id: { in: reverseFriendIds } } } },
                { paid_by_friend_id: { in: reverseFriendIds } },
              ]
            : []),
        ],
      },
      include: {
        owner: { select: { id: true, name: true, phone: true } },
        participants: { include: { friend: true } },
        paidByFriend: true,
      },
    });
    if (!expense) throw new Error('Racha não encontrado.');

    // Caso 1: A despesa foi criada pelo próprio userId
    if (expense.user_id === userId) {
      const userIsCreditor = !expense.paid_by_friend_id;

      if (friendId === 'self') {
        const totalParts = expense.participants.length + 1;
        const selfOwed =
          expense.self_amount_owed !== null && expense.self_amount_owed !== undefined && Number(expense.self_amount_owed) > 0
            ? Number(expense.self_amount_owed)
            : ((expense.participants || []).reduce((acc: number, p: any) => acc + Number(p.amount_owed || 0), 0) >= Number(expense.total_amount) - 0.1)
            ? 0
            : Number(expense.total_amount) / totalParts;
        const target =
          amountPaid !== undefined ? Math.min(selfOwed, Math.max(0, Number(amountPaid))) : 0;

        if (!userIsCreditor) {
          if (target <= 0) {
            throw new Error('Apenas quem pagou a conta pode desfazer o pagamento.');
          }
          if (!receiptUrl && !expense.self_receipt_url) {
            throw new Error('É obrigatório anexar o comprovante de pagamento para informar que pagou.');
          }
        }

        const mergedSelfReceipt =
          target <= 0 ? null : mergeReceiptUrlsBackend(expense.self_receipt_url, receiptUrl);

        const updatedSelf = await prisma.expense.update({
          where: { id: expenseId },
          data: {
            self_amount_paid: Number(target.toFixed(2)),
            self_receipt_url: mergedSelfReceipt,
          } as any,
        });

        if (expense.paidByFriend?.phone) {
          try {
            const allUsers = await prisma.user.findMany({ select: { id: true, phone: true } });
            const targetUser = allUsers.find(
              (u) => u.id !== userId && phonesMatch(u.phone, expense.paidByFriend.phone)
            );
            if (targetUser) {
              await this.emitRealtimeExpenseToUser(targetUser.id, expense.id);
              if (target > 0) {
                const payer = await prisma.user.findUnique({
                  where: { id: userId },
                  select: { name: true },
                });
                const payerName = payer?.name || 'Um amigo';
                const formatted = target.toFixed(2).replace('.', ',');
                const hasReceipt = !!(receiptUrl || expense.self_receipt_url);
                await NotificationService.createNotification({
                  userId: targetUser.id,
                  type: hasReceipt ? 'RECEIPT_UPLOADED' : 'PAYMENT_RECEIVED',
                  title: hasReceipt ? 'Comprovante recebido' : 'Pagamento recebido',
                  message: hasReceipt
                    ? `${payerName} enviou o comprovante de pagamento de R$ ${formatted} no racha "${expense.title}"`
                    : `${payerName} registrou o pagamento de R$ ${formatted} no racha "${expense.title}"`,
                  data: {
                    expenseId: expense.id,
                    amount: target,
                    receiptUrl: receiptUrl || expense.self_receipt_url || null,
                  },
                });
              } else {
                notifySync(targetUser.id, 'PAYMENT_UPDATED');
              }
            }
          } catch {
            // ignore
          }
        }

        return updatedSelf;
      }

      const resolvedPartMap = await FriendService.resolveFriendIdsForUser(userId, [friendId]);
      const resolvedFriendId = resolvedPartMap.get(friendId) || friendId;
      const localFriendTargetCase1 = myFriends.find(
        (f) => f.id === friendId || f.id === resolvedFriendId
      );
      const part =
        expense.participants.find(
          (p: any) =>
            p.friend_id === resolvedFriendId ||
            p.friend_id === friendId ||
            (localFriendTargetCase1 &&
              p.friend &&
              ((localFriendTargetCase1.phone &&
                p.friend.phone &&
                phonesMatch(p.friend.phone, localFriendTargetCase1.phone)) ||
                p.friend.name.trim().toLowerCase() ===
                  localFriendTargetCase1.name.trim().toLowerCase()))
        ) || (expense.participants.length === 1 ? expense.participants[0] : null);
      if (!part) throw new Error('Participante não encontrado neste racha.');

      const isTargetPayer = Boolean(
        !userIsCreditor &&
          expense.paid_by_friend_id &&
          (part.friend_id === expense.paid_by_friend_id ||
            (expense.paidByFriend?.phone &&
              part.friend?.phone &&
              phonesMatch(expense.paidByFriend.phone, part.friend.phone)))
      );
      if (isTargetPayer) {
        throw new Error('Não é possível alterar o status de pagamento de quem pagou a conta.');
      }

      const targetAmount =
        amountPaid !== undefined
          ? Math.min(Number(part.amount_owed), Math.max(0, Number(amountPaid)))
          : 0;

      const currentPaid = Number(part.amount_paid || 0);
      const hasAttachedReceipt = parseReceiptUrlsBackend(part.receipt_url).length > 0;
      if (!userIsCreditor && hasAttachedReceipt && targetAmount < currentPaid - 0.005) {
        throw new Error('Não é possível marcar como pendente um pagamento que possui comprovante anexado.');
      }

      const mergedPartReceipt =
        targetAmount <= 0 ? null : mergeReceiptUrlsBackend(part.receipt_url, receiptUrl);

      const updatedPart = await prisma.expenseParticipant.update({
        where: {
          expense_id_friend_id: {
            expense_id: expenseId,
            friend_id: part.friend_id,
          },
        },
        data: {
          amount_paid: Number(targetAmount.toFixed(2)),
          receipt_url: mergedPartReceipt,
        } as any,
      });

      const phonesToNotify = [
        part.friend?.phone,
        !userIsCreditor ? expense.paidByFriend?.phone : null,
        ...((expense.participants || []).map((p: any) => p.friend?.phone)),
      ].filter((phone): phone is string => Boolean(phone && String(phone).trim()));

      if (phonesToNotify.length > 0) {
        try {
          const allUsers = await prisma.user.findMany({ select: { id: true, phone: true } });
          const notifiedUserIds = new Set<string>();
          for (const phone of phonesToNotify) {
            const targetUser = allUsers.find(
              (u) => u.id !== userId && phonesMatch(u.phone, phone)
            );
            if (targetUser && !notifiedUserIds.has(targetUser.id)) {
              notifiedUserIds.add(targetUser.id);
              await this.emitRealtimeExpenseToUser(targetUser.id, expense.id);
              notifySync(targetUser.id, 'PAYMENT_UPDATED');
            }
          }
        } catch {
          // ignore
        }
      }

      return updatedPart;
    }

    // Caso 2: A despesa foi criada por outro usuário (exp.owner) e compartilhada com userId
    const iAmCreditor = Boolean(
      expense.paid_by_friend_id && reverseFriendIds.includes(expense.paid_by_friend_id)
    );
    const myPart = expense.participants.find((p: any) => reverseFriendIds.includes(p.friend_id));
    const localFriendTarget = myFriends.find((f) => f.id === friendId);
    const isTargetTheExpenseOwner =
      localFriendTarget &&
      expense.owner &&
      (phonesMatch(localFriendTarget.phone, expense.owner.phone) ||
        localFriendTarget.name.trim().toLowerCase() === expense.owner.name.trim().toLowerCase());

    // Se friendId === 'self' ou se o criador pagou (!expense.paid_by_friend_id) e estou quitando minha parte com ele
    if (friendId === 'self' || (!expense.paid_by_friend_id && isTargetTheExpenseOwner)) {
      if (!myPart) throw new Error('Participação não encontrada neste racha.');
      const targetAmount =
        amountPaid !== undefined
          ? Math.min(Number(myPart.amount_owed), Math.max(0, Number(amountPaid)))
          : 0;

      if (!iAmCreditor) {
        if (targetAmount <= 0) {
          throw new Error('Apenas quem pagou a conta pode desfazer o pagamento.');
        }
        if (!receiptUrl && !myPart.receipt_url) {
          throw new Error('É obrigatório anexar o comprovante de pagamento para informar que pagou.');
        }
      }

      const mergedMyPartReceipt =
        targetAmount <= 0 ? null : mergeReceiptUrlsBackend(myPart.receipt_url, receiptUrl);

      const updatedPart = await prisma.expenseParticipant.update({
        where: {
          expense_id_friend_id: {
            expense_id: expenseId,
            friend_id: myPart.friend_id,
          },
        },
        data: {
          amount_paid: Number(targetAmount.toFixed(2)),
          receipt_url: mergedMyPartReceipt,
        } as any,
      });

      // Notifica o credor (dono da despesa) sobre o pagamento
      if (expense.owner?.id) {
        await this.emitRealtimeExpenseToUser(expense.owner.id, expense.id);
        if (targetAmount > 0) {
          try {
            const payer = await prisma.user.findUnique({
              where: { id: userId },
              select: { name: true },
            });
            const payerName = payer?.name || 'Um amigo';
            const formatted = targetAmount.toFixed(2).replace('.', ',');
            const hasReceipt = !!(receiptUrl || myPart.receipt_url);
            await NotificationService.createNotification({
              userId: expense.owner.id,
              type: hasReceipt ? 'RECEIPT_UPLOADED' : 'PAYMENT_RECEIVED',
              title: hasReceipt ? 'Comprovante recebido' : 'Pagamento recebido',
              message: hasReceipt
                ? `${payerName} enviou o comprovante de pagamento de R$ ${formatted} no racha "${expense.title}"`
                : `${payerName} registrou o pagamento de R$ ${formatted} no racha "${expense.title}"`,
              data: {
                expenseId: expense.id,
                amount: targetAmount,
                receiptUrl: receiptUrl || myPart.receipt_url || null,
              },
            });
          } catch (err) {
            console.warn('Erro ao notificar dono sobre pagamento:', err);
          }
        } else {
          notifySync(expense.owner.id, 'PAYMENT_UPDATED');
        }
      }

      return updatedPart;
    }

    if (!iAmCreditor) {
      throw new Error('Apenas quem pagou a conta pode confirmar ou alterar o pagamento de outros participantes.');
    }

    // Se EU fui o pagador na despesa criada pelo meu amigo, e estou quitando a parte dele (owner)
    if (isTargetTheExpenseOwner) {
      const totalParts = expense.participants.length + 1;
      const ownerOwed =
        expense.self_amount_owed !== null && expense.self_amount_owed !== undefined && Number(expense.self_amount_owed) > 0
          ? Number(expense.self_amount_owed)
          : ((expense.participants || []).reduce((acc: number, p: any) => acc + Number(p.amount_owed || 0), 0) >= Number(expense.total_amount) - 0.1)
          ? 0
          : Number(expense.total_amount) / totalParts;
      const targetAmount =
        amountPaid !== undefined ? Math.min(ownerOwed, Math.max(0, Number(amountPaid))) : 0;

      const mergedOwnerReceipt =
        targetAmount <= 0 ? null : mergeReceiptUrlsBackend(expense.self_receipt_url, receiptUrl);

      const updatedOwnerExp = await prisma.expense.update({
        where: { id: expenseId },
        data: {
          self_amount_paid: Number(targetAmount.toFixed(2)),
          self_receipt_url: mergedOwnerReceipt,
        } as any,
      });

      if (expense.owner?.id) {
        await this.emitRealtimeExpenseToUser(expense.owner.id, expense.id);
        notifySync(expense.owner.id, 'PAYMENT_UPDATED');
      }

      return updatedOwnerExp;
    }

    // Caso seja um 3º participante (e eu sou o credor)
    const otherPart = expense.participants.find(
      (p: any) =>
        p.friend_id === friendId ||
        (localFriendTarget &&
          p.friend &&
          (phonesMatch(p.friend.phone, localFriendTarget.phone) ||
            p.friend.name.trim().toLowerCase() === localFriendTarget.name.trim().toLowerCase()))
    );
    if (!otherPart) throw new Error('Participante não encontrado neste racha.');

    const targetAmount =
      amountPaid !== undefined
        ? Math.min(Number(otherPart.amount_owed), Math.max(0, Number(amountPaid)))
        : 0;

    const mergedOtherReceipt =
      targetAmount <= 0 ? null : mergeReceiptUrlsBackend(otherPart.receipt_url, receiptUrl);

    const updatedOther = await prisma.expenseParticipant.update({
      where: {
        expense_id_friend_id: {
          expense_id: expenseId,
          friend_id: otherPart.friend_id,
        },
      },
      data: {
        amount_paid: Number(targetAmount.toFixed(2)),
        receipt_url: mergedOtherReceipt,
      } as any,
    });

    if (expense.owner?.id) {
      await this.emitRealtimeExpenseToUser(expense.owner.id, expense.id);
      notifySync(expense.owner.id, 'PAYMENT_UPDATED');
    }

    return updatedOther;
  }

  // 6. Calcular Saldos do Grupo e Otimizar Transferências Cruzadas
  static async calculateGroupBalances(
    groupId: string,
    userId?: string,
    existingReverseContext?: Awaited<ReturnType<typeof FriendService.syncReverseLinks>>
  ) {
    const group = await prisma.group.findUnique({
      where: { id: groupId },
      include: {
        owner: { select: { id: true, name: true, pix_key: true, phone: true, avatar_url: true } },
        members: {
          include: {
            friend: true,
            user: { select: { id: true, name: true, pix_key: true, phone: true, avatar_url: true } },
          },
        },
        expenses: {
          include: {
            owner: { select: { id: true, name: true, pix_key: true, phone: true, avatar_url: true } },
            participants: { include: { friend: true } },
            paidByFriend: true,
          },
        },
      },
    });

    if (!group) throw new Error('Grupo não encontrado.');

    const effectiveUserId = userId || group.created_by;
    const reverseContext =
      existingReverseContext && effectiveUserId === userId
        ? existingReverseContext
        : await FriendService.syncReverseLinks(effectiveUserId);
    const currentUser = reverseContext.currentUser;
    const ownerKey = `user:${effectiveUserId}`;

    const entityMeta: Record<
      string,
      { id: string; name: string; phone?: string | null; pix_key?: string | null; avatar_url?: string | null; color: string; isOwner?: boolean }
    > = {
      [ownerKey]: {
        id: effectiveUserId,
        name: currentUser?.name || group.owner?.name || 'Você',
        phone: currentUser?.phone || group.owner?.phone,
        pix_key: currentUser?.pix_key || group.owner?.pix_key,
        avatar_url: (currentUser as any)?.avatar_url || (group.owner as any)?.avatar_url || null,
        color: 'bg-[#2DD4BF]',
        isOwner: true,
      },
    };

    if (group.created_by !== effectiveUserId && group.owner) {
      const ownerLocal = await reverseContext.ensureLocalFriendForOwner(group.owner);
      entityMeta[ownerLocal.id] = {
        id: ownerLocal.id,
        name: ownerLocal.name,
        phone: ownerLocal.phone,
        pix_key: ownerLocal.pix_key,
        avatar_url: (ownerLocal as any).avatar_url || (group.owner as any).avatar_url || null,
        color: ownerLocal.color || 'bg-teal-500',
      };
    }

    const reverseSet = new Set(reverseContext.reverseFriendIds);

    for (const m of group.members) {
      const friendObj = m.friend;
      if (friendObj && !reverseSet.has(friendObj.id)) {
        const localMatch: any =
          group.created_by === effectiveUserId
            ? friendObj
            : (friendObj.phone
                ? reverseContext.myFriends.find((mf) => mf.phone && phonesMatch(mf.phone, friendObj.phone))
                : null) || friendObj;
        entityMeta[localMatch.id] = {
          id: localMatch.id,
          name: localMatch.name,
          phone: localMatch.phone,
          pix_key: localMatch.pix_key,
          avatar_url: localMatch.avatar_url || (friendObj as any).avatar_url || null,
          color: localMatch.color || 'bg-sky-500',
        };
      }
    }

    const netBalances: Record<string, number> = { [ownerKey]: 0 };
    const memberPendingCount: Record<string, number> = {};
    const memberOwesOwner: Record<string, number> = {};
    const pairwiseDebts: Record<string, Record<string, number>> = {};

    const addPairwiseDebt = (from: string, to: string, amount: number) => {
      if (!from || !to || from === to || amount <= 0.005) return;
      if (!pairwiseDebts[from]) pairwiseDebts[from] = {};
      pairwiseDebts[from][to] = (pairwiseDebts[from][to] || 0) + amount;
    };

    Object.keys(entityMeta).forEach((k) => {
      netBalances[k] = 0;
      memberPendingCount[k] = 0;
      memberOwesOwner[k] = 0;
    });

    for (const rawExp of group.expenses) {
      const exp = await this.transformExpenseForUser(rawExp, effectiveUserId, reverseContext);

      exp.participants.forEach((p: any) => {
        if (p.status === 'REJECTED') return;
        if (p.friend && !entityMeta[p.friend_id]) {
          entityMeta[p.friend_id] = {
            id: p.friend.id,
            name: p.friend.name,
            phone: p.friend.phone,
            pix_key: p.friend.pix_key,
            color: p.friend.color || 'bg-sky-500',
          };
          netBalances[p.friend_id] = 0;
          memberPendingCount[p.friend_id] = 0;
          memberOwesOwner[p.friend_id] = 0;
        }
      });

      const payerFriendId = exp.paid_by_friend_id;

      if (!payerFriendId) {
        if (exp.self_status === 'REJECTED') continue;
        exp.participants.forEach((part: any) => {
          if (part.status === 'REJECTED') return;
          const pending = Number(part.amount_owed) - Number(part.amount_paid);
          if (pending > 0.005) {
            netBalances[ownerKey] = (netBalances[ownerKey] || 0) + pending;
            netBalances[part.friend_id] = (netBalances[part.friend_id] || 0) - pending;
            memberPendingCount[part.friend_id] = (memberPendingCount[part.friend_id] || 0) + 1;
            addPairwiseDebt(part.friend_id, ownerKey, pending);
          }
        });
      } else {
        const payerPart = (exp.participants || []).find((p: any) => p.friend_id === payerFriendId);
        if (payerPart && payerPart.status === 'REJECTED') continue;
        if (exp.paidByFriend && !entityMeta[payerFriendId]) {
          entityMeta[payerFriendId] = {
            id: exp.paidByFriend.id,
            name: exp.paidByFriend.name,
            phone: exp.paidByFriend.phone,
            pix_key: exp.paidByFriend.pix_key,
            color: exp.paidByFriend.color || 'bg-purple-500',
          };
        }

        exp.participants.forEach((part: any) => {
          if (part.friend_id === payerFriendId || part.status === 'REJECTED') return;
          const pending = Number(part.amount_owed) - Number(part.amount_paid);
          if (pending > 0.005) {
            netBalances[payerFriendId] = (netBalances[payerFriendId] || 0) + pending;
            netBalances[part.friend_id] = (netBalances[part.friend_id] || 0) - pending;
            memberPendingCount[part.friend_id] = (memberPendingCount[part.friend_id] || 0) + 1;
            addPairwiseDebt(part.friend_id, payerFriendId, pending);
          }
        });

        const selfOwed =
          exp.self_amount_owed !== null && exp.self_amount_owed !== undefined && Number(exp.self_amount_owed) > 0
            ? Number(exp.self_amount_owed)
            : ((exp.participants || []).reduce((acc: number, p: any) => acc + Number(p.amount_owed || 0), 0) >= Number(exp.total_amount) - 0.1)
            ? 0
            : Number(exp.total_amount) / (exp.participants.length + 1);
        const selfPaid = Number(exp.self_amount_paid || 0);
        const selfPending = exp.self_status === 'REJECTED' ? 0 : selfOwed - selfPaid;

        if (selfPending > 0.005) {
          netBalances[payerFriendId] = (netBalances[payerFriendId] || 0) + selfPending;
          netBalances[ownerKey] = (netBalances[ownerKey] || 0) - selfPending;
          addPairwiseDebt(ownerKey, payerFriendId, selfPending);
        }
      }
    }

    // Calcula dívida líquida direta entre cada membro e Você
    for (const key of Object.keys(entityMeta)) {
      if (key === ownerKey) continue;
      const debtMemberToOwner = pairwiseDebts[key]?.[ownerKey] || 0;
      const debtOwnerToMember = pairwiseDebts[ownerKey]?.[key] || 0;
      memberOwesOwner[key] = Number((debtMemberToOwner - debtOwnerToMember).toFixed(2));
    }

    const transfers = this.calculateDirectTransfers(pairwiseDebts, entityMeta);

    const memberBalances = Object.entries(entityMeta)
      .filter(([key]) => key !== ownerKey)
      .map(([key, meta]) => ({
        friendId: meta.id,
        name: meta.name,
        phone: meta.phone,
        pix_key: meta.pix_key,
        avatar_url: meta.avatar_url || null,
        color: meta.color,
        netBalance: Number((netBalances[key] || 0).toFixed(2)),
        owesYou: Number((memberOwesOwner[key] || 0).toFixed(2)),
        pendingCount: memberPendingCount[key] || 0,
      }));

    return {
      userNetBalance: Number((netBalances[ownerKey] || 0).toFixed(2)),
      memberBalances,
      transfers,
    };
  }

  // 7. Cálculo de Rotas Diretas entre Membros do Grupo (Sem triangulações artificiais)
  private static calculateDirectTransfers(
    pairwiseDebts: Record<string, Record<string, number>>,
    entityMeta: Record<
      string,
      { id: string; name: string; phone?: string | null; pix_key?: string | null; color: string; isOwner?: boolean }
    >
  ): Transfer[] {
    const transfers: Transfer[] = [];
    const keys = Object.keys(entityMeta);

    for (let a = 0; a < keys.length; a++) {
      for (let b = a + 1; b < keys.length; b++) {
        const keyA = keys[a];
        const keyB = keys[b];

        const debtAtoB = pairwiseDebts[keyA]?.[keyB] || 0;
        const debtBtoA = pairwiseDebts[keyB]?.[keyA] || 0;
        const net = Number((debtAtoB - debtBtoA).toFixed(2));

        if (Math.abs(net) < 0.01) continue;

        const fromKey = net > 0 ? keyA : keyB;
        const toKey = net > 0 ? keyB : keyA;
        const amount = Math.abs(net);

        const fromMeta = entityMeta[fromKey] || { id: fromKey, name: 'Participante', color: 'bg-gray-600' };
        const toMeta = entityMeta[toKey] || { id: toKey, name: 'Credor', color: 'bg-teal-500' };

        transfers.push({
          fromId: fromMeta.id,
          fromName: fromMeta.isOwner ? 'Você' : fromMeta.name,
          fromPhone: fromMeta.phone,
          fromColor: fromMeta.color,
          toId: toMeta.id,
          toName: toMeta.isOwner ? 'Você' : toMeta.name,
          toPhone: toMeta.phone,
          toPixKey: toMeta.pix_key,
          toColor: toMeta.color,
          amount,
        });
      }
    }

    transfers.sort((t1, t2) => t2.amount - t1.amount);
    return transfers;
  }

  // 8. Registar o pagamento de um amigo e abater nas despesas mais antigas
  static async registerPayment(
    creditorId: string,
    rawDebtorFriendId: string,
    amount: number,
    groupId?: string,
    receiptUrl?: string | null,
    direction?: 'to_friend' | 'from_friend'
  ) {
    const resolvedDebtorMap = await FriendService.resolveFriendIdsForUser(creditorId, [
      rawDebtorFriendId,
    ]);
    const debtorFriendId = resolvedDebtorMap.get(rawDebtorFriendId) || rawDebtorFriendId;
    const allExpenses = await this.listExpenses(creditorId);
    const filtered = allExpenses
      .filter((e) => !groupId || e.group_id === groupId)
      .sort((a, b) => new Date(a.expense_date).getTime() - new Date(b.expense_date).getTime());

    let remainingAmount = Number(amount);

    // Calcula a compensação bilateral FIFO para dar baixa nas despesas realmente em aberto
    const filaAmigo: { id: string; restante: number }[] = [];
    const filaVoce: { id: string; restante: number }[] = [];
    let dividaBruta = 0;
    let voceDeveBruto = 0;

    for (const expense of filtered) {
      if (!expense.paid_by_friend_id) {
        const part = (expense.participants || []).find((p: any) => p.friend_id === debtorFriendId);
        if (part && part.status !== 'REJECTED') {
          const pending = Math.max(0, Number(part.amount_owed) - Number(part.amount_paid));
          dividaBruta += pending;
          filaAmigo.push({ id: expense.id, restante: pending });
        }
      } else if (expense.paid_by_friend_id === debtorFriendId && (expense as any).self_status !== 'REJECTED') {
        const totalParts = (expense.participants?.length || 0) + 1;
        const selfOwed =
          expense.self_amount_owed !== null && expense.self_amount_owed !== undefined && Number(expense.self_amount_owed) > 0
            ? Number(expense.self_amount_owed)
            : ((expense.participants || []).reduce((acc: number, p: any) => acc + Number(p.amount_owed || 0), 0) >= Number(expense.total_amount) - 0.1)
            ? 0
            : Number(expense.total_amount) / totalParts;
        const selfPaid = Number(expense.self_amount_paid || 0);
        const pending = Math.max(0, selfOwed - selfPaid);
        voceDeveBruto += pending;
        filaVoce.push({ id: expense.id, restante: pending });
      }
    }

    let iA = 0;
    let iV = 0;
    while (iA < filaAmigo.length && iV < filaVoce.length) {
      if (filaAmigo[iA].restante <= 0.005) { iA++; continue; }
      if (filaVoce[iV].restante <= 0.005) { iV++; continue; }
      const comp = Math.min(filaAmigo[iA].restante, filaVoce[iV].restante);
      filaAmigo[iA].restante = Number((filaAmigo[iA].restante - comp).toFixed(2));
      filaVoce[iV].restante = Number((filaVoce[iV].restante - comp).toFixed(2));
      if (filaAmigo[iA].restante <= 0.005) iA++;
      if (filaVoce[iV].restante <= 0.005) iV++;
    }

    const uncompAmigoMap = new Map(filaAmigo.map((x) => [x.id, x.restante]));
    const uncompVoceMap = new Map(filaVoce.map((x) => [x.id, x.restante]));

    let effectiveDirection = direction;
    if (!effectiveDirection) {
      effectiveDirection = voceDeveBruto > dividaBruta ? 'to_friend' : 'from_friend';
    }

    let updatedAny = false;
    let lastUpdatedExpenseId: string | null = null;

    if (effectiveDirection === 'to_friend') {
      // VOCÊ ESTÁ PAGANDO O AMIGO:
      // Abate nas despesas não compensadas em que o amigo pagou e Você devia para ele
      for (const expense of filtered) {
        if (remainingAmount <= 0.005) break;
        if (expense.paid_by_friend_id !== debtorFriendId) continue;

        const selfPaid = Number(expense.self_amount_paid || 0);
        const pending = uncompVoceMap.get(expense.id) ?? 0;

        if (pending > 0.005) {
          const amountToPayHere = Math.min(pending, remainingAmount);
          await this.setParticipantPayment(
            creditorId,
            expense.id,
            'self',
            Number((selfPaid + amountToPayHere).toFixed(2)),
            receiptUrl
          );
          updatedAny = true;
          lastUpdatedExpenseId = expense.id;
          remainingAmount -= amountToPayHere;
        }
      }

      if (receiptUrl && !updatedAny) {
        const lastFriendPaid = [...filtered]
          .reverse()
          .find((e) => e.paid_by_friend_id === debtorFriendId);
        if (lastFriendPaid) {
          await this.setParticipantPayment(
            creditorId,
            lastFriendPaid.id,
            'self',
            Number(lastFriendPaid.self_amount_paid || 0),
            receiptUrl
          );
          lastUpdatedExpenseId = lastFriendPaid.id;
        }
      }
    } else {
      // O AMIGO ESTÁ PAGANDO VOCÊ:
      // Abate nas despesas não compensadas em que Você pagou e o amigo devia para Você
      for (const expense of filtered) {
        if (remainingAmount <= 0.005) break;
        if (expense.paid_by_friend_id) continue;

        const part = (expense.participants || []).find((p: any) => p.friend_id === debtorFriendId);
        if (!part) continue;

        const paid = Number(part.amount_paid);
        const pending = uncompAmigoMap.get(expense.id) ?? 0;

        if (pending > 0.005) {
          const amountToPayHere = Math.min(pending, remainingAmount);
          await this.setParticipantPayment(
            creditorId,
            expense.id,
            debtorFriendId,
            Number((paid + amountToPayHere).toFixed(2)),
            receiptUrl
          );
          updatedAny = true;
          lastUpdatedExpenseId = expense.id;
          remainingAmount -= amountToPayHere;
        }
      }

      if (receiptUrl && !updatedAny) {
        const lastSelfPaid = [...filtered]
          .reverse()
          .find(
            (e) =>
              !e.paid_by_friend_id &&
              (e.participants || []).some((p: any) => p.friend_id === debtorFriendId)
          );
        if (lastSelfPaid) {
          const part = (lastSelfPaid.participants || []).find(
            (p: any) => p.friend_id === debtorFriendId
          );
          await this.setParticipantPayment(
            creditorId,
            lastSelfPaid.id,
            debtorFriendId,
            Number(part?.amount_paid || 0),
            receiptUrl
          );
          lastUpdatedExpenseId = lastSelfPaid.id;
        }
      }
    }

    // Dispara notificação e auto-sync para a outra ponta do pagamento antes de retornar
    try {
      const debtorFriend = await prisma.friend.findUnique({
        where: { id: debtorFriendId },
        select: { phone: true, name: true },
      });

      if (debtorFriend?.phone) {
        const allUsers = await prisma.user.findMany({
          select: { id: true, name: true, phone: true },
        });
        const targetUser = allUsers.find(
          (u) => u.id !== creditorId && phonesMatch(u.phone, debtorFriend.phone)
        );

        if (targetUser) {
          const payer = await prisma.user.findUnique({
            where: { id: creditorId },
            select: { name: true },
          });
          const payerName = payer?.name || 'Um amigo';
          const formatted = Number(amount).toFixed(2).replace('.', ',');

          if (effectiveDirection === 'to_friend') {
            // Creditor pagou o amigo (targetUser recebeu)
            const hasReceipt = !!receiptUrl;
            await NotificationService.createNotification({
              userId: targetUser.id,
              type: hasReceipt ? 'RECEIPT_UPLOADED' : 'PAYMENT_RECEIVED',
              title: hasReceipt ? 'Comprovante recebido' : 'Pagamento recebido',
              message: hasReceipt
                ? `${payerName} enviou o comprovante de pagamento de R$ ${formatted} para você`
                : `${payerName} registrou um pagamento de R$ ${formatted} para você`,
              data: {
                amount: Number(amount),
                receiptUrl: receiptUrl || null,
                expenseId: lastUpdatedExpenseId || undefined,
              },
            });
          } else {
            // Creditor deu baixa no pagamento que o amigo fez
            notifySync(targetUser.id, 'PAYMENT_CONFIRMED');
          }
        }
      }
    } catch (err) {
      console.warn('Erro ao notificar no registerPayment:', err);
    }

    return { message: 'Pagamento registado e dívidas atualizadas com sucesso.' };
  }

  // 9. Resumo do Dashboard (Home)
  static async getDashboard(
    userId: string,
    existingReverseContext?: Awaited<ReturnType<typeof FriendService.syncReverseLinks>>,
    preloadedExpenses?: any[],
    preloadedFriends?: any[]
  ) {
    const reverseContext = existingReverseContext || (await FriendService.syncReverseLinks(userId));
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    const allExpenses = preloadedExpenses || (await this.listExpenses(userId, reverseContext));
    const totalGasto = allExpenses
      .filter(
        (e) =>
          new Date(e.expense_date) >= startOfMonth &&
          e.self_status !== 'REJECTED' &&
          (!e.paid_by_friend_id || Number(e.self_amount_owed || 0) > 0.005)
      )
      .reduce((acc, e) => acc + Number(e.total_amount || 0), 0);

    const friends =
      preloadedFriends || (await FriendService.getAll(userId, reverseContext, allExpenses));

    let totalAReceber = 0;
    let totalAPagar = 0;
    const amigosDevedores: any[] = [];

    friends.forEach((friend: any) => {
      const divida = Number(friend.divida || 0);
      const voceDeve = Number(friend.voceDeve || 0);
      const saldoLiquido = Number((divida - voceDeve).toFixed(2));

      if (saldoLiquido > 0.01) {
        totalAReceber += saldoLiquido;
      } else if (saldoLiquido < -0.01) {
        totalAPagar += Math.abs(saldoLiquido);
      }

      if (Math.abs(saldoLiquido) > 0.01) {
        amigosDevedores.push({
          ...friend,
          divida: saldoLiquido > 0.01 ? saldoLiquido : 0,
          voceDeve: saldoLiquido < -0.01 ? Math.abs(saldoLiquido) : 0,
          saldoLiquido,
        });
      }
    });

    const { reverseFriendIds } = reverseContext;
    const userGroups = await prisma.group.findMany({
      where: {
        OR: [
          { created_by: userId },
          { members: { some: { user_id: userId, status: 'ACCEPTED' } } },
          ...(reverseFriendIds.length > 0
            ? [{ members: { some: { friend_id: { in: reverseFriendIds }, status: 'ACCEPTED' } } }]
            : []),
        ],
      },
      select: {
        id: true,
        name: true,
        avatar_url: true,
        created_by: true,
        created_at: true,
      },
      orderBy: { created_at: 'desc' },
    });

    const gruposPendentes: any[] = [];
    for (const g of userGroups) {
      try {
        const bal = await this.calculateGroupBalances(g.id, userId, reverseContext);
        const userNet = Number(bal.userNetBalance || 0);
        const memberBalances = bal.memberBalances || [];

        const totalAReceberGrupo = memberBalances.reduce(
          (acc, m) => (m.owesYou > 0.01 ? acc + m.owesYou : acc),
          0
        );
        const totalAPagarGrupo = memberBalances.reduce(
          (acc, m) => (m.owesYou < -0.01 ? acc + Math.abs(m.owesYou) : acc),
          0
        );

        let saldoLiquido = Number(userNet.toFixed(2));
        if (Math.abs(saldoLiquido) <= 0.01) {
          if (totalAPagarGrupo > 0.01) {
            saldoLiquido = -Number(totalAPagarGrupo.toFixed(2));
          } else if (totalAReceberGrupo > 0.01) {
            saldoLiquido = Number(totalAReceberGrupo.toFixed(2));
          }
        }

        if (Math.abs(saldoLiquido) > 0.01) {
          gruposPendentes.push({
            ...g,
            nome: g.name,
            ...bal,
            divida: saldoLiquido > 0.01 ? saldoLiquido : 0,
            voceDeve: saldoLiquido < -0.01 ? Math.abs(saldoLiquido) : 0,
            saldoLiquido,
          });
        }
      } catch {
        // ignore
      }
    }

    return {
      totalGasto: Number(totalGasto.toFixed(2)),
      totalAReceber: Number(totalAReceber.toFixed(2)),
      totalAPagar: Number(totalAPagar.toFixed(2)),
      amigosDevedores,
      gruposPendentes,
    };
  }
}
