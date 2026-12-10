# Ophis Solana settlement program

This workspace contains the Rust source for the Ophis mainnet settlement program at `BJZ5yma22Km3fsfrEEdZVGygdrcwoschb6uUNqQWaQ9h`. The upgrade at slot `474943964` installed a 96,680-byte sBPF v3 executable. The program and initializer addresses used at compile time are in `.cargo/config.toml`.

The release ELF has SHA-256 `2574db094bb52644c3c1819f301ff21781e51c79c2791f14241597793a85c590`. The Solana Verify hash is `4fbdf8919c490d5830c0a52e7b207734cef2256621c183ac092a636ab099822e`. Solana Verify strips trailing zero bytes so the program account allocation and the release file can be compared.

[Mainnet deployment record](../deployment.mainnet.json) · [Finalized upgrade](https://explorer.solana.com/tx/gFcdKhmJWYkgxYPvWkwpurEhbRaXUsjMbaEKPEBkp6JNZaTKsFeDEws1EiLJHZmXMJck82VHWNJWXwPDY9hqkdT)

## Reproduce the mainnet ELF

Check out the [deployed source revision](https://github.com/ophis-fi/ophis/tree/2b9fb7f6d746a1d8b609bf323dcbeb0a75cb59ee/apps/solana/settlement) to reproduce the hashes above. Use Apple Silicon macOS, Rust 1.100.0, and the Agave 4.3.2 toolchain with `cargo-build-sbf` 4.4.0 on `PATH`. The build pins the Solana platform tools to v1.57. Run these commands from this directory.

```sh
cargo +1.100.0 build-sbf --lto --arch v3 --tools-version v1.57 \
  --manifest-path programs/settlement/Cargo.toml -- --locked
shasum -a 256 target/deploy/cow_settlement.so
```

Compare the release to finalized mainnet with Solana Verify 0.6.1. Both commands print the Solana Verify hash above. They do not require a wallet.

```sh
solana-verify get-executable-hash target/deploy/cow_settlement.so
solana-verify get-program-hash -u https://api.mainnet-beta.solana.com BJZ5yma22Km3fsfrEEdZVGygdrcwoschb6uUNqQWaQ9h
```

[Agave 4.3.2](https://github.com/anza-xyz/agave/releases/tag/v4.3.2) · [Solana Verify 0.6.1](https://github.com/solana-foundation/solana-verifiable-build/releases/tag/v0.6.1)

## Reproduce the payout correction

The payout correction embeds the reporting contact from the Ophis security policy. To build this revision with Solana Verify 0.6.1, run the following command from this directory. The pinned image selects the Linux build environment used for this revision.

```sh
solana-verify build --library-name cow_settlement --arch v3 \
  --base-image solanafoundation/solana-verifiable-build@sha256:c4af3f46594d74759cf6bb0cc0565ec46a1b6abd66272a5bc969601947df4a3a \
  --cargo-build-sbf-args='--lto --tools-version v1.57'
```

## Source and licenses

Ophis adapted CoW Protocol’s Solana programs at commit `9418355e2fc4921eac6b42046f67ec6cd6e1455e`. `programs/settlement` contains the on-chain program, `interface` defines the account and instruction formats, and `client` contains companion Rust helpers used by the unit tests. The release manifest builds the settlement library as a standalone `cdylib`. Run the library unit tests with `cargo +1.100.0 test --locked --workspace --lib`.

The settlement program uses LGPL-3.0-or-later. The interface and client use MIT OR Apache-2.0. The license texts accompany this source.

[Upstream source](https://github.com/cowprotocol/solana-programs/tree/9418355e2fc4921eac6b42046f67ec6cd6e1455e)
