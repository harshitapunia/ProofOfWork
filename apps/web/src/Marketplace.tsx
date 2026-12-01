import { useEffect, useState, type FormEvent } from "react";
import { ApiError, ENVELOPE, message, request, type Session } from "./api";
import { ExecutionReview } from "./ExecutionReview";
import { Workflow, type Terms } from "./Workflow";
import { demo } from "./reward-format";
import { WorkflowStatus, type State } from "./WorkflowStatus";

interface Listing {
  address: string; sponsor: string; organization: string; skills: string; requirements: string;
  terms: Omit<Terms, "student" | "sponsor">;
  applications: { student: string; status: "Applied" | "Accepted" | "Closed" }[];
  acceptedStudent: string | null;
}
interface Market { kind: "marketplace"; listings: Listing[] }
type Category = "Discover internships" | "My applications" | "Active work" | "Completed milestones" | "My rewards";
const categories: Category[] = ["Discover internships","My applications","Active work","Completed milestones","My rewards"];
const chainLabels:Record<string,string>={Created:"Awaiting funding",Funded:"Funded",Assigned:"Work in progress",Submitted:"Under verification",Verified:"Ready for payment",Settled:"Milestone paid",Refunded:"Refunded"};
const date = (value: string) => new Intl.DateTimeFormat(undefined,{ dateStyle:"medium", timeStyle:"short" }).format(Number(value)*1000);
const tags=(skills:string)=>skills.split(/[,;\n]/).map(s=>s.trim()).filter(Boolean);
const abbreviate=(key:string)=>key.slice(0,6)+"…"+key.slice(-5);
const blocks=["Internship details","Task and reward","Review listing"];

function Posting({ busy, onPublish, close }: {busy:boolean; onPublish:(data:object,done:()=>void)=>void; close:()=>void}) {
  const [step,setStep]=useState(0),[error,setError]=useState(""),[preview,setPreview]=useState<{title:string;org:string;reward:string;deadline:string;submission:string}|null>(null);
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=event.currentTarget;
    const formData=new FormData(form);
    const field=(key:string)=>String(formData.get(key)??"").trim();
    if(step===0){setStep(1);return;}
    const reward=field("reward");
    if(!/^\d{1,14}(?:\.\d{1,6})?$/.test(reward)){setError("Enter a positive DEMO reward with up to six decimal places.");return;}
    const [whole,fraction=""]=reward.split(".");
    const raw=BigInt(whole!)*1000000n+BigInt(fraction.padEnd(6,"0"));
    const assign=Date.parse(field("assignBy")),submit=Date.parse(field("submitBy"));
    if(raw<=0n||raw>18446744073709551615n){setError("The reward is outside the supported range.");return;}
    if(!(Date.now()<assign&&assign<submit)){setError("Choose a future application deadline and a later work submission deadline.");return;}
    if(step===1&&!["verifier","internshipId","milestoneId"].every(key=>field(key))){setError("Complete the verifier wallet and both references in Advanced setup.");return;}
    if(step===1){setPreview({title:field("title"),org:field("organization"),reward:demo(String(raw)),deadline:date(String(assign/1000)),submission:date(String(submit/1000))});setStep(2);setError("");return;}
    onPublish({organization:field("organization"),skills:field("skills"),requirements:field("requirements"),terms:{
      title:field("title"),note:field("note"),verifier:field("verifier"),internshipId:field("internshipId"),
      milestoneId:field("milestoneId"),rewardAmountRaw:String(raw),assignBy:String(assign/1000),
      submitBy:String(submit/1000),owner:field("owner"),repository:field("repository"),manifest:String(formData.get("manifest")??"")
    }},close);
  }
  const input=(name:string,label:string,maxLength:number, options:{type?:string;pattern?:string;required?:boolean}={})=><label>{label}<input name={name} maxLength={maxLength} autoComplete="off" required {...options}/></label>;
  return <form className="posting-form" onSubmit={submit} onChange={()=>setError("")}>
    <div className="section-title"><h3>Post an internship</h3><button className="quiet" type="button" onClick={close}>Close</button></div>
    <ol className="posting-steps">{blocks.map((label,i)=><li key={label} aria-current={i===step?"step":undefined}>{label}</li>)}</ol>
    <fieldset hidden={step!==0}><legend>Internship details</legend><div className="workflow-grid">
      {input("title","Internship title",120)}{input("organization","Organisation name",120)}
      {input("skills","Required skills (comma-separated)",300)}{input("assignBy","Application and assignment deadline",30,{type:"datetime-local",required:step===0})}
    </div><label>Description<textarea name="note" required={step===0} maxLength={1000}/></label></fieldset>
    <fieldset hidden={step!==1}><legend>Task and reward</legend>
      <label>Task description<textarea name="requirements" required={step===1} maxLength={800}/></label>
      <div className="workflow-grid">{input("reward","Reward in DEMO",21,{required:step===1})}{input("submitBy","Work submission deadline",30,{type:"datetime-local",required:step===1})}</div>
      <p>The verifier runs the approved sum-v1 or sum-v2 checks. Enter the repository and the exact verification requirements agreed with your verifier.</p>
      <div className="workflow-grid">{input("owner","GitHub repository owner",39,{required:step===1})}{input("repository","GitHub repository name",100,{required:step===1})}</div>
      <label>Approved verification requirements<textarea name="manifest" required={step===1} spellCheck={false} maxLength={4096}/></label>
      <details><summary>Advanced setup</summary><div className="workflow-grid">
        {input("verifier","Independent verifier wallet",44,{required:false})}
        {input("internshipId","Internship reference",20,{required:false})}
        {input("milestoneId","Milestone reference",20,{required:false})}
      </div><p>Use the verifier wallet and unused references agreed for this opportunity.</p></details>
    </fieldset>
    {step===2&&preview&&<div className="notice"><h4>{preview.title}</h4><p>{preview.org} · {preview.reward}</p><p>Applications close {preview.deadline}. Work is due {preview.submission}.</p><p>Publishing makes this opportunity visible. You can create and fund its milestone from Manage.</p></div>}
    {error&&<p role="alert" className="error">{error}</p>}
    <div className="actions">{step>0&&<button className="quiet" type="button" onClick={()=>{setStep(step-1);setError("");}}>Back</button>}
      <button disabled={busy}>{step===2?"Publish listing":"Continue"}</button></div>
  </form>;
}

export function Marketplace({ session, role, onExpired }: {session:Session;role:"organization"|"student";onExpired:()=>void}) {
  const [listings,setListings]=useState<Listing[]>([]),[selected,setSelected]=useState("");
  const [category,setCategory]=useState<Category>(categories[0]!);
  const [query,setQuery]=useState(""),[skill,setSkill]=useState(""),[busy,setBusy]=useState(false),[loaded,setLoaded]=useState(false);
  const [error,setError]=useState(""),[post,setPost]=useState(false),[finalizations,setFinalizations]=useState(0);
  const [observations,setObservations]=useState<Record<string,State>>({});
  const [submissionOpen,setSubmissionOpen]=useState(false);
  const isOrg=role==="organization";
  const mine=(listing:Listing)=>listing.applications.find(application=>application.student===session.wallet);
  const report=(err:unknown)=>{
    if(err instanceof ApiError&&err.status===401)onExpired();
    else setError(err instanceof ApiError&&err.code==="marketplace_conflict"?"This opportunity changed or its deadline passed. Refresh the list and review its current status.":message(err));
  };
  useEffect(()=>{
    const controller=new AbortController();
    void request<Market>("/api/v1/marketplace/list","marketplace",ENVELOPE,AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]))
      .then(({data})=>{if(!controller.signal.aborted){setListings(data.listings);setLoaded(true);}},err=>{if(!controller.signal.aborted)report(err);});
    return ()=>controller.abort();
  },[session.wallet]);
  async function update(action:string, input:object={}, done?:()=>void){
    setBusy(true);setError("");
    try{const {data}=await request<Market>("/api/v1/marketplace/"+action,"marketplace",{...ENVELOPE,...input});setListings(data.listings);setLoaded(true);done?.();}
    catch(err){report(err);}finally{setBusy(false);}
  }
  const owned=listings.filter(row=>isOrg?row.sponsor===session.wallet:row.sponsor!==session.wallet);
  const verified=(row:Listing)=>{const s=observations[row.address];return s?.commitment==="finalized"?s.status:null;};
  const assigned=(row:Listing)=>Boolean(row.acceptedStudent&&observations[row.address]?.student===row.acceptedStudent&&verified(row)&&["Assigned","Submitted","Verified","Settled"].includes(verified(row)!));
  const paid=(row:Listing)=>verified(row)==="Settled";
  const status=(row:Listing)=>{
    const known=verified(row);
    if(known&&(!row.acceptedStudent||assigned(row)||!["Assigned","Submitted","Verified","Settled"].includes(known)))return chainLabels[known]??"Status available";
    if(row.acceptedStudent)return "Student selected";
    if(Number(row.terms.assignBy)*1000<=Date.now())return "Applications closed";
    return isOrg&&row.applications.length?"Applications received":"Open";
  };
  const visible=owned.filter(row=>{
    if(!isOrg&&category==="My applications"&&!mine(row))return false;
    if(!isOrg&&category==="Active work"&&(!assigned(row)||paid(row)))return false;
    if(!isOrg&&(category==="Completed milestones"||category==="My rewards")&&(!assigned(row)||!paid(row)))return false;
    return (row.terms.title+" "+row.organization).toLowerCase().includes(query.trim().toLowerCase())&&(!skill||tags(row.skills).some(t=>t.toLowerCase()===skill));
  });
  const options=[...new Map(owned.flatMap(row=>tags(row.skills)).map(t=>[t.toLowerCase(),t])).entries()].sort((a,b)=>a[1].localeCompare(b[1]));
  const listing=owned.find(row=>row.address===selected);
  const terms=listing&&{...listing.terms,sponsor:listing.sponsor,student:listing.acceptedStudent??""};
  const target=terms&&{sponsor:terms.sponsor,internshipId:terms.internshipId,milestoneId:terms.milestoneId};
  const observe=(snapshot:State)=>{if(listing)setObservations(previous=>({...previous,[listing.address]:snapshot}));};
  const begin=(row:Listing)=>{setSelected(row.address);setSubmissionOpen(false);};
  const canApply=(row:Listing)=>!isOrg&&!mine(row)&&!row.acceptedStudent&&Number(row.terms.assignBy)*1000>Date.now();
  const apply=(row:Listing)=>void update("apply",{listing:row.address},()=>begin(row));
  return <section className="market-page" aria-label="Internship marketplace">
    {error&&<p role="alert" className="error">{error}</p>}
    {isOrg&&<><div className="dashboard-metrics">
      <article><span>Published opportunities</span><strong>{owned.length}</strong></article>
      <article><span>Open applications</span><strong>{owned.reduce((n,row)=>n+row.applications.filter(app=>app.status==="Applied").length,0)}</strong></article>
      <article><span>Observed active milestones</span><strong>{owned.filter(row=>assigned(row)&&!paid(row)).length}</strong></article>
      <article><span>Observed paid milestones</span><strong>{owned.filter(paid).length}</strong></article>
    </div><div className="actions"><button type="button" onClick={()=>setPost(true)} disabled={!loaded||post}>+ Post Internship</button></div>
      {post&&<Posting busy={busy} close={()=>setPost(false)} onPublish={(data,done)=>void update("publish",data,done)}/>}</>}
    {!isOrg&&<nav className="dashboard-tabs" aria-label="Student dashboard sections">{categories.map(tab=><button type="button" key={tab} className="quiet" aria-pressed={category===tab}
      onClick={()=>{setCategory(tab);setSelected("");setQuery("");setSkill("");}}>{tab}</button>)}</nav>}
    <div className="section-title"><h2>{isOrg?"Manage opportunities":category}</h2><button type="button" className="quiet" disabled={busy} onClick={()=>void update("list")}>Refresh listings</button></div>
    {(!isOrg&&["Active work","Completed milestones","My rewards"].includes(category))&&<p>Statuses update when you check a selected internship. Open it from My applications to view the latest result.</p>}
    <div className="search-fields"><label>Search internships<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Title or organisation"/></label>
      <label>Skill<select aria-label="Skill" value={skill} onChange={e=>setSkill(e.target.value)}><option value="">All skills</option>{options.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label></div>
    {!loaded&&!error&&<p role="status">Loading opportunities…</p>}
    {loaded&&!visible.length&&<p className="empty-card">{owned.length?"No opportunities match this view.":"No opportunities yet."}</p>}
    <div className="opportunity-grid">{visible.map(row=><article className="opportunity-card" key={row.address}>
      <div className="card-strap"><span className="org-mark" aria-hidden="true">{row.organization.trim().slice(0,2).toUpperCase()}</span><span className="status">{isOrg||!mine(row)?status(row):assigned(row)?status(row):"Application "+mine(row)!.status.toLowerCase()}</span></div>
      <h3>{row.terms.title}</h3><p>{row.organization}</p>
      <ul className="skill-tags" aria-label="Required skills">{tags(row.skills).map((tag,i)=><li key={tag+i}>{tag}</li>)}</ul>
      <p><strong>{demo(row.terms.rewardAmountRaw)}</strong> · Apply by {date(row.terms.assignBy)}</p>
      {isOrg&&<p>{row.applications.length} {row.applications.length===1?"applicant":"applicants"}{row.acceptedStudent?" · Selected "+abbreviate(row.acceptedStudent):""}</p>}
      <div className="actions"><button type="button" className="quiet" aria-expanded={selected===row.address} onClick={()=>begin(row)}>{isOrg?"Manage":"View details"}</button>
        {canApply(row)&&<button type="button" disabled={busy} onClick={()=>apply(row)}>Apply now</button>}</div>
    </article>)}</div>
    {listing&&terms&&target&&<article className="opportunity-detail" key={listing.address} aria-label="Internship details">
      <div className="section-title"><div><p className="eyebrow">{listing.organization}</p><h2>{terms.title}</h2></div><button type="button" className="quiet" onClick={()=>setSelected("")}>Close details</button></div>
      <p>{terms.note}</p><p className="status">{status(listing)}</p>
      <dl className="facts"><div><dt>Required skills</dt><dd>{listing.skills}</dd></div><div><dt>Reward</dt><dd>{demo(terms.rewardAmountRaw)}</dd></div>
        <div><dt>Application and assignment deadline</dt><dd>{date(terms.assignBy)}</dd></div><div><dt>Work submission deadline</dt><dd>{date(terms.submitBy)}</dd></div>
        <div><dt>Task requirements</dt><dd>{listing.requirements}</dd></div><div><dt>Verification</dt><dd>Approved checks for {terms.owner}/{terms.repository}</dd></div></dl>
      {!isOrg&&mine(listing)&&<p>Application {mine(listing)!.status.toLowerCase()}. {mine(listing)!.status==="Accepted"&&!assigned(listing)&&"The organisation has selected you. Check the milestone for finalized assignment."}</p>}
      {isOrg?<><h3>Applicants</h3>{listing.applications.length===0&&<p>No applications yet.</p>}
        <ul className="applicant-list">{listing.applications.map(app=><li key={app.student}><span title={app.student}>{abbreviate(app.student)} · {app.status}</span>
          {app.status==="Applied"&&<button type="button" disabled={busy} onClick={()=>void update("accept",{listing:listing.address,student:app.student})}>Accept applicant</button>}</li>)}</ul>
        <ExecutionReview key={listing.address+terms.student} workflow={{...ENVELOPE,action:"organization",terms}} operations={["create_internship","create_milestone","fund_milestone",...(terms.student?["assign_student"]:[])]} wallet={session.wallet} onExpired={onExpired} onFinalized={()=>setFinalizations(n=>n+1)}/>
        <WorkflowStatus refreshAfterFinalization={finalizations} initialTarget={target} session={session} role={role} prepared={null} workflow={null} onExpired={onExpired} onObservation={observe}/>
      </>:listing.acceptedStudent===session.wallet?<>
        {!submissionOpen&&<WorkflowStatus initialTarget={target} session={session} role={role} prepared={null} workflow={null} onExpired={onExpired} onObservation={observe}/>}
        {assigned(listing)&&<button type="button" className="quiet" onClick={()=>setSubmissionOpen(open=>!open)}>{submissionOpen?"Close assigned task":"View assigned task"}</button>}
        {submissionOpen&&<Workflow key={listing.address} listingTerms={terms} session={session} role={role} onExpired={onExpired}/>}
      </>:canApply(listing)&&<button type="button" disabled={busy} onClick={()=>apply(listing)}>Apply for internship</button>}
      {isOrg&&listing.acceptedStudent&&<details><summary>Advanced details</summary><p>Selected wallet <code>{listing.acceptedStudent}</code></p></details>}
    </article>}
    {!listing&&<details className="workspace-tools"><summary>Open an existing internship by reference</summary><Workflow session={session} role={role} onExpired={onExpired}/></details>}
  </section>;
}
