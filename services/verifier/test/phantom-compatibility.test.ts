import { test } from "node:test";
import assert from "node:assert/strict";
import { ComputeBudgetProgram, Keypair, Message, Transaction, VersionedTransaction } from "@solana/web3.js";
import { SETTLEMENT_DEVNET_GENESIS } from "@proofwork/finance-client";
import { PhantomCompatibility } from "../src/phantom-compatibility.js";
import { ReadOnlyWalletRpc } from "../src/devnet-wallet-review.js";

const envelope={apiVersion:"proofwork-application-api-v1",cluster:"devnet"};
function fixture(genesis=SETTLEMENT_DEVNET_GENESIS) {
  const payer=Keypair.generate(),wallet=Keypair.generate(), address=wallet.publicKey.toBase58(), calls:string[]=[];
  const rpc=new ReadOnlyWalletRpc(async (_url,init)=>{
    const body=JSON.parse(String(init?.body));calls.push(body.method);
    const result=body.method==="getGenesisHash"?genesis:body.method==="getLatestBlockhash"
      ? {value:{blockhash:Keypair.generate().publicKey.toBase58()}}
      : body.method==="getFeeForMessage"?{value:10000}:assert.fail("Unexpected RPC operation");
    return Response.json({jsonrpc:"2.0",id:body.id,result});
  });
  const diagnostic=new PhantomCompatibility(address,payer.publicKey.toBase58(),rpc);
  const action=(input:object,actor=address,session="test-session")=>diagnostic.action(input,actor,session,()=>{});
  return {payer,wallet,address,calls,action};
}

test("only the Phantom signature is accepted and the diagnostic calls read-only RPCs",async()=>{
  const f=fixture();
  const quote=await f.action(envelope);
  assert(quote.kind==="phantom_compatibility_review");
  const message=Message.from(Buffer.from(quote.messageBase64,"base64"));
  assert.deepEqual(message.accountKeys.slice(0,2).map(k=>k.toBase58()),[f.payer.publicKey.toBase58(),f.address]);
  assert.equal(message.header.numRequiredSignatures,2);
  assert.equal(quote.priorityMicroLamports,0);
  assert.equal(message.instructions.length,2);
  const price=Transaction.populate(message).instructions[0]!;
  assert(price.programId.equals(ComputeBudgetProgram.programId));
  assert.deepEqual(Buffer.from(price.data),Buffer.from([3,0,0,0,0,0,0,0,0]));
  const tx=new VersionedTransaction(message); tx.sign([f.wallet]);
  const input={...envelope,reviewId:quote.reviewId,wireBase64:Buffer.from(tx.serialize()).toString("base64")};
  await assert.rejects(f.action(input,f.address,"different-session"),{code:"compatibility_review_expired"});
  const result=await f.action(input);
  assert.deepEqual(result,{kind:"phantom_compatibility_result",messageSha256:quote.messageSha256,
    phantomSignatureVerified:true,withheldSignatureAbsent:true,broadcast:false});
  await assert.rejects(f.action(input),{code:"compatibility_attempt_consumed"});
  assert.deepEqual(f.calls,["getGenesisHash","getLatestBlockhash","getFeeForMessage"]);
});

for(const testCase of ["complete","unsigned","altered","invalid signature"])test("diagnostic rejects "+testCase+" wire",async()=>{
  const f=fixture(),review=await f.action(envelope);assert(review.kind==="phantom_compatibility_review");
  const message=Message.from(Buffer.from(review.messageBase64,"base64"));
  if(testCase==="altered")message.recentBlockhash=Keypair.generate().publicKey.toBase58();
  const tx=new VersionedTransaction(message);
  if(testCase!=="unsigned")tx.sign(testCase==="complete"?[f.wallet,f.payer]:[f.wallet]);
  if(testCase==="invalid signature")tx.signatures[1]![0]=tx.signatures[1]![0]!^1;
  await assert.rejects(f.action({...envelope,reviewId:review.reviewId,wireBase64:Buffer.from(tx.serialize()).toString("base64")}),
    {code:{"altered":"transaction_substitution","complete":"unexpected_fee_payer_signature",
      "unsigned":"missing_wallet_signature","invalid signature":"invalid_phantom_signature"}[testCase]});
});

test("diagnostic rejects another wallet and an unapproved genesis",async()=>{
  const f=fixture("other-cluster");
  await assert.rejects(f.action(envelope,f.payer.publicKey.toBase58()),{code:"compatibility_wallet_mismatch"});
  await assert.rejects(f.action(envelope),{code:"wrong_cluster"});
  assert.deepEqual(f.calls,["getGenesisHash"]);
});

test("legacy Transaction canonical wire matches the compiled transaction",async()=>{
  const f=fixture(), review=await f.action(envelope);assert(review.kind==="phantom_compatibility_review");
  const message=Message.from(Buffer.from(review.messageBase64,"base64"));
  const signed=new VersionedTransaction(message);signed.sign([f.wallet]);
  const legacy=Transaction.populate(message);
  legacy.addSignature(f.wallet.publicKey,Buffer.from(signed.signatures[1]!));
  const wire=legacy.serialize({requireAllSignatures:false,verifySignatures:false});
  assert.deepEqual(wire,Buffer.from(signed.serialize()));
  const checked=await f.action({...envelope,reviewId:review.reviewId,wireBase64:wire.toString("base64")});
  assert.equal(checked.kind,"phantom_compatibility_result");
});
