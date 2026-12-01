import { createHash, randomUUID } from "node:crypto";
import { ComputeBudgetProgram, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import { SETTLEMENT_DEVNET_GENESIS } from "@proofwork/finance-client";
import { APPLICATION_API_VERSION } from "./application-api-contracts.js";
import { ReadOnlyWalletRpc } from "./devnet-wallet-review.js";
import { transactionId as base58 } from "./devnet-execution.js";
import { verifyWalletWire } from "./signed-wallet-wire.js";
import { WalletAuthError } from "./wallet-sessions.js";

const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const MEMO = "ProofOfWork Phantom compatibility test";
const REVIEW_MS = 90_000;
function need(ok: unknown, code="compatibility_invalid_request", status=400): asserts ok {
  if (!ok) throw new WalletAuthError(code, status);
}
function publicKey(address: string) {
  const key = new PublicKey(address);
  need(key.toBase58() === address && !key.equals(PublicKey.default) && PublicKey.isOnCurve(key.toBytes()));
  return key;
}

/** Diagnostic only. This class has no access to signers, approval journals or a transaction sender. */
export class PhantomCompatibility {
  readonly #wallet: PublicKey;
  readonly #payer: PublicKey;
  #ticket: { id: string; session: string; message: Buffer; expires: number } | undefined;
  #consumed = false;

  constructor(wallet: string, payer: string, readonly rpc = new ReadOnlyWalletRpc()) {
    this.#wallet = publicKey(wallet); this.#payer = publicKey(payer);
    need(!this.#wallet.equals(this.#payer));
  }

  async action(input: unknown, wallet: string, session: string, assertActive: () => void) {
    const q = input as {apiVersion?:string;cluster?:string;reviewId?:string;wireBase64?:string};
    need(q && typeof q === "object" && !Array.isArray(q));
    need(q.apiVersion===APPLICATION_API_VERSION && q.cluster==="devnet");
    need(wallet===this.#wallet.toBase58(),"compatibility_wallet_mismatch",403);
    need(!this.#consumed,"compatibility_attempt_consumed",409);
    const keys=Object.keys(q).sort().join(",");
    if (keys==="apiVersion,cluster,reviewId,wireBase64") {
      const ticket=this.#ticket;
      need(ticket && ticket.session===session && ticket.id===q.reviewId && Date.now()<ticket.expires && typeof q.wireBase64==="string","compatibility_review_expired",409);
      this.#consumed=true;
      this.#ticket=undefined;
      const {signatures}=verifyWalletWire(q.wireBase64,ticket.message,[this.#payer.toBase58(),wallet],true,true);
      need(signatures[0]===null,"unexpected_fee_payer_signature");
      need(signatures[1]!==null,"missing_wallet_signature");
      return {kind:"phantom_compatibility_result" as const, messageSha256:createHash("sha256").update(ticket.message).digest("hex"),
        phantomSignatureVerified:true as const, withheldSignatureAbsent:true as const, broadcast:false as const};
    }
    need(keys==="apiVersion,cluster");
    const signal=AbortSignal.timeout(8000);
    need(await this.rpc.call("getGenesisHash",[],signal)===SETTLEMENT_DEVNET_GENESIS,"wrong_cluster",503);
    const fetched=await this.rpc.call("getLatestBlockhash",[{commitment:"finalized"}],signal);
    const blockhash=fetched?.value?.blockhash;
    need(typeof blockhash==="string" && new PublicKey(blockhash).toBase58()===blockhash,"compatibility_rpc_unavailable",503);
    // Phantom's priority-fee middleware leaves explicitly priced messages alone.
    // Zero is part of the exact reviewed diagnostic and adds no priority fee.
    const tx=new Transaction({feePayer:this.#payer,recentBlockhash:blockhash}).add(
      ComputeBudgetProgram.setComputeUnitPrice({microLamports:0}),new TransactionInstruction({
      programId:MEMO_PROGRAM,keys:[this.#wallet,this.#payer].map(pubkey=>({pubkey,isSigner:true,isWritable:false})),data:Buffer.from(MEMO),
    }));
    const compiled=tx.compileMessage(), message=compiled.serialize();
    need(compiled.header.numRequiredSignatures===2 && compiled.accountKeys[0]?.equals(this.#payer) && compiled.accountKeys[1]?.equals(this.#wallet));
    const fee=await this.rpc.call("getFeeForMessage",[message.toString("base64"),{commitment:"finalized"}],signal);
    need(fee?.value===10000,"compatibility_fee_unavailable",503);
    assertActive();
    need(!this.#consumed,"compatibility_attempt_consumed",409);
    const reviewId=randomUUID(), expires=Date.now()+REVIEW_MS;
    this.#ticket={id:reviewId,session,message,expires};
    return {kind:"phantom_compatibility_review" as const, reviewId,wallet,payer:this.#payer.toBase58(), programId:MEMO_PROGRAM.toBase58(),
      memo:MEMO, priorityMicroLamports:0 as const, feeLamports:10000 as const, messageSha256:createHash("sha256").update(message).digest("hex"),
      expiresAt:new Date(expires).toISOString(), messageBase64:message.toString("base64"), messageBase58:base58(message), broadcast:false as const};
  }
}
