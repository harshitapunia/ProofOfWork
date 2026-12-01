import { finalizedRehearsal } from "./finalized-rehearsal";

export function Landing() {
  return <>
    <section className="career-hero">
      <div className="container career-hero-grid">
        <div>
          <p className="eyebrow">Internships built around real work</p>
          <h1>Find opportunities.<br />Prove your skills.<br /><span>Get rewarded.</span></h1>
          <p className="hero-intro">Find an internship, complete a clear project, and build a record of what you delivered. Organisations can review work and release rewards after verification.</p>
          <div className="actions"><a className="button" href="#student">I'm a Student</a><a className="button secondary" href="#organization">I'm an Organisation</a></div>
        </div>
        <div className="journey-card">
          <span className="journey-icon" aria-hidden="true">✓</span>
          <h2>From application to verified work</h2>
          <ol><li><strong>Find a project</strong><span>See the task, deadline and reward before applying.</span></li>
            <li><strong>Submit your work</strong><span>Share a GitHub pull request for the agreed checks.</span></li>
            <li><strong>Earn your reward</strong><span>Track verification and payment approval in one place.</span></li></ol>
          <a href="#rehearsal" className="text-link">View a finalized Devnet example →</a>
        </div>
      </div>
    </section>
    <section className="container platform-guide" aria-label="How ProofOfWork works">
      <h2>How ProofOfWork works</h2>
      <div className="guide-grid">
        <article><h3>Choose a role</h3><p>Students apply for projects. Organisations post opportunities, select applicants and track progress.</p></article>
        <article><h3>Sign in with Phantom</h3><p>Approve a login message to prove you control your wallet. Actions that use Solana require their own review.</p></article>
        <article><h3>Track verified outcomes</h3><p>Independent checks evaluate the agreed work. Rewards use non-monetary DEMO tokens on Solana Devnet.</p></article>
      </div>
    </section>
  </>;
}

export function Rehearsal() {
  const r=finalizedRehearsal;
  return <section className="page-content receipt-page">
    <p className="eyebrow">Historical Devnet result</p>
    <h1>Reward received — 1 DEMO</h1>
    <p>This completed ProofOfWork rehearsal used a genuine GitHub contribution. All {r.dockerCases} approved checks passed, and the reward was released on Solana Devnet.</p>
    <p><a href={r.prUrl} target="_blank" rel="noreferrer">View GitHub evidence for PR #{r.prNumber}</a></p>
    <ol className="receipt-timeline">{r.receipts.map(receipt=><li key={receipt.signature}>
      <strong>{receipt.label}</strong><span>Finalized at slot {receipt.slot}</span>
      <a href={"https://explorer.solana.com/tx/"+receipt.signature+"?cluster=devnet"} target="_blank" rel="noreferrer">Transaction details</a>
    </li>)}</ol>
    <details><summary>Advanced details</summary><p>Completion record <code>{r.completion}</code></p><p>Commit <code>{r.prHead}</code></p></details>
  </section>;
}
