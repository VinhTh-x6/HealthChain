// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts/proxy/utils/UUPSUpgradeable.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {AccessControlUpgradeable} from "@openzeppelin/contracts-upgradeable/access/AccessControlUpgradeable.sol";
import {EIP712Upgradeable} from "@openzeppelin/contracts-upgradeable/utils/cryptography/EIP712Upgradeable.sol";
import {NoncesUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/NoncesUpgradeable.sol";

/**
 * @title HealthChainRegistry
 * @notice Sổ đăng ký on-chain của HealthChain EHR (SPEC §5): cơ sở y tế, bác sĩ, ràng buộc ví bệnh nhân,
 *         neo hash hồ sơ (đơn lẻ & Merkle Batch), Crypto-Shredding theo quyết định của cơ sở lưu trữ, chia sẻ quyền
 *         chi tiết bằng EIP-712 gasless, cấp cứu Break-Glass (mở ngay, trực lãnh đạo xác nhận sau, Quản lý hậu kiểm) có Rate Limit
 *         và nhật ký truy cập bất biến.
 *
 * @dev    Phân vai theo Luật Khám bệnh, chữa bệnh 15/2023/QH15:
 *         - Sở Y tế (`DEFAULT_ADMIN_ROLE`): cấp/đình chỉ giấy phép hoạt động cơ sở (Điều 51), thu hồi giấy phép
 *           hành nghề (Điều 28 — vĩnh viễn trên toàn mạng). KHÔNG đăng ký bác sĩ thay bệnh viện, KHÔNG xác nhận từng ca
 *           cấp cứu, KHÔNG tiêu hủy hồ sơ của bệnh viện, KHÔNG can thiệp ví ký của bệnh nhân.
 *         - Quản lý bệnh viện (`FACILITY_ADMIN_ROLE`): tiếp nhận / kết thúc làm việc của bác sĩ tại viện, phân công
 *           trực lãnh đạo, hậu kiểm ca cấp cứu của viện, tiêu hủy hồ sơ do viện lưu trữ khi có căn cứ pháp lý.
 *         - Cấp cứu khi người bệnh không tự quyết định được: người trực lãnh đạo của cơ sở quyết định.
 *
 * @dev ZERO PHI ON-CHAIN: hợp đồng chỉ lưu giá trị băm (`patientDidHash`, `dataHash`, `merkleRoot`, `reasonHash`...),
 *      mã cơ sở y tế dạng bytes32, bitmask danh mục, địa chỉ ví và mốc thời gian. Không lưu tên, CCCD, chẩn đoán.
 *
 *      Kiến trúc UUPS: toàn bộ trạng thái nằm trong struct namespaced ERC-7201
 *      (`healthchain.storage.HealthChainRegistry`) để nâng cấp an toàn. Bảo vệ reentrancy dùng
 *      `ReentrancyGuardTransient` (EIP-1153, không chiếm storage — thay cho `ReentrancyGuardUpgradeable`
 *      đã bị OpenZeppelin loại bỏ từ v5.5).
 */
contract HealthChainRegistry is
    Initializable,
    AccessControlUpgradeable,
    EIP712Upgradeable,
    NoncesUpgradeable,
    ReentrancyGuardTransient,
    UUPSUpgradeable
{
    // =============================================================
    //                           ROLES
    // =============================================================

    /// @notice Quản lý bệnh viện (tiếp nhận & kết thúc làm việc của bác sĩ thuộc viện mình).
    bytes32 public constant FACILITY_ADMIN_ROLE = keccak256("FACILITY_ADMIN_ROLE");
    /// @notice Bác sĩ đang hành nghề hợp lệ.
    bytes32 public constant DOCTOR_ROLE = keccak256("DOCTOR_ROLE");
    /// @notice Backend Relayer: chuyển tiếp meta-transaction EIP-712 và neo Merkle Batch.
    bytes32 public constant RELAYER_ROLE = keccak256("RELAYER_ROLE");

    // =============================================================
    //                         CONSTANTS
    // =============================================================

    /// @notice Bit danh mục Gói sinh tồn (EMERGENCY_SUMMARY) — duy nhất danh mục mở bởi Break-Glass.
    uint32 public constant EMERGENCY_SUMMARY_BIT = 1;
    /// @notice Bitmask chứa toàn bộ danh mục hợp lệ (6 danh mục, SPEC §3.4).
    uint32 public constant ALL_CATEGORIES_MASK = 63;
    /// @notice Quyền cấp cứu tự hết hạn sau 2 giờ.
    uint64 public constant EMERGENCY_ACCESS_DURATION = 2 hours;
    /// @notice Tối đa 5 lần mở Break-Glass / bác sĩ / ngày (UTC). Lượt xác nhận của trực lãnh đạo KHÔNG tính
    ///         hạn mức — nếu không, cả viện chỉ được 5 ca cấp cứu/ngày vì mọi ca đều qua cùng một người xác nhận.
    uint256 public constant MAX_EMERGENCY_PER_DAY = 5;

    /// @notice Giá trị `accessMode` trả về từ {hasAccess} (khớp `AccessMode` trong `@healthchain/shared`).
    uint8 public constant ACCESS_NONE = 0;
    uint8 public constant ACCESS_CONSENT = 1;
    uint8 public constant ACCESS_EMERGENCY = 2;

    /// @notice `accessType` lớn nhất hợp lệ cho {logAccess} (NORMAL..CONSENT_REVOKED = 0..4).
    uint8 public constant MAX_ACCESS_TYPE = 4;

    /// @dev Chuỗi kiểu EIP-712 — PHẢI trùng khớp `shared/src/constants/eip712.ts`.
    bytes32 public constant GRANT_CONSENT_TYPEHASH = keccak256(
        "GrantConsent(bytes32 patientDidHash,address patientSigner,address doctorWallet,uint32 categoryBitmask,uint64 expiresAt,uint256 nonce,uint256 deadline)"
    );
    bytes32 public constant REVOKE_CONSENT_TYPEHASH = keccak256(
        "RevokeConsent(bytes32 patientDidHash,address patientSigner,address doctorWallet,uint256 nonce,uint256 deadline)"
    );

    // =============================================================
    //                          STRUCTS
    // =============================================================

    struct Facility {
        bytes32 facilityCode;
        address admin;
        bool active;
        uint64 registeredAt;
    }

    struct Doctor {
        bytes32 facilityCode;
        address wallet;
        bool active;
        uint64 registeredAt;
        uint64 revokedAt;
    }

    struct RecordAnchor {
        bytes32 patientDidHash;
        bytes32 dataHash;
        bytes32 previousRecordId;
        bytes32 facilityCode;
        address creatorDoctor;
        uint32 categoryBitmask;
        uint16 version;
        uint64 timestamp;
        bool shredded;
    }

    struct MerkleBatch {
        bytes32 merkleRoot;
        uint32 recordCount;
        uint64 anchoredAt;
        address submitter;
    }

    struct Consent {
        uint32 categoryBitmask;
        uint64 grantedAt;
        uint64 expiresAt;
        bool revoked;
    }

    struct EmergencyRequest {
        bytes32 patientDidHash;
        bytes32 facilityCode;
        address requester;
        address reviewer;
        bytes32 reasonHash;
        uint64 requestedAt;
        uint64 reviewedAt;
        uint64 expiresAt;
        bool reviewed;
        bool confirmed;
        bool audited;
    }

    // =============================================================
    //                   STORAGE (ERC-7201 NAMESPACE)
    // =============================================================

    /// @custom:storage-location erc7201:healthchain.storage.HealthChainRegistry
    struct RegistryStorage {
        mapping(bytes32 facilityCode => Facility) facilities;
        mapping(address admin => bytes32 facilityCode) facilityOfAdmin;
        mapping(address wallet => Doctor) doctors;
        mapping(bytes32 patientDidHash => address wallet) patientOwner;
        mapping(address wallet => bytes32 patientDidHash) patientOfWallet;
        mapping(bytes32 recordId => RecordAnchor) records;
        mapping(bytes32 recordId => bytes32 nextRecordId) amendedBy;
        mapping(uint256 batchId => MerkleBatch) batches;
        mapping(bytes32 recordId => bool) shredded;
        mapping(bytes32 patientDidHash => mapping(address doctor => Consent)) consents;
        mapping(bytes32 requestId => EmergencyRequest) emergencyRequests;
        mapping(bytes32 patientDidHash => mapping(address doctor => uint64 expiresAt)) emergencyExpiresAt;
        mapping(address doctor => mapping(uint256 dayIndex => uint256 count)) emergencyDailyCount;
        /// @dev Bác sĩ đang được phân công trực lãnh đạo của từng cơ sở (người xác nhận ca cấp cứu).
        ///      Thêm ở CUỐI struct để giữ nguyên bố cục storage khi nâng cấp UUPS.
        mapping(bytes32 facilityCode => address doctor) dutyLeaders;
        /// @dev Sở Y tế đã thu hồi giấy phép hành nghề — vĩnh viễn, không cơ sở nào đăng ký lại được.
        mapping(address doctor => bool) licenseRevoked;
    }

    // keccak256(abi.encode(uint256(keccak256("healthchain.storage.HealthChainRegistry")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 private constant REGISTRY_STORAGE_LOCATION =
        0x5460353f0cc2eb3954eccd6dfeb9170a83cabef6659d45f4056dae584259c500;

    function _getRegistryStorage() private pure returns (RegistryStorage storage $) {
        assembly {
            $.slot := REGISTRY_STORAGE_LOCATION
        }
    }

    // =============================================================
    //                           EVENTS
    // =============================================================

    event FacilityRegistered(bytes32 indexed facilityCode, address indexed admin);
    event FacilityStatusChanged(bytes32 indexed facilityCode, bool active);
    event DoctorRegistered(address indexed doctor, bytes32 indexed facilityCode, address indexed registeredBy);
    event DoctorEmploymentEnded(address indexed doctor, bytes32 indexed facilityCode, address indexed endedBy);
    /// @notice Sở Y tế thu hồi giấy phép hành nghề (vĩnh viễn). `facilityCode` = cơ sở gần nhất của bác sĩ.
    event DoctorRevoked(address indexed doctor, bytes32 indexed facilityCode, address indexed revokedBy);
    event PatientRegistered(bytes32 indexed patientDidHash, address indexed wallet, address indexed registeredBy);
    event RecordAnchored(
        bytes32 indexed recordId,
        bytes32 indexed patientDidHash,
        bytes32 dataHash,
        bytes32 previousRecordId,
        bytes32 indexed facilityCode,
        address creatorDoctor,
        uint32 categoryBitmask,
        uint16 version
    );
    event MerkleBatchAnchored(uint256 indexed batchId, bytes32 merkleRoot, uint32 recordCount, address indexed submitter);
    event DutyLeaderAssigned(bytes32 indexed facilityCode, address indexed doctor, address indexed assignedBy);
    event RecordShredded(bytes32 indexed recordId, bytes32 indexed facilityCode, address indexed shreddedBy, bytes32 reasonHash);
    event ConsentGranted(
        bytes32 indexed patientDidHash,
        address indexed doctor,
        uint32 categoryBitmask,
        uint64 expiresAt,
        uint256 nonce
    );
    event ConsentRevoked(bytes32 indexed patientDidHash, address indexed doctor, uint256 nonce);
    event EmergencyAccessOpened(
        bytes32 indexed requestId,
        bytes32 indexed patientDidHash,
        bytes32 indexed facilityCode,
        address requester,
        bytes32 reasonHash,
        uint64 expiresAt
    );
    event EmergencyAccessReviewed(
        bytes32 indexed requestId, address indexed reviewer, bool confirmed, bytes32 reviewNoteHash
    );
    event EmergencyAudited(bytes32 indexed requestId, address indexed auditor, bytes32 auditNoteHash);
    event AccessLogged(
        bytes32 indexed recordId,
        bytes32 indexed patientDidHash,
        address indexed accessor,
        uint8 accessType,
        uint64 timestamp
    );

    // =============================================================
    //                           ERRORS
    // =============================================================

    error ZeroValue();
    error Unauthorized(address caller);
    error FacilityAlreadyRegistered(bytes32 facilityCode);
    error FacilityNotFound(bytes32 facilityCode);
    error FacilityInactive(bytes32 facilityCode);
    error AdminAlreadyAssigned(address admin);
    error DoctorAlreadyRegistered(address doctor);
    error DoctorNotFound(address doctor);
    error DoctorNotActive(address doctor);
    error DoctorLicenseRevoked(address doctor);
    error PatientAlreadyRegistered(bytes32 patientDidHash);
    error WalletAlreadyBound(address wallet);
    error PatientNotRegistered(bytes32 patientDidHash);
    error NotPatientOwner(bytes32 patientDidHash, address signer);
    error InvalidSignature();
    error SignatureExpired(uint256 deadline);
    error InvalidCategoryBitmask(uint32 categoryBitmask);
    error InvalidExpiry(uint64 expiresAt);
    error RecordAlreadyAnchored(bytes32 recordId);
    error RecordNotFound(bytes32 recordId);
    error RecordAlreadyAmended(bytes32 recordId, bytes32 nextRecordId);
    error RecordPatientMismatch(bytes32 recordId);
    error RecordAlreadyShredded(bytes32 recordId);
    error AmendmentFacilityMismatch(bytes32 recordId);
    error VersionOverflow(bytes32 recordId);
    error BatchAlreadyAnchored(uint256 batchId);
    error ConsentNotActive(bytes32 patientDidHash, address doctor);
    error EmergencyRequestExists(bytes32 requestId);
    error EmergencyRequestNotFound(bytes32 requestId);
    error EmergencyAlreadyReviewed(bytes32 requestId);
    error EmergencyAlreadyAudited(bytes32 requestId);
    error SelfReviewNotAllowed();
    error NotDutyLeader(address caller);
    error FacilityMismatch(bytes32 expected, bytes32 actual);
    error RateLimitExceeded(address doctor, uint256 dayIndex);
    error InvalidAccessType(uint8 accessType);

    // =============================================================
    //                         MODIFIERS
    // =============================================================

    modifier onlyActiveDoctor() {
        if (!_isActiveDoctor(msg.sender)) revert DoctorNotActive(msg.sender);
        _;
    }

    // =============================================================
    //                       INITIALIZATION
    // =============================================================

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    /**
     * @param admin   Sở Y tế (`DEFAULT_ADMIN_ROLE`) — nên là Multi-sig trong thực tế; duyệt nâng cấp UUPS.
     * @param relayer Backend Relayer (`RELAYER_ROLE`).
     */
    function initialize(address admin, address relayer) external initializer {
        if (admin == address(0) || relayer == address(0)) revert ZeroValue();
        __AccessControl_init();
        __EIP712_init("HealthChainRegistry", "1");
        __Nonces_init();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(RELAYER_ROLE, relayer);
    }

    /// @notice Phiên bản logic của implementation.
    function version() external pure virtual returns (string memory) {
        return "1.0.0";
    }

    /// @dev Chỉ Sở Y tế (`DEFAULT_ADMIN_ROLE`) được duyệt nâng cấp.
    function _authorizeUpgrade(address) internal override onlyRole(DEFAULT_ADMIN_ROLE) {}

    // =============================================================
    //            1. CƠ SỞ Y TẾ, BÁC SĨ & ĐỊNH DANH BỆNH NHÂN
    // =============================================================

    function registerFacility(bytes32 facilityCode, address facilityAdmin) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (facilityCode == bytes32(0) || facilityAdmin == address(0)) revert ZeroValue();
        RegistryStorage storage $ = _getRegistryStorage();
        if ($.facilities[facilityCode].registeredAt != 0) revert FacilityAlreadyRegistered(facilityCode);
        if ($.facilityOfAdmin[facilityAdmin] != bytes32(0)) revert AdminAlreadyAssigned(facilityAdmin);

        $.facilities[facilityCode] = Facility({
            facilityCode: facilityCode,
            admin: facilityAdmin,
            active: true,
            registeredAt: uint64(block.timestamp)
        });
        $.facilityOfAdmin[facilityAdmin] = facilityCode;
        _grantRole(FACILITY_ADMIN_ROLE, facilityAdmin);
        emit FacilityRegistered(facilityCode, facilityAdmin);
    }

    /// @notice Tạm ngưng / kích hoạt lại cơ sở y tế. Khi ngưng, mọi bác sĩ thuộc cơ sở mất quyền ngay lập tức.
    function setFacilityStatus(bytes32 facilityCode, bool active) external onlyRole(DEFAULT_ADMIN_ROLE) {
        Facility storage facility = _getRegistryStorage().facilities[facilityCode];
        if (facility.registeredAt == 0) revert FacilityNotFound(facilityCode);
        facility.active = active;
        emit FacilityStatusChanged(facilityCode, active);
    }

    /**
     * @notice Quản lý của chính bệnh viện tiếp nhận bác sĩ vào làm việc tại viện.
     * @dev Sở Y tế không đăng ký bác sĩ thay bệnh viện (quan hệ lao động là của cơ sở). Bác sĩ đã kết thúc làm việc
     *      ở cơ sở cũ được cơ sở khác tiếp nhận lại (chuyển công tác); `registeredAt` mới làm mọi consent / quyền cấp
     *      cứu cấp trong lần làm việc trước mất hiệu lực (xem {hasAccess}). Bác sĩ bị thu hồi giấy phép thì không.
     */
    function registerDoctor(bytes32 facilityCode, address doctorWallet) external {
        if (doctorWallet == address(0)) revert ZeroValue();
        RegistryStorage storage $ = _getRegistryStorage();
        Facility storage facility = $.facilities[facilityCode];
        if (facility.registeredAt == 0) revert FacilityNotFound(facilityCode);
        _checkOwnFacilityAdmin(facility);
        if (!facility.active) revert FacilityInactive(facilityCode);
        if ($.licenseRevoked[doctorWallet]) revert DoctorLicenseRevoked(doctorWallet);
        if ($.doctors[doctorWallet].active) revert DoctorAlreadyRegistered(doctorWallet);

        $.doctors[doctorWallet] = Doctor({
            facilityCode: facilityCode,
            wallet: doctorWallet,
            active: true,
            registeredAt: uint64(block.timestamp),
            revokedAt: 0
        });
        _grantRole(DOCTOR_ROLE, doctorWallet);
        emit DoctorRegistered(doctorWallet, facilityCode, msg.sender);
    }

    /**
     * @notice Quản lý bệnh viện kết thúc làm việc của bác sĩ tại viện (nghỉ việc, chuyển công tác, hết hợp đồng).
     * @dev Không phải chế tài: giấy phép hành nghề vẫn còn, cơ sở khác có thể tiếp nhận lại qua {registerDoctor}.
     *      Mất quyền truy cập ngay lập tức; bỏ phân công trực lãnh đạo nếu đang trực.
     */
    function endDoctorEmployment(address doctorWallet) external {
        RegistryStorage storage $ = _getRegistryStorage();
        Doctor storage doctor = $.doctors[doctorWallet];
        if (doctor.registeredAt == 0) revert DoctorNotFound(doctorWallet);
        _checkOwnFacilityAdmin($.facilities[doctor.facilityCode]);
        if (!doctor.active) revert DoctorNotActive(doctorWallet);

        _deactivateDoctor($, doctor, doctorWallet);
        emit DoctorEmploymentEnded(doctorWallet, doctor.facilityCode, msg.sender);
    }

    /**
     * @notice Sở Y tế thu hồi giấy phép hành nghề (Luật KCB 2023 Điều 28) — vĩnh viễn trên toàn mạng.
     * @dev Vô hiệu tức thì mọi quyền truy cập (consent & cấp cứu); không cơ sở nào đăng ký lại được ví này.
     *      Áp dụng cả với bác sĩ đang không làm việc ở đâu (đã kết thúc làm việc).
     */
    function revokeDoctor(address doctorWallet) external onlyRole(DEFAULT_ADMIN_ROLE) {
        RegistryStorage storage $ = _getRegistryStorage();
        Doctor storage doctor = $.doctors[doctorWallet];
        if (doctor.registeredAt == 0) revert DoctorNotFound(doctorWallet);
        if ($.licenseRevoked[doctorWallet]) revert DoctorLicenseRevoked(doctorWallet);

        $.licenseRevoked[doctorWallet] = true;
        if (doctor.active) _deactivateDoctor($, doctor, doctorWallet);
        emit DoctorRevoked(doctorWallet, doctor.facilityCode, msg.sender);
    }

    /**
     * @notice Phân công bác sĩ trực lãnh đạo của cơ sở — người xác nhận sau các ca cấp cứu Break-Glass.
     * @dev Chỉ Quản lý của chính bệnh viện (lịch trực do bệnh viện phân công, không phải Sở Y tế).
     *      `doctorWallet = address(0)` để bỏ phân công.
     */
    function setDutyLeader(bytes32 facilityCode, address doctorWallet) external {
        RegistryStorage storage $ = _getRegistryStorage();
        Facility storage facility = $.facilities[facilityCode];
        if (facility.registeredAt == 0) revert FacilityNotFound(facilityCode);
        _checkOwnFacilityAdmin(facility);
        if (doctorWallet != address(0)) {
            if (!_isActiveDoctor(doctorWallet)) revert DoctorNotActive(doctorWallet);
            bytes32 doctorFacility = $.doctors[doctorWallet].facilityCode;
            if (doctorFacility != facilityCode) revert FacilityMismatch(facilityCode, doctorFacility);
        }
        $.dutyLeaders[facilityCode] = doctorWallet;
        emit DutyLeaderAssigned(facilityCode, doctorWallet, msg.sender);
    }

    /**
     * @notice Ràng buộc 1-1 `patientDidHash` ↔ ví ký ECDSA của bệnh nhân (chỉ 1 lần).
     * @dev Chỉ Relayer (backend gửi hộ sau khi bệnh nhân đăng ký tài khoản) — quyền tối thiểu: Sở Y tế và bác sĩ
     *      không cần, và không ai được đổi ví ký của bệnh nhân sau khi đã ràng buộc. Mọi chữ ký EIP-712 của bệnh
     *      nhân được đối chiếu với `patientOwner[patientDidHash]`.
     */
    function registerPatient(bytes32 patientDidHash, address patientWallet) external onlyRole(RELAYER_ROLE) {
        if (patientDidHash == bytes32(0) || patientWallet == address(0)) revert ZeroValue();
        RegistryStorage storage $ = _getRegistryStorage();
        if ($.patientOwner[patientDidHash] != address(0)) revert PatientAlreadyRegistered(patientDidHash);
        if ($.patientOfWallet[patientWallet] != bytes32(0)) revert WalletAlreadyBound(patientWallet);

        $.patientOwner[patientDidHash] = patientWallet;
        $.patientOfWallet[patientWallet] = patientDidHash;
        emit PatientRegistered(patientDidHash, patientWallet, msg.sender);
    }

    // =============================================================
    //                 2. NEO HỒ SƠ & MERKLE BATCH
    // =============================================================

    /**
     * @notice Neo 1 hồ sơ (dùng để demo/benchmark). `previousRecordId != 0` ⇒ bản đính chính `version + 1`.
     * @dev Chuỗi phiên bản là tuyến tính: mỗi bản chỉ được đính chính 1 lần, cùng bệnh nhân và cùng cơ sở y tế.
     */
    function anchorSingleRecord(
        bytes32 recordId,
        bytes32 patientDidHash,
        bytes32 dataHash,
        bytes32 previousRecordId,
        uint32 categoryBitmask
    ) external onlyActiveDoctor {
        if (recordId == bytes32(0) || dataHash == bytes32(0)) revert ZeroValue();
        _checkBitmask(categoryBitmask);
        RegistryStorage storage $ = _getRegistryStorage();
        if ($.patientOwner[patientDidHash] == address(0)) revert PatientNotRegistered(patientDidHash);
        if ($.records[recordId].timestamp != 0) revert RecordAlreadyAnchored(recordId);

        bytes32 facilityCode = $.doctors[msg.sender].facilityCode;
        uint16 recordVersion = 1;
        if (previousRecordId != bytes32(0)) {
            RecordAnchor storage prev = $.records[previousRecordId];
            if (prev.timestamp == 0) revert RecordNotFound(previousRecordId);
            if (prev.patientDidHash != patientDidHash) revert RecordPatientMismatch(previousRecordId);
            if (prev.shredded) revert RecordAlreadyShredded(previousRecordId);
            if (prev.facilityCode != facilityCode) revert AmendmentFacilityMismatch(previousRecordId);
            bytes32 next = $.amendedBy[previousRecordId];
            if (next != bytes32(0)) revert RecordAlreadyAmended(previousRecordId, next);
            if (prev.version == type(uint16).max) revert VersionOverflow(previousRecordId);
            recordVersion = prev.version + 1;
            $.amendedBy[previousRecordId] = recordId;
        }

        $.records[recordId] = RecordAnchor({
            patientDidHash: patientDidHash,
            dataHash: dataHash,
            previousRecordId: previousRecordId,
            facilityCode: facilityCode,
            creatorDoctor: msg.sender,
            categoryBitmask: categoryBitmask,
            version: recordVersion,
            timestamp: uint64(block.timestamp),
            shredded: false
        });
        emit RecordAnchored(
            recordId, patientDidHash, dataHash, previousRecordId, facilityCode, msg.sender, categoryBitmask, recordVersion
        );
    }

    /// @notice Neo gốc Merkle của một lô hồ sơ (cơ chế sản xuất chính do Outbox Worker gửi).
    function anchorMerkleBatch(uint256 batchId, bytes32 merkleRoot, uint32 recordCount)
        external
        onlyRole(RELAYER_ROLE)
    {
        if (merkleRoot == bytes32(0) || recordCount == 0) revert ZeroValue();
        RegistryStorage storage $ = _getRegistryStorage();
        if ($.batches[batchId].anchoredAt != 0) revert BatchAlreadyAnchored(batchId);

        $.batches[batchId] = MerkleBatch({
            merkleRoot: merkleRoot,
            recordCount: recordCount,
            anchoredAt: uint64(block.timestamp),
            submitter: msg.sender
        });
        emit MerkleBatchAnchored(batchId, merkleRoot, recordCount, msg.sender);
    }

    /**
     * @notice Kiểm chứng lá `leafHash` thuộc lô `batchId`.
     * @dev `leafHash` phải được tạo bằng {computeRecordLeaf} (băm kép) — khớp `hashRecordLeaf` của `@healthchain/shared`.
     */
    function verifyRecordInBatch(uint256 batchId, bytes32 leafHash, bytes32[] calldata proof)
        external
        view
        returns (bool)
    {
        MerkleBatch storage batch = _getRegistryStorage().batches[batchId];
        if (batch.anchoredAt == 0) return false;
        return MerkleProof.verifyCalldata(proof, batch.merkleRoot, leafHash);
    }

    /// @notice Lá Merkle chuẩn của một hồ sơ: `keccak256(bytes.concat(keccak256(abi.encode(recordId, dataHash))))`.
    function computeRecordLeaf(bytes32 recordId, bytes32 dataHash) public pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(recordId, dataHash))));
    }

    /**
     * @notice Crypto-Shredding theo quyết định của cơ sở y tế đang lưu trữ hồ sơ (hết thời hạn lưu trữ, lập nhầm
     *         người bệnh, quyết định của cơ quan có thẩm quyền...). Backend đã xóa ciphertext + mọi wrapped DEK.
     * @dev Chỉ Quản lý bệnh viện của chính cơ sở `facilityCode`. Người bệnh không tự tiêu hủy được vì hồ sơ bệnh án bắt buộc
     *      lưu trữ theo Luật Khám bệnh, chữa bệnh. Hồ sơ neo đơn lẻ: hợp đồng đối chiếu `facilityCode` on-chain;
     *      hồ sơ chỉ nằm trong Merkle Batch (lá không chứa mã cơ sở): backend xác minh cơ sở trước khi chấp nhận.
     * @param reasonHash Băm lý do tiêu hủy (lý do dạng rõ chỉ lưu off-chain).
     */
    function shredRecord(bytes32 recordId, bytes32 facilityCode, bytes32 reasonHash) external {
        if (recordId == bytes32(0) || reasonHash == bytes32(0)) revert ZeroValue();
        RegistryStorage storage $ = _getRegistryStorage();
        Facility storage facility = $.facilities[facilityCode];
        if (facility.registeredAt == 0) revert FacilityNotFound(facilityCode);
        _checkOwnFacilityAdmin(facility);
        if ($.shredded[recordId]) revert RecordAlreadyShredded(recordId);

        RecordAnchor storage record = $.records[recordId];
        if (record.timestamp != 0 && record.facilityCode != facilityCode) {
            revert FacilityMismatch(record.facilityCode, facilityCode);
        }

        $.shredded[recordId] = true;
        if (record.timestamp != 0) record.shredded = true;
        emit RecordShredded(recordId, facilityCode, msg.sender, reasonHash);
    }

    // =============================================================
    //             3. PHÂN QUYỀN CHI TIẾT (EIP-712 GASLESS)
    // =============================================================

    /**
     * @notice Bệnh nhân cấp quyền xem theo danh mục + thời hạn cho bác sĩ (Relayer gửi giao dịch hộ).
     * @dev Bắt buộc: `patientOwner[patientDidHash] == patientSigner == recoveredSigner`, `nonce` tăng dần, `deadline`.
     *      Cấp lại sẽ ghi đè consent cũ (kể cả đã thu hồi).
     */
    function grantConsentWithSig(
        bytes32 patientDidHash,
        address patientSigner,
        address doctorWallet,
        uint32 categoryBitmask,
        uint64 expiresAt,
        uint256 deadline,
        bytes calldata signature
    ) external onlyRole(RELAYER_ROLE) nonReentrant {
        _checkDeadline(deadline);
        _checkPatientOwner(patientDidHash, patientSigner);
        if (!_isActiveDoctor(doctorWallet)) revert DoctorNotActive(doctorWallet);
        _checkBitmask(categoryBitmask);
        if (expiresAt <= block.timestamp) revert InvalidExpiry(expiresAt);

        uint256 nonce = _useNonce(patientSigner);
        bytes32 structHash = keccak256(
            abi.encode(
                GRANT_CONSENT_TYPEHASH,
                patientDidHash,
                patientSigner,
                doctorWallet,
                categoryBitmask,
                expiresAt,
                nonce,
                deadline
            )
        );
        _checkSignature(structHash, patientSigner, signature);

        _getRegistryStorage().consents[patientDidHash][doctorWallet] = Consent({
            categoryBitmask: categoryBitmask,
            grantedAt: uint64(block.timestamp),
            expiresAt: expiresAt,
            revoked: false
        });
        emit ConsentGranted(patientDidHash, doctorWallet, categoryBitmask, expiresAt, nonce);
    }

    /// @notice Bệnh nhân thu hồi quyền xem ngay lập tức (Relayer gửi giao dịch hộ).
    function revokeConsentWithSig(
        bytes32 patientDidHash,
        address patientSigner,
        address doctorWallet,
        uint256 deadline,
        bytes calldata signature
    ) external onlyRole(RELAYER_ROLE) nonReentrant {
        _checkDeadline(deadline);
        _checkPatientOwner(patientDidHash, patientSigner);
        Consent storage consent = _getRegistryStorage().consents[patientDidHash][doctorWallet];
        if (consent.grantedAt == 0 || consent.revoked) revert ConsentNotActive(patientDidHash, doctorWallet);

        uint256 nonce = _useNonce(patientSigner);
        bytes32 structHash =
            keccak256(abi.encode(REVOKE_CONSENT_TYPEHASH, patientDidHash, patientSigner, doctorWallet, nonce, deadline));
        _checkSignature(structHash, patientSigner, signature);

        consent.revoked = true;
        emit ConsentRevoked(patientDidHash, doctorWallet, nonce);
    }

    /**
     * @notice Kiểm tra quyền O(1): bác sĩ & cơ sở còn hoạt động, consent đúng danh mục + còn hạn + chưa thu hồi,
     *         hoặc quyền cấp cứu còn hạn (chỉ cho Gói sinh tồn).
     * @dev Chỉ tính quyền được cấp trong lần làm việc HIỆN TẠI của bác sĩ (`>= registeredAt`): bác sĩ nghỉ việc rồi
     *      được cơ sở khác tiếp nhận không mang theo quyền cũ — bệnh nhân phải cấp lại.
     * @param categoryBit Bit (hoặc tập bit) danh mục cần truy cập — phải được cấp đủ toàn bộ.
     * @return isAllowed  Có quyền hay không.
     * @return accessMode {ACCESS_NONE} | {ACCESS_CONSENT} | {ACCESS_EMERGENCY}.
     */
    function hasAccess(bytes32 patientDidHash, address doctorWallet, uint32 categoryBit)
        external
        view
        returns (bool isAllowed, uint8 accessMode)
    {
        if (categoryBit == 0 || !_isActiveDoctor(doctorWallet)) return (false, ACCESS_NONE);
        RegistryStorage storage $ = _getRegistryStorage();
        uint64 employedSince = $.doctors[doctorWallet].registeredAt;

        Consent storage consent = $.consents[patientDidHash][doctorWallet];
        if (
            !consent.revoked && block.timestamp < consent.expiresAt && consent.grantedAt >= employedSince
                && (consent.categoryBitmask & categoryBit) == categoryBit
        ) {
            return (true, ACCESS_CONSENT);
        }
        uint64 emergencyExpiry = $.emergencyExpiresAt[patientDidHash][doctorWallet];
        if (
            categoryBit == EMERGENCY_SUMMARY_BIT && block.timestamp < emergencyExpiry
                && emergencyExpiry - EMERGENCY_ACCESS_DURATION >= employedSince
        ) {
            return (true, ACCESS_EMERGENCY);
        }
        return (false, ACCESS_NONE);
    }

    // =============================================================
    //                4. CẤP CỨU BREAK-GLASS & HẬU KIỂM
    // =============================================================

    /**
     * @notice Bác sĩ cấp cứu mở Gói sinh tồn của bệnh nhân NGAY (2 giờ) — không chờ ai duyệt, vì người bệnh không
     *         tự quyết định được và điều trị không được chậm. Chống lạm dụng bằng kiểm soát SAU: hạn mức theo ngày,
     *         sự kiện on-chain báo bệnh nhân ngay, trực lãnh đạo xác nhận sau và Quản lý bệnh viện hậu kiểm.
     * @dev `reasonHash` = băm lý do (không lưu lý do dạng rõ). Chỉ mở bit Gói sinh tồn (xem {hasAccess}).
     */
    function openEmergencyAccess(bytes32 requestId, bytes32 patientDidHash, bytes32 reasonHash)
        external
        onlyActiveDoctor
    {
        if (requestId == bytes32(0) || reasonHash == bytes32(0)) revert ZeroValue();
        RegistryStorage storage $ = _getRegistryStorage();
        if ($.patientOwner[patientDidHash] == address(0)) revert PatientNotRegistered(patientDidHash);
        if ($.emergencyRequests[requestId].requestedAt != 0) revert EmergencyRequestExists(requestId);
        _consumeEmergencyQuota(msg.sender);

        bytes32 facilityCode = $.doctors[msg.sender].facilityCode;
        uint64 expiresAt = uint64(block.timestamp) + EMERGENCY_ACCESS_DURATION;
        EmergencyRequest storage request = $.emergencyRequests[requestId];
        request.patientDidHash = patientDidHash;
        request.facilityCode = facilityCode;
        request.requester = msg.sender;
        request.reasonHash = reasonHash;
        request.requestedAt = uint64(block.timestamp);
        request.expiresAt = expiresAt;
        $.emergencyExpiresAt[patientDidHash][msg.sender] = expiresAt;
        emit EmergencyAccessOpened(requestId, patientDidHash, facilityCode, msg.sender, reasonHash, expiresAt);
    }

    /**
     * @notice Bác sĩ trực lãnh đạo của cơ sở (khác người mở) xác nhận SAU ca cấp cứu. Luật KCB 2023: khi người bệnh
     *         không tự quyết định được và không có người đại diện, người trực lãnh đạo của cơ sở quyết định.
     * @dev `confirmed = false` (không xác nhận) bắt buộc kèm `reviewNoteHash` và đóng quyền xem ngay nếu còn hiệu lực.
     *      Ca do chính trực lãnh đạo mở không tự xác nhận được — chuyển thẳng Quản lý bệnh viện hậu kiểm.
     */
    function reviewEmergencyAccess(bytes32 requestId, bool confirmed, bytes32 reviewNoteHash)
        external
        onlyActiveDoctor
    {
        if (!confirmed && reviewNoteHash == bytes32(0)) revert ZeroValue();
        RegistryStorage storage $ = _getRegistryStorage();
        EmergencyRequest storage request = $.emergencyRequests[requestId];
        if (request.requestedAt == 0) revert EmergencyRequestNotFound(requestId);
        if (request.reviewed) revert EmergencyAlreadyReviewed(requestId);
        if (msg.sender == request.requester) revert SelfReviewNotAllowed();
        bytes32 reviewerFacility = $.doctors[msg.sender].facilityCode;
        if (reviewerFacility != request.facilityCode) revert FacilityMismatch(request.facilityCode, reviewerFacility);
        if ($.dutyLeaders[request.facilityCode] != msg.sender) revert NotDutyLeader(msg.sender);

        request.reviewer = msg.sender;
        request.reviewedAt = uint64(block.timestamp);
        request.reviewed = true;
        request.confirmed = confirmed;
        if (!confirmed && request.expiresAt > block.timestamp) {
            uint64 nowTs = uint64(block.timestamp);
            // Chỉ đóng đúng lần mở này: nếu bác sĩ đã mở lại ca mới cho cùng bệnh nhân thì hạn của ca mới giữ nguyên.
            if ($.emergencyExpiresAt[request.patientDidHash][request.requester] == request.expiresAt) {
                $.emergencyExpiresAt[request.patientDidHash][request.requester] = nowTs;
            }
            request.expiresAt = nowTs;
        }
        emit EmergencyAccessReviewed(requestId, msg.sender, confirmed, reviewNoteHash);
    }

    /**
     * @notice Quản lý bệnh viện của cơ sở nơi xảy ra ca cấp cứu xác nhận đã hậu kiểm (phòng Kế hoạch tổng hợp / Quản lý chất lượng).
     * @dev Sở Y tế chỉ giám sát, thanh tra (đọc nhật ký), không ký hậu kiểm thay bệnh viện.
     */
    function markEmergencyAudited(bytes32 requestId, bytes32 auditNoteHash) external {
        if (auditNoteHash == bytes32(0)) revert ZeroValue();
        RegistryStorage storage $ = _getRegistryStorage();
        EmergencyRequest storage request = $.emergencyRequests[requestId];
        if (request.requestedAt == 0) revert EmergencyRequestNotFound(requestId);
        _checkOwnFacilityAdmin($.facilities[request.facilityCode]);
        // Hậu kiểm không chờ trực lãnh đạo xác nhận: Quản lý kiểm tra MỌI ca, kể cả ca chưa/không được xác nhận.
        if (request.audited) revert EmergencyAlreadyAudited(requestId);

        request.audited = true;
        emit EmergencyAudited(requestId, msg.sender, auditNoteHash);
    }

    // =============================================================
    //                5. NHẬT KÝ TRUY CẬP BẤT BIẾN
    // =============================================================

    /**
     * @notice Ghi một lượt truy cập vào nhật ký bất biến (event `AccessLogged`).
     * @dev Relayer ghi hộ cho bất kỳ ai; bác sĩ đang hoạt động chỉ được tự ghi cho chính mình.
     */
    function logAccess(bytes32 recordId, bytes32 patientDidHash, address accessor, uint8 accessType) external {
        if (!hasRole(RELAYER_ROLE, msg.sender)) {
            if (!_isActiveDoctor(msg.sender) || accessor != msg.sender) revert Unauthorized(msg.sender);
        }
        if (accessor == address(0)) revert ZeroValue();
        if (accessType > MAX_ACCESS_TYPE) revert InvalidAccessType(accessType);
        if (_getRegistryStorage().patientOwner[patientDidHash] == address(0)) {
            revert PatientNotRegistered(patientDidHash);
        }
        emit AccessLogged(recordId, patientDidHash, accessor, accessType, uint64(block.timestamp));
    }

    // =============================================================
    //                         VIEW GETTERS
    // =============================================================

    function facilities(bytes32 facilityCode) external view returns (Facility memory) {
        return _getRegistryStorage().facilities[facilityCode];
    }

    function facilityOfAdmin(address admin) external view returns (bytes32) {
        return _getRegistryStorage().facilityOfAdmin[admin];
    }

    function doctors(address wallet) external view returns (Doctor memory) {
        return _getRegistryStorage().doctors[wallet];
    }

    function isActiveDoctor(address wallet) external view returns (bool) {
        return _isActiveDoctor(wallet);
    }

    function patientOwner(bytes32 patientDidHash) external view returns (address) {
        return _getRegistryStorage().patientOwner[patientDidHash];
    }

    function patientOfWallet(address wallet) external view returns (bytes32) {
        return _getRegistryStorage().patientOfWallet[wallet];
    }

    function records(bytes32 recordId) external view returns (RecordAnchor memory) {
        return _getRegistryStorage().records[recordId];
    }

    function amendedBy(bytes32 recordId) external view returns (bytes32) {
        return _getRegistryStorage().amendedBy[recordId];
    }

    function merkleBatches(uint256 batchId) external view returns (MerkleBatch memory) {
        return _getRegistryStorage().batches[batchId];
    }

    function isShredded(bytes32 recordId) external view returns (bool) {
        return _getRegistryStorage().shredded[recordId];
    }

    function consents(bytes32 patientDidHash, address doctorWallet) external view returns (Consent memory) {
        return _getRegistryStorage().consents[patientDidHash][doctorWallet];
    }

    function emergencyRequests(bytes32 requestId) external view returns (EmergencyRequest memory) {
        return _getRegistryStorage().emergencyRequests[requestId];
    }

    function emergencyExpiresAt(bytes32 patientDidHash, address doctorWallet) external view returns (uint64) {
        return _getRegistryStorage().emergencyExpiresAt[patientDidHash][doctorWallet];
    }

    /// @notice Giấy phép hành nghề của bác sĩ đã bị Sở Y tế thu hồi (vĩnh viễn) hay chưa.
    function isLicenseRevoked(address doctorWallet) external view returns (bool) {
        return _getRegistryStorage().licenseRevoked[doctorWallet];
    }

    function dutyLeader(bytes32 facilityCode) external view returns (address) {
        return _getRegistryStorage().dutyLeaders[facilityCode];
    }

    function emergencyDailyCount(address doctorWallet, uint256 dayIndex) external view returns (uint256) {
        return _getRegistryStorage().emergencyDailyCount[doctorWallet][dayIndex];
    }

    /// @notice Domain separator EIP-712 hiện hành (tiện cho client đối chiếu).
    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // =============================================================
    //                      INTERNAL HELPERS
    // =============================================================

    function _isActiveDoctor(address wallet) internal view returns (bool) {
        RegistryStorage storage $ = _getRegistryStorage();
        Doctor storage doctor = $.doctors[wallet];
        return doctor.active && hasRole(DOCTOR_ROLE, wallet) && $.facilities[doctor.facilityCode].active;
    }

    /// @dev Vô hiệu bác sĩ tức thì: mất DOCTOR_ROLE, bỏ phân công trực lãnh đạo nếu đang trực.
    function _deactivateDoctor(RegistryStorage storage $, Doctor storage doctor, address doctorWallet) private {
        doctor.active = false;
        doctor.revokedAt = uint64(block.timestamp);
        _revokeRole(DOCTOR_ROLE, doctorWallet);
        if ($.dutyLeaders[doctor.facilityCode] == doctorWallet) {
            delete $.dutyLeaders[doctor.facilityCode];
            emit DutyLeaderAssigned(doctor.facilityCode, address(0), msg.sender);
        }
    }

    /// @dev Đúng Quản lý của bệnh viện `facility` (Sở Y tế không thay bệnh viện thực hiện nghiệp vụ nội bộ).
    function _checkOwnFacilityAdmin(Facility storage facility) private view {
        if (facility.admin != msg.sender || !hasRole(FACILITY_ADMIN_ROLE, msg.sender)) {
            revert Unauthorized(msg.sender);
        }
    }

    function _checkBitmask(uint32 categoryBitmask) private pure {
        if (categoryBitmask == 0 || (categoryBitmask & ~ALL_CATEGORIES_MASK) != 0) {
            revert InvalidCategoryBitmask(categoryBitmask);
        }
    }

    function _checkDeadline(uint256 deadline) private view {
        if (block.timestamp > deadline) revert SignatureExpired(deadline);
    }

    /// @dev Chống giả mạo chủ sở hữu: ví ký phải đúng là ví đã ràng buộc với `patientDidHash`.
    function _checkPatientOwner(bytes32 patientDidHash, address patientSigner) private view {
        address owner = _getRegistryStorage().patientOwner[patientDidHash];
        if (owner == address(0)) revert PatientNotRegistered(patientDidHash);
        if (owner != patientSigner) revert NotPatientOwner(patientDidHash, patientSigner);
    }

    /// @dev Khôi phục người ký từ digest EIP-712 (OZ ECDSA từ chối chữ ký malleable `s` cao / sai độ dài).
    function _checkSignature(bytes32 structHash, address expectedSigner, bytes calldata signature) private view {
        // Cả `recovered` lẫn `err` đều được kiểm tra; chỉ bỏ qua `errArg` (giá trị gỡ lỗi) — xem SECURITY_REVIEW.md §4.
        // slither-disable-next-line unused-return
        (address recovered, ECDSA.RecoverError err,) =
            ECDSA.tryRecoverCalldata(_hashTypedDataV4(structHash), signature);
        if (err != ECDSA.RecoverError.NoError || recovered != expectedSigner) revert InvalidSignature();
    }

    function _consumeEmergencyQuota(address doctorWallet) private {
        uint256 dayIndex = block.timestamp / 1 days;
        RegistryStorage storage $ = _getRegistryStorage();
        uint256 count = $.emergencyDailyCount[doctorWallet][dayIndex];
        if (count >= MAX_EMERGENCY_PER_DAY) revert RateLimitExceeded(doctorWallet, dayIndex);
        $.emergencyDailyCount[doctorWallet][dayIndex] = count + 1;
    }
}
