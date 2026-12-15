import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { publicUser } from '../auth/auth.service';
import { hashPassword, isValidEmail, normalizeEmail, passwordProblem } from '../auth/password';
import { PrismaService } from '../prisma/prisma.service';

export interface CreateUserInput {
  name?: unknown;
  email?: unknown;
  password?: unknown;
}

export interface UpdateUserInput {
  name?: unknown;
  isActive?: unknown;
  password?: unknown;
}

function cleanName(n: unknown): string {
  const s = typeof n === 'string' ? n.replace(/\s+/g, ' ').trim() : '';
  if (s.length < 2) throw new BadRequestException('Nama minimal 2 karakter.');
  if (s.length > 100) throw new BadRequestException('Nama maksimal 100 karakter.');
  return s;
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async list() {
    const rows = await this.prisma.user.findMany({ orderBy: [{ isActive: 'desc' }, { name: 'asc' }] });
    return rows.map(publicUser);
  }

  async create(input: CreateUserInput) {
    const name = cleanName(input.name);
    const email = normalizeEmail(input.email);
    if (!isValidEmail(email)) throw new BadRequestException('Format email tidak valid.');
    const problem = passwordProblem(input.password);
    if (problem) throw new BadRequestException(problem);
    try {
      const u = await this.prisma.user.create({
        data: { name, email, passwordHash: await hashPassword(input.password as string) },
      });
      return publicUser(u);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException(`Email ${email} sudah terdaftar.`);
      }
      throw e;
    }
  }

  async update(actorId: number, id: number, input: UpdateUserInput) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException(`Pengguna #${id} tidak ditemukan.`);
    const data: Prisma.UserUpdateInput = {};
    let bumpToken = false;

    if (input.name !== undefined) data.name = cleanName(input.name);
    if (input.isActive !== undefined) {
      if (typeof input.isActive !== 'boolean') throw new BadRequestException('isActive harus true/false.');
      if (id === actorId && input.isActive === false) {
        throw new BadRequestException('Anda tidak dapat menonaktifkan akun Anda sendiri.');
      }
      data.isActive = input.isActive;
      if (!input.isActive) bumpToken = true;
    }
    if (input.password !== undefined) {
      const problem = passwordProblem(input.password);
      if (problem) throw new BadRequestException(problem);
      if (id === actorId) throw new BadRequestException('Untuk akun sendiri, gunakan menu Ganti password.');
      data.passwordHash = await hashPassword(input.password as string);
      bumpToken = true;
    }
    if (bumpToken) data.tokenVersion = { increment: 1 };
    const u = await this.prisma.user.update({ where: { id }, data });
    return publicUser(u);
  }
}
