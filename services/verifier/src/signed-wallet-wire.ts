import { ed25519 } from "@noble/curves/ed25519";
import { Message, VersionedTransaction } from "@solana/web3.js";
import { WalletAuthError } from "./wallet-sessions.js";

function requireWire(condition: unknown): asserts condition {
  if (!condition) throw new WalletAuthError("transaction_substitution", 400);
}

/** Parse the compiled legacy message directly. Transaction.from() rebuilds account order on serialization. */
export function verifyWalletWire(encoded: string, reviewed: Uint8Array, signers: readonly string[], partial = false, diagnostic = false) {
  requireWire(typeof encoded === "string" && encoded.length <= 1700);
  const wire = Buffer.from(encoded, "base64");
  requireWire(wire.length <= 1232 && wire.toString("base64") === encoded);
  try {
    const tx = VersionedTransaction.deserialize(wire);
    requireWire(tx.message instanceof Message && tx.signatures.length === signers.length
      && Buffer.from(tx.serialize()).equals(wire)
      && Buffer.from(tx.message.serialize()).equals(reviewed)
      && reviewed[0] === signers.length && wire.subarray(1 + 64 * signers.length).equals(reviewed));
    const keys = tx.message.accountKeys;
    const signatures = tx.signatures.map((signature, index) => {
      const signer = keys[index]!;
      requireWire(signer.toBase58() === signers[index]);
      if (partial && signature.every(byte => byte === 0)) return null;
      if(!ed25519.verify(signature, reviewed, signer.toBytes(), { zip215: false }))
        throw new WalletAuthError(diagnostic?"invalid_phantom_signature":"transaction_substitution",400);
      return Buffer.from(signature);
    });
    return { wire, keys, signatures };
  } catch(error) {
    if(error instanceof WalletAuthError)throw error;
    throw new WalletAuthError("transaction_substitution", 400);
  }
}

export function combineWalletSignatures(message: Buffer, signers: readonly string[], signatures: ReadonlyMap<string, Buffer>) {
  const tx = new VersionedTransaction(Message.from(message), signers.map(signer => {
    const signature = signatures.get(signer);
    requireWire(signature?.length === 64);
    return signature;
  }));
  const wire = Buffer.from(tx.serialize());
  return verifyWalletWire(wire.toString("base64"), message, signers).wire;
}
