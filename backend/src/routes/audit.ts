import { Router } from "express";
import type { AppContext } from "../context";
import { authOf, requireAuth, requireRole } from "../middleware/auth";
import { effectiveEmergencyStatus } from "./emergency";

export function auditRouter(ctx: AppContext): Router {
  const router = Router();

  /** "Lịch sử ai đã mở hồ sơ của bạn" — đồng bộ từ sự kiện Blockchain + cảnh báo cấp cứu tức thì. */
  router.get("/audit/my", requireAuth(ctx), requireRole("PATIENT"), async (req, res) => {
    const me = authOf(req);
    if (!me.patientDidHash) {
      res.json({ items: [], emergencyAlerts: [] });
      return;
    }
    const logs = await ctx.prisma.auditLog.findMany({
      where: { patientDidHash: me.patientDidHash },
      orderBy: [{ timestamp: "desc" }, { id: "desc" }],
      take: 200,
    });
    const recordIds = [...new Set(logs.map((l) => l.recordId).filter((id): id is string => Boolean(id)))];
    const records = await ctx.prisma.healthRecord.findMany({
      where: { id: { in: recordIds } },
      select: { id: true, categoryBitmask: true, fhirResourceType: true, version: true },
    });
    const recordMap = new Map(records.map((r) => [r.id, r]));
    const emergencies = await ctx.prisma.emergencyRequest.findMany({
      where: { patientId: me.id, approvedAt: { not: null } },
      include: {
        facility: { select: { name: true } },
        requester: { select: { fullName: true } },
        approver: { select: { fullName: true } },
      },
      orderBy: { approvedAt: "desc" },
      take: 50,
    });
    res.json({
      items: logs.map((l) => ({
        id: l.id,
        accessType: l.accessType,
        accessorName: l.accessorName,
        facilityName: l.facilityName,
        timestamp: l.timestamp,
        record: l.recordId ? (recordMap.get(l.recordId) ?? { id: l.recordId }) : null,
        technical: { accessorAddress: l.accessorAddress, txHash: l.txHash, blockNumber: l.blockNumber },
      })),
      emergencyAlerts: emergencies.map((e) => ({
        id: e.id,
        status: effectiveEmergencyStatus(e),
        reason: e.reason,
        facilityName: e.facility.name,
        requesterName: e.requester.fullName,
        approverName: e.approver?.fullName ?? null,
        approvedAt: e.approvedAt,
        expiresAt: e.expiresAt,
        audited: e.audited,
      })),
    });
  });

  return router;
}
