import { useEffect, useRef, useState } from "react";

import { demo } from "./reward-format";

import { ApiError, ENVELOPE, getWallet, message, request } from "./api";

import { requestPhantomTransaction } from "./wallet-execution";



export interface PairedReview {

  reviewId: string | null;

  wallet: string;

  feePayer?: string;

  operation: string;

  messageBase58: string | null;

  messageBase64: string | null;

  expiresAt: string | null;

  liveExecution: boolean;

  feeLamports: number | null;

  rentLamports: number | null;

  priorityMicroLamports?: number;

  instructions?: unknown[];

  operationKey?: string;

  scopeDigest?: string;

}



interface PairStatus {

  review: PairedReview;

  authoritySigned: boolean;

  payerSigned: boolean;

  submitted: boolean;

  broadcastAllowed?: boolean;

}

interface FinalReview {signature:string;messageSha256:string;lastValidBlockHeight:number;feeLamports:number;rentLamports:number}

interface Receipt {

  state: "unknown" | "confirmed" | "failed";

  signature: string;

  finalizedSlot?: number;

  settlement?: {studentBeforeRaw:string;studentAfterRaw:string;rewardAmountRaw:string;completion:string};

}



export function PairedWalletReview({wallet, initial, initialId, onExpired, onFinalized}:{

  wallet:string; initial?:PairedReview; initialId?:string; onExpired:()=>void; onFinalized?:()=>void;

}){

  const [id,setId]=useState(initial?.reviewId??initialId??"");

  const [status,setStatus]=useState<PairStatus|null>(initial?{review:initial,authoritySigned:false,payerSigned:false,submitted:false}:null);

  const [note,setNote]=useState(initial?"Transaction prepared.":"");

  const [error,setError]=useState("");

  const [finalReview,setFinalReview]=useState<FinalReview|null>(null);

  const [receipt,setReceipt]=useState<Receipt|null>(null);

  const [busy,setBusy]=useState(false);

  const [signatureLocked,setSignatureLocked]=useState(false);

  const [sendLocked,setSendLocked]=useState(false);

  const [expired,setExpired]=useState(false);

  const running=useRef(false),active=useRef(false);

  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);

  const review=status?.review, isPayer=review?.feePayer===wallet;

  const live=review?.liveExecution===true;

  useEffect(()=>{

    setExpired(false);

    if(!review?.expiresAt)return;

    const timer=setTimeout(()=>setExpired(true),Math.max(0,Date.parse(review.expiresAt)-Date.now()));

    return ()=>clearTimeout(timer);

  },[review?.expiresAt]);

  const opts=(reviewId:string)=>({...ENVELOPE,reviewId});

  async function read(reviewId:string){

    const {data}=await request<PairStatus>("/api/v1/workflow/pair-status","wallet_pair_status",opts(reviewId));

    if(data.review.reviewId!==reviewId||!data.review.feePayer

      || data.review.feePayer===data.review.wallet || ![data.review.wallet,data.review.feePayer].includes(wallet))

      throw new ApiError("invalid_api_response");

    setStatus(data);

    setNote(data.submitted?"Submission recorded. Check finalized confirmation."

      :data.payerSigned?"Both signatures verified. Ready for guarded submission."

      :data.authoritySigned?"Authority signature verified. Awaiting separate fee-payer authorization."

      :"Transaction prepared.");

    if(data.payerSigned&&!data.submitted&&!data.broadcastAllowed){

      setNote("Both signatures verified. Final broadcast approval is required.");

      const result=await request<FinalReview>("/api/v1/workflow/pair-final-review","wallet_pair_final_review",opts(reviewId));

      setFinalReview(result.data);

    }

    return data;

  }

  async function run(work:()=>Promise<void>){

    if(running.current)return;

    running.current=true;

    setBusy(true);

    setError("");

    try{await work();}catch(e){if(e instanceof ApiError&&e.status===401)onExpired();else setError(message(e));}

    finally{running.current=false;setBusy(false);}

  }

  async function sign(){

    if(!review?.feePayer||!review.reviewId||!review.messageBase64||!review.messageBase58||!review.expiresAt||!live)return;

    const reviewId=review.reviewId;

    if(getWallet().publicKey?.toBase58()!==wallet)throw new Error("wallet_changed");

    if(Date.now()>=Date.parse(review.expiresAt))throw new Error("review_expired");

    setSignatureLocked(true);

    await request("/api/v1/workflow/pair-authorize","wallet_pair_progress",opts(reviewId));

    if(!active.current)return;

    if(Date.now()>=Date.parse(review.expiresAt))throw new Error("review_expired");

    setNote("Awaiting Phantom approval.");

    const wire=await requestPhantomTransaction(getWallet(),{wallet,reviewId,messageBase58:review.messageBase58,

      messageBase64:review.messageBase64,expiresAt:review.expiresAt,liveExecution:true,requiredSignerOrder:[review.feePayer,review.wallet]});

    if(!active.current)return;

    await request("/api/v1/workflow/pair-validate","wallet_pair_progress",{

      ...opts(reviewId),wireBase64:btoa(Array.from(wire,b=>String.fromCharCode(b)).join(""))

    });

    await read(reviewId);

  }

  async function submit(){

    if(!review?.reviewId||!isPayer||getWallet().publicKey?.toBase58()!==wallet)throw new Error("wallet_changed");

    setSendLocked(true);

    setNote("Requesting the single guarded submission.");

    const {data}=await request<{state:string;signature:string}>("/api/v1/workflow/pair-broadcast","wallet_execution_submission",opts(review.reviewId));

    setStatus(current=>current&&{...current,submitted:true});

    setNote(data.state==="submitted"?"Transaction submitted. Finalization pending.":"Submission outcome uncertain. Check the original signature.");

    setReceipt({state:"unknown",signature:data.signature});

  }

  async function confirm(){

    if(!review?.reviewId)return;

    const {data}=await request<Receipt>("/api/v1/workflow/pair-confirm","wallet_execution_confirmation",opts(review.reviewId));

    if(receipt&&data.signature!==receipt.signature)throw new ApiError("invalid_api_response");

    setReceipt(data);

    setNote(data.state==="confirmed"&&data.finalizedSlot!==undefined?"Finalized successfully on Devnet."

      :data.state==="failed"?"Transaction finalized with an error.":"Finalization is still pending or uncertain.");

    if(data.state==="confirmed"&&data.finalizedSlot!==undefined)onFinalized?.();

  }

  async function loadPrepared(){

    const {data}=await request<PairedReview>("/api/v1/workflow/pair-prepared-review","wallet_execution_review",ENVELOPE);

    if(!data.reviewId||!data.liveExecution||data.wallet!==wallet||!data.feePayer||data.feePayer===wallet)throw new ApiError("invalid_api_response");

    setId(data.reviewId);

    setSignatureLocked(false);

    setSendLocked(false);

    setReceipt(null);

    setFinalReview(null);

    await read(data.reviewId);

  }

  return <section aria-label="Paired Devnet transaction">

    <h3>Review and approve this action</h3>

    {!initial&&<div className="actions">

      <button disabled={busy || signatureLocked || !!status?.authoritySigned} onClick={()=>void run(loadPrepared)}>Review operator-prepared transaction</button><label>Shared review reference <input aria-label="Paired review ID" value={id} onChange={e=>setId(e.target.value)} /></label>

      <button disabled={busy || !/^[a-f0-9-]{36}$/.test(id)} onClick={()=>void run(async()=>{

        if(status?.review.reviewId!==id){setSignatureLocked(false);setSendLocked(false);setReceipt(null);setFinalReview(null);}

        await read(id);

      })}>Load paired review</button></div>}

    {review?.reviewId&&<>

      <p>{isPayer?"You cover the network fee.":"You approve this action and cover any account setup cost."} Each wallet approves separately.</p>

      <p>Network fee <strong>{review.feeLamports} lamports</strong> · Account setup <strong>{review.rentLamports} lamports</strong> · Priority fee {review.priorityMicroLamports===0?"zero":"unverified"}.</p>

      {!isPayer&&<button type="button" className="quiet" onClick={()=>void run(async()=>{

        await navigator.clipboard.writeText(new URL("#verifier?review="+encodeURIComponent(review.reviewId!),location.href).toString());

        setNote("Review link copied. Open it in the fee payer’s separate session.");

      })}>Copy link for fee payer</button>}

      {expired&&<p role="status">{signatureLocked||status?.authoritySigned?"This review expired after an approval attempt. Check its status before requesting a fresh review.":"This review expired. Refresh transaction details before approving in Phantom."}</p>}

      {expired&&!initial&&!signatureLocked&&!status?.authoritySigned&&!isPayer&&<button type="button" onClick={()=>void run(loadPrepared)}>Refresh transaction details</button>}

      <details><summary>Advanced transaction details</summary>

        <p>Review reference <code>{review.reviewId}</code>. Expires {review.expiresAt?new Date(review.expiresAt).toLocaleTimeString():"—"}.</p>

        <p>Account setup payer <code>{review.wallet}</code>. Network fee payer <code>{review.feePayer}</code>.</p>

        {review.operationKey&&review.scopeDigest&&<p>Scope <code>{review.operationKey}</code> <code>{review.scopeDigest}</code></p>}

        {!initial&&<><pre>{JSON.stringify(review.instructions,null,2)}</pre><label>Reviewed unsigned message<textarea readOnly value={review.messageBase64??""}/></label></>}

      </details>

      <div className="actions">

        <button disabled={busy||!live||expired||signatureLocked||(isPayer?!status?.authoritySigned||status.payerSigned:status?.authoritySigned)}

          onClick={()=>void run(sign)}>{isPayer?"Authorize fee-payer signature in Phantom":"Approve authority signature in Phantom"}</button>

        {isPayer&&<button disabled={busy||!live||expired||sendLocked||!status?.payerSigned||!status.broadcastAllowed||status.submitted}

          onClick={()=>void run(submit)}>Authorize final Devnet submission</button>}

        <button disabled={busy} onClick={()=>void run(async()=>{await read(review.reviewId!);})}>Check approval status</button>

        <button disabled={busy||(!status?.submitted&&!sendLocked)} onClick={()=>void run(confirm)}>Check finalized confirmation</button>

      </div></>}

    {finalReview&&<details><summary>Final submission details</summary><p>Transaction signature <code>{finalReview.signature}</code>. Message hash <code>{finalReview.messageSha256}</code>. Last valid block height {finalReview.lastValidBlockHeight}.</p></details>}

    {note&&<p role="status">{note}</p>}

    {error&&<p role="alert">{error}{sendLocked ? " Check the same review and any recorded submission before taking another action." : ""}</p>}

    {receipt&&<p><a href={"https://explorer.solana.com/tx/"+encodeURIComponent(receipt.signature)+"?cluster=devnet"}>Devnet transaction</a>

      {receipt.finalizedSlot!==undefined&&<> · Finalized slot {receipt.finalizedSlot}</>}</p>}

    {receipt?.state==="confirmed"&&receipt.settlement&&<><p><strong>Reward received — {demo(receipt.settlement.rewardAmountRaw)}</strong></p>
      <details><summary>Reward details</summary><p>Student balance {demo(receipt.settlement.studentBeforeRaw)} to {demo(receipt.settlement.studentAfterRaw)}. Completion record <code>{receipt.settlement.completion}</code>. Escrow closed.</p></details></>}
  </section>;
}
