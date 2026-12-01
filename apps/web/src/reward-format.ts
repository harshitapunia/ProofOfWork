export function demo(raw: string) {
  const n=BigInt(raw),fraction=(n%1000000n).toString().padStart(6,"0").replace(/0+$/,"");
  return String(n/1000000n)+(fraction?"."+fraction:"")+" DEMO";
}
