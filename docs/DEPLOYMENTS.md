# Deployments

**Testnets only. UNAUDITED.** Same addresses on every chain (CREATE2, salt `keccak256("diamondz-quantum-shield/v1")`, no bytecode metadata). Deployed 2026-12-04 from `feat/dqs-validator` (after the Qodo review fixes).

## Shared contracts

| Contract | Address | Arbitrum Sepolia (421614) | Robinhood Chain testnet (46630) |
| --- | --- | --- | --- |
| Keccak-f[1600] helper | `0xfc2912073e2427ee346c42ae87943De0E088BB99` | yes | yes |
| MLDSA44Verifier | `0x89291D300fd137376920CCA2113F91e57c8A854d` | yes | yes |
| DQSValidator | `0xBBCb6DCf2c49Ee3c636efb0aC158Bc5598e18b4f` | yes | yes |

## Test key and account

| Item | Value |
| --- | --- |
| ML-DSA-44 key blob (testnet seed, registered with `--seed-file`) | `0x456d223ad68b5BC98DFa38B53052452Cd663e72F` |
| Blob code hash | `0x2c1f780f41326df08840da57cb3ccf336000524c5f656dc30e9d1dbeeed7e163` |
| Kernel v3.3 account (ZeroDev factory `0x2577507b78c2008Ff367261CB6285d44ba5eF2E9`) | `0x109B8008D098bBCb456F757011Dc3D41C9ec48E3` |

## Live user operations (`script/Smoke.s.sol`, self-bundled)

| Chain | handleOps transaction | Result | Op gas |
| --- | --- | --- | --- |
| Arbitrum Sepolia | `0x7a9c45dbe95f767d16495cd1cf8fd0467b50fa5b70f59621efa49e9e6b6c5c32` | success, signer rotated to `0x815bB7260f9361357C3146eB692b16152f7F182e` | 1,452,638 |
| Robinhood Chain testnet | `0x7ea1c0a45f07a76ef197ed739c5775605b980d8d58a73bc29ff4dcea9b71d6a1` | success, signer rotated to `0x815bB7260f9361357C3146eB692b16152f7F182e` | 1,450,668 |

### December 21, 2026: refusals checked against the live contracts (Arbitrum Sepolia)

The same account, one-time key 3 in charge. The refusals are read-only `handleOps` calls; the accepted operation is a real transaction.

| Attempt | Result |
| --- | --- |
| Normal (ECDSA) signature only | refused, `AA24 signature error` |
| Both signatures | success, `0xecc023687d9b42e8f34232269b8a271fc9de025cdd29506a02382e6ead21fabd`, 1,423,909 gas, key 3 retired, key 4 in charge |
| Retired key 3 again, with a valid ML-DSA-44 signature | refused, `AA24 signature error` |
| Key 4 naming retired key 3 as the next signer | refused, `AA24 signature error` |

### December 22, 2026: a live Safe guarded by DQS (`tools/live-safe.mjs`, Arbitrum Sepolia)

A Safe v1.4.1 (SafeL2 `0x29fcB43b46531BcA003ddC8FCB67FFE91900C762`, factory `0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67`) owned 1-of-1 by the test key, with Rhinestone's Safe7579 adapter v1.0.0 (`0x7579EE8307284F293B1927136486880611F20002`) as module and fallback handler, and DQS as the adapter's only validator. Same pk blob as the Kernel account; one-time ECDSA keys from index 1000. The same steps as `test/SafeIntegration.t.sol`, on the live chain.

Safe: `0x9Ec7E690F947D2B6836338f4E13AD8A201cecC27`

| Step | Transaction |
| --- | --- |
| Create the Safe | `0x288cadaf2c132012c7306adcef5eeffca162622603a5b0c05e4bb36deeaddfef` |
| Enable Safe7579 as a module | `0x3f27255b51dc97d9912b09ca440c6e4ca22dd7216d2791e5b161c540ded8a6d4` |
| Install DQS through `initializeAccount` | `0x1dd5d6358fb7a7c39a4187c8a4027bd981c80498c2ca616be053918fb79e8e26` |

| Attempt | Result |
| --- | --- |
| Normal (ECDSA) signature only | refused, `AA24 signature error` |
| Both signatures (the Safe sends 1 wei) | success, `0x01b345438d146a7d4a99847daec43427f23ebaa24f18c35d8d3203dbf3b91f93`, 1,516,453 gas, key 1000 retired, key 1001 in charge |
| Retired key 1000 again, with a valid ML-DSA-44 signature | refused, `AA23 reverted` |
| Key 1001 naming retired key 1000 as the next signer | refused, `AA23 reverted` |

The refusals after the rotation come back as `AA23` through the adapter (the Kernel account reports `AA24`); either way the EntryPoint rejects the operation in validation.

## Third-party bundlers (`tools/bundler-smoke.mjs`, Arbitrum Sepolia)

The same account, sent through public ERC-4337 bundlers to the v0.7 EntryPoint `0x0000000071727De22E5E9d8BAf0edAc6f37da032`. Each operation rotated the one-time ECDSA key to the next index.

| Bundler | Bundler address | handleOps transaction | Key index | Result | Op gas |
| --- | --- | --- | --- | --- | --- |
| Alchemy | `0xACFF469895CcfBb12C9C40D429044d4D31c67a64` | `0x4ded51a5f900313655d817059f83d1f0ce53237e6b68135fbe57a1500d003b1e` | 1 to 2 | success | 1,641,063 |
| ZeroDev | `0x433711580603D11A6ea65E04561596504fF73d43` | `0xf53586700c4ebfcc2b5004203c35b164546407ba8e149a9c3ab707498d0b30d8` | 2 to 3 | success | 1,486,931 |

The 2.4 KB signature makes the L1 data cost large, so `preVerificationGas` must cover it (about 217k or more on Arbitrum Sepolia). The Alchemy operation waited in the pool for several minutes before inclusion; the ZeroDev operation was included within its first poll.

Note for Arbitrum-stack chains: the L1 data fee (`gasUsedForL1`) is a large share of deploy gas and moves between estimate and inclusion. Use `--gas-estimate-multiplier 200`; the first Robinhood testnet attempt ran out of gas without it.
