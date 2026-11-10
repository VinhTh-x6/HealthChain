import type { Wallet } from "ethers";
import * as api from "@/lib/api/endpoints";
import type { ChainInfo } from "@/lib/api/types";
import { signatureDeadline, signGrantConsent, signRevokeConsent, signShredRecord } from "@/lib/crypto/eip712";
import { signPreparedTx } from "@/lib/crypto/rawTx";

/** Thông tin chuỗi (domain EIP-712) gần như bất biến → cache trong phiên tải trang. */
let chainInfoPromise: Promise<ChainInfo> | null = null;
export function getChainInfoCached(): Promise<ChainInfo> {
  if (!chainInfoPromise) {
    chainInfoPromise = api.getChainInfo();
    chainInfoPromise.catch(() => {
      chainInfoPromise = null;
    });
  }
  return chainInfoPromise;
}

/** Admin / QTV / Bác sĩ: chuẩn bị → ký trên thiết bị → trả `signedTx` để gửi kèm yêu cầu nghiệp vụ. */
export async function prepareAndSign(
  wallet: Wallet,
  method: api.ClientTxMethod,
  args: Array<string | number | boolean>,
): Promise<string> {
  const { tx } = await api.prepareTx(method, args);
  return signPreparedTx(wallet, tx);
}

/** Bệnh nhân: lấy domain + nonce song song, đặt hạn chữ ký 10 phút. */
async function signingContext() {
  const [info, nonce] = await Promise.all([getChainInfoCached(), api.getNonce()]);
  return { domain: info.eip712Domain, nonce: Number(nonce.nextNonce), deadline: signatureDeadline() };
}

export async function signGrant(
  wallet: Wallet,
  params: { patientDidHash: string; doctorWallet: string; categoryBitmask: number; expiresAt: number },
) {
  const { domain, nonce, deadline } = await signingContext();
  const signature = await signGrantConsent(wallet, domain, {
    patientDidHash: params.patientDidHash,
    patientSigner: wallet.address,
    doctorWallet: params.doctorWallet,
    categoryBitmask: params.categoryBitmask,
    expiresAt: params.expiresAt,
    nonce,
    deadline,
  });
  return { signature, nonce, deadline };
}

export async function signRevoke(wallet: Wallet, params: { patientDidHash: string; doctorWallet: string }) {
  const { domain, nonce, deadline } = await signingContext();
  const signature = await signRevokeConsent(wallet, domain, {
    patientDidHash: params.patientDidHash,
    patientSigner: wallet.address,
    doctorWallet: params.doctorWallet,
    nonce,
    deadline,
  });
  return { signature, nonce, deadline };
}

export async function signShred(wallet: Wallet, params: { recordId: string; patientDidHash: string }) {
  const { domain, nonce, deadline } = await signingContext();
  const signature = await signShredRecord(wallet, domain, { ...params, nonce, deadline });
  return { signature, nonce, deadline };
}
