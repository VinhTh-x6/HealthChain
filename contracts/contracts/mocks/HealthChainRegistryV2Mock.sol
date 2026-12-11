// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {HealthChainRegistry} from "../HealthChainRegistry.sol";

/**
 * @title HealthChainRegistryV2Mock
 * @notice CHỈ DÙNG CHO TEST — mô phỏng bản nâng cấp UUPS: giữ nguyên toàn bộ trạng thái V1,
 *         thêm một namespace ERC-7201 mới và một `reinitializer(2)`.
 * @custom:oz-upgrades-from HealthChainRegistry
 * @dev Bản nâng cấp KHÔNG được chạy lại `initialize` của V1 (trạng thái đã tồn tại sau proxy) — logic khởi tạo mới
 *      nằm trong `reinitializer(2)`. Vì vậy bỏ qua có chủ đích kiểm tra `missing-initializer` của plugin.
 * @custom:oz-upgrades-unsafe-allow missing-initializer
 */
contract HealthChainRegistryV2Mock is HealthChainRegistry {
    /// @custom:storage-location erc7201:healthchain.storage.HealthChainRegistryV2
    struct RegistryV2Storage {
        string upgradeNote;
    }

    // keccak256(abi.encode(uint256(keccak256("healthchain.storage.HealthChainRegistryV2")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 private constant REGISTRY_V2_STORAGE_LOCATION =
        0xffd2dcc2f37501d6c98793d6dc0ba2dea680a1917ff4452fc56501773857f900;

    function _getRegistryV2Storage() private pure returns (RegistryV2Storage storage $) {
        assembly {
            $.slot := REGISTRY_V2_STORAGE_LOCATION
        }
    }

    function initializeV2(string calldata note) external reinitializer(2) onlyRole(DEFAULT_ADMIN_ROLE) {
        _getRegistryV2Storage().upgradeNote = note;
    }

    function upgradeNote() external view returns (string memory) {
        return _getRegistryV2Storage().upgradeNote;
    }

    function version() external pure override returns (string memory) {
        return "2.0.0";
    }
}
