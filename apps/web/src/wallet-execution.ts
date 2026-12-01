/** Wallet approval state flow. Production requires a fresh server-approved action; offline doubles grant no live permission. */
export const LIVE_WALLET_EXECUTION = false;
export type WalletStage = "prepared" | "ready_for_review" | "awaiting_wallet_approval" | "signed_awaiting_broadcast" | "submitted" | "confirming" | "confirmed" | "failed" | "unknown";
export interface ReviewedMessage { wallet:string; reviewId:string; messageBase58:string; messageBase64?:string; expiresAt:string;liveExecution?:boolean; requiredSignerOrder?:readonly [string,string] }
export interface WalletPorts {
  readonly mode:"disabled"|"offline-test-only"|"approved-devnet";
  wallet():string|null;
  revalidate():Promise<void>;
  sign():Promise<Uint8Array>;
  validate(wire:Uint8Array):Promise<string>;
  broadcast(wire:Uint8Array):Promise<string>;
  confirm(wire:Uint8Array,signature:string):Promise<"confirmed"|"failed"|"unknown">;
}
export class WalletApprovalFlow {
  stage:WalletStage="ready_for_review"; signature:string|null=null;
  #wire:Uint8Array|null=null;
  #broadcastStarted=false;
  private readonly review:ReviewedMessage;
  private readonly ports:WalletPorts;
  private readonly now:()=>number;
  private readonly changed:(stage:WalletStage)=>void;
  constructor(review:ReviewedMessage,ports:WalletPorts,now=()=>Date.now(),changed:(stage:WalletStage)=>void=()=>{}){this.review=review;this.ports=ports;this.now=now;this.changed=changed;}
  private transition(stage:WalletStage){this.stage=stage;this.changed(stage);}
  private fresh(){if(this.ports.mode!=="offline-test-only"&&!(this.ports.mode==="approved-devnet"&&this.review.liveExecution===true))throw new Error("live_execution_disabled");
    if(this.ports.wallet()!==this.review.wallet)throw new Error("wallet_changed");
    if(!Number.isFinite(Date.parse(this.review.expiresAt)) || this.now()>=Date.parse(this.review.expiresAt))throw new Error("review_expired");}
  /** Separate explicit action. A failed/rejected attempt is consumed; obtain fresh review manually. */
  async approve(){if(this.stage!=="ready_for_review")throw new Error("attempt_consumed");this.transition("awaiting_wallet_approval");
    try{this.fresh();await this.ports.revalidate();this.fresh();const wire=await this.ports.sign();this.fresh();
      if(!(wire instanceof Uint8Array)||wire.length>1232)throw new Error("invalid_wire");const copy=Uint8Array.from(wire);
      const signature=await this.ports.validate(Uint8Array.from(copy));this.fresh();this.signature=signature;this.#wire=copy;this.transition("signed_awaiting_broadcast");
    }catch{this.#wire=null;this.signature=null;this.transition("failed");}}
  /** Separate explicit action; all uncertain sends are terminal unknown, with no automatic retry. */
  async broadcast(){if(this.stage!=="signed_awaiting_broadcast"||!this.#wire||!this.signature||this.#broadcastStarted)throw new Error("not_signed");
    this.#broadcastStarted=true;
    try{this.fresh();await this.ports.revalidate();this.fresh();if(await this.ports.validate(Uint8Array.from(this.#wire))!==this.signature)throw new Error("wire_changed");this.fresh();}
    catch{this.transition("failed");this.#wire=null;return;}
    this.transition("submitted");
    try{const signature=await this.ports.broadcast(Uint8Array.from(this.#wire));if(signature!==this.signature)throw new Error("signature_mismatch");
      this.transition("confirming");this.transition(await this.ports.confirm(Uint8Array.from(this.#wire),signature));
    }catch{this.transition("unknown");}finally{if(!["unknown"].includes(this.stage))this.#wire=null;}}
  /** Explicit read-only reconciliation. Never signs, changes bytes or submits again. */
  async reconcile(){if(this.stage!=="unknown"||!this.#wire||!this.signature)throw new Error("confirmation_unavailable");
    if(this.ports.wallet()!==this.review.wallet)throw new Error("wallet_changed");this.transition("confirming");try{this.transition(await this.ports.confirm(Uint8Array.from(this.#wire),this.signature));}catch{this.transition("unknown");}if(!["unknown"].includes(this.stage))this.#wire=null;}
}
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function encodeBase58(bytes: Uint8Array): string {
  let number=0n, result="", zeros=0;
  while(zeros<bytes.length&&bytes[zeros]===0)zeros++;
  for(const byte of bytes)number=number*256n+BigInt(byte);
  while(number){result=BASE58[Number(number%58n)]!+result;number/=58n;}
  return "1".repeat(zeros)+result;
}
function isBytes(value: unknown): value is Uint8Array {
  return ArrayBuffer.isView(value)&&Object.prototype.toString.call(value)==="[object Uint8Array]";
}
type PhantomTransactionResult = {
  serializeMessage?:()=>unknown;
  message?:unknown;
  serialize?:(options?:{requireAllSignatures:boolean;verifySignatures:boolean})=>unknown;
  signatures?:unknown;
};
/** Legacy SDK serialization can reorder keyed entries and clear signatures as a side effect. */
function legacyWire(candidate: PhantomTransactionResult, reviewed: Uint8Array, count: number): Uint8Array {
  const entries=candidate.signatures;
  const keyCount=reviewed[3]??0;
  if(!Array.isArray(entries)||entries.length!==count||keyCount<count||keyCount>=128||reviewed.length<4+32*keyCount)
    throw new Error("wallet_signature_layout_mismatch");
  const signers=Array.from({length:count},(_,i)=>encodeBase58(reviewed.subarray(4+32*i,36+32*i)));
  const wire=new Uint8Array(1+64*count+reviewed.length), seen=new Set<number>();
  wire[0]=count;
  // Snapshot signatures before the SDK serializes the message.
  for(const entry of entries){
    const key=entry?.publicKey;
    const slot=typeof key?.toBase58==="function"?signers.indexOf(key.toBase58()): -1;
    if(slot<0||seen.has(slot))throw new Error("wallet_signature_layout_mismatch");
    seen.add(slot);
    if(entry.signature===null)continue;
    if(!isBytes(entry.signature)||entry.signature.length!==64)throw new Error("wallet_signature_layout_mismatch");
    wire.set(entry.signature,1+64*slot);
  }
  const compiled=candidate.serializeMessage!();
  if(!isBytes(compiled)||compiled.length!==reviewed.length||!reviewed.every((byte,i)=>compiled[i]===byte))
    throw new Error("transaction_substitution");
  wire.set(compiled,1+64*count);
  return wire;
}
export interface PhantomWireShape {
  representation: "Transaction" | "VersionedTransaction" | "serializable object";
  signatureSlots: number; wireBytes: number; messageVersion: number | "legacy" | "missing";
}
export type PhantomSignStage = "provider_invoked" | "provider_returned" | "wire_decoded" | "message_verified";
export class PhantomSignError extends Error {
  readonly providerCode: number | undefined;
  constructor(code: string, providerCode?: number){super(code);this.providerCode=providerCode;}
}
function providerFailure(error: unknown): PhantomSignError {
  const raw=error&&typeof error==="object"&&"code" in error?error.code:undefined;
  const code=typeof raw==="string"&&/^-?[0-9]{1,6}$/.test(raw)?Number(raw):raw;
  switch(code){
    case 4001: return new PhantomSignError("wallet_rejected",code);
    case 4100: case 4900: case 4901: return new PhantomSignError("wallet_connection_required",code);
    case 4200: case -32601: return new PhantomSignError("wallet_method_unsupported",code);
    case -32002: return new PhantomSignError("wallet_request_pending",code);
    case -32000: case -32602: return new PhantomSignError("wallet_invalid_parameters",code);
    case -32603: return new PhantomSignError("wallet_provider_failure",code);
    default: return new PhantomSignError("wallet_provider_failure");
  }
}
/** Call signTransaction with the complete unsigned wire expected by the injected provider. */
export async function requestPhantomTransaction(
  wallet:{publicKey:{toBase58():string}|null;request?:(r:object)=>Promise<unknown>},
  review:ReviewedMessage,
  stage:(value:PhantomSignStage,shape?:PhantomWireShape)=>void=()=>{},
):Promise<Uint8Array>{
  if(review.liveExecution!==true)throw new Error("live_execution_disabled");
  if(wallet.publicKey?.toBase58()!==review.wallet)throw new Error("wallet_changed");
  if(typeof wallet.request!=="function")throw new Error("wallet_unavailable");
  let message: Uint8Array;
  try { message=Uint8Array.from(atob(review.messageBase64 ?? ""), c=>c.charCodeAt(0)); }
  catch { throw new Error("invalid_review_message"); }
  const count=message[0];
  if ((count!==1&&count!==2)||message.length<4||message.length+1+64*count>1232)throw new Error("invalid_review_message");
  const roles=review.requiredSignerOrder;
  if(roles && (count!==2||roles[0]===roles[1]||!roles.includes(review.wallet)
    ||message[3]!<2||message[3]!>=128||message.length<68
    ||roles.some((role,i)=>role!==encodeBase58(message.subarray(4+32*i,36+32*i)))))
    throw new Error("wallet_signature_layout_mismatch");
  const offset=1+64*count, unsigned=new Uint8Array(offset+message.length);
  unsigned[0]=count;
  unsigned.set(message,offset);
  stage("provider_invoked");
  let signed:unknown;
  try{signed=await wallet.request({method:"signTransaction",params:{message:encodeBase58(unsigned)}});}
  catch(error){throw providerFailure(error);}
  stage("provider_returned");
  if(wallet.publicKey?.toBase58()!==review.wallet)throw new Error("wallet_changed");
  const candidate=signed as PhantomTransactionResult | null;
  if(signed==null)throw new Error("wallet_signed_transaction_missing");
  if(typeof candidate?.serialize!=="function")throw new Error("wallet_response_unsupported");
  let wire:unknown;
  if(typeof candidate.serializeMessage==="function")wire=legacyWire(candidate,message,count);
  else try{wire=candidate.serialize({requireAllSignatures:false,verifySignatures:false});}
  catch{throw new Error("wallet_response_serialization_failed");}
  if(!isBytes(wire))
    throw new Error("wallet_response_unsupported");
  const bytes=wire;
  if(bytes.length===0)throw new Error("wallet_signed_transaction_missing");
  if(bytes.length>1232)throw new Error("invalid_wire");
  const slots=bytes[0]!, returnedOffset=1+64*slots, prefix=bytes[returnedOffset];
  const version=prefix===undefined?"missing":prefix<128?"legacy":prefix&127;
  const representation=typeof candidate.serializeMessage==="function"?"Transaction"
    :candidate.message&&typeof candidate.message==="object"?"VersionedTransaction":"serializable object";
  stage("wire_decoded",{representation,signatureSlots:slots,wireBytes:bytes.length,messageVersion:version});
  if(slots!==count)throw new Error("wallet_signature_layout_mismatch");
  if(prefix===undefined)throw new Error("wallet_signed_transaction_missing");
  if(version!=="legacy")throw new Error("wallet_transaction_version_unsupported");
  const copy=Uint8Array.from(bytes);
  if(copy[offset]!==count)throw new Error("wallet_signature_layout_mismatch");
  if(copy.length!==unsigned.length||!message.every((byte,i)=>copy[offset+i]===byte))
    throw new Error("transaction_substitution");
  if(roles){
    const own=roles.indexOf(review.wallet);
    const empty=(i:number)=>bytes.subarray(1+i*64,65+i*64).every(byte=>byte===0);
    if(empty(own)||!empty(1-own))throw new Error("wallet_signature_layout_mismatch");
  }
  stage("message_verified");
  return copy;
}
