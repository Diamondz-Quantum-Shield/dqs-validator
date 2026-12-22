// Live run on Arbitrum Sepolia: a Safe v1.4.1 guarded by DQS through Rhinestone's Safe7579 adapter (v1.0.0).
// The same steps as test/SafeIntegration.t.sol, against the real chain:
//   1. create a 1-of-1 Safe whose fallback handler is the adapter (skipped if it exists)
//   2. enable the adapter as a Safe module and install DQS as its only validator (skipped if done)
//   3. fund the Safe with a little test ETH
//   4. check that a user operation with only the normal signature is refused, and one with both is accepted
//   5. with --send: send the two-signature operation through the EntryPoint (moves 1 wei back to the owner)
//   6. check that the retired one-time key is refused afterwards
//
// Testnet only: refuses any chain but 421614. Keys: DEPLOYER_PK (Safe owner and fee payer; testnet use),
// DQS_ECDSA_SECRET (one-time keys, indexes from 1000 so they never overlap the Kernel account's) and DQS_PQ_SEED
// (ML-DSA-44, the key whose public key is already deployed as the pk blob). Nothing is printed but addresses.
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
const T = new URL(".", import.meta.url).pathname;
const req = createRequire(T + "package.json");
const { createPublicClient, createWalletClient, http, encodeFunctionData, encodeAbiParameters, keccak256, concat, toHex, pad, numberToHex, hexToBigInt, getContractAddress, parseEther, stringToHex } = req("viem");
const { privateKeyToAccount, sign, serializeSignature } = req("viem/accounts");

const E = process.env;
for (const k of ["DEPLOYER_PK", "DQS_ECDSA_SECRET", "DQS_PQ_SEED"]) if (!E[k]) throw new Error(`missing ${k}`);
const SEND = process.argv.includes("--send");

const EP = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";
const SAFE_L2_141 = "0x29fcB43b46531BcA003ddC8FCB67FFE91900C762";
const FACTORY = "0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67";
const SAFE7579 = "0x7579EE8307284F293B1927136486880611F20002";
const DQS = "0xBBCb6DCf2c49Ee3c636efb0aC158Bc5598e18b4f";
const KERNEL_ACCOUNT = "0x109B8008D098bBCb456F757011Dc3D41C9ec48E3"; // read its pk blob: same PQ key
const SALT = BigInt(keccak256(stringToHex("dqs-validator/live-safe/2026-12-22")));
const UNLOCK_DELAY = 3600n;

const chain = { id: 421614, name: "Arbitrum Sepolia", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [E.ARB_SEPOLIA_RPC_URL || "https://sepolia-rollup.arbitrum.io/rpc"] } } };
const pub = createPublicClient({ chain, transport: http() });
const OWNER_PK = E.DEPLOYER_PK.startsWith("0x") ? E.DEPLOYER_PK : `0x${E.DEPLOYER_PK}`;
const me = privateKeyToAccount(OWNER_PK);
const w = createWalletClient({ account: me, chain, transport: http() });
if ((await pub.getChainId()) !== 421614) throw new Error("not Arbitrum Sepolia: refusing");

const N = (1n << 255n) - 1n;
const keyAt = (i) => pad(numberToHex((hexToBigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [E.DQS_ECDSA_SECRET, BigInt(i)]))) % N) + 1n), { size: 32 });
const addrAt = (i) => privateKeyToAccount(keyAt(i)).address;
const FIRST = 1000;

const fn = (name, inputs, outputs = [], stateMutability = "nonpayable") => ({ type: "function", name, stateMutability, inputs: inputs.map((t) => (typeof t === "string" ? { type: t } : t)), outputs: outputs.map((t) => ({ type: t })) });
const cfgT = { type: "tuple", components: [["ecdsaSigner", "address"], ["unlockAt", "uint64"], ["locked", "bool"], ["pkBlob", "address"], ["unlockDelay", "uint64"], ["guardian", "address"], ["unlockNonce", "uint64"], ["pkBlobCodehash", "bytes32"], ["pendingGuardian", "address"], ["guardianChangePending", "bool"]].map(([name, type]) => ({ name, type })) };
const dqsAbi = [{ ...fn("getConfig", ["address"], [], "view"), outputs: [cfgT] }, fn("approvalDigest", ["address", "bytes32", "address"], ["bytes32"], "view")];
const safeAbi = [
  fn("setup", ["address[]", "uint256", "address", "bytes", "address", "address", "uint256", "address"]),
  fn("execTransaction", ["address", "uint256", "bytes", "uint8", "uint256", "uint256", "uint256", "address", "address", "bytes"], ["bool"], "payable"),
  fn("getTransactionHash", ["address", "uint256", "bytes", "uint8", "uint256", "uint256", "uint256", "address", "address", "uint256"], ["bytes32"], "view"),
  fn("nonce", [], ["uint256"], "view"),
  fn("enableModule", ["address"]),
  fn("isModuleEnabled", ["address"], ["bool"], "view"),
];
const factoryAbi = [fn("createProxyWithNonce", ["address", "bytes", "uint256"], ["address"]), fn("proxyCreationCode", [], ["bytes"], "pure")];
const modInit = { type: "tuple[]", components: [{ name: "module", type: "address" }, { name: "initData", type: "bytes" }] };
const s7579Abi = [
  fn("initializeAccount", [modInit, modInit, modInit, modInit, { type: "tuple", components: [{ name: "registry", type: "address" }, { name: "attesters", type: "address[]" }, { name: "threshold", type: "uint8" }] }]),
  fn("execute", ["bytes32", "bytes"], [], "payable"),
  fn("isModuleInstalled", ["uint256", "address", "bytes"], ["bool"], "view"),
];
const opT = { type: "tuple", components: [["sender", "address"], ["nonce", "uint256"], ["initCode", "bytes"], ["callData", "bytes"], ["accountGasLimits", "bytes32"], ["preVerificationGas", "uint256"], ["gasFees", "bytes32"], ["paymasterAndData", "bytes"], ["signature", "bytes"]].map(([name, type]) => ({ name, type })) };
const epAbi = [{ ...fn("getNonce", ["address", "uint192"], ["uint256"], "view") }, { ...fn("getUserOpHash", [opT], ["bytes32"], "view") }, { ...fn("handleOps", [{ ...opT, type: "tuple[]" }, "address"]) }, { type: "error", name: "FailedOp", inputs: [{ name: "opIndex", type: "uint256" }, { name: "reason", type: "string" }] }, { type: "error", name: "FailedOpWithRevert", inputs: [{ name: "opIndex", type: "uint256" }, { name: "reason", type: "string" }, { name: "inner", type: "bytes" }] }];

const kcfg = await pub.readContract({ address: DQS, abi: dqsAbi, functionName: "getConfig", args: [KERNEL_ACCOUNT] });
const blob = kcfg.pkBlob, blobHash = kcfg.pkBlobCodehash;
const initializer = encodeFunctionData({ abi: safeAbi, functionName: "setup", args: [[me.address], 1n, "0x0000000000000000000000000000000000000000", "0x", SAFE7579, "0x0000000000000000000000000000000000000000", 0n, "0x0000000000000000000000000000000000000000"] });
const creation = await pub.readContract({ address: FACTORY, abi: factoryAbi, functionName: "proxyCreationCode" });
const salt = keccak256(concat([keccak256(initializer), pad(toHex(SALT), { size: 32 })]));
const SAFE = getContractAddress({ from: FACTORY, opcode: "CREATE2", salt, bytecode: concat([creation, pad(SAFE_L2_141, { size: 32 })]) });
const log = (...a) => console.log(...a);
const wait = async (hash, what) => { const rc = await pub.waitForTransactionReceipt({ hash }); if (rc.status !== "success") throw new Error(`${what} failed: ${hash}`); log(`  ${what}: ${hash} (gas ${rc.gasUsed})`); return rc; };

async function ownerExec(to, data, what) {
  const nonce = await pub.readContract({ address: SAFE, abi: safeAbi, functionName: "nonce" });
  const h = await pub.readContract({ address: SAFE, abi: safeAbi, functionName: "getTransactionHash", args: [to, 0n, data, 0, 0n, 0n, 0n, "0x0000000000000000000000000000000000000000", "0x0000000000000000000000000000000000000000", nonce] });
  // A 1-of-1 Safe takes the owner's plain ECDSA signature over the Safe transaction hash (v = 27/28).
  const sig = serializeSignature(await sign({ hash: h, privateKey: OWNER_PK }));
  const tx = await w.writeContract({ address: SAFE, abi: safeAbi, functionName: "execTransaction", args: [to, 0n, data, 0, 0n, 0n, 0n, "0x0000000000000000000000000000000000000000", "0x0000000000000000000000000000000000000000", sig] });
  await wait(tx, what);
}

log("network          Arbitrum Sepolia (421614)");
log("owner            ", me.address);
log("safe             ", SAFE);
log("dqs              ", DQS);

// 1-2. create and set up (each step only if needed)
if (SEND) {
  if ((await pub.getCode({ address: SAFE })) === undefined) {
    await wait(await w.writeContract({ address: FACTORY, abi: factoryAbi, functionName: "createProxyWithNonce", args: [SAFE_L2_141, initializer, SALT] }), "create Safe");
  }
  if (!(await pub.readContract({ address: SAFE, abi: safeAbi, functionName: "isModuleEnabled", args: [SAFE7579] }))) {
    await ownerExec(SAFE, encodeFunctionData({ abi: safeAbi, functionName: "enableModule", args: [SAFE7579] }), "enable Safe7579");
  }
  const installed = await pub.readContract({ address: SAFE, abi: s7579Abi, functionName: "isModuleInstalled", args: [1n, DQS, "0x"] }).catch(() => false);
  if (!installed) {
    const init = encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "bytes32" }, { type: "address" }, { type: "uint64" }], [addrAt(FIRST), blob, blobHash, me.address, UNLOCK_DELAY]);
    await ownerExec(SAFE, encodeFunctionData({ abi: s7579Abi, functionName: "initializeAccount", args: [[{ module: DQS, initData: init }], [], [], [], { registry: "0x0000000000000000000000000000000000000000", attesters: [], threshold: 0 }] }), "install DQS");
  }
  if ((await pub.getBalance({ address: SAFE })) < parseEther("0.00001")) {
    await wait(await w.sendTransaction({ to: SAFE, value: parseEther("0.0001") }), "fund Safe 0.0001 test ETH");
  }
} else if ((await pub.getCode({ address: SAFE })) === undefined) {
  log("\nThe Safe doesn't exist yet. Run with --send to create it and send the operation.");
  process.exit(0);
}

const cfg = () => pub.readContract({ address: DQS, abi: dqsAbi, functionName: "getConfig", args: [SAFE] });
const signer = (await cfg()).ecdsaSigner;
let cur = -1;
for (let i = FIRST; i < FIRST + 256; i++) if (addrAt(i) === signer) { cur = i; break; }
if (cur < 0) throw new Error("current one-time key not found");
log("one-time key     #" + cur, signer);

async function make(signIdx, nextIdx, { pq = true } = {}) {
  const next = addrAt(nextIdx);
  const nonce = await pub.readContract({ address: EP, abi: epAbi, functionName: "getNonce", args: [SAFE, BigInt(DQS) << 32n] });
  const fee = (await pub.getBlock()).baseFeePerGas * 2n + 1n;
  const op = {
    sender: SAFE, nonce, initCode: "0x",
    callData: encodeFunctionData({ abi: s7579Abi, functionName: "execute", args: [pad("0x00", { size: 32 }), concat([me.address, pad(toHex(1n), { size: 32 }), "0x"])] }),
    accountGasLimits: concat([pad(toHex(2_000_000n), { size: 16 }), pad(toHex(300_000n), { size: 16 })]),
    preVerificationGas: 100_000n, gasFees: concat([pad(toHex(fee), { size: 16 }), pad(toHex(fee), { size: 16 })]), paymasterAndData: "0x", signature: "0x",
  };
  const h = await pub.readContract({ address: EP, abi: epAbi, functionName: "getUserOpHash", args: [op] });
  const d = await pub.readContract({ address: DQS, abi: dqsAbi, functionName: "approvalDigest", args: [SAFE, h, next] });
  const ec = serializeSignature(await sign({ hash: d, privateKey: keyAt(signIdx) }));
  const p = pq ? execFileSync("node", [T + "mldsa.mjs", "sign", "env:DQS_PQ_SEED", d]).toString().trim() : `0x${"00".repeat(2420)}`;
  op.signature = encodeAbiParameters([{ type: "address" }, { type: "bytes" }, { type: "bytes" }], [next, ec, p]);
  return { op, next };
}
const tryIt = async (op) => {
  try { await pub.simulateContract({ account: me, address: EP, abi: epAbi, functionName: "handleOps", args: [[op], me.address], gas: 4_000_000n }); return "ACCEPTED"; }
  catch (e) { const r = e.walk?.((x) => x.data?.errorName)?.data; return r ? `REFUSED: ${r.args[1]}` : "ERR " + e.shortMessage; }
};

log("\n== 1. normal signature only (what a quantum attacker could forge)");
log(await tryIt((await make(cur, cur + 1, { pq: false })).op));
log("\n== 2. both signatures");
const { op, next } = await make(cur, cur + 1);
log("check:", await tryIt(op));
if (!SEND) process.exit(0);
const before = await pub.getBalance({ address: SAFE });
const rc = await wait(await w.writeContract({ address: EP, abi: epAbi, functionName: "handleOps", args: [[op], me.address], gas: 4_000_000n }), "handleOps (Safe sends 1 wei)");
const now = (await cfg()).ecdsaSigner;
log(`  key #${cur} ${signer} retired; key #${cur + 1} ${now} ${now === next ? "is now in charge" : "MISMATCH"}`);
log(`  Safe balance ${before} -> ${await pub.getBalance({ address: SAFE })} wei`);
log("\n== 3. the retired key tries again, with a valid post-quantum signature");
log(await tryIt((await make(cur, cur + 2)).op));
log("\n== 4. a fresh key tries to bring the retired key back");
log(await tryIt((await make(cur + 1, cur)).op));
log("\nhandleOps tx", rc.transactionHash);
