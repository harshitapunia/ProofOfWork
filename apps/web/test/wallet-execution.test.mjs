import {test} from "node:test";
import assert from "node:assert/strict";
import {WalletApprovalFlow,requestPhantomTransaction,LIVE_WALLET_EXECUTION} from "../src/wallet-execution.ts";
const reviewed=()=>({wallet:"offline-test-wallet",reviewId:"offline-test-review",messageBase58:"offline-test-message",expiresAt:new Date(Date.now()+10000).toISOString()});
function setup(overrides={}){const calls=[];const ports={mode:"offline-test-only",wallet:()=>"offline-test-wallet",revalidate:async()=>{calls.push("read");},sign:async()=>{calls.push("sign");return new Uint8Array([1]);},validate:async()=>{calls.push("validate");return "offline-test-signature";},broadcast:async()=>{calls.push("send");return "offline-test-signature";},confirm:async()=>{calls.push("confirm");return "confirmed";},...overrides};return {flow:new WalletApprovalFlow(reviewed(),ports),calls};}
test("separate approval and broadcast actions never automatically send",async()=>{const {flow,calls}=setup();assert.equal(flow.stage,"ready_for_review");assert.deepEqual(calls,[]);await flow.approve();assert.equal(flow.stage,"signed_awaiting_broadcast");assert(!calls.includes("send"));await flow.broadcast();assert.equal(flow.stage,"confirmed");assert.equal(calls.filter(v=>v==="send").length,1);await assert.rejects(flow.broadcast());});
for(const [name,overrides] of [["wrong wallet",{wallet:()=>"other"}],["RPC failure",{revalidate:async()=>{throw Error();}}],["wallet rejection",{sign:async()=>{throw Error();}}],["invalid signed wire",{validate:async()=>{throw Error();}}]])test(name+" consumes attempt without sending",async()=>{const {flow,calls}=setup(overrides);await flow.approve();assert.equal(flow.stage,"failed");assert(!calls.includes("send"));await assert.rejects(flow.approve());});
test("unknown submission is terminal and is not retried",async()=>{let sends=0;const {flow}=setup({broadcast:async()=>{sends++;throw Error("timeout");}});await flow.approve();await flow.broadcast();assert.equal(flow.stage,"unknown");assert.equal(sends,1);await assert.rejects(flow.broadcast());assert.equal(sends,1);});
for(const result of ["unknown","failed"])test("confirmation "+result+" is not success",async()=>{const {flow}=setup({confirm:async()=>result});await flow.approve();await flow.broadcast();assert.equal(flow.stage,result);});
test("stale review and production mode cannot call wallet",async()=>{const {flow,calls}=setup({mode:"disabled"});await flow.approve();assert.equal(flow.stage,"failed");assert.deepEqual(calls,[]);const fresh=setup();fresh.flow=new WalletApprovalFlow({...reviewed(),expiresAt:new Date(0).toISOString()},{mode:"offline-test-only",wallet:()=>"offline-test-wallet"});await fresh.flow.approve();assert.equal(fresh.flow.stage,"failed");});
test("real Phantom adapter is hard-disabled before even inspecting or invoking provider",async()=>{let requests=0;assert.equal(LIVE_WALLET_EXECUTION,false);await assert.rejects(requestPhantomTransaction({publicKey:{toBase58:()=>"offline-test-wallet"},request:async()=>{requests++;throw Error();}},reviewed()),/live_execution_disabled/);assert.equal(requests,0);});

test("concurrent explicit broadcast clicks cannot duplicate submission during revalidation",async()=>{
 let sends=0,release;let reads=0;const gate=new Promise(r=>{release=r;});const {flow}=setup({revalidate:async()=>{if(++reads===2)await gate;},broadcast:async()=>{sends++;return "offline-test-signature";}});
 await flow.approve();const first=flow.broadcast();await assert.rejects(flow.broadcast(),/not_signed/);release();await first;assert.equal(sends,1);assert.equal(flow.stage,"confirmed");
});

test("stage observer receives actual transitions and uncertainty never becomes confirmed",async()=>{
 const stages=[];const {flow:old}=setup();
 const ports={mode:"offline-test-only",wallet:()=>"offline-test-wallet",revalidate:async()=>{},sign:async()=>new Uint8Array([1]),validate:async()=>"offline-signature",broadcast:async()=>"offline-signature",confirm:async()=>"unknown"};
 const flow=new WalletApprovalFlow(reviewed(),ports,()=>Date.now(),s=>stages.push(s));
 await flow.approve();await flow.broadcast();
 assert.deepEqual(stages,["awaiting_wallet_approval","signed_awaiting_broadcast","submitted","confirming","unknown"]);
 assert.equal(old.stage,"ready_for_review");await assert.rejects(flow.broadcast());
});

for(const phase of ["approve","broadcast"])for(const change of ["wallet","expiry"])test("late validation cannot "+phase+" after "+change+" changes",async()=>{
 let wallet="offline-test-wallet",now=0,sends=0,validations=0;
 const ports={mode:"offline-test-only",wallet:()=>wallet,revalidate:async()=>{},sign:async()=>new Uint8Array([1]),
 validate:async()=>{validations++;if(validations===(phase==="approve"?1:2)){if(change==="wallet")wallet="other";else now=10000;}return "signature";},
 broadcast:async()=>{sends++;return "signature";},confirm:async()=>"confirmed"};
 const flow=new WalletApprovalFlow({...reviewed(),expiresAt:new Date(10000).toISOString()},ports,()=>now);
 await flow.approve();if(phase==="broadcast")await flow.broadcast();assert.equal(flow.stage,"failed");assert.equal(sends,0);
});

test("approved Devnet flow still requires separate human actions and rejects unapproved review",async()=>{
 let signed=0,sent=0;const ports={mode:"approved-devnet",wallet:()=>"offline-test-wallet",revalidate:async()=>{},sign:async()=>{signed++;return new Uint8Array([1]);},validate:async()=>"offline-signature",broadcast:async()=>{sent++;return "offline-signature";},confirm:async()=>"confirmed"};
 const refused=new WalletApprovalFlow(reviewed(),ports);await refused.approve();assert.equal(signed,0);
 const flow=new WalletApprovalFlow({...reviewed(),liveExecution:true},ports);assert.equal(signed,0);await flow.approve();assert.equal(signed,1);assert.equal(sent,0);await flow.broadcast();assert.equal(sent,1);
});
test("Phantom receives only signTransaction and preserves the exact signed wire",async()=>{
 const message=Uint8Array.of(2,1,0,0),wire=new Uint8Array(129+message.length);wire[0]=2;wire.set(message,129);
 let method;const events=[];
 const signed=await requestPhantomTransaction({publicKey:{toBase58:()=>"offline-test-wallet"},request:async request=>{
  method=request.method;
  const alphabet="123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const value=[...request.params.message].reduce((n,c)=>n*58n+BigInt(alphabet.indexOf(c)),0n);
  const hex=value.toString(16);const preview=Buffer.from(hex.length%2?"0"+hex:hex,"hex");
  assert.equal(preview[0],2);assert.equal(preview.length,133);
  assert(preview.subarray(1,129).every(byte=>byte===0));
  assert.deepEqual(Uint8Array.from(preview.subarray(129)),message);
  return {serialize:options=>{assert.deepEqual(options,{requireAllSignatures:false,verifySignatures:false});return wire;}};
 }},{...reviewed(),messageBase64:"AgEAAA==",liveExecution:true},stage=>events.push(stage));
 assert.equal(method,"signTransaction");assert.deepEqual(signed,wire);assert.deepEqual(events,["provider_invoked","provider_returned","wire_decoded","message_verified"]);
 wire[129]=9;assert.deepEqual(signed.subarray(129),message);
});
test("Phantom mutation and non-transaction responses are rejected before the backend sees the wire",async()=>{
 const review={...reviewed(),messageBase64:"AQAAAA==",liveExecution:true};
 const wire=new Uint8Array(69);wire[0]=1;wire[65]=1;wire[68]=3;
 const p={publicKey:{toBase58:()=>review.wallet}};
 await assert.rejects(requestPhantomTransaction({...p,request:async()=>({serialize:()=>wire})},review),/transaction_substitution/);
 await assert.rejects(requestPhantomTransaction({...p,request:async()=>({signature:"unsupported-response"})},review),/wallet_response_unsupported/);
});

test("Unknown reconciliation reads exact original wire and signature without resigning or resending",async()=>{
 let reads=0,signs=0,sends=0;const ports={mode:"approved-devnet",wallet:()=>"offline-test-wallet",revalidate:async()=>{},sign:async()=>{signs++;return new Uint8Array([1]);},validate:async()=>"signature",broadcast:async()=>{sends++;throw Error("uncertain");},confirm:async(wire,signature)=>{reads++;assert.deepEqual(wire,new Uint8Array([1]));assert.equal(signature,"signature");return "confirmed";}};
 const flow=new WalletApprovalFlow({...reviewed(),liveExecution:true},ports);await flow.approve();await flow.broadcast();assert.equal(flow.stage,"unknown");await flow.reconcile();assert.equal(flow.stage,"confirmed");assert.equal(signs,1);assert.equal(sends,1);assert.equal(reads,1);await assert.rejects(flow.reconcile());await assert.rejects(flow.broadcast());
});

test("Phantom errors preserve only the classified code and indicate no return",async()=>{
 const stages=[];
 await assert.rejects(requestPhantomTransaction({publicKey:{toBase58:()=>"offline-test-wallet"},
  request:async()=>{throw {code:"-32602",message:"provider-private-details"};}},
  {...reviewed(),messageBase64:"AQAAAA==",liveExecution:true},stage=>stages.push(stage)),
  error=>error.message==="wallet_invalid_parameters"&&error.providerCode===-32602);
 assert.deepEqual(stages,["provider_invoked"]);
});

test("wallet wire shape identifies a v0 rewrite before any signature is accepted",async()=>{
 const review={...reviewed(),messageBase64:"AgAAAA==",liveExecution:true}, observed=[];
 const wire=new Uint8Array(139);
 wire[0]=2;wire[129]=0x80;
 await assert.rejects(requestPhantomTransaction({publicKey:{toBase58:()=>review.wallet},
   request:async()=>({serialize:()=>wire})},review,(_stage,shape)=>{if(shape)observed.push(shape);}),
  /wallet_transaction_version_unsupported/);
 assert.deepEqual(observed,[{representation:"serializable object",signatureSlots:2,wireBytes:139,messageVersion:0}]);
});
test("wallet framing distinguishes missing data and extra signature slots",async()=>{
 const review={...reviewed(),messageBase64:"AgAAAA==",liveExecution:true};
 const publicKey={toBase58:()=>review.wallet};
 await assert.rejects(requestPhantomTransaction({publicKey,request:async()=>undefined},review),/wallet_signed_transaction_missing/);
 const wire=new Uint8Array(197);wire[0]=3;
 await assert.rejects(requestPhantomTransaction({publicKey,request:async()=>({serialize:()=>wire})},review),/wallet_signature_layout_mismatch/);
});

test("legacy keyed signatures are copied by reviewed signer identity before SDK serialization",async()=>{
 const message=Uint8Array.from([2,1,0,2,...new Uint8Array(64)]);
 message[35]=1; // Key 0 base58 ends in 2; key 1 is all zeroes. Distinct test identities only.
 const payer="1".repeat(31)+"2",wallet="1".repeat(32),signature=new Uint8Array(64).fill(7);
 const review={...reviewed(),wallet,messageBase64:Buffer.from(message).toString("base64"),liveExecution:true};
 const entries=[{publicKey:{toBase58:()=>wallet},signature},{publicKey:{toBase58:()=>payer},signature:null}];
 const candidate={signatures:entries,serialize:()=>{throw Error("legacy full-wire serialization would clear the signatures");},
   serializeMessage:()=>{entries[0].signature?.fill(0);return message;}};
 const wire=await requestPhantomTransaction({publicKey:{toBase58:()=>wallet},request:async()=>candidate},review);
 assert(wire.subarray(1,65).every(byte=>byte===0));
 assert(wire.subarray(65,129).every(byte=>byte===7));
 assert.deepEqual(wire.subarray(129),message);
 entries[0].publicKey=entries[1].publicKey;
 await assert.rejects(requestPhantomTransaction({publicKey:{toBase58:()=>wallet},request:async()=>candidate},review),/wallet_signature_layout_mismatch/);
});

test("paired review rejects a one-signer or reordered message before invoking Phantom",async()=>{
 const payer="1".repeat(31)+"2",wallet="1".repeat(31)+"3";
 const message=Buffer.alloc(68);message[3]=2;message[35]=2;message[67]=1;
 let invoked=0;
 const provider={publicKey:{toBase58:()=>wallet},request:async()=>{invoked++;}};
 const review={...reviewed(),wallet,requiredSignerOrder:[payer,wallet],liveExecution:true};
 for(const n of [1,2]){
  message[0]=n;
  await assert.rejects(requestPhantomTransaction(provider,{...review,messageBase64:message.toString("base64")}),/wallet_signature_layout_mismatch/);
 }
 assert.equal(invoked,0);
});
