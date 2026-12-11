import { expect } from "chai";
import { ethers, upgrades } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import { anyValue } from "@nomicfoundation/hardhat-chai-matchers/withArgs";
import {
  ALL_CATEGORIES_MASK,
  AccessMode,
  AccessType,
  Category,
  EIP712_DOMAIN_NAME,
  EIP712_DOMAIN_VERSION,
  EMERGENCY_ACCESS_DURATION_SECONDS,
  GRANT_CONSENT_TYPE,
  MAX_EMERGENCY_PER_DAY,
  OnChainRole,
  REVOKE_CONSENT_TYPE,
} from "@healthchain/shared/constants";
import { hashRecordLeaf } from "@healthchain/shared/crypto";
import { buildMerkleTree } from "@healthchain/shared/merkle";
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
  recordIdOf,
  registryFixture,
  signRevoke,
} from "./helpers/fixtures";

describe("HealthChainRegistry — luồng nghiệp vụ chuẩn", function () {
  describe("Khởi tạo & cấu hình", function () {
    it("cấp đúng vai trò cho Sở Y tế và Relayer, version 1.0.0", async function () {
      const { registry, admin, relayer } = await loadFixture(registryFixture);
      expect(await registry.hasRole(OnChainRole.DEFAULT_ADMIN_ROLE, admin.address)).to.equal(true);
      expect(await registry.hasRole(OnChainRole.RELAYER_ROLE, relayer.address)).to.equal(true);
      expect(await registry.hasRole(OnChainRole.DEFAULT_ADMIN_ROLE, relayer.address)).to.equal(false);
      expect(await registry.version()).to.equal("1.0.0");
    });

    it("hằng số on-chain khớp thư viện dùng chung", async function () {
      const { registry } = await loadFixture(registryFixture);
      expect(await registry.FACILITY_ADMIN_ROLE()).to.equal(OnChainRole.FACILITY_ADMIN_ROLE);
      expect(await registry.DOCTOR_ROLE()).to.equal(OnChainRole.DOCTOR_ROLE);
      expect(await registry.RELAYER_ROLE()).to.equal(OnChainRole.RELAYER_ROLE);
      expect(await registry.ALL_CATEGORIES_MASK()).to.equal(ALL_CATEGORIES_MASK);
      expect(await registry.EMERGENCY_SUMMARY_BIT()).to.equal(Category.EMERGENCY_SUMMARY);
      expect(await registry.EMERGENCY_ACCESS_DURATION()).to.equal(EMERGENCY_ACCESS_DURATION_SECONDS);
      expect(await registry.MAX_EMERGENCY_PER_DAY()).to.equal(MAX_EMERGENCY_PER_DAY);
      expect(await registry.ACCESS_CONSENT()).to.equal(AccessMode.CONSENT);
      expect(await registry.ACCESS_EMERGENCY()).to.equal(AccessMode.EMERGENCY);
      expect(await registry.MAX_ACCESS_TYPE()).to.equal(AccessType.CONSENT_REVOKED);
      expect(await registry.GRANT_CONSENT_TYPEHASH()).to.equal(ethers.id(GRANT_CONSENT_TYPE));
      expect(await registry.REVOKE_CONSENT_TYPEHASH()).to.equal(ethers.id(REVOKE_CONSENT_TYPE));
    });

    it("EIP-712 domain khớp `buildEip712Domain` của shared", async function () {
      const { registry } = await loadFixture(registryFixture);
      const domain = await registry.eip712Domain();
      const { chainId } = await ethers.provider.getNetwork();
      expect(domain.name).to.equal(EIP712_DOMAIN_NAME);
      expect(domain.version).to.equal(EIP712_DOMAIN_VERSION);
      expect(domain.chainId).to.equal(chainId);
      expect(domain.verifyingContract).to.equal(await registry.getAddress());
      expect(await registry.domainSeparator()).to.equal(
        ethers.TypedDataEncoder.hashDomain({
          name: EIP712_DOMAIN_NAME,
          version: EIP712_DOMAIN_VERSION,
          chainId,
          verifyingContract: await registry.getAddress(),
        }),
      );
    });

    it("không cho khởi tạo lại proxy", async function () {
      const { registry, admin, relayer } = await loadFixture(registryFixture);
      await expect(registry.initialize(admin.address, relayer.address)).to.be.revertedWithCustomError(
        registry,
        "InvalidInitialization",
      );
    });

    it("từ chối khởi tạo với địa chỉ 0", async function () {
      const [admin] = await ethers.getSigners();
      const factory = await ethers.getContractFactory("HealthChainRegistry");
      await expect(
        upgrades.deployProxy(factory, [admin!.address, ethers.ZeroAddress], { kind: "uups" }),
      ).to.be.revertedWithCustomError(factory, "ZeroValue");
    });
  });

  describe("Cơ sở y tế", function () {
    it("Sở Y tế đăng ký cơ sở → cấp FACILITY_ADMIN_ROLE", async function () {
      const { registry, admin, facilityAdminA } = await loadFixture(registryFixture);
      const facility = await registry.facilities(FACILITY_A);
      expect(facility.facilityCode).to.equal(FACILITY_A);
      expect(facility.admin).to.equal(facilityAdminA.address);
      expect(facility.active).to.equal(true);
      expect(facility.registeredAt).to.be.greaterThan(0n);
      expect(await registry.hasRole(OnChainRole.FACILITY_ADMIN_ROLE, facilityAdminA.address)).to.equal(true);
      expect(await registry.facilityOfAdmin(facilityAdminA.address)).to.equal(FACILITY_A);

      const code = ethers.encodeBytes32String("BV-C");
      const [, , , , , , , , , , , , newAdmin] = await ethers.getSigners();
      await expect(registry.connect(admin).registerFacility(code, newAdmin!.address))
        .to.emit(registry, "FacilityRegistered")
        .withArgs(code, newAdmin!.address);
    });

    it("không đăng ký trùng mã, trùng admin hoặc giá trị 0", async function () {
      const { registry, admin, facilityAdminA, outsider } = await loadFixture(registryFixture);
      await expect(registry.connect(admin).registerFacility(FACILITY_A, outsider.address))
        .to.be.revertedWithCustomError(registry, "FacilityAlreadyRegistered")
        .withArgs(FACILITY_A);
      await expect(registry.connect(admin).registerFacility(ethers.encodeBytes32String("BV-C"), facilityAdminA.address))
        .to.be.revertedWithCustomError(registry, "AdminAlreadyAssigned")
        .withArgs(facilityAdminA.address);
      await expect(registry.connect(admin).registerFacility(ethers.ZeroHash, outsider.address)).to.be.revertedWithCustomError(
        registry,
        "ZeroValue",
      );
    });

    it("tạm ngưng / kích hoạt lại cơ sở y tế", async function () {
      const { registry, admin, doctorA1 } = await loadFixture(registryFixture);
      await expect(registry.connect(admin).setFacilityStatus(FACILITY_A, false))
        .to.emit(registry, "FacilityStatusChanged")
        .withArgs(FACILITY_A, false);
      expect(await registry.isActiveDoctor(doctorA1.address)).to.equal(false);
      await registry.connect(admin).setFacilityStatus(FACILITY_A, true);
      expect(await registry.isActiveDoctor(doctorA1.address)).to.equal(true);
      await expect(registry.connect(admin).setFacilityStatus(ethers.encodeBytes32String("NONE"), true))
        .to.be.revertedWithCustomError(registry, "FacilityNotFound");
    });
  });

  describe("Bác sĩ", function () {
    it("quản trị viên bệnh viện đăng ký bác sĩ thuộc viện mình", async function () {
      const { registry, facilityAdminA, outsider, doctorA1 } = await loadFixture(registryFixture);
      const doctor = await registry.doctors(doctorA1.address);
      expect(doctor.facilityCode).to.equal(FACILITY_A);
      expect(doctor.active).to.equal(true);
      expect(await registry.hasRole(OnChainRole.DOCTOR_ROLE, doctorA1.address)).to.equal(true);

      await expect(registry.connect(facilityAdminA).registerDoctor(FACILITY_A, outsider.address))
        .to.emit(registry, "DoctorRegistered")
        .withArgs(outsider.address, FACILITY_A, facilityAdminA.address);
      expect(await registry.isActiveDoctor(outsider.address)).to.equal(true);
    });

    it("Sở Y tế và Quản lý viện khác không đăng ký được bác sĩ; không đăng ký trùng bác sĩ đang làm việc", async function () {
      const { registry, admin, facilityAdminA, facilityAdminB, outsider, doctorA1 } = await loadFixture(registryFixture);
      for (const signer of [admin, facilityAdminA]) {
        await expect(registry.connect(signer).registerDoctor(FACILITY_B, outsider.address))
          .to.be.revertedWithCustomError(registry, "Unauthorized")
          .withArgs(signer.address);
      }
      await expect(registry.connect(facilityAdminB).registerDoctor(FACILITY_B, doctorA1.address))
        .to.be.revertedWithCustomError(registry, "DoctorAlreadyRegistered")
        .withArgs(doctorA1.address);
    });

    it("không đăng ký bác sĩ vào cơ sở đang tạm ngưng", async function () {
      const { registry, admin, facilityAdminA, outsider } = await loadFixture(registryFixture);
      await registry.connect(admin).setFacilityStatus(FACILITY_A, false);
      await expect(registry.connect(facilityAdminA).registerDoctor(FACILITY_A, outsider.address))
        .to.be.revertedWithCustomError(registry, "FacilityInactive")
        .withArgs(FACILITY_A);
    });

    it("endDoctorEmployment: Quản lý viện kết thúc làm việc — vô hiệu ngay, gỡ DOCTOR_ROLE, giấy phép vẫn còn", async function () {
      const { registry, admin, facilityAdminA, facilityAdminB, doctorA1 } = await loadFixture(registryFixture);
      for (const signer of [admin, facilityAdminB]) {
        await expect(registry.connect(signer).endDoctorEmployment(doctorA1.address)).to.be.revertedWithCustomError(
          registry,
          "Unauthorized",
        );
      }
      await expect(registry.connect(facilityAdminA).endDoctorEmployment(doctorA1.address))
        .to.emit(registry, "DoctorEmploymentEnded")
        .withArgs(doctorA1.address, FACILITY_A, facilityAdminA.address);
      const doctor = await registry.doctors(doctorA1.address);
      expect(doctor.active).to.equal(false);
      expect(doctor.revokedAt).to.be.greaterThan(0n);
      expect(await registry.hasRole(OnChainRole.DOCTOR_ROLE, doctorA1.address)).to.equal(false);
      expect(await registry.isLicenseRevoked(doctorA1.address)).to.equal(false);
      await expect(registry.connect(facilityAdminA).endDoctorEmployment(doctorA1.address)).to.be.revertedWithCustomError(
        registry,
        "DoctorNotActive",
      );
    });

    it("chuyển công tác: viện khác tiếp nhận lại bác sĩ đã nghỉ, KHÔNG mang theo consent cũ", async function () {
      const { registry, relayer, patient, facilityAdminA, facilityAdminB, doctorA1 } = await loadFixture(registryFixture);
      await grantConsent(registry, relayer, patient, PATIENT_DID, doctorA1.address, Category.LAB_RESULT);
      expect((await registry.hasAccess(PATIENT_DID, doctorA1.address, Category.LAB_RESULT))[0]).to.equal(true);

      await registry.connect(facilityAdminA).endDoctorEmployment(doctorA1.address);
      await expect(registry.connect(facilityAdminB).registerDoctor(FACILITY_B, doctorA1.address))
        .to.emit(registry, "DoctorRegistered")
        .withArgs(doctorA1.address, FACILITY_B, facilityAdminB.address);
      const doctor = await registry.doctors(doctorA1.address);
      expect(doctor.facilityCode).to.equal(FACILITY_B);
      expect(doctor.active).to.equal(true);
      expect(doctor.revokedAt).to.equal(0n);
      // Consent cấp khi còn ở viện A còn hạn nhưng không được hồi sinh.
      expect(await registry.hasAccess(PATIENT_DID, doctorA1.address, Category.LAB_RESULT)).to.deep.equal([false, AccessMode.NONE]);
      // Bệnh nhân cấp lại thì có hiệu lực.
      await grantConsent(registry, relayer, patient, PATIENT_DID, doctorA1.address, Category.LAB_RESULT);
      expect((await registry.hasAccess(PATIENT_DID, doctorA1.address, Category.LAB_RESULT))[0]).to.equal(true);
      // Viện cũ không còn quyền kết thúc làm việc của bác sĩ.
      await expect(registry.connect(facilityAdminA).endDoctorEmployment(doctorA1.address)).to.be.revertedWithCustomError(
        registry,
        "Unauthorized",
      );
    });

    it("revokeDoctor: chỉ Sở Y tế thu hồi giấy phép — vĩnh viễn, không viện nào đăng ký lại", async function () {
      const { registry, admin, facilityAdminA, facilityAdminB, doctorA1 } = await loadFixture(registryFixture);
      await expect(registry.connect(facilityAdminA).revokeDoctor(doctorA1.address))
        .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount")
        .withArgs(facilityAdminA.address, ethers.ZeroHash);
      await expect(registry.connect(admin).revokeDoctor(doctorA1.address))
        .to.emit(registry, "DoctorRevoked")
        .withArgs(doctorA1.address, FACILITY_A, admin.address);
      const doctor = await registry.doctors(doctorA1.address);
      expect(doctor.active).to.equal(false);
      expect(doctor.revokedAt).to.be.greaterThan(0n);
      expect(await registry.hasRole(OnChainRole.DOCTOR_ROLE, doctorA1.address)).to.equal(false);
      expect(await registry.isActiveDoctor(doctorA1.address)).to.equal(false);
      expect(await registry.isLicenseRevoked(doctorA1.address)).to.equal(true);
      for (const [signer, code] of [[facilityAdminA, FACILITY_A], [facilityAdminB, FACILITY_B]] as const) {
        await expect(registry.connect(signer).registerDoctor(code, doctorA1.address))
          .to.be.revertedWithCustomError(registry, "DoctorLicenseRevoked")
          .withArgs(doctorA1.address);
      }
      await expect(registry.connect(admin).revokeDoctor(doctorA1.address)).to.be.revertedWithCustomError(
        registry,
        "DoctorLicenseRevoked",
      );
    });

    it("Sở Y tế thu hồi được giấy phép của bác sĩ đã nghỉ việc (đang không làm ở đâu)", async function () {
      const { registry, admin, facilityAdminA, facilityAdminB, doctorA1 } = await loadFixture(registryFixture);
      await registry.connect(facilityAdminA).endDoctorEmployment(doctorA1.address);
      await expect(registry.connect(admin).revokeDoctor(doctorA1.address)).to.emit(registry, "DoctorRevoked");
      await expect(registry.connect(facilityAdminB).registerDoctor(FACILITY_B, doctorA1.address)).to.be.revertedWithCustomError(
        registry,
        "DoctorLicenseRevoked",
      );
    });

    it("kết thúc làm việc / thu hồi giấy phép bác sĩ đang trực lãnh đạo thì bỏ luôn phân công trực", async function () {
      const { registry, admin, facilityAdminA, doctorA2, doctorB2 } = await loadFixture(registryFixture);
      expect(await registry.dutyLeader(FACILITY_A)).to.equal(doctorA2.address);
      await expect(registry.connect(facilityAdminA).endDoctorEmployment(doctorA2.address))
        .to.emit(registry, "DutyLeaderAssigned")
        .withArgs(FACILITY_A, ethers.ZeroAddress, facilityAdminA.address);
      expect(await registry.dutyLeader(FACILITY_A)).to.equal(ethers.ZeroAddress);

      expect(await registry.dutyLeader(FACILITY_B)).to.equal(doctorB2.address);
      await registry.connect(admin).revokeDoctor(doctorB2.address);
      expect(await registry.dutyLeader(FACILITY_B)).to.equal(ethers.ZeroAddress);
    });
  });

  describe("Bệnh nhân & ràng buộc ví", function () {
    it("chỉ Relayer đăng ký bệnh nhân (1 lần) — Sở Y tế và bác sĩ không có quyền này", async function () {
      const { registry, admin, doctorA1, patient, outsider, relayer } = await loadFixture(registryFixture);
      expect(await registry.patientOwner(PATIENT_DID)).to.equal(patient.address);
      expect(await registry.patientOfWallet(patient.address)).to.equal(PATIENT_DID);

      for (const signer of [admin, doctorA1]) {
        await expect(registry.connect(signer).registerPatient(ethers.id("did:x"), outsider.address))
          .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount")
          .withArgs(signer.address, OnChainRole.RELAYER_ROLE);
      }
      const did = ethers.id("did:relayer-registered");
      await expect(registry.connect(relayer).registerPatient(did, outsider.address))
        .to.emit(registry, "PatientRegistered")
        .withArgs(did, outsider.address, relayer.address);

      await expect(registry.connect(relayer).registerPatient(PATIENT_DID, ethers.Wallet.createRandom().address))
        .to.be.revertedWithCustomError(registry, "PatientAlreadyRegistered")
        .withArgs(PATIENT_DID);
    });

    it("không ai (kể cả Sở Y tế) đổi được ví ký của bệnh nhân đã ràng buộc", async function () {
      const { registry, relayer, patient, outsider } = await loadFixture(registryFixture);
      expect("recoverPatientWallet" in registry).to.equal(false);
      await expect(registry.connect(relayer).registerPatient(PATIENT_DID, outsider.address)).to.be.revertedWithCustomError(
        registry,
        "PatientAlreadyRegistered",
      );
      expect(await registry.patientOwner(PATIENT_DID)).to.equal(patient.address);
    });
  });

  describe("Neo hồ sơ đơn & phiên bản đính chính", function () {
    it("anchorSingleRecord tạo v1 với cơ sở & bác sĩ tạo", async function () {
      const { registry, doctorA1 } = await loadFixture(registryFixture);
      const recordId = recordIdOf("lab-1");
      const dataHash = dataHashOf("lab-1");
      await expect(
        registry.connect(doctorA1).anchorSingleRecord(recordId, PATIENT_DID, dataHash, ethers.ZeroHash, Category.LAB_RESULT),
      )
        .to.emit(registry, "RecordAnchored")
        .withArgs(recordId, PATIENT_DID, dataHash, ethers.ZeroHash, FACILITY_A, doctorA1.address, Category.LAB_RESULT, 1);
      const record = await registry.records(recordId);
      expect(record.patientDidHash).to.equal(PATIENT_DID);
      expect(record.dataHash).to.equal(dataHash);
      expect(record.creatorDoctor).to.equal(doctorA1.address);
      expect(record.facilityCode).to.equal(FACILITY_A);
      expect(record.version).to.equal(1n);
      expect(record.shredded).to.equal(false);
    });

    it("đính chính v2 → v1 → v3 (append-only, không ghi đè lịch sử)", async function () {
      const { registry, doctorA1, doctorA2 } = await loadFixture(registryFixture);
      const v1 = recordIdOf("lab-v1");
      const v2 = recordIdOf("lab-v2");
      const v3 = recordIdOf("lab-v3");
      await registry.connect(doctorA1).anchorSingleRecord(v1, PATIENT_DID, dataHashOf("v1"), ethers.ZeroHash, Category.LAB_RESULT);
      await registry.connect(doctorA1).anchorSingleRecord(v2, PATIENT_DID, dataHashOf("v2"), v1, Category.LAB_RESULT);
      await registry.connect(doctorA2).anchorSingleRecord(v3, PATIENT_DID, dataHashOf("v3"), v2, Category.LAB_RESULT);

      expect((await registry.records(v1)).dataHash).to.equal(dataHashOf("v1"));
      expect((await registry.records(v2)).version).to.equal(2n);
      expect((await registry.records(v2)).previousRecordId).to.equal(v1);
      expect((await registry.records(v3)).version).to.equal(3n);
      expect(await registry.amendedBy(v1)).to.equal(v2);
      expect(await registry.amendedBy(v2)).to.equal(v3);
    });

    it("không neo trùng recordId, bitmask sai hoặc bệnh nhân chưa đăng ký", async function () {
      const { registry, doctorA1 } = await loadFixture(registryFixture);
      const recordId = recordIdOf("dup");
      await registry.connect(doctorA1).anchorSingleRecord(recordId, PATIENT_DID, dataHashOf("x"), ethers.ZeroHash, 2);
      await expect(
        registry.connect(doctorA1).anchorSingleRecord(recordId, PATIENT_DID, dataHashOf("y"), ethers.ZeroHash, 2),
      ).to.be.revertedWithCustomError(registry, "RecordAlreadyAnchored");
      await expect(
        registry.connect(doctorA1).anchorSingleRecord(recordIdOf("a"), PATIENT_DID, dataHashOf("a"), ethers.ZeroHash, 0),
      ).to.be.revertedWithCustomError(registry, "InvalidCategoryBitmask");
      await expect(
        registry.connect(doctorA1).anchorSingleRecord(recordIdOf("b"), PATIENT_DID, dataHashOf("b"), ethers.ZeroHash, 64),
      ).to.be.revertedWithCustomError(registry, "InvalidCategoryBitmask");
      await expect(
        registry.connect(doctorA1).anchorSingleRecord(recordIdOf("c"), ethers.id("unknown"), dataHashOf("c"), ethers.ZeroHash, 2),
      ).to.be.revertedWithCustomError(registry, "PatientNotRegistered");
      await expect(
        registry.connect(doctorA1).anchorSingleRecord(recordIdOf("d"), PATIENT_DID, ethers.ZeroHash, ethers.ZeroHash, 2),
      ).to.be.revertedWithCustomError(registry, "ZeroValue");
    });

    it("đính chính bị từ chối: rẽ nhánh, khác bệnh nhân, khác cơ sở, bản gốc không tồn tại", async function () {
      const { registry, doctorA1, doctorB1 } = await loadFixture(registryFixture);
      const v1 = recordIdOf("orig");
      await registry.connect(doctorA1).anchorSingleRecord(v1, PATIENT_DID, dataHashOf("orig"), ethers.ZeroHash, 2);
      await registry.connect(doctorA1).anchorSingleRecord(recordIdOf("fix-1"), PATIENT_DID, dataHashOf("f1"), v1, 2);

      await expect(registry.connect(doctorA1).anchorSingleRecord(recordIdOf("fix-2"), PATIENT_DID, dataHashOf("f2"), v1, 2))
        .to.be.revertedWithCustomError(registry, "RecordAlreadyAmended")
        .withArgs(v1, recordIdOf("fix-1"));
      await expect(
        registry.connect(doctorA1).anchorSingleRecord(recordIdOf("x"), ATTACKER_DID, dataHashOf("x"), recordIdOf("fix-1"), 2),
      ).to.be.revertedWithCustomError(registry, "RecordPatientMismatch");
      await expect(
        registry.connect(doctorB1).anchorSingleRecord(recordIdOf("y"), PATIENT_DID, dataHashOf("y"), recordIdOf("fix-1"), 2),
      ).to.be.revertedWithCustomError(registry, "AmendmentFacilityMismatch");
      await expect(
        registry.connect(doctorA1).anchorSingleRecord(recordIdOf("z"), PATIENT_DID, dataHashOf("z"), recordIdOf("missing"), 2),
      ).to.be.revertedWithCustomError(registry, "RecordNotFound");
    });
  });

  describe("Merkle Batch", function () {
    it("computeRecordLeaf khớp `hashRecordLeaf` của shared", async function () {
      const { registry } = await loadFixture(registryFixture);
      const recordId = recordIdOf("leaf");
      const dataHash = dataHashOf("leaf");
      expect(await registry.computeRecordLeaf(recordId, dataHash)).to.equal(hashRecordLeaf(recordId, dataHash));
    });

    it("neo gốc Merkle 10 hồ sơ và kiểm chứng từng lá bằng proof của shared", async function () {
      const { registry, relayer } = await loadFixture(registryFixture);
      const leaves = Array.from({ length: 10 }, (_, i) => hashRecordLeaf(recordIdOf(`b-${i}`), dataHashOf(`b-${i}`)));
      const tree = buildMerkleTree(leaves);

      await expect(registry.connect(relayer).anchorMerkleBatch(1, tree.root, leaves.length))
        .to.emit(registry, "MerkleBatchAnchored")
        .withArgs(1, tree.root, leaves.length, relayer.address);
      const batch = await registry.merkleBatches(1);
      expect(batch.merkleRoot).to.equal(tree.root);
      expect(batch.recordCount).to.equal(10n);
      expect(batch.submitter).to.equal(relayer.address);

      for (let i = 0; i < leaves.length; i++) {
        expect(await registry.verifyRecordInBatch(1, leaves[i]!, tree.getProofByIndex(i))).to.equal(true);
      }
    });

    it("proof sai, lá bị sửa hoặc lô không tồn tại → false", async function () {
      const { registry, relayer } = await loadFixture(registryFixture);
      const leaves = Array.from({ length: 4 }, (_, i) => hashRecordLeaf(recordIdOf(`p-${i}`), dataHashOf(`p-${i}`)));
      const tree = buildMerkleTree(leaves);
      await registry.connect(relayer).anchorMerkleBatch(7, tree.root, 4);

      const tamperedLeaf = hashRecordLeaf(recordIdOf("p-0"), dataHashOf("p-0-TAMPERED"));
      expect(await registry.verifyRecordInBatch(7, tamperedLeaf, tree.getProofByIndex(0))).to.equal(false);
      expect(await registry.verifyRecordInBatch(7, leaves[0]!, tree.getProofByIndex(1))).to.equal(false);
      expect(await registry.verifyRecordInBatch(8, leaves[0]!, tree.getProofByIndex(0))).to.equal(false);
    });

    it("không neo trùng batchId hoặc gốc rỗng", async function () {
      const { registry, relayer } = await loadFixture(registryFixture);
      await registry.connect(relayer).anchorMerkleBatch(1, ethers.id("root"), 3);
      await expect(registry.connect(relayer).anchorMerkleBatch(1, ethers.id("root-2"), 3))
        .to.be.revertedWithCustomError(registry, "BatchAlreadyAnchored")
        .withArgs(1);
      await expect(registry.connect(relayer).anchorMerkleBatch(2, ethers.ZeroHash, 3)).to.be.revertedWithCustomError(
        registry,
        "ZeroValue",
      );
      await expect(registry.connect(relayer).anchorMerkleBatch(2, ethers.id("root"), 0)).to.be.revertedWithCustomError(
        registry,
        "ZeroValue",
      );
    });
  });

  describe("Crypto-Shredding (QTV cơ sở lưu trữ)", function () {
    const REASON = ethers.id("WRONG_PATIENT|Hồ sơ lập nhầm người bệnh");

    it("QTV của viện tạo hồ sơ tiêu hủy hồ sơ đơn → đánh dấu shredded", async function () {
      const { registry, facilityAdminA, doctorA1 } = await loadFixture(registryFixture);
      const recordId = recordIdOf("to-shred");
      await registry.connect(doctorA1).anchorSingleRecord(recordId, PATIENT_DID, dataHashOf("s"), ethers.ZeroHash, 2);

      await expect(registry.connect(facilityAdminA).shredRecord(recordId, FACILITY_A, REASON))
        .to.emit(registry, "RecordShredded")
        .withArgs(recordId, FACILITY_A, facilityAdminA.address, REASON);
      expect((await registry.records(recordId)).shredded).to.equal(true);
      expect(await registry.isShredded(recordId)).to.equal(true);
      await expect(registry.connect(facilityAdminA).shredRecord(recordId, FACILITY_A, REASON)).to.be.revertedWithCustomError(
        registry,
        "RecordAlreadyShredded",
      );
    });

    it("đánh dấu shredded được cả hồ sơ chỉ nằm trong Merkle Batch", async function () {
      const { registry, facilityAdminA } = await loadFixture(registryFixture);
      const recordId = recordIdOf("batched");
      await registry.connect(facilityAdminA).shredRecord(recordId, FACILITY_A, REASON);
      expect(await registry.isShredded(recordId)).to.equal(true);
    });

    it("bệnh nhân, Sở Y tế, Relayer và QTV viện khác không tiêu hủy được hồ sơ của viện A", async function () {
      const { registry, admin, relayer, patient, facilityAdminA, facilityAdminB, doctorA1 } = await loadFixture(registryFixture);
      const recordId = recordIdOf("protected");
      await registry.connect(doctorA1).anchorSingleRecord(recordId, PATIENT_DID, dataHashOf("p"), ethers.ZeroHash, 2);
      for (const signer of [admin, relayer, patient, facilityAdminB, doctorA1]) {
        await expect(registry.connect(signer).shredRecord(recordId, FACILITY_A, REASON)).to.be.revertedWithCustomError(
          registry,
          "Unauthorized",
        );
      }
      // QTV viện B khai mã viện mình cho hồ sơ neo đơn của viện A → lệch cơ sở.
      await expect(registry.connect(facilityAdminB).shredRecord(recordId, FACILITY_B, REASON))
        .to.be.revertedWithCustomError(registry, "FacilityMismatch")
        .withArgs(FACILITY_A, FACILITY_B);
      await expect(registry.connect(facilityAdminA).shredRecord(recordId, FACILITY_A, ethers.ZeroHash)).to.be.revertedWithCustomError(
        registry,
        "ZeroValue",
      );
      expect(await registry.isShredded(recordId)).to.equal(false);
    });

    it("hồ sơ đã shredded không thể làm gốc cho bản đính chính", async function () {
      const { registry, facilityAdminA, doctorA1 } = await loadFixture(registryFixture);
      const recordId = recordIdOf("shred-then-amend");
      await registry.connect(doctorA1).anchorSingleRecord(recordId, PATIENT_DID, dataHashOf("s"), ethers.ZeroHash, 2);
      await registry.connect(facilityAdminA).shredRecord(recordId, FACILITY_A, REASON);
      await expect(
        registry.connect(doctorA1).anchorSingleRecord(recordIdOf("amend"), PATIENT_DID, dataHashOf("a"), recordId, 2),
      ).to.be.revertedWithCustomError(registry, "RecordAlreadyShredded");
    });
  });

  describe("Chia sẻ quyền theo danh mục + thời hạn (EIP-712 gasless)", function () {
    it("cấp quyền LAB_RESULT|IMAGING cho BS B1 trong 24h → chỉ đúng các danh mục đó", async function () {
      const { registry, relayer, patient, doctorB1 } = await loadFixture(registryFixture);
      const mask = Category.LAB_RESULT | Category.IMAGING;
      expect(await registry.nonces(patient.address)).to.equal(0n);
      await expect(grantConsent(registry, relayer, patient, PATIENT_DID, doctorB1.address, mask))
        .to.emit(registry, "ConsentGranted")
        .withArgs(PATIENT_DID, doctorB1.address, mask, anyValue, 0);
      expect(await registry.nonces(patient.address)).to.equal(1n);

      const consent = await registry.consents(PATIENT_DID, doctorB1.address);
      expect(consent.categoryBitmask).to.equal(BigInt(mask));
      expect(consent.revoked).to.equal(false);

      expect(await registry.hasAccess(PATIENT_DID, doctorB1.address, Category.LAB_RESULT)).to.deep.equal([true, AccessMode.CONSENT]);
      expect(await registry.hasAccess(PATIENT_DID, doctorB1.address, Category.IMAGING)).to.deep.equal([true, AccessMode.CONSENT]);
      expect(await registry.hasAccess(PATIENT_DID, doctorB1.address, mask)).to.deep.equal([true, AccessMode.CONSENT]);
      expect(await registry.hasAccess(PATIENT_DID, doctorB1.address, Category.PRESCRIPTION)).to.deep.equal([false, AccessMode.NONE]);
      expect(await registry.hasAccess(PATIENT_DID, doctorB1.address, Category.EMERGENCY_SUMMARY)).to.deep.equal([false, AccessMode.NONE]);
      expect(await registry.hasAccess(PATIENT_DID, doctorB1.address, 0)).to.deep.equal([false, AccessMode.NONE]);
    });

    it("quyền tự hết hạn đúng thời điểm expiresAt", async function () {
      const { registry, relayer, patient, doctorB1 } = await loadFixture(registryFixture);
      await grantConsent(registry, relayer, patient, PATIENT_DID, doctorB1.address, Category.LAB_RESULT, ONE_HOUR);
      expect((await registry.hasAccess(PATIENT_DID, doctorB1.address, Category.LAB_RESULT))[0]).to.equal(true);
      await time.increase(ONE_HOUR);
      expect((await registry.hasAccess(PATIENT_DID, doctorB1.address, Category.LAB_RESULT))[0]).to.equal(false);
    });

    it("thu hồi tức thì bằng chữ ký bệnh nhân, sau đó cấp lại được", async function () {
      const { registry, relayer, patient, doctorB1 } = await loadFixture(registryFixture);
      await grantConsent(registry, relayer, patient, PATIENT_DID, doctorB1.address, Category.LAB_RESULT);

      const deadline = await deadlineIn();
      const params = { patientDidHash: PATIENT_DID, patientSigner: patient.address, doctorWallet: doctorB1.address, deadline };
      const sig = await signRevoke(patient, registry, params);
      await expect(registry.connect(relayer).revokeConsentWithSig(PATIENT_DID, patient.address, doctorB1.address, deadline, sig))
        .to.emit(registry, "ConsentRevoked")
        .withArgs(PATIENT_DID, doctorB1.address, 1);
      expect((await registry.consents(PATIENT_DID, doctorB1.address)).revoked).to.equal(true);
      expect(await registry.hasAccess(PATIENT_DID, doctorB1.address, Category.LAB_RESULT)).to.deep.equal([false, AccessMode.NONE]);
      expect(await registry.nonces(patient.address)).to.equal(2n);

      await grantConsent(registry, relayer, patient, PATIENT_DID, doctorB1.address, Category.PRESCRIPTION);
      expect((await registry.hasAccess(PATIENT_DID, doctorB1.address, Category.PRESCRIPTION))[0]).to.equal(true);
      expect((await registry.hasAccess(PATIENT_DID, doctorB1.address, Category.LAB_RESULT))[0]).to.equal(false);
    });

    it("thu hồi consent không tồn tại → ConsentNotActive", async function () {
      const { registry, relayer, patient, doctorB2 } = await loadFixture(registryFixture);
      const deadline = await deadlineIn();
      const params = { patientDidHash: PATIENT_DID, patientSigner: patient.address, doctorWallet: doctorB2.address, deadline };
      const sig = await signRevoke(patient, registry, params);
      await expect(
        registry.connect(relayer).revokeConsentWithSig(PATIENT_DID, patient.address, doctorB2.address, deadline, sig),
      ).to.be.revertedWithCustomError(registry, "ConsentNotActive");
    });

    it("từ chối consent với bitmask sai hoặc expiresAt đã qua", async function () {
      const { registry, relayer, patient, doctorB1 } = await loadFixture(registryFixture);
      await expect(grantConsent(registry, relayer, patient, PATIENT_DID, doctorB1.address, 0)).to.be.revertedWithCustomError(
        registry,
        "InvalidCategoryBitmask",
      );
      await expect(grantConsent(registry, relayer, patient, PATIENT_DID, doctorB1.address, 1 << 6)).to.be.revertedWithCustomError(
        registry,
        "InvalidCategoryBitmask",
      );
      await expect(grantConsent(registry, relayer, patient, PATIENT_DID, doctorB1.address, 2, -10)).to.be.revertedWithCustomError(
        registry,
        "InvalidExpiry",
      );
    });
  });

  describe("Trực lãnh đạo", function () {
    it("QTV phân công bác sĩ trực lãnh đạo của viện mình", async function () {
      const { registry, facilityAdminA, doctorA3 } = await loadFixture(registryFixture);
      await expect(registry.connect(facilityAdminA).setDutyLeader(FACILITY_A, doctorA3.address))
        .to.emit(registry, "DutyLeaderAssigned")
        .withArgs(FACILITY_A, doctorA3.address, facilityAdminA.address);
      expect(await registry.dutyLeader(FACILITY_A)).to.equal(doctorA3.address);
      await registry.connect(facilityAdminA).setDutyLeader(FACILITY_A, ethers.ZeroAddress);
      expect(await registry.dutyLeader(FACILITY_A)).to.equal(ethers.ZeroAddress);
    });

    it("Sở Y tế, QTV viện khác không phân công được; không phân công bác sĩ viện khác hoặc đã bị thu hồi", async function () {
      const { registry, admin, facilityAdminA, facilityAdminB, doctorA3, doctorB1 } = await loadFixture(registryFixture);
      for (const signer of [admin, facilityAdminB, doctorA3]) {
        await expect(registry.connect(signer).setDutyLeader(FACILITY_A, doctorA3.address)).to.be.revertedWithCustomError(
          registry,
          "Unauthorized",
        );
      }
      await expect(registry.connect(facilityAdminA).setDutyLeader(FACILITY_A, doctorB1.address))
        .to.be.revertedWithCustomError(registry, "FacilityMismatch")
        .withArgs(FACILITY_A, FACILITY_B);
      await registry.connect(facilityAdminA).endDoctorEmployment(doctorA3.address);
      await expect(registry.connect(facilityAdminA).setDutyLeader(FACILITY_A, doctorA3.address)).to.be.revertedWithCustomError(
        registry,
        "DoctorNotActive",
      );
    });
  });

  describe("Cấp cứu Break-Glass (mở ngay, trực lãnh đạo xác nhận sau) & Hậu kiểm", function () {
    async function openedEmergencyFixture() {
      const ctx = await registryFixture();
      const requestId = ethers.id("emergency-1");
      const reasonHash = ethers.id("UNCONSCIOUS");
      await ctx.registry.connect(ctx.doctorA1).openEmergencyAccess(requestId, PATIENT_DID, reasonHash);
      return { ...ctx, requestId, reasonHash };
    }

    it("bác sĩ cấp cứu mở là xem NGAY Gói sinh tồn 2 giờ — không chờ ai duyệt", async function () {
      const { registry, doctorA1, doctorA2 } = await loadFixture(registryFixture);
      const requestId = ethers.id("emergency-flow");
      const reasonHash = ethers.id("reason");

      await expect(registry.connect(doctorA1).openEmergencyAccess(requestId, PATIENT_DID, reasonHash))
        .to.emit(registry, "EmergencyAccessOpened")
        .withArgs(requestId, PATIENT_DID, FACILITY_A, doctorA1.address, reasonHash, anyValue);

      const now = BigInt(await time.latest());
      const request = await registry.emergencyRequests(requestId);
      expect(request.requester).to.equal(doctorA1.address);
      expect(request.reviewed).to.equal(false);
      expect(request.expiresAt).to.equal(now + BigInt(EMERGENCY_ACCESS_DURATION_SECONDS));
      expect(await registry.emergencyExpiresAt(PATIENT_DID, doctorA1.address)).to.equal(request.expiresAt);

      expect(await registry.hasAccess(PATIENT_DID, doctorA1.address, Category.EMERGENCY_SUMMARY)).to.deep.equal([true, AccessMode.EMERGENCY]);
      // Chỉ Gói sinh tồn — không mở bệnh án nhạy cảm khác, không mở cho trực lãnh đạo.
      expect(await registry.hasAccess(PATIENT_DID, doctorA1.address, Category.LAB_RESULT)).to.deep.equal([false, AccessMode.NONE]);
      expect((await registry.hasAccess(PATIENT_DID, doctorA2.address, Category.EMERGENCY_SUMMARY))[0]).to.equal(false);
    });

    it("quyền cấp cứu tự hết hạn sau đúng 2 giờ", async function () {
      const { registry, doctorA1 } = await loadFixture(openedEmergencyFixture);
      await time.increase(EMERGENCY_ACCESS_DURATION_SECONDS - 5);
      expect((await registry.hasAccess(PATIENT_DID, doctorA1.address, Category.EMERGENCY_SUMMARY))[0]).to.equal(true);
      await time.increase(5);
      expect(await registry.hasAccess(PATIENT_DID, doctorA1.address, Category.EMERGENCY_SUMMARY)).to.deep.equal([false, AccessMode.NONE]);
    });

    it("consent thường được ưu tiên trả CONSENT khi có cả hai", async function () {
      const { registry, relayer, patient, doctorA1 } = await loadFixture(openedEmergencyFixture);
      await grantConsent(registry, relayer, patient, PATIENT_DID, doctorA1.address, Category.EMERGENCY_SUMMARY);
      expect(await registry.hasAccess(PATIENT_DID, doctorA1.address, Category.EMERGENCY_SUMMARY)).to.deep.equal([true, AccessMode.CONSENT]);
    });

    it("trực lãnh đạo xác nhận sau: quyền xem giữ nguyên, ghi người xác nhận", async function () {
      const { registry, doctorA1, doctorA2, requestId } = await loadFixture(openedEmergencyFixture);
      const before = await registry.emergencyRequests(requestId);
      await expect(registry.connect(doctorA2).reviewEmergencyAccess(requestId, true, ethers.ZeroHash))
        .to.emit(registry, "EmergencyAccessReviewed")
        .withArgs(requestId, doctorA2.address, true, ethers.ZeroHash);
      const request = await registry.emergencyRequests(requestId);
      expect(request.reviewed).to.equal(true);
      expect(request.confirmed).to.equal(true);
      expect(request.reviewer).to.equal(doctorA2.address);
      expect(request.expiresAt).to.equal(before.expiresAt);
      expect((await registry.hasAccess(PATIENT_DID, doctorA1.address, Category.EMERGENCY_SUMMARY))[0]).to.equal(true);
      await expect(registry.connect(doctorA2).reviewEmergencyAccess(requestId, false, ethers.id("x")))
        .to.be.revertedWithCustomError(registry, "EmergencyAlreadyReviewed")
        .withArgs(requestId);
    });

    it("trực lãnh đạo KHÔNG xác nhận: bắt buộc ghi chú và đóng quyền xem ngay", async function () {
      const { registry, doctorA1, doctorA2, requestId } = await loadFixture(openedEmergencyFixture);
      await expect(registry.connect(doctorA2).reviewEmergencyAccess(requestId, false, ethers.ZeroHash)).to.be.revertedWithCustomError(
        registry,
        "ZeroValue",
      );
      const note = ethers.id("Bệnh nhân tỉnh, tự quyết định được");
      await expect(registry.connect(doctorA2).reviewEmergencyAccess(requestId, false, note))
        .to.emit(registry, "EmergencyAccessReviewed")
        .withArgs(requestId, doctorA2.address, false, note);
      const now = BigInt(await time.latest());
      const request = await registry.emergencyRequests(requestId);
      expect(request.confirmed).to.equal(false);
      expect(request.expiresAt).to.equal(now);
      expect(await registry.hasAccess(PATIENT_DID, doctorA1.address, Category.EMERGENCY_SUMMARY)).to.deep.equal([false, AccessMode.NONE]);
    });

    it("không xác nhận ca cũ không đóng ca mới mở lại cho cùng bệnh nhân", async function () {
      const { registry, doctorA1, doctorA2, requestId } = await loadFixture(openedEmergencyFixture);
      await time.increase(60);
      await registry.connect(doctorA1).openEmergencyAccess(ethers.id("emergency-2"), PATIENT_DID, ethers.id("r"));
      await registry.connect(doctorA2).reviewEmergencyAccess(requestId, false, ethers.id("note"));
      expect((await registry.hasAccess(PATIENT_DID, doctorA1.address, Category.EMERGENCY_SUMMARY))[0]).to.equal(true);
    });

    it("người mở không tự xác nhận; bác sĩ không trực lãnh đạo hoặc viện khác không xác nhận được", async function () {
      const { registry, doctorA2, doctorA3, doctorB1, requestId } = await loadFixture(openedEmergencyFixture);
      await expect(registry.connect(doctorA3).reviewEmergencyAccess(requestId, true, ethers.ZeroHash))
        .to.be.revertedWithCustomError(registry, "NotDutyLeader")
        .withArgs(doctorA3.address);
      await expect(registry.connect(doctorB1).reviewEmergencyAccess(requestId, true, ethers.ZeroHash)).to.be.revertedWithCustomError(
        registry,
        "FacilityMismatch",
      );
      const ownId = ethers.id("leader-own");
      await registry.connect(doctorA2).openEmergencyAccess(ownId, PATIENT_DID, ethers.id("r"));
      await expect(registry.connect(doctorA2).reviewEmergencyAccess(ownId, true, ethers.ZeroHash)).to.be.revertedWithCustomError(
        registry,
        "SelfReviewNotAllowed",
      );
      await expect(registry.connect(doctorA2).reviewEmergencyAccess(ethers.id("missing"), true, ethers.ZeroHash))
        .to.be.revertedWithCustomError(registry, "EmergencyRequestNotFound");
    });

    it("Rate Limit chỉ đếm bác sĩ mở — lượt xác nhận của trực lãnh đạo không tính hạn mức", async function () {
      const { registry, doctorA1, doctorA2, requestId } = await loadFixture(openedEmergencyFixture);
      await registry.connect(doctorA2).reviewEmergencyAccess(requestId, true, ethers.ZeroHash);
      const request = await registry.emergencyRequests(requestId);
      const day = request.requestedAt / BigInt(ONE_DAY);
      expect(await registry.emergencyDailyCount(doctorA1.address, day)).to.equal(1n);
      expect(await registry.emergencyDailyCount(doctorA2.address, day)).to.equal(0n);
    });

    it("trực lãnh đạo xác nhận được hơn 5 ca/ngày (cả viện không bị chặn ở 5 ca cấp cứu)", async function () {
      const { registry, doctorA1, doctorA2, doctorA3 } = await loadFixture(registryFixture);
      await time.increaseTo(Math.ceil((await time.latest()) / ONE_DAY) * ONE_DAY + 60);
      for (let i = 0; i < 8; i++) {
        const requester = i % 2 === 0 ? doctorA1 : doctorA3;
        const requestId = ethers.id(`many-${i}`);
        await registry.connect(requester).openEmergencyAccess(requestId, PATIENT_DID, ethers.id("r"));
        await expect(registry.connect(doctorA2).reviewEmergencyAccess(requestId, true, ethers.ZeroHash)).to.emit(
          registry,
          "EmergencyAccessReviewed",
        );
      }
    });

    it("bác sĩ nghỉ việc rồi được viện khác tiếp nhận: quyền cấp cứu cũ không còn hiệu lực", async function () {
      const { registry, doctorA1, facilityAdminA, facilityAdminB } = await loadFixture(openedEmergencyFixture);
      expect((await registry.hasAccess(PATIENT_DID, doctorA1.address, Category.EMERGENCY_SUMMARY))[0]).to.equal(true);
      await registry.connect(facilityAdminA).endDoctorEmployment(doctorA1.address);
      await registry.connect(facilityAdminB).registerDoctor(FACILITY_B, doctorA1.address);
      expect(await registry.hasAccess(PATIENT_DID, doctorA1.address, Category.EMERGENCY_SUMMARY)).to.deep.equal([false, AccessMode.NONE]);
    });

    it("QTV bệnh viện hậu kiểm mọi ca, kể cả ca chưa được xác nhận; Sở Y tế chỉ giám sát, không ký thay", async function () {
      const { registry, facilityAdminA, facilityAdminB, admin, requestId } = await loadFixture(openedEmergencyFixture);
      const note = ethers.id("Đã kiểm tra hồ sơ cấp cứu, hợp lệ");
      for (const signer of [admin, facilityAdminB]) {
        await expect(registry.connect(signer).markEmergencyAudited(requestId, note)).to.be.revertedWithCustomError(
          registry,
          "Unauthorized",
        );
      }
      expect((await registry.emergencyRequests(requestId)).reviewed).to.equal(false);
      await expect(registry.connect(facilityAdminA).markEmergencyAudited(requestId, note))
        .to.emit(registry, "EmergencyAudited")
        .withArgs(requestId, facilityAdminA.address, note);
      expect((await registry.emergencyRequests(requestId)).audited).to.equal(true);
      await expect(registry.connect(facilityAdminA).markEmergencyAudited(requestId, note)).to.be.revertedWithCustomError(
        registry,
        "EmergencyAlreadyAudited",
      );
    });
  });

  describe("Nhật ký truy cập bất biến", function () {
    it("Relayer ghi log cho bất kỳ người truy cập; bác sĩ tự ghi log của mình", async function () {
      const { registry, relayer, doctorB1 } = await loadFixture(registryFixture);
      const recordId = recordIdOf("viewed");
      await expect(registry.connect(relayer).logAccess(recordId, PATIENT_DID, doctorB1.address, AccessType.NORMAL))
        .to.emit(registry, "AccessLogged")
        .withArgs(recordId, PATIENT_DID, doctorB1.address, AccessType.NORMAL, anyValue);
      await expect(registry.connect(doctorB1).logAccess(recordId, PATIENT_DID, doctorB1.address, AccessType.EMERGENCY))
        .to.emit(registry, "AccessLogged")
        .withArgs(recordId, PATIENT_DID, doctorB1.address, AccessType.EMERGENCY, anyValue);
    });

    it("từ chối accessType ngoài phạm vi hoặc bệnh nhân không tồn tại", async function () {
      const { registry, relayer, doctorB1 } = await loadFixture(registryFixture);
      await expect(registry.connect(relayer).logAccess(ethers.ZeroHash, PATIENT_DID, doctorB1.address, 5))
        .to.be.revertedWithCustomError(registry, "InvalidAccessType")
        .withArgs(5);
      await expect(
        registry.connect(relayer).logAccess(ethers.ZeroHash, ethers.id("nobody"), doctorB1.address, 0),
      ).to.be.revertedWithCustomError(registry, "PatientNotRegistered");
    });
  });

  describe("Nâng cấp UUPS", function () {
    it("Sở Y tế nâng cấp lên V2: giữ nguyên trạng thái, chạy reinitializer(2)", async function () {
      const { registry, admin, relayer, patient, doctorA1, doctorB1 } = await loadFixture(registryFixture);
      const recordId = recordIdOf("before-upgrade");
      await registry.connect(doctorA1).anchorSingleRecord(recordId, PATIENT_DID, dataHashOf("u"), ethers.ZeroHash, 2);
      await grantConsent(registry, relayer, patient, PATIENT_DID, doctorB1.address, Category.LAB_RESULT);
      const proxyAddress = await registry.getAddress();
      const implV1 = await upgrades.erc1967.getImplementationAddress(proxyAddress);

      const factoryV2 = await ethers.getContractFactory("HealthChainRegistryV2Mock", admin);
      await upgrades.validateUpgrade(proxyAddress, factoryV2, { kind: "uups" });
      const upgraded = await upgrades.upgradeProxy(proxyAddress, factoryV2, {
        kind: "uups",
        call: { fn: "initializeV2", args: ["v2 migration"] },
      });

      expect(await upgraded.getAddress()).to.equal(proxyAddress);
      expect(await upgrades.erc1967.getImplementationAddress(proxyAddress)).to.not.equal(implV1);
      expect(await upgraded.getFunction("version")()).to.equal("2.0.0");
      expect(await upgraded.getFunction("upgradeNote")()).to.equal("v2 migration");

      // Trạng thái V1 còn nguyên.
      expect((await registry.records(recordId)).dataHash).to.equal(dataHashOf("u"));
      expect(await registry.patientOwner(PATIENT_DID)).to.equal(patient.address);
      expect(await registry.nonces(patient.address)).to.equal(1n);
      expect((await registry.hasAccess(PATIENT_DID, doctorB1.address, Category.LAB_RESULT))[0]).to.equal(true);
      expect(await registry.hasRole(OnChainRole.RELAYER_ROLE, relayer.address)).to.equal(true);
    });

    it("hai proxy độc lập không chia sẻ trạng thái", async function () {
      const { registry, admin, relayer } = await loadFixture(registryFixture);
      const other = await deployRegistry(admin, relayer);
      expect(await other.patientOwner(PATIENT_DID)).to.equal(ethers.ZeroAddress);
      expect(await registry.patientOwner(PATIENT_DID)).to.not.equal(ethers.ZeroAddress);
      expect((await other.facilities(FACILITY_B)).registeredAt).to.equal(0n);
    });
  });
});
