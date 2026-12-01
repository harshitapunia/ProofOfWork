import { Marketplace } from "./Marketplace";

import { PairedWalletReview } from "./PairedWalletReview";

import { AttestationReview } from "./AttestationReview";

import { PhantomCompatibility } from "./PhantomCompatibility";

import { Landing, Rehearsal } from "./Experience";

import { AUTH_ROUTES, jobRoutes, HEALTH_PATH } from "./routes";

import { useEffect, useRef, useState, type FormEvent } from "react";

import { ApiError, ENVELOPE, authenticate, getWallet, message, request, uuid, type Health, type Execution, type Job, type Milestone, type Observation, type Session } from "./api";

import { demoInternships } from "./demo";



type Mode = "demo" | "api";

interface RecordView { job: Observation<Job>; milestone: Observation<Milestone> | null; execution: Observation<Execution> | null; limitations: string[] }

const short = (s: string) => s.length > 18 ? s.slice(0, 7) + "…" + s.slice(-5) : s;

const words = (s: string) => s.replaceAll("_", " ");

function Status({ children }: { children: string }) { return <span className={"status " + (children === "Verified" ? "positive" : children === "Submitted" ? "pending" : "")}>{words(children)}</span>; }

function Mark() { return <span className="mark" aria-hidden="true">p<span /></span>; }



export function App() {

  const [route, setRoute] = useState(location.hash.slice(1).split("?")[0] || "home");

  const [mode, setMode] = useState<Mode>(location.hash.startsWith("#internship/") || location.hash === "#examples" ? "demo" : "api");

  const [session, setSession] = useState<Session | null>(null);

  const [walletOpen, setWalletOpen] = useState(false);

  const [authBusy, setAuthBusy] = useState(false);

  const [authError, setAuthError] = useState("");

  const [notice, setNotice] = useState("");

  const [record, setRecord] = useState<RecordView | null>(null);

  const [jobId, setJobId] = useState("");

  const [loading, setLoading] = useState(false);

  const [loadError, setLoadError] = useState("");

  const [health, setHealth] = useState<Health | null>(null);

  const [healthError, setHealthError] = useState(false);

  const generation = useRef(0), readGeneration = useRef(0);

  const authInFlight = useRef(false);

  const cookieTail = useRef<Promise<void>>(Promise.resolve());

  const needsRevocation = useRef(false);

  function cookieOperation<T>(operation: () => Promise<T>): Promise<T> {

    const pending = cookieTail.current.then(operation, operation);

    cookieTail.current = pending.then(() => {}, () => {});

    return pending;

  }

  async function revokeSession(): Promise<void> {

    try { await request(AUTH_ROUTES.logout, "wallet_logout", ENVELOPE); }

    catch (error) { if (!(error instanceof ApiError && error.status === 401 && error.code === "authentication_required")) throw error; }

    needsRevocation.current = false;

  }

  const [skipFocused, setSkipFocused] = useState(false);

  const main = useRef<HTMLElement>(null);

  const isHome = route === "home";

  const isVerifier = route === "verifier", isDiagnostic = route === "phantom-check";

  const workspace = route === "organization" ? "Organisation" : "Student";

  const role = route === "organization" ? "organization" : "student";

  const detail = route.startsWith("internship/") ? demoInternships.find(i => i.id === route.split("/")[1]) : undefined;



  function invalidate(text: string) {

    generation.current++; readGeneration.current++;

    setSession(null); setRecord(null); setLoading(false); setNotice(text);

  }

  useEffect(() => {

    const change = () => { const next=location.hash.slice(1).split("?")[0]||"home"; setRoute(next); setMode(next==="examples"||next.startsWith("internship/")?"demo":"api"); setLoadError(""); };

    window.addEventListener("hashchange", change);

    return () => window.removeEventListener("hashchange", change);

  }, []);

  useEffect(() => { setSkipFocused(false); main.current?.focus({ preventScroll: true }); window.scrollTo(0, 0); }, [route]);

  useEffect(() => {

    const p = window.phantom?.solana;

    if (!p?.on || !p.removeListener) return;

    const changed = () => {

      invalidate("Wallet changed or disconnected. Private records were cleared; sign in again.");

      // Queue behind an in-flight verify; a late logout must never clear a newer login cookie.

      needsRevocation.current = true;

      void cookieOperation(revokeSession).catch(() => setNotice("Private records cleared. Server revocation is unconfirmed; sign-in must confirm revocation before continuing."));

    };

    p.on("accountChanged", changed); p.on("disconnect", changed);

    return () => { p.removeListener("accountChanged", changed); p.removeListener("disconnect", changed); };

  }, [session?.wallet]);

  useEffect(() => {

    if (!session) return;

    const expires = () => { if (Date.now() >= Date.parse(session.expiresAt)) invalidate("Your session expired. Sign in again to read private records."); };

    const timer = setTimeout(expires, Math.max(0, Date.parse(session.expiresAt) - Date.now()));

    window.addEventListener("focus", expires); document.addEventListener("visibilitychange", expires);

    return () => { clearTimeout(timer); window.removeEventListener("focus", expires); document.removeEventListener("visibilitychange", expires); };

  }, [session]);

  useEffect(() => {

    if (mode !== "api") return;

    let active = true; setHealth(null); setHealthError(false);

    void request<Health>(HEALTH_PATH, "health").then(result => { if (active) setHealth(result.data); }, () => { if (active) setHealthError(true); });

    return () => { active = false; };

  }, [mode]);

  useEffect(() => {

    const token=generation.current;

    const controller=new AbortController();

    if(!window.phantom?.solana?.publicKey)return;

    void request<Session>(AUTH_ROUTES.session,"wallet_session",undefined,controller.signal).then(({data})=>{

      if(!controller.signal.aborted&&token===generation.current&&window.phantom?.solana?.publicKey?.toBase58()===data.wallet

        &&Date.parse(data.expiresAt)>Date.now())setSession(data);

    },()=>{});

    return ()=>controller.abort();

  },[]);

  async function login() {

    if (authInFlight.current) return;

    authInFlight.current = true; setAuthBusy(true); setAuthError(""); setNotice("");

    const token = ++generation.current;

    try {

      const result = await cookieOperation(async () => {

        if (needsRevocation.current) await revokeSession();

        try {

          const result = await authenticate(getWallet(), () => generation.current === token, () => { needsRevocation.current = true; });

          needsRevocation.current = false;

          return result;

        } catch (error) {

          if (needsRevocation.current) {

            try { await revokeSession(); }

            catch { setNotice("Private records cleared. Server revocation is unconfirmed; a new sign-in must confirm revocation first."); }

          }

          throw error;

        }

      });

      if (generation.current === token) { setSession(result); setMode("api"); setRecord(null); setWalletOpen(false); }

    } catch (error) { if (generation.current === token) setAuthError(message(error)); }

    finally { authInFlight.current = false; setAuthBusy(false); }

  }

  async function logout() {

    if (authInFlight.current) return;

    authInFlight.current = true; setAuthBusy(true); setAuthError("");

    invalidate("Signing out. Private records were cleared."); needsRevocation.current = true;

    try {

      await cookieOperation(revokeSession);

      try { await getWallet().disconnect(); } catch { /* Server revocation already succeeded. */ }

      await cookieTail.current;

      setNotice("Signed out. Private records were cleared.");

    } catch (error) { setNotice("Private records cleared. Server sign-out could not be confirmed; sign-in must confirm revocation first."); setAuthError(message(error)); }

    finally { authInFlight.current = false; setAuthBusy(false); }

  }

  function navigateWorkspace(next: string) {

    readGeneration.current++; setLoading(false); setRecord(null); setLoadError("");

    location.hash=next;

  }

  async function readJob(e: FormEvent) {

    e.preventDefault(); setLoadError(""); setRecord(null);

    if (!uuid(jobId.trim())) { setLoadError("Enter the complete job UUID supplied by your coordinator."); return; }

    if (!session || Date.parse(session.expiresAt) <= Date.now()) { invalidate("Sign in to read an authorized record."); return; }

    const token = ++readGeneration.current, auth = generation.current, id = jobId.trim();

    setLoading(true);

    try {

      const paths = jobRoutes(id);

      const job = await request<Job>(paths.job, "verification_job");

      if (job.data.jobId !== id) throw new ApiError("invalid_api_response");

      const results = await Promise.allSettled([

        request<Milestone>(paths.milestone, "milestone_state"),

        request<Execution>(paths.execution, "execution_status"),

      ]);

      for (const result of results) if (result.status === "rejected" && result.reason instanceof ApiError && result.reason.status === 401) throw result.reason;

      if (token !== readGeneration.current || auth !== generation.current) return;

      const m = results[0], x = results[1];

      if ((m.status === "fulfilled" && m.value.data.address !== job.data.milestone) || (x.status === "fulfilled" && x.value.data.jobId !== id)) throw new ApiError("invalid_api_response");

      setRecord({ job, milestone: m.status === "fulfilled" ? m.value : null, execution: x.status === "fulfilled" ? x.value : null,

        limitations: results.flatMap(result => result.status === "rejected" ? [message(result.reason)] : []) });

    } catch (error) {

      if (token !== readGeneration.current || auth !== generation.current) return;

      if (error instanceof ApiError && error.status === 401) invalidate("Your session expired. Sign in again to read this record.");

      setLoadError(message(error));

    } finally { if (token === readGeneration.current) setLoading(false); }

  }

  const expired = () => invalidate("Your session expired. Sign in again to continue.");

  const walletButton = <button type="button" className="quiet" aria-expanded={walletOpen}

    aria-label={session ? "Wallet session for " + session.wallet : undefined}

    onClick={()=>setWalletOpen(!walletOpen)}>{session ? short(session.wallet) : "Sign in"}</button>;

  const walletPanel = <section className="wallet-panel" aria-label="Wallet authentication">

    <div><h2>{session ? "Your session" : "Continue as " + workspace}</h2>

      <p>{session ? "You can sign out or change roles from the navigation." : "Connect Phantom and approve a login message. Reviewing and approving a transaction happens separately."}</p></div>

    {session ? <><details><summary>Wallet details</summary><p className="address">{session.wallet}</p></details><button onClick={()=>void logout()} disabled={authBusy}>Sign out</button></>

      : <button onClick={()=>void login()} disabled={authBusy} aria-busy={authBusy}>{authBusy ? "Waiting for Phantom…" : "Connect Phantom & sign in"}</button>}

    {authError && <p role="alert" className="error">{authError}</p>}

  </section>;

  return <div className="career-app">

    <a className="skip" href="#main-content" onClick={e=>{e.preventDefault();setSkipFocused(true);main.current?.focus();}}>Skip to content</a>

    <header className="career-nav"><div className="container career-nav-inner">

      <a className="brand" href="#home"><Mark />ProofOfWork</a>

      <nav aria-label="Main navigation">

        <a href="#student" aria-current={route==="student"?"page":undefined}>For students</a>

        <a href="#organization" aria-current={route==="organization"?"page":undefined}>For organisations</a>

        <a href="#rehearsal" aria-current={route==="rehearsal"?"page":undefined}>Verification example</a>

      </nav>{walletButton}

    </div></header>

    {walletOpen && <div className="container career-panel">{walletPanel}</div>}

    {notice && <div className="container"><p role="status" className="notice">{notice}</p></div>}

    <main id="main-content" ref={main} tabIndex={-1} className={skipFocused?"skip-target":undefined} onBlur={()=>setSkipFocused(false)}>

      {isHome ? <Landing/> : route==="rehearsal" ? <Rehearsal/> :

        mode==="demo" ? <section className="page-content"><p className="eyebrow">Fictional examples</p><h1>{detail?.title??"Explore a sample internship"}</h1>

          <p>These examples show the workflow. They contain fictional opportunities, simulated progress and no live rewards.</p>

          {detail ? <><p>{detail.description}</p><ol className="receipt-timeline">{detail.milestones.map(m=><li key={m.title}><strong>{m.title}</strong><span>{m.evidence}</span><Status>{m.status}</Status></li>)}</ol></>

            :<div className="opportunity-grid">{demoInternships.map(i=><article className="opportunity-card" key={i.id}><h2>{i.title}</h2><p>{i.organization} · {i.area}</p><a href={"#internship/"+i.id}>View example</a></article>)}</div>}

          <button onClick={()=>navigateWorkspace("student")}>Open student dashboard</button></section>

        : <div className="page-content">

          <div className="page-heading"><div><p className="eyebrow">{isVerifier||isDiagnostic||route==="record"?"Operations":"Internship workspace"}</p>

            <h1>{isDiagnostic?"Phantom compatibility":isVerifier?"Verifier workspace":route==="record"?"Verification record":workspace+" dashboard"}</h1>

            <p>{isVerifier?"Review verification and collect the required approvals.":isDiagnostic?"Check a wallet’s signing compatibility.":role==="student"?"Find opportunities, track your applications and follow your rewards.":"Post opportunities, select applicants and follow work through to payment."}</p></div>

            <span className="network">Solana Devnet</span></div>

          {!session ? !walletOpen && <section className="sign-in-card"><h2>Continue as {isVerifier||isDiagnostic?"operator":workspace}</h2><p>Sign in with Phantom to access your workspace.</p>

            <button type="button" onClick={()=>setWalletOpen(true)}>Continue as {isVerifier||isDiagnostic?"Operator":workspace}</button></section>

            : isDiagnostic ? <PhantomCompatibility key={session.wallet} session={session} onExpired={expired}/>

            : isVerifier ? <>

              <PairedWalletReview key={"pair:"+session.wallet} initialId={new URLSearchParams(location.hash.split("?")[1]).get("review")??""} wallet={session.wallet} onExpired={expired}/>

              <AttestationReview key={"attestation:"+session.wallet} wallet={session.wallet} onExpired={expired}/>

              <p><a href="#record">Open a verification record</a></p>

            </> : route!=="record" && <Marketplace key={session.wallet+":"+role} session={session} role={role} onExpired={expired}/>}

          {session && (isVerifier||route==="record") && <details className="api-reader" open={route==="record"||undefined}><summary>Verification record lookup</summary>

              <form onSubmit={e=>void readJob(e)}><label htmlFor="job-id">Verification job ID</label><div className="input-row"><input id="job-id" value={jobId} onChange={e=>setJobId(e.target.value)} autoComplete="off" required maxLength={36}/><button disabled={loading}>Load record</button></div></form>

              {loadError && <p role="alert" className="error">{loadError}</p>}

              {record&&<section aria-label="Verification job"><h2>Verification result</h2><Status>{record.job.data.verificationOutcome}</Status><p>Job status: {words(record.job.data.state)}.</p>

                {record.milestone&&<p>Recorded milestone: {record.milestone.data.status}.</p>}

                {record.execution&&record.execution.data.reconciliationRequired!==record.job.data.reconciliationRequired&&<p role="status">Reconciliation observations disagree. Reload the record to review the result.</p>}

                <details><summary>Advanced details</summary><p>Source: {words(record.job.provenance)}. Job <code>{record.job.data.jobId}</code>.</p>

                  {record.limitations.map(limit=><p key={limit}>{limit}</p>)}</details>

              </section>}

              <p>{healthError?"Service unavailable.":health?"Service available.":"Checking service…"}</p>

          </details>}

        </div>}

    </main>

    <footer className="container career-footer"><a className="brand" href="#home"><Mark/>ProofOfWork</a><span>DEMO tokens have no monetary value.</span>

      <nav aria-label="Footer navigation"><a href="#examples">Sample internships</a><a href="#verifier">Verifier sign-in</a></nav></footer>

  </div>;

}
