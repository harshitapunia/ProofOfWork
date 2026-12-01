import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair, Message, SystemProgram, Transaction, VersionedTransaction } from "@solana/web3.js";
import { verifyWalletWire, combineWalletSignatures } from "../src/signed-wallet-wire.js";

test("accepts the approved compiled order even when the legacy transaction SDK reorders keys", () => {
  const payer = Keypair.generate(), left = Keypair.generate().publicKey, right = Keypair.generate().publicKey;
  const blockhash = Keypair.generate().publicKey.toBase58();
  const source = new Transaction({ feePayer: payer.publicKey, recentBlockhash: blockhash })
    .add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: left, lamports: 1 }),
      SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: right, lamports: 2 })).compileMessage();
  const keys = [...source.accountKeys];
  const i = keys.findIndex(k => k.equals(left)), j = keys.findIndex(k => k.equals(right));
  [keys[i], keys[j]] = [keys[j]!, keys[i]!];
  const swapped = new Message({ header: source.header, accountKeys: keys, recentBlockhash: blockhash,
    instructions: source.instructions.map(ix => ({ ...ix, accounts: ix.accounts.map(k => k === i ? j : k === j ? i : k) })) });
  const tx = new VersionedTransaction(swapped);
  tx.sign([payer]);
  const encoded=Buffer.from(tx.serialize()).toString("base64"), signer=payer.publicKey.toBase58();
  const parsed = Transaction.from(tx.serialize());
  const recompiled = new Transaction({ feePayer: parsed.feePayer!, recentBlockhash: blockhash }).add(...parsed.instructions);
  assert.notDeepEqual(recompiled.serializeMessage(), swapped.serialize());
  assert.deepEqual(verifyWalletWire(encoded, swapped.serialize(), [signer]).keys, keys);
  assert.throws(() => verifyWalletWire(encoded, source.serialize(), [signer]), /transaction_substitution/);
  const corrupted=Buffer.from(tx.serialize());corrupted[10]=corrupted[10]!^1;
  assert.throws(() => verifyWalletWire(corrupted.toString("base64"), swapped.serialize(), [signer]), /transaction_substitution/);
});

test("assembles independent partial signatures without rebuilding the message", () => {
  const payer=Keypair.generate(), verifier=Keypair.generate(), sendTo=Keypair.generate().publicKey;
  const tx=new Transaction({ feePayer:payer.publicKey,recentBlockhash:Keypair.generate().publicKey.toBase58() })
    .add(SystemProgram.transfer({fromPubkey:verifier.publicKey,toPubkey:sendTo,lamports:1}));
  const message=tx.compileMessage(), reviewed=message.serialize(), signers=[payer.publicKey.toBase58(),verifier.publicKey.toBase58()];
  const a=new VersionedTransaction(message), b=new VersionedTransaction(message);
  a.sign([payer]);b.sign([verifier]);
  const partial=verifyWalletWire(Buffer.from(a.serialize()).toString("base64"),reviewed,signers,true);
  assert.equal(partial.signatures[1],null);
  assert.throws(()=>verifyWalletWire(Buffer.from(a.serialize()).toString("base64"),reviewed,signers),/transaction_substitution/);
  const combined=combineWalletSignatures(reviewed,signers,new Map([[signers[0]!,Buffer.from(a.signatures[0]!)],[signers[1]!,Buffer.from(b.signatures[1]!)]]));
  assert.deepEqual(combined.subarray(129),reviewed);
});
