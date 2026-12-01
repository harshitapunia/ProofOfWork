import {TransactionRecovery} from "./TransactionRecovery";
import {ExecutionReview} from "./ExecutionReview";
import {useEffect,useRef,useState,type FormEvent} from "react";
import {ApiError,ENVELOPE,message,request,base64,type Session} from "./api";
import type {Preparation} from "./Workflow";
import {demo} from "./reward-format";
export interface State {kind:"workflow_state";internship:string;milestone:string;internshipExists:boolean;milestoneExists:boolean;status:string|null;student:string|null;verifier:string|null;requirementsHash:string|null;rewardAmountRaw:string|null;evidenceHash:string|null;verifiedAt:string|null;completion:string|null;settledAt:string|null;vaultAmountRaw:string|null;vaultClosed:boolean|null;studentDemoAtaBalanceRaw?:string|null;slot:number;commitment:"confirmed"|"finalized";provenance:"offline_fixture"|"unverified_devnet_rpc";persisted:false;rewardPayment:"not_established"}
interface VerificationJob {kind:"workflow_verification_job";jobId:string;generation?:number;controlledRecovery?:{generation:number;attemptId:string|null;attemptState:string|null};state:string;verificationOutcome:"none"|"passed"|"rejected"}
interface Handoff {kind:"verification_handoff";dispatch:"unavailable"|"contributor_admission_required";authorization:"not_granted";persisted:false;rewardPayment:"not_established"}
export function WorkflowStatus({session,role,prepared,workflow,onExpired,initialTarget,refreshAfterFinalization,onObservation}:{session:Session;role:"organization"|"student";initialTarget?:{sponsor:string;internshipId:string;milestoneId:string}|undefined;refreshAfterFinalization?:number;onObservation?:(state:State)=>void;prepared:Preparation|null;workflow:object|null;onExpired:()=>void}){
 const [target,setTarget]=useState(initialTarget ? {sponsor:initialTarget.sponsor,internshipId:initialTarget.internshipId,milestoneId:initialTarget.milestoneId} : {sponsor:role==="organization"?session.wallet:"",internshipId:"",milestoneId:""});
 const [state,setState]=useState<State|null>(null),[handoff,setHandoff]=useState<Handoff|null>(null),[evidence,setEvidence]=useState("");
 const [keepSettlementReview,setKeepSettlementReview]=useState(false);
 const lastFinalization=useRef(refreshAfterFinalization);
 const [job,setJob]=useState<VerificationJob|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState("");const generation=useRef(0),pending=useRef<AbortController|null>(null);
 const clear=()=>{generation.current++;pending.current?.abort();setState(null);setKeepSettlementReview(false);setHandoff(null);setJob(null);setError("");setBusy(false);};
 useEffect(()=>()=>{generation.current++;pending.current?.abort();},[]);
 useEffect(()=>{
  clear();setEvidence("");
  if(!prepared||!workflow)return;
  const t=prepared.terms;setTarget({sponsor:t.sponsor,internshipId:t.internshipId,milestoneId:t.milestoneId});
  const w=workflow as {action?:string;evidence?:object};
  if(w.action==="submission"&&w.evidence){
   try{setEvidence(JSON.stringify({manifestBase64:base64(new TextEncoder().encode(t.manifest)),milestone:prepared.milestone,student:session.wallet,
    repositoryId:JSON.parse(t.manifest).repositoryId,owner:t.owner,repository:t.repository,...w.evidence},null,2));}catch{/* Server validates any later explicit handoff. */}
  }
 },[prepared,workflow,session.wallet]);
 async function dispatch(event:FormEvent){event.preventDefault();const n=++generation.current;pending.current?.abort();const controller=new AbortController();pending.current=controller;setBusy(true);setError("");
  try{const result=await request<VerificationJob>("/api/v1/workflow/dispatch","workflow_verification_job",{...ENVELOPE,...target,evidence:JSON.parse(evidence)},AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]));if(n===generation.current)setJob(result.data);}
  catch(e){if(n===generation.current){if(e instanceof ApiError&&e.status===401)onExpired();else setError(message(e));}}
  finally{if(n===generation.current)setBusy(false);}
 }
 async function refreshJob(){if(!job)return;const n=++generation.current;setBusy(true);setError("");try{const result=await request<{state:string;controlledRecovery?:VerificationJob["controlledRecovery"];verificationOutcome:"none"|"passed"|"rejected"}>("/api/v1/jobs/"+job.jobId,"verification_job");if(n===generation.current)setJob({...job,...result.data});}catch(e){if(n===generation.current){if(e instanceof ApiError&&e.status===401)onExpired();else setError(message(e));}}finally{if(n===generation.current)setBusy(false);}}
 async function inspect(event?:FormEvent,verification=false){event?.preventDefault();const n=++generation.current;pending.current?.abort();
  const controller=new AbortController();pending.current=controller;setError("");setBusy(true);setHandoff(null);
  try{const body={...ENVELOPE,...target,...(verification?{evidence:JSON.parse(evidence)}:{})};
   const r=verification?await request<Handoff>("/api/v1/workflow/verification","verification_handoff",body,AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]))
    :await request<State>("/api/v1/workflow/state","workflow_state",body,AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]));
   if(n!==generation.current)return;
   if(verification)setHandoff(r.data as Handoff);else {setState(r.data as State);onObservation?.(r.data as State);}
  }catch(e){if(n===generation.current){if(e instanceof ApiError&&e.status===401)onExpired();else setError(e instanceof ApiError&&e.code==="invalid_request"?"Enter a canonical sponsor wallet and whole decimal IDs within u64.":e instanceof SyntaxError?"Enter the complete private verifier request JSON.":message(e));}}
  finally{if(n===generation.current)setBusy(false);}
 }
 useEffect(()=>{
  if(lastFinalization.current===refreshAfterFinalization)return;
  lastFinalization.current=refreshAfterFinalization;
  const expected=prepared?.terms??initialTarget;
  if(expected&&target.sponsor===expected.sponsor&&target.internshipId===expected.internshipId&&target.milestoneId===expected.milestoneId)
    void inspect();
 },[refreshAfterFinalization]);
 const steps=["Work assigned","Work submitted","Checking your work","Verified","Reward released"];
 const stage=state?.status==="Settled"?4:state?.status==="Verified"?3:state?.status==="Submitted"?job?.verificationOutcome==="none"?2:1:state?.status==="Assigned"?0:-1;
 const finalSnapshot=state?.commitment==="finalized";
 return <section className="milestone-panel" aria-label="Observed workflow state"><h3>Milestone progress</h3>
  <form onSubmit={e=>void inspect(e)}>
   <details open={initialTarget?undefined:true}><summary>Milestone reference</summary><div className="workflow-grid">{([['sponsor','Recorded sponsor wallet'],['internshipId','Internship ID to inspect'],['milestoneId','Milestone ID to inspect']] as const).map(([key,label])=><label key={key}>{label}<input required autoComplete="off" maxLength={key==='sponsor'?44:20} value={target[key]} onChange={e=>{clear();setEvidence("");setTarget({...target,[key]:e.target.value});}}/></label>)}</div></details>
   <button disabled={busy}>Check milestone status</button>
  </form>
  {busy&&<p role="status">Checking milestone progress…</p>}{error&&<p role="alert">{error}</p>}
  {state&&<div className="notice" role="status">
   <h4>{state.status==="Refunded"?"Milestone refunded":state.status==="Settled"&&finalSnapshot?"Milestone paid":stage>=0?finalSnapshot?steps[stage]:"Awaiting final confirmation":state.status==="Funded"?"Funded and awaiting assignment":state.status==="Created"?"Awaiting funding":"No milestone found"}</h4>
   {stage>=0&&finalSnapshot&&<ol className="progress-timeline">{steps.map((step,i)=><li key={step} aria-current={i===stage?"step":undefined} className={i<=stage?"reached":""}>{step}</li>)}</ol>}
   {state.provenance==="offline_fixture"&&<p>Simulated observation.</p>}
   {state.student===session.wallet&&state.studentDemoAtaBalanceRaw!==null&&state.studentDemoAtaBalanceRaw!==undefined&&
     <p>Wallet reward balance: {demo(state.studentDemoAtaBalanceRaw)}.</p>}
   {job?.verificationOutcome==="passed"&&(state.status==="Submitted"||state.status==="Verified")&&<p>Your work passed verification. Payment approval is pending.</p>}
   <details><summary>Advanced details</summary><dl className="facts">{[["Internship",state.internship],["Milestone",state.milestone],["Student",state.student??"Awaiting assignment"],["Completion record",state.completion??"Pending"],["Observed slot",String(state.slot)]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></details>
  </div>}
  {state&&<details><summary>Transaction status and recovery</summary><TransactionRecovery key={JSON.stringify(target)} scope={{...ENVELOPE,...target}} onExpired={onExpired}/></details>}
  {state?.commitment==="finalized"&&role==="organization"&&(state.status==="Verified"||keepSettlementReview)&&<ExecutionReview key={state.milestone} workflow={{...ENVELOPE,...target}} operations={state.status==="Verified"?["settle_milestone"]:[]} wallet={session.wallet} onExpired={onExpired}
    onFinalized={()=>{setKeepSettlementReview(true);void inspect();}}/> }
  {role==="student"&&<details open={state?.status==="Submitted"||undefined}><summary>Independent verification</summary><form onSubmit={e=>void inspect(e,true)}><h4>Send your submission for independent checks</h4>
   {!prepared&&<details><summary>Private evidence handoff</summary><label>Verification evidence request JSON (private)<textarea required maxLength={20000} value={evidence} spellCheck={false} onChange={e=>{generation.current++;pending.current?.abort();setBusy(false);setError("");setHandoff(null);setJob(null);setEvidence(e.target.value);}}/></label></details>}
   <p>Verification opens after your work submission is finalized.</p><button disabled={busy||state?.status!=="Submitted"||state.commitment!=="finalized"||state.student!==session.wallet}>Check submission</button>
   {handoff&&<p role="status">The evidence matches the recorded submission and is ready for independent checks.</p>}
  </form></details>}
  {role==="student"&&handoff&&<form onSubmit={e=>void dispatch(e)}><p>Dispatch uses separately admitted contributor credentials held only by the backend. Wallet login cannot supply GitHub authority. No attestation or transaction is authorized.</p><button disabled={busy||handoff.dispatch!=="contributor_admission_required"}>Request independent verification</button></form>}
  {job&&<div role="status"><p>{job.verificationOutcome==="passed"?"Verification passed. Payment approval is pending.":job.verificationOutcome==="rejected"?"The work did not pass the required checks.":"Checking your work."}</p><button disabled={busy} onClick={()=>void refreshJob()}>Check verification status</button><details><summary>Advanced verification details</summary><p>Job {job.jobId} · {job.state.replaceAll("_"," ")}</p></details></div>}
 </section>;
}
