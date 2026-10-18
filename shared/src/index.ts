/**
 * @healthchain/shared — thư viện dùng chung cho contracts, backend và frontend.
 *
 * Phía trình duyệt nên import theo subpath (`@healthchain/shared/constants`, `/fhir`, `/crypto`)
 * để tránh kéo theo `merkletreejs` (cần `Buffer` của Node.js) trong `@healthchain/shared/merkle`.
 */
export * from "./constants";
export * from "./fhir";
export * from "./crypto";
export * from "./merkle";
