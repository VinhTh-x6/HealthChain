import fs from "node:fs";
import type { Express } from "express";
import { Wallet, type TypedDataField } from "ethers";
import supertest from "supertest";
import { combineEncodedShares } from "@healthchain/shared/crypto";
import { createApp } from "../../src/app";
import { createRuntime, type Runtime } from "../../src/bootstrap";
import { eip712Domain } from "../../src/chain/registry";
import { loadConfig } from "../../src/config/env";
import type { AppContext } from "../../src/context";
import { EventIndexer } from "../../src/workers/eventIndexer";
import { OutboxWorker } from "../../src/workers/outboxWorker";
import type { KeyBundle } from "../../src/services/schemas";
import {
  encryptFhirRecord,
  openKeyBundle,
  unwrapMasterKeyWithPassword,
  unwrapShareWithPassword,
  type EncryptedRecord,
} from "../../prisma/demo/clientCrypto";
import type { DemoSecrets, DemoUserSecret } from "../../prisma/demo/seedDemo";
import { SECRETS_FILE } from "../setup/paths";

export type Agent = ReturnType<typeof supertest>;

/** Người dùng demo đã đăng nhập + khóa đã mở trên "thiết bị" (mô phỏng trình duyệt). */
export interface Actor {
  key: string;
  id: string;
  email: string;
  fullName: string;
  token: string;
  wallet: Wallet;
  rsaPublicKey: string;
  rsaPrivateKey: string;
}

export interface Harness {
  runtime: Runtime;
  ctx: AppContext;
  app: Express;
  http: Agent;
  worker: OutboxWorker;
  indexer: EventIndexer;
  secrets: DemoSecrets;
  actor(key: string): Promise<Actor>;
  close(): Promise<void>;
}

export function readSecrets(): DemoSecrets {
  return JSON.parse(fs.readFileSync(SECRETS_FILE, "utf8")) as DemoSecrets;
}

export async function createHarness(envOverrides: Record<string, string> = {}): Promise<Harness> {
  const config = loadConfig({ ...process.env, ...envOverrides });
  const runtime = await createRuntime(config);
  const app = createApp(runtime.ctx);
  const http = supertest(app);
  const worker = new OutboxWorker({
    prisma: runtime.ctx.prisma,
    sender: runtime.relayer,
    reader: runtime.ctx.reader,
    options: config.outbox,
  });
  const indexer = new EventIndexer({ prisma: runtime.ctx.prisma, chain: runtime.ctx.chain, options: config.indexer });
  const secrets = readSecrets();
  const actors = new Map<string, Actor>();

  async function actor(key: string): Promise<Actor> {
    const cached = actors.get(key);
    if (cached) return cached;
    const user: DemoUserSecret | undefined = secrets.users[key];
    if (!user) throw new Error(`Không có người dùng demo "${key}"`);
    const login = await http.post("/api/auth/login").send({ email: user.email, password: secrets.password }).expect(200);
    const token = login.body.token as string;
    const me = await http.get("/api/auth/me").set("Authorization", `Bearer ${token}`).expect(200);
    const bundle = me.body.user.encryptedKeyBundle as KeyBundle;

    // Mở gói khóa giống trình duyệt: bác sĩ/quản lý bằng mật khẩu; bệnh nhân ghép Share 2 (bọc mật khẩu) + Share 3 (lưu ký).
    let masterKey: Uint8Array;
    if (bundle.passwordWrap) {
      masterKey = await unwrapMasterKeyWithPassword(bundle, secrets.password);
    } else {
      const custody = await http
        .post("/api/keys/recovery/fetch-custody")
        .set("Authorization", `Bearer ${token}`)
        .send({ password: secrets.password })
        .expect(200);
      masterKey = combineEncodedShares([await unwrapShareWithPassword(bundle, secrets.password), custody.body.share as string]);
    }
    const payload = await openKeyBundle(bundle, masterKey);
    const result: Actor = {
      key,
      id: user.userId,
      email: user.email,
      fullName: user.fullName,
      token,
      wallet: new Wallet(payload.ecdsaPrivateKey, runtime.ctx.chain.provider),
      rsaPublicKey: me.body.user.rsaPublicKey as string,
      rsaPrivateKey: payload.rsaPrivateKeyPkcs8,
    };
    actors.set(key, result);
    return result;
  }

  return {
    runtime,
    ctx: runtime.ctx,
    app,
    http,
    worker,
    indexer,
    secrets,
    actor,
    async close() {
      await runtime.shutdown();
    },
  };
}

export const bearer = (actor: Actor) => ({ Authorization: `Bearer ${actor.token}` });

/** Admin/QTV/Bác sĩ: chuẩn bị tx qua backend → tự ký bằng ví cục bộ (không MetaMask, backend không giữ khóa). */
export async function signClientTx(h: Harness, actor: Actor, method: string, args: unknown[]): Promise<string> {
  const res = await h.http.post("/api/tx/prepare").set(bearer(actor)).send({ method, args });
  if (res.status !== 200) throw new Error(`prepare ${method} thất bại: ${res.status} ${JSON.stringify(res.body)}`);
  const tx = res.body.tx as {
    to: string;
    data: string;
    nonce: number;
    gasLimit: string;
    maxFeePerGas: string;
    maxPriorityFeePerGas: string;
    chainId: string;
  };
  return actor.wallet.signTransaction({
    type: 2,
    to: tx.to,
    data: tx.data,
    nonce: tx.nonce,
    gasLimit: BigInt(tx.gasLimit),
    maxFeePerGas: BigInt(tx.maxFeePerGas),
    maxPriorityFeePerGas: BigInt(tx.maxPriorityFeePerGas),
    chainId: BigInt(tx.chainId),
    value: 0n,
  });
}

/** Bệnh nhân ký EIP-712 trên thiết bị với nonce kế tiếp do backend gợi ý. */
export async function signPatientTyped(
  h: Harness,
  patient: Actor,
  types: Record<string, TypedDataField[]>,
  message: Record<string, unknown>,
  opts: { nonce?: number; deadline?: number } = {},
): Promise<{ signature: string; nonce: number; deadline: number }> {
  const nonceRes = await h.http.get("/api/chain/nonce").set(bearer(patient)).expect(200);
  const nonce = opts.nonce ?? Number(nonceRes.body.nextNonce);
  const deadline = opts.deadline ?? Math.floor(Date.now() / 1000) + 600;
  const signature = await patient.wallet.signTypedData(eip712Domain(h.ctx.chain), types, { ...message, nonce, deadline });
  return { signature, nonce, deadline };
}

/** Khóa công khai lưu trữ của cơ sở mà bác sĩ đang làm việc (bọc DEK bản thứ 3 cho cơ sở). */
export async function facilityPublicKeyOf(h: Harness, doctor: Actor): Promise<string> {
  const res = await h.http.get("/api/facilities/key").set(bearer(doctor));
  if (res.status !== 200 || !res.body.publicKey) {
    throw new Error(`Không lấy được khóa lưu trữ của cơ sở: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.publicKey as string;
}

/** Bác sĩ tạo hồ sơ: mã hóa trên "thiết bị" rồi gửi gói ciphertext lên API. */
export async function createRecord(
  h: Harness,
  doctor: Actor,
  patient: { id: string; rsaPublicKey: string },
  resource: unknown,
  category: number,
  fhirResourceType: string,
): Promise<{ id: string; enc: EncryptedRecord; status: number; body: Record<string, unknown> }> {
  const enc = await encryptFhirRecord({
    resource,
    patientPublicKey: patient.rsaPublicKey,
    creatorPublicKey: doctor.rsaPublicKey,
    facilityPublicKey: await facilityPublicKeyOf(h, doctor),
    doctor: doctor.wallet,
  });
  const res = await h.http
    .post("/api/records")
    .set(bearer(doctor))
    .send({
      patientId: patient.id,
      categoryBitmask: category,
      fhirResourceType,
      ciphertext: enc.ciphertext,
      iv: enc.iv,
      dataHash: enc.dataHash,
      doctorSignature: enc.doctorSignature,
      wrappedDekForPatient: enc.wrappedDekForPatient,
      wrappedDekForCreator: enc.wrappedDekForCreator,
      wrappedDekForFacility: enc.wrappedDekForFacility,
    });
  return { id: (res.body.record?.id as string) ?? "", enc, status: res.status, body: res.body as Record<string, unknown> };
}
