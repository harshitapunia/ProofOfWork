import { combineWalletSignatures, verifyWalletWire } from "./signed-wallet-wire.js";
import {ControlledActions,scopeDigest,type ApprovedScope,type ApprovalSnapshot,type AttemptContext,type PairedBroadcastApproval} from "./controlled-actions.js";
import {prepareReviewedSettlement,settlementPostconditions,type SettlementReviewPlan,type SettlementReceipt} from "./wallet-settlement.js";
/** Read-only Devnet wallet review. No signer, sender, custody, state mutation or live enable switch. */
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { ComputeBudgetProgram, Message, PublicKey, Transaction, VersionedTransaction, TransactionInstruction, SystemProgram } from "@solana/web3.js";
import { decodeInternship, decodeMilestone, decodeSubmission } from "@proofwork/lifecycle";
import { PROGRAM_ID, DEMO_MINT, DEMO_DECIMALS, TOKEN_PROGRAM_ID, SETTLEMENT_DEVNET_RPC, SETTLEMENT_DEVNET_GENESIS,
  deriveInternship,deriveMilestone,deriveSponsorAta, deriveVault, deriveVaultAuthority, deriveSubmission } from "@proofwork/finance-client";
import { jsonResponse } from "./http.js";
import { describeInstruction, prepareWorkflow, type WorkflowPreparation } from "./workflow-preparation.js";
import { WalletAuthError } from "./wallet-sessions.js";
import { transactionId as base58 } from "./devnet-execution.js";
export const UPGRADEABLE_LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";
const MINT_AUTHORITY = "249mMS9awYGUyMe22zabsSCo8cH4RDo3MeN3mAHFdy69"; // TEAM_APPROVAL.md
const operations = ["create_internship", "create_milestone", "fund_milestone", "assign_student", "submit_milestone", "settle_milestone"] as const;
export type WalletOperation = typeof operations[number];
function check(ok: unknown, code: string): asserts ok { if (!ok) throw new WalletAuthError(code, 400); }
function integer(v: unknown): number { check(typeof v === "number" && Number.isSafeInteger(v) && v >= 0, "invalid_rpc_response"); return v; }
function contextual(value:any,minimum:number):any {check(value && integer(value.context?.slot)>=minimum && Object.hasOwn(value,"value"),"stale_rpc_context");return value.value;}
function data(a: any, size?: number): Buffer {
  check(a && Array.isArray(a.data) && a.data.length === 2 && a.data[1] === "base64" && typeof a.data[0] === "string", "invalid_account");
  const b = Buffer.from(a.data[0], "base64"); check(b.toString("base64") === a.data[0] && (size === undefined || b.length === size), "invalid_account"); return b;
}
const emptyAccount=(a:any)=>a===null||(a?.owner===SystemProgram.programId.toBase58()&&a.executable===false&&JSON.stringify(a.data)==='["","base64"]');
const hash = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
function fundingTokenAmount(rows: unknown, index: number, owner: string): bigint {
  check(index>=0 && Array.isArray(rows),"token_postcondition_mismatch");
  const matches=rows.filter(row=>row?.accountIndex===index);
  const row=matches[0], amount=row?.uiTokenAmount?.amount;
  check(matches.length===1&&row.owner===owner&&row.mint===DEMO_MINT&&row.uiTokenAmount?.decimals===DEMO_DECIMALS
    &&typeof amount==="string"&&/^(0|[1-9][0-9]{0,19})$/.test(amount),"token_postcondition_mismatch");
  const raw=BigInt(amount);check(raw<=0xffffffffffffffffn,"token_postcondition_mismatch");return raw;
}
/** Only recognized RPC transaction errors can become terminal evidence. */
export function validTransactionError(value: unknown): boolean {
  if(value===null)return true;
  if(typeof value==="string")return [
    "AccountInUse","AccountLoadedTwice","AccountNotFound","ProgramAccountNotFound",
    "InsufficientFundsForFee","InvalidAccountForFee","AlreadyProcessed","BlockhashNotFound",
    "CallChainTooDeep","MissingSignatureForFee","InvalidAccountIndex","SignatureFailure",
    "InvalidProgramForExecution","SanitizeFailure","ClusterMaintenance","AccountBorrowOutstanding",
    "InvalidWritableAccount","UnsupportedVersion","InvalidRentPayingAccount",
    "WouldExceedMaxBlockCostLimit","WouldExceedMaxAccountCostLimit","WouldExceedMaxVoteCostLimit",
    "TooManyAccountLocks","AddressLookupTableNotFound","InvalidAddressLookupTableOwner",
    "InvalidAddressLookupTableData","InvalidAddressLookupTableIndex","MaxLoadedAccountsDataSizeExceeded",
    "InvalidLoadedAccountsDataSizeLimit","ResanitizationNeeded","UnbalancedTransaction",
    "WouldExceedAccountDataBlockLimit","WouldExceedAccountDataTotalLimit","ProgramCacheHitMaxLimit","CommitCancelled"
  ].includes(value);
  if(!value||typeof value!=="object"||Array.isArray(value))return false;
  const entries=Object.entries(value);if(entries.length!==1)return false;
  const [kind,detail]=entries[0]!;
  const u8=(n:unknown)=>typeof n==="number"&&Number.isInteger(n)&&n>=0&&n<=255;
  if(kind==="InstructionError") {
    if(!Array.isArray(detail)||detail.length!==2||!u8(detail[0]))return false;
    const error:unknown=detail[1];
    if(typeof error==="string")return [
      "GenericError","InvalidArgument","InvalidInstructionData","InvalidAccountData",
      "AccountDataTooSmall","InsufficientFunds","IncorrectProgramId","MissingRequiredSignature",
      "AccountAlreadyInitialized","UninitializedAccount","UnbalancedInstruction","ModifiedProgramId",
      "ExternalAccountLamportSpend","ExternalAccountDataModified","ReadonlyLamportChange","ReadonlyDataModified",
      "DuplicateAccountIndex","ExecutableModified","RentEpochModified","NotEnoughAccountKeys",
      "AccountDataSizeChanged","AccountNotExecutable","AccountBorrowFailed","AccountBorrowOutstanding",
      "DuplicateAccountOutOfSync","InvalidError","ExecutableDataModified","ExecutableLamportChange",
      "ExecutableAccountNotRentExempt","UnsupportedProgramId","CallDepth","MissingAccount",
      "ReentrancyNotAllowed","MaxSeedLengthExceeded","InvalidSeeds","InvalidRealloc",
      "ComputationalBudgetExceeded","PrivilegeEscalation","ProgramEnvironmentSetupFailure","ProgramFailedToComplete",
      "ProgramFailedToCompile","Immutable","IncorrectAuthority","BorshIoError",
      "AccountNotRentExempt","InvalidAccountOwner","ArithmeticOverflow","UnsupportedSysvar",
      "IllegalOwner","MaxAccountsDataAllocationsExceeded","MaxAccountsExceeded","MaxInstructionTraceLengthExceeded",
      "BuiltinProgramsMustConsumeComputeUnits"
    ].includes(error);
    if(!error||typeof error!=="object"||Array.isArray(error)||Object.keys(error).length!==1)return false;
    const data=error as Record<string,unknown>;
    return (typeof data.Custom==="number"&&Number.isInteger(data.Custom)&&data.Custom>=0&&data.Custom<=0xffffffff)
      || (typeof data.BorshIoError==="string"&&data.BorshIoError.length<=1024);
  }
  if(kind==="DuplicateInstruction")return u8(detail);
  return ["InsufficientFundsForRent","ProgramExecutionTemporarilyRestricted"].includes(kind)&&!!detail
    &&typeof detail==="object"&&!Array.isArray(detail)&&Object.keys(detail).length===1&&u8((detail as Record<string,unknown>).account_index);
}
export interface ApprovedArtifact { bytes: Buffer; sha256: string }
export async function reviewedArtifact(): Promise<ApprovedArtifact> {
  const pin = JSON.parse(await readFile(new URL("../../../../tests/runtime/artifact-provenance.json", import.meta.url), "utf8"));
  const bytes = await readFile(new URL("../../../../target/keyless-sbf/sbpfv3-solana-solana/release/proof_of_work.so", import.meta.url));
  check(hash(bytes) === pin.sha256 && bytes.subarray(0,4).equals(Buffer.from([127,69,76,70])), "artifact_mismatch"); return { bytes, sha256: pin.sha256 };
}
export interface DeploymentObservation {
  genesis: string; slot: number; programExists: boolean; executable: boolean; programOwner: string | null;
  programData: string | null; deploymentSlot: string | null; upgradeAuthority: string | null;
  artifactEquality: "not_established" | "rpc_bytes_match_reviewed_artifact"; approvedArtifactSha256: string | null;
  mint: { exists: boolean; owner: string | null; decimals: number | null; authority: string | null; freezeAuthority: string | null; supplyRaw: string | null };
  blockers: string[]; provenance: "unverified_devnet_rpc";
}
export class ReadOnlyWalletRpc {
  constructor(private readonly request: typeof fetch = fetch) {}
  async call(method: string, params: unknown[] = [], signal?: AbortSignal): Promise<any> {
    check(["getGenesisHash","getMultipleAccounts","getLatestBlockhash","getBlockHeight","getBlockTime","isBlockhashValid","getFeeForMessage","getMinimumBalanceForRentExemption","getSignatureStatuses","getTransaction","simulateTransaction"].includes(method), "rpc_method_disabled");
    try {
      const response = await this.request(SETTLEMENT_DEVNET_RPC, { method:"POST",redirect:"error",signal:signal ?? AbortSignal.timeout(10000),
        headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:method,method,params}) });
      check(response.ok,"rpc_failure"); const v:any=await jsonResponse(response, 5_000_000);
      check(v?.jsonrpc==="2.0" && v.id===method && !Object.hasOwn(v,"error") && Object.hasOwn(v,"result"),"invalid_rpc_response");return v.result;
    } catch(e) { if(e instanceof WalletAuthError) throw e; throw new WalletAuthError("rpc_unavailable",503); }
  }
  async accounts(addresses:string[], minimum=0, signal?:AbortSignal, commitment: "confirmed" | "finalized" = "confirmed"):Promise<{slot:number;values:any[]}> {
    const r=await this.call("getMultipleAccounts",[addresses,{encoding:"base64",commitment,minContextSlot:minimum}],signal);
    const slot=integer(r?.context?.slot);check(slot>=minimum && Array.isArray(r.value) && r.value.length===addresses.length,"invalid_rpc_response");return {slot,values:r.value};
  }
}
export async function requireExpiredLease(rpc:ReadOnlyWalletRpc, lease:AttemptContext) {
  const blockhash=new PublicKey(lease.blockhash);
  check(blockhash.toBase58()===lease.blockhash&&!blockhash.equals(PublicKey.default),"recovery_evidence_unavailable");
  const signal=AbortSignal.timeout(10000);
  check(await rpc.call("getGenesisHash",[],signal)===SETTLEMENT_DEVNET_GENESIS,"wrong_cluster");
  check(integer(await rpc.call("getBlockHeight",[{commitment:"finalized"}],signal))>lease.lastValidBlockHeight
    &&contextual(await rpc.call("isBlockhashValid",[lease.blockhash,{commitment:"finalized"}],signal),0)===false,
    "previous_message_still_live");
}
function mintObservation(a:any):DeploymentObservation["mint"] {
  if(a===null)return {exists:false,owner:null,decimals:null,authority:null,freezeAuthority:null,supplyRaw:null};
  check(a.executable===false && a.owner===TOKEN_PROGRAM_ID,"incorrect_mint_owner"); const b=data(a,82);
  check([0,1].includes(b.readUInt32LE(0)) && [0,1].includes(b.readUInt32LE(46)) && b[45]===1,"invalid_mint");
  return {exists:true,owner:a.owner,decimals:b[44]!,authority:b.readUInt32LE(0)===1?new PublicKey(b.subarray(4,36)).toBase58():null,
    freezeAuthority:b.readUInt32LE(46)===1?new PublicKey(b.subarray(50,82)).toBase58():null,supplyRaw:b.readBigUInt64LE(36).toString()};
}
export async function observeDeployment(rpc:ReadOnlyWalletRpc,artifact?:ApprovedArtifact,signal=AbortSignal.timeout(10000),approvedUpgradeAuthority?:string|null):Promise<DeploymentObservation> {
  const genesis=await rpc.call("getGenesisHash",[],signal);check(genesis===SETTLEMENT_DEVNET_GENESIS,"wrong_cluster");
  const batch=await rpc.accounts([PROGRAM_ID,DEMO_MINT],0,signal),[p,m]=batch.values;
  const out:DeploymentObservation={genesis,slot:batch.slot,programExists:p!==null,executable:p?.executable===true,programOwner:p?.owner??null,
    programData:null,deploymentSlot:null,upgradeAuthority:null,artifactEquality:"not_established",approvedArtifactSha256:artifact?.sha256??null,
    mint:mintObservation(m),blockers:[],provenance:"unverified_devnet_rpc"};
  if(!out.mint.exists)out.blockers.push("missing_mint");
  else if(out.mint.decimals!==DEMO_DECIMALS || out.mint.freezeAuthority!==null || out.mint.authority!==MINT_AUTHORITY)out.blockers.push("incorrect_mint_configuration");
  if(p===null)out.blockers.push("missing_program");
  else if(!p.executable || p.owner!==UPGRADEABLE_LOADER)out.blockers.push("invalid_program_owner_or_executable");
  else {
    const pd=data(p,36);check(pd.readUInt32LE(0)===2,"invalid_program_state");out.programData=new PublicKey(pd.subarray(4,36)).toBase58();
    check(out.programData===PublicKey.findProgramAddressSync([new PublicKey(PROGRAM_ID).toBuffer()],new PublicKey(UPGRADEABLE_LOADER))[0].toBase58(),"invalid_programdata_binding");
    const next=await rpc.accounts([PROGRAM_ID,out.programData],batch.slot,signal),[again,account]=next.values;
    check(again?.owner===UPGRADEABLE_LOADER && again.executable===true && data(again,36).equals(pd),"program_changed");
    check(account && account.executable===false && account.owner===UPGRADEABLE_LOADER,"invalid_programdata");
    const b=data(account);check(b.length>=45 && b.readUInt32LE(0)===3 && [0,1].includes(b[12]!),"invalid_programdata");
    out.deploymentSlot=b.readBigUInt64LE(4).toString();check(BigInt(out.deploymentSlot)<=BigInt(next.slot),"invalid_programdata");out.slot=next.slot;
    out.upgradeAuthority=b[12]===1?new PublicKey(b.subarray(13,45)).toBase58():null;
    // No approved mutable upgrade authority policy exists in the repository. Never invent one.
    if(approvedUpgradeAuthority===undefined?out.upgradeAuthority!==null:out.upgradeAuthority!==approvedUpgradeAuthority)out.blockers.push("upgrade_authority_policy_unapproved");
    if(!artifact)out.blockers.push("reviewed_artifact_unavailable");
    else {
      check(hash(artifact.bytes)===artifact.sha256,"invalid_artifact");const code=b.subarray(45);
      if(code.length>=artifact.bytes.length && code.subarray(0,artifact.bytes.length).equals(artifact.bytes) && code.subarray(artifact.bytes.length).every(v=>v===0)) out.artifactEquality="rpc_bytes_match_reviewed_artifact";
      else out.blockers.push("deployed_artifact_mismatch");
    }
  }
  return out;
}
export interface WalletReview {
  kind:"wallet_execution_review"; state:"blocked"|"ready_for_review"; liveExecution:boolean; operation:WalletOperation;
  feePayer?:string;
  unsignedSimulation?:"passed";
  operationKey?:string; scopeDigest?:string;
  instructions?: ReturnType<typeof describeInstruction>[];
  rewardMovementRaw?: string;
  priorityMicroLamports?: 0;
  wallet:string; reviewId:string|null; messageBase64:string|null; messageBase58:string|null; lastValidBlockHeight:number|null;
  blockhash:string|null; observedSlot:number|null; expiresAt:string|null; feeLamports:number|null; rentLamports:number|null;
  deployment:DeploymentObservation|null; blockers:string[]; rewardPayment:"not_established"; provenance:"unverified_devnet_rpc";
}
interface Context { view:WalletReview; plan:WorkflowPreparation; message:Buffer; deadline:number; created:number }
export interface WalletConfirmation {kind:"wallet_execution_confirmation";state:"confirmed"|"failed"|"unknown";signature:string;explorerUrl:string|null;finalizedSlot?:number;rewardPayment:"not_established"|"exact_reward_confirmed";settlement?:SettlementReceipt;retryAuthorized:false;provenance:"unverified_devnet_rpc"}
export class WalletExecutionReviewer {
  readonly #confirmations=new Map<string,WalletConfirmation>();
  readonly #tickets=new Map<string,Context>();
  readonly #settlements=new Map<string,{view:WalletReview;prepared:SettlementReviewPlan;message:Buffer;created:number;deadline:number}>();
  private settlement(id:string,wallet:string){const c=this.#settlements.get(id);check(c&&c.view.wallet===wallet&&this.now()-c.created>=0&&this.now()-c.created<600000,"review_unavailable");return c;}
  private async reviewSettlement(input:unknown,wallet:string):Promise<WalletReview>{
    const view:WalletReview={kind:"wallet_execution_review",state:"blocked",liveExecution:false,operation:"settle_milestone",wallet,reviewId:null,messageBase64:null,messageBase58:null,blockhash:null,lastValidBlockHeight:null,observedSlot:null,expiresAt:null,feeLamports:null,rentLamports:null,deployment:null,blockers:[],rewardPayment:"not_established",provenance:"unverified_devnet_rpc"};
    try{
      view.deployment=await this.deployment();check(view.deployment.blockers.length===0,view.deployment.blockers[0]??"deployment_unverified");
      const prepared=await prepareReviewedSettlement(this.rpc,input,wallet,view.deployment.slot,randomUUID().replaceAll("-",""));
      const latest=await this.rpc.call("getLatestBlockhash",[{commitment:"confirmed",minContextSlot:prepared.slot}]);check(integer(latest?.context?.slot)>=prepared.slot,"stale_rpc_context");
      const blockhash=new PublicKey(latest.value.blockhash).toBase58(),deadline=integer(latest.value.lastValidBlockHeight);check(blockhash===latest.value.blockhash&&blockhash!==PublicKey.default.toBase58(),"invalid_blockhash");
      check(integer(await this.rpc.call("getBlockHeight",[{commitment:"confirmed"}]))<deadline&&contextual(await this.rpc.call("isBlockhashValid",[blockhash,{commitment:"confirmed",minContextSlot:prepared.slot}]),prepared.slot)===true,"expired_blockhash");
      prepared.transaction.recentBlockhash=blockhash;const message=this.compile(prepared.transaction,view);
      if(view.feePayer)check(prepared.sponsor===wallet,"incorrect_required_signer");
      const fee=integer(contextual(await this.rpc.call("getFeeForMessage",[message.toString("base64"),{commitment:"confirmed",minContextSlot:prepared.slot}]),prepared.slot));
      check(prepared.rent<=BigInt(Number.MAX_SAFE_INTEGER),"invalid_rent");
      await this.checkBalances(view,prepared.balance,prepared.rent,fee,prepared.slot);
      await this.simulatePair(view,message,prepared.slot);
      const id=randomUUID(),created=this.now();Object.assign(view,{state:"ready_for_review",reviewId:id,messageBase64:message.toString("base64"),messageBase58:base58(message),blockhash,lastValidBlockHeight:deadline,observedSlot:prepared.slot,expiresAt:new Date(created+this.reviewDuration(view)).toISOString(),feeLamports:fee,rentLamports:Number(prepared.rent),priorityMicroLamports:0,instructions:prepared.transaction.instructions.map(describeInstruction),rewardMovementRaw:prepared.reward.toString(),blockers:["live_execution_disabled"]});
      await this.eligibility(view,{scope:prepared.scope,student:prepared.student,reward:prepared.reward.toString()},prepared.milestone);
      this.#settlements.set(id,{view:structuredClone(view),prepared,message,created,deadline});
    }catch(e){view.blockers=[e instanceof WalletAuthError?e.code:"settlement_validation_failed"];}
    return view;
  }
  private async revalidateSettlement(id:string,wallet:string,approval?:ApprovalSnapshot):Promise<void>{
    const c=this.settlement(id,wallet);check(this.now()-c.created<this.reviewDuration(c.view),"review_expired");const deployment=await this.deployment(undefined,approval);check(deployment.blockers.length===0,"deployment_changed");
    const p=await prepareReviewedSettlement(this.rpc,c.prepared.scope,wallet,Math.max(deployment.slot,c.view.observedSlot!),c.prepared.seed);p.transaction.recentBlockhash=c.view.blockhash!;
    check(this.compile(p.transaction,c.view).equals(c.message)&&p.rent===c.prepared.rent&&scopeDigest({scope:p.scope,student:p.student,reward:p.reward.toString()})===c.view.scopeDigest,"transaction_changed");
    const fee=integer(contextual(await this.rpc.call("getFeeForMessage",[c.view.messageBase64,{commitment:"confirmed",minContextSlot:p.slot}]),p.slot));
    check(fee===c.view.feeLamports,"fee_changed");
    await this.checkBalances(c.view,p.balance,p.rent,fee,p.slot);
    check(integer(await this.rpc.call("getBlockHeight",[{commitment:"confirmed"}]))<c.deadline&&contextual(await this.rpc.call("isBlockhashValid",[c.view.blockhash,{commitment:"confirmed",minContextSlot:p.slot}]),p.slot)===true,"expired_blockhash");
    check(this.now()-c.created>=0&&this.now()-c.created<this.reviewDuration(c.view),"review_expired");c.prepared=p;
  }
  private async confirmSettlement(id:string,wallet:string,wireBase64:string):Promise<WalletConfirmation>{
    const c=this.settlement(id,wallet),signed=this.validateSigned(id,wallet,wireBase64);
    const out:WalletConfirmation={kind:"wallet_execution_confirmation",state:"unknown",signature:signed.signature,explorerUrl:null,rewardPayment:"not_established",retryAuthorized:false,provenance:"unverified_devnet_rpc"};
    try{
      check(await this.rpc.call("getGenesisHash")===SETTLEMENT_DEVNET_GENESIS,"wrong_cluster");
      const statuses=await this.rpc.call("getSignatureStatuses",[[signed.signature],{searchTransactionHistory:true}]);check(Array.isArray(statuses?.value)&&statuses.value.length===1,"invalid_rpc_response");const status=statuses.value[0];
      if(!status||status.confirmationStatus!=="finalized")return out;
      check(Object.hasOwn(status,"err"),"invalid_rpc_response");const slot=integer(status.slot);check(integer(statuses.context?.slot)>=slot&&slot>=c.view.observedSlot!,"invalid_rpc_response");
      check(validTransactionError(status.err),"invalid_rpc_response");if(status.err!==null){out.state="failed";return out;}
      const transaction=await this.rpc.call("getTransaction",[signed.signature,{encoding:"base64",commitment:"finalized",maxSupportedTransactionVersion:0}]);
      check(transaction?.meta?.err===null&&integer(transaction.slot)===slot&&Array.isArray(transaction.transaction)&&transaction.transaction[1]==="base64"&&transaction.transaction[0]===wireBase64,"transaction_not_correlated");
      const receipt=await settlementPostconditions(this.rpc,c.prepared,wallet,signed.keys,transaction.meta,slot,c.view.feeLamports!,c.view.feePayer);
      Object.assign(out,{state:"confirmed",finalizedSlot:slot,rewardPayment:"exact_reward_confirmed",settlement:receipt,explorerUrl:"https://explorer.solana.com/tx/"+signed.signature+"?cluster=devnet"});
    }catch{/* Incomplete, stale or uncertain evidence remains Unknown. No resend permission. */}
    return out;
  }
  constructor(readonly rpc=new ReadOnlyWalletRpc(),private readonly artifact:()=>Promise<ApprovedArtifact|undefined>=async()=>{try{return await reviewedArtifact();}catch{return undefined;}},private readonly now=()=>Date.now(),readonly actions?:ControlledActions,private readonly readOnlyAuthority?:string,private readonly browserFeePayer?:string,private readonly requirePair=false,private readonly broadcastApproval?:PairedBroadcastApproval,private readonly preparedPair?:()=>Promise<unknown>){}
  private payer(wallet:string) {
    if(!this.browserFeePayer)return wallet;
    const key=new PublicKey(this.browserFeePayer);
    check(key.toBase58()===this.browserFeePayer&&!key.equals(PublicKey.default)
      &&PublicKey.isOnCurve(key.toBytes())&&this.browserFeePayer!==wallet,"invalid_browser_fee_payer");
    return this.browserFeePayer;
  }
  private signers(view:WalletReview) { return view.feePayer ? [view.feePayer,view.wallet] : [view.wallet]; }
  private reviewDuration(view:WalletReview) { return view.feePayer ? 110000 : 20000; }
  private compile(tx:Transaction,view:WalletReview) {
    const payer=this.payer(view.wallet);
    if(payer!==view.wallet){
      check(!tx.instructions.some(ix=>ix.programId.toBase58()===payer||ix.keys.some(key=>key.pubkey.toBase58()===payer)),"fee_payer_account_alias");
      view.feePayer=payer;
    }
    tx.feePayer=new PublicKey(payer);
    const compiled=tx.compileMessage(), signers=this.signers(view);
    check(compiled.header.numRequiredSignatures===signers.length
      &&signers.every((key,i)=>compiled.accountKeys[i]?.toBase58()===key),"incorrect_required_signer");
    return compiled.serialize();
  }
  private async checkBalances(view:WalletReview, balance:bigint,rent:bigint,fee:number,slot:number,signal?:AbortSignal){
    check(balance>=rent+(view.feePayer?0n:BigInt(fee)),"insufficient_lamports");
    if(!view.feePayer)return;
    const {values:[account]}=await this.rpc.accounts([view.feePayer],slot,signal);
    check(account?.owner===SystemProgram.programId.toBase58()&&account.executable===false
      &&data(account,0).length===0&&integer(account.lamports)>=fee,"invalid_or_underfunded_fee_payer");
  }
  private async simulatePair(view:WalletReview,message:Buffer,slot:number,signal?:AbortSignal){
    if(!view.feePayer)return;
    const wire=new VersionedTransaction(Message.from(message)).serialize();
    const result=contextual(await this.rpc.call("simulateTransaction",[Buffer.from(wire).toString("base64"),{
      encoding:"base64",sigVerify:false,replaceRecentBlockhash:false,commitment:"confirmed",minContextSlot:slot
    }],signal),slot);
    check(result?.err===null,"unsigned_simulation_failed");
    view.unsignedSimulation="passed";
  }
  private async deployment(signal=AbortSignal.timeout(10000),expected?:ApprovalSnapshot){let approval:Pick<ApprovalSnapshot,"upgradeAuthority"|"artifactSha256">|undefined=expected;if(!expected)try{approval=await this.actions?.configuration();}catch{}const out=await observeDeployment(this.rpc,await this.artifact(),signal,approval ? approval.upgradeAuthority : !this.actions ? this.readOnlyAuthority : undefined);if(approval&&out.approvedArtifactSha256!==approval.artifactSha256)out.blockers.push("approval_artifact_mismatch");return out;}
  readonly #pairs=new Map<string,{signatures:Map<string,Buffer>;pending:boolean;payerAuthorized:boolean;expected:ApprovalSnapshot}>();
  async reviewPreparedPair(wallet:string){
    check(this.preparedPair&&this.actions&&this.browserFeePayer,"review_unavailable");
    const review=await this.review(await this.preparedPair(),wallet);
    check(review.state==="ready_for_review"&&review.reviewId,review.blockers[0]??"review_unavailable");
    if(!review.liveExecution)await this.actions.requireEligible(this.scope(review.reviewId,wallet));
    check(review.liveExecution&&review.feePayer===this.browserFeePayer,"action_not_approved");
    return review;
  }
  async pair(action:string,id:string,wallet:string,wireBase64:string|undefined,assertActive=()=>{}){
    const existing=this.#tickets.get(id)??this.#settlements.get(id);
    check(existing?.view.feePayer&&(wallet===existing.view.wallet||wallet===existing.view.feePayer),"review_unavailable");
    const authority=existing.view.wallet,payer=existing.view.feePayer;
    const c=this.#settlements.has(id)?this.settlement(id,authority):this.context(id,authority);
    const signers=[payer,authority],scope=this.scope(id,authority),entry=this.#pairs.get(id),actions=this.actions;
    if(action==="pair-status"){
      const record=entry?.signatures.size===2?actions?.lookup(scope.operationKey,authority):undefined;
      const broadcastAllowed=record?.id===id&&record.state==="signed"&&!!record.signature&&
        await this.broadcastApproval?.(scope,hash(c.message),record.signature).then(()=>true,()=>false)===true;
      return {kind:"wallet_pair_status" as const,review:structuredClone(c.view),authoritySigned:entry?.signatures.has(authority)??false,
        payerSigned:entry?.signatures.has(payer)??false,submitted:record?.id===id&&record.sendReserved,broadcastAllowed};
    }
    check(actions&&c.view.liveExecution,"live_execution_disabled");
    if(action==="pair-confirm"){
      const record=actions.lookup(scope.operationKey,authority);
      check(record.id===id&&record.sendReserved&&entry?.signatures.size===2,"attempt_unavailable");
      const wire=combineWalletSignatures(c.message,signers,entry.signatures);
      const confirmation=await this.confirm(id,authority,wire.toString("base64"));
      actions.recordConfirmation(id,confirmation.signature,confirmation.state);
      return confirmation;
    }
    this.active(c,assertActive);
    if(action==="pair-authorize"&&wallet===authority){
      check(!entry,"attempt_consumed");
      const expected=await actions.approval(scope);
      await this.revalidate(id,authority,expected);
      await actions.reserve(id,scope,c.message,()=>this.active(c,assertActive),{
        expected,context:{blockhash:c.view.blockhash!,lastValidBlockHeight:c.deadline},expire:lease=>requireExpiredLease(this.rpc,lease),
      });
      this.#pairs.set(id,{signatures:new Map(),pending:false,payerAuthorized:false,expected});
      return {kind:"wallet_pair_progress" as const,state:"awaiting_authority_signature"};
    }
    check(entry&&!entry.pending,"attempt_unavailable");
    const record=await actions.current(id,scope,c.message,entry.expected);
    this.active(c,assertActive);
    check(!entry.pending&&!record.sendReserved,"attempt_consumed");
    if(action==="pair-authorize"){
      check(wallet===payer&&entry.signatures.has(authority)&&!entry.signatures.has(payer),"attempt_unavailable");
      await this.revalidate(id,authority,entry.expected);
      await actions.current(id,scope,c.message,entry.expected);
      this.active(c,assertActive);
      check(!entry.payerAuthorized&&!entry.signatures.has(payer),"attempt_consumed");
      entry.payerAuthorized=true;
      return {kind:"wallet_pair_progress" as const,state:"awaiting_fee_payer_signature"};
    }
    if(action==="pair-validate"){
      check(!entry.signatures.has(wallet)&&(wallet===authority||entry.payerAuthorized&&entry.signatures.has(authority)),"attempt_consumed");
      const {signatures}=verifyWalletWire(wireBase64!,c.message,signers,true);
      const index=signers.indexOf(wallet),signature=signatures[index];
      check(signature&&!signatures[1-index],"unexpected_signature_slots");
      if(wallet===authority){
        entry.signatures.set(authority,signature);
        return {kind:"wallet_pair_progress" as const,state:"awaiting_fee_payer_authorization"};
      }
      entry.pending=true;
      try{
        const both=new Map(entry.signatures).set(payer,signature);
        const wire=combineWalletSignatures(c.message,signers,both);
        await actions.signed(id,scope,c.message,base58(wire.subarray(1,65)),entry.expected,()=>this.active(c,assertActive));
        entry.signatures.set(payer,signature);
        return {kind:"wallet_pair_progress" as const,state:"ready_for_guarded_submission"};
      }finally{entry.pending=false;}
    }
    check(["pair-final-review","pair-broadcast"].includes(action)&&entry.signatures.size===2,"attempt_unavailable");
    if(action==="pair-broadcast")check(wallet===payer&&this.broadcastApproval,"broadcast_approval_required");
    const wire=combineWalletSignatures(c.message,signers,entry.signatures);
    await this.revalidate(id,authority,entry.expected);
    await this.simulatePair(structuredClone(c.view),c.message,c.view.observedSlot!);
    const signature=base58(wire.subarray(1,65)),messageSha256=hash(c.message);
    check(record.signature===signature,"transaction_substitution");
    if(action==="pair-final-review"){
      await actions.current(id,scope,c.message,entry.expected);
      this.active(c,assertActive);
      return {kind:"wallet_pair_final_review" as const,signature,messageSha256,blockhash:c.view.blockhash,
        lastValidBlockHeight:c.deadline,expiresAt:c.view.expiresAt,feeLamports:scope.fee,rentLamports:scope.rent,
        priorityMicroLamports:0 as const,scopeDigest:scope.scopeDigest,operationKey:scope.operationKey};
    }
    await this.broadcastApproval!(scope,messageSha256,signature);
    return actions.send(id,scope,c.message,wire,signature,()=>this.active(c,assertActive),entry.expected);
  }
  private scope(id:string,wallet:string):ApprovedScope{const c=this.#settlements.has(id)?this.settlement(id,wallet):this.context(id,wallet);return {operationKey:c.view.operationKey!,scopeDigest:c.view.scopeDigest!,wallet,additionalSigner:c.view.feePayer??null,fee:c.view.feeLamports!,rent:c.view.rentLamports!};}
  private async eligibility(view:WalletReview,binding:unknown,account:string){view.operationKey=view.operation+":"+account;view.scopeDigest=scopeDigest(binding);view.liveExecution=!!this.actions&&(!this.requirePair||!!view.feePayer)&&await this.actions.eligible({operationKey:view.operationKey,scopeDigest:view.scopeDigest,wallet:view.wallet,additionalSigner:view.feePayer??null,fee:view.feeLamports!,rent:view.rentLamports!});view.blockers=view.liveExecution?[]:["live_execution_disabled"];}
  private active(c:{created:number;view:WalletReview},assertActive:()=>void){
    assertActive();check(this.now()-c.created>=0&&this.now()-c.created<this.reviewDuration(c.view),"review_expired");
  }
  async authorize(id:string,wallet:string,assertActive=()=>{}){
    check(this.actions,"live_execution_disabled");
    const scope=this.scope(id,wallet);check(!this.requirePair&&!scope.additionalSigner,"paired_execution_required");const expected=await this.actions.approval(scope);
    await this.revalidate(id,wallet,expected);
    const c=this.#settlements.has(id)?this.settlement(id,wallet):this.context(id,wallet);
    await this.actions.reserve(id,scope,c.message,()=>this.active(c,assertActive),{
      expected,context:{blockhash:c.view.blockhash!,lastValidBlockHeight:c.deadline},expire:lease=>requireExpiredLease(this.rpc,lease),
    });
    return {kind:"wallet_execution_authorization" as const,liveExecution:true as const};
  }
  async acceptSignature(id:string,wallet:string,wireBase64:string,assertActive=()=>{}){
    const signed=this.validateSigned(id,wallet,wireBase64);
    const c=this.#settlements.has(id)?this.settlement(id,wallet):this.context(id,wallet);
    check(!c.view.feePayer,"paired_execution_required");
    if(this.actions && c.view.liveExecution){
      await this.actions.signed(id,this.scope(id,wallet),c.message,signed.signature,undefined,()=>this.active(c,assertActive));
    }
    return signed.signature;
  }
  async submission(id:string,wallet:string,wireBase64:string,assertActive=()=>{}){
    check(this.actions,"live_execution_disabled");
    const scope=this.scope(id,wallet);check(!this.requirePair&&!scope.additionalSigner,"paired_execution_required");const expected=await this.actions.approval(scope);
    await this.revalidate(id,wallet,expected);
    const signed=this.validateSigned(id,wallet,wireBase64),c=this.#settlements.has(id)?this.settlement(id,wallet):this.context(id,wallet);
    return this.actions.send(id,scope,c.message,signed.wire,signed.signature,()=>this.active(c,assertActive),expected);
  }
  private context(id:string,wallet:string):Context {const c=this.#tickets.get(id);check(c && c.view.wallet===wallet && this.now()-c.created>=0 && this.now()-c.created<600000,"review_unavailable");return c;}
  private prune(){for(const [id,c]of this.#tickets)if(this.now()-c.created<0 || this.now()-c.created>=600000)this.#tickets.delete(id);for(const [id,c]of this.#settlements)if(this.now()-c.created<0||this.now()-c.created>=600000)this.#settlements.delete(id);for(const id of this.#pairs.keys())if(!this.#tickets.has(id)&&!this.#settlements.has(id))this.#pairs.delete(id);for(const id of this.#confirmations.keys())if(!this.#tickets.has(id)&&!this.#settlements.has(id))this.#confirmations.delete(id);check(this.#tickets.size+this.#settlements.size<64,"review_capacity");}
  private token(a:any,authority:string):bigint {check(a && a.executable===false && a.owner===TOKEN_PROGRAM_ID,"invalid_token_account");const b=data(a,165);
    check(new PublicKey(b.subarray(0,32)).toBase58()===DEMO_MINT && new PublicKey(b.subarray(32,64)).toBase58()===authority && b[108]===1
      && b.readUInt32LE(109)===0 && b.readUInt32LE(72)===0 && b.readUInt32LE(129)===0,"invalid_token_account");return b.readBigUInt64LE(64);}
  private async snapshot(plan:WorkflowPreparation,op:WalletOperation,wallet:string,minimum:number,post=false,signal?:AbortSignal){
    const t=plan.terms,addresses=[plan.internship,plan.milestone,deriveSubmission(plan.milestone)[0].toBase58(),deriveVault(plan.milestone)[0].toBase58(),deriveSponsorAta(t.sponsor).toBase58(),wallet];
    const {slot,values:a}=await this.rpc.accounts(addresses,minimum,signal,post?"finalized":"confirmed");const time=await this.rpc.call("getBlockTime",[slot],signal);
    check(Number.isSafeInteger(time) && time>0,"chain_clock_unavailable");
    const payer=a[5];check(payer && payer.executable===false && payer.owner===SystemProgram.programId.toBase58() && data(payer,0).length===0,"invalid_payer");const balance=integer(payer.lamports);
    if(op==="create_internship" && !post){check(emptyAccount(a[0]),"duplicate_internship");return {slot,balance,token:null};}
    const parent=decodeInternship(plan.internship,a[0]);check(parent.sponsor===t.sponsor && parent.internshipId===BigInt(t.internshipId),"binding_mismatch");
    if(op==="create_internship")return {slot,balance,token:null};
    if(op==="create_milestone" && !post){check(emptyAccount(a[1]),"duplicate_milestone");check(BigInt(time)<BigInt(t.assignBy),"expired_deadline");return {slot,balance,token:null};}
    const m=decodeMilestone(plan.milestone,a[1],parent);
    check(m.milestoneId===BigInt(t.milestoneId) && m.verifier===t.verifier && m.requirementsHash===plan.requirementsHash
      && m.rewardAmount===BigInt(t.rewardAmountRaw) && m.assignBy===BigInt(t.assignBy) && m.submitBy===BigInt(t.submitBy),"binding_mismatch");
    const states:Record<WalletOperation,string>={create_internship:"",create_milestone:"Created",fund_milestone:post?"Funded":"Created",assign_student:post?"Assigned":"Funded",submit_milestone:post?"Submitted":"Assigned",settle_milestone:"Verified"};
    check(m.status===states[op],"invalid_milestone_state");
    if(!post)check(BigInt(time)<(op==="submit_milestone"?m.submitBy:m.assignBy),"expired_deadline");
    if(op==="assign_student" && post || op==="submit_milestone")check(m.student===t.student,"incorrect_student");
    if(op==="submit_milestone" && post){const s=decodeSubmission(addresses[2]!,a[2],m);check(s.evidenceHash===plan.evidenceHash,"evidence_mismatch");}
    else check(emptyAccount(a[2]),"duplicate_submission");
    let token:bigint|null=null;
    if(op==="fund_milestone" && !post){check(emptyAccount(a[3]),"duplicate_vault");token=this.token(a[4],t.sponsor);check(token>=m.rewardAmount,"insufficient_tokens");}
    if(op==="assign_student" || op==="submit_milestone" || op==="fund_milestone" && post){check(this.token(a[3],deriveVaultAuthority(plan.milestone)[0].toBase58())>=m.rewardAmount,"insufficient_escrow");}
    return {slot,balance,token};
  }
  async review(input:unknown,wallet:string):Promise<WalletReview>{
    this.prune();const v=input as any;check(v && typeof v==="object" && JSON.stringify(Object.keys(v).sort())==='["operation","workflow"]' && operations.includes(v.operation),"invalid_wallet_review");
    if(v.operation==="settle_milestone")return this.reviewSettlement(v.workflow,wallet);
    const op:WalletOperation=v.operation,plan=prepareWorkflow(v.workflow,wallet),step=plan.steps.find(s=>s.action===op);check(step && step.feePayer===wallet,"incorrect_required_signer");
    const view:WalletReview={kind:"wallet_execution_review",state:"blocked",liveExecution:false,operation:op,wallet,reviewId:null,messageBase64:null,messageBase58:null,
      blockhash:null,lastValidBlockHeight:null,observedSlot:null,expiresAt:null,feeLamports:null,rentLamports:null,deployment:null,blockers:[],rewardPayment:"not_established",provenance:"unverified_devnet_rpc"};
    try {
      const signal=AbortSignal.timeout(10000);view.deployment=await this.deployment(signal);
      check(view.deployment.blockers.length===0,view.deployment.blockers[0]??"deployment_unverified");
      const before=await this.snapshot(plan,op,wallet,view.deployment.slot,false,signal);
      const latest=await this.rpc.call("getLatestBlockhash",[{commitment:"confirmed",minContextSlot:before.slot}],signal);
      check(integer(latest?.context?.slot)>=before.slot,"stale_rpc_context");const blockhash=new PublicKey(latest.value.blockhash).toBase58();check(blockhash===latest.value.blockhash && blockhash!==PublicKey.default.toBase58(),"invalid_blockhash");
      const deadline=integer(latest.value.lastValidBlockHeight),height=integer(await this.rpc.call("getBlockHeight",[{commitment:"confirmed",minContextSlot:latest.context.slot}],signal));
      check(height<deadline && contextual(await this.rpc.call("isBlockhashValid",[blockhash,{commitment:"confirmed",minContextSlot:latest.context.slot}],signal),latest.context.slot)===true,"expired_blockhash");
      const tx=new Transaction({feePayer:new PublicKey(wallet),recentBlockhash:blockhash}).add(ComputeBudgetProgram.setComputeUnitPrice({microLamports:0}));
      for(const i of step.instructions)tx.add(new TransactionInstruction({programId:new PublicKey(i.programId),keys:i.keys.map(k=>({...k,pubkey:new PublicKey(k.pubkey)})),data:Buffer.from(i.dataBase64,"base64")}));
      const message=this.compile(tx,view);
      const fee=integer(contextual(await this.rpc.call("getFeeForMessage",[message.toString("base64"),{commitment:"confirmed",minContextSlot:before.slot}],signal),before.slot));
      const size=op==="create_internship"?49:op==="create_milestone"?276:op==="fund_milestone"?165:op==="submit_milestone"?113:0;
      const rent=size?integer(await this.rpc.call("getMinimumBalanceForRentExemption",[size,{commitment:"confirmed"}],signal)):0;
      await this.checkBalances(view,BigInt(before.balance),BigInt(rent),fee,before.slot,signal);
      await this.simulatePair(view,message,before.slot,signal);
      const id=randomUUID(),created=this.now();Object.assign(view,{state:"ready_for_review",reviewId:id,messageBase64:message.toString("base64"),messageBase58:base58(message),
        blockhash,lastValidBlockHeight:deadline,observedSlot:before.slot,expiresAt:new Date(created+this.reviewDuration(view)).toISOString(),feeLamports:fee,rentLamports:rent,priorityMicroLamports:0,instructions:tx.instructions.map(describeInstruction),...(op==="fund_milestone"?{rewardMovementRaw:plan.terms.rewardAmountRaw}:{}),blockers:["live_execution_disabled"]});
      await this.eligibility(view,{operation:op,terms:plan.terms,requirementsHash:plan.requirementsHash,evidenceHash:plan.evidenceHash},op==="create_internship"?plan.internship:plan.milestone);
      this.#tickets.set(id,{view:structuredClone(view),plan,message,deadline,created});
    } catch(e){view.blockers=[e instanceof WalletAuthError?e.code:"account_validation_failed"];}
    return view;
  }
  async revalidate(id:string,wallet:string,approval?:ApprovalSnapshot):Promise<void>{
    if(this.#settlements.has(id))return this.revalidateSettlement(id,wallet,approval);
    const c=this.context(id,wallet);check(this.now()-c.created>=0 && this.now()-c.created<this.reviewDuration(c.view),"review_expired");const signal=AbortSignal.timeout(10000);
    const observation=await this.deployment(signal,approval);check(observation.blockers.length===0,"deployment_changed");
    const before=await this.snapshot(c.plan,c.view.operation,wallet,Math.max(c.view.observedSlot!,observation.slot),false,signal);
    const size=c.view.operation==="create_internship"?49:c.view.operation==="create_milestone"?276:c.view.operation==="fund_milestone"?165:c.view.operation==="submit_milestone"?113:0;
    const rent=size?integer(await this.rpc.call("getMinimumBalanceForRentExemption",[size,{commitment:"confirmed"}],signal)):0;
    check(rent===c.view.rentLamports,"rent_changed");await this.checkBalances(c.view,BigInt(before.balance),BigInt(rent),c.view.feeLamports!,before.slot,signal);
    check(integer(await this.rpc.call("getBlockHeight",[{commitment:"confirmed"}],signal))<c.deadline
      && contextual(await this.rpc.call("isBlockhashValid",[c.view.blockhash,{commitment:"confirmed",minContextSlot:before.slot}],signal),before.slot)===true,"expired_blockhash");
    check(integer(contextual(await this.rpc.call("getFeeForMessage",[c.view.messageBase64,{commitment:"confirmed",minContextSlot:before.slot}],signal),before.slot))===c.view.feeLamports,"fee_changed");
    check(this.now()-c.created>=0 && this.now()-c.created<this.reviewDuration(c.view),"review_expired");
  }
  validateSigned(id:string,wallet:string,wireBase64:string) {
    const c=this.#settlements.has(id)?this.settlement(id,wallet):this.context(id,wallet);
    const { wire, keys, signatures } = verifyWalletWire(wireBase64, c.message, this.signers(c.view));
    return { signature: base58(signatures[0]!), wire, keys };
  }
  async confirm(id:string,wallet:string,wireBase64:string):Promise<WalletConfirmation>{const signed=this.validateSigned(id,wallet,wireBase64),known=this.#confirmations.get(id);if(known&&this.actions){check(known.signature===signed.signature,"transaction_substitution");return structuredClone(known);}const out=await this.observeConfirmation(id,wallet,wireBase64);if(this.actions&&out.state!=="unknown")this.#confirmations.set(id,structuredClone(out));return out;}
  private async observeConfirmation(id:string,wallet:string,wireBase64:string):Promise<WalletConfirmation>{
    if(this.#settlements.has(id))return this.confirmSettlement(id,wallet,wireBase64);
    const c=this.context(id,wallet),signed=this.validateSigned(id,wallet,wireBase64);
    const out:WalletConfirmation={kind:"wallet_execution_confirmation",state:"unknown",signature:signed.signature,explorerUrl:null,rewardPayment:"not_established",retryAuthorized:false,provenance:"unverified_devnet_rpc"};
    try {
      const signal=AbortSignal.timeout(10000);check(await this.rpc.call("getGenesisHash",[],signal)===SETTLEMENT_DEVNET_GENESIS,"wrong_cluster");
      const status=await this.rpc.call("getSignatureStatuses",[[signed.signature],{searchTransactionHistory:true}],signal);
      check(Array.isArray(status?.value) && status.value.length===1,"invalid_rpc_response");const s=status.value[0];if(s===null)return out;
      check(s && ["processed","confirmed","finalized"].includes(s.confirmationStatus) && Object.hasOwn(s,"err"),"invalid_rpc_response");
      if(s.confirmationStatus!=="finalized")return out;
      check(validTransactionError(s.err),"invalid_rpc_response");if(s.err!==null){out.state="failed";return out;}const slot=integer(s.slot);check(integer(status.context?.slot)>=slot && slot>=c.view.observedSlot!,"invalid_rpc_response");
      const transaction=await this.rpc.call("getTransaction",[signed.signature,{encoding:"base64",commitment:"finalized",maxSupportedTransactionVersion:0}],signal);
      check(transaction?.meta?.err===null && integer(transaction.slot)===slot && Array.isArray(transaction.transaction) && transaction.transaction[1]==="base64"
        && transaction.transaction[0]===wireBase64,"transaction_not_correlated");
      if(c.view.feePayer){
        const before=transaction.meta.preBalances,after=transaction.meta.postBalances;
        check(integer(transaction.meta.fee)===c.view.feeLamports&&Array.isArray(before)&&Array.isArray(after)
          &&before.length===signed.keys.length&&after.length===signed.keys.length
          &&integer(before[0])-integer(after[0])===c.view.feeLamports,"fee_postcondition_mismatch");
      }
      await this.snapshot(c.plan,c.view.operation,wallet,slot,true,signal);
      if(c.view.operation==="fund_milestone"){
        const keys=signed.keys;
        const index=keys.findIndex(k=>k.equals(deriveSponsorAta(c.plan.terms.sponsor)));
        const debit=(rows:unknown)=>fundingTokenAmount(rows,index,c.plan.terms.sponsor);
        check(debit(transaction.meta.preTokenBalances)-debit(transaction.meta.postTokenBalances)===BigInt(c.plan.terms.rewardAmountRaw),"token_postcondition_mismatch");
      }
      out.state="confirmed";out.finalizedSlot=slot;out.explorerUrl="https://explorer.solana.com/tx/"+signed.signature+"?cluster=devnet";
    }catch{/* A submitted signature or an RPC error never proves success and never permits automatic retry. */}
    return out;
  }
  async recover(input:unknown,wallet:string){check(this.actions,"live_execution_disabled");const v=input as any;check(v&&operations.includes(v.operation)&&v.workflow&&typeof v.workflow==="object","invalid_request");const t=v.workflow.terms??v.workflow;check(typeof t.sponsor==="string"&&typeof t.internshipId==="string"&&typeof t.milestoneId==="string"&&/^(0|[1-9][0-9]{0,19})$/.test(t.internshipId)&&/^(0|[1-9][0-9]{0,19})$/.test(t.milestoneId),"invalid_request");const i=BigInt(t.internshipId),m=BigInt(t.milestoneId);check(i<=0xffffffffffffffffn&&m<=0xffffffffffffffffn,"invalid_request");const sponsor=new PublicKey(t.sponsor);check(sponsor.toBase58()===t.sponsor&&!sponsor.equals(PublicKey.default),"invalid_request");const internship=deriveInternship(sponsor,i)[0].toBase58(),milestone=deriveMilestone(internship,m)[0].toBase58(),operationKey=v.operation+":"+(v.operation==="create_internship"?internship:milestone),record=this.actions.lookup(operationKey,wallet);
    let confirmation:WalletConfirmation|null=null;if(record.sendReserved&&record.signature){try{check(await this.rpc.call("getGenesisHash")===SETTLEMENT_DEVNET_GENESIS,"wrong_cluster");const tx=await this.rpc.call("getTransaction",[record.signature,{encoding:"base64",commitment:"finalized",maxSupportedTransactionVersion:0}]);check(tx?.transaction?.[1]==="base64","transaction_not_correlated");const signed=this.validateSigned(record.id,wallet,tx.transaction[0]);check(signed.signature===record.signature&&hash(signed.wire.subarray(1+64*signed.wire[0]!))===record.messageDigest,"transaction_substitution");confirmation=await this.confirm(record.id,wallet,tx.transaction[0]);this.actions.recordConfirmation(record.id,record.signature,confirmation.state);}catch{}}
    return {kind:"wallet_execution_recovery" as const,operationKey,attemptId:record.id,signature:record.signature,recordedState:confirmation?.state??record.state,confirmation,retryAuthorized:false as const,liveExecution:false as const};}
  async broadcast():Promise<never>{throw new WalletAuthError("live_execution_disabled",403);}
}
