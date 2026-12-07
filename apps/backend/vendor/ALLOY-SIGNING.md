# Alloy signer dependency patch

Ophis builds five Alloy crates against k256 0.14 and elliptic-curve 0.14. Both the backend and generated-contract lockfiles select crypto-bigint 0.7.12. The local signer uses coins-bip32 and coins-bip39 0.17.2 for the same curve dependency. RustCrypto supplies the scalar arithmetic, signing and recovery. The adapters preserve the existing random-generator interface, SEC1 encoding and low-S KMS signature handling.

| Published crate | Version | SHA-256 of crates.io archive |
| --- | --- | --- |
| alloy-consensus | 1.8.3 | `7f16daaf7e1f95f62c6c3bf8a3fc3d78b08ae9777810c0bb5e94966c7cd57ef0` |
| alloy-primitives | 1.5.7 | `de3b431b4e72cd8bd0ec7a50b4be18e73dab74de0dba180eef171055e5d5926e` |
| alloy-signer | 1.8.3 | `43f447aefab0f1c0649f71edc33f590992d4e122bc35fb9cdbbf67d4421ace85` |
| alloy-signer-aws | 1.8.3 | `8194c416115dc27f03796c0075dee0731239e2d7fbce735a74894aa8f6a47d7d` |
| alloy-signer-local | 1.8.3 | `f721f4bf2e4812e5505aaf5de16ef3065a8e26b9139ac885862d00b5a55a659a` |

The primitive crate comes from [alloy-rs/core](https://github.com/alloy-rs/core/tree/1ed46a6bef2c02d97b6b4195161ddbd8c88c3179). The other crates come from [alloy-rs/alloy](https://github.com/alloy-rs/alloy/tree/3bcda2994f428acb94660f56db2e365f478c1651). Their shared licenses are in ALLOY-LICENSE-MIT and ALLOY-LICENSE-APACHE.

The Ophis custody modes are private keys and AWS KMS. Enabling the unused Alloy YubiHSM feature fails at compile time because the published hardware adapter requires the vulnerable dependency. Mnemonic generation requires a cryptographic RNG. The upgraded BIP-39 library normalizes Unicode passphrases to NFKD. Ophis uses mnemonic derivation in tests.

Remove these path patches when published Alloy releases support the fixed curve stack. Check both lockfiles, run the signing vectors and retain upstream advisory checks for each fork until removal. [RUSTSEC-2026-0387](https://rustsec.org/advisories/RUSTSEC-2026-0387.html)
