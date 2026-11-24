import { Router } from "express";
import { z } from "zod";
import { CCCD_REGEX } from "@healthchain/shared/crypto";
import type { AppContext } from "../context";
import { requireAuth, requireRole } from "../middleware/auth";
import { parseParams, parseQuery } from "../middleware/validate";
import { notFound } from "../lib/httpError";
import { UuidSchema } from "../lib/hex";
import { hmacCccd } from "../lib/serverCrypto";
import { publicUserDto } from "../services/dto";
import { toDateOnly } from "../services/schemas";

export function directoryRouter(ctx: AppContext): Router {
  const router = Router();
  const auth = requireAuth(ctx);

  /** Danh bạ bác sĩ đang hành nghề (bệnh nhân chọn người nhận chia sẻ; cần khóa công khai để bọc DEK). */
  router.get("/directory/doctors", auth, async (req, res) => {
    const { facilityId } = parseQuery(req, z.object({ facilityId: UuidSchema.optional() }));
    const doctors = await ctx.prisma.user.findMany({
      where: { role: "DOCTOR", isActive: true, ...(facilityId ? { facilityId } : {}) },
      include: { facility: true },
      orderBy: { fullName: "asc" },
    });
    res.json({ items: doctors.map(publicUserDto) });
  });

  const patientDto = (p: {
    id: string;
    fullName: string;
    birthDate: Date | null;
    gender: string | null;
    patientDidHash: string | null;
    rsaPublicKey: string | null;
    walletAddress: string | null;
    onChainStatus: string | null;
  }) => ({
    id: p.id,
    fullName: p.fullName,
    birthDate: toDateOnly(p.birthDate),
    gender: p.gender,
    patientDidHash: p.patientDidHash,
    rsaPublicKey: p.rsaPublicKey,
    walletAddress: p.walletAddress,
    onChainStatus: p.onChainStatus,
  });

  /** Tra cứu bệnh nhân tại quầy bằng CCCD (so khớp HMAC — CCCD không được lưu dạng rõ). */
  router.get("/directory/patients/lookup", auth, requireRole("DOCTOR"), async (req, res) => {
    const { cccd } = parseQuery(req, z.object({ cccd: z.string().regex(CCCD_REGEX, { error: "Số CCCD phải gồm 12 chữ số" }) }));
    const patient = await ctx.prisma.user.findUnique({ where: { cccdHash: hmacCccd(ctx.config.secrets.cccdPepper, cccd) } });
    if (!patient || patient.role !== "PATIENT" || !patient.isActive) throw notFound("Không tìm thấy bệnh nhân.", "PATIENT_NOT_FOUND");
    res.json({ patient: patientDto(patient) });
  });

  /** Tra cứu bệnh nhân theo mã (quét QR của bệnh nhân). */
  router.get("/directory/patients/:id", auth, requireRole("DOCTOR"), async (req, res) => {
    const { id } = parseParams(req, z.object({ id: UuidSchema }));
    const patient = await ctx.prisma.user.findUnique({ where: { id } });
    if (!patient || patient.role !== "PATIENT" || !patient.isActive) throw notFound("Không tìm thấy bệnh nhân.", "PATIENT_NOT_FOUND");
    res.json({ patient: patientDto(patient) });
  });

  return router;
}
