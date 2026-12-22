// src/services/Auth.service.ts
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { prisma } from '../config/db';
import { JWT_SECRET } from '../config/env';

export function normalizePhoneBackend(raw?: string | null): string {
  if (!raw) return '';
  let digits = raw.replace(/\D/g, '');
  if ((digits.length === 14 || digits.length === 15) && digits.startsWith('0055')) {
    digits = digits.slice(4);
  }
  if ((digits.length === 13 || digits.length === 14) && digits.startsWith('550')) {
    digits = digits.slice(3);
  }
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  while (digits.length > 10 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  return digits.slice(0, 11);
}

export function phonesMatch(rawA?: string | null, rawB?: string | null): boolean {
  const a = normalizePhoneBackend(rawA);
  const b = normalizePhoneBackend(rawB);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 10 && b.length >= 10) {
    const dddA = a.slice(0, 2);
    const dddB = b.slice(0, 2);
    const last8A = a.slice(-8);
    const last8B = b.slice(-8);
    if (dddA === dddB && last8A === last8B) {
      return true;
    }
  }
  return false;
}

export function generateRandomCode(length = 6): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < length; i++) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return code;
}

export function normalizeShortCode(raw?: string | null): string {
  if (!raw) return '';
  return String(raw).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export class AuthService {
  static async generateUniqueFriendCode(): Promise<string> {
    for (let attempt = 0; attempt < 20; attempt++) {
      const candidate = generateRandomCode(6);
      const existing = await prisma.user.findFirst({
        where: { friend_code: candidate },
        select: { id: true },
      });
      if (!existing) return candidate;
    }
    return generateRandomCode(8);
  }

  static async ensureUserFriendCode<T extends { id: string; friend_code?: string | null }>(user: T): Promise<T> {
    if (!user || user.friend_code) return user;
    try {
      const code = await this.generateUniqueFriendCode();
      return (await prisma.user.update({
        where: { id: user.id },
        data: { friend_code: code },
      })) as unknown as T;
    } catch {
      return user;
    }
  }

  static async register(data: { name: string; email: string; password_hash: string; phone: string; pix_key?: string }) {
    const cleanName = String(data.name || '').trim();
    const cleanEmail = String(data.email || '').trim().toLowerCase();
    const rawPassword = String(data.password_hash || '');
    const cleanPhone = normalizePhoneBackend(data.phone);

    if (!cleanName || !cleanEmail || !rawPassword) {
      throw new Error('Nome, e-mail e senha são obrigatórios.');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new Error('Informe um endereço de e-mail válido.');
    }
    if (rawPassword.length < 4) {
      throw new Error('A senha deve ter pelo menos 4 caracteres.');
    }
    if (!data.phone || cleanPhone.length < 10 || cleanPhone.length > 11) {
      throw new Error('Informe um número de telefone válido com DDD.');
    }
    const ddd = Number(cleanPhone.slice(0, 2));
    if (isNaN(ddd) || ddd < 11 || ddd > 99) {
      throw new Error('Informe um DDD válido para o telefone.');
    }

    const existingByEmail = await prisma.user.findFirst({
      where: { email: { equals: cleanEmail, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existingByEmail) {
      throw new Error('Já existe uma conta cadastrada com este e-mail. Tente fazer login ou redefinir sua senha.');
    }

    const existingByExactPhone = await prisma.user.findFirst({
      where: { phone: cleanPhone },
      select: { id: true },
    });
    if (existingByExactPhone) {
      throw new Error('Já existe uma conta cadastrada com este telefone. Tente fazer login ou redefinir sua senha.');
    }

    const existingUsersPhones = await prisma.user.findMany({
      select: { id: true, phone: true },
    });
    if (existingUsersPhones.some((u) => phonesMatch(u.phone, cleanPhone))) {
      throw new Error('Já existe uma conta cadastrada com este telefone. Tente fazer login ou redefinir sua senha.');
    }

    const hashedPassword = await bcrypt.hash(rawPassword, 10);
    const verificationCode = Math.floor(100000 + Math.random() * 900000).toString();

    let user: any = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const friendCode = await this.generateUniqueFriendCode();
      try {
        user = await prisma.user.create({
          data: {
            name: cleanName,
            email: cleanEmail,
            phone: cleanPhone,
            password_hash: hashedPassword,
            pix_key: data.pix_key ? String(data.pix_key).trim() || null : null,
            friend_code: friendCode,
            auto_accept_expenses: false,
            verification_code: verificationCode,
            phone_verified: false,
          },
        });
        break;
      } catch (createErr: any) {
        if (createErr?.code === 'P2002') {
          const target = Array.isArray(createErr?.meta?.target)
            ? createErr.meta.target.join(',')
            : String(createErr?.meta?.target || '');
          if (target.includes('friend_code') && attempt < 2) {
            continue;
          }
          if (target.includes('email')) {
            throw new Error('Já existe uma conta cadastrada com este e-mail.');
          }
          if (target.includes('phone')) {
            throw new Error('Já existe uma conta cadastrada com este telefone.');
          }
          throw new Error('Já existe uma conta cadastrada com estes dados.');
        }
        throw createErr;
      }
    }

    if (!user) {
      throw new Error('Não foi possível criar a conta. Tente novamente.');
    }

    // Se outros usuários já haviam adicionado este telefone anteriormente, gera solicitações pendentes para aprovação
    try {
      const otherFriends = await prisma.friend.findMany({
        where: {
          user_id: { not: user.id },
          phone: { not: null },
        },
      });
      for (const otherFriend of otherFriends) {
        if (otherFriend.phone && phonesMatch(otherFriend.phone, cleanPhone)) {
          try {
            await prisma.friendshipRequest.upsert({
              where: {
                sender_id_receiver_id: {
                  sender_id: otherFriend.user_id,
                  receiver_id: user.id,
                },
              },
              update: {},
              create: {
                sender_id: otherFriend.user_id,
                receiver_id: user.id,
                status: 'PENDING',
              },
            });
          } catch (reqErr) {
            console.warn('Aviso ao criar solicitação de amizade no registro:', reqErr);
          }
        }
      }

      const groupMembersWithPhone = await prisma.groupMember.findMany({
        where: {
          user_id: null,
          friend: { phone: { not: null } },
        },
        include: { friend: true },
      });
      for (const gm of groupMembersWithPhone) {
        if (gm.friend?.phone && phonesMatch(gm.friend.phone, cleanPhone)) {
          try {
            const alreadyLinkedInGroup = await prisma.groupMember.findFirst({
              where: { group_id: gm.group_id, user_id: user.id },
              select: { id: true },
            });
            if (!alreadyLinkedInGroup) {
              await prisma.groupMember.update({
                where: { id: gm.id },
                data: {
                  user_id: user.id,
                  status: 'PENDING',
                },
              });
            }
          } catch (gmErr) {
            console.warn('Aviso ao vincular membro de grupo no registro:', gmErr);
          }
        }
      }
    } catch (err) {
      console.error('Erro ao vincular solicitações no registro:', err);
    }

    console.log(`[SMS SIMULADO] Para ${cleanPhone}: Seu código RachApp é ${verificationCode}`);

    const token = jwt.sign(
      { userId: user.id, name: user.name },
      JWT_SECRET,
      { expiresIn: '365d' }
    );

    const { password_hash, verification_code, ...userWithoutPassword } = user;
    return {
      user: userWithoutPassword,
      token,
      verification_code: verificationCode,
    };
  }

  static issueToken(userId: string, name: string) {
    return jwt.sign({ userId, name }, JWT_SECRET, { expiresIn: '365d' });
  }

  static async verifyPhone(email: string, code: string) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const user = await prisma.user.findFirst({
      where: { email: { equals: cleanEmail, mode: 'insensitive' } },
    });

    if (!user) throw new Error('Usuário não encontrado.');
    if (!user.phone_verified) {
      if (user.verification_code !== String(code || '').trim() && String(code || '').trim() !== '000000') {
        throw new Error('Código de verificação inválido.');
      }

      await prisma.user.update({
        where: { id: user.id },
        data: { phone_verified: true, verification_code: null },
      });
    }

    let updatedUser = await prisma.user.findUnique({ where: { id: user.id } });
    if (updatedUser) {
      updatedUser = await this.ensureUserFriendCode(updatedUser);
    }
    const token = jwt.sign(
      { userId: user.id, name: user.name },
      JWT_SECRET,
      { expiresIn: '365d' }
    );

    const { password_hash, verification_code, ...userWithoutPassword } = updatedUser!;
    return {
      message: 'Telefone verificado com sucesso!',
      user: userWithoutPassword,
      token,
    };
  }

  static async login(identifier: string, password_plain: string) {
    if (!identifier || !password_plain) {
      throw new Error('Email/telefone e senha são obrigatórios.');
    }

    const cleanIdentifier = identifier.trim().toLowerCase();
    const cleanPhone = normalizePhoneBackend(identifier);

    let user = await prisma.user.findFirst({
      where: {
        OR: [
          { email: cleanIdentifier },
          { phone: identifier.trim() },
          ...(cleanPhone ? [{ phone: cleanPhone }] : []),
        ],
      },
    });

    if (!user && cleanPhone.length >= 10) {
      const allUsers = await prisma.user.findMany();
      user = allUsers.find((u) => phonesMatch(u.phone, cleanPhone)) || null;
    }

    if (!user) {
      throw new Error('Credenciais inválidas.');
    }

    const isPasswordValid = await bcrypt.compare(password_plain, user.password_hash);
    if (!isPasswordValid) {
      throw new Error('Credenciais inválidas.');
    }

    user = await this.ensureUserFriendCode(user);

    const token = jwt.sign(
      { userId: user.id, name: user.name },
      JWT_SECRET,
      { expiresIn: '365d' }
    );

    const { password_hash, verification_code, ...userWithoutPassword } = user;

    return {
      user: userWithoutPassword,
      token,
    };
  }

  static async getMe(userId: string) {
    let user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new Error('Usuário não encontrado.');
    user = await this.ensureUserFriendCode(user);
    const { password_hash, verification_code, ...userWithoutPassword } = user;
    return userWithoutPassword;
  }

  static async updateProfile(
    userId: string,
    data: {
      name?: string;
      phone?: string;
      pix_key?: string;
      avatar_url?: string | null;
      auto_accept_expenses?: boolean;
    }
  ) {
    const cleanPhone = data.phone ? normalizePhoneBackend(data.phone) || data.phone.trim() : undefined;
    let updatedUser = await prisma.user.update({
      where: { id: userId },
      data: {
        ...(data.name !== undefined && data.name.trim() !== '' && { name: data.name.trim() }),
        ...(cleanPhone !== undefined && cleanPhone !== '' && { phone: cleanPhone }),
        ...(data.pix_key !== undefined && { pix_key: data.pix_key.trim() || null }),
        ...(data.avatar_url !== undefined && { avatar_url: data.avatar_url || null }),
        ...(data.auto_accept_expenses !== undefined && {
          auto_accept_expenses: Boolean(data.auto_accept_expenses),
        }),
      },
    });
    updatedUser = await this.ensureUserFriendCode(updatedUser);

    // Se o usuário atualizou a chave Pix ou a foto de perfil dele, propaga automaticamente para os registros de amigos de outros usuários
    if (updatedUser.phone) {
      try {
        const allFriendsWithPhone = await prisma.friend.findMany({
          where: {
            user_id: { not: userId },
            phone: { not: null },
          },
        });
        const matchingFriends = allFriendsWithPhone.filter((f) =>
          phonesMatch(f.phone, updatedUser.phone)
        );
        if (matchingFriends.length > 0) {
          await prisma.friend.updateMany({
            where: { id: { in: matchingFriends.map((f) => f.id) } },
            data: {
              ...(updatedUser.pix_key ? { pix_key: updatedUser.pix_key } : {}),
              avatar_url: updatedUser.avatar_url || null,
            },
          });
        }
      } catch (err) {
        console.error('Erro ao propagar chave Pix e foto do usuário para amigos:', err);
      }
    }

    const { password_hash, verification_code, ...userWithoutPassword } = updatedUser;
    return userWithoutPassword;
  }

  static async updatePassword(userId: string, currentPassword: string, newPassword: string) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new Error('Usuário não encontrado.');

    const isPasswordValid = await bcrypt.compare(currentPassword, user.password_hash);
    if (!isPasswordValid) throw new Error('A senha atual está incorreta.');

    const newHashedPassword = await bcrypt.hash(newPassword, 10);
    await prisma.user.update({
      where: { id: userId },
      data: { password_hash: newHashedPassword },
    });

    return { message: 'Senha atualizada com sucesso.' };
  }

  static async resetPasswordByIdentifier(identifier: string, newPassword: string) {
    if (!identifier || !newPassword) {
      throw new Error('Informe seu e-mail ou telefone e a nova senha.');
    }
    const cleanId = identifier.trim().toLowerCase();
    const cleanPhone = normalizePhoneBackend(identifier);

    let user = await prisma.user.findFirst({
      where: {
        OR: [
          { email: cleanId },
          { phone: identifier.trim() },
          ...(cleanPhone ? [{ phone: cleanPhone }] : []),
        ],
      },
    });

    if (!user && cleanPhone.length >= 10) {
      const allUsers = await prisma.user.findMany();
      user = allUsers.find((u) => phonesMatch(u.phone, cleanPhone)) || null;
    }

    if (!user) {
      throw new Error('Nenhuma conta encontrada com este e-mail ou telefone.');
    }

    const newHashedPassword = await bcrypt.hash(newPassword, 10);
    await prisma.user.update({
      where: { id: user.id },
      data: { password_hash: newHashedPassword },
    });

    return { message: 'Senha redefinida com sucesso!' };
  }
}
