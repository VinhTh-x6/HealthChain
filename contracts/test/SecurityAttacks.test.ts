import { expect } from "chai";
import { ethers, upgrades } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import { AccessMode, Category, OnChainRole } from "@healthchain/shared/constants";
import {
  ATTACKER_DID,
  FACILITY_A,
  FACILITY_B,
  ONE_DAY,
  ONE_HOUR,
  PATIENT_DID,
  dataHashOf,
  deadlineIn,
  deployRegistry,
  grantConsent,
  moveToStartOfNextDay,
  recordIdOf,
  registryFixture,
  signGrant,
  signRevoke,
} from "./helpers/fixtures";

const SECP256K1_N = BigInt("0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141");

/** Chuẩn bị tham số + chữ ký GrantConsent hợp lệ của bệnh nhân Nam cho BS B1. */
async function validGrant(ctx: Awaited<ReturnType<typeof registryFixture>>, categoryBitmask = Category.LAB_RESULT) {
  const { registry, patient, doctorB1 } = ctx;
  const expiresAt = BigInt((await time.latest()) + ONE_DAY);
  const deadline = await deadlineIn();
  const params = {
    patientDidHash: PATIENT_DID,
    patientSigner: patient.address,
    doctorWallet: doctorB1.address,
    categoryBitmask,
    expiresAt,
    deadline,
  };
  const signature = await signGrant(patient, registry, params);
  return { params, signature };
}

function submitGrant(
  ctx: Awaited<ReturnType<typeof registryFixture>>,
  p: { patientDidHash: string; patientSigner: string; doctorWallet: string; categoryBitmask: number; expiresAt: bigint; deadline: bigint },
  signature: string,
) {
  return ctx.registry
    .connect(ctx.relayer)
    .grantConsentWithSig(p.patientDidHash, p.patientSigner, p.doctorWallet, p.categoryBitmask, p.expiresAt, p.deadline, signature);
}

describe("SecurityAttacks — mô phỏng tấn công", function () {
  describe("Replay Attack (EIP-712 nonce + deadline + domain)", function () {
    it("dùng lại chữ ký GrantConsent lần 2 → InvalidSignature (nonce đã tiêu thụ)", async function () {
      const ctx = await loadFixture(registryFixture);
      const { params, signature } = await validGrant(ctx);
      await submitGrant(ctx, params, signature);
      await expect(submitGrant(ctx, params, signature)).to.be.revertedWithCustomError(ctx.registry, "InvalidSignature");
    });

    it("phát lại chữ ký GrantConsent cũ sau khi bệnh nhân đã thu hồi → bị chặn", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, relayer, patient, doctorB1 } = ctx;
      const { params, signature } = await validGrant(ctx);
      await submitGrant(ctx, params, signature);

      const deadline = await deadlineIn();
      const revokeSig = await signRevoke(patient, registry, {
        patientDidHash: PATIENT_DID,
        patientSigner: patient.address,
        doctorWallet: doctorB1.address,
        deadline,
      });
      await registry.connect(relayer).revokeConsentWithSig(PATIENT_DID, patient.address, doctorB1.address, deadline, revokeSig);

      // Bác sĩ B1 (hoặc relayer bị chiếm) cố mở lại quyền bằng chữ ký cấp quyền cũ.
      await expect(submitGrant(ctx, params, signature)).to.be.revertedWithCustomError(registry, "InvalidSignature");
      expect((await registry.hasAccess(PATIENT_DID, doctorB1.address, Category.LAB_RESULT))[0]).to.equal(false);
    });

    it("dùng lại chữ ký RevokeConsent → bị chặn", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, relayer, patient, doctorB1 } = ctx;
      await grantConsent(registry, relayer, patient, PATIENT_DID, doctorB1.address, Category.LAB_RESULT);
      const deadline = await deadlineIn();
      const sig = await signRevoke(patient, registry, {
        patientDidHash: PATIENT_DID,
        patientSigner: patient.address,
        doctorWallet: doctorB1.address,
        deadline,
      });
      await registry.connect(relayer).revokeConsentWithSig(PATIENT_DID, patient.address, doctorB1.address, deadline, sig);
      await grantConsent(registry, relayer, patient, PATIENT_DID, doctorB1.address, Category.LAB_RESULT);
      await expect(
        registry.connect(relayer).revokeConsentWithSig(PATIENT_DID, patient.address, doctorB1.address, deadline, sig),
      ).to.be.revertedWithCustomError(registry, "InvalidSignature");
      expect((await registry.hasAccess(PATIENT_DID, doctorB1.address, Category.LAB_RESULT))[0]).to.equal(true);
    });

    it("chữ ký hết hạn (deadline đã qua) → SignatureExpired", async function () {
      const ctx = await loadFixture(registryFixture);
      const { params, signature } = await validGrant(ctx);
      await time.increaseTo(params.deadline + 1n);
      await expect(submitGrant(ctx, params, signature))
        .to.be.revertedWithCustomError(ctx.registry, "SignatureExpired")
        .withArgs(params.deadline);
    });

    it("chữ ký cho proxy khác (verifyingContract khác) → không dùng chéo được", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, admin, relayer, patient } = ctx;
      const otherRegistry = await deployRegistry(admin, relayer);
      const { params } = await validGrant(ctx);
      const crossSig = await signGrant(patient, registry, params, { verifyingContract: await otherRegistry.getAddress() });
      await expect(submitGrant(ctx, params, crossSig)).to.be.revertedWithCustomError(registry, "InvalidSignature");
    });

    it("chữ ký cho chain khác (chainId khác) → không dùng chéo được", async function () {
      const ctx = await loadFixture(registryFixture);
      const { params } = await validGrant(ctx);
      const crossChainSig = await signGrant(ctx.patient, ctx.registry, params, { chainId: 1n });
      await expect(submitGrant(ctx, params, crossChainSig)).to.be.revertedWithCustomError(ctx.registry, "InvalidSignature");
    });

    it("chữ ký ký trước với nonce tương lai không dùng được ngay", async function () {
      const ctx = await loadFixture(registryFixture);
      const { params } = await validGrant(ctx);
      const futureSig = await signGrant(ctx.patient, ctx.registry, { ...params, nonce: 5n });
      await expect(submitGrant(ctx, params, futureSig)).to.be.revertedWithCustomError(ctx.registry, "InvalidSignature");
    });
  });

  describe("Giả mạo chữ ký & ràng buộc patientOwner", function () {
    it("kẻ xấu ký bằng ví mình nhưng khai patientSigner = ví bệnh nhân → InvalidSignature", async function () {
      const ctx = await loadFixture(registryFixture);
      const { params } = await validGrant(ctx);
      const forged = await signGrant(ctx.attacker, ctx.registry, params);
      await expect(submitGrant(ctx, params, forged)).to.be.revertedWithCustomError(ctx.registry, "InvalidSignature");
    });

    it("kẻ xấu dùng patientDidHash của Nam, ký & khai patientSigner = ví mình → NotPatientOwner", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, attacker, doctorB1 } = ctx;
      const expiresAt = BigInt((await time.latest()) + ONE_DAY);
      const deadline = await deadlineIn();
      const params = {
        patientDidHash: PATIENT_DID,
        patientSigner: attacker.address,
        doctorWallet: doctorB1.address,
        categoryBitmask: Category.LAB_RESULT | Category.IMAGING,
        expiresAt,
        deadline,
      };
      const sig = await signGrant(attacker, registry, params);
      await expect(submitGrant(ctx, params, sig))
        .to.be.revertedWithCustomError(registry, "NotPatientOwner")
        .withArgs(PATIENT_DID, attacker.address);
      expect((await registry.hasAccess(PATIENT_DID, doctorB1.address, Category.LAB_RESULT))[0]).to.equal(false);
    });

    it("kẻ xấu cũng không thể thu hồi quyền của bệnh nhân khác", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, relayer, patient, attacker, doctorB1 } = ctx;
      await grantConsent(registry, relayer, patient, PATIENT_DID, doctorB1.address, Category.LAB_RESULT);
      const deadline = await deadlineIn();
      const sig = await signRevoke(attacker, registry, {
        patientDidHash: PATIENT_DID,
        patientSigner: attacker.address,
        doctorWallet: doctorB1.address,
        deadline,
      });
      await expect(
        registry.connect(relayer).revokeConsentWithSig(PATIENT_DID, attacker.address, doctorB1.address, deadline, sig),
      ).to.be.revertedWithCustomError(registry, "NotPatientOwner");
    });

    it("sửa tham số sau khi ký (mở rộng bitmask / kéo dài hạn / đổi bác sĩ) → InvalidSignature", async function () {
      const ctx = await loadFixture(registryFixture);
      const { params, signature } = await validGrant(ctx, Category.LAB_RESULT);
      await expect(submitGrant(ctx, { ...params, categoryBitmask: 63 }, signature)).to.be.revertedWithCustomError(
        ctx.registry,
        "InvalidSignature",
      );
      await expect(submitGrant(ctx, { ...params, expiresAt: params.expiresAt + 365n * 86_400n }, signature)).to.be.revertedWithCustomError(
        ctx.registry,
        "InvalidSignature",
      );
      await expect(submitGrant(ctx, { ...params, doctorWallet: ctx.doctorB2.address }, signature)).to.be.revertedWithCustomError(
        ctx.registry,
        "InvalidSignature",
      );
    });

    it("chữ ký sai định dạng hoặc dạng malleable (s cao) → InvalidSignature", async function () {
      const ctx = await loadFixture(registryFixture);
      const { params, signature } = await validGrant(ctx);
      await expect(submitGrant(ctx, params, "0x1234")).to.be.revertedWithCustomError(ctx.registry, "InvalidSignature");
      await expect(submitGrant(ctx, params, ethers.ZeroHash + "00".repeat(33))).to.be.revertedWithCustomError(
        ctx.registry,
        "InvalidSignature",
      );

      const sig = ethers.Signature.from(signature);
      const highS = ethers.toBeHex(SECP256K1_N - BigInt(sig.s), 32);
      const flippedV = sig.v === 27 ? 28 : 27;
      const malleable = ethers.concat([sig.r, highS, ethers.toBeHex(flippedV, 1)]);
      await expect(submitGrant(ctx, params, malleable)).to.be.revertedWithCustomError(ctx.registry, "InvalidSignature");
      // Chữ ký gốc vẫn hợp lệ — malleable không "đốt" nonce.
      await expect(submitGrant(ctx, params, signature)).to.emit(ctx.registry, "ConsentGranted");
    });

    it("shred: bệnh nhân / Relayer / Sở Y tế / QTV viện khác không tiêu hủy được hồ sơ", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, relayer, doctorA1, attacker, patient, admin, facilityAdminB } = ctx;
      const recordId = recordIdOf("victim-record");
      await registry.connect(doctorA1).anchorSingleRecord(recordId, PATIENT_DID, dataHashOf("v"), ethers.ZeroHash, 2);
      for (const signer of [attacker, patient, relayer, admin, facilityAdminB]) {
        await expect(registry.connect(signer).shredRecord(recordId, FACILITY_A, ethers.id("x"))).to.be.revertedWithCustomError(
          registry,
          "Unauthorized",
        );
      }
      expect((await registry.records(recordId)).shredded).to.equal(false);
    });

    it("Sở Y tế (admin hệ thống) không thể chiếm ví ký của bệnh nhân để tự cấp quyền", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, admin, relayer, outsider } = ctx;
      // Không còn hàm xoay ví: khôi phục khóa là Shamir 2-of-3 phía client, cùng một ví.
      expect("recoverPatientWallet" in registry).to.equal(false);
      await expect(registry.connect(admin).registerPatient(PATIENT_DID, outsider.address)).to.be.revertedWithCustomError(
        registry,
        "AccessControlUnauthorizedAccount",
      );
      await expect(registry.connect(relayer).registerPatient(PATIENT_DID, outsider.address)).to.be.revertedWithCustomError(
        registry,
        "PatientAlreadyRegistered",
      );
      expect(await registry.patientOwner(PATIENT_DID)).to.equal(ctx.patient.address);
    });
  });

  describe("Bác sĩ bị thu hồi giấy phép / nghỉ việc / cơ sở bị đình chỉ", function () {
    it("revokeDoctor (Sở) vô hiệu tức thì consent còn hạn và quyền cấp cứu đang mở", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, relayer, patient, admin, doctorA1 } = ctx;
      await grantConsent(registry, relayer, patient, PATIENT_DID, doctorA1.address, Category.LAB_RESULT);
      await registry.connect(doctorA1).openEmergencyAccess(ethers.id("e"), PATIENT_DID, ethers.id("r"));
      expect((await registry.hasAccess(PATIENT_DID, doctorA1.address, Category.LAB_RESULT))[0]).to.equal(true);
      expect((await registry.hasAccess(PATIENT_DID, doctorA1.address, Category.EMERGENCY_SUMMARY))[0]).to.equal(true);

      await registry.connect(admin).revokeDoctor(doctorA1.address);
      expect(await registry.hasAccess(PATIENT_DID, doctorA1.address, Category.LAB_RESULT)).to.deep.equal([false, AccessMode.NONE]);
      expect(await registry.hasAccess(PATIENT_DID, doctorA1.address, Category.EMERGENCY_SUMMARY)).to.deep.equal([false, AccessMode.NONE]);
    });

    it("bác sĩ đã nghỉ việc không thể neo hồ sơ, mở/xác nhận cấp cứu, tự ghi log hay đăng ký bệnh nhân", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, facilityAdminA, doctorA1, doctorA2 } = ctx;
      await registry.connect(doctorA2).openEmergencyAccess(ethers.id("pending"), PATIENT_DID, ethers.id("r"));
      await registry.connect(facilityAdminA).endDoctorEmployment(doctorA1.address);

      await expect(
        registry.connect(doctorA1).anchorSingleRecord(recordIdOf("x"), PATIENT_DID, dataHashOf("x"), ethers.ZeroHash, 2),
      )
        .to.be.revertedWithCustomError(registry, "DoctorNotActive")
        .withArgs(doctorA1.address);
      await expect(
        registry.connect(doctorA1).openEmergencyAccess(ethers.id("e2"), PATIENT_DID, ethers.id("r")),
      ).to.be.revertedWithCustomError(registry, "DoctorNotActive");
      await expect(registry.connect(doctorA1).reviewEmergencyAccess(ethers.id("pending"), true, ethers.ZeroHash)).to.be.revertedWithCustomError(
        registry,
        "DoctorNotActive",
      );
      await expect(registry.connect(doctorA1).logAccess(ethers.ZeroHash, PATIENT_DID, doctorA1.address, 0)).to.be.revertedWithCustomError(
        registry,
        "Unauthorized",
      );
      await expect(
        registry.connect(doctorA1).registerPatient(ethers.id("new-did"), ethers.Wallet.createRandom().address),
      ).to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
    });

    it("không thể cấp consent mới cho bác sĩ bị thu hồi giấy phép; không ai đăng ký lại được", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, relayer, patient, admin, facilityAdminA, facilityAdminB, doctorB1 } = ctx;
      await registry.connect(admin).revokeDoctor(doctorB1.address);
      await expect(grantConsent(registry, relayer, patient, PATIENT_DID, doctorB1.address, Category.LAB_RESULT))
        .to.be.revertedWithCustomError(registry, "DoctorNotActive")
        .withArgs(doctorB1.address);
      for (const [signer, code] of [[facilityAdminB, FACILITY_B], [facilityAdminA, FACILITY_A]] as const) {
        await expect(registry.connect(signer).registerDoctor(code, doctorB1.address)).to.be.revertedWithCustomError(
          registry,
          "DoctorLicenseRevoked",
        );
      }
    });

    it("bác sĩ mở cấp cứu rồi nghỉ việc: quyền xem đóng ngay, trực lãnh đạo vẫn xác nhận/không xác nhận được để hậu kiểm", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, facilityAdminA, doctorA1, doctorA2 } = ctx;
      await registry.connect(doctorA1).openEmergencyAccess(ethers.id("e"), PATIENT_DID, ethers.id("r"));
      await registry.connect(facilityAdminA).endDoctorEmployment(doctorA1.address);
      expect((await registry.hasAccess(PATIENT_DID, doctorA1.address, Category.EMERGENCY_SUMMARY))[0]).to.equal(false);
      await expect(registry.connect(doctorA2).reviewEmergencyAccess(ethers.id("e"), false, ethers.id("note"))).to.emit(
        registry,
        "EmergencyAccessReviewed",
      );
    });

    it("đình chỉ cơ sở y tế → toàn bộ bác sĩ của cơ sở mất quyền", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, admin, relayer, patient, doctorB1 } = ctx;
      await grantConsent(registry, relayer, patient, PATIENT_DID, doctorB1.address, Category.LAB_RESULT);
      await registry.connect(admin).setFacilityStatus(FACILITY_B, false);
      expect((await registry.hasAccess(PATIENT_DID, doctorB1.address, Category.LAB_RESULT))[0]).to.equal(false);
      await expect(
        registry.connect(doctorB1).anchorSingleRecord(recordIdOf("x"), PATIENT_DID, dataHashOf("x"), ethers.ZeroHash, 2),
      ).to.be.revertedWithCustomError(registry, "DoctorNotActive");
    });

    it("ví được Sở Y tế cấp DOCTOR_ROLE trực tiếp (không qua registerDoctor) vẫn không có quyền", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, admin, outsider } = ctx;
      await registry.connect(admin).grantRole(OnChainRole.DOCTOR_ROLE, outsider.address);
      expect(await registry.isActiveDoctor(outsider.address)).to.equal(false);
      await expect(
        registry.connect(outsider).anchorSingleRecord(recordIdOf("x"), PATIENT_DID, dataHashOf("x"), ethers.ZeroHash, 2),
      ).to.be.revertedWithCustomError(registry, "DoctorNotActive");
    });
  });

  describe("Quyền hết hạn / đã thu hồi / sai danh mục", function () {
    it("quyền hết hạn không còn truy cập được", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, relayer, patient, doctorB1 } = ctx;
      await grantConsent(registry, relayer, patient, PATIENT_DID, doctorB1.address, Category.LAB_RESULT, ONE_HOUR);
      await time.increase(ONE_HOUR + 1);
      expect(await registry.hasAccess(PATIENT_DID, doctorB1.address, Category.LAB_RESULT)).to.deep.equal([false, AccessMode.NONE]);
    });

    it("quyền đã thu hồi không còn truy cập được; không thể thu hồi 2 lần", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, relayer, patient, doctorB1 } = ctx;
      await grantConsent(registry, relayer, patient, PATIENT_DID, doctorB1.address, Category.LAB_RESULT);
      const revoke = async () => {
        const deadline = await deadlineIn();
        const sig = await signRevoke(patient, registry, {
          patientDidHash: PATIENT_DID,
          patientSigner: patient.address,
          doctorWallet: doctorB1.address,
          deadline,
        });
        return registry.connect(relayer).revokeConsentWithSig(PATIENT_DID, patient.address, doctorB1.address, deadline, sig);
      };
      await revoke();
      expect((await registry.hasAccess(PATIENT_DID, doctorB1.address, Category.LAB_RESULT))[0]).to.equal(false);
      await expect(revoke()).to.be.revertedWithCustomError(registry, "ConsentNotActive");
    });

    it("bác sĩ được cấp 1 danh mục không đọc được danh mục khác hay bệnh nhân khác", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, relayer, patient, doctorB1, doctorB2 } = ctx;
      await grantConsent(registry, relayer, patient, PATIENT_DID, doctorB1.address, Category.LAB_RESULT);
      for (const bit of [Category.EMERGENCY_SUMMARY, Category.IMAGING, Category.PRESCRIPTION, Category.IMMUNIZATION, Category.GENERAL_EXAM]) {
        expect((await registry.hasAccess(PATIENT_DID, doctorB1.address, bit))[0]).to.equal(false);
      }
      expect((await registry.hasAccess(PATIENT_DID, doctorB1.address, Category.LAB_RESULT | Category.IMAGING))[0]).to.equal(false);
      expect((await registry.hasAccess(ATTACKER_DID, doctorB1.address, Category.LAB_RESULT))[0]).to.equal(false);
      expect((await registry.hasAccess(PATIENT_DID, doctorB2.address, Category.LAB_RESULT))[0]).to.equal(false);
    });
  });

  describe("Break-Glass: lạm dụng cơ chế cấp cứu", function () {
    it("bác sĩ tự xác nhận ca cấp cứu của chính mình → SelfReviewNotAllowed (chuyển Quản lý hậu kiểm)", async function () {
      const { registry, doctorA2 } = await loadFixture(registryFixture);
      await registry.connect(doctorA2).openEmergencyAccess(ethers.id("self"), PATIENT_DID, ethers.id("r"));
      await expect(registry.connect(doctorA2).reviewEmergencyAccess(ethers.id("self"), true, ethers.ZeroHash)).to.be.revertedWithCustomError(
        registry,
        "SelfReviewNotAllowed",
      );
      expect((await registry.emergencyRequests(ethers.id("self"))).reviewed).to.equal(false);
    });

    it("bác sĩ khác cơ sở y tế không được xác nhận → FacilityMismatch", async function () {
      const { registry, doctorA1, doctorB1 } = await loadFixture(registryFixture);
      await registry.connect(doctorA1).openEmergencyAccess(ethers.id("x"), PATIENT_DID, ethers.id("r"));
      await expect(registry.connect(doctorB1).reviewEmergencyAccess(ethers.id("x"), true, ethers.ZeroHash))
        .to.be.revertedWithCustomError(registry, "FacilityMismatch")
        .withArgs(FACILITY_A, FACILITY_B);
    });

    it("người ngoài / quản trị viên / relayer không được mở hoặc xác nhận cấp cứu", async function () {
      const { registry, doctorA1, outsider, facilityAdminA, relayer } = await loadFixture(registryFixture);
      await registry.connect(doctorA1).openEmergencyAccess(ethers.id("x"), PATIENT_DID, ethers.id("r"));
      for (const signer of [outsider, facilityAdminA, relayer]) {
        await expect(registry.connect(signer).reviewEmergencyAccess(ethers.id("x"), true, ethers.ZeroHash)).to.be.revertedWithCustomError(
          registry,
          "DoctorNotActive",
        );
        await expect(
          registry.connect(signer).openEmergencyAccess(ethers.id("y"), PATIENT_DID, ethers.id("r")),
        ).to.be.revertedWithCustomError(registry, "DoctorNotActive");
      }
    });

    it("không xác nhận 2 lần, không ghi đè requestId, không mở cho bệnh nhân chưa đăng ký", async function () {
      const { registry, doctorA1, doctorA2, doctorA3 } = await loadFixture(registryFixture);
      await registry.connect(doctorA1).openEmergencyAccess(ethers.id("a"), PATIENT_DID, ethers.id("r"));
      await registry.connect(doctorA2).reviewEmergencyAccess(ethers.id("a"), true, ethers.ZeroHash);
      await expect(registry.connect(doctorA2).reviewEmergencyAccess(ethers.id("a"), false, ethers.id("n"))).to.be.revertedWithCustomError(
        registry,
        "EmergencyAlreadyReviewed",
      );
      await expect(
        registry.connect(doctorA3).openEmergencyAccess(ethers.id("a"), PATIENT_DID, ethers.id("r")),
      ).to.be.revertedWithCustomError(registry, "EmergencyRequestExists");
      await expect(
        registry.connect(doctorA3).openEmergencyAccess(ethers.id("b"), ethers.id("unknown-did"), ethers.id("r")),
      ).to.be.revertedWithCustomError(registry, "PatientNotRegistered");
      await expect(registry.connect(doctorA2).reviewEmergencyAccess(ethers.id("missing"), true, ethers.ZeroHash)).to.be.revertedWithCustomError(
        registry,
        "EmergencyRequestNotFound",
      );
    });

    it("Break-Glass chỉ mở Gói sinh tồn, không mở các danh mục nhạy cảm khác", async function () {
      const { registry, doctorA1 } = await loadFixture(registryFixture);
      await registry.connect(doctorA1).openEmergencyAccess(ethers.id("e"), PATIENT_DID, ethers.id("r"));
      expect((await registry.hasAccess(PATIENT_DID, doctorA1.address, Category.EMERGENCY_SUMMARY))[0]).to.equal(true);
      for (const bits of [Category.LAB_RESULT, Category.IMAGING, Category.PRESCRIPTION, Category.EMERGENCY_SUMMARY | Category.LAB_RESULT, 63]) {
        expect(await registry.hasAccess(PATIENT_DID, doctorA1.address, bits)).to.deep.equal([false, AccessMode.NONE]);
      }
    });

    it("vượt Rate Limit: lần mở thứ 6 trong ngày bị chặn, sang ngày mới được reset", async function () {
      const { registry, doctorA1 } = await loadFixture(registryFixture);
      const start = await moveToStartOfNextDay();
      const day = BigInt(Math.floor(start / ONE_DAY));
      for (let i = 0; i < 5; i++) {
        await registry.connect(doctorA1).openEmergencyAccess(ethers.id(`req-${i}`), PATIENT_DID, ethers.id("r"));
      }
      expect(await registry.emergencyDailyCount(doctorA1.address, day)).to.equal(5n);
      await expect(registry.connect(doctorA1).openEmergencyAccess(ethers.id("req-6"), PATIENT_DID, ethers.id("r")))
        .to.be.revertedWithCustomError(registry, "RateLimitExceeded")
        .withArgs(doctorA1.address, day);

      await moveToStartOfNextDay();
      await expect(registry.connect(doctorA1).openEmergencyAccess(ethers.id("req-6"), PATIENT_DID, ethers.id("r"))).to.emit(
        registry,
        "EmergencyAccessOpened",
      );
    });

    it("hạn mức không áp lên người xác nhận: trực lãnh đạo vẫn xác nhận sau khi các bác sĩ đã dùng hết lượt", async function () {
      const { registry, doctorA1, doctorA2, doctorA3 } = await loadFixture(registryFixture);
      const start = await moveToStartOfNextDay();
      const day = BigInt(Math.floor(start / ONE_DAY));
      for (let i = 0; i < 5; i++) {
        await registry.connect(doctorA1).openEmergencyAccess(ethers.id(`a-${i}`), PATIENT_DID, ethers.id("r"));
        await registry.connect(doctorA2).reviewEmergencyAccess(ethers.id(`a-${i}`), true, ethers.ZeroHash);
      }
      await registry.connect(doctorA3).openEmergencyAccess(ethers.id("a-5"), PATIENT_DID, ethers.id("r"));
      await expect(registry.connect(doctorA2).reviewEmergencyAccess(ethers.id("a-5"), true, ethers.ZeroHash)).to.emit(
        registry,
        "EmergencyAccessReviewed",
      );
      expect(await registry.emergencyDailyCount(doctorA2.address, day)).to.equal(0n);
      // Người mở vẫn bị chặn ở lượt thứ 6.
      await expect(registry.connect(doctorA1).openEmergencyAccess(ethers.id("a-6"), PATIENT_DID, ethers.id("r")))
        .to.be.revertedWithCustomError(registry, "RateLimitExceeded")
        .withArgs(doctorA1.address, day);
    });
  });

  describe("Phân quyền quản trị & UUPS", function () {
    it("tài khoản trái phép không thể nâng cấp UUPS", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, attacker, relayer, facilityAdminA, doctorA1 } = ctx;
      const maliciousImpl = await (await ethers.getContractFactory("HealthChainRegistryV2Mock")).deploy();
      for (const signer of [attacker, relayer, facilityAdminA, doctorA1]) {
        await expect(registry.connect(signer).upgradeToAndCall(await maliciousImpl.getAddress(), "0x"))
          .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount")
          .withArgs(signer.address, OnChainRole.DEFAULT_ADMIN_ROLE);
      }
      expect(await registry.version()).to.equal("1.0.0");
    });

    it("không thể initialize hay upgrade trực tiếp trên implementation", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, attacker } = ctx;
      const implAddress = await upgrades.erc1967.getImplementationAddress(await registry.getAddress());
      const impl = await ethers.getContractAt("HealthChainRegistry", implAddress);
      await expect(impl.connect(attacker).initialize(attacker.address, attacker.address)).to.be.revertedWithCustomError(
        impl,
        "InvalidInitialization",
      );
      await expect(impl.connect(attacker).upgradeToAndCall(attacker.address, "0x")).to.be.revertedWithCustomError(
        impl,
        "UUPSUnauthorizedCallContext",
      );
    });

    it("không ai ngoài Sở Y tế tự cấp vai trò cho mình", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, attacker, facilityAdminA, relayer } = ctx;
      await expect(registry.connect(attacker).grantRole(OnChainRole.RELAYER_ROLE, attacker.address)).to.be.revertedWithCustomError(
        registry,
        "AccessControlUnauthorizedAccount",
      );
      await expect(
        registry.connect(facilityAdminA).grantRole(OnChainRole.DOCTOR_ROLE, attacker.address),
      ).to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
      await expect(
        registry.connect(relayer).grantRole(OnChainRole.DEFAULT_ADMIN_ROLE, relayer.address),
      ).to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
    });

    it("chỉ Sở Y tế quản lý cơ sở y tế & thu hồi giấy phép hành nghề", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, attacker, facilityAdminA, relayer } = ctx;
      for (const signer of [attacker, facilityAdminA, relayer]) {
        await expect(
          registry.connect(signer).registerFacility(ethers.encodeBytes32String("FAKE"), signer.address),
        ).to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
        await expect(registry.connect(signer).setFacilityStatus(FACILITY_B, false)).to.be.revertedWithCustomError(
          registry,
          "AccessControlUnauthorizedAccount",
        );
        await expect(registry.connect(signer).revokeDoctor(ctx.doctorA1.address)).to.be.revertedWithCustomError(
          registry,
          "AccessControlUnauthorizedAccount",
        );
      }
    });

    it("Quản lý bệnh viện A không thao túng được bác sĩ / hậu kiểm của bệnh viện B", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, facilityAdminA, doctorB1, doctorB2, attacker } = ctx;
      await expect(registry.connect(facilityAdminA).registerDoctor(FACILITY_B, attacker.address))
        .to.be.revertedWithCustomError(registry, "Unauthorized")
        .withArgs(facilityAdminA.address);
      await expect(registry.connect(facilityAdminA).endDoctorEmployment(doctorB1.address)).to.be.revertedWithCustomError(
        registry,
        "Unauthorized",
      );

      await registry.connect(doctorB1).openEmergencyAccess(ethers.id("b"), PATIENT_DID, ethers.id("r"));
      await registry.connect(doctorB2).reviewEmergencyAccess(ethers.id("b"), true, ethers.ZeroHash);
      await expect(
        registry.connect(facilityAdminA).markEmergencyAudited(ethers.id("b"), ethers.id("note")),
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
      await expect(
        registry.connect(doctorB2).markEmergencyAudited(ethers.id("b"), ethers.id("note")),
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
      await expect(registry.connect(facilityAdminA).setDutyLeader(FACILITY_B, doctorB1.address)).to.be.revertedWithCustomError(
        registry,
        "Unauthorized",
      );
    });

    it("chỉ Relayer được chuyển tiếp meta-tx và neo Merkle Batch", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, attacker, doctorA1, patient } = ctx;
      const { params, signature } = await validGrant(ctx);
      await expect(
        registry
          .connect(attacker)
          .grantConsentWithSig(params.patientDidHash, params.patientSigner, params.doctorWallet, params.categoryBitmask, params.expiresAt, params.deadline, signature),
      )
        .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount")
        .withArgs(attacker.address, OnChainRole.RELAYER_ROLE);
      await expect(
        registry.connect(patient).revokeConsentWithSig(PATIENT_DID, patient.address, doctorA1.address, params.deadline, signature),
      ).to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
      await expect(registry.connect(doctorA1).anchorMerkleBatch(1, ethers.id("root"), 1)).to.be.revertedWithCustomError(
        registry,
        "AccessControlUnauthorizedAccount",
      );
    });

    it("người ngoài không chiếm được định danh bệnh nhân; ví không gắn được 2 định danh", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, attacker, relayer, patient } = ctx;
      await expect(registry.connect(attacker).registerPatient(ethers.id("victim-did"), attacker.address))
        .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount")
        .withArgs(attacker.address, OnChainRole.RELAYER_ROLE);
      await expect(registry.connect(relayer).registerPatient(ethers.id("second-did"), patient.address))
        .to.be.revertedWithCustomError(registry, "WalletAlreadyBound")
        .withArgs(patient.address);
      await expect(registry.connect(relayer).registerPatient(PATIENT_DID, attacker.address)).to.be.revertedWithCustomError(
        registry,
        "PatientAlreadyRegistered",
      );
    });

    it("bác sĩ không được ghi log giả mạo danh tính người khác", async function () {
      const ctx = await loadFixture(registryFixture);
      const { registry, doctorA1, doctorB1, attacker } = ctx;
      await expect(
        registry.connect(doctorA1).logAccess(ethers.ZeroHash, PATIENT_DID, doctorB1.address, 0),
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
      await expect(
        registry.connect(attacker).logAccess(ethers.ZeroHash, PATIENT_DID, attacker.address, 0),
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
    });
  });
});
