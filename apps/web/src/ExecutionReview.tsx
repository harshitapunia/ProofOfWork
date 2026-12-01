import { demo } from "./reward-format";

import { PairedWalletReview } from "./PairedWalletReview";

import { useEffect, useRef, useState } from "react";

import { WalletApprovalFlow, requestPhantomTransaction, type WalletStage } from "./wallet-execution";

import { ENVELOPE, ApiError, getWallet, message, request } from "./api";

interface Review {kind:"wallet_execution_review";state:"blocked"|"ready_for_review";liveExecution:boolean;operation:string;wallet:string;blockers:string[];

 deployment:{programExists:boolean;executable:boolean;artifactEquality:string;mint:{exists:boolean;decimals:number|null;supplyRaw:string|null}}|null;

 feePayer?:string; operationKey?:string; scopeDigest?:string; unsignedSimulation?:"passed"; instructions?: unknown[]; rewardMovementRaw?: string; priorityMicroLamports?: number;

 messageBase58:string|null;reviewId:string|null;messageBase64:string|null;feeLamports:number|null;rentLamports:number|null;expiresAt:string|null;rewardPayment:"not_established"}

const executionNotes: Partial<Record<WalletStage, string>> = {

 awaiting_wallet_approval: "Waiting for wallet approval. Submission has not been confirmed.",

 signed_awaiting_broadcast: "Signature verified. Broadcast still requires your approval.",

 submitted: "Submission requested. Waiting for Devnet confirmation.",

 confirming: "Checking Devnet confirmation. Finalization has not been established.",

 confirmed: "Finalized Devnet transaction and account changes verified.",

 failed: "This attempt failed. Recheck its status before considering another attempt.",

 unknown: "Outcome unknown. Recheck the same transaction without resending.",

};

export function ExecutionReview({workflow,operations,wallet,onExpired,onFinalized}:{workflow:object;operations:string[];wallet:string;onExpired:()=>void;onFinalized?:()=>void}){

 const [review,setReview]=useState<Review|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");const generation=useRef(0),flow=useRef<WalletApprovalFlow|null>(null);

 const [receipt,setReceipt]=useState<{rewardAmountRaw:string;studentBeforeRaw:string;studentAfterRaw:string;sponsorSurplusRaw:string;completion:string}|null>(null);

 const [finalized,setFinalized]=useState<{signature:string;slot:number}|null>(null);

 const [stage,setStage]=useState<WalletStage>("prepared");

 useEffect(()=>()=>{generation.current++;},[]);

 async function inspect(operation:string){const n=++generation.current;setReview(null);setReceipt(null);setFinalized(null);flow.current=null;setStage("prepared");setError("");setBusy(true);

  try{const r=await request<Review>("/api/v1/workflow/review","wallet_execution_review",{...ENVELOPE,operation,workflow});

   if(generation.current!==n)return;if(r.data.wallet!==wallet||r.data.operation!==operation)throw new ApiError("invalid_api_response");setReview(r.data);

   if(!r.data.feePayer && r.data.state==="ready_for_review" && r.data.reviewId && r.data.messageBase58 && r.data.messageBase64 && r.data.expiresAt){

    const reviewed={wallet,reviewId:r.data.reviewId,messageBase58:r.data.messageBase58,messageBase64:r.data.messageBase64,expiresAt:r.data.expiresAt,liveExecution:r.data.liveExecution};

    const encode=(wire:Uint8Array)=>btoa(Array.from(wire,b=>String.fromCharCode(b)).join(""));

    flow.current=new WalletApprovalFlow(reviewed,{mode:r.data.liveExecution?"approved-devnet":"disabled",wallet:()=>getWallet().publicKey?.toBase58()??null,

     revalidate:async()=>{await request("/api/v1/workflow/revalidate","wallet_execution_revalidation",{...ENVELOPE,reviewId:reviewed.reviewId});},

     sign:async()=>{await request("/api/v1/workflow/authorize","wallet_execution_authorization",{...ENVELOPE,reviewId:reviewed.reviewId});if(generation.current!==n)throw new Error("review_changed");return requestPhantomTransaction(getWallet(),reviewed);},

     validate:async wire=>(await request<{signature:string}>("/api/v1/workflow/validate","wallet_execution_signature",{...ENVELOPE,reviewId:reviewed.reviewId,wireBase64:encode(wire)})).data.signature,

     broadcast:async wire=>{const sent=await request<{signature:string;state:string}>("/api/v1/workflow/broadcast","wallet_execution_submission",{...ENVELOPE,reviewId:reviewed.reviewId,wireBase64:encode(wire)});if(sent.data.state!=="submitted")throw new Error("submission_uncertain");return sent.data.signature;},

     confirm:async(wire,signature)=>{

      const c=await request<{state:"confirmed"|"failed"|"unknown";signature:string;finalizedSlot?:number;rewardPayment:string;settlement?:{rewardAmountRaw:string;studentBeforeRaw:string;studentAfterRaw:string;sponsorSurplusRaw:string;completion:string}}>("/api/v1/workflow/confirm","wallet_execution_confirmation",{...ENVELOPE,reviewId:reviewed.reviewId,wireBase64:encode(wire)});

      if(c.data.signature!==signature)throw new Error("signature_mismatch");

      if(c.data.state==="confirmed"){

       if(c.data.finalizedSlot===undefined)return "unknown";

       if(generation.current===n){

        setFinalized({signature,slot:c.data.finalizedSlot});

        if(c.data.rewardPayment==="exact_reward_confirmed"&&c.data.settlement)setReceipt(c.data.settlement);

        onFinalized?.();

       }

      }

      return c.data.state;

     }},()=>Date.now(),s=>{if(generation.current===n)setStage(s);});setStage("ready_for_review");

   }

  }catch(e){if(generation.current===n){if(e instanceof ApiError&&e.status===401)onExpired();else setError(e instanceof ApiError&&e.code==="wallet_review_unavailable"?"Transaction review is unavailable. Ask the operator to check the connection.":message(e));}}

  finally{if(generation.current===n)setBusy(false);}}

 async function approve(){if(!flow.current)return;await flow.current.approve();}

 async function broadcast(){if(!flow.current)return;await flow.current.broadcast();}

 async function reconcile(){if(!flow.current)return;await flow.current.reconcile();}

 return <section aria-label="Wallet execution review"><h3>Review internship actions</h3>

  <p>Choose an action to check its cost and requirements before approving it in Phantom.</p>

  <div className="actions">{operations.map(operation=><button type="button" key={operation} disabled={busy} onClick={()=>void inspect(operation)}>{operation.replaceAll("_"," ")} — review</button>)}</div>

  {busy&&<p role="status">Reading Devnet. No transaction is being signed or sent…</p>}{error&&<p role="alert" className="error">{error}</p>}

  {review&&<div className="notice"><h4>{review.state==="blocked"?"Execution blocked":review.liveExecution?"Approved Devnet action — review before signing":"Ready for review — signing disabled"}</h4><p>{review.expiresAt?"Review expires "+new Date(review.expiresAt).toLocaleTimeString()+".":""}</p>

   <details><summary>Advanced transaction details</summary>

   <ul>{review.blockers.map(b=><li key={b}>{b.replaceAll("_"," ")}</li>)}</ul>

   {review.deployment&&<p>Program exists: {String(review.deployment.programExists)}. Executable: {String(review.deployment.executable)}. Artifact comparison: {review.deployment.artifactEquality.replaceAll("_"," ")}. DEMO mint exists: {String(review.deployment.mint.exists)}; decimals: {review.deployment.mint.decimals??"unknown"}; raw supply: {review.deployment.mint.supplyRaw??"unknown"}.</p>}

   {review.rewardMovementRaw && <p>Token movement: {review.rewardMovementRaw} raw DEMO units.</p>}

   {review.instructions && <details><summary>Exact instructions and account roles</summary><pre className="table-scroll">{JSON.stringify(review.instructions,null,2)}</pre></details>}

   {review.messageBase64&&<label>Reviewed unsigned transaction message<textarea readOnly value={review.messageBase64}/></label>}

   </details><p>Fee: {review.feeLamports??"Not established"} lamports. Rent: {review.rentLamports??"Not established"} lamports. Priority fee: {review.priorityMicroLamports===0?"0":"Not established"}. Reward payment not established.</p>{review.unsignedSimulation&&<p>Unsigned Devnet simulation passed.</p>}</div>}



  {finalized && <p role="status">Finalized at Devnet slot {finalized.slot}. <a href={"https://explorer.solana.com/tx/"+encodeURIComponent(finalized.signature)+"?cluster=devnet"}>View finalized transaction</a></p>}

  {receipt&&<p role="status">Reward received — {demo(receipt.rewardAmountRaw)}. Student balance {demo(receipt.studentBeforeRaw)} to {demo(receipt.studentAfterRaw)}.</p>}

  {review?.feePayer?<PairedWalletReview key={review.reviewId} initial={review} wallet={wallet} onExpired={onExpired} {...(onFinalized?{onFinalized}:{})}/>:<>

  <p role="status">Wallet execution state: {stage.replaceAll("_"," ")}. {executionNotes[stage]} No automatic retries are permitted.</p>



  <div className="actions"><button disabled={!review?.liveExecution||stage!=="ready_for_review"} onClick={()=>void approve()}>Approve transaction in wallet{!review?.liveExecution?" — disabled":""}</button><button disabled={!review?.liveExecution||stage!=="signed_awaiting_broadcast"} onClick={()=>void broadcast()}>Broadcast signed transaction{!review?.liveExecution?" — disabled":""}</button><button disabled={stage!=="unknown"} onClick={()=>void reconcile()}>Check transaction confirmation</button></div>

 </>}

 </section>;

}
