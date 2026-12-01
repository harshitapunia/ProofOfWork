# ProofOfWork browser demonstration

Use one operator with separate Devnet wallet identities. Use one browser profile per wallet, or sign out before switching. Sign-in proves wallet ownership without approving a transaction.

## Start on this workstation

In Ubuntu WSL, run the following from the ProofOfWork worktree with Node 24 on your PATH. Start each launcher in a separate terminal when its port is free.

```sh
npm --prefix services/verifier run build:application
bash "$HOME/.config/proofwork-devnet/demo-readiness/launch-interactive-demo-8448.sh"
```

```sh
bash "$HOME/.config/proofwork-devnet/demo-readiness/launch-demo-finalized-8447-release.sh"
```

Open [the interactive application](https://localhost:8448/) and [the preserved backup](https://localhost:8447/). The interactive launcher uses the existing SQLite database, trusted TLS, and finalized Devnet reads. The backup uses its own database and a preserved copy of the original public assets. The launcher files are workstation-local. For a new setup use the [local HTTPS guide](LOCAL_APPLICATION.md).

## Three-minute judges demo

1. Open **I'm an Organisation** and sign in through Phantom. Select **+ Post Internship**, enter the listing, task, deadlines and DEMO reward, and use the approved repository, verifier requirements and unused references. **Publish listing** saves a SQLite listing. The release launcher keeps on-chain creation and funding behind separate approval.
2. Switch to a separate authenticated student session. Search for the listing, filter by skill and select **Apply now**. Return to the organisation session, choose **Refresh listings**, open **Manage** and **Accept applicant**. A student selection is recorded locally. **Check milestone status** distinguishes selection from finalized assignment.
3. Show actual completed work on [Verification example](https://localhost:8448/#rehearsal). Use the finalized Internship #2 to explain **View assigned task** and **Submit work**. The form accepts repository and pull request URLs and a commit SHA. **Evidence details** accepts the admitted numeric contributor ID. The verifier compares the exact evidence commitment and GitHub identities and runs the approved checks.
4. In the historical example, open PR #55, show the 18/18 Docker result, then use **Transaction details** to show the finalized attestation and settlement. The student received exactly 1 DEMO. Use [the 8447 backup](https://localhost:8447/) if the interactive app is unavailable.

Use one operator with distinct wallets. For the judges, describe the marketplace interactions as local application activity and the completed internship receipts as genuine historical Devnet activity. The browser fixtures and LiteSVM exercise execution offline.

The interactive launcher keeps signing, broadcasting and authenticated GitHub dispatch disabled. The app uses the [Phantom injected provider's sign-only request](https://docs.phantom.com/solana/sending-a-transaction#sign-a-transaction-without-sending). The response must serialize to the exact compiled message and the server verifies signatures directly over those bytes. Missing transaction objects and changed messages are rejected. The installed Phantom passed the controlled two-slot diagnostic with the fee-payer signature withheld. That result verifies exact-message signing for the tested partial transaction. It does not establish that Phantom will never submit a fully signed transaction. The earlier CLI-signed receipts are genuine Devnet evidence. Browser tests exercise on-chain and verifier states with offline responses.

## Phantom compatibility check

The operator can temporarily enable a sign-only check in the interactive read-only launcher by setting APP_PHANTOM_COMPATIBILITY_WALLET to the consenting Phantom wallet and APP_PHANTOM_COMPATIBILITY_WITHHELD_PAYER to a distinct public fee payer. Keep APP_DEVNET_APPROVAL_FILE and GitHub admission unset for this mode.

Open [the sign-only check](https://localhost:8448/#phantom-check) and sign in with the configured Phantom wallet. Prepare the diagnostic and review the Devnet Memo, explicit zero priority-fee instruction, signer identities, exact compiled message and fee quote. Approve the sign-only request personally. The fee payer deliberately leaves its signature empty, so the transaction cannot execute or incur a fee. The test verifies the unchanged compiled message, the Phantom signature and the empty fee-payer slot. The diagnostic has no send operation. A rejection or unexpected response stops the attempt without a fallback. The browser's **Diagnostic activity** reports dispatch to the extension, response, exact-message validation and verifier submission. A dispatched call alone cannot tell the page whether the extension presented a popup. The browser console and backend record only stage labels, allowlisted provider codes and verification outcomes.

Phantom 26.43.0 expects a serialized transaction in the injected request's message field. The diagnostic wraps the reviewed legacy message in the full unsigned wire with both signature slots empty. The backend verifies the returned signature over the original message and requires the fee-payer slot to remain empty. Phantom 26.43.0 can add compute-budget instructions and recompile an unpriced transaction to v0. The diagnostic includes an explicit zero compute-unit price in the original review, which the installed extension recognizes as already priced. Returned message changes, including version changes, remain blocked.

The live run recorded matching legacy message bytes, a verified Phantom signature, an empty fee-payer slot and no application submission. The controlled sponsor, student, settlement and attestation reviews now include one explicit zero compute-unit-price instruction. The attestation policy still requires the exact two-signer message and rejects other compute-budget instructions. Each live action requires a fresh, wallet-specific scope and separate transaction authorization. Before enabling a fully executable single-wallet action, establish that the selected wallet configuration preserves the separate broadcast approval. The extension contains an optional transaction-sharing path, and the partial-signature result alone does not validate that configuration. Keep the historical demo available for the judges while those approvals are pending.

## Guarded browser execution

For ordinary sponsor and student actions, the live application requires a
separate network fee payer. The instruction still names the original sponsor
or student as its authority and, where the instruction allocates accounts, its
rent payer. Attestation uses its existing verifier and attestation fee payer
through the separately approved verification workflow.

1. With transaction execution disabled, set `APP_DEVNET_BROWSER_FEE_PAYER` to
   the public key of a confirmed browser signer for a **read-only** quote. Keep
   `APP_DEVNET_REVIEW_UPGRADE_AUTHORITY` for this mode. The backend validates
   the payer, reviews the message, quotes the fee and rent, and simulates with
   empty signature slots.
2. For an approved live action, use the existing owner-only
   `APP_DEVNET_APPROVAL_FILE` with the same verified upgrade authority and
   artifact, and remove `APP_DEVNET_REVIEW_UPGRADE_AUTHORITY` from that launch.
   Bind the operation key, scope digest, authority wallet, fee payer
   (`additionalSigner`), fee and rent caps, and expiry to the reviewed action.
   Use two authenticated browser sessions in separate profiles so one wallet
   session does not replace the other.
3. The authority reviews and approves their Phantom signature. The fee payer
   opens **Verifier sign-in** and loads the shared review reference, checks the same
   unsigned transaction, and explicitly approves their own Phantom signature.
   Each prompt receives empty signature slots. The browser does not receive
   the other role's signature or a completed transaction.
4. The fee payer explicitly authorizes submission. The server verifies both
   signatures over the original compiled message, revalidates account state,
   checks the current blockhash, simulates, and reserves one send with RPC
   preflight and `maxRetries: 0`. Use **Check finalized confirmation** to
   correlate the transaction and account changes. Refresh the sponsor or
   student workspace after confirmation.

A timeout after the send reservation does not permit another send. Preserve the
attempt ledger and reconcile the original signature. Before submission, an
expired or lost in-memory review requires a fresh, explicitly approved review
after the old blockhash lease and unsent attempt have been reconciled. Do not
import or export an existing CLI key to make it available in Phantom.

The paired send also requires a separate owner-only approval file specified by
`APP_DEVNET_BROWSER_BROADCAST_APPROVAL_FILE`. Its single action uses the same
operation and wallet roles. Its action digest is the canonical hash of
`{scopeDigest, messageSha256, signature}` from the verified final review, and
its fee and rent must match that review. Leave the file absent during sign-only
testing. When used, the signing approval and the separate broadcast approval
must both be current.

For a short interactive signing test, the operator may configure
`APP_DEVNET_PREPARED_PAIR_FILE` to an owner-only saved unsigned review. Its
`reviewInput` is rebuilt and simulated when the sponsor clicks **Review
operator-prepared transaction** in the Verifier workspace. The signing approval
must match that fresh review. Sign in with both accounts first where separate
existing browser sessions are available. Use the same review ID for both
wallets. If the blockhash expires, the existing signatures cannot apply to a
fresh message.
