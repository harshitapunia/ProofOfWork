import { useEffect, useRef, useState } from "react";
import { ApiError, ENVELOPE, getWallet, request, type Session } from "./api";
import { PhantomSignError, requestPhantomTransaction } from "./wallet-execution";

const PATH = "/api/v1/wallet/phantom-compatibility";
interface Review {
  wallet:string; payer:string; memo:string; programId:string; feeLamports:number; priorityMicroLamports:number; messageSha256:string;
  messageBase58:string; messageBase64:string; reviewId:string; expiresAt:string;
}
interface Result { messageSha256:string }
const guidance:Record<string,string>={
  wallet_rejected:"Phantom reports that you rejected the sign-only request.",
  wallet_connection_required:"Phantom reports that the app is disconnected or unauthorized. Check the connected account.",
  wallet_method_unsupported:"Phantom reports that this provider does not support signTransaction.",
  wallet_request_pending:"Phantom already has a pending request. Inspect that request in the extension.",
  wallet_invalid_parameters:"Phantom rejected the transaction parameters. The approval stage could not be verified.",
  wallet_provider_failure:"The extension failed while processing signTransaction. Check Phantom for an error or a pending approval.",
  wallet_response_serialization_failed:"Phantom returned a transaction object that could not be serialized.",
  compatibility_attempt_consumed:"The server already checked a signature for this diagnostic run.",
  rpc_unavailable:"The local verifier could not reach the Devnet RPC. No signing request was sent from preparation.",
  compatibility_fee_unavailable:"Devnet did not quote the expected fee. The test was blocked before signing.",
  invalid_review_message:"The server issued a message that the local adapter could not decode.",
  network_unavailable:"The browser could not reach the local diagnostic API.",
  invalid_api_response:"The local diagnostic API returned an unexpected response format.",
  api_unavailable:"The local diagnostic API did not return JSON.",
  compatibility_unavailable:"The operator has not enabled this diagnostic on this local server.",
  compatibility_wallet_mismatch:"Sign in using the approved Phantom account.",
  compatibility_review_expired:"The diagnostic review expired before verification. A new attempt requires your explicit action.",
  wallet_unavailable:"This Phantom provider does not expose the documented sign-only request.",
  wallet_response_unsupported:"Phantom returned an unsupported response instead of a serializable signed transaction.",
  transaction_substitution:"The returned message or signature failed exact verification.",
  invalid_wire:"The returned transaction exceeds Solana's wire limit.",
  wallet_signature_layout_mismatch:"The returned signature-slot count or compiled signer header differs from the review.",
  wallet_transaction_version_unsupported:"Phantom returned a versioned message for this legacy review. The message changed and cannot be accepted.",
  wallet_signed_transaction_missing:"Phantom's response did not contain signed transaction data.",
  invalid_phantom_signature:"The wallet signature failed Ed25519 verification against the original reviewed message.",
  unexpected_fee_payer_signature:"The withheld fee-payer signature slot was unexpectedly populated.",
  missing_wallet_signature:"Phantom did not populate the approved wallet signature slot.",
  wallet_changed:"The connected wallet changed during the request.",
  compatibility_signer_mismatch:"The result did not contain exactly the Phantom signature and an empty fee-payer slot.",
};
export function PhantomCompatibility({session,onExpired}:{session:Session;onExpired:()=>void}) {
  const [review,setReview]=useState<Review|null>(null),[result,setResult]=useState<Result|null>(null);
  const [events,setEvents]=useState<string[]>([]);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[attempted,setAttempted]=useState(false);
  const operation=useRef(false),active=useRef(true);
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  function note(stage:string) {
    // Only application-owned labels and allowlisted numbers reach the trace.
    console.info("[ProofOfWork Phantom diagnostic]",stage);
    if(active.current)setEvents(previous=>[...previous,stage]);
  }
  async function act(sign:boolean) {
    if(operation.current || attempted) return;
    operation.current=true;setBusy(true);setError("");
    let phase = sign ? "Preflight" : "Preparation";
    try {
      if(!sign) {
        setReview(null);setEvents([]);note("Preparing Devnet review");
        const next=(await request<Review>(PATH,"phantom_compatibility_review",ENVELOPE)).data;
        if(next.wallet!==session.wallet)throw Error("wallet_changed");
        if(active.current)setReview(next);
        note("Devnet review prepared");
      } else if(review) {
        if(Date.now()>=Date.parse(review.expiresAt))throw Error("compatibility_review_expired");
        setAttempted(true);
        // Diagnostic authorization is only for this Memo with a deliberately missing fee-payer signature.
        const wire=await requestPhantomTransaction(getWallet(),{...review,liveExecution:true},(stage,shape)=>{
          if(stage==="provider_invoked"){phase="Phantom request";note("Called Phantom signTransaction");}
          if(stage==="provider_returned"){phase="Wallet response";note("Phantom returned a response");}
          if(stage==="wire_decoded"&&shape)note("Wire shape: "+shape.representation+", "+shape.signatureSlots+" signature slots, "+shape.wireBytes+" bytes, message "+shape.messageVersion);
          if(stage==="message_verified")note("Returned message matched the reviewed bytes");
        });
        if(!active.current)return;
        if(Date.now()>=Date.parse(review.expiresAt))throw Error("compatibility_review_expired");
        if(wire[0]!==2)throw Error("wallet_signature_layout_mismatch");
        if(!wire.subarray(1,65).every(byte=>byte===0))throw Error("unexpected_fee_payer_signature");
        if(wire.subarray(65,129).every(byte=>byte===0))throw Error("missing_wallet_signature");
        phase="Server verification";note("Checking the signature at the local verifier");
        const wireBase64=btoa(Array.from(wire,byte=>String.fromCharCode(byte)).join(""));
        const checked=(await request<Result>(PATH,"phantom_compatibility_result",{...ENVELOPE,reviewId:review.reviewId,wireBase64})).data;
        if(checked.messageSha256!==review.messageSha256)throw Error("transaction_substitution");
        if(active.current)setResult(checked);
        note("Signature verified; fee-payer signature absent");
      }
    } catch(e) {
      if(!active.current)return;
      if(e instanceof ApiError&&e.status===401){onExpired();return;}
      const code=e instanceof ApiError?e.code:e instanceof Error?e.message:"";
      const suffix=e instanceof PhantomSignError&&e.providerCode!==undefined?" (Phantom code "+e.providerCode+")"
        :e instanceof ApiError&&e.status?" (HTTP "+e.status+")":"";
      const detail=guidance[code]??(phase==="Server verification"?"The local verifier could not complete the signature check.":"This stage could not complete.");
      note(phase+" failed"+suffix);
      setError(phase+" failed"+suffix+". "+detail);
    } finally {operation.current=false;if(active.current)setBusy(false);}
  }
  return <section aria-label="Phantom compatibility diagnostic" className="workflow">
    <p>One sign-only request for a Devnet Memo with an explicit zero priority fee. The separate fee payer will leave its signature empty. The transaction cannot execute. Token movement and expected debit are zero.</p>
    <button disabled={busy||attempted} onClick={()=>void act(false)}>Prepare exact diagnostic message</button>
    {review&&<div className="notice">
      <dl className="facts">
        {[["Phantom signer",review.wallet],["Withheld fee-payer signer",review.payer],["Memo program",review.programId],
          ["Memo",review.memo],["Priority fee (micro-lamports per compute unit)",String(review.priorityMicroLamports)],["Fee if executable (lamports)",String(review.feeLamports)],
          ["Message SHA-256",review.messageSha256],["Review expires",new Date(review.expiresAt).toLocaleTimeString()]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <label>Exact compiled message<textarea readOnly value={review.messageBase64}/></label>
      <button disabled={busy||attempted} onClick={()=>void act(true)}>Request Phantom sign-only approval</button>
    </div>}
    {result&&<p role="status">PASS. Phantom’s signature verified against the exact message. The fee-payer signature is absent. ProofOfWork submitted nothing.</p>}
    {error&&<p role="alert" className="error">{error}</p>}
    {events.length>0&&<section aria-label="Diagnostic activity"><h3>Diagnostic activity</h3>
      <ol>{events.map((event,i)=><li key={i}>{event}</li>)}</ol>
    </section>}
  </section>;
}
