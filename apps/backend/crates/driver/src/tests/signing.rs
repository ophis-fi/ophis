//! Signing compatibility vectors from https://eips.ethereum.org/EIPS/eip-155#example.
use {
    alloy::{
        primitives::{Address, B256, Signature, address, b256},
        signers::{
            Signer, SignerSync,
            aws::{AwsSigner, aws_sdk_kms},
            local::{MnemonicBuilder, PrivateKeySigner},
        },
    },
    axum::{Json, Router, http::HeaderMap, routing::post},
    serde_json::json,
};

const HASH: B256 = b256!("daf5a779ae972f972197303d7b574746c7ef83eadac0f2791ad23db92e4c8e53");
const ADDRESS: Address = address!("9d8a62f656a8d1615c1294fd71e9cfb3e4855a4f");

fn expected() -> Signature {
    "28ef61340bd939bc2195fe537567866003e1a15d3c71ff63e1590620aa63627667cbe9d8997f761aecb703304b3800ccf555c9f3dc64214b297fb1966a3b6d831b"
        .parse().unwrap()
}

#[test]
fn local_signer_matches_eip155() {
    let signer = PrivateKeySigner::from_bytes(&B256::repeat_byte(0x46)).unwrap();
    assert_eq!(signer.address(), ADDRESS);
    assert_eq!(signer.sign_hash_sync(&HASH).unwrap(), expected());
    assert_eq!(
        expected().recover_address_from_prehash(&HASH).unwrap(),
        ADDRESS
    );
    for invalid in [
        B256::ZERO,
        b256!("fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141"),
    ] {
        assert!(PrivateKeySigner::from_bytes(&invalid).is_err());
    }
}

#[test]
fn mnemonic_derives_standard_anvil_account() {
    let signer = MnemonicBuilder::english()
        .phrase("test test test test test test test test test test test junk")
        .build()
        .unwrap();
    assert_eq!(
        signer.address(),
        address!("f39fd6e51aad88f6f4ce6ab8827279cfffb92266")
    );
}

#[test]
fn signer_generation_accepts_supported_word_counts() {
    for words in [12, 15, 18, 21, 24] {
        let signer = MnemonicBuilder::english()
            .word_count(words)
            .build_random()
            .unwrap();
        let sig = signer.sign_hash_sync(&HASH).unwrap();
        assert_eq!(
            sig.recover_address_from_prehash(&HASH).unwrap(),
            signer.address()
        );
    }
    assert!(
        MnemonicBuilder::english()
            .word_count(13)
            .build_random()
            .is_err()
    );
    let signer = PrivateKeySigner::random();
    assert_eq!(
        signer
            .sign_hash_sync(&HASH)
            .unwrap()
            .recover_address_from_prehash(&HASH)
            .unwrap(),
        signer.address()
    );
}

#[tokio::test]
async fn kms_normalizes_high_s_and_recovers_eip155_signer() {
    // SPKI public key and high-S DER form of the same public EIP-155 vector.
    let app = Router::new().route("/", post(|headers: HeaderMap| async move {
        Json(match headers["x-amz-target"].to_str().unwrap() {
            "TrentService.GetPublicKey" => json!({"PublicKey": "MFYwEAYHKoZIzj0CAQYFK4EEAAoDQgAES8KjEmUVPwfnDgurCHJOa4XiF/jNYozrYpdCR7tJM4LOKMq3mtcRnuGtPrzbmKFoBSEVMOzGz++huI5t/5kjKg=="}),
            "TrentService.Sign" => json!({"Signature": "MEUCICjvYTQL2Tm8IZX+U3VnhmAD4aFdPHH/Y+FZBiCqY2J2AiEAmDQWJ2aAieUTSPzPtMf/McVZEvLS5H7wllKs9mX6074="}),
            other => panic!("unexpected KMS operation {other}"),
        })
    }));
    let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = format!("http://{}", socket.local_addr().unwrap());
    let server = tokio::spawn(async move { axum::serve(socket, app).await.unwrap() });
    let config = aws_sdk_kms::Config::builder()
        .behavior_version_latest()
        .region(aws_sdk_kms::config::Region::new("us-east-1"))
        .credentials_provider(aws_sdk_kms::config::Credentials::new(
            "test", "test", None, None, "fixture",
        ))
        .endpoint_url(endpoint)
        .build();
    let kms = AwsSigner::new(
        aws_sdk_kms::Client::from_conf(config),
        "test".into(),
        Some(1),
    )
    .await
    .unwrap();
    assert_eq!(kms.address(), ADDRESS);
    assert_eq!(kms.sign_hash(&HASH).await.unwrap(), expected());
    assert!(kms.sign_hash(&B256::ZERO).await.is_err());
    server.abort();
}
